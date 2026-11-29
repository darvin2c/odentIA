import {
  conversationTopic,
  type Db,
  NOT_EXCHANGED,
  RETURN_MOTIVES,
  RETURN_WAYS,
  returnCase,
  saleOrder,
  saleOrderLine,
} from "@gestoria/db"
import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm"
import { z } from "zod"
import { SOFI_ACTOR, withAgent } from "../agent.js"
import { lineName, pad } from "../orders.js"
import {
  type AgentExchange,
  agentApproveIn,
  caseDetailIn,
  openAgentExchangeIn,
  requestCaseIn,
  returnPolicyIn,
} from "../return-cases.js"
import { DONE_WORDS, PERSON_WORDS, policyLines } from "../return-policy.js"
import { ToolProblem } from "./tool-problem.js"
// Solo el tipo: herramientas.ts importa este archivo, y un ciclo de módulos dejaría sus esquemas sin
// cargar al arrancar.
import type { SofiToolContext } from "./tools.js"

/**
 * Sofi y los cambios, las devoluciones y los reclamos (lienzo de Pedidos, decisiones 16, 17, 22 y
 * 26). Informa la política de la tienda con sus frases fijas (`return-policy.ts`), también fuera de
 * horario; el pedido concreto de cambio o devolución lo deja armado según la política (el caso de
 * `return-cases.ts`) y un reclamo lo anota como un tema. Los dos los tiene una persona, pero la
 * conversación sigue con Sofi: no la pasa entera, como «Derivar por camino» de las clínicas (ADR
 * 0050). Si la clienta pregunta por lo que tiene la persona, Sofi le dice cómo va y lo suma al tema.
 *
 * La base sigue negándole a Sofi revisar lo que volvió, mover el stock, devolver dinero, armar el
 * pedido del cambio y aprobar con la casilla marcada (`0092_reglas_cambios_y_devoluciones.sql`).
 */

const quote = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .describe("Sus palabras, copiadas tal cual de su mensaje en esta conversación")

const caseLine = z.object({
  variant_id: z
    .string()
    .describe(
      "El variant_id: de view_orders (lo que vuelve) o de search_products (lo que se lleva)",
    ),
  cantidad: z.number().int().min(1).max(100),
})

export const RETURN_SCHEMAS = {
  view_policy: z.object({}),
  request_return: z.object({
    pedido: z.string().describe("El número del pedido entregado, como «0147»"),
    tipo: z.enum(["exchange", "return"]),
    motivo: z
      .enum(RETURN_MOTIVES)
      .describe(
        "chica, grande, falla (vino fallado), no_quiere, otro_modelo o color, según lo que dijo",
      ),
    cita: quote,
    vuelve: z.array(caseLine).min(1).max(10).describe("Lo que devuelve, de lo que llevó"),
    lleva: z
      .array(caseLine)
      .max(10)
      .optional()
      .describe("En un cambio: lo que se lleva en su lugar (de search_products)"),
    como: z
      .enum(RETURN_WAYS)
      .describe("Cómo lo devuelve: pickup (lo recoge el repartidor), store (lo trae) o agency"),
    agencia: z.string().max(60).optional().describe("Por agencia: cuál, si lo dijo"),
    ciudad: z.string().max(80).optional().describe("Por agencia: desde qué ciudad"),
    prefiere: z
      .enum(["store_credit", "original_method"])
      .optional()
      .describe("Solo si eligió: saldo a favor o que le devuelvan por su medio"),
    no_se_cambia: z
      .enum(NOT_EXCHANGED)
      .optional()
      .describe(
        "Solo si ella lo dijo: abierto (la cosmética está abierta o usada), interior, medida o sello (lo abrió sin falla)",
      ),
    dia: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("El día que eligió para el recojo, si lo dijo (AAAA-MM-DD)"),
    insiste: z
      .boolean()
      .optional()
      .describe("Quedó fuera de la política y ella insiste: lo decide una persona del equipo"),
  }),
  record_complaint: z.object({
    motivo: z
      .string()
      .trim()
      .min(3)
      .max(200)
      .describe("De qué se queja, en una frase para el equipo"),
    cita: quote,
    pedido: z.string().optional().describe("El número del pedido, si es de uno"),
  }),
  add_to_topic: z.object({
    tema: z.string().describe("El id del tema, de TEMAS QUE TIENE UNA PERSONA"),
  }),
} as const

export const RETURN_DESCRIPTIONS: Record<keyof typeof RETURN_SCHEMAS, string> = {
  view_policy:
    "La política de cambios y devoluciones de la tienda, en frases fijas: plazos, condiciones, lo que no se cambia, quién paga el envío, cómo vuelve el dinero. Úsala antes de hablar de cambios o devoluciones, también fuera de horario. No dices nada que no esté ahí.",
  request_return:
    "Deja armado el cambio o la devolución de un pedido entregado de esta conversación, según la política: dice si está dentro o fuera, qué le dices («dile») y quién lo aprueba. Una persona del equipo lo tiene como un tema y tú sigues contestando lo demás. Con insiste: true, una persona decide la excepción.",
  record_complaint:
    "Anota un reclamo (vino algo mal, no le llegó, la atendieron mal) como un tema que ve una persona del equipo. No pasa la conversación: sigues contestando lo demás.",
  add_to_topic:
    "Cuando pregunta por un cambio, una devolución o un reclamo que tiene una persona: suma su mensaje al tema y avisa al equipo. Le dices que lo ve una persona del equipo y que le avisan por aquí.",
}

/**
 * Un pedido de esta conversación por su número («0147»); si no es de ella, se lo dice a Sofi. Vive
 * aquí (y no en `herramientas.ts`) para que los dos módulos no se importen en ciclo.
 */
export async function orderOf(
  tx: Db,
  ctx: Pick<SofiToolContext, "storeId" | "conversationId">,
  pedido: string,
) {
  const number = Number.parseInt(pedido.replace(/\D/g, ""), 10)
  const [found] = await tx
    .select()
    .from(saleOrder)
    .where(
      and(
        eq(saleOrder.storeId, ctx.storeId),
        eq(saleOrder.conversationId, ctx.conversationId),
        eq(saleOrder.number, Number.isFinite(number) ? number : -1),
      ),
    )
  if (!found) throw new ToolProblem(`El pedido ${pedido} no es de esta conversación`, "NO_ES_SUYO")
  return found
}

/** La política, como la dice Sofi (también fuera de horario): frases fijas de cada opción. */
export async function readPolicy(ctx: SofiToolContext) {
  return withAgent(ctx.appDb, SOFI_ACTOR, ctx.storeId, async (tx) => {
    const { policy } = await returnPolicyIn(tx, ctx.storeId)
    return {
      ok: true,
      politica: policyLines(policy),
      nota: "Es la política de la tienda: la dices con estas palabras y no agregas nada.",
    }
  })
}

/**
 * El pedido concreto de cambio o devolución: lo deja armado según la política (decisión 17). Con la
 * casilla de Configuración › Sofi marcada (como viene), lo aprueba una persona; desmarcada, Sofi lo
 * aprueba sola solo si está dentro de la política, es un cambio con stock y cuesta lo mismo. Lo que
 * le dice a la clienta es la frase fija de la evaluación.
 */
export async function requestReturn(
  ctx: SofiToolContext,
  args: z.infer<typeof RETURN_SCHEMAS.request_return>,
) {
  if (ctx.test)
    throw new ToolProblem(
      "En «Probar a Sofi» no hay pedidos entregados de verdad: en una conversación real, aquí quedaría armado el cambio para el equipo.",
      "PRUEBA",
    )
  const ids = [...args.vuelve, ...(args.lleva ?? [])].map((l) => l.variant_id)
  if (ids.some((id) => !z.uuid().safeParse(id).success))
    throw new ToolProblem(
      "Usa el variant_id que te dieron view_orders o search_products",
      "DATOS",
    )
  const asked = await withAgent(ctx.appDb, SOFI_ACTOR, ctx.storeId, async (tx) => {
    const order = await orderOf(tx, ctx, args.pedido)
    const kase = await requestCaseIn(
      tx,
      ctx.storeId,
      SOFI_ACTOR,
      order.id,
      {
        kind: args.tipo,
        motive: args.motivo,
        said: args.cita,
        notChangeable: args.no_se_cambia ?? null,
        returns: args.vuelve.map((l) => ({ variantId: l.variant_id, quantity: l.cantidad })),
        takes: (args.lleva ?? []).map((l) => ({ variantId: l.variant_id, quantity: l.cantidad })),
        way: args.como,
        agency: args.agencia ?? null,
        agencyCity: args.ciudad ?? null,
        wants: args.prefiere ?? null,
        pickupOn: args.dia && args.dia >= ctx.today ? args.dia : null,
      },
      { conversationId: ctx.conversationId, now: ctx.now },
    )
    const detail = await caseDetailIn(tx, ctx.storeId, kase.id, null, ctx.now)
    const check = detail.check
    if (!check)
      throw new ToolProblem(
        Object.values(detail.problems ?? {})[0] ?? "Revisa lo que vuelve",
        "DATOS",
      )
    if (args.insiste && !check.inside)
      await tx
        .update(returnCase)
        .set({ insists: true, updatedAt: new Date() })
        .where(eq(returnCase.id, kase.id))
    // Lo que dice ya es el de Sofi sola («¡Listo, ya quedó!»): `detail.sofi` salió con ella.
    const approved =
      check.inside &&
      detail.approver === "sofi" &&
      (await agentApproveIn(tx, ctx.storeId, kase.id, ctx.now))
    for (const cents of [
      check.dueCents,
      check.moneyCents,
      check.shippingCents,
      Math.abs(check.differenceCents),
    ])
      if (cents) ctx.trace.amounts.add(cents)
    ctx.trace.topic = `${detail.title} del ${pad(order.number)}`
    return { caseId: kase.id, check, sofi: detail.sofi ?? "", approved }
  })
  // Lo que aprobó sola se arma en ese momento, del lado del sistema (la base no la deja armarlo):
  // si no se puede, vuelve a una persona y Sofi lo dice así. Lo que no llegue a armarse aquí lo
  // arma la vuelta.
  // Lo que pasó: armado (o ya estaba), a una persona, o «luego» si falló y lo arma la vuelta.
  const opened: AgentExchange | "luego" | null = !asked.approved
    ? null
    : ctx.systemDb
      ? await openAgentExchangeIn(ctx.systemDb, ctx.storeId, asked.caseId, ctx.now).catch(
          (error: unknown) => {
            // Lo arma la vuelta en unos minutos (o lo pasa a una persona): Sofi no se desdice.
            console.error(
              `gestoria-api: no se pudo armar el cambio del caso ${asked.caseId}`,
              error,
            )
            return "luego" as const
          },
        )
      : "luego"
  const { check } = asked
  const backToPerson = opened === "a_persona"
  return {
    ok: true,
    tema: asked.caseId,
    dentro: check.inside,
    ...(check.outside ? { fuera: check.outside.text } : {}),
    dile: backToPerson ? asked.sofi.replace(DONE_WORDS, PERSON_WORDS) : asked.sofi,
    ...(check.noStock ? { sin_stock_ofrece_en_orden: check.noStock } : {}),
    quien_lo_aprueba:
      opened === "armado" || opened === "ya_estaba"
        ? "Quedó aprobado y armado: está dentro de la política y cuesta lo mismo."
        : opened === "luego"
          ? "Quedó aprobado: gestorIA arma el cambio en unos minutos."
          : check.inside
            ? "Una persona del equipo lo aprueba; tú sigues contestando lo demás."
            : args.insiste
              ? "Una persona del equipo decide si hace una excepción; tú sigues contestando lo demás."
              : "Fuera de la política: se lo explicas con la regla. Si insiste, vuelve a usar request_return con insiste: true.",
  }
}

/** Un reclamo, como un tema que ve una persona: la conversación sigue con Sofi. */
export async function noteComplaint(
  ctx: SofiToolContext,
  args: z.infer<typeof RETURN_SCHEMAS.record_complaint>,
) {
  ctx.trace.topic = args.motivo.trim()
  if (ctx.test) return { ok: true, nota: "Anotado para el equipo (en la prueba no se guarda)." }
  return withAgent(ctx.appDb, SOFI_ACTOR, ctx.storeId, async (tx) => {
    const order = args.pedido ? await orderOf(tx, ctx, args.pedido) : null
    const [row] = await tx
      .insert(conversationTopic)
      .values({
        storeId: ctx.storeId,
        conversationId: ctx.conversationId,
        orderId: order?.id ?? null,
        reason: args.motivo.trim(),
        said: args.cita,
        askedMessageIds: ctx.lastCustomerMessageId ? [ctx.lastCustomerMessageId] : [],
        createdBy: SOFI_ACTOR,
      })
      .returning({ id: conversationTopic.id })
    return {
      ok: true,
      tema: row!.id,
      nota: "Una persona del equipo lo ve y le escribe por aquí. Tú sigues contestando lo demás.",
    }
  })
}

/** Lo que pregunta por un tema que tiene una persona: se suma al tema, y Sofi le dice cómo va. */
export async function addToTopic(
  ctx: SofiToolContext,
  args: z.infer<typeof RETURN_SCHEMAS.add_to_topic>,
) {
  if (!z.uuid().safeParse(args.tema).success)
    throw new ToolProblem("Usa el id de TEMAS QUE TIENE UNA PERSONA", "DATOS")
  const message = ctx.lastCustomerMessageId
  return withAgent(ctx.appDb, SOFI_ACTOR, ctx.storeId, async (tx) => {
    const [kase] = await tx
      .select({ id: returnCase.id })
      .from(returnCase)
      .where(
        and(
          eq(returnCase.id, args.tema),
          eq(returnCase.conversationId, ctx.conversationId),
          notInArray(returnCase.state, ["closed", "rejected"]),
        ),
      )
    const [topic] = kase
      ? []
      : await tx
          .select({ id: conversationTopic.id })
          .from(conversationTopic)
          .where(
            and(
              eq(conversationTopic.id, args.tema),
              eq(conversationTopic.conversationId, ctx.conversationId),
              isNull(conversationTopic.closedAt),
            ),
          )
    if (!kase && !topic)
      throw new ToolProblem("Ese tema ya no está abierto: ya lo resolvió una persona", "CERRADO")
    // El mensaje se suma una vez, al caso o al reclamo.
    const table = kase ? returnCase : conversationTopic
    if (message)
      await tx
        .update(table)
        .set({ askedMessageIds: sql`array_append(${table.askedMessageIds}, ${message}::uuid)` })
        .where(
          and(eq(table.id, args.tema), sql`not (${message}::uuid = any(${table.askedMessageIds}))`),
        )
    return {
      ok: true,
      nota: "Sumado a su tema: le dices que lo ve una persona del equipo y que le avisan por aquí.",
    }
  })
}

/**
 * Lo que Sofi lee de los temas que tiene una persona en esta conversación (sus cambios, sus
 * devoluciones y sus reclamos abiertos): el id y cómo va, en palabras fijas. Así responde lo que
 * sabe sin decir nada que no pasó.
 */
export async function topicsFactsIn(
  tx: Db,
  storeId: string,
  conversationId: string,
): Promise<string[]> {
  const cases = await tx
    .select({
      id: returnCase.id,
      kind: returnCase.kind,
      state: returnCase.state,
      number: saleOrder.number,
    })
    .from(returnCase)
    .innerJoin(saleOrder, eq(saleOrder.id, returnCase.orderId))
    .where(
      and(
        eq(returnCase.storeId, storeId),
        eq(returnCase.conversationId, conversationId),
        notInArray(returnCase.state, ["closed", "rejected"]),
      ),
    )
    .orderBy(asc(returnCase.createdAt))
  const topics = await tx
    .select({ id: conversationTopic.id, reason: conversationTopic.reason })
    .from(conversationTopic)
    .where(
      and(
        eq(conversationTopic.storeId, storeId),
        eq(conversationTopic.conversationId, conversationId),
        isNull(conversationTopic.closedAt),
      ),
    )
    .orderBy(asc(conversationTopic.createdAt))
  return [
    ...cases.map(
      (c) =>
        `- ${c.id} · ${c.kind === "exchange" ? "Cambio" : "Devolución"} del ${pad(c.number)} · ${CASE_WORDS[c.state] ?? ""}`,
    ),
    ...topics.map((t) => `- ${t.id} · Reclamo: ${t.reason} · lo ve una persona del equipo`),
  ]
}

/** Cómo va un caso, en palabras que Sofi puede decir: nada que no haya pasado. */
const CASE_WORDS: Partial<Record<(typeof returnCase.$inferSelect)["state"], string>> = {
  requested: "lo tiene una persona del equipo para aprobarlo",
  approved: "aprobado; falta que vuelva el producto",
  received: "ya llegó a la tienda; una persona lo revisa",
  reviewed: "ya se revisó; una persona del equipo le devuelve su dinero",
}

/** Lo que llevó un pedido entregado, para que Sofi diga qué vuelve con su variant_id. */
export async function deliveredLinesIn(tx: Db, orderIds: string[]) {
  const byOrder = new Map<string, { variant_id: string; producto: string; cantidad: number }[]>()
  if (orderIds.length === 0) return byOrder
  const lines = await tx
    .select()
    .from(saleOrderLine)
    .where(inArray(saleOrderLine.orderId, orderIds))
    .orderBy(asc(saleOrderLine.position))
  for (const l of lines)
    byOrder.set(l.orderId, [
      ...(byOrder.get(l.orderId) ?? []),
      { variant_id: l.variantId, producto: lineName({ ...l, quantity: 1 }), cantidad: l.quantity },
    ])
  return byOrder
}
