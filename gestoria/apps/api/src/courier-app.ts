import { createHash, randomBytes, randomUUID } from "node:crypto"
import {
  type CourierActionKind,
  courierAction,
  courierInvitation,
  courierProfile,
  type Db,
  enterStore,
  orderEvent,
  orderPayment,
  orderPhoto,
  type PhotoType,
  productPhoto,
  returnCase,
  saleOrder,
  saleOrderLine,
  saleOrderReturn,
  store,
  storeCourier,
  storeEvent,
  storeMember,
  storePaymentMethod,
  withPerson,
} from "@gestoria/db"
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { paymentOwnerOf } from "./attachments.js"
import { balancesIn } from "./balance.js"
import { CASH } from "./cash.js"
import { imageType } from "./catalog.js"
import type {
  CourierCash,
  CourierCashToday,
  CourierDay,
  CourierDone,
  CourierInvitationView,
  CourierLine,
  CourierMe,
  CourierMissed,
  CourierOrder,
  CourierPickup,
  CourierStep,
  CourierStore,
  DoorKind,
} from "./courier-view.js"
import { invitationText, PICKUP_CONDITIONS } from "./courier-view.js"
import { slotWords } from "./delivery.js"
import type { Storage } from "./files.js"
import { COPY_TYPE } from "./images.js"
import { courierPhotoFolder, orderPhotoFolder, photoFile } from "./keys.js"
import { copyKey, MediaOff, storePhoto } from "./media.js"
import { changeOf, doorCentsOf } from "./on-delivery.js"
import { stepSql } from "./order-steps.js"
import {
  addReceipt,
  firstPhotosIn,
  MISSED_MOTIVES,
  MISSED_WORDS,
  markDelivered,
  markMissed,
  markShipped,
  missedTripNoteIn,
  pad,
  type StoreRun,
  setShipping,
  shipInput,
  unassignCourierIn,
  uuidOr404,
} from "./orders.js"
import { linkStateIn } from "./payment-gateway.js"
import {
  addCasePhotoIn,
  caseOfExchangeIn,
  caseReceiveInput,
  dropUploaded,
  receiveCaseIn,
} from "./return-cases.js"
import { INVITATION_DAYS, inStore, StoreError } from "./stores.js"
import { addDays, startOfDay, storeClockIn } from "./time.js"
import { uniqueViolation } from "./whatsapp.js"

/**
 * gestorIA Reparto (tablero 23 del lienzo principal; lienzo de Pedidos, tablero 08; ADR 0247): la
 * app del repartidor, en `reparto.gestoria24.com`, con la misma cuenta, esta API y la misma base.
 *
 * - Una sola app para todas sus tiendas. Entra a cada tienda por separado, en el modo repartidor
 *   (`asCourier`): la base le deja ver solo los pedidos que le asignaron, de hoy y de mañana, y nada
 *   más de la tienda (`0102_reglas_gestoria_reparto.sql`). Ninguna tienda sabe para qué otras reparte.
 * - Lo que marca (salí, cobrar en la puerta, entregado, la agencia) es la MISMA operación de
 *   Despachos y del cajón del pedido (`pedidos.ts`), con su transacción de repartidor
 *   (`courierRun`): la app no repite reglas. «Entregado» sin pago confirmado lo rechaza esa operación.
 * - Con poca señal la app guarda lo marcado y lo manda al volver, con una clave por acción
 *   (`courier_action`): la clave se anota en la misma transacción, y si llega otra vez no se hace dos
 *   veces.
 * - Lo invita la tienda con un link de un solo uso, de esa tienda, que vence en 7 días; solo se
 *   guarda la huella del código.
 */

/* ---------------------------------------------------------------------- la invitación */

/** El código del link: 16 bytes al azar (22 letras). */
const CODE = /^[A-Za-z0-9_-]{22}$/

/** La huella del código: lo único que se guarda (el link se ve una sola vez, al hacerlo). */
const codeHash = (code: string) => createHash("sha256").update(code).digest("hex")

const gone = () =>
  new StoreError(
    404,
    "NOT_FOUND",
    "Este link no es de ninguna invitación. Pídele uno nuevo a la tienda.",
  )

/** Entra con la huella del código: la base deja ver solo esa invitación, su tienda y su repartidor. */
async function withCode(tx: Db, code: string) {
  if (!CODE.test(code)) throw gone()
  const hash = codeHash(code)
  await tx.execute(sql`select set_config('app.courier_code', ${hash}, true)`)
  return hash
}

/**
 * «Invitar a gestorIA Reparto» (Equipo y repartidores): el link de un solo uso de un repartidor de
 * fuera, con el mensaje para enviarlo por WhatsApp. Uno abierto por repartidor: hacer otro anula el
 * anterior. El link se ve solo ahora.
 */
export async function inviteCourier(
  appDb: Db,
  person: Person,
  storeId: string,
  courierId: string,
  repartoURL: string | null,
  now = new Date(),
) {
  uuidOr404(courierId)
  if (!repartoURL)
    throw new StoreError(
      503,
      "REPARTO_OFF",
      "gestorIA Reparto todavía no está disponible. Avísale a soporte de gestorIA.",
    )
  return inStore(appDb, person, storeId, "equipo.gestionar", async (tx) => {
    const [row] = await tx
      .select({
        id: storeCourier.id,
        name: storeCourier.name,
        userId: storeCourier.userId,
        isActive: storeCourier.isActive,
        phone: storeCourier.phone,
      })
      .from(storeCourier)
      .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.id, courierId)))
      .for("update")
    if (!row || !row.isActive) throw new StoreError(404, "NOT_FOUND", "Ese repartidor ya no está")
    if (row.userId)
      throw new StoreError(
        409,
        "ALREADY_LINKED",
        "Ya entra a gestorIA Reparto con su cuenta: no necesita otra invitación.",
      )
    await tx
      .update(courierInvitation)
      .set({ revokedAt: now, revokedBy: person.userId })
      .where(
        and(
          eq(courierInvitation.courierId, row.id),
          isNull(courierInvitation.acceptedAt),
          isNull(courierInvitation.revokedAt),
        ),
      )
    const code = randomBytes(16).toString("base64url")
    const expiresAt = new Date(now.getTime() + INVITATION_DAYS * 86_400_000)
    await tx.insert(courierInvitation).values({
      storeId,
      courierId: row.id,
      codeHash: codeHash(code),
      createdBy: person.userId,
      createdAt: now,
      expiresAt,
    })
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "repartidor.invitado",
      subject: row.name,
      detail: { vence: expiresAt.toISOString() },
    })
    const [shop] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
    const link = `${repartoURL.replace(/\/+$/, "")}/i/${code}`
    return {
      link,
      expiresAt: expiresAt.toISOString(),
      text: invitationText(row.name, shop?.name ?? "", link),
      phone: row.phone,
    }
  })
}

/** Se abrió el WhatsApp con la invitación: «enviada por ti», nunca que llegó. */
export async function courierInvitationShared(
  appDb: Db,
  person: Person,
  storeId: string,
  courierId: string,
) {
  uuidOr404(courierId)
  return inStore(appDb, person, storeId, "equipo.gestionar", async (tx) => {
    const done = await tx
      .update(courierInvitation)
      .set({ sharedAt: new Date(), sharedBy: person.userId })
      .where(
        and(
          eq(courierInvitation.storeId, storeId),
          eq(courierInvitation.courierId, courierId),
          isNull(courierInvitation.acceptedAt),
          isNull(courierInvitation.revokedAt),
        ),
      )
      .returning({ id: courierInvitation.id })
    if (done.length === 0) throw new StoreError(404, "NOT_FOUND", "Esa invitación ya no está")
  })
}

/** Quien abre el link, antes de entrar: de qué tienda es y si todavía sirve. */
export async function courierInvitationView(
  appDb: Db,
  code: string,
  now = new Date(),
): Promise<CourierInvitationView> {
  return withPerson(appDb, { userId: "", email: "" }, async (tx) => {
    const hash = await withCode(tx, code)
    const [row] = await tx
      .select({
        storeName: store.name,
        color: store.brandColor,
        courierName: storeCourier.name,
        expiresAt: courierInvitation.expiresAt,
        acceptedAt: courierInvitation.acceptedAt,
        revokedAt: courierInvitation.revokedAt,
      })
      .from(courierInvitation)
      .innerJoin(store, eq(store.id, courierInvitation.storeId))
      .innerJoin(storeCourier, eq(storeCourier.id, courierInvitation.courierId))
      .where(eq(courierInvitation.codeHash, hash))
    if (!row) throw gone()
    return {
      storeName: row.storeName,
      color: row.color,
      courierName: row.courierName,
      expiresAt: row.expiresAt.toISOString(),
      state: row.acceptedAt
        ? "usada"
        : row.revokedAt
          ? "anulada"
          : row.expiresAt <= now
            ? "vencida"
            : "abierta",
    }
  })
}

/**
 * «Aceptar»: quien abre el link con su cuenta queda como ese repartidor de la tienda, una vez.
 * Si ya reparte para otras tiendas, la suma a «Mis tiendas». La tienda lo ve en su historia y en
 * Equipo y repartidores. Si no era el invitado, no ve nada hasta que le asignen algo, y la tienda
 * lo saca.
 */
export async function acceptCourierInvitation(appDb: Db, person: Person, code: string) {
  return withPerson(appDb, person, async (tx) => {
    const hash = await withCode(tx, code)
    const [invitation] = await tx
      .select()
      .from(courierInvitation)
      .where(eq(courierInvitation.codeHash, hash))
    if (!invitation) throw gone()
    if (invitation.acceptedAt) {
      if (invitation.acceptedBy === person.userId) return { storeId: invitation.storeId }
      throw new StoreError(409, "USED", "Este link ya se usó. Pídele uno nuevo a la tienda.")
    }
    if (invitation.revokedAt)
      throw new StoreError(409, "REVOKED", "La tienda anuló este link. Pídele uno nuevo.")
    if (invitation.expiresAt.getTime() <= Date.now())
      throw new StoreError(
        409,
        "EXPIRED",
        "Este link venció (dura 7 días). Pídele uno nuevo a la tienda.",
      )
    const [mine] = await tx
      .select({ id: storeCourier.id })
      .from(storeCourier)
      .where(
        and(eq(storeCourier.storeId, invitation.storeId), eq(storeCourier.userId, person.userId)),
      )
    if (mine)
      throw new StoreError(
        409,
        "ALREADY_COURIER",
        "Ya repartes para esta tienda con tu cuenta. Si es otra persona, que abra el link con la suya.",
      )
    const linked = await tx
      .update(storeCourier)
      .set({ userId: person.userId })
      .where(and(eq(storeCourier.id, invitation.courierId), isNull(storeCourier.userId)))
      .returning({ name: storeCourier.name })
    const used = () =>
      new StoreError(409, "USED", "Este link ya se usó. Pídele uno nuevo a la tienda.")
    if (linked.length === 0) throw used()
    // Una vez: si otra cuenta la aceptó al mismo tiempo, esta no (y su enlace se deshace).
    const accepted = await tx
      .update(courierInvitation)
      .set({ acceptedAt: new Date(), acceptedBy: person.userId })
      .where(and(eq(courierInvitation.id, invitation.id), isNull(courierInvitation.acceptedAt)))
      .returning({ id: courierInvitation.id })
    if (accepted.length === 0) throw used()
    await tx.insert(storeEvent).values({
      storeId: invitation.storeId,
      actorUserId: person.userId,
      action: "repartidor.unido",
      subject: linked[0]!.name,
      detail: { cuenta: person.name },
    })
    return { storeId: invitation.storeId }
  })
}

/* ------------------------------------------------------------ el repartidor y su modo */

/** El repartidor de una tienda, con la cuenta que pide. */
export interface CourierSeat {
  id: string
  storeId: string
}

/**
 * Entra a una tienda como su repartidor: el de fuera enlazado y activo, o una persona del equipo
 * que reparte. Desde aquí la base lo deja ver solo lo suyo (`app.courier_id`).
 */
export async function asCourier<T>(
  appDb: Db,
  person: Person,
  storeId: string,
  fn: (tx: Db, courier: CourierSeat) => Promise<T>,
): Promise<T> {
  if (!z.uuid().safeParse(storeId).success) throw notCourier()
  return withPerson(appDb, person, async (tx) => {
    const [row] = await tx
      .select({ id: storeCourier.id })
      .from(storeCourier)
      .leftJoin(
        storeMember,
        and(
          eq(storeMember.storeId, storeCourier.storeId),
          eq(storeMember.userId, storeCourier.userId),
        ),
      )
      .where(
        and(
          eq(storeCourier.storeId, storeId),
          eq(storeCourier.userId, person.userId),
          eq(storeCourier.isActive, true),
          sql`(${storeCourier.linkedAt} is not null or ${storeMember.userId} is not null)`,
        ),
      )
    if (!row) throw notCourier()
    await enterStore(tx, storeId)
    await tx.execute(sql`select set_config('app.courier_id', ${row.id}, true)`)
    return fn(tx, { id: row.id, storeId })
  })
}

const notCourier = () =>
  new StoreError(404, "NOT_FOUND", "No repartes para esa tienda con esta cuenta.")

/** Lo marcó antes con la misma clave: no se hace otra vez. */
class AlreadyDone extends Error {}

/** Lo que marca desde su app: la clave de la acción y, si lleva, lo que se guarda con ella. */
export interface CourierMark {
  key: string
  orderId: string
  kind: CourierActionKind
  /** Lo que va en la misma transacción antes de la operación (la foto de la agencia). */
  with?: (tx: Db, courier: CourierSeat) => Promise<void>
}

/**
 * La transacción del repartidor para una operación de `pedidos.ts`: su modo, y la clave de la
 * acción anotada antes de la operación. Si esa clave ya está, no corre nada (`AlreadyDone`).
 */
export function courierRun(
  appDb: Db,
  person: Person,
  storeId: string,
  mark: CourierMark,
): StoreRun {
  return (fn) =>
    asCourier(appDb, person, storeId, async (tx, courier) => {
      const [seen] = await tx
        .select({ key: courierAction.key })
        .from(courierAction)
        .where(eq(courierAction.key, mark.key))
      if (seen) throw new AlreadyDone()
      // Solo lo suyo: lo de otro repartidor (u otro día) no se ve.
      const [mine] = await tx
        .select({ id: saleOrder.id })
        .from(saleOrder)
        .where(and(eq(saleOrder.id, mark.orderId), eq(saleOrder.storeId, storeId)))
      if (!mine) throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está en tu lista")
      await tx.insert(courierAction).values({
        key: mark.key,
        userId: person.userId,
        storeId,
        orderId: mark.orderId,
        kind: mark.kind,
      })
      await mark.with?.(tx, courier)
      return fn(tx)
    })
}

/** Corre lo que marcó; si ya estaba hecho con esa clave (o llega a la vez), lo dice sin repetirlo. */
async function marked(go: () => Promise<unknown>): Promise<CourierDone> {
  try {
    await go()
    return { ok: true, already: false }
  } catch (error) {
    if (error instanceof AlreadyDone || uniqueViolation(error, "courier_action_pkey"))
      return { ok: true, already: true }
    throw error
  }
}

/** La clave de cada acción: la arma la app (un UUID) y la repite al reenviar. */
export const markKey = z.uuid("Falta la clave de la acción")

/* ------------------------------------------------------------------ lo que marca */

/** «Salí»: el pedido va en camino. La misma operación de «Salió» en Despachos. */
export async function courierShipped(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  key: string,
) {
  uuidOr404(orderId)
  return marked(() =>
    markShipped(
      appDb,
      person,
      storeId,
      orderId,
      shipInput.parse({}),
      courierRun(appDb, person, storeId, { key, orderId, kind: "salio" }),
    ),
  )
}

export const courierDeliverInput = z.object({
  key: markKey,
  /** Lo cobrado en la puerta, con cada medio (efectivo o POS); vacío si ya estaba pagado. */
  payments: z
    .array(z.object({ methodId: z.uuid("Elige cómo pagó"), amountCents: z.number().int().min(1) }))
    .max(3)
    .default([]),
})

/**
 * «Entregado», o «Cobrar y entregar» si falta cobrar: la misma operación de Despachos. Sin pago
 * confirmado la operación no entrega (un Yape a la tienda se confirma antes, en la tienda).
 */
export async function courierDelivered(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof courierDeliverInput>,
  voucher: { photo: Uint8Array; type: PhotoType } | null,
  files: Storage | null | undefined,
) {
  uuidOr404(orderId)
  return marked(() =>
    markDelivered(
      appDb,
      person,
      storeId,
      orderId,
      { collectedCents: null, methodId: null, payments: input.payments },
      voucher,
      files ?? null,
      courierRun(appDb, person, storeId, { key: input.key, orderId, kind: "entregado" }),
    ),
  )
}

export const courierReceiptInput = z.object({
  key: markKey,
  methodId: z.uuid("Elige el Yape o el Plin de la tienda"),
  amountCents: z.number().int().min(1, "Escribe cuánto yapeó"),
})

/**
 * Yape o Plin a la tienda, en la puerta: la foto de la captura queda por confirmar, como toda
 * captura, y la tienda la confirma en ese momento («Kevin está en la puerta…» en «Te toca»).
 */
export async function courierReceipt(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof courierReceiptInput>,
  photo: Uint8Array,
  files: Storage | null | undefined,
) {
  uuidOr404(orderId)
  // Su nombre como lo llama la tienda: «Kevin está en la puerta…».
  const name = await asCourier(appDb, person, storeId, async (tx, courier) => {
    const [row] = await tx
      .select({ name: storeCourier.name })
      .from(storeCourier)
      .where(eq(storeCourier.id, courier.id))
    return row?.name ?? person.name
  })
  return marked(() =>
    addReceipt(
      appDb,
      files,
      person,
      storeId,
      orderId,
      {
        amountCents: input.amountCents,
        operation: null,
        methodId: input.methodId,
        atDoor: name,
      },
      photo,
      courierRun(appDb, person, storeId, { key: input.key, orderId, kind: "captura" }),
    ),
  )
}

export const courierAgencyInput = z.object({
  key: markKey,
  tracking: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{5,30}$/, "Escribe el N.º de envío como está en el comprobante"),
})

/**
 * «Dejar en la agencia»: el N.º de envío y la foto del comprobante. Pasa a «En camino» con la misma
 * operación de «Salió» (y su aviso a la clienta con el número); si ya salía, anota el número como
 * Despachos. La foto va al bucket y queda en el pedido.
 */
export async function courierAgency(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof courierAgencyInput>,
  photo: Uint8Array,
) {
  uuidOr404(orderId)
  if (!storage) throw new MediaOff()
  const state = await asCourier(appDb, person, storeId, async (tx) => {
    const [row] = await tx
      .select({
        id: saleOrder.id,
        customerId: saleOrder.customerId,
        conversationId: saleOrder.conversationId,
        test: saleOrder.test,
        state: saleOrder.state,
        type: saleOrder.deliveryType,
      })
      .from(saleOrder)
      .where(eq(saleOrder.id, orderId))
    return row ?? null
  })
  if (!state) throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está")
  if (state.type !== "ParcelService")
    throw new StoreError(409, "NOT_AGENCY", "Este pedido no va por agencia")
  const photoId = randomUUID()
  const folder = orderPhotoFolder(storeId, paymentOwnerOf(state), photoId)
  const stored = await storePhoto(storage, folder, photo)
  const run = courierRun(appDb, person, storeId, {
    key: input.key,
    orderId,
    kind: "agencia",
    with: async (tx) => {
      await tx.insert(orderPhoto).values({
        id: photoId,
        storeId,
        orderId,
        kind: "agencia",
        objectKey: folder,
        contentType: stored.contentType,
        sizeBytes: stored.sizeBytes,
        createdBy: person.userId,
      })
    },
  })
  try {
    const shipping = { tracking: input.tracking, agency: null }
    const done = await marked(() =>
      state.state === "en_camino"
        ? setShipping(appDb, person, storeId, orderId, shipping, run)
        : markShipped(appDb, person, storeId, orderId, shipping, run),
    )
    // Ya estaba hecho con esa clave: la foto de este envío no quedó en ningún pedido.
    if (done.already) await storage.remove(folder).catch(() => undefined)
    return done
  } catch (error) {
    // La foto no quedó en ningún pedido: no queda sin dueño en el bucket.
    await storage.remove(folder).catch(() => undefined)
    throw error
  }
}

/* ------------------------------------------------------------- «Recoger» y «No se entregó» */

export const courierPickupInput = z.object({
  key: markKey,
  /** Cómo está lo que recoge, de la lista (`PICKUP_CONDITIONS`). */
  condition: z.enum(PICKUP_CONDITIONS.map((c) => c.value) as [string, ...string[]], {
    error: "Elige cómo está",
  }),
})

/**
 * «Recoger»: el recojo de un cambio o una devolución, con la foto de cómo está y cómo está. Es la
 * misma operación con que Despachos marca «Llegó lo que vuelve» (`receiveCaseIn`, `return-cases.ts`): queda
 * la hora en que volvió y el caso pasa a «Revisar» en la tienda; el repartidor no decide nada más. En
 * la devolución (un viaje solo para recoger) el pedido queda entregado; en el cambio sigue su entrega.
 */
export async function courierPickedUp(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof courierPickupInput>,
  photo: { photo: Uint8Array; type: PhotoType },
  files: Storage | null | undefined,
) {
  uuidOr404(orderId)
  const words = PICKUP_CONDITIONS.find((c) => c.value === input.condition)?.label ?? input.condition
  const uploaded: string[] = []
  try {
    const done = await marked(() =>
      courierRun(appDb, person, storeId, { key: input.key, orderId, kind: "recogido" })(
        async (tx) => {
          const kase = await caseOfExchangeIn(tx, orderId)
          if (!kase || kase.way !== "recojo")
            throw new StoreError(409, "NOT_PICKUP", "Este pedido no tiene nada que recoger")
          await addCasePhotoIn(
            tx,
            files,
            storeId,
            person.userId,
            kase.id,
            "recojo",
            { bytes: photo.photo, type: photo.type },
            uploaded,
          )
          await receiveCaseIn(
            tx,
            storeId,
            person.userId,
            kase.id,
            caseReceiveInput.parse({ note: words }),
          )
        },
      ),
    )
    // Ya estaba hecho con esa clave: la foto de este envío no quedó en ningún caso.
    if (done.already) await dropUploaded(files, uploaded)
    return done
  } catch (error) {
    // La foto no quedó en ningún caso: no queda sin dueño en el bucket.
    await dropUploaded(files, uploaded)
    throw error
  }
}

export const courierMissedInput = z.object({
  key: markKey,
  motive: z.enum(MISSED_MOTIVES, { error: "Elige qué pasó" }),
  /** Lo que quiera anotar (lo que dijo la clienta, o por qué no estaba). */
  note: z.string().trim().max(300, "Máximo 300 caracteres").optional(),
})

/**
 * «No se entregó»: la misma operación de Despachos (`markMissed`, decisión 7 del lienzo de Pedidos),
 * con el motivo de su lista. «No estaba» vuelve a salir mañana (en la hora de la tienda); «No quiso
 * recibirlo» y «No pagó en la puerta» vuelven a la tienda con él. El cargo del viaje lo pone la regla
 * de la tienda (lo dice la pantalla antes), y Sofi le avisa a la clienta como en Despachos.
 */
export async function courierMissed(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof courierMissedInput>,
) {
  uuidOr404(orderId)
  const tomorrow = await asCourier(appDb, person, storeId, async (tx) =>
    addDays((await storeClockIn(tx, storeId)).today, 1),
  )
  const away = input.motive === "no_estaba"
  return marked(() =>
    markMissed(
      appDb,
      person,
      storeId,
      orderId,
      {
        motive: input.motive,
        notify: true,
        ...(away
          ? {
              reason: input.note
                ? `${MISSED_WORDS.no_estaba}: ${input.note}`
                : `${MISSED_WORDS.no_estaba}: nadie abrió`,
              deliverOn: tomorrow,
            }
          : input.note
            ? { said: input.note }
            : {}),
      },
      courierRun(appDb, person, storeId, { key: input.key, orderId, kind: "no_entregado" }),
    ),
  )
}

/**
 * Dejar de repartir para una tienda: en su modo se mira que es él, de fuera, y que no lleva nada en
 * camino (lo entrega o lo devuelve antes); después el sistema, de una vez, lo deja de activo y lo que
 * todavía no salió con él queda «sin repartidor», como cuando la tienda lo saca (en su modo no ve los
 * pedidos de otros días).
 */
export async function leaveStore(appDb: Db, ownerDb: Db, person: Person, storeId: string) {
  const courierId = await asCourier(appDb, person, storeId, async (tx, courier) => {
    const [member] = await tx
      .select({ id: storeCourier.id })
      .from(storeCourier)
      .where(and(eq(storeCourier.id, courier.id), isNull(storeCourier.linkedAt)))
    if (member)
      throw new StoreError(
        409,
        "TEAM_COURIER",
        "Eres del equipo de esta tienda: dejas de repartir cuando dejas el equipo.",
      )
    const [carrying] = await tx
      .select({ id: saleOrder.id })
      .from(saleOrder)
      .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.state, "en_camino")))
      .limit(1)
    if (carrying)
      throw new StoreError(
        409,
        "CARRYING",
        "Llevas pedidos en camino de esta tienda: entrégalos o devuélvelos antes de dejarla.",
      )
    return courier.id
  })
  const unassigned = await ownerDb.transaction(async (tx) => {
    await tx.update(storeCourier).set({ isActive: false }).where(eq(storeCourier.id, courierId))
    const count = await unassignCourierIn(tx, storeId, courierId, person.userId)
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "repartidor.dejo",
      subject: person.name,
      detail: { pedidosSinRepartidor: count },
    })
    return count
  })
  return { unassigned }
}

/* ------------------------------------------------------------------- lo que ve */

/** Las tiendas para las que reparte, con su perfil. */
export async function courierMe(appDb: Db, person: Person): Promise<CourierMe> {
  return withPerson(appDb, person, async (tx) => {
    const [profile] = await tx
      .select()
      .from(courierProfile)
      .where(eq(courierProfile.userId, person.userId))
    return {
      person: { name: person.name, email: person.email },
      profile: profile
        ? {
            name: profile.name,
            vehicle: profile.vehicle,
            plate: profile.plate,
            photo: profile.photoKey !== null,
          }
        : null,
      stores: await myStoresIn(tx, person),
    }
  })
}

async function myStoresIn(tx: Db, person: Person): Promise<CourierStore[]> {
  const rows = await tx
    .select({
      storeId: store.id,
      courierId: storeCourier.id,
      name: store.name,
      color: store.brandColor,
      currency: store.currency,
      payCents: storeCourier.payCents,
      linkedAt: storeCourier.linkedAt,
      member: storeMember.userId,
    })
    .from(storeCourier)
    .innerJoin(store, eq(store.id, storeCourier.storeId))
    .leftJoin(
      storeMember,
      and(
        eq(storeMember.storeId, storeCourier.storeId),
        eq(storeMember.userId, storeCourier.userId),
      ),
    )
    .where(
      and(
        eq(storeCourier.userId, person.userId),
        eq(storeCourier.isActive, true),
        sql`(${storeCourier.linkedAt} is not null or ${storeMember.userId} is not null)`,
      ),
    )
    .orderBy(asc(storeCourier.linkedAt), asc(store.name))
  return rows.map((row) => ({
    storeId: row.storeId,
    courierId: row.courierId,
    name: row.name,
    color: row.color,
    currency: row.currency,
    payCents: row.payCents,
    team: row.member !== null,
  }))
}

export const courierProfileInput = z.object({
  name: z.string().trim().min(1, "Escribe tu nombre").max(80, "Máximo 80 caracteres"),
  vehicle: z.string().trim().max(60, "Máximo 60 caracteres").default(""),
  plate: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{0,10}$/, "Escribe la placa como está, con letras, números y guion"),
})

/** Su perfil, una vez para todas sus tiendas: su nombre y su moto con placa. */
export async function saveCourierProfile(
  appDb: Db,
  person: Person,
  input: z.infer<typeof courierProfileInput>,
) {
  return withPerson(appDb, person, async (tx) => {
    await tx
      .insert(courierProfile)
      .values({ userId: person.userId, ...input })
      .onConflictDoUpdate({
        target: courierProfile.userId,
        set: { ...input, updatedAt: new Date() },
      })
  })
}

/** Su foto: al bucket, como las del catálogo (ADR 0236); la de antes la borra el servidor. */
export async function saveCourierPhoto(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  photo: Uint8Array,
) {
  if (!storage) throw new MediaOff()
  const folder = courierPhotoFolder(randomUUID())
  await storePhoto(storage, folder, photo)
  try {
    await withPerson(appDb, person, async (tx) => {
      const saved = await tx
        .update(courierProfile)
        .set({ photoKey: folder, updatedAt: new Date() })
        .where(eq(courierProfile.userId, person.userId))
        .returning({ userId: courierProfile.userId })
      if (saved.length === 0)
        throw new StoreError(400, "VALIDATION_ERROR", "Primero escribe tu nombre", {
          name: "Primero escribe tu nombre",
        })
    })
  } catch (error) {
    await storage.remove(folder).catch(() => undefined)
    throw error
  }
}

/** La miniatura de su foto (la suya, o la de un repartidor de la tienda en la que se está). */
export async function courierPhotoOf(
  tx: Db,
  storage: Storage | null | undefined,
  userId: string,
): Promise<Uint8Array | null> {
  if (!storage) return null
  const [row] = await tx
    .select({ key: courierProfile.photoKey })
    .from(courierProfile)
    .where(eq(courierProfile.userId, userId))
  return row?.key ? storage.get(photoFile(row.key, "thumbnail")) : null
}

/**
 * La foto de un repartidor de la tienda (la de su perfil de gestorIA Reparto), para el equipo: con
 * ella lo reconoce en Equipo y repartidores.
 */
export async function storeCourierPhoto(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  storeId: string,
  courierId: string,
): Promise<Uint8Array> {
  uuidOr404(courierId)
  const photo = await inStore(appDb, person, storeId, "equipo.ver", async (tx) => {
    const [row] = await tx
      .select({ userId: storeCourier.userId })
      .from(storeCourier)
      .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.id, courierId)))
    return row?.userId ? courierPhotoOf(tx, storage, row.userId) : null
  })
  if (!photo) throw new StoreError(404, "NOT_FOUND", "No tiene foto")
  return photo
}

/**
 * Cómo se cobra en la puerta con cada medio de la tienda: por su forma (Cobros) o, en un medio de
 * antes («otro»), por su tipo de UN/CEFACT 4461 y cómo se confirma. Null: no sirve en la puerta.
 */
function doorKindOf(method: {
  kind: string
  typeCode: string
  collection: string
}): DoorKind | null {
  if (method.kind === "efectivo" || method.kind === "pos") return method.kind
  if (method.kind === "yape" || method.kind === "plin") return method.kind
  if (method.collection === "al_recibir" && method.typeCode === "10") return "efectivo"
  if (method.collection === "al_recibir" && method.typeCode === "48") return "pos"
  if (method.collection === "comprobante" && method.typeCode === "68") return "yape"
  return null
}

/** Los pedidos que lleva o ya llevó; lo que todavía espera su pago (o se anuló) no sale. */
const SHOWN: readonly string[] = ["por_salir", "en_camino", "entregado"]

/**
 * «Hoy» de una tienda: lo que le asignaron para hoy (y lo que sigue en la calle de antes), en el
 * orden en que lo recoge (su franja, luego su número), con lo que cobra de cada uno y su paso. Lo
 * que no ve, la base no se lo da.
 */
export async function courierDayIn(
  tx: Db,
  person: Person,
  courierStore: CourierStore,
  now = new Date(),
): Promise<CourierDay> {
  const storeId = courierStore.storeId
  const { timeZone, today } = await storeClockIn(tx, storeId, now)
  const tomorrow = addDays(today, 1)
  const rows = await tx
    .select({
      id: saleOrder.id,
      number: saleOrder.number,
      state: saleOrder.state,
      customerName: saleOrder.customerName,
      phone: saleOrder.customerPhone,
      address: saleOrder.address,
      zone: saleOrder.deliveryZone,
      notes: saleOrder.notes,
      type: saleOrder.deliveryType,
      agency: saleOrder.agency,
      tracking: saleOrder.tracking,
      day: saleOrder.deliverOn,
      slotStart: saleOrder.slotStart,
      slotEnd: saleOrder.slotEnd,
      collection: saleOrder.paymentCollection,
      totalCents: saleOrder.totalCents,
      advanceCents: saleOrder.advanceCents,
      paysWithCents: saleOrder.paysWithCents,
      linkUrl: saleOrder.linkUrl,
      linkExpiresAt: saleOrder.linkExpiresAt,
      linkCents: saleOrder.linkCents,
      deliveryListCents: saleOrder.deliveryListCents,
      exchangeOfId: saleOrder.exchangeOfId,
      step: sql<CourierStep>`${stepSql("sale_order", today)}`,
    })
    .from(saleOrder)
    .where(eq(saleOrder.storeId, storeId))
    .orderBy(sql`${saleOrder.slotStart} asc nulls last`, asc(saleOrder.number))
  const ofToday = rows.filter((row) => row.day === null || row.day <= today)
  const todayIds = ofToday.map((row) => row.id)
  const [lines, balances, events, payments, methods, link, cases, backLines, missedEvents] =
    await Promise.all([
      todayIds.length
        ? tx
            .select({
              orderId: saleOrderLine.orderId,
              productId: saleOrderLine.productId,
              name: saleOrderLine.productName,
              variant: saleOrderLine.variantName,
              quantity: saleOrderLine.quantity,
            })
            .from(saleOrderLine)
            .where(inArray(saleOrderLine.orderId, todayIds))
            .orderBy(asc(saleOrderLine.position))
        : [],
      balancesIn(tx, todayIds),
      todayIds.length
        ? tx
            .select({
              orderId: orderEvent.orderId,
              action: orderEvent.action,
              actor: orderEvent.actorUserId,
              at: orderEvent.createdAt,
            })
            .from(orderEvent)
            .where(
              and(
                inArray(orderEvent.orderId, todayIds),
                inArray(orderEvent.action, ["salio", "entregado"]),
                gte(orderEvent.createdAt, startOfDay(timeZone, today)),
              ),
            )
            .orderBy(asc(orderEvent.createdAt))
        : [],
      todayIds.length
        ? tx
            .select({
              orderId: orderPayment.orderId,
              kind: orderPayment.kind,
              status: orderPayment.status,
              type: orderPayment.methodType,
              amountCents: orderPayment.amountCents,
              courierId: orderPayment.courierId,
              createdBy: orderPayment.createdBy,
              at: orderPayment.createdAt,
            })
            .from(orderPayment)
            .where(inArray(orderPayment.orderId, todayIds))
        : [],
      tx
        .select({
          id: storePaymentMethod.id,
          name: storePaymentMethod.name,
          kind: storePaymentMethod.kind,
          typeCode: storePaymentMethod.typeCode,
          collection: storePaymentMethod.collection,
        })
        .from(storePaymentMethod)
        .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.isActive, true)))
        .orderBy(asc(storePaymentMethod.createdAt)),
      linkStateIn(tx, storeId, now),
      // Lo que recoge (un cambio o una devolución): el caso de cada parada y lo que vuelve.
      todayIds.length
        ? tx
            .select({
              orderId: returnCase.exchangeOrderId,
              kind: returnCase.kind,
              way: returnCase.way,
              state: returnCase.state,
              said: returnCase.said,
            })
            .from(returnCase)
            .where(inArray(returnCase.exchangeOrderId, todayIds))
        : [],
      todayIds.length
        ? tx
            .select({
              orderId: saleOrderReturn.orderId,
              productId: saleOrderReturn.productId,
              name: saleOrderReturn.productName,
              variant: saleOrderReturn.variantName,
              quantity: saleOrderReturn.quantity,
            })
            .from(saleOrderReturn)
            .where(inArray(saleOrderReturn.orderId, todayIds))
            .orderBy(asc(saleOrderReturn.position))
        : [],
      // La última vez que no se entregó cada uno.
      todayIds.length
        ? tx
            .select({
              orderId: orderEvent.orderId,
              detail: orderEvent.detail,
            })
            .from(orderEvent)
            .where(
              and(inArray(orderEvent.orderId, todayIds), eq(orderEvent.action, "no_entregado")),
            )
            .orderBy(asc(orderEvent.seq))
        : [],
    ])
  const photos = await firstPhotosIn(tx, storeId, [
    ...new Set([...lines.map((l) => l.productId), ...backLines.map((l) => l.productId)]),
  ])
  const caseOf = new Map(cases.map((c) => [c.orderId, c]))
  /** Un recojo: lo que recoge, con su foto y su talla; solo si lo recoge él (no lo trae la clienta). */
  const pickupOf = (orderId: string): CourierPickup | null => {
    const kase = caseOf.get(orderId)
    if (!kase || kase.way !== "recojo") return null
    const back: CourierLine[] = backLines
      .filter((line) => line.orderId === orderId)
      .map((line) => ({
        name: line.name,
        variant: line.variant,
        quantity: line.quantity,
        photoId: photos.get(line.productId) ?? null,
      }))
    return { kind: kase.kind, said: kase.said, back, done: kase.state !== "aprobado" }
  }
  const missedOf = (orderId: string): CourierMissed | null => {
    const last = missedEvents.findLast((e) => e.orderId === orderId)
    return last
      ? { reason: String(last.detail.motivo ?? ""), back: last.detail.vuelve === true }
      : null
  }
  const shipped = events.filter((e) => e.action === "salio" && e.actor === person.userId)
  const shown = ofToday
    // Lo que puede llevar o ya llevó: lo que todavía espera su pago no sale.
    .filter((row) => SHOWN.includes(row.state))
  // Lo que dice «No se entregó» del viaje de cada uno que todavía puede no entregarse (la regla de la
  // tienda, como en Despachos); por agencia no hay «No se entregó».
  const trips = new Map<string, { cents: number; note: string }>()
  for (const row of shown)
    if (row.type !== "ParcelService" && (row.state === "por_salir" || row.state === "en_camino"))
      trips.set(
        row.id,
        await missedTripNoteIn(tx, {
          id: row.id,
          storeId,
          deliveryType: row.type,
          deliveryListCents: row.deliveryListCents,
          exchangeOfId: row.exchangeOfId,
        }),
      )
  const orders: CourierOrder[] = shown.map((row) => {
    const balance = balances.get(row.id)
    const due = balance?.dueCents ?? Math.max(row.totalCents, 0)
    // Lo que cobra en la puerta, con la cuenta del pedido; por agencia no se cobra al recibir.
    const byAgency = row.type === "ParcelService"
    const door = byAgency
      ? 0
      : doorCentsOf({ state: row.state, advanceCents: row.advanceCents }, due)
    const change = changeOf(row.paysWithCents, door)
    // El link del pedido, solo con la pasarela conectada y cobrando de verdad (como el pedido).
    const linkOk =
      link?.usable &&
      link.mode === "real" &&
      row.linkUrl &&
      (!row.linkExpiresAt || row.linkExpiresAt > now) &&
      (row.linkCents === null || row.linkCents === due)
    const done = events.findLast(
      (e) =>
        e.orderId === row.id &&
        (e.action === "entregado" || (e.action === "salio" && row.type === "ParcelService")),
    )
    return {
      id: row.id,
      number: pad(row.number),
      customerName: row.customerName,
      phone: row.phone,
      address: row.address,
      zone: row.zone,
      notes: row.notes,
      trip: row.type === "ParcelService" ? "agencia" : "reparto",
      agency: row.agency,
      tracking: row.tracking,
      day: row.day,
      slot:
        row.slotStart === null || row.slotEnd === null
          ? null
          : // «entre 2 y 6 p. m.» se lee en la lista como «2 a 6 p. m.».
            slotWords({ start: row.slotStart, end: row.slotEnd }).replace(
              /^entre (.+) y (.+)$/,
              "$1 a $2",
            ),
      step: row.step,
      atDoor: row.collection === "al_recibir" && !byAgency,
      totalCents: row.totalCents,
      doorCents: door,
      paysWithCents: change?.paysWithCents ?? null,
      changeCents: change?.changeCents ?? null,
      dueCents: due,
      pendingCents: balance?.pendingCents ?? 0,
      confirmedCents: balance?.confirmedCents ?? 0,
      waitingStore: payments.some(
        (p) =>
          p.orderId === row.id &&
          p.kind === "comprobante" &&
          p.status === "por_confirmar" &&
          p.createdBy === person.userId,
      ),
      link: linkOk ? row.linkUrl : null,
      lines: lines
        .filter((line) => line.orderId === row.id)
        .map((line) => ({
          name: line.name,
          variant: line.variant,
          quantity: line.quantity,
          photoId: photos.get(line.productId) ?? null,
        })),
      doneAt: done ? done.at.toISOString() : null,
      pickup: pickupOf(row.id),
      missed: missedOf(row.id),
      failedTrip: trips.get(row.id) ?? null,
    }
  })
  return {
    store: courierStore,
    today,
    methods: methods.flatMap((m) => {
      const kind = doorKindOf(m)
      return kind ? [{ id: m.id, name: m.name, kind }] : []
    }),
    shippedAt: shipped.at(-1)?.at.toISOString() ?? null,
    orders,
    sencilloCents: orders
      .filter((o) => o.trip === "reparto" && o.step === "por_salir")
      .reduce((total, o) => total + (o.changeCents ?? 0), 0),
    tomorrow: rows.filter((row) => row.day === tomorrow && SHOWN.includes(row.state)).length,
  }
}

/**
 * «Mi plata hoy» de una tienda: sus cobros en efectivo de hoy, lo que le falta entregar y lo que la
 * tienda ya le recibió. Las cifras salen de aquí, no de la pantalla, con las definiciones de Caja:
 * el efectivo es el de `CASH` (cobrado en la puerta, confirmado), y lo recibido es un «Recibí»
 * (`cash_handover`) que lo cubrió, el mismo de `receiveCash`. Reparto no cambia cómo lo recibe la
 * tienda. La base le deja leer solo lo suyo (`0106_reglas_mi_plata_hoy.sql`).
 */
export async function courierCashIn(
  tx: Db,
  person: Person,
  courierStore: CourierStore,
  now = new Date(),
): Promise<CourierCash> {
  const storeId = courierStore.storeId
  const { timeZone, today } = await storeClockIn(tx, storeId, now)
  const from = startOfDay(timeZone, today).toISOString()
  const to = startOfDay(timeZone, addDays(today, 1)).toISOString()
  const cash = await tx.execute<{
    order_id: string
    number: number | null
    customer_name: string | null
    amount_cents: number
    at: string
    today: boolean
    taken: boolean
  }>(sql`
    select p.order_id, o.number, o.customer_name, p.amount_cents,
      to_json(p.reviewed_at) #>> '{}' as at,
      (p.reviewed_at >= ${from} and p.reviewed_at < ${to}) as today,
      exists (select 1 from cash_handover_payment h where h.payment_id = p.id) as taken
    from order_payment p left join sale_order o on o.id = p.order_id
    where p.store_id = ${storeId} and p.courier_id = ${courierStore.courierId}::uuid and ${CASH}
    order by p.reviewed_at, p.id`)
  const cashRows = [...cash]
  const handovers = [
    ...(await tx.execute<{
      id: string
      at: string
      expected_cents: number
      received_cents: number
    }>(sql`
    select h.id, to_json(h.received_at) #>> '{}' as at, h.expected_cents, h.received_cents
    from cash_handover h
    where h.store_id = ${storeId} and h.courier_id = ${courierStore.courierId}::uuid
      and h.received_at >= ${from} and h.received_at < ${to}
    order by h.received_at`)),
  ]
  // Con POS y con Yape o Plin (tipos 48 y 68 de UN/CEFACT 4461): va a la cuenta de la tienda.
  const [other] = await tx.execute<{ pos: string; wallet: string }>(sql`
    select
      coalesce(sum(p.amount_cents) filter (where p.method_type = '48'), 0) as pos,
      coalesce(sum(p.amount_cents) filter (where p.method_type = '68'), 0) as wallet
    from order_payment p
    where p.store_id = ${storeId} and p.status = 'confirmado'
      and p.reviewed_at >= ${from} and p.reviewed_at < ${to}
      and (p.courier_id = ${courierStore.courierId}::uuid
        or (p.kind = 'comprobante' and p.created_by = ${person.userId}))`)
  const sum = (rows: { amount_cents: number }[]) =>
    rows.reduce((total, row) => total + row.amount_cents, 0)
  const ofToday = cashRows.filter((row) => row.today)
  const pending = cashRows.filter((row) => !row.taken)
  return {
    store: courierStore,
    today,
    collected: ofToday.map((row) => ({
      orderId: row.order_id,
      number: row.number === null ? "" : pad(row.number),
      customerName: row.customer_name ?? "",
      cents: row.amount_cents,
      at: row.at,
      received: row.taken,
    })),
    collectedCents: sum(ofToday),
    toHandOverCents: sum(pending),
    earlierCents: sum(pending.filter((row) => !row.today)),
    receivedCents: handovers.reduce((total, row) => total + row.received_cents, 0),
    handovers: handovers.map((row) => ({
      id: row.id,
      at: row.at,
      expectedCents: row.expected_cents,
      receivedCents: row.received_cents,
      differenceCents: row.received_cents - row.expected_cents,
    })),
    posCents: Number(other?.pos ?? 0),
    walletCents: Number(other?.wallet ?? 0),
  }
}

/** «Mi plata hoy» con todas sus tiendas, cada una en su modo, por separado. */
export async function courierCash(
  appDb: Db,
  person: Person,
  now = new Date(),
): Promise<CourierCashToday> {
  const stores = await withPerson(appDb, person, (tx) => myStoresIn(tx, person))
  const out: CourierCash[] = []
  for (const one of stores)
    out.push(
      await asCourier(appDb, person, one.storeId, (tx) => courierCashIn(tx, person, one, now)),
    )
  return { stores: out }
}

/** «Hoy» con todas sus tiendas: cada una en su modo, por separado. */
export async function courierToday(appDb: Db, person: Person, now = new Date()) {
  const stores = await withPerson(appDb, person, (tx) => myStoresIn(tx, person))
  const days: CourierDay[] = []
  for (const one of stores)
    days.push(
      await asCourier(appDb, person, one.storeId, (tx) => courierDayIn(tx, person, one, now)),
    )
  return { days }
}

/**
 * La foto de un producto de un pedido suyo (la de la ficha, la copia de la vitrina): solo si el
 * producto está en un pedido que ve.
 */
export async function courierProductPhoto(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  storeId: string,
  photoId: string,
): Promise<{ contentType: string; content: Uint8Array }> {
  uuidOr404(photoId)
  const row = await asCourier(appDb, person, storeId, async (tx) => {
    const [found] = await tx
      .select({
        contentType: productPhoto.contentType,
        content: productPhoto.content,
        objectKey: productPhoto.objectKey,
        cutout: productPhoto.cutout,
        cutoutId: productPhoto.cutoutId,
      })
      .from(productPhoto)
      .where(
        and(
          eq(productPhoto.id, photoId),
          eq(productPhoto.storeId, storeId),
          sql`exists (select 1 from ${saleOrderLine} l where l.product_id = ${productPhoto.productId})`,
        ),
      )
    return found ?? null
  })
  if (!row) throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
  if (row.content) return { contentType: row.contentType, content: new Uint8Array(row.content) }
  const content =
    row.objectKey && storage ? await storage.get(copyKey(row.objectKey, "thumbnail", row)) : null
  if (!content) throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
  return { contentType: COPY_TYPE.thumbnail, content }
}

/** Una foto que sube el repartidor: JPG, PNG o WebP, hasta el tope de un pago (la app la achica). */
export function courierPhoto(
  bytes: Uint8Array,
  max: number,
): { photo: Uint8Array; type: PhotoType } {
  if (bytes.length === 0) throw new StoreError(400, "PHOTO_MISSING", "Falta la foto")
  if (bytes.length > max)
    throw new StoreError(400, "PHOTO_TOO_LARGE", "La foto pesa demasiado. Tómala otra vez.")
  const type = imageType(bytes)
  if (!type) throw new StoreError(400, "PHOTO_TYPE", "La foto tiene que ser JPG, PNG o WebP")
  return { photo: bytes, type }
}
