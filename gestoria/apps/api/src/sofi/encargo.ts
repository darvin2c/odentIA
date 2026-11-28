import {
  type ArgosAction,
  type ArgosBriefState,
  type ArgosOffer,
  argosBrief,
  type Db,
  product,
  store,
} from "@gestoria/db"
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm"
import { DEFAULT_TIME_ZONE, isTimeZone, momentWords } from "../hora.js"
import { measureLabelOf } from "../perfil.js"
import { paidAfterBriefSql } from "./campanas-dinero.js"
import { moneyText } from "./herramientas.js"

/**
 * El encargo de Argos a Sofi (lienzo «Clientas bien perfiladas y Argos que hace el marketing solo»;
 * ADR 0240). Argos decide la campaña con cuentas fijas y se la encarga a Sofi: para quién, por qué
 * salió (con su dato), qué ofrecer dentro del margen, el plazo y lo que no debe hacer. Desde que
 * ella responde, Sofi conversa y vende como siempre, con sus herramientas, siguiendo el encargo.
 *
 * - El encargo es de la tienda, no de la clienta: va en el mensaje de sistema. Lo que escribe ella
 *   sigue siendo mensaje del cliente.
 * - La clienta nunca habla con Argos: le responde a Sofi. Ningún texto para ella nombra a Argos,
 *   la campaña ni el motivo con sus datos internos.
 * - Sofi lee los encargos y no los cambia (`0070_reglas_argos_hace_el_marketing.sql`); el pedido
 *   que arma en la conversación del encargo lleva su `argos_brief_id`.
 * - Cuando ella paga un pedido en esa conversación después del mensaje, el encargo ya no le manda
 *   a Sofi (y la vuelta lo cierra): lo que venda después es una venta como cualquiera.
 * - Lo que Sofi cotiza del producto del encargo no baja de su `floorCents` (`herramientas.ts`).
 */

/**
 * El nombre de cada campaña, como lo ve la tienda (y la línea de arriba del chat). «Lo nuevo» lleva
 * la medida de la tienda: `campaignTitle`.
 */
export const CAMPAIGN_TITLES: Record<ArgosAction, string> = {
  carrito: "Carrito sin pagar",
  combina: "Lo que combina, después de la entrega",
  recompra: "Recompra de lo que se acaba",
  cumpleanos: "Cumpleaños",
  vip: "Adelanto para VIP",
  recuperar: "Recuperar en riesgo",
  despertar: "Despertar a las dormidas",
  nuevo: "Lo nuevo, en su talla",
  liquidacion: "Liquidación, a las que buscan precio",
}

/** El nombre de la campaña con la medida de la tienda («Lo nuevo, en su tono»). */
export function campaignTitle(action: ArgosAction, measureLabel?: string | null): string {
  const label = measureLabel?.trim()
  if (action === "nuevo" && label) return `Lo nuevo, en su ${label.toLowerCase()}`
  return CAMPAIGN_TITLES[action]
}

/** El nombre de la campaña en la tienda: solo «Lo nuevo» mira su catálogo. */
export async function campaignTitleIn(tx: Db, storeId: string, action: ArgosAction) {
  if (action !== "nuevo") return CAMPAIGN_TITLES[action]
  const products = await tx
    .select({ options: product.options })
    .from(product)
    .where(eq(product.storeId, storeId))
    .orderBy(product.createdAt)
  return campaignTitle(action, measureLabelOf(products))
}

/** El encargo vigente de una conversación, con lo que Sofi lee de él. */
export interface OpenBrief {
  id: string
  action: ArgosAction
  title: string
  reason: string
  offer: ArgosOffer
  deadlineAt: Date
  dont: string[]
  /** El bloque «ENCARGO DE LA CAMPAÑA» del mensaje de sistema. */
  text: string
  /** Los importes del encargo (unidad menor): Sofi puede repetirlos (`checkReply`). */
  amounts: number[]
}

/** El texto que Sofi lee del encargo (sin la base: se prueba solo). */
export function briefText(
  brief: Pick<OpenBrief, "title" | "reason" | "offer" | "deadlineAt" | "dont">,
  currency: string,
  timeZone: string,
  now: Date,
): string {
  const money = (cents: number) => moneyText(cents, currency)
  const { offer } = brief
  const price =
    offer.priceCents !== undefined
      ? offer.floorCents !== undefined && offer.floorCents < offer.priceCents
        ? `Su precio de hoy: ${money(offer.priceCents)}. Lo más bajo que puedes dejarlo: ${money(offer.floorCents)}; solo si duda o pide rebaja, una sola vez y con el plazo, y nunca lo llames «mínimo».`
        : `Su precio de hoy: ${money(offer.priceCents)}, sin rebaja.`
      : null
  return [
    "ENCARGO DE LA CAMPAÑA (lo decidió la tienda para esta clienta; es para ti, no se lo cuentas):",
    `- Campaña: ${brief.title}.`,
    `- Por qué le escribes (solo para ti; no se lo dices con estas palabras): ${brief.reason.trim()}.`,
    `- Qué ofrecer: ${offer.text.trim()}`,
    ...(price ? [`  ${price}`] : []),
    ...(offer.freeDelivery
      ? ["  Envío gratis en esta compra (lo pone la tienda): cotiza con envio_cobrado 0."]
      : []),
    `- Plazo: hasta ${momentWords(timeZone, brief.deadlineAt, now)}. Después ya no vale.`,
    "- Lo que no debes hacer:",
    ...(brief.dont.length ? brief.dont.map((d) => `  · ${d.trim()}`) : ["  (nada más)"]),
  ].join("\n")
}

/**
 * El encargo vigente de una conversación: el último ya escrito (su primer mensaje quedó en ella),
 * cuyo plazo no venció y sin un pedido pagado en ella después del mensaje. Null si no hay. Lo lee
 * Sofi, sin cambiarlo.
 */
export async function openBriefIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  now: Date,
): Promise<OpenBrief | null> {
  const [row] = await tx
    .select()
    .from(argosBrief)
    .where(
      and(
        eq(argosBrief.storeId, storeId),
        eq(argosBrief.conversationId, conversationId),
        eq(argosBrief.state, "escrito"),
        gt(argosBrief.deadlineAt, now),
      ),
    )
    .orderBy(desc(argosBrief.createdAt))
    .limit(1)
  if (!row) return null
  const [paid] = await tx.execute<{ id: string }>(
    sql`select b.id from argos_brief b where b.id = ${row.id} and ${paidAfterBriefSql}`,
  )
  if (paid) return null
  const [shop] = await tx
    .select({ currency: store.currency, timeZone: store.timeZone })
    .from(store)
    .where(eq(store.id, storeId))
  const timeZone = shop && isTimeZone(shop.timeZone) ? shop.timeZone : DEFAULT_TIME_ZONE
  const title = await campaignTitleIn(tx, storeId, row.action)
  const brief = {
    id: row.id,
    action: row.action,
    title,
    reason: row.reason,
    offer: row.offer,
    deadlineAt: row.deadlineAt,
    dont: row.dont,
  }
  return {
    ...brief,
    text: briefText(brief, shop!.currency, timeZone, now),
    amounts: [row.offer.priceCents, row.offer.floorCents].filter(
      (cents): cents is number => typeof cents === "number",
    ),
  }
}

/** Los estados en que el primer mensaje de la campaña quedó en la conversación. */
const WRITTEN: ArgosBriefState[] = ["escrito", "cerrado"]

/** Lo que ve el equipo arriba del chat: «Sofi le escribe por la campaña «…» · porque…». */
export interface BriefLine {
  action: ArgosAction
  title: string
  reason: string
  offer: string
  deadlineAt: string
  state: ArgosBriefState
}

/** El encargo más reciente de una conversación que ya se escribió en ella, o null. */
export async function briefLineIn(
  tx: Db,
  storeId: string,
  conversationId: string,
): Promise<BriefLine | null> {
  const [row] = await tx
    .select({
      action: argosBrief.action,
      reason: argosBrief.reason,
      offer: argosBrief.offer,
      deadlineAt: argosBrief.deadlineAt,
      state: argosBrief.state,
    })
    .from(argosBrief)
    .where(
      and(
        eq(argosBrief.storeId, storeId),
        eq(argosBrief.conversationId, conversationId),
        inArray(argosBrief.state, WRITTEN),
      ),
    )
    .orderBy(desc(argosBrief.createdAt))
    .limit(1)
  if (!row) return null
  return {
    action: row.action,
    title: await campaignTitleIn(tx, storeId, row.action),
    reason: row.reason,
    offer: row.offer.text,
    deadlineAt: row.deadlineAt.toISOString(),
    state: row.state,
  }
}
