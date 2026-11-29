import {
  accountCopy,
  type Db,
  FIT_MOTIVES,
  type FitMotive,
  type FitOutcome,
  product,
  productFitNote,
  type ReturnMotive,
} from "@gestoria/db"
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { MOTIVE_NAMES } from "./return-policy.js"
import { inStore, StoreError } from "./stores.js"

/**
 * «Lo que aprende gestorIA» (lienzo de Pedidos, tablero 10): cuenta los motivos de los cambios y
 * las devoluciones. Reportes muestra la tasa de cada producto con sus motivos y, si un producto
 * vuelve seguido porque le queda chico o grande, gestorIA lo propone en Configuración › Sofi › «Lo
 * que aprendió»: «¿Que Sofi lo diga al ofrecerlo?». Nada se agrega solo (ADR 0234): lo aprueba una
 * persona (`configuracion`) y Sofi dice una frase fija de aquí (`FIT_WORDS`), nunca una que escriba
 * la tienda. La propuesta no se guarda: se calcula; lo decidido queda en `product_fit_note`.
 *
 * Cómo se cuenta:
 * - Lo entregado: las unidades de los pedidos entregados en el periodo (su último «Entregado»), sin
 *   los de prueba ni los pedidos de un cambio, que no son otra venta (`deliveredSince`).
 * - Reportes: de eso entregado, las unidades que se pidió cambiar o devolver hasta hoy
 *   (`return_case.returns` de esos mismos pedidos), por su motivo, sin los casos que no se hicieron
 *   («No se hizo»). Lo que vuelve sale de lo que se entregó: la tasa nunca pasa de 100 %.
 * - La propuesta: lo pedido por la talla en los últimos 60 días ÷ lo entregado en esos 60 días, con
 *   los mismos filtros de prueba y de «No se hizo» (`reachesFit`).
 */

const DAY = 86_400_000
/** La propuesta mira los últimos 60 días. */
export const FIT_WINDOW_DAYS = 60
/** Lo menos que tiene que volver por el mismo motivo de talla para proponerlo. */
export const FIT_MIN_RETURNED = 3

/** Lo que dice Sofi al ofrecer un producto con su horma aprobada. Fijo: la tienda no lo escribe. */
export const FIT_WORDS: Record<FitMotive, string> = {
  chica: "Ese modelo calza pequeño: te recomiendo pedir una talla más",
  grande: "Ese modelo calza grande: te recomiendo pedir una talla menos",
}

/**
 * El umbral (fijo y simple): al menos 3 unidades por el mismo motivo de talla y al menos un tercio
 * de lo entregado de ese producto en esos 60 días.
 */
export function reachesFit(returned: number, delivered: number): boolean {
  return returned >= FIT_MIN_RETURNED && returned * 3 >= delivered
}

const n = (value: unknown) => Number(value ?? 0)
const percentOf = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : null

/**
 * El pedido `o` cuenta como entregado desde `since`: entregado (su último «Entregado»), de verdad (no
 * de prueba) y no el de un cambio. Lo mismo para lo entregado y para lo que volvió de eso.
 */
const deliveredSince = (since: Date) => sql`o.test = false and o.state = 'entregado'
      and o.exchange_of_id is null
      and (select max(e.created_at) from order_event e
        where e.order_id = o.id and e.action = 'entregado') >= ${since.toISOString()}`

/** Las unidades entregadas de cada producto desde `since`. */
async function deliveredIn(tx: Db, storeId: string, since: Date) {
  const rows = await tx.execute<{ product_id: string; units: string }>(sql`
    select l.product_id, sum(l.quantity) as units
    from sale_order o join sale_order_line l on l.order_id = o.id
    where o.store_id = ${storeId} and ${deliveredSince(since)}
    group by l.product_id`)
  return new Map([...rows].map((r) => [r.product_id, n(r.units)]))
}

/**
 * Las unidades que se pidió cambiar o devolver de cada producto, por motivo. Con `of: "entregado"`
 * (Reportes), las de los pedidos entregados desde `since`, pedidas cuando sea; con `of: "pedido"` (la
 * propuesta), las de los casos pedidos desde `since`, solo de los motivos de talla y después de la
 * última decisión de ese producto y motivo: lo ya decidido no se vuelve a proponer, y lo que Sofi ya
 * dice, tampoco.
 */
async function returnedIn(tx: Db, storeId: string, since: Date, of: "entregado" | "pedido") {
  const rows = await tx.execute<{
    product_id: string
    name: string
    motive: ReturnMotive
    units: string
  }>(sql`
    select v.product_id, p.name, c.motive, sum((l.line->>'quantity')::int) as units
    from return_case c
    join sale_order o on o.id = c.order_id
    cross join lateral jsonb_array_elements(c.returns) as l(line)
    join product_variant v on v.id = (l.line->>'variantId')::uuid
    join product p on p.id = v.product_id
    where c.store_id = ${storeId} and o.test = false and c.state <> 'rechazado'
      ${
        of === "entregado"
          ? sql`and ${deliveredSince(since)}`
          : sql`and c.created_at >= ${since.toISOString()} and c.motive in ('chica', 'grande')
      and c.created_at > coalesce((select max(coalesce(f.removed_at, f.decided_at))
        from product_fit_note f where f.product_id = v.product_id and f.motive = c.motive), '-infinity')
      and not exists (select 1 from product_fit_note f where f.product_id = v.product_id
        and f.motive = c.motive and f.outcome = 'aprobada' and f.removed_at is null)`
      }
    group by v.product_id, p.name, c.motive`)
  return [...rows].map((r) => ({
    productId: r.product_id,
    name: r.name,
    motive: r.motive,
    units: n(r.units),
  }))
}

/** Lo que gestorIA propone hoy: cada producto y motivo de talla que llegó al umbral. */
export async function fitProposalsIn(tx: Db, storeId: string, now = new Date()) {
  const since = new Date(now.getTime() - FIT_WINDOW_DAYS * DAY)
  const [back, out] = await Promise.all([
    returnedIn(tx, storeId, since, "pedido"),
    deliveredIn(tx, storeId, since),
  ])
  return back
    .map((row) => ({
      ...row,
      motive: row.motive as FitMotive,
      delivered: out.get(row.productId) ?? 0,
    }))
    .filter((row) => reachesFit(row.units, row.delivered))
    .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name))
    .map((row) => ({
      productId: row.productId,
      name: row.name,
      motive: row.motive,
      motiveName: MOTIVE_NAMES[row.motive],
      returned: row.units,
      delivered: row.delivered,
      /** Lo que diría Sofi, tal cual. */
      words: FIT_WORDS[row.motive],
    }))
}

/** Lo que Sofi ya dice de la horma de cada producto: lo aprobado, con quién y cuándo. */
export async function fitNotesIn(tx: Db, storeId: string) {
  const rows = await tx
    .select({
      id: productFitNote.id,
      productId: productFitNote.productId,
      name: product.name,
      motive: productFitNote.motive,
      decidedBy: accountCopy.name,
      decidedAt: productFitNote.decidedAt,
    })
    .from(productFitNote)
    .innerJoin(product, eq(product.id, productFitNote.productId))
    .leftJoin(accountCopy, eq(accountCopy.userId, productFitNote.decidedBy))
    .where(
      and(
        eq(productFitNote.storeId, storeId),
        eq(productFitNote.outcome, "aprobada"),
        isNull(productFitNote.removedAt),
      ),
    )
    .orderBy(asc(product.name))
  return rows.map((row) => ({ ...row, words: FIT_WORDS[row.motive] }))
}

/**
 * Cambios y devoluciones de Reportes desde `since`: de lo entregado en el periodo, cuánto se pidió
 * cambiar o devolver (la tasa), por qué y los productos que más vuelven, cada uno con sus motivos y
 * lo que gestorIA propone o Sofi ya dice de su horma.
 */
export async function returnsReportIn(tx: Db, storeId: string, since: Date, now = new Date()) {
  const [back, out, proposals, notes] = await Promise.all([
    returnedIn(tx, storeId, since, "entregado"),
    deliveredIn(tx, storeId, since),
    fitProposalsIn(tx, storeId, now),
    fitNotesIn(tx, storeId),
  ])
  const delivered = [...out.values()].reduce((sum, units) => sum + units, 0)
  const returned = back.reduce((sum, row) => sum + row.units, 0)
  const motives = (rows: typeof back) =>
    [...Map.groupBy(rows, (row) => row.motive)]
      .map(([motive, of]) => ({
        motive,
        name: MOTIVE_NAMES[motive],
        units: of.reduce((sum, row) => sum + row.units, 0),
      }))
      .sort((a, b) => b.units - a.units || a.name.localeCompare(b.name))
  const products = [...Map.groupBy(back, (row) => row.productId)]
    .map(([productId, rows]) => {
      const units = rows.reduce((sum, row) => sum + row.units, 0)
      const sent = out.get(productId) ?? 0
      const proposal = proposals.find((p) => p.productId === productId)
      const note = notes.find((p) => p.productId === productId)
      return {
        productId,
        name: rows[0]!.name,
        delivered: sent,
        returned: units,
        /** Null si no se entregó nada de ese producto en el periodo. */
        percent: percentOf(units, sent),
        motives: motives(rows),
        // Lo que gestorIA propone (se decide en «Lo que aprendió») o lo que Sofi ya dice.
        fit: proposal
          ? { state: "propuesta" as const, words: proposal.words }
          : note
            ? { state: "aprobada" as const, words: note.words }
            : null,
      }
    })
    .sort((a, b) => b.returned - a.returned || a.name.localeCompare(b.name))
    .slice(0, 8)
  return {
    delivered,
    returned,
    percent: percentOf(returned, delivered),
    motives: motives(back),
    products,
  }
}

/* ----------------------------------------------------------- lo que decide una persona */

export const fitInput = z.object({ productId: z.uuid(), motive: z.enum(FIT_MOTIVES) })

/**
 * «Que Sofi lo diga» o «Quitar» en «Lo que aprendió»: queda a nombre de quien lo decide, con lo que
 * se contó entonces. Un producto dice una sola horma: aprobar la otra deja de decir la de antes.
 */
export async function decideFit(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof fitInput>,
  outcome: FitOutcome,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const proposal = (await fitProposalsIn(tx, storeId, now)).find(
      (p) => p.productId === input.productId && p.motive === input.motive,
    )
    if (!proposal) throw new StoreError(409, "FIT_DECIDED", "Eso ya se decidió o ya no se propone")
    if (outcome === "aprobada")
      await tx
        .update(productFitNote)
        .set({ removedBy: person.userId, removedAt: sql`now()` })
        .where(
          and(
            eq(productFitNote.storeId, storeId),
            eq(productFitNote.productId, input.productId),
            eq(productFitNote.outcome, "aprobada"),
            isNull(productFitNote.removedAt),
          ),
        )
    const [row] = await tx
      .insert(productFitNote)
      .values({
        storeId,
        productId: input.productId,
        motive: input.motive,
        outcome,
        returned: proposal.returned,
        delivered: proposal.delivered,
        decidedBy: person.userId,
      })
      .returning({ id: productFitNote.id })
    return { id: row!.id }
  })
}

/** «Dejar de decirlo» en «Lo que sabe»: Sofi deja de decir la horma de ese producto. */
export async function stopFit(appDb: Db, person: Person, storeId: string, noteId: string) {
  const gone = () => new StoreError(404, "NOT_FOUND", "Sofi ya no lo dice")
  if (!z.uuid().safeParse(noteId).success) throw gone()
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const [row] = await tx
      .update(productFitNote)
      .set({ removedBy: person.userId, removedAt: sql`now()` })
      .where(
        and(
          eq(productFitNote.id, noteId),
          eq(productFitNote.storeId, storeId),
          eq(productFitNote.outcome, "aprobada"),
          isNull(productFitNote.removedAt),
        ),
      )
      .returning({ id: productFitNote.id })
    if (!row) throw gone()
  })
}

/* ----------------------------------------------------------------------- lo que lee Sofi */

/** La frase de la horma de cada producto, solo lo aprobado: Sofi no se la inventa. */
export async function fitWordsIn(
  tx: Db,
  storeId: string,
  productIds: string[],
): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map()
  const rows = await tx
    .select({ productId: productFitNote.productId, motive: productFitNote.motive })
    .from(productFitNote)
    .where(
      and(
        eq(productFitNote.storeId, storeId),
        inArray(productFitNote.productId, productIds),
        eq(productFitNote.outcome, "aprobada"),
        isNull(productFitNote.removedAt),
      ),
    )
  return new Map(rows.map((row) => [row.productId, FIT_WORDS[row.motive]]))
}
