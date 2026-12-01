import {
  type Db,
  MAX_PHOTO_BYTES,
  PAYMENT_COLLECTIONS,
  PAYMENT_TYPE_CODES,
  type PaymentCollection,
  type PaymentKind,
  type PaymentTypeCode,
  storeEvent,
  storePaymentMethod,
  storePaymentQr,
  store as storeTable,
} from "@gestoria/db"
import { and, count, eq, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { imageType } from "./catalog.js"
import { cciProblem, cciText } from "./cci.js"
import { type Storage, storedBytes } from "./files.js"
import { paymentQrKey } from "./keys.js"
import { MediaOff } from "./media.js"
import { inStore, StoreError } from "./stores.js"

/**
 * Cobros (lienzos «gestorIA · Configuración, de nuevo», tablero 6, y «gestorIA · Cobros sin país»;
 * ADR 0232): cada forma de cobro por su tipo y con sus datos, sin atarse a un país. La billetera
 * con el nombre que escribe la tienda, su celular (E.164, de cualquier país) o su alias, su
 * titular y su QR; la transferencia con su banco escrito, su cuenta y su código interbancario, que
 * se revisa con sus dígitos de control solo si es un CCI del Perú (`checksCci`); el efectivo y el
 * POS al recibir, con una nota. Lo que Sofi envía para pagar (`details`) lo arma el servidor con
 * esos datos: Sofi lee lo mismo que antes.
 *
 * Los tipos de UN/CEFACT 4461 y el orden de cobro de Sofi (link, captura, al recibir) no cambian:
 * cada forma lleva su tipo y su manera de confirmarse fijos (`KIND_RULES`), y «otro» elige.
 */

/** Lo más que una tienda puede tener de cada lista (también las formas de entrega). */
export const MAX_METHODS = 30

/**
 * Los nombres de los bancos de la lista de antes, por su código de entidad del CCI. Solo para lo
 * que todavía llega con `bankCode` (una pantalla abierta antes del cambio); la migración 0145 pasó
 * lo guardado. Se quita con `bank_code`, en la entrega siguiente.
 */
const LEGACY_BANK_NAMES: Record<string, string> = {
  "002": "BCP",
  "003": "Interbank",
  "011": "BBVA",
  "009": "Scotiabank",
  "018": "Banco de la Nación",
  "038": "BanBif",
  "035": "Pichincha",
  "023": "Banco de Comercio",
  "053": "GNB",
  "056": "Santander",
  "007": "Citibank",
  "803": "Caja Arequipa",
  "802": "Caja Trujillo",
  "805": "Caja Sullana",
}

/** «wallet», o «yape» y «plin» de antes (los puede escribir la imagen anterior al desplegar). */
export function isWallet(kind: string): boolean {
  return kind === "wallet" || kind === "yape" || kind === "plin"
}

/** Cada forma con su tipo de 4461 y su manera de confirmarse (lo mismo exige la base). */
export const KIND_RULES: Record<
  "wallet" | "transfer" | "cash" | "pos",
  { typeCode: PaymentTypeCode; collection: PaymentCollection; name: string }
> = {
  wallet: { typeCode: "68", collection: "proof", name: "Billetera" },
  transfer: { typeCode: "30", collection: "proof", name: "Transferencia" },
  cash: { typeCode: "10", collection: "on_delivery", name: "Efectivo al recibir" },
  pos: { typeCode: "48", collection: "on_delivery", name: "Tarjeta con tu POS" },
}

/**
 * Si el código interbancario de la tienda es un CCI del Perú, que se revisa con sus dígitos: la
 * tienda es del Perú o, sin país guardado, vende en soles (decisión 15). En otro país no se revisa.
 */
export function checksCci(store: { country: string | null; currency: string }): boolean {
  return store.country ? store.country === "PE" : store.currency === "PEN"
}

/** «+51987654321» → «987 654 321». Otro país, tal cual. */
export function phoneText(e164: string): string {
  const peru = /^\+51(9\d{2})(\d{3})(\d{3})$/.exec(e164)
  return peru ? `${peru[1]} ${peru[2]} ${peru[3]}` : e164
}

const holder = z
  .string("Escribe a nombre de quién está")
  .trim()
  .min(1, "Escribe a nombre de quién está, como aparece en la app")
  .max(80, "Máximo 80 caracteres")
const isActive = z.boolean().default(true)
const note = z.string().trim().max(300, "Máximo 300 caracteres").default("")
/** Un texto opcional: vacío es null. */
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres`)
    .nullish()
    .transform((value) => value || null)

/** El celular de la billetera, en E.164 con el código de su país (ITU-T E.164). */
const walletPhone = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, "Escribe el celular con el código de su país")
  .nullish()
  .transform((value) => value || null)

const walletInput = z
  .object({
    kind: z.literal("wallet"),
    name: z
      .string("Escribe el nombre de tu billetera")
      .trim()
      .min(1, "Escribe el nombre de tu billetera")
      .max(40, "Máximo 40 caracteres"),
    phone: walletPhone,
    alias: optional(80),
    holder,
    isActive,
  })
  .refine((input) => input.phone || input.alias, {
    message: "Escribe el celular o el alias con el que cobras",
    path: ["phone"],
  })

/** Yape y Plin como llegan de una pantalla de antes: una billetera con ese nombre. */
const legacyWalletInput = (kind: "yape" | "plin") =>
  z
    .object({ kind: z.literal(kind), phone: walletPhone, holder, isActive })
    .refine((input) => input.phone, {
      message: "Escribe el celular con el que cobras",
      path: ["phone"],
    })
    .transform((input) => ({
      ...input,
      kind: "wallet" as const,
      name: kind === "yape" ? "Yape" : "Plin",
      alias: null,
    }))

/** Letras y números, sin espacios ni guiones, en mayúsculas: «002-191…» → «002191…». */
function codeDigits(text: string): string {
  return text.replace(/[\s.-]/g, "").toUpperCase()
}

const transferInput = z
  .object({
    kind: z.literal("transfer"),
    bankName: optional(80),
    /** El banco de la lista de antes; solo de una pantalla abierta antes del cambio. */
    bankCode: z.string().nullish(),
    accountNumber: z
      .string("Escribe el número de cuenta")
      .trim()
      .regex(
        /^[0-9A-Za-z][0-9A-Za-z -]{3,32}[0-9A-Za-z]$/,
        "Escribe el número de cuenta, con números, letras o guiones",
      ),
    cci: z
      .string()
      .trim()
      .default("")
      .transform((value) => codeDigits(value)),
    holder,
    isActive,
  })
  .transform(({ bankCode, ...input }) => ({
    ...input,
    bankName: input.bankName ?? (bankCode ? (LEGACY_BANK_NAMES[bankCode] ?? null) : null),
  }))
  .superRefine((input, ctx) => {
    if (!input.bankName)
      ctx.addIssue({ code: "custom", path: ["bankName"], message: "Escribe el nombre de tu banco" })
    if (input.cci && !/^[0-9A-Z]{5,34}$/.test(input.cci))
      ctx.addIssue({
        code: "custom",
        path: ["cci"],
        message: "El código interbancario lleva solo letras y números",
      })
  })

const atDeliveryInput = (kind: "cash" | "pos") =>
  z.object({ kind: z.literal(kind), details: note, isActive })

/** «Otro» (y el link): como antes, un nombre, su tipo, cómo se confirma y lo que envía Sofi. */
const otherInput = z
  .object({
    kind: z.enum(["other", "link"]),
    name: z.string().trim().min(1, "Escribe cómo lo dirá Sofi").max(80, "Máximo 80 caracteres"),
    // Sin la lista en pantalla (decisión 8): lo de antes conserva el suyo y lo nuevo es «otro».
    typeCode: z.enum(PAYMENT_TYPE_CODES).default("1"),
    collection: z.enum(PAYMENT_COLLECTIONS),
    details: z.string().trim().max(500, "Máximo 500 caracteres").default(""),
    isActive,
  })
  .refine((m) => m.typeCode !== "10" || m.collection === "on_delivery", {
    message: "El efectivo se cobra al recibir",
    path: ["collection"],
  })
  .refine((m) => (m.kind === "link") === (m.collection === "link"), {
    message: "El pago en línea se conecta en Integraciones",
    path: ["collection"],
  })

const anyInput = z.union([
  walletInput,
  legacyWalletInput("yape"),
  legacyWalletInput("plin"),
  transferInput,
  atDeliveryInput("cash"),
  atDeliveryInput("pos"),
  otherInput,
])

export interface PaymentValues {
  kind: PaymentKind
  name: string
  typeCode: PaymentTypeCode
  collection: PaymentCollection
  details: string
  phone: string | null
  alias: string | null
  holder: string | null
  bankName: string | null
  /** Siempre null al guardar: el banco de antes ya no se escribe. */
  bankCode: null
  accountNumber: string | null
  cci: string | null
  isActive: boolean
}

/**
 * Lo que Sofi envía para pagar, armado con los datos de cada forma. En una tienda del Perú el
 * código de 20 números es el CCI, como lo conoce la clienta; en otra, el código interbancario.
 */
export function detailsOf(
  values: Omit<PaymentValues, "details" | "bankCode">,
  peru: boolean,
): string {
  if (isWallet(values.kind) && values.holder && (values.phone || values.alias)) {
    const where = values.phone
      ? `${values.name} al ${phoneText(values.phone)}${values.alias ? ` (alias ${values.alias})` : ""}`
      : `${values.name}, alias ${values.alias}`
    return `${where} a nombre de ${values.holder}`
  }
  if (values.kind === "transfer" && values.bankName && values.accountNumber && values.holder)
    return [
      values.bankName,
      `cuenta ${values.accountNumber}`,
      values.cci
        ? peru && /^\d{20}$/.test(values.cci)
          ? `CCI ${cciText(values.cci)}`
          : `código interbancario ${values.cci}`
        : null,
      `a nombre de ${values.holder}`,
    ]
      .filter(Boolean)
      .join(" · ")
  return ""
}

/**
 * Lo que manda la pantalla, en una forma de cobro completa. Sin `kind` (lo de antes y las
 * pruebas), es «otro», o el link si se confirma por link. `details` de la billetera y la
 * transferencia lo arman `createPayment` y `updatePayment` con el país de la tienda.
 */
export const paymentInput = z
  .unknown()
  .transform((raw) =>
    typeof raw === "object" && raw !== null && !("kind" in raw)
      ? {
          ...raw,
          kind: (raw as { collection?: unknown }).collection === "link" ? "link" : "other",
        }
      : raw,
  )
  .pipe(anyInput)
  .transform((input): PaymentValues => {
    const empty = {
      phone: null,
      alias: null,
      holder: null,
      bankName: null,
      bankCode: null,
      accountNumber: null,
      cci: null,
      details: "",
    }
    switch (input.kind) {
      case "wallet":
        return { ...empty, ...KIND_RULES.wallet, ...input }
      case "transfer":
        return {
          ...empty,
          ...KIND_RULES.transfer,
          ...input,
          name: `Transferencia ${input.bankName ?? ""}`.trim(),
          cci: input.cci || null,
        }
      case "cash":
      case "pos":
        return { ...empty, ...KIND_RULES[input.kind], ...input }
      default:
        return { ...empty, ...input }
    }
  })

/**
 * Lo que solo se sabe con la tienda: en el Perú, el CCI se revisa con sus dígitos de control
 * (`cci.ts`); y lo que Sofi envía, con el nombre del código de su país.
 */
async function completedIn(tx: Db, storeId: string, values: PaymentValues): Promise<PaymentValues> {
  if (values.kind !== "transfer" && !isWallet(values.kind)) return values
  const [store] = await tx
    .select({ country: storeTable.country, currency: storeTable.currency })
    .from(storeTable)
    .where(eq(storeTable.id, storeId))
  const peru = store ? checksCci(store) : false
  if (values.kind === "transfer" && values.cci && peru) {
    const problem = cciProblem(values.cci)
    if (problem) {
      const message =
        problem === "control"
          ? "Algún número no coincide con sus dígitos de control: revísalo"
          : problem === "largo"
            ? "El CCI tiene 20 números"
            : "El CCI lleva solo números"
      throw new StoreError(400, "VALIDATION_ERROR", message, { cci: message })
    }
  }
  return { ...values, details: detailsOf(values, peru) }
}

/**
 * Un cambio es encender o apagar (solo `isActive`) o el medio entero. Se elige por lo que trae,
 * no probando uno y otro: así un dato inválido vuelve con su campo y nunca se guarda a medias.
 */
export function patchOf<T>(full: z.ZodType<T>) {
  const toggle = z.object({ isActive: z.boolean() }).strict()
  return z.unknown().transform((raw, ctx): T | { isActive: boolean } => {
    const onlyToggle =
      typeof raw === "object" && raw !== null && Object.keys(raw).join() === "isActive"
    const result = (onlyToggle ? toggle : full).safeParse(raw)
    if (result.success) return result.data
    for (const issue of result.error.issues)
      ctx.addIssue({ code: "custom", message: issue.message, path: issue.path })
    return z.NEVER
  })
}

export const paymentPatch = patchOf(paymentInput)

const uuid = z.uuid()
function methodId(id: string): string {
  if (!uuid.safeParse(id).success)
    throw new StoreError(404, "NOT_FOUND", "Ese medio de pago ya no está")
  return id
}

/** Los medios de la tienda para la pantalla: con si tienen QR (y su versión), sin la imagen. */
export async function paymentMethodsIn(tx: Db, storeId: string) {
  return tx
    .select({
      id: storePaymentMethod.id,
      name: storePaymentMethod.name,
      kind: storePaymentMethod.kind,
      typeCode: storePaymentMethod.typeCode,
      collection: storePaymentMethod.collection,
      details: storePaymentMethod.details,
      phone: storePaymentMethod.phone,
      alias: storePaymentMethod.alias,
      holder: storePaymentMethod.holder,
      bankName: storePaymentMethod.bankName,
      accountNumber: storePaymentMethod.accountNumber,
      cci: storePaymentMethod.cci,
      isActive: storePaymentMethod.isActive,
      createdAt: storePaymentMethod.createdAt,
      updatedAt: storePaymentMethod.updatedAt,
      qrAt: storePaymentQr.updatedAt,
    })
    .from(storePaymentMethod)
    .leftJoin(storePaymentQr, eq(storePaymentQr.methodId, storePaymentMethod.id))
    .where(eq(storePaymentMethod.storeId, storeId))
    .orderBy(storePaymentMethod.createdAt)
}

export async function createPayment(
  appDb: Db,
  person: Person,
  storeId: string,
  input: PaymentValues,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [methods] = await tx
      .select({ n: count() })
      .from(storePaymentMethod)
      .where(eq(storePaymentMethod.storeId, storeId))
    if (Number(methods?.n ?? 0) >= MAX_METHODS)
      throw new StoreError(
        409,
        "TOO_MANY",
        `Hasta ${MAX_METHODS} por tienda. Borra los que ya no usas.`,
      )
    const values = await completedIn(tx, storeId, input)
    const [row] = await tx
      .insert(storePaymentMethod)
      .values({ storeId, ...values })
      .returning()
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.payment",
      subject: input.name,
      detail: { created: row!.id },
    })
    return row!
  })
}

export async function updatePayment(
  appDb: Db,
  person: Person,
  storeId: string,
  id: string,
  patch: z.infer<typeof paymentPatch>,
) {
  methodId(id)
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const values = "kind" in patch ? await completedIn(tx, storeId, patch) : patch
    const [row] = await tx
      .update(storePaymentMethod)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(storePaymentMethod.id, id), eq(storePaymentMethod.storeId, storeId)))
      .returning()
    if (!row) throw new StoreError(404, "NOT_FOUND", "Ese medio de pago ya no está")
    // Un QR solo es de una billetera: si pasó a otra forma, se quita.
    if (!isWallet(row.kind)) await tx.delete(storePaymentQr).where(eq(storePaymentQr.methodId, id))
    // Lo que se anota no lleva el celular ni la cuenta: solo qué cambió.
    const {
      phone: _p,
      alias: _al,
      accountNumber: _a,
      cci: _c,
      holder: _h,
      details: _d,
      ...said
    } = patch as Partial<PaymentValues>
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.payment",
      subject: row.name,
      detail: { changed: id, ...said },
    })
    return row
  })
}

export async function deletePayment(appDb: Db, person: Person, storeId: string, id: string) {
  methodId(id)
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [row] = await tx
      .delete(storePaymentMethod)
      .where(and(eq(storePaymentMethod.id, id), eq(storePaymentMethod.storeId, storeId)))
      .returning({ name: storePaymentMethod.name })
    if (!row) throw new StoreError(404, "NOT_FOUND", "Ese medio de pago ya no está")
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.payment",
      subject: row.name,
      detail: { deleted: id },
    })
  })
}

/* ------------------------------------------------------------------ el QR de la billetera */

async function walletIn(tx: Db, storeId: string, id: string) {
  const [method] = await tx
    .select({ name: storePaymentMethod.name, kind: storePaymentMethod.kind })
    .from(storePaymentMethod)
    .where(and(eq(storePaymentMethod.id, id), eq(storePaymentMethod.storeId, storeId)))
  if (!method) throw new StoreError(404, "NOT_FOUND", "Ese medio de pago ya no está")
  if (!isWallet(method.kind))
    throw new StoreError(409, "NOT_A_WALLET", "El QR va solo en una billetera")
  return method
}

/**
 * Sube (o cambia) el QR: su contenido tal cual, mirado por sus primeros bytes, en el bucket de la
 * tienda (ADR 0246). Sin él no se sube (503) y la pantalla lo dice.
 */
export async function putPaymentQr(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  storeId: string,
  id: string,
  bytes: Uint8Array,
) {
  methodId(id)
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES)
    throw new StoreError(400, "PHOTO_TOO_LARGE", "El QR pesa demasiado. Prueba con otra imagen.")
  const contentType = imageType(bytes)
  if (!contentType) throw new StoreError(400, "PHOTO_TYPE", "Sube el QR en JPG, PNG o WebP")
  if (!storage) throw new MediaOff()
  const key = paymentQrKey(storeId, id, crypto.randomUUID())
  let uploaded = false
  try {
    return await inStore(appDb, person, storeId, "settings", async (tx) => {
      const method = await walletIn(tx, storeId, id)
      // Recién aquí, con el permiso mirado. El de antes lo anota la base para borrarlo.
      await storage.put(key, bytes, contentType)
      uploaded = true
      return saveQrIn(tx, person, storeId, id, method.name, contentType, key)
    })
  } catch (error) {
    if (uploaded) await storage.remove(key).catch(() => undefined)
    throw error
  }
}

async function saveQrIn(
  tx: Db,
  person: Person,
  storeId: string,
  id: string,
  name: string,
  contentType: NonNullable<ReturnType<typeof imageType>>,
  key: string,
) {
  const values = {
    contentType,
    content: null,
    objectKey: key,
    updatedBy: person.userId,
    updatedAt: sql`clock_timestamp()`,
  }
  const [row] = await tx
    .insert(storePaymentQr)
    .values({ storeId, methodId: id, ...values })
    .onConflictDoUpdate({ target: storePaymentQr.methodId, set: values })
    .returning({ updatedAt: storePaymentQr.updatedAt })
  await tx.insert(storeEvent).values({
    storeId,
    actorUserId: person.userId,
    action: "settings.payment",
    subject: name,
    detail: { qr: "changed", methodId: id },
  })
  return { qrAt: row!.updatedAt }
}

export async function removePaymentQr(appDb: Db, person: Person, storeId: string, id: string) {
  methodId(id)
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const method = await walletIn(tx, storeId, id)
    const removed = await tx
      .delete(storePaymentQr)
      .where(and(eq(storePaymentQr.methodId, id), eq(storePaymentQr.storeId, storeId)))
      .returning({ methodId: storePaymentQr.methodId })
    if (removed.length === 0) throw new StoreError(404, "NOT_FOUND", "Ese QR ya no está")
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.payment",
      subject: method.name,
      detail: { qr: "removed", methodId: id },
    })
  })
}

/** El QR, para quien ve la tienda (también Ventas, que lo reenvía a una clienta). */
export async function paymentQrContent(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  storeId: string,
  id: string,
) {
  methodId(id)
  const row = await inStore(appDb, person, storeId, "store.view", async (tx) => {
    const [found] = await tx
      .select({
        contentType: storePaymentQr.contentType,
        content: storePaymentQr.content,
        objectKey: storePaymentQr.objectKey,
      })
      .from(storePaymentQr)
      .where(and(eq(storePaymentQr.methodId, id), eq(storePaymentQr.storeId, storeId)))
    return found
  })
  const content = row ? await storedBytes(storage, { ...row, bytes: row.content }) : null
  if (!row || !content) throw new StoreError(404, "NOT_FOUND", "Ese QR ya no está")
  return { contentType: row.contentType, content }
}
