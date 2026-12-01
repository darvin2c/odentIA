import { createHash, randomBytes } from "node:crypto"
import {
  conversation,
  type Db,
  paymentAttempt,
  product,
  productVariant,
  promotionPost,
  type StorefrontCartDelivery,
  type StorefrontCartLine,
  saleOrder,
  saleOrderLine,
  storeDeliveryMethod,
  storefrontCart,
  storefrontCartOrder,
  storeLink,
  storePaymentMethod,
} from "@gestoria/db"
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import { z } from "zod"
import { STOREFRONT_ACTOR, withAgent } from "./agent.js"
import { balanceIn } from "./balance.js"
import { holidaysIn } from "./courier-availability.js"
import { checkSlotIn, slotInput, storeSlotsIn } from "./couriers.js"
import { deliveryPriceOf, freeFromOf } from "./delivery.js"
import { districtNameOf } from "./geo/geo.js"
import { issuesInvoicesIn } from "./invoices.js"
import { formatMoney } from "./money.js"
import {
  cancelOrderIn,
  comboPercents,
  createOrderIn,
  lockOrder,
  lockOrderNumbers,
  orderInput,
  quoteOrderIn,
  storeRow,
  todayIn,
  variantPrices,
} from "./orders.js"
import { autoUnit, autoUnitCents, freeByPolicy } from "./pricing.js"
import { COLLECTION_RANK } from "./settings.js"
import { agencyOf, documentOf, pickupLine } from "./sofi/tools.js"
import { holdHoursIn } from "./stock-holds.js"
import { FEW, flashEndsText } from "./storefront.js"
import { StoreError } from "./stores.js"
import { addDays, storeClockIn } from "./time.js"

/**
 * El carrito de la vitrina pública (`/public/stores/:link/carts`): guardado en la base, sin cuenta.
 *
 * - Quien lo abre recibe una clave, una sola vez; la base guarda su huella. Nunca se reconoce a
 *   nadie por el teléfono: el que escribe sirve solo para que la tienda le escriba.
 * - La tienda sale del link; la clienta entra como `agente:vitrina`, con las reglas de la base de
 *   esa tienda (`0127_storefront_cart.sql`).
 * - Pedir es la operación de siempre (`createOrderIn`): su precio, su regla de pago al recibir y lo
 *   que separa. Hay un solo pedido por pagar a la vez; mientras, el carrito no cambia. «Dejarlo»
 *   es anularlo (`cancelOrderIn`), que libera lo separado y deja las líneas para volver a pedir.
 *   Con un pago ya en marcha no se deja. Pagado o confirmado, el carrito queda vacío y lo
 *   siguiente es otro pedido.
 * - Con `conversationId` es el de esa conversación con Sofi: el pedido por pagar que ella anotó se
 *   ve aquí y lo cambia solo ella; lo que la clienta tiene elegido le llega a Sofi como dato.
 * - Solo lo vendible: ni costos, ni mínimos, ni el stock exacto (solo «quedan», hasta 3).
 */

const MAX_QUANTITY = 20
const MAX_LINES = 10
/** Cuánto frena «Ya no lo quiero» un «Pagar ahora» recién tocado. */
const RECENT_PAYMENT_MS = 10 * 60_000
/** Cuántos pedidos de la web por pagar puede tener una tienda a la vez. */
export const OPEN_WEB_ORDERS = 100

const version = z.int().min(1)
const linesInput = z
  .array(
    z.object({
      variantId: z.uuid("Elige el producto"),
      quantity: z
        .int("Escribe un número entero")
        .min(1, "Al menos 1")
        .max(MAX_QUANTITY, `Hasta ${MAX_QUANTITY} unidades`),
    }),
  )
  .max(MAX_LINES, `Hasta ${MAX_LINES} productos por carrito`)
  .superRefine((lines, ctx) => {
    lines.forEach((line, i) => {
      if (lines.findIndex((l) => l.variantId === line.variantId) !== i)
        ctx.addIssue({
          code: "custom",
          path: [i, "variantId"],
          message: "Ya está en tu carrito: cambia su cantidad",
        })
    })
  })

const text = (max: number) => z.string().trim().max(max, `Máximo ${max} caracteres`).default("")

export const newCartInput = z.object({
  lines: linesInput.default([]),
  /** La publicación de Meta por la que entró (`?p=` del link): solo cuenta de dónde vino. */
  promotionPostId: z.uuid().optional(),
})
export const cartLinesInput = z.object({
  version,
  lines: linesInput,
  /** La publicación de Meta de la sesión (`?p=`): si es de esta tienda, el carrito queda con ella. */
  promotionPostId: z.uuid().optional(),
})
export const cartDeliveryInput = z.object({
  version,
  deliveryMethodId: z.uuid("Elige cómo te llega"),
  zone: z.string().trim().max(60).nullable().default(null),
  district: z
    .string()
    .regex(/^[0-9]{6}$/, "Elige el distrito")
    .nullable()
    .default(null),
  address: text(240),
  agency: text(60),
  destination: text(80),
  pickupName: text(80),
  pickupDocument: text(20),
  customerName: z.string().trim().min(2, "Escribe tu nombre").max(120, "Máximo 120 caracteres"),
  customerPhone: z
    .string()
    .trim()
    .max(30, "Máximo 30 caracteres")
    .regex(/^[+\d\s()-]*$/, "Escribe solo el número")
    .refine((value) => value.replace(/\D/g, "").length >= 6, "Escribe tu celular"),
  notes: text(500),
  deliverOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Elige el día")
    .nullable()
    .default(null),
  slot: slotInput.nullable().default(null),
})
export const cartOrderInput = z.object({
  version,
  paymentMethodId: z.uuid("Elige cómo pagas"),
  paysWithCents: z.int().min(1, "Escribe con cuánto pagas").max(100_000_000).nullish(),
  /**
   * El total que la clienta tenía a la vista al tocar «Pedir» (D12): si la oferta cambió antes
   * (terminó, se acabaron las unidades), el precio nuevo se le muestra y no se pide a ciegas.
   */
  seenTotalCents: z.int().min(0).max(1_000_000_000).nullish(),
})
export const cartQuoteInput = z.object({
  deliveryMethodId: z.uuid("Elige cómo te llega"),
  zone: z.string().trim().max(60).nullable().default(null),
  district: z
    .string()
    .regex(/^[0-9]{6}$/, "Elige el distrito")
    .nullable()
    .default(null),
})
export const cartAbandonInput = z.object({ orderId: z.uuid() })

export interface StorefrontCartDeps {
  /** La clave compartida con la web de las tiendas (`clientIp`). */
  storefrontKey?: string | null
  /** Solo para saber de qué tienda es el link. */
  ownerDb: Db
  appDb: Db
  /**
   * La dirección pública de un pedido por pagar que salió del carrito (la del pago). Corre en la
   * transacción de la vitrina. Sin ella, el carrito no da dirección.
   */
  orderUrl?: (tx: Db, storeId: string, orderId: string) => Promise<string | null>
  now?: () => Date
}

export type CartRow = typeof storefrontCart.$inferSelect

const missing = () => new StoreError(404, "NOT_FOUND", "No encontramos ese carrito.")
export const hashOf = (key: string) => createHash("sha256").update(key).digest("hex")
const newKey = () => randomBytes(32).toString("base64url")

const orderOpen = () =>
  new StoreError(
    409,
    "ORDER_OPEN",
    "Ya tienes un pedido por pagar: págalo o déjalo para cambiar tu carrito.",
  )
const cartChanged = (message = "Tu carrito cambió. Míralo otra vez antes de seguir.") =>
  new StoreError(409, "CART_CHANGED", message)

export async function storeOfLink(ownerDb: Db, link: string): Promise<string> {
  const [row] = /^[a-z0-9-]{3,63}$/.test(link)
    ? await ownerDb
        .select({ storeId: storeLink.storeId })
        .from(storeLink)
        .where(and(eq(storeLink.name, link), eq(storeLink.current, true)))
    : []
  if (!row) throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda.")
  return row.storeId
}

/** Corre `fn` con el carrito tomado, si es de esa tienda y la clave es la suya. */
async function inCart<T>(
  deps: StorefrontCartDeps,
  link: string,
  cartId: string,
  key: string,
  fn: (tx: Db, storeId: string, cart: CartRow) => Promise<T>,
): Promise<T> {
  const storeId = await storeOfLink(deps.ownerDb, link)
  return withAgent(deps.appDb, STOREFRONT_ACTOR, storeId, async (tx) =>
    fn(tx, storeId, await cartOfKeyIn(tx, storeId, cartId, key)),
  )
}

/** El carrito de esa tienda cuya clave es esta, tomado hasta que termine la transacción. */
export async function cartOfKeyIn(
  tx: Db,
  storeId: string,
  cartId: string,
  key: string,
): Promise<CartRow> {
  if (!z.uuid().safeParse(cartId).success || !/^[A-Za-z0-9_-]{43}$/.test(key)) throw missing()
  const [cart] = await tx
    .select()
    .from(storefrontCart)
    .where(
      and(
        eq(storefrontCart.id, cartId),
        eq(storefrontCart.storeId, storeId),
        eq(storefrontCart.keyHash, hashOf(key)),
      ),
    )
    .for("update")
  if (!cart) throw missing()
  return cart
}

/* ------------------------------------------------------------------ sus pedidos */

/**
 * Los pedidos de un carrito: los que salieron de él y, con conversación, los de ese chat (el que
 * está por pagar y los anotados desde que el carrito existe). Nunca los de prueba.
 */
export async function cartOrdersIn(tx: Db, storeId: string, cart: CartRow) {
  const rows = await tx
    .select({ order: saleOrder, cartVersion: storefrontCartOrder.cartVersion })
    .from(saleOrder)
    .leftJoin(
      storefrontCartOrder,
      and(eq(storefrontCartOrder.orderId, saleOrder.id), eq(storefrontCartOrder.cartId, cart.id)),
    )
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.test, false),
        or(
          isNotNull(storefrontCartOrder.orderId),
          cart.conversationId
            ? and(
                eq(saleOrder.conversationId, cart.conversationId),
                isNull(saleOrder.exchangeOfId),
                or(eq(saleOrder.state, "to_pay"), gte(saleOrder.createdAt, cart.createdAt)),
              )
            : undefined,
        ),
      ),
    )
    .orderBy(desc(saleOrder.number))
  const pending = rows.find((r) => r.order.state === "to_pay") ?? null
  // Lo elegido ya se pidió: salió un pedido de esta versión (o Sofi anotó uno después del último
  // cambio) y no se anuló.
  const consumed =
    !pending &&
    rows.some(
      (r) =>
        r.order.state !== "cancelled" &&
        (r.cartVersion === null
          ? r.order.createdAt > cart.updatedAt
          : r.cartVersion === cart.version - 1),
    )
  return { rows, pending, consumed }
}

/** Por qué la vitrina no puede dejar un pedido; null si puede. */
async function abandonBlockIn(
  tx: Db,
  order: typeof saleOrder.$inferSelect,
  now: Date,
): Promise<StoreError | null> {
  if (order.createdBy !== STOREFRONT_ACTOR)
    return new StoreError(
      409,
      "ORDER_FROM_STORE",
      "Ese pedido lo anotó la tienda en el chat: pide el cambio ahí.",
    )
  if (order.state !== "to_pay")
    return new StoreError(
      409,
      "ORDER_STATE",
      "Ese pedido ya no se puede dejar desde aquí: escríbele a la tienda.",
    )
  const balance = await balanceIn(tx, order)
  if (balance.pendingCents > 0 || balance.confirmedCents > 0)
    return new StoreError(
      409,
      "PAYMENT_PENDING",
      "Ese pedido tiene un pago en marcha: escríbele a la tienda antes de cambiarlo.",
    )
  // Solo frena un «Pagar ahora» de hace un momento, que quizá se está pagando. Uno viejo o vencido
  // no traba a la clienta: si igual llegara a pagarse, entra como pagado de un pedido anulado y la
  // tienda lo devuelve (nunca se da por pagado otro pedido).
  const [recent] = await tx
    .select({ id: paymentAttempt.id })
    .from(paymentAttempt)
    .where(
      and(
        eq(paymentAttempt.storeId, order.storeId),
        eq(paymentAttempt.orderId, order.id),
        inArray(paymentAttempt.status, ["open", "unknown"]),
        gt(paymentAttempt.updatedAt, new Date(now.getTime() - RECENT_PAYMENT_MS)),
        or(isNull(paymentAttempt.expiresAt), gt(paymentAttempt.expiresAt, now)),
      ),
    )
    .limit(1)
  if (recent)
    return new StoreError(
      409,
      "PAYMENT_PENDING",
      "Acabas de abrir el pago. Si no pagaste, espera unos minutos y vuelve a intentarlo.",
    )
  return null
}

/* ------------------------------------------------------------------------ lo que se ve */

/** Cada línea con su precio de hoy y, si no se puede pedir así, por qué (sin decir de más). */
async function checkLinesIn(tx: Db, storeId: string, lines: StorefrontCartLine[], now: Date) {
  if (lines.length === 0) return []
  const { today, timeZone } = await storeClockIn(tx, storeId, now)
  const rows = await variantPrices(
    tx,
    storeId,
    today,
    lines.map((l) => l.variantId),
    undefined,
    { now },
  )
  const visible = new Set(
    rows.length
      ? (
          await tx
            .select({ id: product.id })
            .from(product)
            .where(
              and(
                eq(product.storeId, storeId),
                eq(product.webVisible, true),
                inArray(
                  product.id,
                  rows.map((r) => r.productId),
                ),
              ),
            )
        ).map((p) => p.id)
      : [],
  )
  const shown = new Map(
    rows
      .filter((r) => visible.has(r.productId) && !r.removedAt && r.status !== "discontinued")
      .map((r) => [r.id, r]),
  )
  const bought = new Map<string, number>()
  for (const line of lines) {
    const row = shown.get(line.variantId)
    if (row) bought.set(row.productId, (bought.get(row.productId) ?? 0) + line.quantity)
  }
  const combo = await comboPercents(tx, [...bought.keys()])
  return lines.map((line) => {
    const row = shown.get(line.variantId)
    if (!row)
      return {
        ...line,
        productId: null,
        productName: null,
        variantName: null,
        unitCents: null,
        listUnitCents: null,
        promotion: null,
        problem: { code: "unavailable", message: "Ese producto ya no está en la web de la tienda" },
      }
    const short = !row.sellsWithoutStock && row.stock < line.quantity
    const picked = autoUnit(
      { ...row.pricing, comboPercentOff: combo.get(row.productId) ?? null },
      bought.get(row.productId)!,
    )
    const offer = picked.reason === "promocion" ? row.pricing.promotion : null
    return {
      ...line,
      productId: row.productId,
      productName: row.productName,
      variantName: row.variantName,
      unitCents: picked.cents,
      /**
       * La promoción con que sale hoy. En una relámpago, su hora de fin, cuántas quedan y la hora
       * del servidor (D14): el contador no se apoya en el reloj del celular.
       */
      promotion: offer
        ? {
            name: offer.name,
            ...(offer.flash
              ? {
                  flash: {
                    endsAt: offer.endsAt.toISOString(),
                    endsText: flashEndsText(timeZone, offer.endsAt, now),
                    serverNow: now.toISOString(),
                    remaining: offer.remaining,
                    unitLimit: offer.unitLimit,
                  },
                }
              : {}),
          }
        : null,
      listUnitCents: row.pricing.listUnitCents,
      problem: !short
        ? null
        : row.stock === 0
          ? // El carrito no separa: si otra lo pidió antes, se agotó estando aquí (antes de pagar).
            { code: "sold_out", message: "Se acaba de agotar: cámbialo o quítalo" }
          : {
              code: "not_enough",
              message: row.stock <= FEW ? `Quedan ${row.stock}` : "No hay tantas: elige menos",
            },
    }
  })
}

/**
 * El problema de una línea dicho para todo el carrito, con lo que es: «Zapatilla urbana · 39 se
 * acaba de agotar…». Bajo la línea basta su mensaje; arriba hay que decir cuál.
 */
function lineProblemText(line: {
  productName: string | null
  variantName: string | null
  problem: { code: string; message: string } | null
}): string {
  if (!line.problem) return ""
  if (line.problem.code !== "sold_out" || !line.productName) return line.problem.message
  const what = [line.productName, line.variantName].filter(Boolean).join(" · ")
  return `${what} se acaba de agotar. Cámbialo o quítalo de tu carrito.`
}

/** La forma de entrega elegida, revisada contra la de hoy: su zona, fecha/franja y dirección. */
async function resolveDeliveryIn(
  tx: Db,
  storeId: string,
  input: StorefrontCartDelivery,
  today: string,
) {
  const fail = (field: string, message: string): never => {
    throw new StoreError(400, "VALIDATION_ERROR", message, { [field]: message })
  }
  const [method] = await tx
    .select()
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.id, input.deliveryMethodId),
        eq(storeDeliveryMethod.storeId, storeId),
        eq(storeDeliveryMethod.isActive, true),
      ),
    )
  if (!method) return fail("deliveryMethodId", "Esa forma de entrega ya no está: elige otra")
  if (method.cost === "negotiated")
    return fail("deliveryMethodId", "Ese envío se acuerda con la tienda: elige otro o escríbele")
  const by = zoneKindOf(method)
  if (by === "district" && !input.district) return fail("district", "Elige tu distrito")
  const zone = by === "zone" ? input.zone : null
  const district = by === "district" ? input.district : null
  const price = deliveryPriceOf(method, { zone, district, listCents: null })
  if (!price.ok) return fail(by === "district" ? "district" : "zone", price.message)
  let address = ""
  if (method.type === "ParcelService") {
    if (!input.agency) fail("agency", "Elige la agencia")
    if (!input.destination) fail("destination", "Escribe la ciudad de destino")
    if (!input.pickupName) fail("pickupName", "Escribe quién recoge")
    const agency =
      agencyOf(method, input.agency) ?? fail("agency", "Esa agencia no es de las de la tienda")
    const document =
      documentOf(input.pickupDocument) ??
      fail("pickupDocument", "Escribe el DNI (8 números) o el carné de extranjería")
    address = pickupLine(agency, input.destination, input.pickupName, document)
  } else if (method.type !== "OnSitePickup") {
    if (input.address.length < 5) fail("address", "Escribe tu dirección")
    address = district ? `${input.address}, ${districtNameOf(district)}` : input.address
  }
  const deliverOn = method.type === "ParcelService" ? null : (input.deliverOn ?? null)
  const slot = method.type === "ParcelService" ? null : (input.slot ?? null)
  if (deliverOn) {
    if (deliverOn < today) fail("deliverOn", "Elige hoy o un día que viene")
    const holiday = await holidaysIn(tx, storeId, deliverOn, deliverOn)
    if (holiday.has(deliverOn)) fail("deliverOn", "Ese día la tienda no reparte: elige otro")
  }
  if (slot) await checkSlotIn(tx, storeId, slot, null)
  return { method, zone, district, deliverOn, slot, address: address.slice(0, 300) }
}

/** «10 a. m. a 2 p. m.» o «2 a 7 p. m.», como en el prototipo. */
export function friendlySlot(slot: { start: number; end: number }): string {
  const part = (minutes: number) => {
    const h24 = Math.floor(minutes / 60) % 24
    const m = minutes % 60
    const period = h24 < 12 ? "a. m." : "p. m."
    const h12 = h24 % 12 || 12
    return { num: m ? `${h12}:${String(m).padStart(2, "0")}` : String(h12), period }
  }
  const a = part(slot.start)
  const b = part(slot.end)
  return a.period === b.period
    ? `${a.num} a ${b.num} ${b.period}`
    : `${a.num} ${a.period} a ${b.num} ${b.period}`
}

/** Los próximos 3 días hábiles desde mañana (sin feriados de la tienda), con su nombre corto. */
function openDaysOf(today: string, holidays: ReadonlyMap<string, string>) {
  const out: { date: string; label: string }[] = []
  const fmt = new Intl.DateTimeFormat("es-PE", { weekday: "long", timeZone: "UTC" })
  for (let i = 1; i <= 21 && out.length < 3; i++) {
    const date = addDays(today, i)
    if (holidays.has(date)) continue
    const word = i === 1 ? "Mañana" : fmt.format(new Date(`${date}T12:00:00Z`))
    out.push({ date, label: word.charAt(0).toUpperCase() + word.slice(1) })
  }
  return out
}

/** Qué se elige para saber el precio del envío: el distrito, el nombre de la zona o nada. */
function zoneKindOf(method: typeof storeDeliveryMethod.$inferSelect) {
  if (method.cost !== "by_zone") return null
  const byKm = method.zones.some((z) => z.maxKm != null)
  return !byKm && method.zones.some((z) => z.districts?.length) ? "district" : "zone"
}

async function paymentMethodsIn(tx: Db, storeId: string) {
  return (
    await tx
      .select({
        id: storePaymentMethod.id,
        name: storePaymentMethod.name,
        kind: storePaymentMethod.kind,
        collection: storePaymentMethod.collection,
        phone: storePaymentMethod.phone,
        alias: storePaymentMethod.alias,
        holder: storePaymentMethod.holder,
        cci: storePaymentMethod.cci,
        accountNumber: storePaymentMethod.accountNumber,
        details: storePaymentMethod.details,
      })
      .from(storePaymentMethod)
      .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.isActive, true)))
      .orderBy(asc(storePaymentMethod.createdAt))
  ).sort((a, b) => COLLECTION_RANK[a.collection] - COLLECTION_RANK[b.collection])
}

function orderInputOf(
  cart: CartRow,
  resolved: Awaited<ReturnType<typeof resolveDeliveryIn>>,
  paymentMethodId: string,
  paysWithCents: number | null = null,
) {
  const delivery = cart.delivery!
  return orderInput.parse({
    customerName: delivery.customerName,
    customerPhone: delivery.customerPhone,
    channel: "other",
    address: resolved.address,
    notes: delivery.notes,
    lines: cart.lines.map((l) => ({ ...l, unitCents: null, gift: false })),
    deliveryMethodId: delivery.deliveryMethodId,
    zone: resolved.zone,
    district: resolved.district,
    deliverOn: resolved.deliverOn,
    slot: resolved.slot,
    paymentMethodId,
    paysWithCents,
  })
}

/**
 * Cotiza en el servidor (`quoteOrderIn`, la misma cuenta de «Pagar ahora») la forma de entrega y
 * zona/distrito elegidos mientras la clienta todavía no termina de escribir su nombre o dirección.
 */
async function previewQuoteIn(
  tx: Db,
  storeId: string,
  lines: StorefrontCartLine[],
  method: typeof storeDeliveryMethod.$inferSelect | undefined,
  selection: { zone: string | null; district: string | null },
  paymentMethodId: string | undefined,
  today: string,
  conversationId: string | null,
) {
  if (!method || method.cost === "negotiated" || lines.length === 0 || !paymentMethodId) return null
  const by = zoneKindOf(method)
  const district = by === "district" ? selection.district : null
  const zone = by === "zone" ? selection.zone : null
  const missingChoice = (by === "district" && !district) || (by === "zone" && !zone)
  const fallbackDistrict =
    missingChoice && by === "district" ? (method.zones[0]?.districts?.[0] ?? null) : district
  const fallbackZone = missingChoice && by === "zone" ? (method.zones[0]?.name ?? null) : zone
  if ((by === "district" && !fallbackDistrict) || (by === "zone" && !fallbackZone)) return null
  const parsed = orderInput.safeParse({
    customerName: "Clienta",
    customerPhone: "",
    channel: "other",
    address: "",
    notes: "",
    lines: lines.map((l) => ({ ...l, unitCents: null, gift: false })),
    deliveryMethodId: method.id,
    zone: fallbackZone,
    district: fallbackDistrict,
    paymentMethodId,
  })
  if (!parsed.success) return null
  const result = await quoteOrderIn(tx, storeId, parsed.data, today, { conversationId })
  if (!result.quote) return null
  const placeLabel = missingChoice
    ? null
    : by === "district" && district
      ? districtNameOf(district)
      : by === "zone"
        ? (result.zone?.name ?? zone)
        : null
  return {
    deliveryMethodId: method.id,
    zone,
    district,
    placeLabel,
    subtotalCents: result.quote.subtotalCents,
    deliveryCents: missingChoice ? null : result.quote.deliveryCents,
    totalCents: missingChoice ? null : result.quote.totalCents,
    freeFromCents: missingChoice ? null : result.freeFromCents,
  }
}

async function viewIn(deps: StorefrontCartDeps, tx: Db, storeId: string, cart: CartRow) {
  const now = deps.now?.() ?? new Date()
  const { currency } = await storeRow(tx, storeId)
  const today = await todayIn(tx, storeId, now)
  const { rows, pending, consumed } = await cartOrdersIn(tx, storeId, cart)
  const chosen = consumed ? [] : cart.lines
  // Con un pedido por pagar, lo suyo ya está separado: el stock no se vuelve a revisar contra él.
  const lines = (await checkLinesIn(tx, storeId, chosen, now)).map((line) =>
    pending && line.problem?.code !== "unavailable" ? { ...line, problem: null } : line,
  )
  const payments = await paymentMethodsIn(tx, storeId)
  const methods = await tx
    .select()
    .from(storeDeliveryMethod)
    .where(and(eq(storeDeliveryMethod.storeId, storeId), eq(storeDeliveryMethod.isActive, true)))
    .orderBy(asc(storeDeliveryMethod.createdAt))
  let quote: {
    subtotalCents: number
    deliveryCents: number
    totalCents: number
    freeFromCents: number | null
  } | null = null
  /** Lo que falta para poder pedir; null si está todo (o ya está pedido). */
  let problem: string | null = null
  const wrong = lines.find((l) => l.problem)?.problem
  if (!pending) {
    if (lines.length === 0) problem = "Tu carrito está vacío"
    else if (wrong) problem = lineProblemText(lines.find((l) => l.problem)!)
    else if (!cart.delivery) problem = "Elige cómo te llega"
    else if (!payments[0]) problem = "La tienda todavía no recibe pedidos por la web: escríbele"
    else {
      try {
        const resolved = await resolveDeliveryIn(tx, storeId, cart.delivery, today)
        const result = await quoteOrderIn(
          tx,
          storeId,
          orderInputOf(cart, resolved, payments[0].id),
          today,
          { now, conversationId: cart.conversationId },
        )
        if (result.quote)
          quote = {
            subtotalCents: result.quote.subtotalCents,
            deliveryCents: result.quote.deliveryCents,
            totalCents: result.quote.totalCents,
            freeFromCents: result.freeFromCents,
          }
        else
          problem =
            Object.values(result.fields ?? {})[0] ?? "Revisa tu carrito: algo cambió en la tienda"
      } catch (error) {
        if (!(error instanceof StoreError) || error.code !== "VALIDATION_ERROR") throw error
        problem = error.message
      }
    }
  }
  const firstOrderable = methods.find((m) => m.cost !== "negotiated")
  const defaultQuote =
    !pending && !quote && !wrong && chosen.length > 0 && payments[0] && firstOrderable
      ? await previewQuoteIn(
          tx,
          storeId,
          chosen,
          firstOrderable,
          // Sin lugar elegido no se cotiza el envío de un distrito al azar: solo lo que lleva.
          { district: null, zone: null },
          payments[0].id,
          today,
          cart.conversationId,
        )
      : null
  const subtotalCents =
    quote?.subtotalCents ??
    defaultQuote?.subtotalCents ??
    (lines.length > 0 && lines.every((l) => l.unitCents !== null)
      ? lines.reduce((sum, l) => sum + (l.unitCents ?? 0) * l.quantity, 0)
      : null)
  let order = null
  if (pending) {
    const o = pending.order
    const orderLines = await tx
      .select({
        productId: saleOrderLine.productId,
        variantId: saleOrderLine.variantId,
        productName: saleOrderLine.productName,
        variantName: saleOrderLine.variantName,
        quantity: saleOrderLine.quantity,
        unitCents: saleOrderLine.unitCents,
      })
      .from(saleOrderLine)
      .where(and(eq(saleOrderLine.storeId, storeId), eq(saleOrderLine.orderId, o.id)))
      .orderBy(asc(saleOrderLine.position))
    order = {
      id: o.id,
      code: o.code,
      state: o.state,
      customerName: o.customerName.split(/\s+/)[0] ?? "",
      subtotalCents: o.subtotalCents,
      discountCents: o.discountCents,
      totalCents: o.totalCents,
      deliveryCents: o.deliveryCents,
      advanceCents: o.advanceCents,
      deliveryName: o.deliveryName,
      deliveryZone: o.deliveryZone,
      deliverOn: o.deliverOn,
      slot:
        o.slotStart !== null && o.slotEnd !== null
          ? {
              start: o.slotStart,
              end: o.slotEnd,
              label: friendlySlot({ start: o.slotStart, end: o.slotEnd }),
            }
          : null,
      paymentName: o.paymentName,
      paymentCollection: o.paymentCollection,
      // «Pagar ahora» va solo si se pidió con el link o hay un adelanto por pagar con él.
      paysOnline: o.paymentCollection === "link" || o.advanceCents > 0,
      heldUntil: o.heldUntil,
      lines: orderLines.map((l) => ({ ...l })),
      canAbandon: !(await abandonBlockIn(tx, o, now)),
      url:
        o.createdBy === STOREFRONT_ACTOR
          ? ((await deps.orderUrl?.(tx, storeId, o.id)) ?? null)
          : null,
    }
  }
  const slots = await storeSlotsIn(tx, storeId)
  const holidays = await holidaysIn(tx, storeId, today, addDays(today, 30))
  const holdHours = await holdHoursIn(tx, storeId)
  const issuesInvoices = await issuesInvoicesIn(tx, storeId)
  // Llegó desde su chat de WhatsApp con la tienda: la vitrina le ofrece seguir ahí.
  const [chat] = cart.conversationId
    ? await tx
        .select({ channel: conversation.channel })
        .from(conversation)
        .where(and(eq(conversation.id, cart.conversationId), eq(conversation.storeId, storeId)))
    : []
  const lastOrderUrl =
    !pending && rows[0]?.order.createdBy === STOREFRONT_ACTOR
      ? ((await deps.orderUrl?.(tx, storeId, rows[0].order.id)) ?? null)
      : null
  return {
    cart: {
      id: cart.id,
      version: cart.version,
      state: pending ? ("ordered" as const) : ("editing" as const),
      fromWhatsapp: chat?.channel === "whatsapp",
      currency,
      lines,
      subtotalCents,
      delivery: cart.delivery,
      quote,
      defaultQuote,
      problem,
      order,
      orders: rows.map(({ order: o }, i) => ({
        id: o.id,
        code: o.code,
        state: o.state,
        totalCents: o.totalCents,
        createdAt: o.createdAt,
        url: i === 0 ? lastOrderUrl : null,
      })),
    },
    options: {
      holdHours,
      issuesInvoices,
      days: openDaysOf(today, holidays),
      slots: slots.map((s) => ({ start: s.start, end: s.end, label: friendlySlot(s) })),
      deliveries: methods.map((m) => {
        const directPrice =
          m.cost === "free" || m.cost === "fixed" ? deliveryPriceOf(m, { zone: null }) : null
        return {
          id: m.id,
          name: m.name,
          type: m.type,
          details: m.details,
          eta: m.eta,
          openingHours: m.openingHours,
          cost: m.cost,
          priceCents: directPrice?.ok ? directPrice.listCents : null,
          freeFromCents: freeFromOf(m, null),
          /** Lo que se acuerda en el chat no se pide desde la web. */
          orderable: m.cost !== "negotiated",
          zoneBy: zoneKindOf(m),
          zones:
            m.cost === "by_zone"
              ? m.zones.map((z) => ({
                  name: z.name,
                  priceCents: z.priceCents,
                  freeFromCents: freeFromOf(m, z),
                  /**
                   * Lo que pagaría de envío con este carrito (la regla de `quote`): 0 si ya sale
                   * gratis ahí. Null mientras no se sabe cuánto lleva.
                   */
                  cents:
                    subtotalCents === null
                      ? null
                      : freeByPolicy(
                            { listCents: z.priceCents, freeFromCents: freeFromOf(m, z) },
                            subtotalCents,
                          )
                        ? 0
                        : z.priceCents,
                  /** La tienda da envío gratis, pero esta zona no cuenta. */
                  freeNotHere: m.freeFromCents !== null && freeFromOf(m, z) === null,
                  districts: (z.districts ?? []).map((code) => ({
                    code,
                    name: districtNameOf(code),
                  })),
                }))
              : [],
          agencies: m.agencies,
        }
      }),
      payments,
    },
  }
}

/* ------------------------------------------------------------------ las operaciones */

/** Solo lo que la tienda muestra en la web entra al carrito; el stock avisa, no impide elegir. */
/**
 * Lo que se elige tiene que estar en la web. Una talla o un color nuevos (o más de lo que ya
 * tenía), además, tienen que alcanzar: si no hay, no se cambia (lo de antes queda como estaba).
 */
async function mustBeShownIn(
  tx: Db,
  storeId: string,
  lines: StorefrontCartLine[],
  now: Date,
  before: StorefrontCartLine[] = [],
) {
  const checked = await checkLinesIn(tx, storeId, lines, now)
  const had = new Map<string, number>()
  for (const line of before) had.set(line.variantId, (had.get(line.variantId) ?? 0) + line.quantity)
  const fields: Record<string, string> = {}
  checked.forEach((line, i) => {
    if (line.problem?.code === "unavailable") fields[`lines.${i}.variantId`] = line.problem.message
    else if (line.problem && line.quantity > (had.get(line.variantId) ?? 0))
      fields[`lines.${i}.${had.has(line.variantId) ? "quantity" : "variantId"}`] =
        line.problem.code === "sold_out" ? "Esa no hay: elige otra" : line.problem.message
  })
  const first = Object.values(fields)[0]
  if (first) throw new StoreError(400, "VALIDATION_ERROR", first, fields)
}

async function saveIn(
  tx: Db,
  cart: CartRow,
  change: Partial<Pick<CartRow, "lines" | "delivery" | "promotionPostId">>,
): Promise<CartRow> {
  const [saved] = await tx
    .update(storefrontCart)
    .set({ ...change, version: cart.version + 1, updatedAt: sql`now()` })
    .where(eq(storefrontCart.id, cart.id))
    .returning()
  return saved!
}

/** El id de la publicación si es de esa tienda; si no existe o es de otra, null. */
async function postOfStore(tx: Db, storeId: string, postId: string | undefined) {
  if (!postId) return null
  const [post] = await tx
    .select({ id: promotionPost.id })
    .from(promotionPost)
    .where(and(eq(promotionPost.storeId, storeId), eq(promotionPost.id, postId)))
  return post?.id ?? null
}

/** Alta sin cuenta: la clave se devuelve solo aquí. */
export async function createCart(
  deps: StorefrontCartDeps,
  link: string,
  input: z.infer<typeof newCartInput>,
) {
  const storeId = await storeOfLink(deps.ownerDb, link)
  return withAgent(deps.appDb, STOREFRONT_ACTOR, storeId, async (tx) => {
    await mustBeShownIn(tx, storeId, input.lines, deps.now?.() ?? new Date())
    const key = newKey()
    // Una publicación que no es de esta tienda se ignora: el carrito sigue sin origen.
    const post = await postOfStore(tx, storeId, input.promotionPostId)
    const [cart] = await tx
      .insert(storefrontCart)
      .values({
        storeId,
        keyHash: hashOf(key),
        lines: input.lines,
        promotionPostId: post,
      })
      .returning()
    return { key, ...(await viewIn(deps, tx, storeId, cart!)) }
  })
}

export async function readCart(
  deps: StorefrontCartDeps,
  link: string,
  cartId: string,
  key: string,
) {
  return inCart(deps, link, cartId, key, (tx, storeId, cart) => viewIn(deps, tx, storeId, cart))
}

/** Las líneas se reemplazan enteras. Lo que se pidió ya no está: lo nuevo es otro pedido. */
export async function setCartLines(
  deps: StorefrontCartDeps,
  link: string,
  cartId: string,
  key: string,
  input: z.infer<typeof cartLinesInput>,
) {
  return inCart(deps, link, cartId, key, async (tx, storeId, cart) => {
    if ((await cartOrdersIn(tx, storeId, cart)).pending) throw orderOpen()
    if (input.version !== cart.version) throw cartChanged()
    await mustBeShownIn(tx, storeId, input.lines, deps.now?.() ?? new Date(), cart.lines)
    const post = await postOfStore(tx, storeId, input.promotionPostId)
    return viewIn(
      deps,
      tx,
      storeId,
      await saveIn(tx, cart, {
        lines: input.lines,
        // Una publicación ajena se ignora; sin `?p=` queda la que el carrito ya tenía.
        ...(post ? { promotionPostId: post } : {}),
      }),
    )
  })
}

export async function setCartDelivery(
  deps: StorefrontCartDeps,
  link: string,
  cartId: string,
  key: string,
  input: z.infer<typeof cartDeliveryInput>,
) {
  return inCart(deps, link, cartId, key, async (tx, storeId, cart) => {
    const { pending, consumed } = await cartOrdersIn(tx, storeId, cart)
    if (pending) throw orderOpen()
    const { version: seen, ...delivery } = input
    if (seen !== cart.version) throw cartChanged()
    const today = await todayIn(tx, storeId, deps.now?.() ?? new Date())
    await resolveDeliveryIn(tx, storeId, delivery, today)
    // Cambiar la entrega después de pedir no devuelve al carrito lo ya pedido.
    const saved = await saveIn(tx, cart, { delivery, ...(consumed ? { lines: [] } : {}) })
    return viewIn(deps, tx, storeId, saved)
  })
}

/**
 * Lo que lleva el carrito (o su pedido por pagar) en palabras, una línea por producto, con el
 * precio que da el servidor: «Botín de cuero marrón talla 40 (S/ 219)». El color va como valor y
 * las demás opciones con su nombre («talla 40»). Es lo que dice el mensaje de WhatsApp.
 */
export async function cartWordsIn(
  tx: Db,
  storeId: string,
  cart: CartRow,
): Promise<{ orderCode: string | null; items: string[] }> {
  const { pending, consumed } = await cartOrdersIn(tx, storeId, cart)
  const { currency } = await storeRow(tx, storeId)
  const lines: {
    variantId: string | null
    productName: string
    variantName: string | null
    quantity: number
    unitCents: number | null
  }[] = pending
    ? await tx
        .select({
          variantId: saleOrderLine.variantId,
          productName: saleOrderLine.productName,
          variantName: saleOrderLine.variantName,
          quantity: saleOrderLine.quantity,
          unitCents: saleOrderLine.unitCents,
        })
        .from(saleOrderLine)
        .where(and(eq(saleOrderLine.storeId, storeId), eq(saleOrderLine.orderId, pending.order.id)))
        .orderBy(asc(saleOrderLine.position))
    : consumed
      ? []
      : (await checkLinesIn(tx, storeId, cart.lines, new Date())).flatMap((l) =>
          l.productName ? [{ ...l, productName: l.productName }] : [],
        )
  const ids = lines.flatMap((l) => (l.variantId ? [l.variantId] : []))
  const shapes = ids.length
    ? await tx
        .select({
          id: productVariant.id,
          values: productVariant.optionValues,
          options: product.options,
          colorOption: product.colorOption,
        })
        .from(productVariant)
        .innerJoin(product, eq(product.id, productVariant.productId))
        .where(and(eq(productVariant.storeId, storeId), inArray(productVariant.id, ids)))
    : []
  const shapeOf = new Map(shapes.map((s) => [s.id, s]))
  const items = lines.map((l) => {
    const shape = l.variantId ? shapeOf.get(l.variantId) : undefined
    const variant = shape
      ? shape.values
          .map((value, i) =>
            i === shape.colorOption || !shape.options[i]?.name
              ? value.toLowerCase()
              : `${shape.options[i]!.name.toLowerCase()} ${value}`,
          )
          .join(" ")
      : (l.variantName ?? "").replace(/\s*·\s*/g, " ").toLowerCase()
    const name = [l.productName, variant && variant !== "única" ? variant : ""]
      .filter(Boolean)
      .join(" ")
    const price = l.unitCents !== null ? ` (${formatMoney(l.unitCents, currency)})` : ""
    return `${l.quantity > 1 ? `${l.quantity} × ` : ""}${name}${price}`
  })
  return { orderCode: pending?.order.code ?? null, items }
}

/** Cotización de envío y total en el servidor mientras la clienta elige método, zona o distrito. */
export async function quoteCart(
  deps: StorefrontCartDeps,
  link: string,
  cartId: string,
  key: string,
  input: z.infer<typeof cartQuoteInput>,
) {
  return inCart(deps, link, cartId, key, async (tx, storeId, cart) => {
    const now = deps.now?.() ?? new Date()
    const today = await todayIn(tx, storeId, now)
    const { pending, consumed } = await cartOrdersIn(tx, storeId, cart)
    const chosen = pending || consumed ? [] : cart.lines
    const lines = await checkLinesIn(tx, storeId, chosen, now)
    if (lines.length === 0 || lines.some((l) => l.problem)) return { quote: null }
    const [method] = await tx
      .select()
      .from(storeDeliveryMethod)
      .where(
        and(
          eq(storeDeliveryMethod.id, input.deliveryMethodId),
          eq(storeDeliveryMethod.storeId, storeId),
          eq(storeDeliveryMethod.isActive, true),
        ),
      )
    const payments = await paymentMethodsIn(tx, storeId)
    return {
      quote: await previewQuoteIn(
        tx,
        storeId,
        chosen,
        method,
        { zone: input.zone, district: input.district },
        payments[0]?.id,
        today,
        cart.conversationId,
      ),
    }
  })
}

/**
 * Pide lo que hay en el carrito. Todo en una transacción y con el turno de la tienda tomado: lo
 * libre se cuenta y se separa sin que otro pedido se meta entre medio. Repetir el envío de la
 * misma versión devuelve lo que ya hay, sin armar otro.
 */
export async function orderCart(
  deps: StorefrontCartDeps,
  link: string,
  cartId: string,
  key: string,
  input: z.infer<typeof cartOrderInput>,
) {
  return inCart(deps, link, cartId, key, async (tx, storeId, cart) => {
    await lockOrderNumbers(tx, storeId)
    const { rows, pending, consumed } = await cartOrdersIn(tx, storeId, cart)
    if (rows.some((r) => r.cartVersion === input.version))
      return { created: false, ...(await viewIn(deps, tx, storeId, cart)) }
    if (pending) throw orderOpen()
    if (input.version !== cart.version) throw cartChanged()
    if (consumed || cart.lines.length === 0)
      throw new StoreError(400, "VALIDATION_ERROR", "Tu carrito está vacío", {
        lines: "Tu carrito está vacío",
      })
    if (!cart.delivery)
      throw new StoreError(400, "VALIDATION_ERROR", "Elige cómo te llega", {
        deliveryMethodId: "Elige cómo te llega",
      })
    const now = deps.now?.() ?? new Date()
    const today = await todayIn(tx, storeId, now)
    // Cada pedido de la web separa stock: con demasiados por pagar a la vez, se frena (que nadie
    // deje a la tienda sin nada que vender abriendo carritos).
    const [open] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(saleOrder)
      .where(
        and(
          eq(saleOrder.storeId, storeId),
          eq(saleOrder.createdBy, STOREFRONT_ACTOR),
          eq(saleOrder.state, "to_pay"),
          gt(saleOrder.heldUntil, now),
        ),
      )
    if (open!.n >= OPEN_WEB_ORDERS)
      throw new StoreError(
        429,
        "TOO_MANY",
        "La tienda tiene muchos pedidos por pagar ahora. Escríbele para separarlo.",
      )
    const fields: Record<string, string> = {}
    ;(await checkLinesIn(tx, storeId, cart.lines, now)).forEach((line, i) => {
      if (line.problem)
        fields[`lines.${i}.${line.problem.code === "unavailable" ? "variantId" : "quantity"}`] =
          lineProblemText(line)
    })
    const first = Object.values(fields)[0]
    if (first) throw new StoreError(409, "CART_UNAVAILABLE", first, fields)
    const resolved = await resolveDeliveryIn(tx, storeId, cart.delivery, today)
    const order = orderInputOf(cart, resolved, input.paymentMethodId, input.paysWithCents ?? null)
    // D12: el precio lo pone el servidor al pedir. Si lo que la clienta tenía a la vista ya no vale
    // (terminó la oferta, se acabaron las unidades), se le muestra el nuevo total antes de pedir.
    if (input.seenTotalCents != null) {
      const quoted = await quoteOrderIn(tx, storeId, order, await todayIn(tx, storeId, now), {
        now,
      })
      if (quoted.quote && quoted.quote.totalCents !== input.seenTotalCents)
        throw cartChanged(
          "Cambió el precio de algo de tu carrito (una oferta terminó). Revisa tu total.",
        )
    }
    const [previous] = await tx
      .select({ customerId: saleOrder.customerId })
      .from(storefrontCartOrder)
      .innerJoin(saleOrder, eq(saleOrder.id, storefrontCartOrder.orderId))
      .where(eq(storefrontCartOrder.cartId, cart.id))
      .orderBy(desc(storefrontCartOrder.cartVersion))
      .limit(1)
    let created: Awaited<ReturnType<typeof createOrderIn>>
    try {
      created = await createOrderIn(tx, storeId, STOREFRONT_ACTOR, order, {
        now,
        conversationId: cart.conversationId,
        cartCustomerId: previous?.customerId,
        promotionPostId: cart.promotionPostId,
      })
    } catch (error) {
      // La regla de la tienda para pagar al recibir se escribe para el equipo: aquí va en simple.
      if (error instanceof StoreError && error.fields?.paymentMethodId) {
        const message = "Con ese medio no se puede pagar este pedido: elige otro"
        throw new StoreError(400, "VALIDATION_ERROR", message, { paymentMethodId: message })
      }
      throw error
    }
    await tx
      .insert(storefrontCartOrder)
      .values({ storeId, cartId: cart.id, orderId: created.id, cartVersion: cart.version })
    // Las líneas se guardan: si el pedido se anula (o vence sin pago), se puede volver a pedir.
    const saved = await saveIn(tx, cart, {})
    return { created: true, ...(await viewIn(deps, tx, storeId, saved)) }
  })
}

/** Deja el pedido por pagar: se anula y lo separado se libera. Dejarlo dos veces no cambia nada. */
export async function abandonCartOrder(
  deps: StorefrontCartDeps,
  link: string,
  cartId: string,
  key: string,
  input: z.infer<typeof cartAbandonInput>,
) {
  return inCart(deps, link, cartId, key, async (tx, storeId, cart) => {
    const { rows } = await cartOrdersIn(tx, storeId, cart)
    const found = rows.find((r) => r.order.id === input.orderId)?.order
    if (!found) throw new StoreError(404, "NOT_FOUND", "Ese pedido no es de este carrito.")
    if (found.state === "cancelled") return viewIn(deps, tx, storeId, cart)
    const now = deps.now?.() ?? new Date()
    const early = await abandonBlockIn(tx, found, now)
    if (early) throw early
    // Con el pedido tomado se mira otra vez: un pago pudo empezar entre medio.
    const order = await lockOrder(tx, storeId, found.id).catch((error) => {
      throw error instanceof StoreError && error.code === "NOT_FOUND" ? cartChanged() : error
    })
    // Venció y gestorIA lo anuló entre medio: ya quedó como pedía.
    if (order.state === "cancelled") return viewIn(deps, tx, storeId, cart)
    const blocked = await abandonBlockIn(tx, order, now)
    if (blocked) throw blocked
    await cancelOrderIn(tx, storeId, STOREFRONT_ACTOR, order.id, "Lo dejó desde la web", {
      mayCancelPaid: false,
      notify: false,
    })
    return viewIn(deps, tx, storeId, await saveIn(tx, cart, {}))
  })
}

/* --------------------------------------------------------------------- con Sofi */

/**
 * Abre el carrito de una conversación, para que el servidor le mande su link a la clienta. Corre
 * como Sofi (`withAgent`): la web no puede atar un carrito a un chat.
 */
export async function createConversationCartIn(tx: Db, storeId: string, conversationId: string) {
  const [chat] = await tx
    .select({ channel: conversation.channel })
    .from(conversation)
    .where(and(eq(conversation.id, conversationId), eq(conversation.storeId, storeId)))
  if (!chat || chat.channel === "test")
    throw new StoreError(404, "NOT_FOUND", "No encontramos esa conversación")
  const key = newKey()
  const [cart] = await tx
    .insert(storefrontCart)
    .values({ storeId, conversationId, keyHash: hashOf(key) })
    .returning({ id: storefrontCart.id })
  return { id: cart!.id, key }
}

/** Lo que la clienta tiene elegido en la web y todavía no pidió: dato para Sofi. */
export async function conversationCartLinesIn(
  tx: Db,
  storeId: string,
  conversationId: string,
): Promise<StorefrontCartLine[]> {
  const [cart] = await tx
    .select()
    .from(storefrontCart)
    .where(
      and(eq(storefrontCart.storeId, storeId), eq(storefrontCart.conversationId, conversationId)),
    )
    .orderBy(desc(storefrontCart.updatedAt))
    .limit(1)
  if (!cart) return []
  const { pending, consumed } = await cartOrdersIn(tx, storeId, cart)
  return pending || consumed ? [] : cart.lines
}
