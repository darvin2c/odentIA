import {
  accountCopy,
  type Db,
  product,
  productVariant,
  STOCK_MOVEMENT_KINDS,
  type StockMovementKind,
  stockMovement,
  store,
} from "@gestoria/db"
import { and, desc, eq, gte, inArray, isNull, like, lt, ne, or, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { can } from "./permissions.js"
import { constraintError, inStore, StoreError } from "./stores.js"
import { addDays, startOfDay } from "./time.js"

/**
 * El stock de cada variante y su kardex (decisión 3 del lienzo B). El saldo no se escribe: cada
 * movimiento lo cambia en la base (`stock_movement_apply`), que anota el saldo y rechaza que
 * quede bajo cero. Aquí están las entradas y los ajustes a mano (con motivo escrito), y las
 * operaciones de los pedidos: dejar fuera lo de sus líneas (al venderse y en cada cambio),
 * devolverlo al anular y recibir lo que vuelve de un cambio después de entregar.
 */

const quantity = z.number().int("Escribe un número entero").max(100_000, "Es demasiado")
/** Lo que cuesta cada unidad: mayor que 0. Si no se sabe, se deja vacío (va al promedio). */
const unitCost = z
  .number()
  .int()
  .min(1, "El costo es mayor que 0; si no lo sabes, déjalo vacío")
  .max(100_000_000, "Es demasiado")
const variantId = z.uuid("Esa variante ya no está")
const reasonText = (example: string) =>
  z
    .string()
    .trim()
    .min(3, `Escribe el motivo (por ejemplo, «${example}»)`)
    .max(300, "Máximo 300 caracteres")

/**
 * El formulario rápido del kardex (lienzo del kardex, decisión 4): una compra, un ajuste por conteo o
 * una corrección de costo, de una o de todas las variantes de un producto a la vez. Sin costo, una
 * compra entra al costo promedio de ese momento (decisión 8).
 */
export const movementInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("entry"),
    lines: z
      .array(
        z.object({
          variantId,
          quantity: quantity.min(1, "Escribe cuántas entran"),
          unitCostCents: unitCost.nullable().default(null),
        }),
      )
      .min(1, "Escribe cuántas entran")
      .max(500),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    kind: z.literal("adjustment"),
    /** Cuántas hay de verdad, contadas: el ajuste es la diferencia con el saldo. */
    lines: z
      .array(z.object({ variantId, counted: quantity.min(0, "No puede ser menos de 0") }))
      .min(1)
      .max(500),
    reason: reasonText("par dañado"),
  }),
  z.object({
    kind: z.literal("cost_correction"),
    /** Lo que cuesta de verdad cada unidad que hay ahora (decisión 5). */
    lines: z
      .array(z.object({ variantId, unitCostCents: unitCost }))
      .min(1)
      .max(500),
    reason: reasonText("escribí mal la compra"),
  }),
])

/** Corre `fn` y convierte lo que rechaza la base (no alcanza, variante quitada) en un error que se entiende. */
async function stockGuard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    throw constraintError(error) ?? error
  }
}

/** La variante de la tienda; con `lock`, tomada hasta terminar (para mover su stock). */
async function variantIn(tx: Db, storeId: string, variantId: string, lock = false) {
  if (!z.uuid().safeParse(variantId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa variante ya no está")
  const query = tx
    .select({
      id: productVariant.id,
      stock: productVariant.stock,
      costCents: productVariant.costCents,
      removedAt: productVariant.removedAt,
    })
    .from(productVariant)
    .where(and(eq(productVariant.id, variantId), eq(productVariant.storeId, storeId)))
  const [row] = await (lock ? query.for("update") : query)
  if (!row) throw new StoreError(404, "NOT_FOUND", "Esa variante ya no está")
  return row
}

/**
 * Lo que entra, se cuenta o se corrige en las variantes de un producto: el Dueño o el
 * Administrador. El costo es de quien puede ver costos. Las variantes que no cambian nada no se
 * anotan; si ninguna cambia, se dice.
 */
export async function addMovements(
  appDb: Db,
  person: Person,
  storeId: string,
  productId: string,
  input: z.infer<typeof movementInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx, role) => {
    const costs = can(role, "costs.view")
    if (
      !costs &&
      (input.kind === "cost_correction" ||
        (input.kind === "entry" && input.lines.some((l) => l.unitCostCents !== null)))
    )
      throw new StoreError(403, "FORBIDDEN", "No tienes permiso para poner el costo")
    if (!z.uuid().safeParse(productId).success)
      throw new StoreError(404, "NOT_FOUND", "Ese producto ya no está")
    const ids = [...new Set(input.lines.map((l) => l.variantId))]
    if (ids.length !== input.lines.length)
      throw new StoreError(400, "VALIDATION_ERROR", "Cada variante va una sola vez")
    const rows = await tx
      .select({
        id: productVariant.id,
        stock: productVariant.stock,
        costCents: productVariant.costCents,
        removedAt: productVariant.removedAt,
        name: productVariant.optionValues,
      })
      .from(productVariant)
      .where(
        and(
          eq(productVariant.storeId, storeId),
          eq(productVariant.productId, productId),
          inArray(productVariant.id, ids),
        ),
      )
      .orderBy(productVariant.id)
      .for("update")
    const byId = new Map(rows.map((r) => [r.id, r]))
    for (const id of ids) {
      const row = byId.get(id)
      if (!row) throw new StoreError(404, "NOT_FOUND", "Esa variante ya no está")
      if (row.removedAt) throw new StoreError(409, "VARIANT_REMOVED", "Esa variante ya no se vende")
    }
    const values: (typeof stockMovement.$inferInsert)[] = []
    for (const line of input.lines) {
      const row = byId.get(line.variantId)!
      const base = { storeId, variantId: line.variantId, actorUserId: person.userId }
      if (input.kind === "entry") {
        const entry = line as { quantity: number; unitCostCents: number | null }
        values.push({
          ...base,
          kind: "entry",
          quantity: entry.quantity,
          unitCostCents: costs ? entry.unitCostCents : null,
          reason: input.reason || "Compra",
        })
      } else if (input.kind === "adjustment") {
        const delta = (line as { counted: number }).counted - row.stock
        if (delta !== 0)
          values.push({ ...base, kind: "adjustment", quantity: delta, reason: input.reason })
      } else {
        const cents = (line as { unitCostCents: number }).unitCostCents
        if (row.stock === 0)
          throw new StoreError(
            409,
            "NO_STOCK_TO_CORRECT",
            `${row.name.join(" · ") || "Esta variante"} no tiene stock: su costo llega con la próxima compra`,
          )
        if (cents !== row.costCents)
          values.push({
            ...base,
            kind: "cost_correction",
            quantity: 0,
            unitCostCents: cents,
            reason: input.reason,
          })
      }
    }
    if (values.length === 0)
      throw new StoreError(
        409,
        "NO_CHANGE",
        input.kind === "adjustment"
          ? "Ya tiene esas cantidades: no hay nada que ajustar"
          : "Ya cuesta eso: no hay nada que corregir",
      )
    const inserted = await stockGuard(() => tx.insert(stockMovement).values(values).returning())
    return { movements: costs ? inserted : inserted.map(hideCost) }
  })
}

/** Un movimiento de una sola variante (el kardex de la ficha y las pruebas): la misma operación. */
export const variantMovementInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("entry"),
    quantity: quantity.min(1, "Escribe cuántas entran"),
    unitCostCents: unitCost.nullable().default(null),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    kind: z.literal("adjustment"),
    counted: quantity.min(0, "No puede ser menos de 0"),
    reason: reasonText("par dañado"),
  }),
  z.object({
    kind: z.literal("cost_correction"),
    unitCostCents: unitCost,
    reason: reasonText("escribí mal la compra"),
  }),
])

export async function addVariantMovement(
  appDb: Db,
  person: Person,
  storeId: string,
  variantId: string,
  input: z.infer<typeof variantMovementInput>,
) {
  if (!z.uuid().safeParse(variantId).success || !z.uuid().safeParse(storeId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa variante ya no está")
  const productId = await inStore(appDb, person, storeId, "catalog.view", async (tx) => {
    const [row] = await tx
      .select({ productId: productVariant.productId })
      .from(productVariant)
      .where(and(eq(productVariant.id, variantId), eq(productVariant.storeId, storeId)))
    if (!row) throw new StoreError(404, "NOT_FOUND", "Esa variante ya no está")
    return row.productId
  })
  const body: z.infer<typeof movementInput> =
    input.kind === "entry"
      ? {
          kind: "entry",
          reason: input.reason,
          lines: [{ variantId, quantity: input.quantity, unitCostCents: input.unitCostCents }],
        }
      : input.kind === "adjustment"
        ? {
            kind: "adjustment",
            reason: input.reason,
            lines: [{ variantId, counted: input.counted }],
          }
        : {
            kind: "cost_correction",
            reason: input.reason,
            lines: [{ variantId, unitCostCents: input.unitCostCents }],
          }
  const { movements } = await addMovements(appDb, person, storeId, productId, body)
  return movements[0]!
}

/** Quien no ve costos recibe el movimiento sin ellos. */
function hideCost<T extends { unitCostCents: number | null; averageCents: number | null }>(
  m: T,
): T {
  return { ...m, unitCostCents: null, averageCents: null }
}

/** El kardex de una variante, del más nuevo al más viejo, con el nombre de quien lo hizo. */
export async function kardex(appDb: Db, person: Person, storeId: string, variantId: string) {
  return inStore(appDb, person, storeId, "catalog.view", async (tx, role) => {
    const variant = await variantIn(tx, storeId, variantId)
    const movements = await tx
      .select({
        id: stockMovement.id,
        kind: stockMovement.kind,
        quantity: stockMovement.quantity,
        balance: stockMovement.balance,
        unitCostCents: stockMovement.unitCostCents,
        averageCents: stockMovement.averageCents,
        reason: stockMovement.reason,
        reference: stockMovement.reference,
        createdAt: stockMovement.createdAt,
        actorName: accountCopy.name,
      })
      .from(stockMovement)
      .leftJoin(accountCopy, eq(accountCopy.userId, stockMovement.actorUserId))
      .where(eq(stockMovement.variantId, variantId))
      .orderBy(desc(stockMovement.createdAt), desc(stockMovement.id))
      .limit(200)
    // El costo de cada movimiento solo lo ve quien puede ver costos (Ventas no).
    const costs = can(role, "costs.view")
    return {
      stock: variant.stock,
      costCents: costs ? variant.costCents : null,
      movements: costs ? movements : movements.map(hideCost),
    }
  })
}

/** Los movimientos de toda la tienda: por producto, por tipo y entre dos días de la tienda. */
export const movementsQuery = z.object({
  productId: z.uuid().optional(),
  kind: z.enum(STOCK_MOVEMENT_KINDS).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
})

const MOVEMENTS_SHOWN = 300
const MOVEMENTS_EXPORTED = 20_000

/**
 * La pestaña Inventario del catálogo: lo que vale lo que hay (con `costs.view`) y los movimientos de
 * la tienda, del más nuevo al más viejo, con el costo anterior de cada corrección.
 */
export async function storeMovements(
  appDb: Db,
  person: Person,
  storeId: string,
  query: z.infer<typeof movementsQuery>,
  limit = MOVEMENTS_SHOWN,
) {
  return inStore(appDb, person, storeId, "catalog.view", async (tx, role) => {
    const costs = can(role, "costs.view")
    const [shop] = await tx
      .select({ timeZone: store.timeZone })
      .from(store)
      .where(eq(store.id, storeId))
    const timeZone = shop?.timeZone ?? "America/Lima"
    const filters = [
      eq(stockMovement.storeId, storeId),
      ...(query.productId ? [eq(productVariant.productId, query.productId)] : []),
      ...(query.kind ? [eq(stockMovement.kind, query.kind)] : []),
      // Una corrección de costo no mueve unidades: quien no ve costos no tiene qué ver en ella.
      ...(costs ? [] : [ne(stockMovement.kind, "cost_correction")]),
      ...(query.from ? [gte(stockMovement.createdAt, startOfDay(timeZone, query.from))] : []),
      ...(query.to
        ? [lt(stockMovement.createdAt, startOfDay(timeZone, addDays(query.to, 1)))]
        : []),
    ]
    const rows = await tx
      .select({
        id: stockMovement.id,
        kind: stockMovement.kind,
        quantity: stockMovement.quantity,
        balance: stockMovement.balance,
        unitCostCents: stockMovement.unitCostCents,
        averageCents: stockMovement.averageCents,
        // El promedio de antes: en una corrección, «de S/ 60 a S/ 65».
        previousAverageCents: sql<number | null>`(
          select p.average_cents from stock_movement p
          where p.variant_id = ${stockMovement.variantId}
            and (p.created_at, p.id) < (${stockMovement.createdAt}, ${stockMovement.id})
          order by p.created_at desc, p.id desc limit 1
        )`,
        reason: stockMovement.reason,
        reference: stockMovement.reference,
        createdAt: stockMovement.createdAt,
        actorName: accountCopy.name,
        productId: productVariant.productId,
        productName: product.name,
        variantName: productVariant.optionValues,
        sku: productVariant.sku,
      })
      .from(stockMovement)
      .innerJoin(productVariant, eq(productVariant.id, stockMovement.variantId))
      .innerJoin(product, eq(product.id, productVariant.productId))
      .leftJoin(accountCopy, eq(accountCopy.userId, stockMovement.actorUserId))
      .where(and(...filters))
      .orderBy(desc(stockMovement.createdAt), desc(stockMovement.id))
      .limit(limit + 1)
    const [value] = await tx
      .select({
        units: sql<number>`coalesce(sum(${productVariant.stock}), 0)::int`,
        valueCents: sql<number>`coalesce(sum(${productVariant.stock}::bigint * ${productVariant.costCents}), 0)::bigint`,
        withoutCost: sql<number>`coalesce(sum(${productVariant.stock}) filter (where ${productVariant.costCents} is null), 0)::int`,
      })
      .from(productVariant)
      .where(and(eq(productVariant.storeId, storeId), isNull(productVariant.removedAt)))
    const movements = rows.slice(0, limit).map((m) => ({
      ...m,
      variantName: m.variantName.join(" · "),
      previousAverageCents: m.previousAverageCents === null ? null : Number(m.previousAverageCents),
    }))
    return {
      units: Number(value?.units ?? 0),
      valueCents: costs ? Number(value?.valueCents ?? 0) : null,
      unitsWithoutCost: costs ? Number(value?.withoutCost ?? 0) : null,
      more: rows.length > limit,
      timeZone,
      movements: costs
        ? movements
        : movements.map((m) => ({ ...hideCost(m), previousAverageCents: null })),
    }
  })
}

export const MOVEMENT_WORDS: Record<StockMovementKind, string> = {
  entry: "Compra",
  sale: "Venta",
  cancellation: "Venta anulada",
  adjustment: "Ajuste",
  return: "Devolución",
  damaged: "Dañado",
  warranty: "Garantía con el proveedor",
  cost_correction: "Corrección de costo",
}

const OWN_TITLES = ["Compra", "Inventario inicial", "Cambio manual", "Costo de partida"]

/** Los movimientos en CSV (punto y coma y BOM, como la hoja de ejemplo: Excel en español la abre). */
export async function movementsCsv(
  appDb: Db,
  person: Person,
  storeId: string,
  query: z.infer<typeof movementsQuery>,
): Promise<string> {
  const data = await storeMovements(appDb, person, storeId, query, MOVEMENTS_EXPORTED)
  const costs = data.valueCents !== null
  const day = new Intl.DateTimeFormat("sv-SE", {
    timeZone: data.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
  const money = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2))
  const cell = (value: string | number) => {
    const text = String(value)
    return /[;"\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
  }
  const head = [
    "Fecha",
    "Producto",
    "Variante",
    "Código",
    "Movimiento",
    "Cantidad",
    "Saldo",
    ...(costs ? ["Costo por unidad", "Costo promedio", "Valor del saldo"] : []),
    "Motivo",
    "Pedido",
    "Quién",
  ]
  const lines = data.movements.map((m) =>
    [
      day.format(m.createdAt).replace(",", ""),
      m.productName,
      m.variantName,
      m.sku,
      // Como en la pantalla: «Inventario inicial», «Cambio manual» o «Costo de partida» por su nombre.
      m.reason && OWN_TITLES.includes(m.reason) ? m.reason : MOVEMENT_WORDS[m.kind],
      m.quantity,
      m.balance,
      ...(costs
        ? [
            money(m.unitCostCents),
            money(m.averageCents),
            money(m.averageCents === null ? null : m.averageCents * m.balance),
          ]
        : []),
      m.reason ?? "",
      m.reference ?? "",
      m.actorName ?? "",
    ]
      .map(cell)
      .join(";"),
  )
  return `\uFEFF${[head.join(";"), ...lines].join("\r\n")}\r\n`
}

/**
 * Lo que mueve un pedido en el kardex va con su referencia («Pedido 0147») y, desde la segunda vez,
 * con la de cada paso («Pedido 0147 · cambio 1», ADR 0226): así el índice único de cada referencia
 * sigue diciendo que un paso no se repite, y cambiar dos veces no se salta el segundo cambio.
 */
const ofOrder = (reference: string) =>
  or(eq(stockMovement.reference, reference), like(stockMovement.reference, `${reference} · %`))

/**
 * Lo que un pedido tiene fuera del stock ahora, por variante: lo vendido menos lo que volvió, en
 * todas sus referencias.
 */
export async function heldBy(
  tx: Db,
  storeId: string,
  reference: string,
): Promise<Map<string, number>> {
  const rows = await tx
    .select({
      variantId: stockMovement.variantId,
      out: sql<number>`(-sum(${stockMovement.quantity}))::int`,
    })
    .from(stockMovement)
    .where(
      and(
        eq(stockMovement.storeId, storeId),
        inArray(stockMovement.kind, ["sale", "cancellation"]),
        ofOrder(reference),
      ),
    )
    .groupBy(stockMovement.variantId)
  return new Map(
    rows.filter((row) => Number(row.out) !== 0).map((row) => [row.variantId, Number(row.out)]),
  )
}

/** Cuántas referencias usó ya el pedido: la suya y la de cada paso que movió stock. */
async function referencesUsed(tx: Db, storeId: string, reference: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(distinct ${stockMovement.reference})::int` })
    .from(stockMovement)
    .where(and(eq(stockMovement.storeId, storeId), ofOrder(reference)))
  return Number(row?.n ?? 0)
}

/** La referencia del próximo paso: la del pedido la primera vez; después, «· cambio N». */
async function nextReference(tx: Db, storeId: string, reference: string): Promise<string> {
  const used = await referencesUsed(tx, storeId, reference)
  return used === 0 ? reference : `${reference} · cambio ${used}`
}

export interface SaleLine {
  variantId: string
  quantity: number
}

/**
 * Deja fuera del stock lo que dicen las líneas del pedido (decisión 3: al confirmar el pago, o al
 * salir si se paga al recibir). Para B4: corre dentro de la transacción del pedido, ya en su
 * tienda. Compara con lo que el pedido ya tiene fuera y mueve solo la diferencia, en un solo paso
 * con su referencia: lo que sobra vuelve y lo que falta sale. Repetirla con las mismas líneas no
 * mueve nada. Si no alcanza alguna variante, falla entera (quien la llama deshace el paso).
 *
 * Con `returnsOnly`, solo vuelve lo que ya no está en el pedido: lo que falta se descuenta después.
 */
export async function recordSale(
  tx: Db,
  storeId: string,
  actorUserId: string,
  reference: string,
  lines: SaleLine[],
  options: { returnsOnly?: boolean; stepReference?: string } = {},
) {
  return stockGuard(async () => {
    const want = new Map<string, number>()
    for (const line of lines) {
      if (!Number.isInteger(line.quantity) || line.quantity < 1)
        throw new StoreError(400, "VALIDATION_ERROR", "La cantidad de cada línea es al menos 1")
      want.set(line.variantId, (want.get(line.variantId) ?? 0) + line.quantity)
    }
    const held = await heldBy(tx, storeId, reference)
    const deltas = [...new Set([...held.keys(), ...want.keys()])]
      .map((variantId) => ({
        variantId,
        delta: (want.get(variantId) ?? 0) - (held.get(variantId) ?? 0),
      }))
      .filter((d) => d.delta !== 0)
    // Primero vuelve lo que sobra; después sale lo que falta.
    const back = deltas.filter((d) => d.delta < 0)
    const out = options.returnsOnly ? [] : deltas.filter((d) => d.delta > 0)
    const moves = [...back, ...out]
    if (moves.length === 0) return 0
    const step = options.stepReference ?? (await nextReference(tx, storeId, reference))
    for (const move of moves)
      await tx.insert(stockMovement).values({
        storeId,
        variantId: move.variantId,
        kind: move.delta > 0 ? "sale" : "cancellation",
        quantity: -move.delta,
        reference: step,
        actorUserId,
      })
    return moves.length
  })
}

/**
 * Devuelve al stock todo lo que un pedido tiene fuera, una sola vez: lo de un pedido que se anula,
 * o lo de un pago que se deshizo. Lo que el pedido no llegó a descontar no se toca. Un pedido que
 * solo se vendió devuelve con su propia referencia («Pedido 0142»); uno que cambió, con la del paso.
 */
export async function cancelSale(tx: Db, storeId: string, actorUserId: string, reference: string) {
  const used = await referencesUsed(tx, storeId, reference)
  return recordSale(tx, storeId, actorUserId, reference, [], {
    ...(used === 1 ? { stepReference: reference } : {}),
  })
}

export interface ReturnLine {
  variantId: string
  quantity: number
  /** Por qué vuelve («Le quedó chica») o por qué no se puede vender: queda en el kardex. */
  reason: string
  /**
   * «return» (por omisión): entra al stock. «damaged» o «warranty» (lienzo de Pedidos, decisión
   * 19): lo que entró sale en el mismo paso, con su motivo; no vuelve a lo que se vende.
   */
  kind?: "return" | "damaged" | "warranty"
}

/**
 * Lo que vuelve de un cambio o una devolución entra al stock como «devolución» (tablero 17), con su
 * motivo y la referencia del cambio («Pedido 0171»), cuando una persona lo revisa (o, en los cambios
 * de antes de la política, al llegar). Lo dañado o en garantía entra y sale como «dañado» o
 * «garantía con el proveedor». No toca lo que el pedido entregado tiene fuera: su venta sigue siendo
 * verdad. Una vez por variante, tipo y cambio: el índice único de cada referencia no deja repetirla.
 */
export async function recordReturn(
  tx: Db,
  storeId: string,
  actorUserId: string,
  reference: string,
  lines: ReturnLine[],
) {
  return stockGuard(async () => {
    // Una variante puede volver en dos filas (dos líneas del pedido entregado, a precios distintos):
    // el kardex lleva un solo movimiento por variante, tipo y referencia (índice único).
    const joined = new Map<string, ReturnLine & { kind: NonNullable<ReturnLine["kind"]> }>()
    for (const line of lines) {
      const kind = line.kind ?? "return"
      const key = `${line.variantId}|${kind}`
      const had = joined.get(key)
      joined.set(key, {
        ...line,
        kind,
        quantity: (had?.quantity ?? 0) + line.quantity,
        reason: had && had.reason !== line.reason ? `${had.reason}; ${line.reason}` : line.reason,
      })
    }
    for (const line of joined.values()) {
      await tx.insert(stockMovement).values({
        storeId,
        variantId: line.variantId,
        kind: line.kind,
        quantity: line.kind === "return" ? line.quantity : -line.quantity,
        reason: line.reason,
        reference,
        actorUserId,
      })
    }
    return joined.size
  })
}

/**
 * El costo de un producto (lienzo del kardex): el promedio de sus variantes que se venden, pesado por
 * su stock; sin stock, el de sus variantes con costo. Nulo: ninguna tiene costo.
 */
export async function productCostIn(tx: Db, productId: string): Promise<number | null> {
  const [row] = await tx.execute<{ cost: string | number | null }>(sql`
    select case
      when coalesce(sum(stock) filter (where cost_cents is not null), 0) > 0
        then round(sum(stock::numeric * cost_cents) filter (where cost_cents is not null)
          / sum(stock) filter (where cost_cents is not null))
      else round(avg(cost_cents))
    end as cost
    from product_variant where product_id = ${productId} and removed_at is null
  `)
  return row?.cost == null ? null : Number(row.cost)
}

/** El costo promedio de cada variante, para lo que se vende hoy. */
export async function variantCostsIn(
  tx: Db,
  variantIds: string[],
): Promise<Map<string, number | null>> {
  if (variantIds.length === 0) return new Map()
  const rows = await tx
    .select({ id: productVariant.id, cost: productVariant.costCents })
    .from(productVariant)
    .where(inArray(productVariant.id, [...new Set(variantIds)]))
  return new Map(rows.map((r) => [r.id, r.cost]))
}
