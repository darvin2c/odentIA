/**
 * La captura revisada (mesa «Imágenes en gestorIA», 27 nov 2026). Cuando se anota un pago con su
 * captura, el sistema la lee con el mismo modelo de Sofi (`gpt-6-luna`) y deja un aviso para quien
 * confirma. Es un aviso, nunca una confirmación: «Confirmar pago» y «No coincide» siguen siendo de
 * una persona con `payments.confirm`.
 *
 * - La lectura va a ciegas: el modelo no sabe lo anotado. Saca el monto, la fecha, si es un pago
 *   hecho y a quién se pagó; el código compara. Lo leído no vuelve al navegador: un «la captura
 *   muestra S/ 99» respaldaría un Yape falso bien hecho. Solo se dice qué se ve distinto.
 * - El número de operación que «lee» el modelo no se guarda: con una imagen mala lo inventa.
 * - Corre en una vuelta del sistema, fuera del candado del pedido: anotar no espera al modelo. Si
 *   no se puede leer, queda «no se pudo revisar» (nunca «revisando» para siempre).
 * - La captura repetida (la misma imagen o el mismo número de operación anotado en otro pedido) se
 *   avisa sin modelo.
 */
import {
  type Db,
  orderPayment,
  orderPaymentCheck,
  saleOrder,
  store,
  storePaymentMethod,
} from "@gestoria/db"
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm"
import { type Storage, storedBytes } from "./files.js"
import type { ChatModel, Usage } from "./sofi/model.js"
import { addDays, dayIn } from "./time.js"

/** Lo que el modelo leyó de una captura, sin saber lo anotado. */
export interface ReceiptRead {
  isPayment: boolean | null
  amountCents: number | null
  /** AAAA-MM-DD, o nulo si no se ve el día con su año. */
  paidOn: string | null
  /** A quién se pagó, como se ve; nulo si no se ve. */
  recipient: string | null
  /** Lo que gastó leerla (se suma al costo de Sofi cuando la lee en el chat). */
  usage?: Usage
}

export interface ReceiptReader {
  name: string
  read(photo: { type: string; bytes: Uint8Array }): Promise<ReceiptRead>
}

const READ_PROMPT = `Miras la imagen que una clienta mandó a una tienda como constancia de pago (Perú: Yape, Plin, transferencia, depósito).
Responde solo un objeto JSON con estas claves:
- "es_pago": true si es la constancia de un pago ya hecho; false si es otra cosa (un QR para pagar, un chat, una foto de un producto, un pago pendiente o rechazado).
- "monto": el monto pagado como número (99.5), o null si no se lee.
- "fecha": el día del pago en formato AAAA-MM-DD, o null si no se ve el día con su mes y año.
- "destinatario": el nombre de quien recibió el pago, tal como se ve (puede venir cortado), o null.
No adivines: si algo no se lee con claridad, pon null.`

/** El lector con el modelo de Sofi: una llamada con la imagen en línea, a ciegas. */
export function receiptReaderOf(model: ChatModel): ReceiptReader {
  return {
    name: model.name,
    async read(photo) {
      const url = `data:${photo.type};base64,${Buffer.from(photo.bytes).toString("base64")}`
      const reply = await model.complete({
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: READ_PROMPT },
              { type: "image_url", image_url: { url, detail: "high" } },
            ],
          },
        ],
        json: true,
        temperature: 0,
      })
      return { ...parseRead(reply.content ?? ""), usage: reply.usage }
    },
  }
}

/** Lo que respondió el modelo, revisado: lo que no tiene la forma esperada queda nulo. */
export function parseRead(text: string): ReceiptRead {
  let body: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== "object") throw new Error("no es un objeto")
    body = parsed as Record<string, unknown>
  } catch {
    throw new Error("El modelo no devolvió la lectura de la captura")
  }
  const amount = typeof body.monto === "number" ? body.monto : Number.NaN
  const day = typeof body.fecha === "string" ? body.fecha.trim() : ""
  const recipient = typeof body.destinatario === "string" ? body.destinatario.trim() : ""
  return {
    isPayment: typeof body.es_pago === "boolean" ? body.es_pago : null,
    amountCents:
      Number.isFinite(amount) && amount >= 0 && amount < 10_000_000
        ? Math.round(amount * 100)
        : null,
    paidOn: /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) ? day : null,
    recipient: recipient ? recipient.slice(0, 120) : null,
  }
}

/** Sin tildes, en minúsculas y en palabras: «Rosa Q. Quispe» → ["rosa", "q", "quispe"]. */
function wordsOf(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * Si el pago va al titular del medio. Yape y Plin muestran el nombre cortado («Rosa Qui*»): basta
 * con que el primer nombre sea el mismo y la siguiente palabra visible empiece como alguna del
 * titular. Nulo si no hay titular o no se ve a quién.
 */
export function toHolderOf(holder: string | null, recipient: string | null): boolean | null {
  if (!holder || !recipient) return null
  const want = wordsOf(holder)
  const seen = wordsOf(recipient)
  if (want.length === 0 || seen.length === 0) return null
  if (seen[0] !== want[0]) return false
  const next = seen[1]
  if (!next) return true
  return want.slice(1).some((word) => word.startsWith(next) || next.startsWith(word))
}

/** Lo que se ve distinto en la captura, frente a lo anotado. */
export type CheckDifference = "not_payment" | "amount" | "holder" | "date"

/** Lo que se pudo comparar: lo que no se leyó (o el medio sin titular) no se da por revisado. */
export type CheckField = "amount" | "holder" | "date"

export function checkedOf(check: {
  amountCents: number | null
  paidOn: string | null
  toHolder: boolean | null
}): CheckField[] {
  return [
    ...(check.amountCents !== null ? (["amount"] as const) : []),
    ...(check.toHolder !== null ? (["holder"] as const) : []),
    ...(check.paidOn !== null ? (["date"] as const) : []),
  ]
}

/**
 * La fecha solo avisa si la captura es de varios días antes del pedido o posterior al día en que
 * se anotó, en la hora de la tienda: el pedido anotado al día siguiente del Yape es lo normal.
 */
const DAYS_BEFORE_ORDER = 3

export function differencesOf(
  check: {
    isPayment: boolean | null
    amountCents: number | null
    paidOn: string | null
    toHolder: boolean | null
  },
  payment: { amountCents: number; orderDay: string; notedDay: string },
): CheckDifference[] {
  const out: CheckDifference[] = []
  if (check.isPayment === false) out.push("not_payment")
  if (check.amountCents !== null && check.amountCents !== payment.amountCents) out.push("amount")
  if (check.toHolder === false) out.push("holder")
  if (
    check.paidOn !== null &&
    (check.paidOn < addDays(payment.orderDay, -DAYS_BEFORE_ORDER) ||
      check.paidOn > payment.notedDay)
  )
    out.push("date")
  return out
}

/** Una captura de hace más de una semana ya no se lee. */
const OLD_MS = 7 * 86_400_000

/** Pasado este tiempo sin poder leerla, queda «no se pudo revisar». */
const GIVE_UP_MS = 10 * 60_000

/**
 * La vuelta del sistema: lee las capturas por confirmar que no tienen lectura. Usa el dueño de la
 * base (la lectura la escribe el sistema) y no toma el candado del pedido. Sin lector (sin la
 * clave del modelo), cada captura queda «no se pudo revisar»: nunca esperando para siempre.
 */
export async function checkReceipts(
  ownerDb: Db,
  reader: ReceiptReader | null,
  {
    files = null,
    now = new Date(),
    limit = 20,
  }: {
    /** El bucket de las clientas, de donde se lee la captura (ADR 0246). */
    files?: Storage | null
    now?: Date
    limit?: number
  } = {},
) {
  const waiting = await ownerDb
    .select({
      id: orderPayment.id,
      storeId: orderPayment.storeId,
      methodName: orderPayment.methodName,
      methodType: orderPayment.methodType,
      photo: orderPayment.photo,
      photoKey: orderPayment.photoKey,
      photoType: orderPayment.photoType,
      createdAt: orderPayment.createdAt,
    })
    .from(orderPayment)
    .leftJoin(orderPaymentCheck, eq(orderPaymentCheck.paymentId, orderPayment.id))
    .where(
      and(
        eq(orderPayment.kind, "proof"),
        eq(orderPayment.status, "to_confirm"),
        isNotNull(orderPayment.photoType),
        isNull(orderPaymentCheck.id),
      ),
    )
    .orderBy(orderPayment.createdAt)
    .limit(limit)
  let read = 0
  let failed = 0
  for (const payment of waiting) {
    if (!payment.photoType) continue
    // Lo de hace más de una semana que nadie revisó no se lee ahora: queda «no se pudo revisar»,
    // nunca «revisando» para siempre.
    // El PDF del banco no se lee con el modelo (solo mira imágenes): queda «no se pudo revisar».
    if (
      !reader ||
      payment.photoType === "application/pdf" ||
      now.getTime() - payment.createdAt.getTime() > OLD_MS
    ) {
      await saveCheck(ownerDb, payment, { outcome: "unreadable" })
      failed += 1
      continue
    }
    try {
      const bytes = await storedBytes(files, { objectKey: payment.photoKey, bytes: payment.photo })
      if (!bytes) throw new Error("la captura no está en el almacenamiento")
      const seen = await reader.read({ type: payment.photoType, bytes })
      const [method] = await ownerDb
        .select({ holder: storePaymentMethod.holder })
        .from(storePaymentMethod)
        .where(
          and(
            eq(storePaymentMethod.storeId, payment.storeId),
            eq(storePaymentMethod.name, payment.methodName),
            eq(storePaymentMethod.typeCode, payment.methodType),
          ),
        )
        .limit(1)
      await saveCheck(ownerDb, payment, {
        outcome: "read",
        isPayment: seen.isPayment,
        amountCents: seen.amountCents,
        paidOn: seen.paidOn,
        toHolder: toHolderOf(method?.holder ?? null, seen.recipient),
        model: reader.name,
      })
      read += 1
    } catch (error) {
      failed += 1
      // Se vuelve a intentar en la próxima vuelta, hasta que pase el plazo.
      if (now.getTime() - payment.createdAt.getTime() >= GIVE_UP_MS)
        await saveCheck(ownerDb, payment, { outcome: "unreadable", model: reader.name })
      else
        console.warn(
          "gestoria-api: no se pudo leer una captura; se reintenta",
          error instanceof Error ? error.message : error,
        )
    }
  }
  return { read, failed }
}

async function saveCheck(
  ownerDb: Db,
  payment: { id: string; storeId: string },
  values: Partial<typeof orderPaymentCheck.$inferInsert> & {
    outcome: (typeof orderPaymentCheck.$inferInsert)["outcome"]
  },
) {
  // Una sola lectura por pago: si otra vuelta ya la guardó, se queda la primera.
  await ownerDb
    .insert(orderPaymentCheck)
    .values({ storeId: payment.storeId, paymentId: payment.id, ...values })
    .onConflictDoNothing({ target: orderPaymentCheck.paymentId })
}

/** Lo que el pedido y Despachos muestran de la captura de un pago. */
export type ReceiptCheckView =
  | { state: "revisando" }
  | { state: "unreadable" }
  | { state: "read"; differences: CheckDifference[]; checked: CheckField[] }

/** La misma captura en otro pedido de la tienda, con el estado de ese pago. */
export interface RepeatedReceipt {
  orderId: string
  /** El número del pedido como lo ve la persona («CR-0147»). */
  number: string
  status: (typeof orderPayment.$inferSelect)["status"]
  /** Por qué se sabe: la misma imagen o el mismo número de operación. */
  by: "imagen" | "operacion"
}

/**
 * La revisión de las capturas de un pedido: lo que se ve distinto en cada una y si se anotó en
 * otro pedido. Lo leído (el monto, la fecha, a quién) nunca sale de aquí.
 */
export async function receiptChecksIn(tx: Db, storeId: string, orderId: string) {
  const payments = await tx
    .select({
      id: orderPayment.id,
      status: orderPayment.status,
      amountCents: orderPayment.amountCents,
      operation: orderPayment.operation,
      hash: orderPayment.photoSha256,
      hasPhoto: sql<boolean>`${orderPayment.photoType} is not null`,
      createdAt: orderPayment.createdAt,
      orderCreatedAt: saleOrder.createdAt,
      timeZone: store.timeZone,
      outcome: orderPaymentCheck.outcome,
      isPayment: orderPaymentCheck.isPayment,
      readCents: orderPaymentCheck.amountCents,
      paidOn: orderPaymentCheck.paidOn,
      toHolder: orderPaymentCheck.toHolder,
    })
    .from(orderPayment)
    .innerJoin(saleOrder, eq(saleOrder.id, orderPayment.orderId))
    .innerJoin(store, eq(store.id, orderPayment.storeId))
    .leftJoin(orderPaymentCheck, eq(orderPaymentCheck.paymentId, orderPayment.id))
    .where(
      and(
        eq(orderPayment.storeId, storeId),
        eq(orderPayment.orderId, orderId),
        eq(orderPayment.kind, "proof"),
      ),
    )
  const hashes = payments.flatMap((p) => (p.hash ? [p.hash] : []))
  const operations = payments.flatMap((p) => (p.operation ? [p.operation] : []))
  const others =
    hashes.length || operations.length
      ? await tx
          .select({
            id: orderPayment.id,
            orderId: orderPayment.orderId,
            number: saleOrder.code,
            status: orderPayment.status,
            hash: orderPayment.photoSha256,
            operation: orderPayment.operation,
          })
          .from(orderPayment)
          .innerJoin(saleOrder, eq(saleOrder.id, orderPayment.orderId))
          .where(
            and(
              eq(orderPayment.storeId, storeId),
              or(
                hashes.length ? inArray(orderPayment.photoSha256, hashes) : sql`false`,
                operations.length ? inArray(orderPayment.operation, operations) : sql`false`,
              ),
            ),
          )
      : []
  const out = new Map<string, { check: ReceiptCheckView | null; repeated: RepeatedReceipt[] }>()
  for (const p of payments) {
    let check: ReceiptCheckView | null = null
    if (p.outcome === "read")
      check = {
        state: "read",
        differences: differencesOf(
          {
            isPayment: p.isPayment,
            amountCents: p.readCents,
            paidOn: p.paidOn,
            toHolder: p.toHolder,
          },
          {
            amountCents: p.amountCents,
            orderDay: dayIn(p.timeZone, p.orderCreatedAt),
            notedDay: dayIn(p.timeZone, p.createdAt),
          },
        ),
        checked: checkedOf({ amountCents: p.readCents, paidOn: p.paidOn, toHolder: p.toHolder }),
      }
    else if (p.outcome === "unreadable") check = { state: "unreadable" }
    // Lo que se revisó antes de leerse ya no se lee: no queda «revisando».
    else if (p.hasPhoto && p.status === "to_confirm") check = { state: "revisando" }
    const repeated: RepeatedReceipt[] = []
    // La misma captura en otro pago: de otro pedido, o del mismo (el pago en partes).
    for (const o of others) {
      if (o.id === p.id) continue
      const by =
        p.hash && o.hash && Buffer.compare(p.hash, o.hash) === 0
          ? "imagen"
          : p.operation && o.operation === p.operation
            ? "operacion"
            : null
      if (by && !repeated.some((r) => r.orderId === o.orderId))
        repeated.push({ orderId: o.orderId, number: o.number, status: o.status, by })
    }
    out.set(p.id, { check, repeated })
  }
  return out
}
