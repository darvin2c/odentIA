import { randomBytes, randomUUID } from "node:crypto"
import {
  accountCopy,
  argosBrief,
  conversation,
  conversationMessage,
  type Db,
  type DeliveryZone,
  ORDER_CHANNELS,
  ORDER_STATES,
  type OrderEventAction,
  type OrderState,
  orderCharge,
  orderEvent,
  orderPayment,
  orderRefund,
  type PaymentCollection,
  type PaymentLinkProvider,
  type PaymentTypeCode,
  type PhotoType,
  paymentAttempt,
  product,
  productLink,
  productPhoto,
  productQuantityPrice,
  productVariant,
  promotionItem,
  type ReceiptType,
  returnCase,
  saleOrder,
  saleOrderLine,
  saleOrderReturn,
  store,
  storeCourier,
  storeDeliveryMethod,
  storeEvent,
  storePaymentLink,
  storePaymentMethod,
  promotion as storePromotion,
  whatsappSend,
} from "@gestoria/db"
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  type SQL,
  sql,
} from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { agentName, isAgent, SOFI_ACTOR, STOREFRONT_ACTOR } from "./agent.js"
import { paymentOwnerOf } from "./attachments.js"
import { balanceIn, balancesIn, overIfConfirmed, unpaidBalance } from "./balance.js"
import { sellsWithoutStock, wholesaleOf } from "./catalog.js"
import {
  addTripChargeIn,
  chargesOfIn,
  paidChargesOf,
  tripChargeOf,
  tripNoteIn,
  waiveChargeIn,
} from "./charges.js"
import { addressWithLocation, earlierLocationIn } from "./chat-location.js"
import { holidaysIn } from "./courier-availability.js"
import { NOT_SHIPPED, unassignCourierIn } from "./courier-unassign.js"
import {
  checkSlotIn,
  courierChoice,
  courierFor,
  courierNamesIn,
  sameSlot,
  slotInput,
  slotLabel,
} from "./couriers.js"
import { conversationCustomerIn, customerForOrderIn, shownCustomerId } from "./customers.js"
import { dayWords, deliveryPriceOf, freeFromOf } from "./delivery.js"
import { trackingURL } from "./delivery-status.js"
import { recordRefundIn } from "./exchanges.js"
import { type Storage, sha256Of, storedBytes } from "./files.js"
import { orderToDoIn, type ToDoItem, toDoIn } from "./home.js"
import { invoiceViewIn, issuesInvoicesIn } from "./invoices.js"
import { paymentReceiptKey } from "./keys.js"
import { MediaOff } from "./media.js"
import { formatMoney } from "./money.js"
import {
  changeOf,
  DEFAULT_ON_DELIVERY,
  doorCentsOf,
  keptOnCancelOf,
  type OnDeliveryCheck,
  onDeliveryBlocks,
  onDeliveryCheckIn,
  onDeliveryPolicyIn,
} from "./on-delivery.js"
import {
  backOf,
  CHARGE_OPTIONS,
  type ChargeOption,
  chargeSql,
  courierSql,
  DAY_OPTIONS,
  daySql,
  firstName,
  ORDER_VIEWS,
  ORIGIN_OPTIONS,
  type OrderStep,
  type OrderView,
  type OriginOption,
  originSql,
  type PathInput,
  pathOf,
  returnStageOf,
  searchSql,
  stepOf,
  stepOfEvent,
  stepSql,
  viewSql,
  whoOf,
} from "./order-steps.js"
import { receiptFileOf } from "./page-payments.js"
import {
  chargesOrders,
  linkAdapterOf,
  linkStateIn,
  linkTokenIn,
  receiveTrialPayment,
  revokeLinkIn,
  trialOf,
} from "./payment-gateway.js"
import { LINK_REVOKED, type LinkAdapters, type LinkApp } from "./payment-link.js"
import { can, type StorePermission, type StoreSeat } from "./permissions.js"
import {
  autoUnit,
  autoUnitCents,
  autoUnitWithPromotion,
  bestPromotionFor,
  floorOf,
  joinByVariant,
  negotiatedUntil,
  type PricedVariant,
  percentOffOf,
  type Quote,
  type QuoteLine,
  quote,
  type SofiOffers,
} from "./pricing.js"
import { receiptChecksIn } from "./receipt-check.js"
import {
  arrivedIn,
  cancelCaseOfExchangeIn,
  caseOfExchangeIn,
  casesOfOrderIn,
  rowCasesIn,
} from "./return-cases.js"
import { soldRulesIn } from "./return-rules.js"
import { openSecret } from "./secrets.js"
import { campaignTitleIn } from "./sofi/assignment.js"
import { orderCampaignIn } from "./sofi/campaigns-money.js"
import { cancelSale, heldBy, recordReturn, recordSale, variantCostsIn } from "./stock.js"
import { availableOf, HOLD_MS, heldIn, holdHoursIn, holdsSql, holdUntil } from "./stock-holds.js"
import { creditForOrderIn } from "./store-credit.js"
import { orderTaxOf } from "./store-rules.js"
import { existingOrderUrl, hasStoreLinkIn, storefrontOrderUrl } from "./storefront-payment.js"
import { inStore, StoreError } from "./stores.js"
import { sameText } from "./text.js"
import { dayIn, storeClockIn } from "./time.js"
import { warrantiesIn } from "./warranty.js"

/**
 * Los pedidos de una tienda (paso B4 del lienzo B, tableros 2, 5 y 14): armarlos, cobrarlos y
 * entregarlos. Es la única operación de negocio: la usa el equipo desde «Pedidos» y la usará
 * Sofi desde la conversación (B2 y B5), con los mismos precios, límites y estados.
 *
 * - El precio sigue `pricing.ts`: nunca bajo el mínimo y todo lo cedido queda escrito.
 * - El stock baja con el kardex al confirmar el pago, o al salir si se paga al recibir
 *   (decisión 3), y vuelve al anular. Si al pagar no alcanza, el pago se confirma igual (el
 *   dinero ya llegó) y el stock se descuenta al salir: sin stock, no sale.
 * - El cobro va en orden: link de pago (se confirma solo), captura (la confirma una persona) y
 *   al recibir. Una captura es lo único que espera a alguien.
 * - Un pedido acepta varios pagos, cada uno con su medio y su estado (ADR 0222). Lo que falta
 *   cobrar sale de un solo lugar (`balance.ts`); el primer pago confirmado lo deja listo para salir
 *   y queda «Pagado» solo cuando no falta nada y todo está confirmado.
 * - «Hoy» es el de la tienda, con su hora (`time.ts`): nunca el del servidor ni el del navegador.
 * - Los avisos al cliente quedan escritos en la historia del pedido; hoy no salen, porque
 *   WhatsApp llega con B2.
 * - Un pedido se corrige sin anularlo (ADR 0226): «Cambiar» (productos, entrega y total, con su
 *   pago y su número), «No se entregó» y «Pasar a…». Cada cambio mueve en el kardex solo la
 *   diferencia, con su propia referencia, y lo que sobra o falta queda en el saldo.
 */

export const pad = (number: number) => String(number).padStart(4, "0")
/**
 * La referencia del pedido en el kardex: «Pedido 0142» (y cada cambio, «Pedido 0142 · cambio 1»).
 * Un pedido de prueba lleva su propia numeración y su propia referencia, «Prueba 0005»: aunque un
 * camino olvide que es de prueba, nunca toca lo de la venta con el mismo número.
 */
export const stockReference = (order: { number: number; test: boolean }) =>
  `${order.test ? "Prueba" : "Pedido"} ${pad(order.number)}`

/**
 * Si un pedido (`o`, el alias de `sale_order` en la consulta) no tiene fuera del stock lo que dicen
 * sus líneas: lo vendido menos lo que volvió, en todas sus referencias (`stock.ts`), no da sus
 * cantidades. Lo usan el pedido y Argos para decir «falta stock».
 */
export function stockShortSql(o: string) {
  const a = sql.raw(o)
  return sql`exists (
    select 1 from (
      select l.variant_id, sum(l.quantity)::int as q from sale_order_line l
        where l.order_id = ${a}.id group by l.variant_id
      union all
      select m.variant_id, sum(m.quantity)::int from stock_movement m
        where m.store_id = ${a}.store_id and m.kind in ('sale', 'cancellation')
          and (m.reference = (case when ${a}.test then 'Prueba ' else 'Pedido ' end)
              || lpad(${a}.number::text, 4, '0')
            or m.reference like (case when ${a}.test then 'Prueba ' else 'Pedido ' end)
              || lpad(${a}.number::text, 4, '0') || ' · %')
        group by m.variant_id
    ) d group by d.variant_id having sum(d.q) <> 0)`
}

/**
 * Los pedidos con su pago confirmado (todo o una parte) que no pueden salir: no alcanzaba el stock
 * al pagar, o al cambiarlo (lo que tienen fuera no es lo de sus líneas). Los de prueba no cuentan.
 */
export async function paidWithoutStockIn(tx: Db, storeId: string) {
  const rows = await tx.execute<{ id: string; code: string; customer_name: string }>(sql`
    select o.id, o.code, o.customer_name from sale_order o
    where o.store_id = ${storeId} and o.state = 'to_ship' and o.test = false
      and o.payment_collection <> 'on_delivery'
      and ${stockShortSql("o")}
    order by o.number`)
  return [...rows].map((o) => ({ orderId: o.id, number: o.code, customer: o.customer_name }))
}

const OPEN: OrderState[] = ["to_pay", "to_confirm", "to_ship", "on_the_way"]
/** Lo que sale: «Para entregar hoy» es lo de estos estados con su día hasta hoy. */
export const TO_DELIVER: OrderState[] = ["to_ship", "on_the_way"]
/** Lo que se cambia o se pasa a otro día, y dejar sin repartidor: lo que todavía no salió. */
export { NOT_SHIPPED, unassignCourierIn }

/**
 * Los filtros de la lista (tablero 5). «Pago por confirmar» es todo pedido con un pago que espera
 * a una persona, también el segundo pago de uno que ya sale (el pago en partes).
 */
export const ORDER_FILTERS = {
  open: OPEN,
  to_confirm: [...ORDER_STATES],
  to_pay: ["to_pay"],
  to_deliver: TO_DELIVER,
  today: TO_DELIVER,
  delivered: ["delivered"],
  cancelled: ["cancelled"],
} satisfies Record<string, OrderState[]>
export type OrderFilter = keyof typeof ORDER_FILTERS

/** El remitente de lo que hace el proveedor del link en el kardex (no es una persona). */
export const LINK_ACTOR = "link-de-pago"

/** Lo que dice el aviso que no se envió. */
const NOT_SENT = "Sin enviar: WhatsApp todavía no está conectado"
/** Lo que dice el aviso que la persona envió desde su celular («Avisar», decisión 4). */
const SENT_BY_YOU = "Enviado por usted desde su WhatsApp: gestorIA no sabe si llegó"

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Elige una fecha")
const cents = z.number().int("Escribe un monto válido").min(0).max(100_000_000)

export const orderInput = z.object({
  /**
   * La ficha de la clienta, elegida en «Anotar un pedido» o en «Repetir pedido» (entrega 4). Sin
   * ella, el pedido abre su ficha con el nombre y el teléfono de abajo (`customerForOrderIn`).
   */
  customerId: z.uuid("Elige la clienta").nullable().default(null),
  /** Con una ficha elegida puede ir vacío: el pedido copia el de la ficha. */
  customerName: z.string().trim().max(120, "Máximo 120 caracteres").default(""),
  customerPhone: z
    .string()
    .trim()
    .max(30, "Máximo 30 caracteres")
    .regex(/^[+\d\s()-]*$/, "Escribe solo el número")
    .default("")
    .transform((value) => value || null),
  channel: z.enum(ORDER_CHANNELS).default("other"),
  address: z.string().trim().max(300, "Máximo 300 caracteres").default(""),
  notes: z.string().trim().max(500, "Máximo 500 caracteres").default(""),
  lines: z
    .array(
      z.object({
        variantId: z.uuid("Elige el producto"),
        quantity: z.number().int("Escribe un número entero").min(1, "Al menos 1").max(1000),
        /** El precio acordado por unidad; null: el de la tienda. */
        unitCents: cents.nullable().default(null),
        gift: z.boolean().default(false),
      }),
    )
    .min(1, "Agrega al menos un producto")
    .max(30, "Hasta 30 productos por pedido"),
  deliveryMethodId: z.uuid("Elige cómo se entrega"),
  zone: z.string().trim().max(60).nullable().default(null),
  /** El distrito (UBIGEO del INEI): con envío por zona, manda sobre el nombre de la zona. */
  district: z
    .string()
    .regex(/^[0-9]{6}$/, "Elige el distrito")
    .nullable()
    .default(null),
  /** Con «se acuerda en el chat»: cuánto cuesta el envío. */
  deliveryListCents: cents.nullable().default(null),
  /** Lo que paga de envío; null: lo que corresponde. */
  deliveryCents: cents.nullable().default(null),
  paymentMethodId: z.uuid("Elige cómo paga"),
  deliverOn: dateOnly.nullable().default(null),
  /** La franja de entrega elegida al armar el pedido, de las de la tienda; null: sin franja. */
  slot: slotInput.nullish(),
  /**
   * Con cuánto dijo que paga en efectivo al recibir («pago con 300», decisión 5 del lienzo de
   * Pedidos): para el vuelto. Null: no lo dijo.
   */
  paysWithCents: cents.min(1, "Escribe con cuánto paga").nullish(),
})
export type OrderInput = z.infer<typeof orderInput>

/**
 * «Anotar un pedido» del equipo: lo de siempre y, si se anota desde un chat de la Bandeja, ese chat
 * (`conversationId`). El pedido queda ligado a él, como los que arma Sofi: sale en «Pedidos de este
 * chat» y sus atajos lo encuentran.
 */
export const teamOrderInput = orderInput.extend({
  conversationId: z.uuid("Ese chat ya no está").nullable().default(null),
  /**
   * «Anotar este carrito» en la Bandeja: el mensaje con el carrito de WhatsApp de donde sale. Queda
   * en la historia del pedido (`created`, `cartMessageId`) y de ahí la Bandeja sabe qué pedido salió
   * de cada carrito: nunca por el texto.
   */
  cartMessageId: z.uuid("Ese carrito ya no está").nullable().default(null),
})
export type TeamOrderInput = z.infer<typeof teamOrderInput>

/** El resumen antes de guardar: el nombre de la clienta todavía puede faltar. */
export const quoteInput = orderInput

/** El medio de pago de la tienda con que pagó; vacío: el del pedido, si se cobra así. */
const methodId = z
  .union([z.uuid("Elige el medio de pago"), z.literal("")])
  .nullish()
  .transform((value) => value || null)

export const receiptInput = z.object({
  amountCents: cents.min(1, "Escribe el monto que se ve en la captura"),
  operation: z
    .string()
    .trim()
    .max(60, "Máximo 60 caracteres")
    .default("")
    .transform((value) => value || null),
  methodId,
})

const reason = z.string().trim().min(3, "Escribe el motivo").max(300, "Máximo 300 caracteres")

/**
 * «Que Sofi le avise» (decisión 31): viene marcada y la pantalla muestra el texto antes; sin
 * marcar, a la clienta no le llega nada (no se escribe su aviso, ni Sofi cobra lo que falta).
 */
const notify = z.boolean().default(true)

export const reviewInput = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("confirm"),
    /**
     * «¿Cuánto llegó?» (decisión 25): lo que se ve en la app de Yape o Plin, si es menos de lo
     * anotado. Se confirma eso; lo que falta queda en el saldo y Sofi se lo cobra a la clienta.
     */
    receivedCents: cents.min(1, "Escribe cuánto llegó").nullish(),
    /**
     * La captura ya se usó en otro pedido (la misma imagen o el mismo número de operación): se
     * confirma solo con este segundo sí (lienzo de pasarelas, decisión 30).
     */
    confirmRepeated: z.boolean().optional(),
    /**
     * Un pago llegó cuando el pedido de una relámpago ya venció y se anuló (D15): «Aceptarlo a ese
     * precio» lo revive si hay stock. Sin esto, el dinero se confirma y queda por devolver.
     */
    acceptExpired: z.boolean().optional(),
    notify,
  }),
  z.object({ decision: z.literal("mismatch"), reason, notify }),
])

const tracking = z
  .string()
  .trim()
  .max(80, "Máximo 80 caracteres")
  .default("")
  .transform((value) => value || null)

/** Con qué agencia va (tablero 17): una de las de siempre u otra escrita. Vacío: ninguna. */
const agency = z
  .string()
  .trim()
  .max(60, "Máximo 60 caracteres")
  .default("")
  .transform((value) => value.replace(/\s+/g, " ") || null)

/** «Salió»: por agencia, con cuál y su número de envío, que también se puede anotar después. */
export const shipInput = z.object({ tracking, agency })

/** El envío por agencia de un pedido que sale o ya salió: la agencia y su número de envío. */
export const shippingInput = z.object({ tracking, agency })

export const deliverInput = z.object({
  /** Si falta cobrar: lo que cobró en la puerta, con un solo medio. */
  collectedCents: cents.nullable().default(null),
  /**
   * En efectivo, con cuánto le pagó («Recibí S/ 300», decisión 5 del lienzo de Pedidos): lo cobrado
   * sigue siendo lo que faltaba y la diferencia es el vuelto, que queda en su historia.
   */
  tenderedCents: cents.min(1, "Escribe cuánto te dio").nullish(),
  /** Con qué le pagaron en la puerta (un medio de la tienda que se cobra al recibir). */
  methodId,
  /** Si pagó una parte con cada medio («Agregar otro medio»): cada uno con su monto. */
  payments: z
    .array(
      z.object({
        methodId: z.uuid("Elige el medio de pago"),
        amountCents: cents.min(1, "Escribe cuánto cobraste"),
      }),
    )
    .max(3, "Hasta 3 medios")
    .default([]),
})

/**
 * Anular, con su motivo escrito. Con lo pagado (dinero; lienzo de pasarelas, tablero 16), gestorIA
 * pregunta cómo se devuelve: `refund` con el medio con que la persona ya lo devolvió (Yape,
 * transferencia o la pasarela, desde su panel), o nada si lo devuelve después («Te toca» se lo
 * recuerda). `refundAll` devuelve también lo que la regla del adelanto deja a la tienda.
 */
export const cancelInput = z.object({
  reason,
  refundAll: z.boolean().default(false),
  refund: z
    .object({
      methodId: z
        .union([z.uuid("Elige con qué lo devolviste"), z.literal("")])
        .nullish()
        .transform((value) => value || null),
    })
    .nullish()
    .transform((value) => value ?? null),
  notify: z.boolean().default(true),
})

/**
 * «Cambiar» un pedido: sus productos (talla, color, cantidad, otro producto), su forma de entrega,
 * su dirección y su día. El cliente, el canal y el medio de pago siguen siendo los suyos.
 */
export const changeInput = orderInput
  .pick({
    lines: true,
    deliveryMethodId: true,
    zone: true,
    district: true,
    deliveryListCents: true,
    deliveryCents: true,
    address: true,
    deliverOn: true,
  })
  .extend({ notify: notify.optional() })
export type ChangeInput = z.infer<typeof changeInput>

/**
 * Lo que se elige al mover una entrega (Despachos, tablero 6): su franja (null, sin franja) y quién
 * la lleva. Sin ellos, siguen los que tenía.
 */
const moveFields = {
  slot: slotInput.nullable().optional(),
  courier: courierChoice.optional(),
}

/**
 * Qué pasó en la puerta (decisión 7 del lienzo de Pedidos): no estaba (vuelve a salir otro día), no
 * quiso recibirlo o no pagó (vuelve a la tienda y Sofi le pregunta si lo quiere otro día).
 */
export const MISSED_MOTIVES = ["no_estaba", "no_quiso", "no_pago"] as const
export type MissedMotive = (typeof MISSED_MOTIVES)[number]
export const MISSED_WORDS: Record<MissedMotive, string> = {
  no_estaba: "No estaba",
  no_quiso: "No quiso recibirlo",
  no_pago: "No pagó en la puerta",
}

/**
 * «No se entregó». Con «no estaba» (lo de siempre), su motivo escrito o de la lista y el día en que
 * vuelve a salir; con «no quiso» o «no pagó», vuelve a la tienda sin día, con lo que dijo la clienta
 * si lo dijo. Con «Que Sofi le avise» (decisión 31), queda el aviso con el día nuevo o la pregunta
 * de si lo quiere otro día; sin marcar, a la clienta no le llega nada.
 */
export const missedInput = z
  .object({
    /** Sin él, «no estaba» (lo de antes). */
    motive: z.enum(MISSED_MOTIVES).optional(),
    reason: reason.optional(),
    deliverOn: dateOnly.optional(),
    said: z.string().trim().max(300, "Máximo 300 caracteres").optional(),
    /**
     * «Que Sofi le avise» (decisión 31): la pantalla la trae marcada, con el texto a la vista. Sin él
     * (las pantallas de antes, que no lo muestran), no se le escribe nada.
     */
    notify: z.boolean().optional(),
    ...moveFields,
  })
  .superRefine((input, ctx) => {
    if ((input.motive ?? "no_estaba") !== "no_estaba") return
    if (!input.deliverOn)
      ctx.addIssue({ code: "custom", path: ["deliverOn"], message: "Elige cuándo va otra vez" })
    if (!input.reason)
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Escribe el motivo" })
  })

/**
 * «Pasar a…»: otro día, y si se quiere otra franja u otro repartidor. El aviso del día nuevo es
 * nuevo (decisión 31): lo pide la pantalla con la casilla marcada; quien no lo pide no lo deja.
 */
export const rescheduleInput = z.object({
  deliverOn: dateOnly,
  ...moveFields,
  notify: z.boolean().default(false),
})

/** «Cambiar repartidor». */
export const courierInput = z.object({ courier: courierChoice })

/**
 * «Avisar» (decisión 4): el texto que la persona envió desde el WhatsApp de su celular. Queda en la
 * historia como «enviado por usted»: gestorIA no sabe si llegó.
 */
export const sentByYouInput = z.object({
  text: z.string().trim().min(3, "Escribe el aviso").max(1000, "Máximo 1000 caracteres"),
})

/** «Deshacer» la confirmación de un pago, con motivo escrito. */
export const undoInput = z.object({ reason })

/** Con cuánto paga en efectivo al recibir (para el vuelto); null: ya no se sabe. */
export const paysWithInput = z.object({
  paysWithCents: cents.min(1, "Escribe con cuánto paga").nullable(),
})
/** «Corregir lo anotado»: el monto y el número de operación de una captura por confirmar. */
export const correctInput = receiptInput.pick({ amountCents: true, operation: true })

/** Qué día es en la tienda (su hora, `time.ts`). */
export async function todayIn(tx: Db, storeId: string, now = new Date()) {
  return (await storeClockIn(tx, storeId, now)).today
}

export function uuidOr404(id: string) {
  if (!z.uuid().safeParse(id).success)
    throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está")
}

export async function storeRow(tx: Db, storeId: string) {
  const [row] = await tx
    .select({ name: store.name, currency: store.currency })
    .from(store)
    .where(eq(store.id, storeId))
  if (!row) throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda en tu cuenta")
  return row
}

/* ---------------------------------------------------------------- el precio de un pedido */

interface Priced {
  quote: Quote
  variants: Map<
    string,
    {
      productId: string
      productName: string
      variantName: string
      sku: string
      /** Lo que se puede vender ahora: el stock menos lo separado (también por este pedido). */
      stock: number
      sellsWithoutStock: boolean
    }
  >
  delivery: typeof storeDeliveryMethod.$inferSelect
  /** La zona del envío, si es por zona. */
  zone: DeliveryZone | null
  /** Nulo al cambiar un pedido: su medio de pago no se vuelve a elegir. */
  payment: typeof storePaymentMethod.$inferSelect | null
  /**
   * De qué línea de lo que escribió la persona sale cada línea del precio (`quote.lines[j]` viene
   * de `input.lines[lineOf[j]]`). Una variante puede salir en dos líneas con precios distintos
   * cuando se cambia un pedido (`priceOrder`); al anotarlo es una línea por cada una escrita.
   */
  lineOf: number[]
}

/**
 * Cuántas unidades de cada relámpago con tope ya se pidieron (D12, D14): las de pedidos vivos y
 * no de prueba. Uno por pagar solo cuenta mientras lo separado vale; al vencer o anularse, sus
 * pares vuelven a la oferta. La misma cuenta para la vitrina, el pedido y la lista de promociones.
 */
export async function promotionUnitsUsed(
  tx: Db,
  storeId: string,
  promotionIds: string[],
  now: Date,
  exceptOrderId?: string,
): Promise<Map<string, number>> {
  if (promotionIds.length === 0) return new Map()
  const used = await tx
    .select({
      id: saleOrderLine.promotionId,
      units: sql<number>`sum(${saleOrderLine.quantity})::int`,
    })
    .from(saleOrderLine)
    .innerJoin(saleOrder, eq(saleOrder.id, saleOrderLine.orderId))
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        inArray(saleOrderLine.promotionId, promotionIds),
        eq(saleOrder.test, false),
        ne(saleOrder.state, "cancelled"),
        sql`(${saleOrder.state} <> 'to_pay' or ${saleOrder.heldUntil} > ${now.toISOString()}::timestamptz)`,
        exceptOrderId ? ne(saleOrder.id, exceptOrderId) : undefined,
      ),
    )
    .groupBy(saleOrderLine.promotionId)
  return new Map(used.map((r) => [r.id!, r.units]))
}

/**
 * Las variantes con lo que hace falta para su precio de hoy: lista, mínimo, la promoción vigente
 * y el precio por cantidad. Lo usan el pedido y la lista para venderlo: el mismo precio en los dos.
 * Con `ids`, solo esas (también las quitadas, para decir que ya no se venden); sin ellos, las que
 * se venden.
 *
 * `stock` es lo que se puede vender: el del kardex menos lo separado por los pedidos por pagar
 * (`stock-holds.ts`); `onHand` es el del kardex y `held`, lo separado.
 */
export async function variantPrices(
  tx: Db,
  storeId: string,
  today: string,
  ids?: string[],
  /** Solo las de un producto (la ficha): así no se lee toda la tienda. */
  productId?: string,
  options: { now?: Date; exceptOrderId?: string; excludeFlash?: boolean } = {},
) {
  const rows = await tx
    .select({
      id: productVariant.id,
      optionValues: productVariant.optionValues,
      sku: productVariant.sku,
      priceCents: productVariant.priceCents,
      stock: productVariant.stock,
      removedAt: productVariant.removedAt,
      productId: product.id,
      productName: product.name,
      listPriceCents: product.listPriceCents,
      minPriceCents: product.minPriceCents,
      status: product.status,
      wholesaleMinQuantity: product.wholesaleMinQuantity,
      wholesalePriceCents: product.wholesalePriceCents,
      offerDelivery: product.offerDelivery,
      offerDiscount: product.offerDiscount,
      offerSecondUnit: product.offerSecondUnit,
      offerGift: product.offerGift,
    })
    .from(productVariant)
    .innerJoin(product, eq(product.id, productVariant.productId))
    .where(
      and(
        eq(productVariant.storeId, storeId),
        // Sin `ids`, lo que se vende: ni las variantes quitadas ni lo que «ya no se vende».
        productId ? eq(productVariant.productId, productId) : undefined,
        ids
          ? inArray(productVariant.id, ids)
          : and(
              isNull(productVariant.removedAt),
              sql`${product.status} is distinct from 'discontinued'`,
            ),
      ),
    )
    .orderBy(asc(product.name), asc(productVariant.optionValues))
  const productIds = [...new Set(rows.map((row) => row.productId))]
  if (productIds.length === 0) return []
  const now = options.now ?? new Date()
  const promotions = await tx
    .select({
      productId: promotionItem.productId,
      optionIndex: promotionItem.optionIndex,
      optionValue: promotionItem.optionValue,
      id: storePromotion.id,
      name: storePromotion.name,
      kind: storePromotion.kind,
      value: storePromotion.value,
      minQuantity: storePromotion.minQuantity,
      endsAt: storePromotion.endsAt,
      flash: storePromotion.flash,
      unitLimit: storePromotion.unitLimit,
      payMinutes: storePromotion.payMinutes,
    })
    .from(promotionItem)
    .innerJoin(storePromotion, eq(storePromotion.id, promotionItem.promotionId))
    .where(
      and(
        inArray(promotionItem.productId, productIds),
        eq(storePromotion.storeId, storeId),
        lte(storePromotion.startsAt, now),
        sql`least(${storePromotion.endsAt}, ${storePromotion.endedAt}) > ${now.toISOString()}::timestamptz`,
        // Argos nunca ofrece una relámpago (D20): sus campañas la dejan fuera.
        options.excludeFlash ? eq(storePromotion.flash, false) : undefined,
      ),
    )
  const unitsUsed = await promotionUnitsUsed(
    tx,
    storeId,
    promotions.filter((p) => p.unitLimit !== null).map((p) => p.id),
    now,
    options.exceptOrderId,
  )
  const tiers = await tx
    .select({
      productId: productQuantityPrice.productId,
      minQuantity: productQuantityPrice.minQuantity,
      unitPriceCents: productQuantityPrice.unitPriceCents,
    })
    .from(productQuantityPrice)
    .where(inArray(productQuantityPrice.productId, productIds))
  const promosBy = Map.groupBy(
    promotions
      .map((p) => ({
        ...p,
        remaining:
          p.unitLimit === null ? null : Math.max(0, p.unitLimit - (unitsUsed.get(p.id) ?? 0)),
      }))
      .filter((p) => p.remaining !== 0),
    (p) => p.productId,
  )
  const tiersBy = Map.groupBy(tiers, (t) => t.productId)
  const held = await heldIn(tx, storeId, options.now ?? new Date(), { variantIds: ids })
  return rows.map((row) => {
    // La mejor promoción de hoy para esta variante: la de todo el producto, la de su color o la de
    // su talla. Nunca se suman.
    const promotions = (promosBy.get(row.productId) ?? []).filter(
      (p) =>
        p.optionIndex === null ||
        sameText(row.optionValues[p.optionIndex] ?? "", p.optionValue ?? ""),
    )
    const base = {
      listUnitCents: row.priceCents ?? row.listPriceCents,
      minPriceCents: row.minPriceCents,
      percentOff: null,
      quantityPrices: tiersBy.get(row.productId) ?? [],
      wholesale: wholesaleOf(row),
      clearance: row.status === "clearance",
    } satisfies PricedVariant
    // Con varias cruzadas, la que deja el precio más bajo; el pedido la vuelve a elegir con su
    // cantidad (`priceOrder`).
    const promotion = bestPromotionFor(base, promotions, 1)
    return {
      ...row,
      promotions,
      onHand: row.stock,
      held: held.get(row.id) ?? 0,
      stock: availableOf(row.stock, held.get(row.id) ?? 0),
      /** Por encargo, con cupo o en preventa se vende sin stock: el pedido espera a que entre. */
      sellsWithoutStock: sellsWithoutStock(row.status),
      variantName: row.optionValues.join(" · ") || "Única",
      promotion: promotion?.name ?? null,
      pricing: {
        listUnitCents: row.priceCents ?? row.listPriceCents,
        minPriceCents: row.minPriceCents,
        percentOff: percentOffOf(promotion),
        promotion,
        quantityPrices: tiersBy.get(row.productId) ?? [],
        wholesale: wholesaleOf(row),
        clearance: row.status === "clearance",
      } satisfies PricedVariant,
      offers: {
        delivery: row.offerDelivery,
        discount: row.offerDiscount,
        secondUnit: row.offerSecondUnit,
        gift: row.offerGift !== null,
      } satisfies SofiOffers,
    }
  })
}

/**
 * El combo de un pedido: a lo que combina (`product_link` «combina») con otro producto del mismo
 * pedido le toca el porcentaje del combo de ese otro, el mayor si hay varios. Va como una opción más
 * del precio sin negociar: no se suma con la promoción ni con el precio por cantidad.
 */
export async function comboPercents(tx: Db, productIds: string[]): Promise<Map<string, number>> {
  const ids = [...new Set(productIds)]
  if (ids.length < 2) return new Map()
  const links = await tx
    .select({ a: productLink.productA, b: productLink.productB })
    .from(productLink)
    .where(
      and(
        eq(productLink.kind, "matches"),
        inArray(productLink.productA, ids),
        inArray(productLink.productB, ids),
      ),
    )
  if (links.length === 0) return new Map()
  const percents = await tx
    .select({ id: product.id, percent: product.comboPercentOff })
    .from(product)
    .where(inArray(product.id, ids))
  const percentOf = new Map(percents.map((p) => [p.id, p.percent]))
  const out = new Map<string, number>()
  for (const { a, b } of links)
    for (const [mine, other] of [
      [a, b],
      [b, a],
    ] as const) {
      const percent = percentOf.get(other)
      if (percent) out.set(mine, Math.max(out.get(mine) ?? 0, percent))
    }
  return out
}

/**
 * Lo que cuesta el envío de una forma de entrega, antes de negociarlo, con la misma regla de
 * «Anotar un pedido» (`deliveryPriceOf`): el fijo, el de la zona o del distrito, o el que se
 * acordó. Lo que falta para saberlo queda en `fields`.
 */
export function deliveryListOf(
  delivery: typeof storeDeliveryMethod.$inferSelect | undefined,
  input: { zone: string | null; district?: string | null; deliveryListCents: number | null },
  fields: Record<string, string>,
): number {
  if (!delivery?.isActive) {
    fields.deliveryMethodId = "Esa forma de entrega ya no está encendida"
    return 0
  }
  const price = deliveryPriceOf(delivery, {
    zone: input.zone,
    district: input.district,
    listCents: input.deliveryListCents,
  })
  if (price.ok) return price.listCents
  fields[price.field] = price.message
  return 0
}

/** Una línea ya anotada de un pedido que se cambia (`priceOrder`, `options.frozen`). */
export interface FrozenLine {
  quantity: number
  /** Lo que el pedido llevaba del producto (todas sus variantes), para el precio por cantidad. */
  productQuantity: number
  autoUnitCents: number
  /** El precio acordado con que se anotó. */
  unitCents: number
  promotionId: string | null
  promotionName: string | null
}

/**
 * Arma el precio de un pedido con lo que la tienda tiene hoy: variantes que se venden y con
 * stock, la forma de entrega y el medio de pago encendidos. Devuelve el precio o lo que falta,
 * campo por campo.
 */
async function priceOrder(
  tx: Db,
  storeId: string,
  currency: string,
  input: OrderInput,
  today: string,
  /**
   * Al cambiar un pedido: se cobra como ya se acordó (su medio de pago no se vuelve a elegir) y el
   * stock no frena (lo que el pedido ya tiene fuera cuenta; si falta, queda «falta stock»).
   */
  change: { collection: PaymentCollection } | null = null,
  /** Lo cotiza Sofi: solo cede lo que cada producto deja ofrecer. */
  byAgent = false,
  options: {
    now?: Date
    exceptOrderId?: string
    /**
     * Al cambiar un pedido: las líneas que ya tenía cada variante, de la primera a la última. Lo
     * anotado conserva su cantidad, su precio sin negociar y su promoción (cambiar la dirección de un
     * pedido de relámpago vencida no sube el precio; bajar la cantidad quita primero de la línea más
     * nueva). Si sube la cantidad, lo añadido va en una línea nueva de la misma variante con el
     * precio y la promoción de hoy; si ese precio es el mismo de una línea anotada, suma a ella.
     */
    frozen?: Map<string, FrozenLine[]>
  } = {},
): Promise<{ ok: true; priced: Priced } | { ok: false; fields: Record<string, string> }> {
  const fields: Record<string, string> = {}
  const ids = input.lines.map((line) => line.variantId)
  input.lines.forEach((line, i) => {
    if (ids.indexOf(line.variantId) !== i)
      fields[`lines.${i}.variantId`] = "Ya está en el pedido: cambia su cantidad"
  })
  const rows = await variantPrices(tx, storeId, today, ids, undefined, options)
  const byId = new Map(rows.map((row) => [row.id, row]))
  // El precio por cantidad cuenta lo que se compra del producto, sumando sus variantes.
  const bought = new Map<string, number>()
  for (const line of input.lines) {
    const row = byId.get(line.variantId)
    if (row && !line.gift)
      bought.set(row.productId, (bought.get(row.productId) ?? 0) + line.quantity)
  }
  const combo = await comboPercents(tx, [...bought.keys()])
  const requested = new Map<string, number>()
  // Lo anotado que se conserva de cada variante en un cambio: lo que llevaba, sin pasar de la
  // cantidad de ahora (si baja, se quita primero de la línea más nueva). Si la persona agregó más
  // unidades de otras variantes del producto, el precio por cantidad cambia y se vuelve a cotizar.
  const keptOf = input.lines.map((line) => {
    const row = byId.get(line.variantId)
    const was = options.frozen?.get(line.variantId)
    if (!row || !was?.length || line.gift) return null
    const wasQuantity = was.reduce((total, l) => total + l.quantity, 0)
    const added = Math.max(0, line.quantity - wasQuantity)
    if ((bought.get(row.productId) ?? 0) - added > was[0]!.productQuantity) return null
    let drop = Math.max(0, wasQuantity - line.quantity)
    const kept: FrozenLine[] = []
    for (const l of [...was].reverse()) {
      const take = Math.min(drop, l.quantity)
      drop -= take
      if (l.quantity - take > 0) kept.unshift({ ...l, quantity: l.quantity - take })
    }
    return kept
  })
  // Sus unidades de relámpago ya estaban pedidas y cuentan antes que las nuevas contra el tope.
  for (const kept of keptOf)
    for (const l of kept ?? [])
      if (l.promotionId)
        requested.set(l.promotionId, (requested.get(l.promotionId) ?? 0) + l.quantity)
  const lines: QuoteLine[] = []
  const lineOf: number[] = []
  input.lines.forEach((line, i) => {
    const row = byId.get(line.variantId)
    if (!row) {
      fields[`lines.${i}.variantId`] = "Ese producto ya no está en el catálogo"
      return
    }
    if (row.removedAt) fields[`lines.${i}.variantId`] = "Esa variante ya no se vende"
    else if (!change && row.status === "discontinued")
      fields[`lines.${i}.variantId`] = "Ese producto ya no se vende"
    // Por encargo, con cupo o en preventa se vende sin stock: el pedido espera a que entre.
    else if (!change && row.stock < line.quantity && !row.sellsWithoutStock)
      fields[`lines.${i}.quantity`] =
        row.held > 0
          ? row.stock === 0
            ? "Está separado para otro pedido por pagar"
            : `Quedan ${row.stock} libres: lo demás está separado para otro pedido por pagar`
          : row.stock === 0
            ? "Está agotado"
            : `Quedan ${row.stock}: registra una entrada si hay más`
    const pricing = { ...row.pricing, comboPercentOff: combo.get(row.productId) ?? null }
    const kept = keptOf[i] ?? []
    const wasLines = options.frozen?.get(line.variantId) ?? []
    const keptQuantity = kept.reduce((total, l) => total + l.quantity, 0)
    const add = (quoted: QuoteLine) => {
      lines.push(quoted)
      lineOf.push(i)
      return quoted
    }
    // Lo anotado, con su precio y su promoción. Si la variante ya iba en dos líneas, cada una
    // conserva el precio acordado con que se anotó; con una sola, vale el que se ve en pantalla.
    const keptQuotes = kept.map((k) =>
      add({
        promotionId: k.promotionId,
        promotionName: k.promotionName,
        payMinutes: null,
        quantity: k.quantity,
        listUnitCents: row.pricing.listUnitCents,
        autoUnitCents: k.autoUnitCents,
        floorUnitCents: floorOf(pricing, k.autoUnitCents),
        unitCents: wasLines.length > 1 ? k.unitCents : line.unitCents,
        gift: line.gift,
        offers: row.offers,
      }),
    )
    // Lo que no estaba anotado, al precio de hoy.
    const quantity = line.quantity - keptQuantity
    if (quantity <= 0) return
    const selected = autoUnitWithPromotion(pricing, row.promotions, bought.get(row.productId) ?? 0)
    const auto = selected.cents
    const applied = line.gift ? null : selected.promotion
    if (applied && applied.remaining !== null) {
      const already = requested.get(applied.id) ?? 0
      requested.set(applied.id, already + quantity)
      if (already + quantity > applied.remaining) {
        const allowed = Math.max(0, applied.remaining - already) + keptQuantity
        fields[`lines.${i}.quantity`] =
          `Solo quedan ${allowed} a ${formatMoney(auto, currency)} en «${applied.name}»: elige ${allowed}, o el resto va en otro pedido a su precio de siempre`
      }
    }
    // El mismo precio y la misma promoción que una línea anotada: suma a ella.
    const same = keptQuotes.findLast(
      (q) => q.autoUnitCents === auto && (q.promotionId ?? null) === (applied?.id ?? null),
    )
    if (same) {
      same.quantity += quantity
      return
    }
    add({
      promotionId: applied?.id ?? null,
      promotionName: applied?.name ?? null,
      payMinutes: applied?.payMinutes ?? null,
      quantity,
      listUnitCents: row.pricing.listUnitCents,
      autoUnitCents: auto,
      floorUnitCents: floorOf(pricing, auto),
      // Un precio escrito sobre lo añadido no pasa del precio de hoy.
      unitCents:
        line.unitCents === null || line.gift ? line.unitCents : Math.min(line.unitCents, auto),
      gift: line.gift,
      offers: row.offers,
    })
  })

  const [delivery] = await tx
    .select()
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.id, input.deliveryMethodId),
        eq(storeDeliveryMethod.storeId, storeId),
      ),
    )
  let deliveryList = 0
  let zone: DeliveryZone | null = null
  if (!delivery?.isActive) fields.deliveryMethodId = "Esa forma de entrega ya no está encendida"
  else {
    const price = deliveryPriceOf(delivery, {
      zone: input.zone,
      district: input.district,
      listCents: input.deliveryListCents,
    })
    if (price.ok) {
      deliveryList = price.listCents
      zone = price.zone
    } else fields[price.field] = price.message
  }
  // Si se paga al recibir ya no se decide aquí: lo dice la regla única de la tienda
  // (`onDeliveryCheckIn`), que a Sofi la frena y al equipo le avisa.
  let payment: typeof storePaymentMethod.$inferSelect | null = null
  if (!change) {
    ;[payment = null] = await tx
      .select()
      .from(storePaymentMethod)
      .where(
        and(
          eq(storePaymentMethod.id, input.paymentMethodId),
          eq(storePaymentMethod.storeId, storeId),
        ),
      )
    if (!payment?.isActive) fields.paymentMethodId = "Ese medio de pago ya no está encendido"
  }

  if (Object.keys(fields).length > 0 || !delivery || (!change && !payment))
    return { ok: false, fields }
  const result = quote(
    lines,
    {
      listCents: deliveryList,
      maxDiscountCents: delivery.cost === "negotiated" ? null : delivery.maxDiscountCents,
      freeFromCents: freeFromOf(delivery, zone),
      chargedCents: input.deliveryCents,
    },
    currency,
    { byAgent },
  )
  if (!result.ok) {
    // Los errores de una línea del precio van a la línea que escribió la persona.
    const mapped: Record<string, string> = {}
    for (const [key, message] of Object.entries(result.fields)) {
      const at = /^lines\.(\d+)\.(.+)$/.exec(key)
      const target = at ? `lines.${lineOf[Number(at[1])] ?? at[1]}.${at[2]}` : key
      mapped[mapped[target] ? key : target] = message
    }
    return { ok: false, fields: mapped }
  }
  return {
    ok: true,
    priced: {
      lineOf,
      quote: result.quote,
      variants: new Map(
        rows.map((row) => [
          row.id,
          {
            productId: row.productId,
            productName: row.productName,
            variantName: row.variantName,
            sku: row.sku,
            stock: row.stock,
            sellsWithoutStock: row.sellsWithoutStock,
          },
        ]),
      ),
      delivery,
      zone,
      payment,
    },
  }
}

/**
 * El precio de un pedido sin guardarlo, dentro de la transacción de la tienda: el resumen de
 * «Anotar un pedido» y lo que cotiza Sofi (la misma regla).
 */
export async function quoteOrderIn(
  tx: Db,
  storeId: string,
  input: OrderInput,
  today: string,
  /**
   * De quién es: la conversación de Sofi, para saber sus compras (el pago al recibir), y si lo cotiza
   * Sofi (`byAgent`).
   */
  who: { conversationId?: string | null; byAgent?: boolean; now?: Date } = {},
) {
  const { currency } = await storeRow(tx, storeId)
  const result = await priceOrder(tx, storeId, currency, input, today, null, who.byAgent, {
    now: who.now,
  })
  if (!result.ok)
    return {
      quote: null,
      fields: result.fields,
      currency,
      zone: null,
      freeFromCents: null,
      onDelivery: null,
    }
  const { quote: q, delivery, zone, payment } = result.priced
  // La zona del envío y desde qué compra es gratis ahí: Sofi lo dice sin calcularlo. Si se paga al
  // recibir, la regla de la tienda con lo que adelanta (o por qué no se puede), con lo que pagará:
  // el total menos su saldo a favor, como al armarlo (`createOrderIn`).
  const onDelivery =
    payment?.collection === "on_delivery"
      ? await onDeliveryCheckIn(tx, storeId, {
          delivery,
          zone,
          district: input.district,
          totalCents: q.totalCents - (await creditInQuote(tx, storeId, input, who, q.totalCents)),
          deliveryCents: q.deliveryCents,
          currency,
          customerId: input.customerId,
          conversationId: who.conversationId,
        })
      : null
  return {
    quote: q,
    fields: {} as Record<string, string>,
    currency,
    zone,
    freeFromCents: freeFromOf(delivery, zone),
    onDelivery,
  }
}

/** Lo que su saldo a favor descontaría de un pedido que se cotiza (la clienta elegida o la del chat). */
async function creditInQuote(
  tx: Db,
  storeId: string,
  input: OrderInput,
  who: { conversationId?: string | null },
  totalCents: number,
): Promise<number> {
  const customerId =
    input.customerId ??
    (who.conversationId
      ? ((await conversationCustomerIn(tx, storeId, who.conversationId))?.id ?? null)
      : null)
  const credit = customerId ? await creditForOrderIn(tx, storeId, customerId) : null
  return credit ? Math.min(credit.leftCents, totalCents) : 0
}

/** El precio de un pedido sin guardarlo, para el resumen de «Anotar un pedido». */
export async function quoteOrder(
  appDb: Db,
  person: Person,
  storeId: string,
  input: OrderInput,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const today = await todayIn(tx, storeId, now)
    const { quote: q, fields, onDelivery } = await quoteOrderIn(tx, storeId, input, today)
    // Si se paga al recibir: lo que adelanta, o la regla que no se cumple (avisa, no frena).
    return { quote: q, fields, onDelivery: onDelivery?.check ?? null }
  })
}

/* ------------------------------------------------------------- la historia y los avisos */

export async function logEvent(
  tx: Db,
  storeId: string,
  orderId: string,
  actorUserId: string | null,
  action: OrderEventAction,
  detail: Record<string, unknown> = {},
) {
  await tx.insert(orderEvent).values({ storeId, orderId, actorUserId, action, detail })
}

/**
 * Anota lo que gestorIA o Sofi hacen solas, con su clave: si esa clave ya está en el pedido, no anota
 * nada y devuelve false (ya se hizo). Solo el sistema la escribe, con el dueño de la base
 * (`0091_reglas_el_pedido_por_dentro.sql`).
 */
export async function logOnce(
  tx: Db,
  storeId: string,
  orderId: string,
  actorUserId: string,
  action: OrderEventAction,
  autoKey: string,
  detail: Record<string, unknown> = {},
): Promise<boolean> {
  const rows = await tx
    .insert(orderEvent)
    .values({ storeId, orderId, actorUserId, action, detail, autoKey })
    .onConflictDoNothing({ target: [orderEvent.orderId, orderEvent.autoKey] })
    .returning({ id: orderEvent.id })
  return rows.length > 0
}

type Notice =
  | "summary"
  | "link"
  | "payment_confirmed"
  | "payment_mismatch"
  | "on_the_way"
  | "delivered"
  | "cancelled"
  | "changed"
  | "exchange"
  | "rescheduled"
  // Lo que Sofi escribe sola (ADR 0241): el recordatorio del link y el cobro de lo que falta.
  | "reminder"
  | "rest"
  // Cada paso de un cambio o una devolución con la política (`return-cases.ts`), con su texto.
  | "return_case"
  // «No se entregó» (el pago contra entrega): el día nuevo, o si lo quiere otro día; con su texto.
  | "not_delivered"
  // El día de la entrega, lo que paga al recibir y su link para pagar antes; con su texto.
  | "before_delivery"
  // Lo que la tienda devolvió de un pedido anulado o de lo que sobraba (un pago doble); con su texto.
  | "refunded"
  // La factura que la tienda subió para la clienta; con su texto.
  | "invoice"

/**
 * Un aviso al cliente. Queda en la historia del pedido con lo que diría; hoy no sale (B2 lo
 * enviará por la conversación del pedido, con la plantilla de Meta si pasaron 24 horas). Mientras
 * WhatsApp no esté conectado, la persona puede abrirlo en el WhatsApp de su celular para enviarlo
 * ella (decisión 4): queda que lo abrió (`abierto`), nunca que se envió.
 */
export async function notifyCustomer(
  tx: Db,
  order: {
    id: string
    storeId: string
    number: number
    code: string
    totalCents: number
    state?: OrderState
    test: boolean
  },
  actorUserId: string | null,
  currency: string,
  kind: Notice,
  extra: {
    url?: string
    tracking?: string | null
    agency?: string | null
    /** Con un pago confirmado: cuánto pagó y cuánto falta (el pago en partes). */
    paidCents?: number
    dueCents?: number
    /** El texto de un aviso que arma quien lo llama (el del cambio, `exchanges.ts`). */
    text?: string
    /** La persona lo abrió en el WhatsApp de su celular para enviarlo ella. */
    opened?: boolean
    /** El link es por menos que el total (lo que adelanta si se paga al recibir): cuánto. */
    linkCents?: number | null
    /** El recordatorio: el nombre de la clienta y hasta cuándo está separado, en palabras. */
    name?: string
    until?: string
    /** El resto sin link: por qué medio lo paga. */
    method?: string
    /** Lo que Sofi escribe sola lleva su clave: una vez por pedido (`logOnce`). */
    autoKey?: string
    /** «Pasar a…»: el día nuevo y su franja, en palabras. */
    day?: string
    slot?: string | null
  } = {},
): Promise<string | null> {
  const text = noticeText(order, currency, kind, extra)
  // A la clienta de una prueba no se le avisa nada: no existe (la base también lo frena).
  if (order.test) return text
  const detail = {
    kind: kind,
    text: text,
    sent: false,
    reason: NOT_SENT,
    ...(extra.opened ? { opened: true } : {}),
  }
  if (extra.autoKey && actorUserId) {
    const done = await logOnce(
      tx,
      order.storeId,
      order.id,
      actorUserId,
      "notice",
      extra.autoKey,
      detail,
    )
    return done ? text : null
  }
  await logEvent(tx, order.storeId, order.id, actorUserId, "notice", detail)
  return text
}

/**
 * Lo que dice un aviso a la clienta: lo mismo que se escribe y lo que la pantalla muestra antes de
 * confirmar («Que Sofi le avise»), de un solo lugar.
 */
export function noticeText(
  order: { code: string; totalCents: number; state?: OrderState },
  currency: string,
  kind: Notice,
  extra: Parameters<typeof notifyCustomer>[5] = {},
): string {
  const n = order.code
  const total = formatMoney(order.totalCents, currency)
  // Al recibir con adelanto, el link es por lo que adelanta: se dice eso, y el resto en la puerta.
  const advance = extra.linkCents && extra.linkCents < order.totalCents ? extra.linkCents : null
  const rest = advance
    ? ` El resto (${formatMoney(order.totalCents - advance, currency)}) lo pagas al recibir.`
    : ""
  const text: Record<Notice, string> = {
    summary: `Tu pedido ${n} quedó anotado. Total: ${total}.`,
    link: advance
      ? `Puedes adelantar ${formatMoney(advance, currency)} de tu pedido ${n} aquí: ${extra.url ?? ""}${rest}`
      : `Puedes pagar tu pedido ${n} (${total}) aquí: ${extra.url ?? ""}`,
    payment_confirmed:
      extra.dueCents && extra.paidCents
        ? `Recibimos tu pago de ${formatMoney(extra.paidCents, currency)} del pedido ${n}. Falta pagar ${formatMoney(extra.dueCents, currency)}.`
        : order.state === "on_the_way" || order.state === "delivered"
          ? `Recibimos tu pago del pedido ${n}. ¡Gracias!`
          : `Recibimos tu pago del pedido ${n}. ¡Gracias! Te avisamos cuando salga.`,
    payment_mismatch: `No pudimos confirmar el pago de tu pedido ${n}. ¿Puedes revisarlo y enviarnos la captura otra vez?`,
    on_the_way: `Tu pedido ${n} va en camino${extra.agency ? ` por ${extra.agency}` : ""}.${extra.tracking ? ` Número de envío: ${extra.tracking}.` : ""}${extra.url ? ` Sigue tu entrega: ${extra.url}` : ""}`,
    delivered: `Tu pedido ${n} fue entregado. ¡Gracias por tu compra!`,
    cancelled: extra.text ?? `Tu pedido ${n} fue anulado. Si es un error, escríbenos.`,
    changed: extra.dueCents
      ? `Cambiamos tu pedido ${n}. Nuevo total: ${total}. Falta pagar ${formatMoney(extra.dueCents, currency)}.`
      : `Cambiamos tu pedido ${n}. Nuevo total: ${total}.`,
    exchange: extra.text ?? `Tu cambio quedó anotado en el pedido ${n}.`,
    return_case: extra.text ?? "",
    not_delivered: extra.text ?? "",
    before_delivery: extra.text ?? "",
    reminder: advance
      ? `Hola${extra.name ? ` ${extra.name}` : ""}, tu pedido ${n} sigue separado hasta ${(extra.until ?? "hoy").replace(/\.$/, "")}. Adelantas ${formatMoney(advance, currency)} aquí: ${extra.url ?? ""}${rest}`
      : `Hola${extra.name ? ` ${extra.name}` : ""}, tu pedido ${n} (${total}) sigue separado hasta ${(extra.until ?? "hoy").replace(/\.$/, "")}. Lo pagas aquí: ${extra.url ?? ""}`,
    rest: extra.url
      ? `Recibimos ${formatMoney(extra.paidCents ?? 0, currency)} de tu pedido ${n}. Te falta pagar ${formatMoney(extra.dueCents ?? 0, currency)}: lo pagas aquí: ${extra.url}`
      : `Recibimos ${formatMoney(extra.paidCents ?? 0, currency)} de tu pedido ${n}. Te falta pagar ${formatMoney(extra.dueCents ?? 0, currency)}: puedes pagarlo por ${extra.method ?? "el mismo medio"} y enviarnos la captura.`,
    refunded: extra.text ?? "",
    invoice: extra.text ?? `Ya emitimos la factura de tu pedido ${n}.`,
    rescheduled: `Tu pedido ${n} ahora sale el ${(extra.day ?? "día que acordamos").replace(/\.$/, "")}${extra.slot ? `, ${extra.slot}` : ""}. Si no te queda bien, escríbenos.`,
  }
  return text[kind]
}

/* ---------------------------------------------------------------------- armar un pedido */

/** El turno para numerar pedidos de la tienda, hasta que termine la transacción. */
/**
 * El turno para numerar pedidos de la tienda, de a uno: hasta que termine la transacción que lo
 * toma. Los de prueba llevan su propia fila: una prueba no espera a una venta ni gasta su número.
 */
export async function lockOrderNumbers(tx: Db, storeId: string, test = false): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`pedido:${storeId}${test ? ":prueba" : ""}`}))`,
  )
}

/**
 * El número del pedido nuevo: sigue al último de la tienda; dos pedidos a la vez esperan su turno.
 * Los de prueba llevan su propia numeración: una prueba no gasta el número de una venta.
 */
export async function nextNumber(
  tx: Db,
  storeId: string,
  test = false,
  { lock = true }: { lock?: boolean } = {},
): Promise<number> {
  // Sin turno, solo para mostrar cuál sigue, sin hacer esperar a nadie.
  if (lock) await lockOrderNumbers(tx, storeId, test)
  const [last] = await tx
    .select({ number: sql<number>`coalesce(max(${saleOrder.number}), 0)` })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.test, test)))
  return Number(last?.number ?? 0) + 1
}

/**
 * Arma un pedido dentro de la transacción de la tienda. Es la operación que llamará la
 * conversación (B2 y Sofi en B5) con su `conversationId`; el equipo la usa con «Anotar un
 * pedido». Con pago al recibir, empieza en «por salir»: se cobra en la puerta.
 *
 * Un precio negociado vence a las 24 horas (ADR 0207). Sofi puede pasar la hora que ya le dijo a
 * la clienta al ofrecerlo (`priceExpiresAt`): nunca más tarde que esas 24 horas, para que el
 * pedido venza a la misma hora que la oferta.
 */
export async function createOrderIn(
  tx: Db,
  storeId: string,
  actorUserId: string,
  input: OrderInput,
  options: {
    conversationId?: string | null
    now?: Date
    today?: string
    test?: boolean
    priceExpiresAt?: Date | null
    /** El encargo de Argos de la conversación, si lo arma Sofi en ella (la base lo mira). */
    argosBriefId?: string | null
    /** La ficha del carrito de la vitrina que ya pidió antes (`customerForOrderIn`). */
    cartCustomerId?: string | null
    /** La publicación de Meta de la que vino la clienta (el carrito de la vitrina la trae). */
    promotionPostId?: string | null
    /** El mensaje con el carrito de WhatsApp de donde se anotó (ya comprobado: `createOrder`). */
    cartMessageId?: string | null
  } = {},
) {
  const { currency } = await storeRow(tx, storeId)
  // Dos pedidos a la vez esperan su turno desde aquí: lo que queda libre (el stock menos lo
  // separado) se cuenta y se separa sin que otro se meta entre medio. Uno de prueba no separa.
  await lockOrderNumbers(tx, storeId, options.test ?? false)
  const now = options.now ?? new Date()
  const today = options.today ?? (await todayIn(tx, storeId, now))
  // Lo que anota Sofi solo cede lo que cada producto deja ofrecer, como al cotizarlo.
  const byAgent = isAgent(actorUserId)
  const result = await priceOrder(tx, storeId, currency, input, today, null, byAgent, { now })
  if (!result.ok)
    throw new StoreError(
      400,
      "VALIDATION_ERROR",
      Object.values(result.fields)[0] ?? "Revisa el pedido",
      result.fields,
    )
  const { quote: q, variants, delivery, zone: pricedZone } = result.priced
  const payment = result.priced.payment!
  // El trato que ya venció no se renueva solo: quien arma el pedido vuelve a cotizar.
  const expiresAt = q.negotiated ? negotiatedUntil(now, options.priceExpiresAt) : null
  if (q.negotiated && !expiresAt)
    throw new StoreError(409, "PRICE_EXPIRED", "El precio acordado ya venció: vuelve a cotizar.")
  // La ficha de la clienta: la elegida, la de su conversación o una nueva (nunca por el teléfono).
  const client = await customerForOrderIn(tx, storeId, actorUserId, input, {
    conversationId: options.conversationId,
    test: options.test,
    cartCustomerId: options.cartCustomerId,
  })
  if (!client && !input.customerName)
    throw new StoreError(400, "VALIDATION_ERROR", "Escribe el nombre de la clienta", {
      customerName: "Escribe el nombre de la clienta",
    })
  const number = await nextNumber(tx, storeId, options.test ?? false, { lock: false })
  // Su saldo a favor (dinero): se usa solo en su próxima compra, hasta lo que cuesta. Lo de prueba no.
  const credit =
    // La web sin cuenta no conoce el saldo a favor (cotiza sin él): ahí lo aplica la tienda o Sofi.
    client && !options.test && actorUserId !== STOREFRONT_ACTOR
      ? await creditForOrderIn(tx, storeId, client.id, now)
      : null
  const creditCents = credit ? Math.min(credit.leftCents, q.totalCents) : 0
  const totalCents = q.totalCents - creditCents
  // Al recibir (lienzo de Pedidos, tablero 12): la regla única de la tienda. A Sofi la frena (dice la
  // regla y deja la otra forma de pagar); al equipo le avisa y la persona decide, salvo por agencia,
  // que tampoco el equipo lo anota así. Si pide adelantar algo con el link, el pedido espera ese pago
  // antes de salir.
  const onDelivery: OnDeliveryCheck | null =
    payment.collection === "on_delivery"
      ? (
          await onDeliveryCheckIn(tx, storeId, {
            delivery,
            zone: pricedZone,
            district: input.district,
            totalCents,
            deliveryCents: q.deliveryCents,
            currency,
            customerId: client?.id ?? null,
            conversationId: options.conversationId,
          })
        ).check
      : null
  if (onDelivery && !onDelivery.ok && onDeliveryBlocks(onDelivery, Boolean(agentName(actorUserId))))
    throw new StoreError(400, "VALIDATION_ERROR", onDelivery.rule, {
      paymentMethodId: onDelivery.rule,
    })
  const advanceCents = onDelivery?.ok ? onDelivery.advanceCents : 0
  paysWithProblem(input.paysWithCents, payment, totalCents - advanceCents, currency)
  // Pagado entero con su saldo a favor: sale como uno pagado. Si lo arma Sofi, la base no la deja
  // darlo por pagado: queda por pagar sin nada que pagar y gestorIA lo pasa en su vuelta.
  const paidByCredit = creditCents > 0 && totalCents === 0
  const state =
    (payment.collection === "on_delivery" && advanceCents === 0) ||
    (paidByCredit && !agentName(actorUserId))
      ? "to_ship"
      : "to_pay"
  // Por pagar, separa lo suyo las horas de la tienda (o lo que vale su precio negociado, si vence
  // antes): no se le vende a otra clienta mientras tanto (también lo que Sofi armó pagado con su
  // saldo a favor, hasta que gestorIA lo pasa). Uno de prueba no separa stock real.
  const flashMinutes = q.lines.flatMap((line) => (line.payMinutes ? [line.payMinutes] : []))
  const holdHours = state === "to_pay" && !options.test ? await holdHoursIn(tx, storeId) : 0
  if (input.slot) await checkSlotIn(tx, storeId, input.slot, null)
  const heldUntil =
    state === "to_pay" && !options.test
      ? holdUntil(now, Math.min(holdHours, ...flashMinutes.map((n) => n / 60)), expiresAt)
      : null
  // La ubicación que mandó por el chat antes de este pedido va a su dirección, si es con reparto
  // propio y la dirección no trae ya un punto; la historia guarda de qué mensaje salió.
  const location =
    // La web no: ahí la clienta escribió su dirección.
    options.conversationId &&
    !options.test &&
    actorUserId !== STOREFRONT_ACTOR &&
    delivery.type === "DeliveryModeOwnFleet"
      ? await earlierLocationIn(tx, storeId, options.conversationId, now)
      : null
  const located = location ? addressWithLocation(input.address, location.link) : null
  const [order] = await tx
    .insert(saleOrder)
    .values({
      storeId,
      number,
      state,
      heldUntil,
      channel: input.channel,
      conversationId: options.conversationId ?? null,
      argosBriefId: options.argosBriefId ?? null,
      customerId: client?.id ?? null,
      customerName: client?.name ?? input.customerName,
      customerPhone: client ? client.phone : input.customerPhone,
      address: located ?? input.address,
      notes: input.notes,
      deliveryMethodId: delivery.id,
      deliveryName: delivery.name,
      deliveryType: delivery.type,
      deliveryZone: pricedZone?.name ?? null,
      deliveryListCents: q.deliveryListCents,
      deliveryCents: q.deliveryCents,
      deliveryFreeByPolicy: q.deliveryFreeByPolicy,
      paymentMethodId: payment.id,
      paymentName: payment.name,
      paymentCollection: payment.collection,
      paymentDetails: payment.details,
      itemsAutoCents: q.itemsAutoCents,
      subtotalCents: q.subtotalCents,
      discountCents: q.discountCents,
      giftCents: q.giftCents,
      totalCents,
      creditId: creditCents > 0 ? credit!.id : null,
      creditCents,
      marginCents: q.marginCents,
      marginUsedCents: q.marginUsedCents,
      priceExpiresAt: expiresAt,
      deliverOn: input.deliverOn,
      slotStart: input.slot?.start ?? null,
      slotEnd: input.slot?.end ?? null,
      paysWithCents: input.paysWithCents ?? null,
      advanceCents,
      test: options.test ?? false,
      promotionPostId: options.promotionPostId ?? null,
      createdBy: actorUserId,
    })
    .returning()
  // El costo promedio de cada variante hoy; queda fijo cuando sale del stock (la base lo pone).
  const costs = await variantCostsIn(tx, [...variants.keys()])
  const warranties = await warrantiesIn(
    tx,
    storeId,
    [...variants.values()].map((v) => v.productId),
  )
  // La regla de cambios con que se vende, como la garantía: cambiarla después no toca lo vendido.
  const returnRules = await soldRulesIn(
    tx,
    storeId,
    [...variants.values()].map((v) => v.productId),
  )
  await tx.insert(saleOrderLine).values(
    input.lines.map((line, i) => {
      const v = variants.get(line.variantId)!
      const priced = q.lines[i]!
      return {
        warranty: warranties.get(v.productId) ?? null,
        returnRule: returnRules.get(v.productId) ?? null,
        storeId,
        orderId: order!.id,
        position: i,
        productId: v.productId,
        variantId: line.variantId,
        productName: v.productName,
        variantName: v.variantName,
        sku: v.sku,
        quantity: line.quantity,
        listUnitCents: priced.listUnitCents,
        autoUnitCents: priced.autoUnitCents,
        promotionId: priced.promotionId,
        promotionName: priced.promotionName,
        unitCostCents: costs.get(line.variantId) ?? null,
        costCaptured: true,
        floorUnitCents: priced.floorUnitCents,
        unitCents: priced.unitCents,
        gift: priced.gift,
      }
    }),
  )
  await logEvent(tx, storeId, order!.id, actorUserId, "created", {
    channel: input.channel,
    ...(options.cartMessageId ? { cartMessageId: options.cartMessageId } : {}),
    ...(located && location ? { locationMessageId: location.messageId } : {}),
    ...(creditCents > 0 ? { storeCredit: creditCents } : {}),
    ...(advanceCents > 0 ? { advance: advanceCents } : {}),
    ...(input.paysWithCents ? { paysWith: input.paysWithCents } : {}),
    // Se anotó al recibir aunque la regla de la tienda dice otra cosa: lo decidió una persona.
    ...(onDelivery && !onDelivery.ok ? { onDeliveryOutsideRule: onDelivery.rule } : {}),
    ...(q.negotiated
      ? {
          concession: {
            discountCents: q.discountCents,
            deliveryCents: q.deliveryFreeByPolicy ? 0 : q.deliveryListCents - q.deliveryCents,
            giftCents: q.giftCents,
          },
        }
      : {}),
  })
  // Pagado con su saldo a favor: lo que lleva sale ya del stock, como al confirmar un pago.
  const stockPending =
    paidByCredit && state === "to_ship" ? !(await trySale(tx, order!, actorUserId)) : false
  await notifyCustomer(tx, order!, actorUserId, currency, "summary")
  return {
    id: order!.id,
    number: order!.code,
    customerId: order!.customerId,
    state: order!.state,
    paymentCollection: order!.paymentCollection,
    /** Lo que paga: el total menos su saldo a favor. */
    totalCents,
    /** Lo que usó de su saldo a favor (0 si no tenía). */
    creditCents,
    stockPending,
    priceExpiresAt: order!.priceExpiresAt,
    /** Hasta cuándo queda separado lo que lleva; null si no separa. */
    heldUntil: order!.heldUntil,
    /** Lo que la política pide adelantar con el link antes de que salga (0: nada). */
    advanceCents,
    /** Al recibir fuera de la regla de la tienda: la regla, para avisarle a quien lo anotó. */
    onDeliveryWarning: onDelivery && !onDelivery.ok ? onDelivery.rule : null,
  }
}

/**
 * Con cuánto paga (el vuelto) es del efectivo al recibir y alcanza para lo que paga en la puerta. Si
 * no, se dice en su campo.
 */
function paysWithProblem(
  paysWithCents: number | null | undefined,
  payment: Pick<typeof storePaymentMethod.$inferSelect, "collection" | "typeCode">,
  dueCents: number,
  currency: string,
) {
  if (paysWithCents === null || paysWithCents === undefined) return
  if (payment.collection !== "on_delivery" || payment.typeCode !== "10")
    throw new StoreError(400, "VALIDATION_ERROR", "Con cuánto paga es del efectivo al recibir", {
      paysWithCents: "Con cuánto paga es del efectivo al recibir",
    })
  if (paysWithCents < dueCents)
    throw new StoreError(
      400,
      "VALIDATION_ERROR",
      `Con eso no alcanza: paga ${formatMoney(dueCents, currency)} al recibir`,
      { paysWithCents: `Con eso no alcanza: paga ${formatMoney(dueCents, currency)} al recibir` },
    )
}

export async function createOrder(
  appDb: Db,
  person: Person,
  storeId: string,
  { conversationId, cartMessageId, ...input }: TeamOrderInput,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    if (cartMessageId && !conversationId)
      throw new StoreError(400, "VALIDATION_ERROR", "El carrito se anota desde su chat")
    // El chat de la Bandeja desde donde se anotó: de esta tienda y real (no la conversación de
    // prueba, cuyos pedidos son de prueba).
    if (conversationId) {
      const [chat] = await tx
        .select({ id: conversation.id })
        .from(conversation)
        .where(
          and(
            eq(conversation.storeId, storeId),
            eq(conversation.id, conversationId),
            ne(conversation.channel, "test"),
          ),
        )
      if (!chat) throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    }
    if (cartMessageId && conversationId)
      await cartToAnnotateIn(tx, storeId, conversationId, cartMessageId)
    const created = await createOrderIn(tx, storeId, person.userId, input, {
      now,
      conversationId,
      cartMessageId,
    })
    // Al recibir fuera de la regla de la tienda: la regla, para avisarle a quien lo anotó.
    return {
      ...(await orderDetailIn(tx, storeId, created.id)),
      onDeliveryWarning: created.onDeliveryWarning,
    }
  })
}

/**
 * El carrito de WhatsApp que se anota desde la Bandeja: un mensaje de la clienta en ese mismo chat
 * y tienda que trae un carrito, y que todavía no tiene un pedido vivo anotado de él. Se mira con
 * los números de pedido tomados (`lockOrderNumbers`): dos toques a la vez no anotan dos pedidos.
 */
async function cartToAnnotateIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  messageId: string,
) {
  await lockOrderNumbers(tx, storeId)
  const [message] = await tx
    .select({ id: conversationMessage.id })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.id, messageId),
        eq(conversationMessage.author, "customer"),
        sql`jsonb_typeof(${conversationMessage.detail} -> 'whatsappCart') = 'array'`,
      ),
    )
  if (!message) throw new StoreError(404, "NOT_FOUND", "Ese carrito no es de este chat")
  const chatOrders = await tx
    .select({ id: saleOrder.id })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.conversationId, conversationId)))
  const [already] = await cartOrdersOf(
    tx,
    storeId,
    [messageId],
    chatOrders.map((o) => o.id),
  )
  if (already)
    throw new StoreError(
      409,
      "CART_ANNOTATED",
      `Ese carrito ya se anotó en el pedido ${already.number}`,
    )
}

/**
 * Los pedidos vivos (no anulados) anotados de cada carrito de WhatsApp, por el mensaje: lo dice la
 * historia del pedido (`created` con `cartMessageId`; con `key`, la ubicación que se usó al
 * anotarlo: `locationMessageId`). Se busca solo entre los pedidos del chat
 * (`orderIds`, por el índice de la historia). El más nuevo primero.
 */
export async function cartOrdersOf(
  tx: Db,
  storeId: string,
  messageIds: string[],
  orderIds: string[],
  key: "cartMessageId" | "locationMessageId" = "cartMessageId",
) {
  if (messageIds.length === 0 || orderIds.length === 0) return []
  return tx
    .select({
      messageId: sql<string>`${orderEvent.detail} ->> ${key}`,
      orderId: saleOrder.id,
      number: saleOrder.code,
    })
    .from(orderEvent)
    .innerJoin(
      saleOrder,
      and(eq(saleOrder.storeId, orderEvent.storeId), eq(saleOrder.id, orderEvent.orderId)),
    )
    .where(
      and(
        eq(orderEvent.storeId, storeId),
        inArray(orderEvent.orderId, orderIds),
        eq(orderEvent.action, "created"),
        inArray(sql`${orderEvent.detail} ->> ${key}`, messageIds),
        ne(saleOrder.state, "cancelled"),
      ),
    )
    .orderBy(desc(saleOrder.number))
}

/* ------------------------------------------------------------------ la lista y el detalle */

/**
 * Lo que se pide a la lista de pedidos (lienzo de Pedidos, decisiones 3, 11 y 32): la etapa
 * (`vista`) y los filtros Día, Canal, Origen, Repartidor y Cobro, con la misma definición que usa
 * Despachos (`order-steps.ts`), y lo que se busca. `filtro` es el de la lista de antes: se sigue aceptando.
 */
export const orderListQuery = z.object({
  filtro: z.enum(Object.keys(ORDER_FILTERS) as [OrderFilter, ...OrderFilter[]]).optional(),
  view: z.enum(Object.keys(ORDER_VIEWS) as [OrderView, ...OrderView[]]).optional(),
  day: z.enum(DAY_OPTIONS).optional(),
  channel: z.enum(ORDER_CHANNELS).optional(),
  origin: z.enum(ORIGIN_OPTIONS).optional(),
  /** Un repartidor (su id), «agency» o «none». */
  courier: z.union([z.uuid(), z.enum(["agency", "none"])]).optional(),
  charge: z.enum(CHARGE_OPTIONS).optional(),
  /** El número, el nombre o el teléfono de la clienta. */
  q: z.string().trim().max(60).optional(),
})
export type OrderListQuery = z.infer<typeof orderListQuery>

/** Los filtros que se cuentan por opción, cada uno con su expresión sobre `o`. */
type Facet = "day" | "channel" | "origin" | "courier" | "charge"
const FACETS: Facet[] = ["day", "channel", "origin", "courier", "charge"]

function facetSql(facet: Facet, today: string): SQL {
  switch (facet) {
    case "day":
      return daySql("o", today)
    case "channel":
      return sql`o.channel`
    case "origin":
      return originSql("o")
    case "courier":
      return courierSql("o")
    case "charge":
      return chargeSql("o")
  }
}

export async function listOrders(
  appDb: Db,
  person: Person,
  storeId: string,
  query: OrderListQuery = {},
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx, seat) => {
    const today = await todayIn(tx, storeId, now)
    const filter = query.filtro ?? (query.view ? null : "open")
    // Lo de antes: un estado de la base, «para entregar hoy» y «pago por confirmar».
    const dueToday = sql`o.state in ('to_ship', 'on_the_way') and o.deliver_on <= ${today}::date`
    const toConfirm = sql`exists (select 1 from order_payment p where p.order_id = o.id and p.status = 'to_confirm')`
    const legacy = (f: OrderFilter | null) =>
      f === null
        ? sql`true`
        : sql`o.state in (${sql.join(
            ORDER_FILTERS[f].map((state) => sql`${state}`),
            sql`, `,
          )}) ${f === "today" ? sql`and ${dueToday}` : sql``}
          ${f === "to_confirm" ? sql`and ${toConfirm}` : sql``}`
    const search = searchSql("o", query.q)
    // Todo lo pedido, menos el filtro que se está contando (así cada opción dice cuántos verías).
    const where = (skip?: Facet | "view") =>
      sql.join(
        [
          sql`o.store_id = ${storeId}`,
          // Los pedidos de prueba no son ventas: no entran a la lista ni a sus conteos.
          sql`o.test = false`,
          legacy(filter),
          search,
          skip !== "view" && query.view ? viewSql("o", query.view, today) : sql`true`,
          ...FACETS.filter((facet) => facet !== skip && query[facet] !== undefined).map(
            (facet) => sql`${facetSql(facet, today)} = ${query[facet]}`,
          ),
        ],
        sql` and `,
      )
    const byDay = filter === "today" || filter === "to_deliver"
    const found = (await tx.execute<{
      id: string
      step: OrderStep
      rep: string | null
      cobro: ChargeOption | null
      origen: OriginOption
    }>(sql`
      select o.id, ${stepSql("o", today)} as step, ${courierSql("o")} as rep,
        ${chargeSql("o")} as cobro, ${originSql("o")} as origen
      from sale_order o
      where ${where()}
      order by ${byDay ? sql`o.deliver_on asc nulls last, o.number asc` : sql`o.created_at desc`}
      limit 200`)) as {
      id: string
      step: OrderStep
      rep: string | null
      cobro: ChargeOption | null
      origen: OriginOption
    }[]
    const ids = found.map((row) => row.id)
    const facts = new Map(found.map((row) => [row.id, row]))
    const rows = ids.length
      ? await tx
          .select({
            id: saleOrder.id,
            number: saleOrder.code,
            /** La moneda con que nació: un anulado de antes de cambiarla sigue en la suya. */
            currency: saleOrder.currency,
            state: saleOrder.state,
            channel: saleOrder.channel,
            customerName: saleOrder.customerName,
            totalCents: saleOrder.totalCents,
            paymentName: saleOrder.paymentName,
            paymentCollection: saleOrder.paymentCollection,
            paysWithCents: saleOrder.paysWithCents,
            advanceCents: saleOrder.advanceCents,
            deliveryName: saleOrder.deliveryName,
            deliveryType: saleOrder.deliveryType,
            deliveryZone: saleOrder.deliveryZone,
            deliverOn: saleOrder.deliverOn,
            slotStart: saleOrder.slotStart,
            slotEnd: saleOrder.slotEnd,
            courierId: saleOrder.courierId,
            agency: saleOrder.agency,
            tracking: saleOrder.tracking,
            priceExpiresAt: saleOrder.priceExpiresAt,
            heldUntil: saleOrder.heldUntil,
            createdAt: saleOrder.createdAt,
            createdBy: saleOrder.createdBy,
            argosBriefId: saleOrder.argosBriefId,
            test: saleOrder.test,
            bySofi: sql<boolean>`${saleOrder.createdBy} = ${SOFI_ACTOR}`,
            /** «Cambio del 0147»: el número del pedido entregado del que sale (tablero 17). */
            exchangeOf: sql<
              string | null
            >`(select e.code from sale_order e where e.id = ${saleOrder.exchangeOfId})`,
          })
          .from(saleOrder)
          .where(inArray(saleOrder.id, ids))
      : []
    const order = new Map(ids.map((id, i) => [id, i]))
    rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    const lines = ids.length
      ? await tx
          .select({
            orderId: saleOrderLine.orderId,
            productId: saleOrderLine.productId,
            productName: saleOrderLine.productName,
            variantName: saleOrderLine.variantName,
            quantity: saleOrderLine.quantity,
            gift: saleOrderLine.gift,
          })
          .from(saleOrderLine)
          .where(inArray(saleOrderLine.orderId, ids))
          .orderBy(asc(saleOrderLine.position))
      : []
    // Quién confirmó el pago: «Yape · confirmado por Rosa» (el último, si pagó en partes).
    const confirmed = ids.length
      ? await tx
          .select({
            orderId: orderPayment.orderId,
            name: accountCopy.name,
            kind: orderPayment.kind,
          })
          .from(orderPayment)
          .leftJoin(accountCopy, eq(accountCopy.userId, orderPayment.reviewedBy))
          .where(and(inArray(orderPayment.orderId, ids), eq(orderPayment.status, "confirmed")))
          .orderBy(asc(orderPayment.reviewedAt))
      : []
    const balances = await balancesIn(tx, ids)
    const linesBy = Map.groupBy(lines, (line) => line.orderId)
    const confirmedBy = new Map(confirmed.map((c) => [c.orderId, c]))
    // La foto del primer producto de cada pedido, si el catálogo la tiene.
    const firstProducts = [...new Set(ids.map((id) => linesBy.get(id)?.[0]?.productId))].filter(
      (id): id is string => Boolean(id),
    )
    const photoBy = await firstPhotosIn(tx, storeId, firstProducts)
    const couriers = await courierNamesIn(tx, storeId)
    const people = await namesOf(
      tx,
      rows.map((row) => row.createdBy),
    )
    const campaigns = await originCampaignsIn(
      tx,
      storeId,
      rows.map((row) => row.argosBriefId),
    )

    // Lo de antes: cuántos hay en cada pestaña de la lista que ya existe.
    const counted = (await tx.execute<{ state: OrderState; n: number }>(sql`
      select o.state, count(*)::int as n from sale_order o
      where o.store_id = ${storeId} and o.test = false
      group by o.state`)) as { state: OrderState; n: number }[]
    const byState = Object.fromEntries(counted.map((c) => [c.state, Number(c.n)])) as Partial<
      Record<OrderState, number>
    >
    const total = (states: OrderState[]) => states.reduce((n, s) => n + (byState[s] ?? 0), 0)
    const countWhere = async (condition: SQL) =>
      Number(
        (
          (await tx.execute<{ n: number }>(sql`
            select count(*)::int as n from sale_order o
            where o.store_id = ${storeId} and o.test = false and ${condition}`)) as {
            n: number
          }[]
        )[0]?.n ?? 0,
      )

    // Cuántos hay en cada etapa con los filtros puestos, y cuántos en cada opción de cada filtro:
    // solo para la lista que pide una etapa (`vista`); la de antes no las lee.
    const withCounts = query.view !== undefined
    const steps = withCounts
      ? ((await tx.execute<{ step: OrderStep; n: number }>(sql`
      select ${stepSql("o", today)} as step, count(*)::int as n from sale_order o
      where ${where("view")} group by 1`)) as { step: OrderStep; n: number }[])
      : []
    const perStep = new Map(steps.map((row) => [row.step, Number(row.n)]))
    const views = withCounts
      ? (Object.fromEntries(
          await Promise.all(
            (Object.keys(ORDER_VIEWS) as OrderView[]).map(async (view) => {
              const inView = ORDER_VIEWS[view]
              if (view === "all") return [view, [...perStep.values()].reduce((a, b) => a + b, 0)]
              if (inView === null)
                return [
                  view,
                  await countWhere(sql`${where("view")} and ${viewSql("o", view, today)}`),
                ]
              return [view, inView.reduce((n, step) => n + (perStep.get(step) ?? 0), 0)]
            }),
          ),
        ) as Record<OrderView, number>)
      : null
    const facets = {} as Record<Facet, { value: string; label?: string; count: number }[]>
    for (const facet of withCounts ? FACETS : []) {
      const counts = (await tx.execute<{ value: string | null; n: number }>(sql`
        select ${facetSql(facet, today)} as value, count(*)::int as n from sale_order o
        where ${where(facet)} group by 1`)) as { value: string | null; n: number }[]
      const countOf = new Map(counts.map((row) => [row.value, Number(row.n)]))
      const fixed: Record<Exclude<Facet, "courier">, readonly string[]> = {
        day: DAY_OPTIONS,
        channel: ORDER_CHANNELS,
        origin: ORIGIN_OPTIONS,
        charge: CHARGE_OPTIONS,
      }
      facets[facet] =
        facet === "courier"
          ? [
              // Cada repartidor que lleva algo de lo que se mira, por agencia y sin repartidor.
              ...counts
                .filter((row) => row.value && row.value !== "agency" && row.value !== "none")
                .map((row) => ({
                  value: row.value!,
                  label: couriers.get(row.value!) ?? "Repartidor",
                  count: Number(row.n),
                }))
                .sort((a, b) => a.label.localeCompare(b.label, "es")),
              { value: "agency", count: countOf.get("agency") ?? 0 },
              { value: "none", count: countOf.get("none") ?? 0 },
            ]
          : fixed[facet].map((value) => ({ value, count: countOf.get(value) ?? 0 }))
    }

    // «Te toca» de los pedidos (decisión 14): lo que necesita a quien mira, de la misma función que
    // Inicio (`toDoIn`), solo lo de un pedido. Cada fila lleva lo suyo: su botón abre el cajón.
    // También los cambios, devoluciones y reclamos (un reclamo sin pedido va solo en el encabezado).
    const toDo = (await toDoIn(tx, storeId, seat, today, "pedidos")).filter(
      (item) => "orderId" in item,
    )
    const toDoBy = new Map<string, ToDoItem>()
    for (const item of toDo)
      if ("orderId" in item && item.orderId && !toDoBy.has(item.orderId))
        toDoBy.set(item.orderId, item)
    // El caso de cada fila (el del entregado o el del pedido del cambio): su etapa, para la vista
    // «Cambios y devoluciones».
    const caseBy = await rowCasesIn(tx, ids)
    return {
      /** El día de hoy en la tienda: con él se dice «hoy», «mañana» o «ayer». */
      today,
      /** Lo que le toca a quien mira, de los pedidos: «Te toca · N» del encabezado. */
      toDo,
      orders: rows.map(({ createdBy, slotStart, slotEnd, argosBriefId, ...row }) => {
        const own = linesBy.get(row.id) ?? []
        const paid = confirmedBy.get(row.id)
        const balance = balances.get(row.id) ?? unpaidBalance(row.totalCents)
        const fact = facts.get(row.id)!
        const firstProduct = own[0]?.productId
        const slot = slotOf({ slotStart, slotEnd })
        return {
          ...row,
          /** El paso que se ve (`order-steps.ts`): el mismo del pedido, Despachos e Inicio. */
          step: fact.step,
          /** El cobro, del saldo único: «al_recibir», «pagado» o «falta»; null si se anuló. */
          charge: fact.cobro,
          /** De dónde vino: una campaña de Argos, Sofi o el equipo (solo información). */
          origin: originOf(
            createdBy,
            people.get(createdBy) ?? null,
            argosBriefId ? (campaigns.get(argosBriefId) ?? null) : null,
          ),
          /** La foto del primer producto, si el catálogo la tiene. */
          photoId: firstProduct ? (photoBy.get(firstProduct) ?? null) : null,
          slot: slot ? { ...slot, label: slotLabel(slot) } : null,
          courierName: row.courierId ? (couriers.get(row.courierId) ?? null) : null,
          lines: own.map(({ orderId: _, productId: _p, ...line }) => line),
          confirmedBy: paid ? (paid.kind === "link" ? "el pago en línea" : paid.name) : null,
          balance,
          paid: balance.paid,
          /** El vuelto que lleva quien entrega: «Lleva vuelto de S/ 71». */
          change: changeOf(row.paysWithCents, doorCentsOf(row, balance.dueCents)),
          /** Lo que le toca a quien mira en este pedido (su botón en la lista), o null. */
          toDo: toDoBy.get(row.id) ?? null,
          /** Su cambio o su devolución (el más nuevo), con su etapa; null si no tiene. */
          returnCase: caseBy.get(row.id) ?? null,
        }
      }),
      /** Lo de la lista de antes: cuántos hay en cada una de sus pestañas. */
      counts: {
        open: total(OPEN),
        to_confirm: await countWhere(toConfirm),
        to_pay: total(["to_pay"]),
        to_deliver: total(TO_DELIVER),
        today: await countWhere(dueToday),
        delivered: total(["delivered"]),
        cancelled: total(["cancelled"]),
      } satisfies Record<OrderFilter, number>,
      /** Cuántos hay en cada etapa, con los filtros puestos; null si no se pidió una etapa. */
      views,
      /**
       * Cada opción de cada filtro con cuántos verías al elegirla (con lo demás puesto); vacío si no
       * se pidió una etapa.
       */
      facets,
    }
  })
}

/**
 * Lo que ya vuelve de un pedido entregado en sus cambios que no se anularon, por variante (todas
 * las filas de esa variante: una por línea del pedido).
 */
export async function returnedIn(
  tx: Db,
  storeId: string,
  orderId: string,
): Promise<Map<string, number>> {
  const back = await tx
    .select({
      variantId: saleOrderReturn.variantId,
      quantity: sql<number>`sum(${saleOrderReturn.quantity})::int`,
    })
    .from(saleOrderReturn)
    .innerJoin(saleOrder, eq(saleOrder.id, saleOrderReturn.orderId))
    .where(
      and(
        eq(saleOrderReturn.storeId, storeId),
        eq(saleOrder.exchangeOfId, orderId),
        ne(saleOrder.state, "cancelled"),
      ),
    )
    .groupBy(saleOrderReturn.variantId)
  return new Map(back.map((row) => [row.variantId, Number(row.quantity)]))
}

/**
 * Lo que todavía puede volver de un pedido entregado (tablero 17): cada variante de sus líneas,
 * menos lo que ya vuelve en sus cambios que no se anularon. Una variante puede ir en dos líneas (a
 * precios distintos, tras un «Cambiar»): se cuenta junta, con su cantidad total.
 */
export async function returnableIn(
  tx: Db,
  storeId: string,
  orderId: string,
  lines: { variantId: string; quantity: number }[],
): Promise<{ variantId: string; quantity: number }[]> {
  const used = await returnedIn(tx, storeId, orderId)
  const total = new Map<string, number>()
  for (const line of lines)
    total.set(line.variantId, (total.get(line.variantId) ?? 0) + line.quantity)
  return [...total]
    .map(([variantId, quantity]) => ({
      variantId,
      quantity: quantity - (used.get(variantId) ?? 0),
    }))
    .filter((line) => line.quantity > 0)
}

/** Lo que dice un pedido que gestorIA anuló porque lo separado venció (`automations.ts`). */
export const EXPIRED_REASON = "Venció lo separado sin pago: se liberó lo que llevaba"

/**
 * El pedido venció en una relámpago y gestorIA lo anuló (D15): un pago que llegue se acepta a ese
 * precio o se devuelve. Uno anulado a mano no: ahí el pago se confirma como siempre.
 */
export async function flashExpiredIn(
  tx: Db,
  order: { id: string; state: string; cancelReason: string | null },
): Promise<boolean> {
  return (
    order.state === "cancelled" &&
    order.cancelReason === EXPIRED_REASON &&
    (await flashLinesIn(tx, order.id))
  )
}

/**
 * Si aceptar a ese precio un pedido vencido pasa el tope de su relámpago: cuántas quedan y cuántas
 * lleva el pedido. Avisa, no frena: lo decide la persona. Null si no se pasa o no hay tope.
 */
export async function flashOverIn(
  tx: Db,
  storeId: string,
  orderId: string,
  now = new Date(),
): Promise<{ name: string; left: number; units: number } | null> {
  const lines = await tx
    .select({
      id: storePromotion.id,
      name: storePromotion.name,
      unitLimit: storePromotion.unitLimit,
      units: sql<number>`sum(${saleOrderLine.quantity})::int`,
    })
    .from(saleOrderLine)
    .innerJoin(storePromotion, eq(storePromotion.id, saleOrderLine.promotionId))
    .where(and(eq(saleOrderLine.orderId, orderId), eq(storePromotion.flash, true)))
    .groupBy(storePromotion.id, storePromotion.name, storePromotion.unitLimit)
  const limited = lines.filter((l) => l.unitLimit !== null)
  if (limited.length === 0) return null
  const used = await promotionUnitsUsed(
    tx,
    storeId,
    limited.map((l) => l.id),
    now,
    orderId,
  )
  for (const l of limited) {
    const left = Math.max(0, l.unitLimit! - (used.get(l.id) ?? 0))
    if (l.units > left) return { name: l.name, left, units: l.units }
  }
  return null
}

/** Si el pedido lleva algo que se ganó en una relámpago (D15: lo que venció con ella se decide a mano). */
export async function flashLinesIn(tx: Db, orderId: string): Promise<boolean> {
  const [row] = await tx.execute<{ flash: boolean }>(sql`
    select exists (
      select 1 from sale_order_line l join promotion p on p.id = l.promotion_id
      where l.order_id = ${orderId} and p.flash) as flash`)
  return Boolean(row?.flash)
}

/**
 * El pedido, en la transacción de la tienda. Con `seat` (al abrirlo), también lo que le toca a quien
 * lo mira: el botón principal. Lo que devuelve cada operación no lo lleva: la pantalla vuelve a
 * pedir el pedido.
 */
export async function orderDetailIn(
  tx: Db,
  storeId: string,
  orderId: string,
  seat: StoreSeat | null = null,
  linkKey?: Buffer | null,
) {
  const [order] = await tx
    .select()
    .from(saleOrder)
    .where(and(eq(saleOrder.id, orderId), eq(saleOrder.storeId, storeId)))
  if (!order) throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está")
  const lines = await tx
    .select({
      id: saleOrderLine.id,
      productId: saleOrderLine.productId,
      variantId: saleOrderLine.variantId,
      productName: saleOrderLine.productName,
      variantName: saleOrderLine.variantName,
      sku: saleOrderLine.sku,
      quantity: saleOrderLine.quantity,
      listUnitCents: saleOrderLine.listUnitCents,
      autoUnitCents: saleOrderLine.autoUnitCents,
      floorUnitCents: saleOrderLine.floorUnitCents,
      unitCents: saleOrderLine.unitCents,
      gift: saleOrderLine.gift,
      promotionName: saleOrderLine.promotionName,
    })
    .from(saleOrderLine)
    .where(eq(saleOrderLine.orderId, orderId))
    .orderBy(asc(saleOrderLine.position))
  const payments = await tx
    .select({
      id: orderPayment.id,
      kind: orderPayment.kind,
      status: orderPayment.status,
      amountCents: orderPayment.amountCents,
      methodName: orderPayment.methodName,
      methodType: orderPayment.methodType,
      operation: orderPayment.operation,
      hasPhoto: sql<boolean>`${orderPayment.photoType} is not null`,
      missingVoucherPhoto: orderPayment.missingVoucherPhoto,
      note: orderPayment.note,
      createdAt: orderPayment.createdAt,
      createdBy: orderPayment.createdBy,
      reviewedAt: orderPayment.reviewedAt,
      reviewedBy: orderPayment.reviewedBy,
      // A nombre de quién está el medio de la tienda: quien confirma lo compara con su Yape o su
      // banco. Es el dato de la tienda, nunca lo que el modelo leyó de la captura.
      // El nombre y el tipo no son únicos en la tienda: se toma uno, sin repetir el pago.
      // Escrito a mano: dentro de un select de una sola tabla, drizzle no califica las columnas y
      // `store_id` se leería de `spm`. Primero el medio que eligió el pedido, si es el mismo.
      holder: sql<string | null>`(select spm.holder from store_payment_method spm
        where spm.store_id = "order_payment"."store_id" and spm.name = "order_payment"."method_name"
          and spm.type_code = "order_payment"."method_type" and spm.holder is not null
        order by spm.id = (select o.payment_method_id from sale_order o
            where o.id = "order_payment"."order_id") desc nulls last, spm.created_at
        limit 1)`,
    })
    .from(orderPayment)
    .where(eq(orderPayment.orderId, orderId))
    .orderBy(asc(orderPayment.createdAt))
  // A quien ya no reparte, la tienda no le ve la cuenta (`0123`): lo que hizo queda con el nombre
  // con que lo tenía de repartidor.
  const courierPeople = new Map(
    (
      await tx
        .select({ userId: storeCourier.userId, name: storeCourier.name })
        .from(storeCourier)
        .where(and(eq(storeCourier.storeId, storeId), isNotNull(storeCourier.userId)))
    ).map((row) => [row.userId, row.name]),
  )
  const events = (
    await tx
      .select({
        id: orderEvent.id,
        deliveryStatus: whatsappSend.state,
        // Por qué no salió un aviso («No se pudo avisar por WhatsApp: …», «Ya no correspondía: …»).
        deliveryError: whatsappSend.error,
        action: orderEvent.action,
        detail: orderEvent.detail,
        createdAt: orderEvent.createdAt,
        actorName: accountCopy.name,
        actorUserId: orderEvent.actorUserId,
      })
      .from(orderEvent)
      .leftJoin(
        whatsappSend,
        and(
          eq(whatsappSend.messageId, orderEvent.id),
          eq(whatsappSend.storeId, orderEvent.storeId),
        ),
      )
      .leftJoin(accountCopy, eq(accountCopy.userId, orderEvent.actorUserId))
      .where(eq(orderEvent.orderId, orderId))
      .orderBy(asc(orderEvent.seq))
  ).map((event) => ({
    ...event,
    actorName: event.actorName ?? courierPeople.get(event.actorUserId) ?? null,
  }))
  const checks = await receiptChecksIn(tx, storeId, orderId)
  const people = [...new Set(payments.flatMap((p) => [p.createdBy, p.reviewedBy]))].filter(
    (id): id is string => Boolean(id),
  )
  const accounts = people.length
    ? await tx
        .select({ userId: accountCopy.userId, name: accountCopy.name })
        .from(accountCopy)
        .where(inArray(accountCopy.userId, people))
    : []
  const names = new Map<string | null, string>([
    ...courierPeople,
    ...accounts.map((row): [string, string] => [row.userId, row.name]),
  ])
  // Pagado y por salir sin tener fuera lo de sus líneas: no alcanzaba el stock al pagar, o al
  // cambiarlo.
  const stockPending =
    order.state === "to_ship" &&
    order.paymentCollection !== "on_delivery" &&
    !order.test &&
    (
      await tx.execute<{ short: boolean }>(
        sql`select ${stockShortSql("o")} as short from sale_order o where o.id = ${order.id}`,
      )
    )[0]?.short === true
  // La primera foto de cada producto.
  const photoBy = await firstPhotosIn(
    tx,
    storeId,
    lines.map((l) => l.productId),
  )
  const {
    storeId: _s,
    linkRef: _r,
    conversationId: _c,
    numberPrefix: _n,
    code: _code,
    taxRegime,
    ...rest
  } = order
  // Sus importes son de la moneda con que nació (una prueba de antes de cambiarla sigue en la suya).
  const currency = order.currency ?? (await storeRow(tx, storeId)).currency
  // El link solo se ofrece a un pedido por pagar, con la pasarela cobrando de verdad. En modo
  // prueba, el pedido lo dice (y se cobra con captura o al recibir).
  const link = order.state === "to_pay" || order.linkUrl ? await linkStateIn(tx, storeId) : null
  const linkConnected = order.state === "to_pay" && chargesOrders(link)
  const linkTestMode = Boolean(link?.usable && link.mode === "test")
  // Conectada, pero Mercado Pago ya no deja usarla (venció o quitaron el permiso).
  const linkBroken = Boolean(link && !link.usable)
  const balance = await balanceIn(tx, order)
  const now = Date.now()
  // Al recibir, lo que se cobra en la puerta y si es en efectivo (se anota con cuánto paga).
  const doorCents = doorCentsOf(order, balance.dueCents)
  const [doorMethod] =
    order.paymentCollection === "on_delivery" && OPEN.includes(order.state) && order.paymentMethodId
      ? await tx
          .select({ typeCode: storePaymentMethod.typeCode })
          .from(storePaymentMethod)
          .where(eq(storePaymentMethod.id, order.paymentMethodId))
      : []
  // El link vigente (dinero): sin vencer y con la pasarela todavía conectada y usable. Uno de una
  // cuenta que ya no está (o que venció o perdió el permiso) no se muestra como vigente.
  const publicLink =
    linkConnected && linkKey ? await existingOrderUrl(tx, storeId, orderId, linkKey) : null
  const liveLink =
    publicLink ??
    (order.linkUrl && (!order.linkExpiresAt || order.linkExpiresAt.getTime() > now) && link?.usable
      ? order.linkUrl
      : null)
  // Cambios y devoluciones (tablero 17): de qué pedido sale este, los que salieron de este, lo que
  // vuelve y, si está entregado, lo que todavía puede volver.
  const [from] = order.exchangeOfId
    ? await tx
        .select({ id: saleOrder.id, number: saleOrder.code })
        .from(saleOrder)
        .where(eq(saleOrder.id, order.exchangeOfId))
    : []
  const exchanges = await tx
    .select({ id: saleOrder.id, number: saleOrder.code, state: saleOrder.state })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.exchangeOfId, order.id)))
    .orderBy(asc(saleOrder.number))
  const returns = order.exchangeOfId
    ? await tx
        .select({
          variantId: saleOrderReturn.variantId,
          productName: saleOrderReturn.productName,
          variantName: saleOrderReturn.variantName,
          sku: saleOrderReturn.sku,
          quantity: saleOrderReturn.quantity,
          unitCents: saleOrderReturn.unitCents,
          reason: saleOrderReturn.reason,
          returnedAt: saleOrderReturn.returnedAt,
        })
        .from(saleOrderReturn)
        .where(eq(saleOrderReturn.orderId, order.id))
        .orderBy(asc(saleOrderReturn.position))
    : []
  const returnable =
    order.state === "delivered" && !order.test
      ? await returnableIn(tx, storeId, order.id, lines)
      : []
  // El dinero que la tienda devolvió de lo que sobra, con su medio y quién lo hizo; lo que la
  // pasarela está devolviendo va con su estado («en_curso»). Lo que la pasarela rechazó no se muestra.
  const refunds = await tx
    .select({
      id: orderRefund.id,
      amountCents: orderRefund.amountCents,
      methodName: orderRefund.methodName,
      status: orderRefund.status,
      createdAt: orderRefund.createdAt,
      createdByName: accountCopy.name,
    })
    .from(orderRefund)
    .leftJoin(accountCopy, eq(accountCopy.userId, orderRefund.createdBy))
    .where(and(eq(orderRefund.orderId, order.id), ne(orderRefund.status, "rejected")))
    .orderBy(asc(orderRefund.createdAt))
  const slot = slotOf(order)
  const courierName = order.courierId
    ? ((await courierNamesIn(tx, storeId)).get(order.courierId) ?? null)
    : null
  const quotes = await chatQuotesIn(tx, order.conversationId, events)
  // El paso que se ve (`order-steps.ts`), con la hora de la tienda, y quién y cuándo de cada uno.
  const { timeZone, today } = await storeClockIn(tx, storeId)
  const last = events.findLast((e) => e.action === "shipped" || e.action === "not_delivered")
  // El caso de un cambio o una devolución (`return-cases.ts`): sus casos, y lo que dice su recojo.
  const cases = await casesOfOrderIn(tx, storeId, order.id)
  const own = order.exchangeOfId ? cases.find((c) => c.exchange) : undefined
  const step = stepOf(
    {
      state: order.state,
      deliverOn: order.deliverOn,
      packedAt: order.packedAt,
      missed: order.state === "to_ship" && last?.action === "not_delivered",
      paid: balance.paid,
      waiting: payments.some((p) => p.status === "to_confirm"),
      returnStage: returnStageOf(own ?? null, order.state),
      back: backOf(order.state, events),
    },
    today,
  )
  const actorNames = await namesOf(tx, [order.createdBy, order.packedBy])
  const pathEvents: PathInput["events"] = events.map((e) => ({
    action: e.action,
    detail: e.detail,
    createdAt: e.createdAt,
    actorUserId: e.actorUserId,
    actorName: e.actorName,
  }))
  const path = pathOf({
    step,
    number: order.code,
    customerName: order.customerName,
    createdAt: order.createdAt,
    deliverOn: order.deliverOn,
    deliveryType: order.deliveryType,
    deliveryZone: order.deliveryZone,
    slotLabel: slot ? slotLabel(slot) : null,
    courierName,
    agency: order.agency,
    paymentCollection: order.paymentCollection,
    advanceCents: order.advanceCents,
    heldUntil: order.heldUntil,
    linkUrl: liveLink,
    linkExpiresAt: order.linkExpiresAt,
    dueCents: balance.dueCents,
    pendingCents: balance.pendingCents,
    confirmedCents: balance.confirmedCents,
    paid: balance.paid,
    currency,
    hadReceipt: payments.some(
      (p) => p.kind === "proof" || (p.kind === "link" && p.status !== "confirmed"),
    ),
    anyPayment: payments.length > 0,
    events: pathEvents,
    today,
    timeZone,
    now: new Date(now),
    holiday: order.deliverOn
      ? ((await holidaysIn(tx, storeId, order.deliverOn, order.deliverOn)).get(order.deliverOn) ??
        null)
      : null,
  })
  // «Venta de la campaña «…»»: pagado dentro de los 7 días del mensaje de una campaña (solo mide).
  const sale = order.test ? null : await orderCampaignIn(tx, storeId, order.id)
  // Un pago de Culqi o Niubiz del que no se sabe si entró: lo revisa una persona en su panel.
  const [cardInDoubt] = await tx
    .select({
      attemptId: paymentAttempt.id,
      provider: paymentAttempt.provider,
      purchaseNumber: paymentAttempt.providerRef,
      amountCents: paymentAttempt.amountCents,
      createdAt: paymentAttempt.createdAt,
    })
    .from(paymentAttempt)
    .where(
      and(
        eq(paymentAttempt.storeId, storeId),
        eq(paymentAttempt.orderId, order.id),
        inArray(paymentAttempt.provider, ["culqi", "niubiz"]),
        eq(paymentAttempt.status, "unknown"),
      ),
    )
  const flashExpired = await flashExpiredIn(tx, order)
  return {
    ...rest,
    number: order.code,
    /**
     * El pago en duda (Culqi o Niubiz), para «Revisé el pago con tarjeta»; null si no hay. Con Niubiz
     * va su número de compra, para buscarlo en su portal.
     */
    cardInDoubt: cardInDoubt ?? null,
    /**
     * Anulado porque venció lo separado de una relámpago: si llega un pago, una persona decide
     * (aceptarlo a ese precio o devolver, D15).
     */
    flashExpired,
    /** Aceptarlo pasaría el tope de su relámpago: cuántas quedan y cuántas lleva (avisa, no frena). */
    flashOver: flashExpired ? await flashOverIn(tx, storeId, order.id) : null,
    currency,
    /** El IGV de su total, según el régimen de la tienda cuando nació; null: no se separa. */
    tax: orderTaxOf(taxRegime, order.totalCents),
    /** La campaña de Argos que lo vendió, con su motivo; null si no salió de una. */
    campaign: sale
      ? {
          title: await campaignTitleIn(tx, storeId, sale.action),
          reason: sale.reason,
        }
      : null,
    /**
     * El paso que se ve (`order-steps.ts`): el mismo de la lista, Despachos e Inicio. La pantalla no lo
     * calcula.
     */
    step,
    /** Los pasos del camino, a lo ancho: el hecho con quién y cuándo, el que falta con quién y cuándo. */
    path: path.steps,
    /** Lo que falta, en orden: quién lo moverá y cuándo. */
    missing: path.missing,
    /** De dónde vino: una campaña de Argos (con su motivo), Sofi o el equipo (solo información). */
    origin: originOf(
      order.createdBy,
      actorNames.get(order.createdBy) ?? null,
      order.argosBriefId
        ? ((await originCampaignsIn(tx, storeId, [order.argosBriefId])).get(order.argosBriefId) ??
            null)
        : null,
    ),
    /** «Se lo di a…»: quién lo empacó. */
    packedByName: order.packedBy ? (actorNames.get(order.packedBy) ?? null) : null,
    /** Lo que le toca a quien lo mira (el botón principal), de la misma función que «Te toca». */
    toDo: seat
      ? await orderToDoIn(
          tx,
          storeId,
          order.id,
          seat,
          today,
          stockPending,
          cases.some((c) => c.state !== "closed" && c.state !== "rejected"),
        )
      : null,
    /** Su franja, «9–13 h»; null: sin franja. */
    slot: slot ? { ...slot, label: slotLabel(slot) } : null,
    /** Quién lo lleva. */
    courierName,
    /** «Cambio del 0147»: el pedido entregado del que sale. */
    exchangeOf: from ?? null,
    /** «Cambio en el 0171»: los cambios que salieron de este pedido. */
    exchanges,
    /** Lo que vuelve en este cambio, con su motivo y cuándo llegó. */
    returns,
    /** Lo que todavía puede volver de este pedido entregado, por variante. */
    returnable,
    /** Lo que la tienda devolvió de lo que sobra («Devuelto · Plin − S/ 129»). */
    refunds,
    /** Lo que la tienda se queda de lo pagado al anular (su regla del adelanto). */
    keptCents: events.some(
      (e) => e.action === "cancelled" && typeof e.detail.keptCents === "number",
    )
      ? order.keptCents
      : 0,
    /** La factura que pidió (entera, para copiarla) y si la tienda da factura; null: boleta. */
    invoice: await invoiceViewIn(tx, order.id),
    issuesInvoices: await issuesInvoicesIn(tx, storeId),
    /** Sus cambios y devoluciones con la política (o el caso del que salió este pedido). */
    cases: cases.map(({ exchange: _, ...c }) => c),
    /** Lo armó Sofi en la conversación. */
    bySofi: order.createdBy === SOFI_ACTOR,
    /** La tienda conectó su link de pago: se puede ofrecer «Link de pago». */
    linkConnected,
    linkTestMode,
    linkBroken,
    /** La ficha de la clienta que se ve (si quedó dentro de otra, esa otra); nula sin ficha. */
    customerId: await shownCustomerId(tx, order.customerId),
    linkUrl: liveLink,
    priceExpired: Boolean(order.priceExpiresAt && order.priceExpiresAt.getTime() <= now),
    /** Lo cobrado, lo por confirmar y lo que falta cobrar (`balance.ts`), con sus cargos. */
    balance,
    /**
     * Los cargos del pedido (dinero): el viaje que no se entregó, si la regla de la tienda dice que lo
     * paga la clienta. Están en lo que falta cobrar; en un pedido anulado, no se cobran.
     */
    charges: paidChargesOf(await chargesOfIn(tx, order.id), balance, order.totalCents),
    /** «Pagado»: no falta cobrar y todo está confirmado. */
    paid: balance.paid,
    /**
     * El vuelto que lleva quien entrega (decisión 5): con cuánto dijo que paga y el vuelto, del saldo
     * único. Null si no lo dijo o ya no debe nada.
     */
    change: changeOf(order.paysWithCents, doorCents),
    /**
     * Al recibir y todavía sin entregar: lo que se cobra en la puerta (lo que falta, menos el
     * adelanto que espera su link) y si es en efectivo. Null en lo demás.
     */
    door:
      order.paymentCollection === "on_delivery" && OPEN.includes(order.state)
        ? { cents: doorCents, cash: doorMethod?.typeCode === "10" }
        : null,
    /** Ya entró dinero: un pago confirmado, o uno por el link que espera a una persona. */
    moneyIn: payments.some(
      (p) => p.status === "confirmed" || (p.kind === "link" && p.status === "to_confirm"),
    ),
    /** Pagado, pero el stock no alcanzaba: se descuenta al salir. */
    stockPending,
    lines: lines.map((line) => ({
      ...line,
      photoId: photoBy.get(line.productId) ?? null,
    })),
    payments: payments.map(({ createdBy, reviewedBy, ...p }) => ({
      ...p,
      createdByName: createdBy ? (names.get(createdBy) ?? agentName(createdBy)) : null,
      reviewedByName: reviewedBy ? (names.get(reviewedBy) ?? null) : null,
      byLink: p.kind === "link" && createdBy === null,
      /** Si se confirma, cuánto pasaría de lo que debe: más de 0 es un pago doble. */
      overIfConfirmedCents: overIfConfirmed(balance, order.totalCents, p),
      /** La lectura de la captura (`receipt-check.ts`): solo qué se ve distinto, nunca lo leído. */
      check: checks.get(p.id)?.check ?? null,
      /** La misma captura en otro pedido, con el estado de ese pago. */
      repeated: checks.get(p.id)?.repeated ?? [],
    })),
    events: events.map(({ actorUserId, ...event }, i) => {
      const at = pathEvents[i]!
      return {
        ...event,
        actorName: event.actorName ?? agentName(actorUserId),
        byLink: actorUserId === null,
        /** Quién lo hizo, para el seguimiento: gestorIA, Sofi, la pasarela, la persona, la clienta. */
        ...whoOf(at, order),
        /** El paso del camino que completó («Pagado»), si completó alguno. */
        step: stepOfEvent(at),
        /** Lo que escribió la clienta en el chat justo antes, si lo hizo Sofi en su conversación. */
        quote: quotes.get(event.id) ?? null,
      }
    }),
  }
}

/** Hasta cuánto antes de lo que hizo Sofi se busca lo que escribió la clienta en el chat. */
const QUOTE_WINDOW_MS = 30 * 60_000

/**
 * El trozo del chat de cada cosa que hizo Sofi al armar el pedido o anotar su captura (decisión
 * 28): el último mensaje de la clienta antes, en la conversación del pedido. Solo lo que Sofi hizo
 * en su conversación: lo anotado por el equipo no lleva cita.
 */
async function chatQuotesIn(
  tx: Db,
  conversationId: string | null,
  events: { id: string; action: string; actorUserId: string | null; createdAt: Date }[],
): Promise<Map<string, string>> {
  const quoted = events.filter(
    (e) => e.actorUserId === SOFI_ACTOR && (e.action === "created" || e.action === "proof"),
  )
  if (!conversationId || quoted.length === 0) return new Map()
  const messages = await tx
    .select({ text: conversationMessage.text, createdAt: conversationMessage.createdAt })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.author, "customer"),
        gte(
          conversationMessage.createdAt,
          new Date(quoted[0]!.createdAt.getTime() - QUOTE_WINDOW_MS),
        ),
        lte(conversationMessage.createdAt, quoted.at(-1)!.createdAt),
      ),
    )
    .orderBy(asc(conversationMessage.seq))
  const out = new Map<string, string>()
  for (const event of quoted) {
    const said = messages.findLast((m) => m.createdAt <= event.createdAt)
    if (said && event.createdAt.getTime() - said.createdAt.getTime() <= QUOTE_WINDOW_MS)
      out.set(event.id, said.text.length > 140 ? `${said.text.slice(0, 139)}…` : said.text)
  }
  return out
}

/** La primera foto de cada producto (la de su posición más baja), por su id. */
export async function firstPhotosIn(
  tx: Db,
  storeId: string,
  productIds: string[],
): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map()
  const photos = await tx
    .selectDistinctOn([productPhoto.productId], {
      productId: productPhoto.productId,
      id: productPhoto.id,
    })
    .from(productPhoto)
    .where(and(eq(productPhoto.storeId, storeId), inArray(productPhoto.productId, productIds)))
    .orderBy(productPhoto.productId, asc(productPhoto.position))
  return new Map(photos.map((p) => [p.productId, p.id]))
}

/** El nombre de cada cuenta, por su id (los de Sofi, Argos y gestorIA no son cuentas). */
export async function namesOf(tx: Db, ids: (string | null)[]): Promise<Map<string, string>> {
  const people = [...new Set(ids)].filter((id): id is string => Boolean(id && !agentName(id)))
  const rows = people.length
    ? await tx
        .select({ userId: accountCopy.userId, name: accountCopy.name })
        .from(accountCopy)
        .where(inArray(accountCopy.userId, people))
    : []
  return new Map(rows.map((row) => [row.userId, row.name]))
}

/**
 * De dónde vino un pedido (decisión 32): lo armó Sofi o lo anotó alguien del equipo, con su nombre.
 * Es solo información: el 1 % no lo mira. El catálogo y la campaña de Argos se suman aquí cuando
 * existan, con su marca en el pedido (como `originSql` de `order-steps.ts`).
 */
export type OrderOrigin =
  | { kind: "campaign"; title: string; reason: string }
  | { kind: "sofi" }
  | { kind: "team"; name: string | null }

/** La campaña de Argos de la que salió un pedido: su nombre y su motivo. */
export type OriginCampaign = { title: string; reason: string }

export function originOf(
  createdBy: string,
  name: string | null,
  campaign: OriginCampaign | null = null,
): OrderOrigin {
  if (campaign) return { kind: "campaign", ...campaign }
  // Lo que pidió la clienta desde la web todavía no tiene origen propio: dice «Vitrina web».
  return createdBy === SOFI_ACTOR
    ? { kind: "sofi" }
    : { kind: "team", name: name ?? agentName(createdBy) }
}

/**
 * Las campañas de las que salieron unos pedidos (su encargo de Argos, `argos_brief_id`), con su
 * nombre y su motivo. Solo información: el 1 % no lo mira.
 */
export async function originCampaignsIn(
  tx: Db,
  storeId: string,
  briefIds: (string | null)[],
): Promise<Map<string, OriginCampaign>> {
  const ids = [...new Set(briefIds.filter((id): id is string => id !== null))]
  if (ids.length === 0) return new Map()
  const briefs = await tx
    .select({ id: argosBrief.id, action: argosBrief.action, reason: argosBrief.reason })
    .from(argosBrief)
    .where(and(eq(argosBrief.storeId, storeId), inArray(argosBrief.id, ids)))
  const titles = new Map<string, string>()
  const out = new Map<string, OriginCampaign>()
  for (const brief of briefs) {
    if (!titles.has(brief.action))
      titles.set(brief.action, await campaignTitleIn(tx, storeId, brief.action))
    out.set(brief.id, { title: titles.get(brief.action)!, reason: brief.reason })
  }
  return out
}

export async function orderDetail(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  linkKey?: Buffer | null,
) {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "sales.handle", (tx, seat) =>
    orderDetailIn(tx, storeId, orderId, seat, linkKey),
  )
}

/** Lo que se puede vender hoy, con su precio sin negociar y su mínimo, para armar un pedido. */
export async function sellable(appDb: Db, person: Person, storeId: string, now = new Date()) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const rows = await variantPrices(tx, storeId, await todayIn(tx, storeId, now))
    return {
      // El precio de una unidad; el precio por cantidad lo aplica el resumen del pedido.
      variants: rows.map((row) => {
        const auto = autoUnitCents(row.pricing, 1)
        return {
          id: row.id,
          productName: row.productName,
          variantName: row.variantName,
          sku: row.sku,
          stock: row.stock,
          listUnitCents: row.pricing.listUnitCents,
          autoUnitCents: auto,
          floorUnitCents: floorOf(row.pricing, auto),
          promotion: row.promotion,
          /** Por encargo, con cupo o en preventa: se vende sin stock (el pedido espera). */
          sellsWithoutStock: row.sellsWithoutStock,
          status: row.status,
        }
      }),
    }
  })
}

/* --------------------------------------------------------------- cobrar y entregar */

export async function lockOrder(tx: Db, storeId: string, orderId: string) {
  uuidOr404(orderId)
  const [order] = await tx
    .select()
    .from(saleOrder)
    .where(and(eq(saleOrder.id, orderId), eq(saleOrder.storeId, storeId)))
    .for("update")
  if (!order) throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está")
  return order
}

export type OrderRow = typeof saleOrder.$inferSelect

/** La franja de un pedido; null: sin franja. */
export function slotOf(order: Pick<OrderRow, "slotStart" | "slotEnd">) {
  return order.slotStart === null || order.slotEnd === null
    ? null
    : { start: order.slotStart, end: order.slotEnd }
}

export function stateError(order: OrderRow): StoreError {
  const now: Record<OrderState, string> = {
    to_pay: "está por pagar",
    to_confirm: "tiene un pago por confirmar",
    to_ship: "ya está por salir",
    on_the_way: "ya va en camino",
    delivered: "ya fue entregado",
    cancelled: "está anulado",
  }
  return new StoreError(
    409,
    "ORDER_STATE",
    `El pedido ${order.code} ${now[order.state]}. Recarga para verlo.`,
  )
}

/**
 * Un pedido de prueba («Probar a Sofi», «Probar como clienta») no es una venta: se paga de prueba,
 * pero no sale, no se entrega, no se reparte y no avisa a nadie. La base también lo frena
 * (`0080_reglas_pedido_de_prueba.sql`).
 */
export function notForTest(order: Pick<OrderRow, "test">) {
  if (order.test)
    throw new StoreError(
      409,
      "TEST_ORDER",
      "Es un pedido de prueba: no se entrega ni se avisa. No es una venta.",
    )
}

async function setState(tx: Db, order: OrderRow, state: OrderState, extra: Partial<OrderRow> = {}) {
  await tx
    .update(saleOrder)
    .set({ state, updatedAt: new Date(), ...extra })
    .where(eq(saleOrder.id, order.id))
}

/**
 * Lo que vuelve atrás de «Se lo di a…»: si el pedido estaba empacado, deja de estarlo (cambió su
 * día, su repartidor o lo que lleva, o volvió sin entregar) y su historia lo dice.
 */
function unpackOf(order: Pick<OrderRow, "packedAt">) {
  return order.packedAt
    ? { set: { packedAt: null, packedBy: null }, detail: { unpacked: true } }
    : { set: {}, detail: {} }
}

async function saleLines(tx: Db, orderId: string) {
  return tx
    .select({ variantId: saleOrderLine.variantId, quantity: saleOrderLine.quantity })
    .from(saleOrderLine)
    .where(eq(saleOrderLine.orderId, orderId))
}

/**
 * Descuenta el stock del pedido en el kardex. Al confirmar un pago, si no alcanza, no frena: el
 * dinero ya llegó; queda «falta stock» y se descuenta al salir. Devuelve si se descontó.
 */
export async function trySale(tx: Db, order: OrderRow, actor: string): Promise<boolean> {
  // Un pedido de prueba (de «Probar a Sofi») no mueve el stock.
  if (order.test) return true
  const lines = await saleLines(tx, order.id)
  try {
    await tx.transaction((sp) =>
      recordSale(sp as unknown as Db, order.storeId, actor, stockReference(order), lines),
    )
    return true
  } catch (error) {
    if (
      error instanceof StoreError &&
      (error.code === "NOT_ENOUGH_STOCK" || error.code === "VARIANT_REMOVED")
    )
      return false
    throw error
  }
}

/** Si el pedido separa ahora lo que lleva (la misma regla de `stock-holds.ts`). */
async function holdsNowIn(tx: Db, order: Pick<OrderRow, "id">, now: Date): Promise<boolean> {
  const [row] = await tx.execute<{ holds: boolean }>(
    sql`select ${holdsSql("o", now)} as holds from sale_order o where o.id = ${order.id}`,
  )
  return Boolean(row?.holds)
}

/** Al salir (o entregar sin salir), el stock tiene que alcanzar: lo que no hay no sale. */
async function mustSale(tx: Db, order: OrderRow, actor: string) {
  if (order.test) return
  const lines = await saleLines(tx, order.id)
  try {
    await recordSale(tx, order.storeId, actor, stockReference(order), lines)
  } catch (error) {
    if (error instanceof StoreError && error.code === "NOT_ENOUGH_STOCK")
      throw new StoreError(
        409,
        "NOT_ENOUGH_STOCK",
        "No alcanza el stock para este pedido. Registra la entrada en el catálogo y vuelve a intentarlo.",
      )
    if (error instanceof StoreError && error.code === "VARIANT_REMOVED")
      throw new StoreError(
        409,
        "VARIANT_REMOVED",
        "Una de sus variantes ya no se vende. Anula el pedido y anótalo con otra.",
      )
    throw error
  }
}

/**
 * Si el pedido ya recibió dinero: un pago confirmado, o uno que llegó por el link y espera a una
 * persona (el dinero ya está en la cuenta aunque el monto no coincida).
 */
async function moneyReceived(tx: Db, orderId: string): Promise<boolean> {
  const rows = await tx
    .select({ kind: orderPayment.kind, status: orderPayment.status })
    .from(orderPayment)
    .where(eq(orderPayment.orderId, orderId))
  return rows.some(
    (p) => p.status === "confirmed" || (p.kind === "link" && p.status === "to_confirm"),
  )
}

type MethodCopy = { methodName: string; methodType: PaymentTypeCode }

/**
 * El medio de un pago, copiado del de la tienda como se copia en el pedido. Con `methodId`, ese
 * (de la tienda y que se cobre de esa forma); si no, el del pedido si se cobra así, o el primero
 * encendido que se cobre así. Si la tienda ya no tiene ninguno, el nombre del pedido con su tipo
 * (o «1», otro, si ya no se sabe); por el pago en línea, «Pago en línea».
 */
async function methodFor(
  tx: Db,
  storeId: string,
  order: OrderRow,
  collection: PaymentCollection,
  methodId: string | null = null,
): Promise<MethodCopy> {
  const methods = await tx
    .select({
      id: storePaymentMethod.id,
      name: storePaymentMethod.name,
      typeCode: storePaymentMethod.typeCode,
      collection: storePaymentMethod.collection,
      isActive: storePaymentMethod.isActive,
    })
    .from(storePaymentMethod)
    .where(eq(storePaymentMethod.storeId, storeId))
    .orderBy(asc(storePaymentMethod.createdAt))
  const usable = methods.filter((m) => m.collection === collection)
  const copy = (m: { name: string; typeCode: PaymentTypeCode }) => ({
    methodName: m.name,
    methodType: m.typeCode,
  })
  if (methodId) {
    const chosen = usable.find((m) => m.id === methodId)
    if (!chosen)
      throw new StoreError(400, "VALIDATION_ERROR", "Elige un medio de pago de la lista", {
        methodId: "Elige un medio de pago de la lista",
      })
    return copy(chosen)
  }
  const found = usable.find((m) => m.id === order.paymentMethodId) ?? usable.find((m) => m.isActive)
  if (found) return copy(found)
  if (collection === "link") return { methodName: "Pago en línea", methodType: "68" }
  const own = methods.find((m) => m.id === order.paymentMethodId)
  return { methodName: order.paymentName, methodType: own?.typeCode ?? "1" }
}

/**
 * Anota la captura de un pago: queda «por confirmar» hasta que una persona lo mire. Se puede
 * mientras falte cobrar (el pago en partes): el adelanto y después el resto.
 */
export async function addReceipt(
  appDb: Db,
  files: Storage | null | undefined,
  person: Person,
  storeId: string,
  orderId: string,
  input: ReceiptData,
  photo: Uint8Array | null,
  run: StoreRun = teamRun(appDb, person, storeId, "sales.handle"),
) {
  // Una foto o el PDF del banco (lienzo de pasarelas, decisión 29), revisada como la de la página.
  const receipt: ReceiptPhoto | null = photo ? receiptFileOf(files, photo) : null
  return run(async (tx) => {
    await addReceiptIn(tx, storeId, person.userId, orderId, input, receipt)
    return orderDetailIn(tx, storeId, orderId)
  })
}

/** La imagen de un pago y el bucket de las clientas donde se guarda. */
export type ReceiptPhoto = { files: Storage; bytes: Uint8Array; type: ReceiptType }

/**
 * Guarda la imagen de un pago en el bucket de las clientas, en la carpeta de la clienta del
 * pedido (`keys.ts`), y da lo que lleva su fila: la clave, el tipo y la huella. Lo llama quien
 * ya miró el permiso, dentro de la transacción del pedido; si la fila no se guarda, se borra.
 */
async function storeReceipt(
  order: {
    id: string
    storeId: string
    customerId: string | null
    conversationId: string | null
    test: boolean
  },
  paymentId: string,
  photo: ReceiptPhoto,
) {
  const key = paymentReceiptKey(
    order.storeId,
    paymentOwnerOf(order),
    paymentId,
    crypto.randomUUID(),
  )
  await photo.files.put(key, photo.bytes, photo.type)
  return {
    row: { photoKey: key, photoType: photo.type, photoSha256: sha256Of(photo.bytes) },
    undo: () => photo.files.remove(key).catch(() => undefined),
  }
}

/** Lo que se anota de una captura: el monto, el número de operación y, si se elige, su medio. */
export type ReceiptData = {
  amountCents: number
  operation: string | null
  methodId?: string | null
  /** La subió el repartidor en la puerta (gestorIA Reparto), con su nombre: espera el sí. */
  atDoor?: string
}

/**
 * Anota una captura dentro de la transacción de la tienda: la usan el equipo y Sofi. Queda
 * «pago por confirmar»; confirmarla es de una persona (`reviewPayment`). Un pedido por pagar pasa
 * a «pago por confirmar»; uno que ya sale sigue como está, con su pago esperando.
 */
export async function addReceiptIn(
  tx: Db,
  storeId: string,
  actorUserId: string,
  orderId: string,
  input: ReceiptData,
  photo: ReceiptPhoto | null = null,
) {
  const order = await lockOrder(tx, storeId, orderId)
  if (order.state === "cancelled") throw stateError(order)
  const before = await balanceIn(tx, order)
  if (before.dueCents === 0)
    throw new StoreError(
      409,
      "NOTHING_DUE",
      before.pendingCents > 0
        ? `Lo que falta del pedido ${order.code} ya está en un pago por confirmar: confírmalo o di que no coincide.`
        : `El pedido ${order.code} ya no debe nada. Recarga para verlo.`,
    )
  const { currency } = await storeRow(tx, storeId)
  const method = await methodFor(tx, storeId, order, "proof", input.methodId ?? null)
  const id = crypto.randomUUID()
  const stored = photo ? await storeReceipt(order, id, photo) : null
  try {
    await tx.insert(orderPayment).values({
      id,
      storeId,
      orderId,
      kind: "proof",
      status: "to_confirm",
      amountCents: input.amountCents,
      ...method,
      operation: input.operation,
      ...stored?.row,
      createdBy: actorUserId,
    })
  } catch (error) {
    await stored?.undo()
    throw error
  }
  if (order.state === "to_pay") await setState(tx, order, "to_confirm")
  await logEvent(tx, storeId, orderId, actorUserId, "proof", {
    ...{ paymentId: id },
    amountCents: input.amountCents,
    methodName: method.methodName,
    operation: input.operation,
    currency: currency,
    ...(input.atDoor ? { atDoor: input.atDoor } : {}),
  })
}

/** «Confirmar pago» o «No coincide» (con motivo escrito): solo una persona con permiso. */
/**
 * «No coincide» avisa a la clienta: también la captura del resto de un pedido que ya sale (el pago
 * en partes); no la de un pedido anulado, ni la de un link que llegó cuando ya no se esperaba.
 */
function mismatchNotified(
  order: Pick<OrderRow, "state">,
  payment: { kind: PaymentCollection },
): boolean {
  return order.state === "to_confirm" || (payment.kind === "proof" && order.state !== "cancelled")
}

export async function reviewPayment(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  paymentId: string,
  input: z.input<typeof reviewInput>,
) {
  if (!z.uuid().safeParse(paymentId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese pago ya no está")
  return inStore(appDb, person, storeId, "payments.confirm", (tx) =>
    reviewPaymentIn(tx, person, storeId, orderId, paymentId, input),
  )
}

/**
 * La revisión de un pago, en la transacción de la tienda: la usan la revisión y su vista previa
 * (`noticePreview`), que la corre dentro de un paso que se deshace. Así lo que dice la pantalla
 * antes de confirmar sale de la misma regla que lo que se guarda.
 */
async function reviewPaymentIn(
  tx: Db,
  person: Person,
  storeId: string,
  orderId: string,
  paymentId: string,
  input: z.input<typeof reviewInput>,
) {
  const order = await lockOrder(tx, storeId, orderId)
  const [payment] = await tx
    .select()
    .from(orderPayment)
    .where(and(eq(orderPayment.id, paymentId), eq(orderPayment.orderId, orderId)))
  if (!payment) throw new StoreError(404, "NOT_FOUND", "Ese pago ya no está")
  if (payment.status !== "to_confirm")
    throw new StoreError(409, "PAYMENT_REVIEWED", "Ese pago ya se revisó. Recarga para verlo.")
  const { currency } = await storeRow(tx, storeId)
  const now = new Date()
  if (input.decision === "confirm") {
    // D15: aceptar a su precio un pago que llegó tarde a una relámpago. Revive el pedido solo si
    // el stock alcanza; si no, se devuelve. Nunca se cobra la diferencia ni se acepta solo.
    let revived = false
    if (input.acceptExpired) {
      if (!(await flashExpiredIn(tx, order)))
        throw new StoreError(
          409,
          "NOT_EXPIRED",
          "Este pedido no venció en una relámpago: el pago se confirma como siempre.",
        )
      if (!(await trySale(tx, order, person.userId)))
        throw new StoreError(
          409,
          "NOT_ENOUGH_STOCK",
          "Ya no alcanza el stock de lo que llevaba: devuélvelo, o registra la entrada y vuelve a aceptarlo.",
        )
      await setState(tx, order, "to_ship", { cancelReason: null, heldUntil: null })
      revived = true
    }
    // Si se confirma con un aviso de la captura a la vista, queda la constancia en la historia.
    const seen = (await receiptChecksIn(tx, storeId, orderId)).get(paymentId)
    // Una captura repetida pide una segunda confirmación, diciendo en qué pedido se usó.
    if (seen?.repeated.length && !input.confirmRepeated) {
      const where = seen.repeated.map((r) => r.number).join(", ")
      throw new StoreError(
        409,
        "REPEATED_RECEIPT",
        `Esta captura ya se usó en el pedido ${where}. Confírmalo solo si el pago está en tu cuenta.`,
      )
    }
    const warned = [
      ...(seen?.check?.state === "read" ? seen.check.differences : []),
      ...(seen?.check?.state === "unreadable" ? ["unreadable"] : []),
      ...(seen?.repeated.length ? ["repetida"] : []),
    ]
    // Un pago en partes no es un pago doble: solo lo es si lo confirmado pasa del total. Ese, o
    // uno sobre un pedido anulado, se confirma igual (el dinero llegó) y queda escrito que hay
    // que ver si se devuelve.
    // Lo que llegó: lo anotado, o menos si en la app se ve menos (nunca más: eso es otro pago).
    const received = input.receivedCents ?? payment.amountCents
    if (received > payment.amountCents)
      throw new StoreError(
        400,
        "VALIDATION_ERROR",
        `No puede ser más de lo anotado (${formatMoney(payment.amountCents, currency)}): si llegó más, anota otra captura.`,
        { receivedCents: `Hasta ${formatMoney(payment.amountCents, currency)}` },
      )
    if (received < payment.amountCents && payment.kind !== "proof")
      throw new StoreError(
        409,
        "PAYMENT_AMOUNT",
        "Lo que llegó por el pago en línea lo dice la pasarela: se confirma o se dice que no coincide.",
      )
    const short = received < payment.amountCents
    const over = overIfConfirmed(await balanceIn(tx, order), order.totalCents, {
      ...payment,
      amountCents: received,
    })
    const extra =
      order.state === "cancelled" && !revived
        ? "Pago sobre un pedido anulado: revisa si hay que devolverlo"
        : over > 0
          ? `Pago doble: con este pago se cobró ${formatMoney(over, currency)} más que el total. Revisa si hay que devolverlo`
          : null
    const shortNote = short
      ? `Se anotó ${formatMoney(payment.amountCents, currency)} y llegó ${formatMoney(received, currency)}`
      : null
    const note = [payment.note, shortNote, extra].filter(Boolean).join(". ")
    await tx
      .update(orderPayment)
      .set({
        status: "confirmed",
        amountCents: received,
        // Lo anotado queda guardado: «Deshacer» lo devuelve tal cual.
        ...(short ? { notedCents: payment.amountCents } : {}),
        reviewedBy: person.userId,
        reviewedAt: now,
        ...(note ? { note: note.slice(0, 300) } : {}),
      })
      .where(eq(orderPayment.id, paymentId))
    // El primer pago confirmado lo deja listo para salir, aunque falte cobrar el resto.
    let stockPending = false
    if (order.state === "to_confirm") {
      stockPending = !(await trySale(tx, order, person.userId))
      await setState(tx, order, "to_ship")
    }
    const after = await balanceIn(tx, order)
    // Una captura (Yape, Plin, transferencia) confirmada que no alcanza para el pedido, anotada
    // por lo que dice o confirmada por menos, en un pedido que no se paga al recibir: Sofi le
    // cobra a la clienta lo que falta (decisión 25), con su link o por el mismo medio, fuera de
    // esta transacción (`automations.ts`), una vez por esta confirmación. Su aviso dice lo que
    // llegó y lo que falta: no se escribe otro aquí. El pago en partes con el resto en la puerta
    // es un pedido que se paga al recibir: lo que falta se cobra al entregar, no lo dispara.
    // Sin «Que Sofi le avise», a la clienta no le llega nada: lo que falta queda en el saldo.
    const collect =
      (input.notify ?? true) &&
      payment.kind === "proof" &&
      !extra &&
      !order.test &&
      order.paymentCollection !== "on_delivery" &&
      after.dueCents > 0 &&
      after.pendingCents === 0
    await logEvent(tx, storeId, orderId, person.userId, "payment_confirmed", {
      amountCents: received,
      methodName: payment.methodName,
      ...(short ? { noted: payment.amountCents } : {}),
      ...(after.dueCents > 0 ? { dueCents: after.dueCents } : {}),
      ...(stockPending ? { stockPending: true } : {}),
      ...(order.state !== "to_confirm" ? { state: revived ? "to_ship" : order.state } : {}),
      ...(revived ? { revived: true } : {}),
      ...(extra ? { reviewNote: extra } : {}),
      ...(warned.length ? { proofWarnings: warned } : {}),
      // Esta confirmación, con su id: Sofi cobra lo que falta una vez por ella (`collectRestIn`).
      ...(collect ? { paymentId: payment.id, collectRest: randomUUID() } : {}),
    })
    // Lo que hay que revisar (un pago doble, un pedido anulado) no se le avisa al cliente.
    if ((input.notify ?? true) && !extra && !collect)
      await notifyCustomer(tx, order, person.userId, currency, "payment_confirmed", {
        paidCents: received,
        dueCents: after.dueCents,
      })
  } else {
    await tx
      .update(orderPayment)
      .set({
        status: "mismatch",
        note: input.reason,
        reviewedBy: person.userId,
        reviewedAt: now,
      })
      .where(eq(orderPayment.id, paymentId))
    const [pending] = await tx
      .select({ n: count() })
      .from(orderPayment)
      .where(and(eq(orderPayment.orderId, orderId), eq(orderPayment.status, "to_confirm")))
    // Vuelve a esperar su pago: si separaba, le da 24 horas más para mandar la captura otra vez
    // (lo separado pudo vencer mientras esperaba a una persona).
    if (order.state === "to_confirm" && (pending?.n ?? 0) === 0)
      await setState(
        tx,
        order,
        "to_pay",
        order.heldUntil
          ? { heldUntil: new Date(Math.max(order.heldUntil.getTime(), now.getTime() + HOLD_MS)) }
          : {},
      )
    await logEvent(tx, storeId, orderId, person.userId, "payment_mismatch", {
      amountCents: payment.amountCents,
      reason: input.reason,
    })
    if ((input.notify ?? true) && mismatchNotified(order, payment))
      await notifyCustomer(tx, order, person.userId, currency, "payment_mismatch")
  }
  return orderDetailIn(tx, storeId, orderId)
}

/**
 * Lo que la pantalla muestra en «Que Sofi le avise» antes de confirmar (decisión 31): el mismo texto
 * que se escribiría, de `noticeText`, con lo que se eligió en el cajón. No guarda nada.
 */
export const noticePreviewInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("confirm"),
    paymentId: z.uuid(),
    receivedCents: cents.min(1).nullish(),
  }),
  z.object({ type: z.literal("mismatch"), paymentId: z.uuid() }),
  z.object({
    type: z.literal("reschedule"),
    deliverOn: dateOnly,
    slot: slotInput.nullable().optional(),
  }),
  // «No se entregó»: lo que dirá el aviso con ese motivo (y el día, si vuelve a salir) y el cargo
  // del viaje que dejaría, antes de confirmar.
  z.object({
    type: z.literal("not_delivered"),
    motive: z.enum(MISSED_MOTIVES),
    deliverOn: dateOnly.optional(),
  }),
])

/**
 * Cómo se cobra lo que falta tras confirmar una captura que no alcanza: Sofi con su link, Sofi por
 * el mismo medio, al entregar (un pedido que se paga al recibir) o queda en el saldo.
 */
export type RestVia = "link" | "method" | "on_delivery" | "balance"

export interface NoticePreview {
  /** Lo que diría el aviso; null si no se le avisa (un pago doble o sobre un anulado). */
  text: string | null
  /** Lo que falta cobrar después de confirmar, y cómo; null si no queda nada. */
  rest: { cents: number; via: RestVia; method: string } | null
  /** Después de confirmar queda pagado (nada falta y nada espera a una persona). */
  paid: boolean
  /** Lo que seguiría esperando a una persona (otra captura). */
  pendingCents: number
  /** «No se entregó»: el cargo del viaje que dejaría (dinero), según la regla de la tienda. */
  tripCents?: number
  /** Y por qué: la regla de la tienda y si es la primera vez que este pedido no se entrega. */
  tripNote?: string
}

const NO_PREVIEW: NoticePreview = { text: null, rest: null, paid: false, pendingCents: 0 }

type ReviewedOrder = Awaited<ReturnType<typeof orderDetailIn>>

/** La revisión de la vista previa: se deshace al lanzarla, con lo que habría quedado. */
class ReviewPreviewDone extends Error {
  constructor(readonly order: ReviewedOrder) {
    super("vista previa de la revisión")
  }
}

/** En la vista previa el link de lo que falta todavía no existe: se crea al confirmar. */
const LINK_PREVIEW = "(su link, que se crea al confirmar)"

export async function noticePreview(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof noticePreviewInput>,
): Promise<NoticePreview> {
  uuidOr404(orderId)
  // Ver cómo quedaría una revisión es de quien revisa pagos; pasar a otro día o «No se entregó», de
  // quien entrega.
  const needs =
    input.type === "reschedule" || input.type === "not_delivered"
      ? "deliveries"
      : "payments.confirm"
  return inStore(appDb, person, storeId, needs, async (tx) => {
    const [order] = await tx
      .select()
      .from(saleOrder)
      .where(and(eq(saleOrder.id, orderId), eq(saleOrder.storeId, storeId)))
    if (!order) throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está")
    const { currency } = await storeRow(tx, storeId)
    if (input.type === "reschedule") {
      const slot = input.slot === undefined ? slotOf(order) : input.slot
      return {
        text: noticeText(order, currency, "rescheduled", {
          day: dayText(input.deliverOn),
          slot: slot ? slotLabel(slot) : null,
        }),
        rest: null,
        paid: false,
        pendingCents: 0,
      }
    }
    if (input.type === "not_delivered") {
      const back = input.motive !== "no_estaba"
      const trip = await missedTripIn(tx, storeId, order, await tripEventsIn(tx, orderId))
      return {
        text:
          back || input.deliverOn
            ? missedNotice(order, currency, {
                back,
                courierName: await courierNameOf(tx, storeId, order.courierId),
                tripCents: trip.shownCents,
                deliverOn: input.deliverOn ?? null,
                today: trip.today,
              })
            : null,
        rest: null,
        paid: false,
        pendingCents: 0,
        tripCents: trip.shownCents,
        tripNote: await tripNoteIn(tx, order),
      }
    }
    const [payment] = await tx
      .select({ status: orderPayment.status, methodName: orderPayment.methodName })
      .from(orderPayment)
      .where(and(eq(orderPayment.id, input.paymentId), eq(orderPayment.orderId, orderId)))
    if (!payment || payment.status !== "to_confirm") return NO_PREVIEW
    // La misma revisión que al guardar, dentro de un paso que se deshace: el aviso que dejaría, lo
    // que faltaría y si Sofi lo cobraría salen de `reviewPaymentIn`, no de otra cuenta.
    let after: ReviewedOrder
    try {
      await tx.transaction(async (sp) => {
        throw new ReviewPreviewDone(
          await reviewPaymentIn(
            sp as unknown as Db,
            person,
            storeId,
            orderId,
            input.paymentId,
            input.type === "confirm"
              ? {
                  decision: "confirm",
                  receivedCents: input.receivedCents ?? null,
                  // La vista previa dice el aviso; el segundo sí de una repetida se pide al guardar.
                  confirmRepeated: true,
                  notify: true,
                }
              : { decision: "mismatch", reason: "Vista previa", notify: true },
          ),
        )
      })
      throw new Error("La vista previa de la revisión no terminó")
    } catch (error) {
      if (!(error instanceof ReviewPreviewDone)) {
        if (error instanceof StoreError) return NO_PREVIEW
        throw error
      }
      after = error.order
    }
    const { balance } = after
    const last = after.events.at(-1)
    const wrote = last?.action === "notice" ? String(last.detail.text ?? "") : null
    const confirmed = after.events.findLast(
      (e) => e.action === "payment_confirmed" && e.detail.paymentId === input.paymentId,
    )
    // Sofi cobra lo que falta (`collectRestIn`): su aviso se escribe después, fuera de la revisión.
    const collect = Boolean(confirmed?.detail.collectRest)
    const via: RestVia | null = collect
      ? chargesOrders(await linkStateIn(tx, storeId))
        ? "link"
        : "method"
      : null
    const received =
      (input.type === "confirm" ? input.receivedCents : null) ??
      after.payments.find((p) => p.id === input.paymentId)?.amountCents ??
      0
    const text =
      input.type === "confirm" && collect
        ? noticeText(order, currency, "rest", {
            paidCents: received,
            dueCents: balance.dueCents,
            ...(via === "link" ? { url: LINK_PREVIEW } : { method: payment.methodName }),
          })
        : wrote
    return {
      text,
      rest:
        input.type === "confirm" && balance.dueCents > 0
          ? {
              cents: balance.dueCents,
              via: via ?? (order.paymentCollection === "on_delivery" ? "on_delivery" : "balance"),
              method: payment.methodName,
            }
          : null,
      paid: input.type === "confirm" && balance.paid,
      pendingCents: balance.pendingCents,
    }
  })
}

/**
 * «Corregir lo anotado» (mesa «Imágenes en gestorIA»): el monto o el número de operación que se
 * tecleó mal en una captura por confirmar se arregla sin «No coincide» y sin avisarle a la clienta
 * que su pago falló. Lo hace quien confirma pagos; queda en la historia con lo de antes.
 */
export async function correctPayment(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  paymentId: string,
  input: z.infer<typeof correctInput>,
) {
  if (!z.uuid().safeParse(paymentId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese pago ya no está")
  return inStore(appDb, person, storeId, "payments.confirm", async (tx) => {
    await lockOrder(tx, storeId, orderId)
    const [payment] = await tx
      .select()
      .from(orderPayment)
      .where(and(eq(orderPayment.id, paymentId), eq(orderPayment.orderId, orderId)))
    if (!payment) throw new StoreError(404, "NOT_FOUND", "Ese pago ya no está")
    if (payment.kind !== "proof" || payment.status !== "to_confirm")
      throw new StoreError(
        409,
        "PAYMENT_REVIEWED",
        "Solo se corrige una captura por confirmar. Recarga para verlo.",
      )
    if (payment.amountCents === input.amountCents && payment.operation === input.operation)
      throw new StoreError(400, "VALIDATION_ERROR", "No cambiaste nada", {
        amountCents: "No cambiaste nada",
      })
    await tx
      .update(orderPayment)
      .set({ amountCents: input.amountCents, operation: input.operation })
      .where(eq(orderPayment.id, paymentId))
    const { currency } = await storeRow(tx, storeId)
    await logEvent(tx, storeId, orderId, person.userId, "payment_corrected", {
      before: payment.amountCents,
      amountCents: input.amountCents,
      methodName: payment.methodName,
      currency: currency,
      ...(payment.operation !== input.operation
        ? { previousOperation: payment.operation, operation: input.operation }
        : {}),
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * «Deshacer» la confirmación de una captura (tablero 7), con motivo escrito: se confirmó por error.
 * El pago vuelve a esperar a una persona y queda en la historia. Si era lo único confirmado de un
 * pedido que todavía no sale, vuelve a «Pago por confirmar» y lo que salió del stock vuelve: el
 * stock baja al confirmar el pago. Lo que llegó por el link o se cobró en la puerta no se deshace,
 * ni el pago de un pedido entregado o anulado.
 */
export async function undoPayment(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  paymentId: string,
  input: z.infer<typeof undoInput>,
) {
  if (!z.uuid().safeParse(paymentId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese pago ya no está")
  return inStore(appDb, person, storeId, "payments.confirm", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    const [payment] = await tx
      .select()
      .from(orderPayment)
      .where(and(eq(orderPayment.id, paymentId), eq(orderPayment.orderId, orderId)))
    if (!payment) throw new StoreError(404, "NOT_FOUND", "Ese pago ya no está")
    if (payment.status !== "confirmed")
      throw new StoreError(
        409,
        "PAYMENT_REVIEWED",
        "Ese pago no está confirmado. Recarga para verlo.",
      )
    if (payment.kind !== "proof")
      throw new StoreError(
        409,
        "PAYMENT_UNDO",
        payment.kind === "link"
          ? "Un pago en línea lo confirmó la pasarela: no se deshace."
          : "Lo cobrado en la puerta no se deshace.",
      )
    if (order.state === "delivered" || order.state === "cancelled") throw stateError(order)
    const undone = `Se deshizo la confirmación: ${input.reason}`
    await tx
      .update(orderPayment)
      .set({
        status: "to_confirm",
        // Si se confirmó por menos, vuelve lo anotado: se revisa otra vez desde el principio.
        amountCents: payment.notedCents ?? payment.amountCents,
        notedCents: null,
        reviewedBy: null,
        reviewedAt: null,
        note: (payment.note ? `${payment.note}. ${undone}` : undone).slice(0, 300),
      })
      .where(eq(orderPayment.id, paymentId))
    // El link por lo que falta era por el saldo de esa confirmación: ya no vale.
    const restLink = order.linkCents !== null && order.state !== "to_pay"
    if (restLink)
      await tx
        .update(saleOrder)
        .set({ linkUrl: null, linkRef: null, linkExpiresAt: null, linkCents: null })
        .where(eq(saleOrder.id, orderId))
    // Sin otro pago confirmado, lo que todavía no sale vuelve a esperar su pago.
    let back = 0
    let state: OrderState = order.state
    if (
      order.state === "to_ship" &&
      order.paymentCollection !== "on_delivery" &&
      (await balanceIn(tx, order)).confirmedCents === 0
    ) {
      if (!order.test) back = await cancelSale(tx, storeId, person.userId, stockReference(order))
      state = "to_confirm"
      await setState(tx, order, state, unpackOf(order).set)
    }
    await logEvent(tx, storeId, orderId, person.userId, "payment_undone", {
      amountCents: payment.amountCents,
      methodName: payment.methodName,
      reason: input.reason,
      ...(state !== order.state ? { state: state } : {}),
      ...(back > 0 ? { returnedStock: back } : {}),
      ...(restLink ? { previousLink: true } : {}),
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * La agencia y el número de envío que quedan: la agencia solo en un envío por agencia (tablero 17);
 * lo que no se escribe sigue como estaba.
 */
function shippingOf(order: OrderRow, input: z.infer<typeof shippingInput>) {
  if (input.agency && order.deliveryType !== "ParcelService")
    throw new StoreError(400, "VALIDATION_ERROR", "La agencia es de un envío por agencia", {
      agency: "La agencia es de un envío por agencia",
    })
  return { agency: input.agency ?? order.agency, tracking: input.tracking ?? order.tracking }
}

/** «Salió»: el pedido va en camino. Si se paga al recibir, aquí baja el stock (decisión 3). */
export async function markShipped(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof shipInput>,
  run: StoreRun = teamRun(appDb, person, storeId, "deliveries"),
) {
  return run(async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    notForTest(order)
    if (order.state !== "to_ship") throw stateError(order)
    const shipping = shippingOf(order, input)
    // Por agencia no se cobra al recibir (lienzo de pasarelas, decisión 32): sin el total pagado y
    // confirmado no sale. Nada se entrega sin el total pagado.
    if (order.deliveryType === "ParcelService") {
      const balance = await balanceIn(tx, order)
      if (!balance.paid) {
        const { currency } = await storeRow(tx, storeId)
        throw new StoreError(
          409,
          "NOT_PAID",
          balance.dueCents > 0
            ? `Por agencia no se envía sin el total pagado: falta ${formatMoney(balance.dueCents, currency)}.`
            : "Por agencia no se envía sin el total pagado: confirma antes el pago que espera.",
        )
      }
    }
    await mustSale(tx, order, person.userId)
    await setState(tx, order, "on_the_way", shipping)
    const { currency } = await storeRow(tx, storeId)
    const deliveryKey =
      order.courierId && order.deliveryType !== "ParcelService"
        ? randomBytes(32).toString("hex")
        : null
    await logEvent(tx, storeId, orderId, person.userId, "shipped", {
      ...(deliveryKey ? { deliveryKey, deliveryCourier: order.courierId } : {}),
      tracking: shipping.tracking,
      ...(shipping.agency ? { agency: shipping.agency } : {}),
    })
    await notifyCustomer(tx, order, person.userId, currency, "on_the_way", {
      ...shipping,
      url: deliveryKey ? trackingURL(deliveryKey) : undefined,
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/** Lo cobrado en la puerta, uno por medio: con qué y cuánto. */
type DoorPayment = { methodId: string | null; amountCents: number }

/** Lo que se cobró en la puerta: varios medios, o el monto y el medio de antes (uno solo). */
function doorPaymentsOf(input: z.infer<typeof deliverInput>): DoorPayment[] {
  if (input.payments.length > 0) return input.payments
  return input.collectedCents
    ? [{ methodId: input.methodId, amountCents: input.collectedCents }]
    : []
}

/**
 * Al entregar un cambio, lo que vuelve llega a la tienda (tablero 17): entra al stock como
 * «devolución», con su motivo y la referencia del cambio, y queda la hora en que volvió. Devuelve lo
 * que volvió, como se lee («Sandalia beige 38»). Un pedido que no es cambio no tiene nada que volver.
 */
async function takeBack(
  tx: Db,
  order: OrderRow,
  actor: string,
): Promise<{ names: string[]; pickupOnly: boolean }> {
  if (!order.exchangeOfId) return { names: [], pickupOnly: false }
  // Con la política de la tienda (`return-cases.ts`): en el mismo viaje, el repartidor recogió lo que
  // vuelve. Entra al stock cuando una persona lo revisa, no al llegar.
  const kase = await caseOfExchangeIn(tx, order.id)
  // El viaje de una devolución solo recoge: el caso ya le avisó a la clienta.
  if (kase && kase.way !== "pickup") return { names: [], pickupOnly: kase.kind === "return" }
  if (kase) {
    const back = await tx
      .select()
      .from(saleOrderReturn)
      .where(eq(saleOrderReturn.orderId, order.id))
      .orderBy(asc(saleOrderReturn.position))
    await arrivedIn(tx, kase, order, actor, "Lo recogió al entregar, en el mismo viaje")
    return { names: joinByVariant(back).map(lineName), pickupOnly: kase.kind === "return" }
  }
  const back = await tx
    .select()
    .from(saleOrderReturn)
    .where(and(eq(saleOrderReturn.orderId, order.id), isNull(saleOrderReturn.returnedAt)))
    .orderBy(asc(saleOrderReturn.position))
  if (back.length === 0) return { names: [], pickupOnly: false }
  if (!order.test)
    await recordReturn(
      tx,
      order.storeId,
      actor,
      stockReference(order),
      back.map((r) => ({ variantId: r.variantId, quantity: r.quantity, reason: r.reason })),
    )
  await tx
    .update(saleOrderReturn)
    .set({ returnedAt: new Date() })
    .where(and(eq(saleOrderReturn.orderId, order.id), isNull(saleOrderReturn.returnedAt)))
  return { names: joinByVariant(back).map(lineName), pickupOnly: false }
}

/**
 * «Entregado» (o «Cobrar y entregar» si falta cobrar). Sin pago confirmado no se entrega (tablero
 * 24): si falta cobrar, lo cobrado en la puerta se anota en este mismo paso, con su medio (efectivo
 * o el POS de la tienda, con la foto del voucher si la hay), y tiene que ser todo lo que falta; un
 * pago que espera a una persona (una captura de Yape a la tienda, un link que no coincide) se
 * confirma antes. Lo cobrado queda a nombre de quien llevaba el pedido (su efectivo lo entrega en
 * Caja), y quién lo anotó, con su nombre.
 *
 * Cualquier paso completa los anteriores (tableros 6 y 7): si nadie marcó «Salió», queda también
 * «Salió», con la misma hora. Un recojo en tienda no sale: pasa de «por salir» a entregado.
 */
export async function markDelivered(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof deliverInput>,
  voucher: { photo: Uint8Array; type: PhotoType } | null = null,
  files: Storage | null = null,
  run: StoreRun = teamRun(appDb, person, storeId, "deliveries"),
) {
  // La foto del voucher va al bucket de las clientas (ADR 0246): sin él no se sube.
  if (voucher && !files) throw new MediaOff()
  return run(async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    notForTest(order)
    if (order.state !== "to_ship" && order.state !== "on_the_way") throw stateError(order)
    const { dueCents, pendingCents } = await balanceIn(tx, order)
    const { currency } = await storeRow(tx, storeId)
    if (pendingCents > 0)
      throw new StoreError(
        409,
        "PAYMENT_PENDING",
        `Hay un pago de ${formatMoney(pendingCents, currency)} por confirmar. Confírmalo, o di que no coincide, antes de entregar: sin pago confirmado no se entrega.`,
      )
    const door = doorPaymentsOf(input)
    if (dueCents === 0 && door.length > 0)
      throw new StoreError(
        409,
        "NOTHING_DUE",
        `El pedido ${order.code} ya no debe nada. Recarga para verlo.`,
      )
    if (dueCents > 0) {
      const sum = door.reduce((total, one) => total + one.amountCents, 0)
      if (sum === 0)
        throw new StoreError(400, "VALIDATION_ERROR", "Escribe cuánto cobraste", {
          collectedCents: "Escribe cuánto cobraste al entregar",
        })
      if (sum !== dueCents)
        throw new StoreError(
          400,
          "VALIDATION_ERROR",
          sum < dueCents
            ? `Falta cobrar ${formatMoney(dueCents - sum, currency)}: sin todo el pago no se entrega. Anota lo que falta o pásalo a otro día.`
            : `Es más de lo que falta (${formatMoney(dueCents, currency)}): anota solo lo que debía, sin el vuelto.`,
          { collectedCents: `Falta cobrar ${formatMoney(dueCents, currency)}` },
        )
    }
    const methods: MethodCopy[] = []
    for (const one of door)
      methods.push(await methodFor(tx, storeId, order, "on_delivery", one.methodId))
    // Lo que le dio en efectivo: al menos lo que cobra; lo que sobra es su vuelto.
    const tendered = input.tenderedCents ?? null
    if (tendered !== null) {
      if (door.length !== 1 || methods[0]?.methodType !== "10")
        throw new StoreError(400, "VALIDATION_ERROR", "Con cuánto te pagó es del efectivo", {
          tenderedCents: "Con cuánto te pagó es del efectivo",
        })
      if (tendered < dueCents)
        throw new StoreError(
          400,
          "VALIDATION_ERROR",
          `Escribe cuánto te dio: al menos ${formatMoney(dueCents, currency)}`,
          { tenderedCents: `Escribe cuánto te dio: al menos ${formatMoney(dueCents, currency)}` },
        )
    }
    // La foto del voucher va con lo cobrado con tarjeta (el POS), o con lo único cobrado.
    const withPhoto = voucher
      ? Math.max(
          0,
          methods.findIndex((m) => m.methodType === "48"),
        )
      : -1
    const now = new Date()
    let missingVoucher = false
    for (const [i, one] of door.entries()) {
      const id = crypto.randomUUID()
      const hasVoucher = i === withPhoto && Boolean(voucher && files)
      const missingVoucherPhoto = methods[i]!.methodType === "48" && !hasVoucher
      if (missingVoucherPhoto) missingVoucher = true
      const stored =
        hasVoucher && voucher && files
          ? await storeReceipt(order, id, { files, bytes: voucher.photo, type: voucher.type })
          : null
      try {
        await tx.insert(orderPayment).values({
          id,
          storeId,
          orderId,
          kind: "on_delivery",
          status: "confirmed",
          amountCents: one.amountCents,
          ...methods[i]!,
          courierId: order.courierId,
          missingVoucherPhoto,
          ...stored?.row,
          createdBy: person.userId,
          reviewedBy: person.userId,
          reviewedAt: now,
        })
      } catch (error) {
        await stored?.undo()
        throw error
      }
    }
    await mustSale(tx, order, person.userId)
    const back = await takeBack(tx, order, person.userId)
    await setState(tx, order, "delivered")
    if (order.state === "to_ship" && order.deliveryType !== "OnSitePickup")
      await logEvent(tx, storeId, orderId, person.userId, "shipped", { completed: true })
    await logEvent(tx, storeId, orderId, person.userId, "delivered", {
      ...(door.length > 0
        ? {
            collectedCents: dueCents,
            methodName: [...new Set(methods.map((m) => m.methodName))].join(" y "),
            currency: currency,
            ...(missingVoucher ? { missingVoucherPhoto: true } : {}),
            ...(tendered !== null && tendered > dueCents
              ? { paidWith: tendered, change: tendered - dueCents }
              : {}),
          }
        : {}),
      ...(back.names.length > 0 ? { returned: back.names } : {}),
    })
    if (!back.pickupOnly) await notifyCustomer(tx, order, person.userId, currency, "delivered")
    return orderDetailIn(tx, storeId, orderId)
  })
}

/* ------------------------------------------------------------- corregir sin anular */

/** «Sandalia beige 38», «Medias × 2». */
export function lineName(line: { productName: string; variantName: string; quantity: number }) {
  return `${line.productName}${line.variantName === "Única" ? "" : ` ${line.variantName}`}${line.quantity > 1 ? ` × ${line.quantity}` : ""}`
}

/** «mar 25 nov», contado en el calendario (la fecha ya es la de la tienda). */
export function dayText(date: string | null) {
  if (!date) return "sin día"
  return new Intl.DateTimeFormat("es-PE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`))
}

export interface LineView {
  productId: string
  productName: string
  variantName: string
  quantity: number
  unitCents: number
  gift: boolean
}

export interface ChangeView {
  lines: LineView[]
  deliveryName: string
  zone: string | null
  deliveryCents: number
  address: string
  deliverOn: string | null
  subtotalCents: number
  totalCents: number
}

/**
 * Lo que cambió, como lo lee la persona en la historia: «Sandalia beige 37 → 38», «entrega: Surco →
 * San Isidro», «envío S/ 10,00 → S/ 12,00». Un producto que estaba una vez y sigue una vez se
 * compara consigo mismo; lo demás se dice como quitado o sumado.
 */
export function describeChange(before: ChangeView, after: ChangeView, currency: string): string[] {
  const changes: string[] = []
  // Una variante en dos líneas (a precios distintos) se dice como una sola, con su cantidad total.
  const joined = (lines: LineView[]) => {
    const out = new Map<string, LineView>()
    for (const l of lines) {
      const key = `${l.productId}|${l.variantName}|${l.gift}`
      const had = out.get(key)
      out.set(key, had ? { ...had, quantity: had.quantity + l.quantity } : { ...l })
    }
    return [...out.values()]
  }
  const prices = { before: before.lines, after: after.lines }
  before = { ...before, lines: joined(before.lines) }
  after = { ...after, lines: joined(after.lines) }
  const once = (lines: LineView[], productId: string) =>
    lines.filter((l) => l.productId === productId).length === 1
  const paired = new Set<string>()
  for (const old of before.lines) {
    if (!once(before.lines, old.productId) || !once(after.lines, old.productId)) continue
    const now = after.lines.find((l) => l.productId === old.productId)!
    paired.add(old.productId)
    if (old.variantName !== now.variantName)
      changes.push(`${old.productName} ${old.variantName} → ${now.variantName}`)
    if (old.quantity !== now.quantity)
      changes.push(`${old.productName}: ${old.quantity} → ${now.quantity} unidades`)
  }
  const key = (l: LineView) => `${l.productId}|${l.variantName}|${l.quantity}`
  const kept = new Set(after.lines.map(key))
  const had = new Set(before.lines.map(key))
  for (const old of before.lines)
    if (!paired.has(old.productId) && !kept.has(key(old))) changes.push(`quitó ${lineName(old)}`)
  for (const now of after.lines)
    if (!paired.has(now.productId) && !had.has(key(now))) changes.push(`sumó ${lineName(now)}`)
  const where = (name: string, zone: string | null) => (zone ? `${name} (${zone})` : name)
  if (before.deliveryName !== after.deliveryName || before.zone !== after.zone)
    changes.push(
      `entrega: ${where(before.deliveryName, before.zone)} → ${where(after.deliveryName, after.zone)}`,
    )
  if (before.deliveryCents !== after.deliveryCents)
    changes.push(
      `envío ${formatMoney(before.deliveryCents, currency)} → ${formatMoney(after.deliveryCents, currency)}`,
    )
  if (before.address !== after.address)
    changes.push(after.address ? `dirección: ${after.address}` : "sin dirección")
  if (before.deliverOn !== after.deliverOn)
    changes.push(`día: ${dayText(before.deliverOn)} → ${dayText(after.deliverOn)}`)
  // El precio acordado de lo que se queda también cuenta: otro descuento es un cambio.
  const samePrices =
    prices.before.length === prices.after.length &&
    prices.before.every(
      (l, i) =>
        l.unitCents === prices.after[i]!.unitCents &&
        l.gift === prices.after[i]!.gift &&
        l.quantity === prices.after[i]!.quantity,
    )
  if (changes.length === 0 && !samePrices)
    changes.push(
      `productos ${formatMoney(before.subtotalCents, currency)} → ${formatMoney(after.subtotalCents, currency)}`,
    )
  // El total se dice al final, si cambió.
  if (changes.length > 0 && before.totalCents !== after.totalCents)
    changes.push(
      `total ${formatMoney(before.totalCents, currency)} → ${formatMoney(after.totalCents, currency)}`,
    )
  return changes
}

function notShippedError(order: OrderRow): StoreError {
  if (order.state === "on_the_way")
    return new StoreError(
      409,
      "ORDER_STATE",
      `El pedido ${order.code} ya va en camino. Si volvió sin entregar, usa «No se entregó».`,
    )
  return stateError(order)
}

/**
 * «Cambiar» dentro de la transacción de la tienda (ADR 0226): el mismo pedido, con su número, sus
 * pagos y su historia. Vuelve a calcular el precio con lo de hoy (nunca bajo el mínimo), cambia
 * sus líneas y su entrega, y el saldo sale de la base con el total nuevo: lo pagado no se pierde y
 * lo que falta o sobra queda en el saldo. Si el pedido ya tenía su stock fuera, se mueve solo la
 * diferencia, con la referencia del cambio; si la variante nueva no alcanza, se guarda igual,
 * vuelve lo que ya no va y queda «falta stock» hasta que entre (solo frena al salir).
 */
export async function changeOrderIn(
  tx: Db,
  storeId: string,
  actorUserId: string,
  orderId: string,
  input: ChangeInput,
  now = new Date(),
) {
  await lockOrderNumbers(tx, storeId)
  const order = await lockOrder(tx, storeId, orderId)
  if (!NOT_SHIPPED.includes(order.state)) throw notShippedError(order)
  // Lo que volvió a la tienda: con otro día, sale otra vez (como «Pasar a…»).
  const wasBack = backOf(order.state, await tripEventsIn(tx, orderId))
  // Un cambio descuenta lo que vuelve del pedido entregado: se arma otra vez desde ese pedido.
  if (order.exchangeOfId)
    throw new StoreError(
      409,
      "EXCHANGE",
      `El pedido ${order.code} es un cambio: para corregirlo, anúlalo y crea otro desde el pedido entregado.`,
    )
  const { currency } = await storeRow(tx, storeId)
  const today = await todayIn(tx, storeId, now)
  // Un día nuevo no puede ser uno que ya pasó; el que ya tenía se queda aunque haya pasado.
  if (input.deliverOn && input.deliverOn !== order.deliverOn && input.deliverOn < today)
    throw new StoreError(400, "VALIDATION_ERROR", "Elige hoy o un día que viene", {
      deliverOn: "Elige hoy o un día que viene",
    })
  // Lo que el pedido ya tenía: lo que sigue igual conserva su precio y su promoción (si no, cambiar
  // solo la dirección de uno de relámpago ya vencida le subiría el precio).
  const before = await tx
    .select()
    .from(saleOrderLine)
    .where(eq(saleOrderLine.orderId, orderId))
    .orderBy(asc(saleOrderLine.position))
  const boughtBefore = new Map<string, number>()
  for (const line of before)
    if (!line.gift)
      boughtBefore.set(line.productId, (boughtBefore.get(line.productId) ?? 0) + line.quantity)
  const frozen = new Map<string, FrozenLine[]>()
  for (const line of before) {
    if (line.gift) continue
    const list = frozen.get(line.variantId) ?? []
    list.push({
      quantity: line.quantity,
      productQuantity: boughtBefore.get(line.productId) ?? 0,
      autoUnitCents: line.autoUnitCents,
      unitCents: line.unitCents,
      promotionId: line.promotionId,
      promotionName: line.promotionName,
    })
    frozen.set(line.variantId, list)
  }
  const result = await priceOrder(
    tx,
    storeId,
    currency,
    {
      ...input,
      customerId: order.customerId,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      channel: order.channel,
      notes: order.notes,
      paymentMethodId: order.paymentMethodId ?? "",
      paysWithCents: order.paysWithCents,
    },
    today,
    { collection: order.paymentCollection },
    false,
    { now, exceptOrderId: orderId, frozen },
  )
  if (!result.ok)
    throw new StoreError(
      400,
      "VALIDATION_ERROR",
      Object.values(result.fields)[0] ?? "Revisa el pedido",
      result.fields,
    )
  const { quote: q, variants, delivery, zone: pricedZone, lineOf } = result.priced
  // El saldo a favor que usaba (dinero): el mismo, hasta lo que cuesta ahora; lo que ya no usa vuelve
  // a ser de la clienta.
  const creditCents = Math.min(order.creditCents, q.totalCents)
  const totalCents = q.totalCents - creditCents
  // Se paga al recibir: si con el cambio ya no cumple la regla de la tienda (otra zona, más del monto
  // máximo), se avisa; lo decide la persona (Sofi no cambia pedidos). Pasarlo a agencia, no: ahí
  // nunca se paga al recibir.
  const onDelivery =
    order.paymentCollection === "on_delivery"
      ? (
          await onDeliveryCheckIn(tx, storeId, {
            delivery,
            zone: pricedZone,
            district: input.district,
            totalCents,
            deliveryCents: q.deliveryCents,
            currency,
            customerId: order.customerId,
          })
        ).check
      : null
  if (
    onDelivery &&
    !onDelivery.ok &&
    onDeliveryBlocks(onDelivery, false) &&
    order.deliveryType !== "ParcelService"
  )
    throw new StoreError(400, "VALIDATION_ERROR", onDelivery.rule, {
      deliveryMethodId: onDelivery.rule,
    })
  // Al corregir un pedido conservamos el costo de cada variante, incluso si estaba sin informar; la
  // que se suma lleva su promedio de hoy, y queda fijo cuando sale del stock.
  const costs = new Map(
    before.map((line) => [
      line.variantId,
      {
        unitCostCents: line.unitCostCents,
        costCaptured: line.costCaptured,
      },
    ]),
  )
  const added = await variantCostsIn(
    tx,
    [...variants.keys()].filter((id) => !costs.has(id)),
  )
  for (const [id, cents] of added) costs.set(id, { unitCostCents: cents, costCaptured: true })
  // La garantía con que se vendió se conserva; la de un producto que se suma es la de hoy.
  const kept = new Map(before.map((line) => [line.productId, line.warranty]))
  const fresh = await warrantiesIn(
    tx,
    storeId,
    [...variants.values()].map((v) => v.productId).filter((id) => !kept.has(id)),
  )
  // Y la regla de cambios, igual.
  const keptRules = new Map(before.map((line) => [line.productId, line.returnRule]))
  const freshRules = await soldRulesIn(
    tx,
    storeId,
    [...variants.values()].map((v) => v.productId).filter((id) => !keptRules.has(id)),
  )
  // Una variante puede salir en dos líneas (lo anotado y lo añadido a otro precio): una línea por
  // cada línea del precio, no por cada una que escribió la persona.
  const lines = q.lines.map((priced, i) => {
    const line = input.lines[lineOf[i]!]!
    const v = variants.get(line.variantId)!
    return {
      warranty: kept.get(v.productId) ?? fresh.get(v.productId) ?? null,
      returnRule: keptRules.get(v.productId) ?? freshRules.get(v.productId) ?? null,
      storeId,
      orderId,
      position: i,
      productId: v.productId,
      variantId: line.variantId,
      productName: v.productName,
      variantName: v.variantName,
      sku: v.sku,
      quantity: priced.quantity,
      listUnitCents: priced.listUnitCents,
      autoUnitCents: priced.autoUnitCents,
      promotionId: priced.promotionId,
      promotionName: priced.promotionName,
      ...costs.get(line.variantId)!,
      floorUnitCents: priced.floorUnitCents,
      unitCents: priced.unitCents,
      gift: priced.gift,
    }
  })
  const zone = pricedZone?.name ?? null
  const changes = describeChange(
    {
      lines: before,
      deliveryName: order.deliveryName,
      zone: order.deliveryZone,
      deliveryCents: order.deliveryCents,
      address: order.address,
      deliverOn: order.deliverOn,
      subtotalCents: order.subtotalCents,
      totalCents: order.totalCents,
    },
    {
      lines,
      deliveryName: delivery.name,
      zone,
      deliveryCents: q.deliveryCents,
      address: input.address,
      deliverOn: input.deliverOn,
      subtotalCents: q.subtotalCents,
      totalCents: totalCents,
    },
    currency,
  )
  // Un precio acordado que venció se vuelve a acordar con «Cambiar», aunque sea el mismo.
  if (
    changes.length === 0 &&
    q.negotiated &&
    order.priceExpiresAt &&
    order.priceExpiresAt.getTime() <= now.getTime()
  )
    changes.push("el precio acordado vale 24 horas más")
  if (changes.length === 0) throw new StoreError(409, "NO_CHANGE", "No cambiaste nada del pedido")
  // Lo separado no se alarga al cambiar (lienzo de pasarelas, decisión 26): el reloj sigue el de
  // cuando se anotó, aunque el precio acordado se renueve. Y lo nuevo tiene que estar libre: si no
  // hay la talla o el color nuevo (lo separado por otros pedidos no cuenta como libre), no se cambia.
  const holding = !order.test && (await holdsNowIn(tx, order, now))
  if (holding) {
    const mine = new Map<string, number>()
    for (const line of before)
      mine.set(line.variantId, (mine.get(line.variantId) ?? 0) + line.quantity)
    for (const line of input.lines) {
      const v = variants.get(line.variantId)!
      if (v.sellsWithoutStock) continue
      const free = v.stock + (mine.get(line.variantId) ?? 0)
      if (line.quantity > free)
        throw new StoreError(
          409,
          "NOT_ENOUGH_STOCK",
          free === 0
            ? `No hay ${v.productName} ${v.variantName}: el pedido sigue como estaba.`
            : `De ${v.productName} ${v.variantName} quedan ${free} libres: el pedido sigue como estaba.`,
          { [`lines.${input.lines.indexOf(line)}.quantity`]: `Quedan ${free} libres` },
        )
    }
  }
  // Al recibir y por pagar: lo que adelanta sale otra vez de la regla con el total nuevo. Si ya no
  // pide nada, sale como cualquiera que se paga al recibir.
  const advanceCents =
    order.state === "to_pay" && order.advanceCents > 0 && onDelivery?.ok
      ? onDelivery.advanceCents
      : order.advanceCents
  const noAdvance = order.advanceCents > 0 && advanceCents === 0
  // El link vigente era por el total (o el adelanto) de antes: ya no vale y se crea otro. Lo separado
  // no cambia, y el link sigue venciendo con él.
  const linkGone =
    order.linkUrl !== null &&
    (totalCents !== order.totalCents || advanceCents !== order.advanceCents)
  await tx
    .update(saleOrder)
    .set({
      address: input.address,
      deliveryMethodId: delivery.id,
      deliveryName: delivery.name,
      deliveryType: delivery.type,
      deliveryZone: zone,
      deliveryListCents: q.deliveryListCents,
      deliveryCents: q.deliveryCents,
      deliveryFreeByPolicy: q.deliveryFreeByPolicy,
      itemsAutoCents: q.itemsAutoCents,
      subtotalCents: q.subtotalCents,
      discountCents: q.discountCents,
      giftCents: q.giftCents,
      totalCents,
      creditCents,
      creditId: creditCents > 0 ? order.creditId : null,
      marginCents: q.marginCents,
      marginUsedCents: q.marginUsedCents,
      // Lo negociado al cambiar vale 24 horas desde ahora, como al anotarlo.
      priceExpiresAt: q.negotiated ? negotiatedUntil(now) : null,
      deliverOn: input.deliverOn,
      ...(linkGone ? { linkUrl: null, linkRef: null, linkExpiresAt: null, linkCents: null } : {}),
      ...(advanceCents !== order.advanceCents ? { advanceCents } : {}),
      ...(noAdvance ? { state: "to_ship" as const, heldUntil: null } : {}),
      ...unpackOf(order).set,
      updatedAt: now,
    })
    .where(eq(saleOrder.id, orderId))
  await tx.delete(saleOrderLine).where(eq(saleOrderLine.orderId, orderId))
  await tx.insert(saleOrderLine).values(lines)

  // El stock: solo si el pedido ya lo tenía fuera (se pagó); si no, baja al pagar o al salir.
  let stockPending = false
  const reference = stockReference(order)
  if (!order.test && (await heldBy(tx, storeId, reference)).size > 0) {
    const wanted = input.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity }))
    try {
      await tx.transaction((sp) =>
        recordSale(sp as unknown as Db, storeId, actorUserId, reference, wanted),
      )
    } catch (error) {
      if (
        !(error instanceof StoreError) ||
        (error.code !== "NOT_ENOUGH_STOCK" && error.code !== "VARIANT_REMOVED")
      )
        throw error
      await recordSale(tx, storeId, actorUserId, reference, wanted, { returnsOnly: true })
      stockPending = true
    }
  }

  const balance = await balanceIn(tx, { id: orderId, totalCents })
  if (wasBack && input.deliverOn && input.deliverOn !== order.deliverOn)
    await logEvent(tx, storeId, orderId, actorUserId, "rescheduled", {
      day: `${dayText(order.deliverOn)} → ${dayText(input.deliverOn)}`,
    })
  await logEvent(tx, storeId, orderId, actorUserId, "changed", {
    changes: changes,
    before: order.totalCents,
    total: totalCents,
    ...(balance.dueCents > 0 && balance.confirmedCents + balance.pendingCents > 0
      ? { dueCents: balance.dueCents }
      : {}),
    ...(balance.overCents > 0
      ? {
          reviewNote: `Sobra ${formatMoney(balance.overCents, currency)} de lo pagado: revisa si hay que devolverlo`,
        }
      : {}),
    ...(stockPending ? { stockPending: true } : {}),
    ...(linkGone ? { previousLink: true } : {}),
    ...unpackOf(order).detail,
  })
  // Con «Que Sofi le avise» (decisión 31): el total nuevo (con su saldo a favor). Sin marcar, a la
  // clienta no le llega nada.
  const notice =
    totalCents !== order.totalCents && (input.notify ?? true)
      ? await notifyCustomer(tx, { ...order, totalCents }, actorUserId, currency, "changed", {
          dueCents: balance.dueCents,
        })
      : null
  return {
    changes,
    stockPending,
    totalCents: totalCents as number | null,
    balance,
    notice,
    /** Al recibir fuera de la regla de la tienda con el cambio: la regla (avisa, no frena). */
    onDeliveryWarning: onDelivery && !onDelivery.ok ? onDelivery.rule : null,
  }
}

export async function changeOrder(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: ChangeInput,
) {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const { onDeliveryWarning } = await changeOrderIn(tx, storeId, person.userId, orderId, input)
    return { ...(await orderDetailIn(tx, storeId, orderId)), onDeliveryWarning }
  })
}

type ChangeResult = Awaited<ReturnType<typeof changeOrderIn>>

/** Lo que corre la vista previa y se deshace: no guarda nada. */
class PreviewDone extends Error {
  constructor(readonly result: ChangeResult) {
    super("vista previa")
  }
}

/**
 * Cómo quedaría el pedido con el cambio, sin guardarlo: la misma operación, dentro de un paso que
 * se deshace. Así el total, el saldo y el stock salen de las mismas reglas que al guardar.
 */
export async function previewChange(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: ChangeInput,
): Promise<
  Omit<ChangeResult, "balance"> & {
    balance: ChangeResult["balance"] | null
    fields: Record<string, string>
  }
> {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    try {
      await tx.transaction(async (sp) => {
        throw new PreviewDone(
          await changeOrderIn(sp as unknown as Db, storeId, person.userId, orderId, input),
        )
      })
    } catch (error) {
      if (error instanceof PreviewDone) return { ...error.result, fields: {} }
      const nothing = {
        changes: [],
        stockPending: false,
        totalCents: null,
        balance: null,
        onDeliveryWarning: null,
        notice: null,
      }
      if (error instanceof StoreError && error.code === "VALIDATION_ERROR")
        return { ...nothing, fields: error.fields ?? {} }
      if (error instanceof StoreError && error.code === "NO_CHANGE")
        return { ...nothing, fields: {} }
      throw error
    }
    throw new Error("La vista previa del cambio no terminó")
  })
}

/**
 * La franja y el repartidor con que vuelve a salir: lo elegido (una de las franjas de la tienda, o
 * la que ya tenía) o lo que ya tenía. Devuelve lo que se guarda y lo que cambió, para su historia.
 */
async function movedTo(
  tx: Db,
  order: OrderRow,
  actorUserId: string,
  input: { slot?: z.infer<typeof slotInput> | null; courier?: z.infer<typeof courierChoice> },
) {
  const set: Partial<OrderRow> = {}
  const detail: Record<string, string> = {}
  const before = slotOf(order)
  if (input.slot !== undefined && !sameSlot(input.slot, before)) {
    await checkSlotIn(tx, order.storeId, input.slot, before)
    set.slotStart = input.slot?.start ?? null
    set.slotEnd = input.slot?.end ?? null
    detail.slot = input.slot ? slotLabel(input.slot) : "sin franja"
  }
  if (input.courier !== undefined) {
    const courier = await courierFor(tx, order.storeId, actorUserId, input.courier)
    if ((courier?.id ?? null) !== order.courierId) {
      set.courierId = courier?.id ?? null
      detail.courier = courier?.name ?? "sin repartidor"
    }
  }
  return { set, detail }
}

/** Un día desde hoy (el de la tienda): no se entrega en el pasado. */
async function dayFromToday(tx: Db, storeId: string, day: string) {
  if (day < (await todayIn(tx, storeId)))
    throw new StoreError(400, "VALIDATION_ERROR", "Elige hoy o un día que viene", {
      deliverOn: "Elige hoy o un día que viene",
    })
}

/**
 * «No se entregó» (decisión 7 del lienzo de Pedidos), sin anular nada:
 *
 * - No estaba (no contestó, dirección errada u otro motivo escrito): vuelve a «Por salir» el día que
 *   se elige, con su franja y quién lo lleva. Sofi le avisa el día nuevo.
 * - No quiso recibirlo o no pagó en la puerta: el producto vuelve a la tienda («Vuelve a la tienda»
 *   mientras lo trae quien lo llevaba; «De vuelta en la tienda» cuando Caja lo recibe, o ya, si nadie
 *   lo llevaba). Queda sin día hasta que una persona lo pasa a otro día o lo anula, y Sofi le pregunta
 *   a la clienta si lo quiere otro día. Por agencia no: lo que no se recoge vuelve con la agencia.
 *
 * El stock no se mueve: lo que salió sigue fuera hasta que se entrega o se anula.
 */
export async function markMissed(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof missedInput>,
  run: StoreRun = teamRun(appDb, person, storeId, "deliveries"),
) {
  uuidOr404(orderId)
  return run(async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    notForTest(order)
    if (order.state !== "on_the_way" && order.state !== "to_ship") throw stateError(order)
    // Lo que ya vuelve (o ya volvió) a la tienda no se marca otra vez: se pasa a otro día o se anula.
    const trail = await tripEventsIn(tx, orderId)
    if (backOf(order.state, trail))
      throw new StoreError(
        409,
        "ALREADY_BACK",
        `El pedido ${order.code} ya vuelve a la tienda: si lo quiere otro día, «Pasar a…»; si no, anúlalo.`,
      )
    const motive = input.motive ?? "no_estaba"
    const back = motive !== "no_estaba"
    if (back && order.deliveryType === "ParcelService")
      throw new StoreError(
        409,
        "BY_AGENCY",
        "Por agencia, lo que no se recoge vuelve con la agencia: anota «No estaba» con su día, o anula el pedido.",
      )
    // «No pagó en la puerta» solo si había algo que cobrar ahí: al recibir y con saldo.
    if (
      motive === "no_pago" &&
      (order.paymentCollection !== "on_delivery" || (await balanceIn(tx, order)).dueCents <= 0)
    )
      throw new StoreError(
        409,
        "NOTHING_AT_DOOR",
        `El pedido ${order.code} no tenía nada que cobrar en la puerta: elige «No estaba» o «No quiso recibirlo».`,
      )
    if (!back) await dayFromToday(tx, storeId, input.deliverOn!)
    const { repeat, today, tripCents, shownCents } = await missedTripIn(tx, storeId, order, trail)
    const move = back ? { set: {}, detail: {} } : await movedTo(tx, order, person.userId, input)
    // Volvió a la tienda (o va a volver): hay que dárselo otra vez a quien lo lleve.
    const unpack = unpackOf(order)
    // Lo que vuelve queda sin día: sale otra vez el que elija una persona («Pasar a…»).
    await setState(tx, order, "to_ship", {
      deliverOn: back ? null : input.deliverOn!,
      ...move.set,
      ...unpack.set,
    })
    // Dinero: si la regla de la tienda dice que el viaje lo paga la clienta, queda como cargo del
    // pedido, con este «No se entregó» (`missedTripIn`, antes de anotarlo: la primera vez cuenta lo
    // de antes).
    const [missed] = await tx
      .insert(orderEvent)
      .values({
        storeId,
        orderId,
        actorUserId: person.userId,
        action: "not_delivered",
        detail: {
          reason: back ? MISSED_WORDS[motive] : input.reason!,
          key: motive,
          ...(back ? { back: true } : { day: dayText(input.deliverOn!) }),
          ...(input.said ? { said: input.said } : {}),
          ...(tripCents > 0 ? { charge: tripCents } : {}),
          ...(repeat ? { repeated: true } : {}),
          ...move.detail,
          ...unpack.detail,
        },
      })
      .returning({ id: orderEvent.id })
    await addTripChargeIn(tx, order, missed!.id, tripCents, person.userId)
    // Sin nadie que lo traiga (lo entregaba alguien de la tienda), ya está en la tienda.
    if (back && !order.courierId)
      await logEvent(tx, storeId, orderId, person.userId, "back_at_store", { noCourier: true })
    if (input.notify) {
      const { currency } = await storeRow(tx, storeId)
      const text = missedNotice(order, currency, {
        back,
        courierName: await courierNameOf(tx, storeId, order.courierId),
        tripCents: shownCents,
        deliverOn: input.deliverOn ?? null,
        today,
      })
      await notifyCustomer(tx, order, person.userId, currency, "not_delivered", { text })
    }
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * Lo que dice «No se entregó» del viaje antes de anotarlo (el cargo y la regla de la tienda): lo
 * mismo que Despachos antes de confirmar, para quien lo anota en la calle (gestorIA Reparto).
 */
export async function missedTripNoteIn(
  tx: Db,
  order: Parameters<typeof tripChargeOf>[1],
): Promise<{ cents: number; note: string }> {
  const trip = await missedTripIn(tx, order.storeId, order, await tripEventsIn(tx, order.id))
  return { cents: trip.shownCents, note: await tripNoteIn(tx, order) }
}

/**
 * El viaje de un «No se entregó» que se anota hoy: si repite el de hoy (el mismo viaje anotado otra
 * vez para corregir el motivo, o un doble toque, que no deja otro cargo; lo es otro si después salió
 * o se pasó a otro día) y el cargo que deja (dinero, `tripChargeOf`).
 */
async function missedTripIn(
  tx: Db,
  storeId: string,
  order: Parameters<typeof tripChargeOf>[1],
  trail: Awaited<ReturnType<typeof tripEventsIn>>,
) {
  const { timeZone, today } = await storeClockIn(tx, storeId)
  const lastTrip = trail.findLast((e) => e.action !== "back_at_store")
  const repeat =
    lastTrip?.action === "not_delivered" && dayIn(timeZone, lastTrip.createdAt) === today
  if (!repeat) {
    const tripCents = await tripChargeOf(tx, order)
    return { repeat, today, tripCents, shownCents: tripCents }
  }
  // El cargo que dejó ese viaje la primera vez que se anotó (no la que lo repite).
  const first = trail.findLast((e) => e.action === "not_delivered" && e.detail.repeated !== true)
  const [charge] = first
    ? await tx
        .select({ amountCents: orderCharge.amountCents })
        .from(orderCharge)
        .where(eq(orderCharge.eventId, first.id))
    : []
  return { repeat, today, tripCents: 0, shownCents: charge?.amountCents ?? 0 }
}

/** El nombre de quien lo lleva, si lo lleva alguien de la tienda. */
async function courierNameOf(tx: Db, storeId: string, courierId: string | null) {
  return courierId ? ((await courierNamesIn(tx, storeId)).get(courierId) ?? null) : null
}

/**
 * Lo que dice el aviso de «No se entregó»: el que se escribe y el que se ve antes de confirmar. Si
 * vuelve a la tienda, le pregunta si lo quiere otro día; si no estaba, le dice cuándo va. Con el
 * cargo del viaje, lo dice.
 */
function missedNotice(
  order: { code: string; customerName: string },
  currency: string,
  m: {
    back: boolean
    courierName: string | null
    tripCents: number
    deliverOn: string | null
    today: string
  },
): string {
  const n = firstName(order.customerName)
  const trip =
    m.tripCents > 0
      ? ` El viaje de hoy (${formatMoney(m.tripCents, currency)}) se suma a lo que pagas, como dice la regla de la tienda.`
      : ""
  return m.back || !m.deliverOn
    ? `${n}, ${m.courierName ?? "nuestro repartidor"} no pudo dejarte tu pedido ${order.code} y vuelve a la tienda. ¿Lo quieres otro día? Dime cuándo y te lo llevamos.${trip}`
    : `No te encontramos, ${n}. Te llevamos tu pedido ${order.code} ${dayWords(m.deliverOn, m.today)}.${trip}`
}

/**
 * Con cuánto paga (decisión 5): lo dice la clienta después de armar el pedido y lo anota quien
 * atiende, mientras no se entrega. Sirve para el vuelto: el que lleva quien entrega sale del saldo.
 */
export async function setPaysWith(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof paysWithInput>,
) {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    if (!OPEN.includes(order.state)) throw stateError(order)
    if (input.paysWithCents === order.paysWithCents)
      throw new StoreError(409, "NO_CHANGE", "Ya está anotado así", {
        paysWithCents: "Ya está anotado así",
      })
    if (input.paysWithCents !== null) {
      const { currency } = await storeRow(tx, storeId)
      const [method] = order.paymentMethodId
        ? await tx
            .select({
              collection: storePaymentMethod.collection,
              typeCode: storePaymentMethod.typeCode,
            })
            .from(storePaymentMethod)
            .where(eq(storePaymentMethod.id, order.paymentMethodId))
        : []
      const { dueCents } = await balanceIn(tx, order)
      paysWithProblem(
        input.paysWithCents,
        method ?? { collection: order.paymentCollection, typeCode: "1" },
        doorCentsOf(order, dueCents),
        currency,
      )
    }
    await tx
      .update(saleOrder)
      .set({ paysWithCents: input.paysWithCents, updatedAt: new Date() })
      .where(eq(saleOrder.id, orderId))
    await logEvent(tx, storeId, orderId, person.userId, "pays_with", {
      amountCents: input.paysWithCents,
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * «Pasar a…» dentro de la transacción de la tienda: otro día de entrega (y, si se quiere, otra
 * franja u otro repartidor), sin anular nada. Lo usan «Pasar a…» y «Kevin no viene hoy», que dice
 * por qué en la historia (`why`).
 */
export async function rescheduleIn(
  tx: Db,
  storeId: string,
  orderId: string,
  actorUserId: string,
  input: z.input<typeof rescheduleInput> & { why?: string },
) {
  const order = await lockOrder(tx, storeId, orderId)
  notForTest(order)
  if (!NOT_SHIPPED.includes(order.state)) throw notShippedError(order)
  const move = await movedTo(tx, order, actorUserId, input)
  if (order.deliverOn === input.deliverOn && Object.keys(move.detail).length === 0)
    throw new StoreError(409, "NO_CHANGE", `Ya sale el ${dayText(input.deliverOn)}`, {
      deliverOn: `Ya sale el ${dayText(input.deliverOn)}`,
    })
  if (order.deliverOn !== input.deliverOn) await dayFromToday(tx, storeId, input.deliverOn)
  // Otro día u otro repartidor: lo empacado para ese viaje deja de estar «Por salir».
  const moved = order.deliverOn !== input.deliverOn || Boolean(move.detail.courier)
  const unpack = unpackOf(moved ? order : { packedAt: null })
  await tx
    .update(saleOrder)
    .set({ deliverOn: input.deliverOn, ...move.set, ...unpack.set, updatedAt: new Date() })
    .where(eq(saleOrder.id, orderId))
  // El viaje de un cambio o una devolución (decisión 17 del lienzo de Despachos): «Pasar el recojo
  // a…» mueve también el día del caso (y su franja y su repartidor), no la entrega ya hecha.
  if (order.exchangeOfId)
    await tx
      .update(returnCase)
      .set({
        pickupOn: input.deliverOn,
        ...("slotStart" in move.set
          ? { slotStart: move.set.slotStart ?? null, slotEnd: move.set.slotEnd ?? null }
          : {}),
        ...("courierId" in move.set ? { courierId: move.set.courierId ?? null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(returnCase.exchangeOrderId, orderId))
  await logEvent(tx, storeId, orderId, actorUserId, "rescheduled", {
    ...(order.deliverOn !== input.deliverOn
      ? { day: `${dayText(order.deliverOn)} → ${dayText(input.deliverOn)}` }
      : {}),
    ...move.detail,
    ...unpack.detail,
    ...(input.why ? { why: input.why } : {}),
  })
  // Con «Que Sofi le avise» (decisión 31), el aviso con el día nuevo; sin marcar, nada.
  if (input.notify) {
    const after = slotOf({ ...order, ...move.set })
    await notifyCustomer(
      tx,
      order,
      actorUserId,
      (await storeRow(tx, storeId)).currency,
      "rescheduled",
      { day: dayText(input.deliverOn), slot: after ? slotLabel(after) : null },
    )
  }
}

/** «Perdonar el cargo»: con su motivo escrito, siempre (dinero). */
export const waiveInput = z.object({ reason })

/**
 * «Perdonar el cargo» del viaje que no se entregó (dinero): quien confirma pagos deja de cobrarlo, con
 * su motivo escrito, a su nombre y con la hora. No se borra nada: el cargo queda y su anulación
 * también (`order_charge_waiver`), con su línea en la historia; el saldo único deja de sumarlo. Si ya
 * lo había pagado, lo pagado de más queda a su favor, como cualquier pago que sobra.
 */
export async function waiveCharge(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  chargeId: string,
  input: z.infer<typeof waiveInput>,
) {
  uuidOr404(orderId)
  uuidOr404(chargeId)
  return inStore(appDb, person, storeId, "payments.confirm", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    if (order.state === "cancelled")
      throw new StoreError(
        409,
        "CANCELLED",
        `El pedido ${order.code} está anulado: su cargo ya no se cobra.`,
      )
    const charges = paidChargesOf(
      await chargesOfIn(tx, orderId),
      await balanceIn(tx, order),
      order.totalCents,
    )
    const charge = charges.find((c) => c.id === chargeId)
    if (!charge) throw new StoreError(404, "NOT_FOUND", "Ese cargo ya no está")
    if (charge.waived)
      throw new StoreError(409, "ALREADY_WAIVED", "Ese cargo ya se perdonó: no se cobra.")
    if (charge.paid)
      throw new StoreError(
        409,
        "ALREADY_PAID",
        "Ese viaje ya está pagado: si no se cobra, devuelve lo pagado («Anotar la devolución»).",
      )
    await waiveChargeIn(tx, order, charge, input.reason, person.userId)
    return orderDetailIn(tx, storeId, orderId)
  })
}

/** Lo de la historia que dice si un pedido salió, no se entregó o volvió a la tienda, en orden. */
async function tripEventsIn(tx: Db, orderId: string) {
  return tx
    .select({
      id: orderEvent.id,
      action: orderEvent.action,
      detail: orderEvent.detail,
      createdAt: orderEvent.createdAt,
    })
    .from(orderEvent)
    .where(
      and(
        eq(orderEvent.orderId, orderId),
        inArray(orderEvent.action, ["shipped", "not_delivered", "rescheduled", "back_at_store"]),
      ),
    )
    .orderBy(asc(orderEvent.seq))
}

/** «Pasar a…»: otro día de entrega, sin anular nada. */
export async function reschedule(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.input<typeof rescheduleInput>,
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    await rescheduleIn(tx, storeId, orderId, person.userId, input)
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * «Cambiar repartidor» (Despachos): mientras no se entrega. Lo que cobre en la puerta queda a
 * nombre de quien lo lleva entonces.
 */
export async function assignCourier(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof courierInput>,
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    notForTest(order)
    if (!OPEN.includes(order.state)) throw stateError(order)
    const move = await movedTo(tx, order, person.userId, { courier: input.courier })
    if (!move.detail.courier)
      throw new StoreError(409, "NO_CHANGE", "Ya lo lleva esa persona", {
        courier: "Ya lo lleva esa persona",
      })
    const unpack = unpackOf(order)
    await tx
      .update(saleOrder)
      .set({ ...move.set, ...unpack.set, updatedAt: new Date() })
      .where(eq(saleOrder.id, orderId))
    await logEvent(tx, storeId, orderId, person.userId, "courier", {
      ...move.detail,
      ...unpack.detail,
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * La agencia y el número de envío de un pedido por agencia (tablero 17), al salir o después: el
 * número llega cuando la agencia lo da.
 */
export async function setShipping(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof shippingInput>,
  run: StoreRun = teamRun(appDb, person, storeId, "deliveries"),
) {
  return run(async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    notForTest(order)
    if (order.state !== "to_ship" && order.state !== "on_the_way") throw stateError(order)
    const shipping = shippingOf(order, input)
    if (shipping.agency === order.agency && shipping.tracking === order.tracking)
      throw new StoreError(409, "NO_CHANGE", "Ya está anotado así")
    await tx
      .update(saleOrder)
      .set({ ...shipping, updatedAt: new Date() })
      .where(eq(saleOrder.id, orderId))
    await logEvent(tx, storeId, orderId, person.userId, "shipping", {
      ...(shipping.agency ? { agency: shipping.agency } : {}),
      ...(shipping.tracking ? { tracking: shipping.tracking } : {}),
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * Lo que dice «Se lo di a…» según cómo sale (tablero 5): «se lo dio a Kevin», listo para la agencia
 * o listo para que lo recojan.
 */
export function packedText(
  order: Pick<OrderRow, "deliveryType" | "agency">,
  courier: string | null,
) {
  if (order.deliveryType === "OnSitePickup") return "Lo empacó: listo para que lo recojan"
  if (order.deliveryType === "DeliveryModeOwnFleet")
    return courier ? `Lo empacó y se lo dio a ${courier}` : "Lo empacó: listo para el repartidor"
  return `Lo empacó: listo para ${order.agency ?? "la agencia"}`
}

/**
 * «Empacar» (tablero 5, decisión 30): lo que pasa un pedido de «Preparando» a «Por salir». Lo
 * confirma una persona con «entregas», en el cajón, con lo que va en el paquete a la vista. No es un
 * estado nuevo: es su marca (`packed_at`) y su línea en la historia. Se puede antes de su día (nada
 * se traba porque falte un paso) y se deshace con «Deshacer».
 */
export async function packOrder(appDb: Db, person: Person, storeId: string, orderId: string) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    if (order.state !== "to_ship") throw stateError(order)
    if (order.packedAt)
      throw new StoreError(
        409,
        "ALREADY_PACKED",
        `El pedido ${order.code} ya está empacado. Recarga para verlo.`,
      )
    const courier = order.courierId
      ? ((await courierNamesIn(tx, storeId)).get(order.courierId) ?? null)
      : null
    const now = new Date()
    await tx
      .update(saleOrder)
      .set({ packedAt: now, packedBy: person.userId, updatedAt: now })
      .where(eq(saleOrder.id, orderId))
    await logEvent(tx, storeId, orderId, person.userId, "packed", {
      text: packedText(order, courier),
      ...(courier ? { courier: courier } : {}),
      ...(order.agency ? { agency: order.agency } : {}),
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/** «Deshacer» de «Se lo di a…»: vuelve a «Preparando» (o a lo que era), mientras no salga. */
export async function unpackOrder(appDb: Db, person: Person, storeId: string, orderId: string) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    if (order.state !== "to_ship") throw stateError(order)
    if (!order.packedAt)
      throw new StoreError(
        409,
        "NOT_PACKED",
        `El pedido ${order.code} no está empacado. Recarga para verlo.`,
      )
    await tx
      .update(saleOrder)
      .set({ packedAt: null, packedBy: null, updatedAt: new Date() })
      .where(eq(saleOrder.id, orderId))
    await logEvent(tx, storeId, orderId, person.userId, "packing_undone")
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * «Avisar» (decisión 4): la persona abrió el WhatsApp de su celular con el aviso escrito y lo envió
 * ella. Queda en la historia como «enviado por usted», nunca como entregado: gestorIA no lo vio
 * salir ni llegar.
 */
export async function noteSentByYou(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof sentByYouInput>,
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    notForTest(order)
    if (order.state === "cancelled") throw stateError(order)
    await logEvent(tx, storeId, orderId, person.userId, "notice", {
      kind: "dispatch",
      text: input.text,
      sent: false,
      sentByYou: true,
      reason: SENT_BY_YOU,
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * Lo que pasa con lo pagado si se anula ahora (dinero; lienzo de pasarelas, tablero 16): lo pagado
 * que queda (confirmado menos devuelto y en curso), lo que la tienda se queda por la regla del
 * adelanto (`keptOnCancelOf`: solo si volvió porque no lo quiso o no pagó) y lo que falta devolver.
 * La misma cuenta para lo que muestra «Anular» antes de confirmar y para lo que se guarda.
 */
export async function cancelPlanIn(tx: Db, order: OrderRow, refundAll = false) {
  const balance = await balanceIn(tx, order)
  const paidCents = Math.max(
    0,
    balance.confirmedCents - balance.refundedCents - balance.refundingCents,
  )
  const failed =
    order.paymentCollection === "on_delivery" &&
    order.advanceCents > 0 &&
    backOf(order.state, await tripEventsIn(tx, order.id)) !== null
  const { policy } = failed
    ? await onDeliveryPolicyIn(tx, order.storeId)
    : { policy: DEFAULT_ON_DELIVERY }
  const tripCents = failed
    ? (await chargesOfIn(tx, order.id))
        .filter((charge) => !charge.waived)
        .reduce((sum, charge) => sum + charge.amountCents, 0)
    : 0
  const args = {
    rule: policy.advanceOnFailure,
    failed,
    paidCents,
    advanceCents: order.advanceCents,
    tripCents,
  }
  const keptCents = keptOnCancelOf({ ...args, refundAll })
  return {
    paidCents,
    /** Lo que se queda la tienda por su regla (0 con «Devolverle todo»). */
    keptCents,
    /** Lo que se quedaría por la regla, aunque esta vez se devuelva todo: para ofrecerlo. */
    ruleKeptCents: keptOnCancelOf(args),
    refundCents: paidCents - keptCents,
    rule: failed ? policy.advanceOnFailure : null,
    /** Lo que la pasarela está devolviendo: no se anota también a mano. */
    refundingCents: balance.refundingCents,
  }
}

/** Lo que agrega el aviso a la clienta sobre lo devuelto al anular (o lo que se le devolverá). */
function cancelRefundText(
  plan: { keptCents: number; refundCents: number },
  refunded: { methodName: string } | null,
  currency: string,
): string {
  const money = (cents: number) => formatMoney(cents, currency)
  const kept =
    plan.keptCents > 0
      ? ` De tu adelanto, la tienda se queda ${money(plan.keptCents)} según sus condiciones de entrega.`
      : ""
  if (plan.refundCents <= 0) return kept
  return refunded
    ? ` Te devolvimos ${money(plan.refundCents)} por ${refunded.methodName}.${kept}`
    : ` Te devolveremos ${money(plan.refundCents)}; te avisamos cuando salga.${kept}`
}

export const cancelPreviewInput = z.object({
  refundAll: z.boolean().default(false),
  /** El medio con que lo devolvería ahora, para el texto del aviso. */
  methodName: z.string().trim().max(80).nullish(),
})

/** «Anular»: lo que pasaría con lo pagado, antes de confirmar (`cancelPlanIn`). */
export async function cancelPreview(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: { refundAll?: boolean; methodName?: string | null },
) {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    const plan = await cancelPlanIn(tx, order, input.refundAll ?? false)
    const { currency } = await storeRow(tx, storeId)
    const base = noticeText(order, currency, "cancelled")
    return {
      ...plan,
      /** Lo que diría el aviso a la clienta: devuelto ya con ese medio, o que se le devolverá. */
      notice:
        plan.paidCents > 0
          ? base +
            cancelRefundText(
              plan,
              input.methodName ? { methodName: input.methodName } : null,
              currency,
            )
          : base,
    }
  })
}

/**
 * Anular, con motivo escrito: el stock que salió vuelve con su movimiento. Un pedido pagado lo
 * anula quien puede confirmar pagos; uno entregado ya no se anula (los cambios y devoluciones
 * los ve una persona, fuera de B4). Con lo pagado, se anota cómo se devolvió, o que falta.
 */
export async function cancelOrder(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.input<typeof cancelInput>,
) {
  const parsed = cancelInput.parse(input)
  return inStore(appDb, person, storeId, "sales.handle", async (tx, role) => {
    await cancelOrderIn(tx, storeId, person.userId, orderId, parsed.reason, {
      mayCancelPaid: can(role, "payments.confirm"),
      refundAll: parsed.refundAll,
      refund: parsed.refund,
      notify: parsed.notify,
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/**
 * Anula dentro de la transacción de la tienda. Sofi lo usa solo para volver a anotar un pedido
 * suyo que nadie pagó (cambió la forma de pago): nunca uno pagado (tablero 8).
 */
export async function cancelOrderIn(
  tx: Db,
  storeId: string,
  actorUserId: string,
  orderId: string,
  reason: string,
  /** `auto`: lo anula gestorIA sola (lo separado venció sin pago), y su historia lo dice. */
  options: {
    mayCancelPaid: boolean
    notify?: boolean
    auto?: boolean
    refundAll?: boolean
    /** Ya lo devolvió, con este medio de la tienda (null: el del pedido). */
    refund?: { methodId: string | null } | null
  },
) {
  const order = await lockOrder(tx, storeId, orderId)
  if (order.state === "delivered" || order.state === "cancelled") throw stateError(order)
  const paid = await moneyReceived(tx, orderId)
  // Lo devuelto de un cambio ya salió de la caja con su caso: el pedido del cambio queda con su
  // historia, sin anularse.
  const [refunded] = order.exchangeOfId
    ? await tx
        .select({ id: orderRefund.id })
        .from(orderRefund)
        .where(and(eq(orderRefund.orderId, orderId), ne(orderRefund.status, "rejected")))
        .limit(1)
    : []
  if (refunded)
    throw new StoreError(
      409,
      "REFUNDED",
      `Ya anotaste dinero devuelto en el pedido ${order.code}: no se anula.`,
    )
  if (paid && !options.mayCancelPaid)
    throw new StoreError(
      403,
      "FORBIDDEN",
      "Un pedido que ya tiene un pago lo anula quien confirma pagos",
    )
  const plan = await cancelPlanIn(tx, order, options.refundAll ?? false)
  if (order.exchangeOfId) await cancelCaseOfExchangeIn(tx, order, actorUserId, reason)
  // Una prueba nunca movió stock, y su número es de la numeración de prueba: «Pedido 0005» en el
  // kardex es el de una venta, que no se toca.
  const returned = order.test
    ? 0
    : await cancelSale(tx, storeId, actorUserId, stockReference(order))
  await setState(tx, order, "cancelled", {
    cancelReason: reason,
    ...(plan.keptCents > 0 ? { keptCents: plan.keptCents } : {}),
  })
  const { currency } = await storeRow(tx, storeId)
  await logEvent(tx, storeId, orderId, actorUserId, "cancelled", {
    reason: reason,
    ...(options.auto ? { auto: true } : {}),
    ...(paid ? { paid: true } : {}),
    ...(returned > 0 ? { returnedStock: returned } : {}),
    ...(plan.keptCents > 0 ? { keptCents: plan.keptCents, keptRule: plan.rule } : {}),
    ...(plan.refundCents > 0 ? { refundDueCents: plan.refundCents } : {}),
  })
  // Ya lo devolvió (desde su app o el panel de la pasarela): queda anotado con su medio. Lo que la
  // pasarela está devolviendo no se anota también a mano.
  const done =
    options.refund && plan.refundCents > 0 && plan.refundingCents === 0 && !order.test
      ? await recordRefundIn(tx, storeId, actorUserId, orderId, {
          amountCents: plan.refundCents,
          methodId: options.refund.methodId,
        })
      : null
  if (options.notify ?? true)
    await notifyCustomer(tx, order, actorUserId, currency, "cancelled", {
      ...(plan.paidCents > 0
        ? {
            text: noticeText(order, currency, "cancelled") + cancelRefundText(plan, done, currency),
          }
        : {}),
    })
}

/**
 * La captura de un pago, con la sesión (no es pública): la sirve el servidor a quien atiende ese
 * pedido, desde el bucket de las clientas (nunca un enlace firmado) o, si no se mudó, de la base.
 */
export async function receiptPhoto(
  appDb: Db,
  files: Storage | null | undefined,
  person: Person,
  storeId: string,
  orderId: string,
  paymentId: string,
) {
  uuidOr404(orderId)
  if (!z.uuid().safeParse(paymentId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa captura ya no está")
  const row = await inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const [found] = await tx
      .select({
        contentType: orderPayment.photoType,
        bytes: orderPayment.photo,
        objectKey: orderPayment.photoKey,
      })
      .from(orderPayment)
      .where(
        and(
          eq(orderPayment.id, paymentId),
          eq(orderPayment.orderId, orderId),
          eq(orderPayment.storeId, storeId),
        ),
      )
    return found
  })
  const content = row?.contentType ? await storedBytes(files, row) : null
  if (!row?.contentType || !content)
    throw new StoreError(404, "NOT_FOUND", "Esa captura ya no está")
  return { contentType: row.contentType, content }
}

/* ------------------------------------------------------------------- el link de pago */

export interface LinkDeps {
  adapters: LinkAdapters
  /** La llave de las credenciales; null: el link de pago no está disponible. */
  secretsKey: Buffer | null
  /** La dirección pública de este servidor, adonde avisa el proveedor. */
  apiURL: string
  /**
   * La aplicación de gestorIA en Mercado Pago (su id y su secreto, `GESTORIA_MERCADOPAGO_*`) y
   * adónde vuelve la persona al dar permiso. Sin ella no se entra a la cuenta: se conecta con las
   * claves de la tienda.
   */
  app?: LinkApp | null
  /**
   * Deja la pasarela «sin permiso» cuando el proveedor ya no reconoce su token al usarlo (lo hace
   * el sistema: `revokeLinkIn` con el dueño de la base; lo pone `createApp`).
   */
  revoke?: (storeId: string, accessTokenEnc: string) => Promise<void>
}

/**
 * Llama al proveedor con el token de la tienda: si ya no lo reconoce, la pasarela queda «sin
 * permiso» (`deps.revoke`) antes de decirlo, y la pantalla de Cobros dice cómo arreglarlo.
 */
export async function withLinkToken<T>(
  deps: LinkDeps,
  storeId: string,
  accessTokenEnc: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof StoreError && error.code === LINK_REVOKED)
      await deps.revoke?.(storeId, accessTokenEnc)
    throw error
  }
}

export function linkNotificationURL(deps: LinkDeps, storeId: string): string {
  return new URL(`/webhooks/payment-link/${storeId}`, deps.apiURL).toString()
}

/**
 * El link de pago de un pedido por pagar. Si ya tiene uno vigente, es ese. La llamada al
 * proveedor va fuera de la transacción: no se tiene el pedido tomado mientras responde. Si el
 * pedido cambió entre medio (se pagó o se anuló), el link nuevo no se guarda ni se muestra.
 */
export async function createPaymentLink(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  deps: LinkDeps,
  rotate = false,
) {
  return createPaymentLinkWith(
    (fn) => inStore(appDb, person, storeId, "sales.handle", (tx) => fn(tx)),
    person.userId,
    storeId,
    orderId,
    deps,
    rotate,
  )
}

/**
 * Corre algo dentro de la transacción de la tienda: la de una persona (`inStore`), la de Sofi o la
 * del repartidor desde su app (`courierRun` de `reparto.ts`). La operación es la misma.
 */
export type StoreRun = <T>(fn: (tx: Db) => Promise<T>) => Promise<T>

/** La transacción de una persona del equipo, con el permiso de la operación. */
export const teamRun =
  (appDb: Db, person: Person, storeId: string, permission: StorePermission): StoreRun =>
  (fn) =>
    inStore(appDb, person, storeId, permission, (tx) => fn(tx))

/**
 * El link de pago con quien lo pide: el equipo o Sofi. Un pedido de prueba no crea un link real
 * (nadie va a pagarlo y el proveedor lo cobraría como intento).
 */
export async function createPaymentLinkWith(
  run: StoreRun,
  actorUserId: string,
  storeId: string,
  orderId: string,
  deps: LinkDeps,
  rotate = false,
) {
  uuidOr404(orderId)
  const prepared = await run(async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    if (order.state !== "to_pay") throw stateError(order)
    if (order.test)
      throw new StoreError(
        409,
        "TEST_ORDER",
        "En una prueba no se crea un enlace de pago real: en una conversación de verdad, aquí iría el enlace del pedido.",
      )
    const now = Date.now()
    if (order.priceExpiresAt && order.priceExpiresAt.getTime() <= now)
      throw new StoreError(
        409,
        "PRICE_EXPIRED",
        "El precio acordado venció (vale 24 horas). Si sigue en pie, usa «Cambiar» para volver a acordarlo.",
      )
    if (order.heldUntil && order.heldUntil.getTime() <= now)
      throw new StoreError(
        409,
        "HOLD_EXPIRED",
        "Lo separado ya venció sin pago: gestorIA anula el pedido sola. Si la clienta lo sigue queriendo, anota otro.",
      )
    const link = await linkStateIn(tx, storeId)
    if (!link || !deps.secretsKey)
      throw new StoreError(
        409,
        "LINK_NOT_CONNECTED",
        "La tienda todavía no conectó una pasarela para cobrar en línea. Se conecta en Configuración › Integraciones.",
      )
    if (!link.usable)
      throw new StoreError(
        409,
        "LINK_NOT_CONNECTED",
        "Mercado Pago ya no deja cobrar con la cuenta de la tienda: vuelve a conectarla en Configuración › Integraciones › Mercado Pago.",
      )
    // En modo prueba el dinero es de prueba: un pedido de verdad nunca se cobra así.
    if (link.mode !== "live")
      throw new StoreError(
        409,
        "LINK_TEST_MODE",
        "Mercado Pago está en modo prueba: este pedido se cobra con captura o al recibir hasta que pases a «Cobrar de verdad» en Integraciones › Mercado Pago.",
      )
    const { name, currency } = await storeRow(tx, storeId)
    const amountCents = advanceDue(order)
    // Con la web de la tienda, el link es la página del pedido: la preferencia de Mercado Pago se
    // crea recién al tocar «Pagar ahora» (`storefront-payment.ts`). Pedirlo otra vez devuelve el
    // mismo, sin volver a avisar; uno nuevo (o cambiado) se anota y se le avisa a la clienta.
    if (await hasStoreLinkIn(tx, storeId)) {
      const before = rotate ? null : await existingOrderUrl(tx, storeId, orderId, deps.secretsKey)
      if (before) return { url: before }
      const url = await storefrontOrderUrl(tx, storeId, orderId, deps.secretsKey, rotate)
      await logEvent(tx, storeId, orderId, actorUserId, "link", {
        provider: link.row.provider,
        ...(rotate ? { rotated: true } : {}),
      })
      await notifyCustomer(tx, order, actorUserId, currency, "link", {
        url,
        linkCents: amountCents,
      })
      return { url }
    }
    // Sin web (la tienda no eligió su link en Tu marca): el link de Mercado Pago, como siempre.
    if (order.linkUrl && (!order.linkExpiresAt || order.linkExpiresAt.getTime() > now))
      return { url: order.linkUrl }
    const sealed = await linkTokenIn(tx, storeId)
    return {
      order,
      connection: link.row,
      name,
      currency,
      amountCents,
      sealed,
      token: openSecret(deps.secretsKey, storeId, sealed),
    }
  })
  if ("url" in prepared) return { url: prepared.url }
  const { order, connection, name, currency, amountCents, sealed, token } = prepared
  // El link vence con lo separado (y con el precio negociado, que vence a la misma hora o antes).
  const expiresAt = order.heldUntil ?? order.priceExpiresAt
  // Al recibir con adelanto (tablero 12): el link es por lo que se adelanta; el resto, en la puerta.
  const link = await withLinkToken(deps, storeId, sealed, () =>
    linkAdapterOf(deps.adapters, connection.provider).create(token, {
      id: order.id,
      number: order.code,
      storeName: name,
      totalCents: amountCents,
      currency,
      expiresAt,
      notificationURL: linkNotificationURL(deps, storeId),
      ...(amountCents !== order.totalCents
        ? { title: `Pedido ${order.code} · ${name} · lo que adelantas` }
        : {}),
    }),
  )
  return run(async (tx) => {
    const current = await lockOrder(tx, storeId, orderId)
    if (current.state !== "to_pay") throw stateError(current)
    // Otro lo creó entre medio (el mismo, porque el proveedor no repite, u otro): vale el que ya está.
    if (current.linkUrl && (!current.linkExpiresAt || current.linkExpiresAt.getTime() > Date.now()))
      return { url: current.linkUrl }
    await tx
      .update(saleOrder)
      .set({
        linkUrl: link.url,
        linkRef: link.ref,
        linkExpiresAt: expiresAt,
        linkCents: amountCents,
        updatedAt: new Date(),
      })
      .where(eq(saleOrder.id, orderId))
    await logEvent(tx, storeId, orderId, actorUserId, "link", { provider: connection.provider })
    await notifyCustomer(tx, current, actorUserId, currency, "link", {
      url: link.url,
      linkCents: amountCents,
    })
    return { url: link.url }
  })
}

/** Por cuánto es el link de un pedido por pagar: su total, o lo que adelanta si se paga al recibir. */
export function advanceDue(
  order: Pick<OrderRow, "paymentCollection" | "advanceCents" | "totalCents">,
) {
  return order.paymentCollection === "on_delivery" && order.advanceCents > 0
    ? Math.min(order.advanceCents, order.totalCents)
    : order.totalCents
}

/**
 * Un aviso del proveedor del link (sin persona: lo atiende el dueño de la base). El pago se lee
 * del proveedor con las credenciales de la tienda; el aviso solo dice cuál mirar. Si está
 * aprobado, es de un pedido de esta tienda, por el total y en su moneda, el pedido pasa a
 * pagado solo. Si algo no coincide, queda «pago por confirmar» para que lo vea una persona.
 * Un mismo pago no se anota dos veces: repetir el aviso no cambia nada.
 */
export async function receiveLinkNotice(
  ownerDb: Db,
  storeId: string,
  request: { query: URLSearchParams; headers: Headers; body: string },
  deps: LinkDeps,
): Promise<{ status: 200 | 401; message: string }> {
  // Lo que no se atiende responde igual que lo atendido: el aviso no le cuenta a nadie qué
  // tiendas, pagos o pedidos existen.
  const done = { status: 200 as const, message: "Recibido" }
  if (!z.uuid().safeParse(storeId).success) return done
  // Este aviso es de Mercado Pago (`/webhooks/payment-link/:storeId`): se lee con su conexión,
  // cobre o no el link ahora (los links ya enviados con ella se siguen pagando).
  const [connection] = await ownerDb
    .select()
    .from(storePaymentLink)
    .where(and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, "mercadopago")))
  // Sin permiso, el token ya no lee nada: no se pregunta (el aviso volvería sin fin).
  if (!connection || !deps.secretsKey || connection.revokedAt) return done
  const adapter = deps.adapters.mercadopago
  const secret = connection.webhookSecretEnc
    ? openSecret(deps.secretsKey, storeId, connection.webhookSecretEnc)
    : null
  const notice = adapter.read(request, secret)
  if (notice.kind === "firma_invalida") return { status: 401, message: "Firma inválida" }
  if (notice.kind === "ignorar") return done
  // Si el proveedor no responde, el error sube y el aviso vuelve a llegar (leer es seguro). Un
  // pago que su cuenta no conoce (de otra cuenta, o inventado) no se puede leer: no se anota.
  const payment = await adapter
    .payment(openSecret(deps.secretsKey, storeId, connection.accessTokenEnc), notice.ref)
    .catch(async (error: unknown) => {
      // Ya no reconoce el token: «sin permiso», y el aviso no vuelve sin fin.
      if (!(error instanceof StoreError && error.code === LINK_REVOKED)) throw error
      await revokeLinkIn(ownerDb, deps, storeId, connection.accessTokenEnc)
      return "sin_permiso" as const
    })
  if (payment === "sin_permiso") return done
  // El link de prueba de S/ 1 de la tienda (Cobros): no es un pedido.
  const trialId = trialOf(payment?.orderId ?? null)
  if (payment && trialId) {
    await receiveTrialPayment(ownerDb, storeId, trialId, payment)
    return done
  }
  // En modo prueba ningún pedido se cobra por link: un pago de prueba nunca paga un pedido.
  if (connection.mode !== "live") return done
  if (!payment?.approved || !payment.orderId) return done
  const reference = payment.orderId
  const fromPage = reference.startsWith("attempt:")
  const id = fromPage ? reference.slice("attempt:".length) : reference
  if (!z.uuid().safeParse(id).success) return done
  return ownerDb.transaction(async (tx) => {
    await recordGatewayPaymentIn(tx as unknown as Db, storeId, connection.provider, payment, {
      attemptId: fromPage ? id : null,
      orderId: fromPage ? null : id,
    })
    return done
  })
}

/**
 * Anota un pago de la pasarela ya comprobado con el proveedor (el aviso de Mercado Pago leído de su
 * API, o la respuesta del cargo de Culqi): la misma operación para las dos. Si es de un pedido por
 * pagar de esta tienda, por lo que se pedía y en su moneda, queda pagado; si no coincide, «pago por
 * confirmar» para una persona. El mismo pago no se anota dos veces. Va dentro de la transacción de
 * quien lo llama, con el dueño de la base.
 */
export async function recordGatewayPaymentIn(
  tx: Db,
  storeId: string,
  provider: PaymentLinkProvider,
  payment: { ref: string; amountCents: number; currency: string },
  target: { attemptId: string | null; orderId: string | null },
): Promise<void> {
  const fromPage = target.attemptId !== null
  const [attempt] = fromPage
    ? await tx
        .select()
        .from(paymentAttempt)
        .where(
          and(
            eq(paymentAttempt.storeId, storeId),
            eq(paymentAttempt.id, target.attemptId!),
            eq(paymentAttempt.provider, provider),
          ),
        )
    : []
  if (fromPage && !attempt) return
  const orderId = attempt?.orderId ?? target.orderId!
  const [order] = await tx
    .select()
    .from(saleOrder)
    .where(and(eq(saleOrder.id, orderId), eq(saleOrder.storeId, storeId)))
    .for("update")
  if (!order) return
  const [already] = await tx
    .select({ id: orderPayment.id })
    .from(orderPayment)
    .where(
      and(
        eq(orderPayment.storeId, storeId),
        eq(orderPayment.provider, provider),
        eq(orderPayment.providerRef, payment.ref),
      ),
    )
  if (already) return
  const { currency } = await storeRow(tx as unknown as Db, storeId)
  // El link por lo que falta (decisión 25): de un pedido que ya sale, por lo que todavía debe.
  const rest =
    (order.state === "to_ship" || order.state === "on_the_way") &&
    order.linkCents !== null &&
    payment.amountCents === order.linkCents &&
    (await balanceIn(tx as unknown as Db, order)).dueCents >= order.linkCents
  const waiting = order.state === "to_pay" || order.state === "to_confirm" || rest
  // Por pagar, el link es por su total o, al recibir con adelanto, por lo que adelanta.
  const matches =
    (!attempt ||
      (attempt.amountCents === payment.amountCents && attempt.currency === payment.currency)) &&
    payment.currency === currency &&
    payment.amountCents === (rest ? order.linkCents : advanceDue(order))
  const note = !waiting
    ? // Con el pago en partes, «ya sale» no quiere decir «ya pagó todo»: se dice solo lo cierto.
      `Llegó por el pago en línea cuando el pedido ${order.state === "cancelled" ? "ya estaba anulado" : "ya no estaba por pagar"}: revisa si hay que devolverlo`
    : !matches
      ? `El monto pagado en línea (${formatMoney(payment.amountCents, /^[A-Z]{3}$/.test(payment.currency) ? payment.currency : currency)}) no coincide con el total`
      : null
  const now = new Date()
  const db = tx as unknown as Db
  const method = await methodFor(db, storeId, order, "link")
  if (attempt)
    await tx
      .update(paymentAttempt)
      .set({ status: "paid", updatedAt: now })
      .where(eq(paymentAttempt.id, attempt.id))
  if (waiting && matches) {
    await tx.insert(orderPayment).values({
      storeId,
      orderId,
      kind: "link",
      status: "confirmed",
      amountCents: payment.amountCents,
      ...method,
      provider: provider,
      providerRef: payment.ref,
      reviewedAt: now,
    })
    // Lo que falta de un pedido que ya sale: su stock ya se descontó y sigue donde estaba.
    const stockOk = rest ? true : await trySale(db, order, LINK_ACTOR)
    if (!rest) await setState(db, order, "to_ship")
    const after = await balanceIn(db, order)
    await logEvent(db, storeId, orderId, null, "payment_link", {
      amountCents: payment.amountCents,
      provider: provider,
      ...(rest ? { rest: true } : {}),
      ...(stockOk ? {} : { stockPending: true }),
    })
    await notifyCustomer(db, order, null, currency, "payment_confirmed", {
      paidCents: payment.amountCents,
      dueCents: after.dueCents,
    })
    return
  }
  // No coincide: lo mira una persona. El dinero ya llegó, así que nunca se descarta.
  await tx.insert(orderPayment).values({
    storeId,
    orderId,
    kind: "link",
    status: "to_confirm",
    amountCents: payment.amountCents,
    ...method,
    provider: provider,
    providerRef: payment.ref,
    note,
  })
  if (order.state === "to_pay") await setState(db, order, "to_confirm")
  await logEvent(db, storeId, orderId, null, "payment_link", {
    amountCents: payment.amountCents,
    provider: provider,
    reviewNote: note,
  })
  return
}

/**
 * «Pagar ahora» en «Probar como clienta» (la vitrina de la prueba): el pago de un pedido de prueba,
 * como si el link de pago lo hubiera aprobado. No se cobra nada ni se mueve el stock (`trySale` no
 * toca un pedido de prueba), y no avisa ni cuenta en Reportes, Argos ni el uso: el pedido es `test`.
 * El cobro de verdad por la vitrina llega con su propia entrega.
 */
export async function payTestOrderIn(
  tx: Db,
  storeId: string,
  actorUserId: string,
  orderId: string,
  /** El medio de la tienda con que paga en la prueba: su nombre y su tipo. */
  method: { name: string; typeCode: PaymentTypeCode },
) {
  uuidOr404(orderId)
  const order = await lockOrder(tx, storeId, orderId)
  if (!order.test) throw new StoreError(409, "NOT_A_TEST", "Así solo se paga un pedido de prueba")
  if (order.state !== "to_pay") throw stateError(order)
  if (order.priceExpiresAt && order.priceExpiresAt.getTime() <= Date.now())
    throw new StoreError(
      409,
      "PRICE_EXPIRED",
      "Lo acordado venció: el pedido vuelve a su precio. Pídele a Sofi que lo cotice de nuevo.",
    )
  // Un pago por el link solo lo anota el aviso del proveedor (0005): el de prueba lo anota quien
  // prueba, ya revisado por ella, con el nombre y el tipo del medio que eligió.
  await tx.insert(orderPayment).values({
    storeId,
    orderId,
    kind: "proof",
    status: "confirmed",
    // Lo que falta: si pagó una parte antes, solo el resto.
    amountCents: (await balanceIn(tx, order)).dueCents,
    methodName: `${method.name} (prueba)`.slice(0, 80),
    methodType: method.typeCode,
    note: "Pago de prueba: no se cobró",
    createdBy: actorUserId,
    reviewedBy: actorUserId,
    reviewedAt: new Date(),
  })
  await trySale(tx, order, actorUserId)
  await setState(tx, order, "to_ship")
  await logEvent(tx, storeId, orderId, actorUserId, "payment_confirmed", {
    amountCents: order.totalCents,
    test: true,
  })
  return { number: order.code, totalCents: order.totalCents }
}
