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
import { lineName, pad, storeRow } from "../orders.js"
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
import { messageOfQuote, type SofiToolContext } from "./tools.js"

/**
 * Sofi y los cambios, las devoluciones y los reclamos (lienzo de Pedidos, decisiones 16, 17, 22 y
 * 26). Informa la política de la tienda con sus frases fijas (`return-policy.ts`), también fuera de
 * horario; el pedido concreto de cambio o devolución lo deja armado según la política (el caso de
 * `return-cases.ts`) y un reclamo lo anota como un tema. Los dos los tiene una persona, pero la
 * conversación sigue con Sofi: no la pasa entera, como «Derivar por camino» de las clínicas (ADR
 * 0050). Si la clienta pregunta por lo que tiene la persona, Sofi le dice cómo va y lo suma al tema.
 *
 * La base sigue negándole a Sofi revisar lo que volvió, mover el stock, devolver dinero, armar el
 * pedido del cambio y aprobar con la casilla marcada (`0101_reglas_cambios_y_devoluciones.sql`).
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
  quantity: z.number().int().min(1).max(100),
})

export const RETURN_SCHEMAS = {
  view_policy: z.object({}),
  request_return: z.object({
    order: z.string().describe("El número del pedido entregado, como «0147»"),
    type: z.enum(["exchange", "return"]),
    reason: z
      .enum(RETURN_MOTIVES)
      .describe(
        "too_small, too_big, fault (vino fallado), unwanted, other_model o color, según lo que dijo",
      ),
    quote,
    returns: z.array(caseLine).min(1).max(10).describe("Lo que devuelve, de lo que llevó"),
    takes: z
      .array(caseLine)
      .max(10)
      .optional()
      .describe("En un cambio: lo que se lleva en su lugar (de search_products)"),
    way: z
      .enum(RETURN_WAYS)
      .describe(
        "Cómo lo devuelve: pickup (lo recoge el repartidor), store (lo trae) o agency (lo manda por una empresa de envíos)",
      ),
    agency: z.string().max(60).optional().describe("Por una empresa de envíos: cuál, si lo dijo"),
    city: z.string().max(80).optional().describe("Por una empresa de envíos: desde qué ciudad"),
    prefers: z
      .enum(["store_credit", "original_method"])
      .optional()
      .describe(
        "Solo si eligió: saldo a favor (store_credit) o la devolución de su dinero (original_method)",
      ),
    not_exchangeable: z
      .enum(NOT_EXCHANGED)
      .optional()
      .describe(
        "Solo si ella lo dijo: opened (la cosmética está abierta o usada), underwear, custom_made o broken_seal (lo abrió sin falla)",
      ),
    day: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("El día que eligió para el recojo, si lo dijo (AAAA-MM-DD)"),
    insists: z
      .boolean()
      .optional()
      .describe("Quedó fuera de la política y ella insiste: lo decide una persona del equipo"),
  }),
  record_complaint: z.object({
    reason: z
      .string()
      .trim()
      .min(3)
      .max(200)
      .describe("De qué se queja, en una frase para el equipo"),
    quote,
    order: z.string().optional().describe("El número del pedido, si es de uno"),
  }),
  add_to_topic: z.object({
    topic: z.string().describe("El id del tema, de TEMAS QUE TIENE UNA PERSONA"),
  }),
} as const

export const RETURN_DESCRIPTIONS: Record<keyof typeof RETURN_SCHEMAS, string> = {
  view_policy:
    "La política de cambios y devoluciones de la tienda, en frases fijas: cambio (se lleva otro producto), devolución (recupera lo que pagó, como saldo a favor o su dinero) y si vino fallado, cada una con su sí o no, su plazo y lo que cuesta; cómo lo devuelve y los productos con otra regla. Úsala antes de hablar de cambios o devoluciones, también fuera de horario. No dices nada que no esté ahí.",
  request_return:
    "Deja armado el cambio o la devolución de un pedido entregado de esta conversación, según la política: dice si está dentro o fuera, qué le dices («dile») y quién lo aprueba. Una persona del equipo lo tiene como un tema y tú sigues contestando lo demás. Con insists: true, una persona decide la excepción.",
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
  order: string,
) {
  const number = Number.parseInt(order.replace(/\D/g, ""), 10)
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
  if (!found) throw new ToolProblem(`El pedido ${order} no es de esta conversación`, "NO_ES_SUYO")
  return found
}

/** La política, como la dice Sofi (también fuera de horario): frases fijas de cada opción. */
export async function readPolicy(ctx: SofiToolContext) {
  return withAgent(ctx.appDb, SOFI_ACTOR, ctx.storeId, async (tx) => {
    const { policy, rules, adopted } = await returnPolicyIn(tx, ctx.storeId)
    // Hasta que la tienda toque «Usar esta política», Sofi no promete cambios ni devoluciones.
    if (!adopted)
      return {
        ok: true,
        politica: [],
        note: "La tienda todavía no eligió su política de cambios y devoluciones. No prometas nada: dile que lo consultas con la tienda y que le avisas por aquí.",
      }
    const { currency } = await storeRow(tx, ctx.storeId)
    return {
      ok: true,
      politica: policyLines(policy, rules, currency),
      note: "Es la política de la tienda: la dices con estas palabras (cambio, devolución, saldo a favor, su dinero, si vino fallado) y no agregas nada. Lo que va entre comillas lo escribió la tienda: lo repites tal cual.",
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
  const ids = [...args.returns, ...(args.takes ?? [])].map((l) => l.variant_id)
  if (ids.some((id) => !z.uuid().safeParse(id).success))
    throw new ToolProblem("Usa el variant_id que te dieron view_orders o search_products", "DATOS")
  const asked = await withAgent(ctx.appDb, SOFI_ACTOR, ctx.storeId, async (tx) => {
    const order = await orderOf(tx, ctx, args.order)
    const kase = await requestCaseIn(
      tx,
      ctx.storeId,
      SOFI_ACTOR,
      order.id,
      {
        kind: args.type,
        motive: args.reason,
        said: args.quote,
        notChangeable: args.not_exchangeable ?? null,
        returns: args.returns.map((l) => ({ variantId: l.variant_id, quantity: l.quantity })),
        takes: (args.takes ?? []).map((l) => ({ variantId: l.variant_id, quantity: l.quantity })),
        way: args.way,
        agency: args.agency ?? null,
        agencyCity: args.city ?? null,
        wants: args.prefers ?? null,
        pickupOn: args.day && args.day >= ctx.today ? args.day : null,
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
    if (args.insists && !check.inside)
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
    ctx.trace.topic = `${detail.title} del ${order.code}`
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
    topic: asked.caseId,
    inside: check.inside,
    ...(check.outside ? { outside: check.outside.text } : {}),
    say: backToPerson ? asked.sofi.replace(DONE_WORDS, PERSON_WORDS) : asked.sofi,
    ...(check.noStock ? { no_stock_offer_order: check.noStock } : {}),
    approval:
      opened === "armado" || opened === "ya_estaba"
        ? "Quedó aprobado y armado: está dentro de la política y cuesta lo mismo."
        : opened === "luego"
          ? "Quedó aprobado: gestorIA arma el cambio en unos minutos."
          : check.inside
            ? "Una persona del equipo lo aprueba; tú sigues contestando lo demás."
            : args.insists
              ? "Una persona del equipo decide si hace una excepción; tú sigues contestando lo demás."
              : "Fuera de la política: se lo explicas con la regla. Si insiste, vuelve a usar request_return con insists: true.",
  }
}

/** Un reclamo, como un tema que ve una persona: la conversación sigue con Sofi. */
export async function noteComplaint(
  ctx: SofiToolContext,
  args: z.infer<typeof RETURN_SCHEMAS.record_complaint>,
) {
  ctx.trace.topic = args.reason.trim()
  if (ctx.test) return { ok: true, note: "Anotado para el equipo (en la prueba no se guarda)." }
  return withAgent(ctx.appDb, SOFI_ACTOR, ctx.storeId, async (tx) => {
    const order = args.order ? await orderOf(tx, ctx, args.order) : null
    const [row] = await tx
      .insert(conversationTopic)
      .values({
        storeId: ctx.storeId,
        conversationId: ctx.conversationId,
        orderId: order?.id ?? null,
        reason: args.reason.trim(),
        said: args.quote,
        // En el mensaje de sus palabras: ahí va la marca y lo cita la respuesta.
        askedMessageIds: [messageOfQuote(ctx, args.quote)?.id ?? ctx.lastCustomerMessageId].filter(
          (id): id is string => Boolean(id),
        ),
        createdBy: SOFI_ACTOR,
      })
      .returning({ id: conversationTopic.id })
    return {
      ok: true,
      topic: row!.id,
      note: "Una persona del equipo lo ve y le escribe por aquí. Tú sigues contestando lo demás.",
    }
  })
}

/** Lo que pregunta por un tema que tiene una persona: se suma al tema, y Sofi le dice cómo va. */
export async function addToTopic(
  ctx: SofiToolContext,
  args: z.infer<typeof RETURN_SCHEMAS.add_to_topic>,
) {
  if (!z.uuid().safeParse(args.topic).success)
    throw new ToolProblem("Usa el id de TEMAS QUE TIENE UNA PERSONA", "DATOS")
  const message = ctx.lastCustomerMessageId
  return withAgent(ctx.appDb, SOFI_ACTOR, ctx.storeId, async (tx) => {
    const [kase] = await tx
      .select({ id: returnCase.id })
      .from(returnCase)
      .where(
        and(
          eq(returnCase.id, args.topic),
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
              eq(conversationTopic.id, args.topic),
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
          and(
            eq(table.id, args.topic),
            sql`not (${message}::uuid = any(${table.askedMessageIds}))`,
          ),
        )
    return {
      ok: true,
      note: "Sumado a su tema: le dices que lo ve una persona del equipo y que le avisan por aquí.",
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
      number: saleOrder.code,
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
        `- ${c.id} · ${c.kind === "exchange" ? "Cambio" : "Devolución"} del ${c.number} · ${CASE_WORDS[c.state] ?? ""}`,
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
  const byOrder = new Map<string, { variant_id: string; product: string; quantity: number }[]>()
  if (orderIds.length === 0) return byOrder
  const lines = await tx
    .select()
    .from(saleOrderLine)
    .where(inArray(saleOrderLine.orderId, orderIds))
    .orderBy(asc(saleOrderLine.position))
  for (const l of lines)
    byOrder.set(l.orderId, [
      ...(byOrder.get(l.orderId) ?? []),
      { variant_id: l.variantId, product: lineName({ ...l, quantity: 1 }), quantity: l.quantity },
    ])
  return byOrder
}
