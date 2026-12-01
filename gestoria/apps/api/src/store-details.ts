import {
  argosSettings,
  bulkLoad,
  bulkLoadItem,
  type Db,
  product,
  saleOrder,
  store,
  storeAgent,
  storeCourier,
  storeDeliveryMethod,
  storeEvent,
  storePaymentMethod,
  TAX_REGIMES,
} from "@gestoria/db"
import { and, asc, count, eq, inArray, isNotNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { noteStoreAccount, noteStoreTeam } from "./contract.js"
import { fractionDigits } from "./money.js"
import { lockOrderNumbers, nextNumber } from "./orders.js"
import { can } from "./permissions.js"
import { hoursWords, teamHoursInput } from "./sofi/options.js"
import {
  cleanRuc,
  HOLD_HOURS_PROBLEM,
  invoiceProblem,
  isRucRegime,
  MAX_HOLD_HOURS,
  MIN_HOLD_HOURS,
  ORDER_PREFIX_PATTERN,
  ORDER_PREFIX_PROBLEM,
  rucProblem,
  SOCIAL_PROBLEM,
  socialHandle,
  suggestedPrefix,
  TAX_COUNTRY,
} from "./store-rules.js"
import { inStore, isCurrency, StoreError, storeSummary } from "./stores.js"
import { isTimeZone } from "./time.js"

/**
 * Configuración › Datos de la tienda (lienzo aprobado el 28 nov 2026): quién es la tienda (nombre,
 * país y hora; ADR 0222), sus impuestos (RUC y régimen, opcionales), su moneda, cómo la
 * encuentran, las letras del número de pedido y las horas que separa un pedido por pagar (valen
 * para los que se anotan después). Una sola operación para guardar, con sus reglas aquí y no en la
 * pantalla:
 *
 * - La moneda se cambia solo mientras la tienda no tenga ventas (los pedidos de prueba no
 *   cuentan). No convierte nada: cada precio conserva su cifra, así que con precios o envíos ya
 *   puestos no se pasa a una moneda con otros decimales.
 * - El RUC se revisa con su dígito de control; Nuevo RUS es solo de personas naturales; los
 *   impuestos son solo de las tiendas de Perú.
 * - Lo que cambia no reescribe los pedidos hechos: cada uno guarda su moneda, su régimen y sus
 *   letras desde que nace (`sale_order_stamp`, en la base).
 *
 * La ve y la cambia quien tiene `settings`; soporte de gestorIA solo la mira. Sofi y Argos no
 * la cambian (la base se lo niega).
 */

const country = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "Elige un país de la lista")
  .nullable()

/** Un texto opcional: vacío es «sin poner». */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres`)
    .transform((value) => value || null)
    .nullable()

/** Un texto opcional con su forma: vacío es «sin poner»; lo demás pasa por `read`. */
const shaped = (read: (value: string) => string | undefined, problem: string) =>
  z
    .string()
    .trim()
    .max(300, problem)
    .transform((value, ctx) => {
      if (!value) return null
      const result = read(value)
      if (result !== undefined) return result
      ctx.addIssue({ code: "custom", message: problem })
      return z.NEVER
    })
    .nullable()

const social = shaped((value) => socialHandle(value) ?? undefined, SOCIAL_PROBLEM)

const emailShape = z.email().max(254)

/** Lo que se guarda: solo lo que cambia (lo que no viene no se toca). */
export const storeDataInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Escribe el nombre de tu tienda")
    .max(80, "Máximo 80 caracteres")
    .optional(),
  country: country.optional(),
  timeZone: z.string().trim().refine(isTimeZone, "Elige una hora de la lista").optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .refine(isCurrency, "Elige una moneda de la lista")
    .optional(),
  taxRegime: z.enum(TAX_REGIMES, { error: "Elige tu régimen de la lista" }).nullable().optional(),
  taxId: z
    .string()
    .max(20, "Un RUC tiene 11 cifras")
    .transform((value) => cleanRuc(value) || null)
    .nullable()
    .optional(),
  legalName: optionalText(160).optional(),
  fiscalAddress: optionalText(250).optional(),
  /** «Doy factura» (Impuestos): solo con RUC y en RER, MYPE Tributario o General. */
  issuesInvoices: z.boolean().optional(),
  contactWhatsapp: shaped(
    (value) => (/^\+[1-9]\d{6,14}$/.test(value) ? value : undefined),
    "Escribe tu WhatsApp con su código de país, como +51 912 345 678",
  ).optional(),
  contactEmail: shaped(
    (value) => (emailShape.safeParse(value).success ? value : undefined),
    "Ese correo no parece completo. Ejemplo: ventas@mitienda.pe",
  ).optional(),
  socialInstagram: social.optional(),
  socialTiktok: social.optional(),
  socialFacebook: social.optional(),
  orderPrefix: shaped((value) => {
    const letters = value.toUpperCase()
    return ORDER_PREFIX_PATTERN.test(letters) ? letters : undefined
  }, ORDER_PREFIX_PROBLEM).optional(),
  holdHours: z
    .number({ error: HOLD_HOURS_PROBLEM })
    .int(HOLD_HOURS_PROBLEM)
    .min(MIN_HOLD_HOURS, HOLD_HOURS_PROBLEM)
    .max(MAX_HOLD_HOURS, HOLD_HOURS_PROBLEM)
    .optional(),
  /**
   * El horario de atención (lienzo «gestorIA · Sofi, solo lo suyo», decisión 10): es un dato de la
   * tienda y se cambia aquí. Se guarda donde lo lee Sofi (`store_agent.team_hours`); null: sin
   * horario.
   */
  teamHours: teamHoursInput.nullable().optional(),
})

export type StoreDataInput = z.infer<typeof storeDataInput>

/** Las columnas de la tienda que se guardan aquí. */
const DATA_COLUMNS = {
  name: store.name,
  country: store.country,
  timeZone: store.timeZone,
  currency: store.currency,
  taxRegime: store.taxRegime,
  taxId: store.taxId,
  legalName: store.legalName,
  fiscalAddress: store.fiscalAddress,
  issuesInvoices: store.issuesInvoices,
  contactWhatsapp: store.contactWhatsapp,
  contactEmail: store.contactEmail,
  socialInstagram: store.socialInstagram,
  socialTiktok: store.socialTiktok,
  socialFacebook: store.socialFacebook,
  orderPrefix: store.orderPrefix,
  holdHours: store.holdHours,
}

const TAX_KEYS = ["taxRegime", "taxId", "legalName", "fiscalAddress"] as const

function invalid(field: string, message: string): StoreError {
  return new StoreError(400, "VALIDATION_ERROR", message, { [field]: message })
}

type TaxData = {
  taxRegime: (typeof TAX_REGIMES)[number] | null
  taxId: string | null
  legalName: string | null
  fiscalAddress: string | null
}

/**
 * Los impuestos que quedan: lo guardado con lo que cambia, revisado. Sin un régimen de SUNAT no
 * se guarda RUC ni sus datos.
 */
function taxAfter(before: TaxData, patch: StoreDataInput, country: string | null): TaxData {
  const pick = <K extends keyof TaxData>(key: K): TaxData[K] =>
    (patch[key] === undefined ? before[key] : patch[key]) as TaxData[K]
  const regime = pick("taxRegime")
  if (regime && country !== TAX_COUNTRY)
    throw invalid("taxRegime", "Por ahora gestorIA separa impuestos solo en las tiendas de Perú")
  if (!isRucRegime(regime)) {
    if (patch.taxId && regime === null)
      throw invalid("taxRegime", "Elige tu régimen: con él se sabe si se separa el IGV")
    return { taxRegime: regime, taxId: null, legalName: null, fiscalAddress: null }
  }
  const taxId = pick("taxId")
  if (!taxId) throw invalid("taxId", "Escribe tu RUC o elige «Todavía no tengo RUC»")
  const problem = rucProblem(taxId)
  if (problem) throw invalid("taxId", problem)
  if (regime === "rus" && !taxId.startsWith("10"))
    throw invalid("taxRegime", "Una empresa (RUC 20) no puede estar en Nuevo RUS")
  // La razón social y la dirección son de ese RUC: con otro, no se arrastran las del anterior.
  const kept = taxId === before.taxId
  const own = (key: "legalName" | "fiscalAddress") =>
    patch[key] === undefined ? (kept ? before[key] : null) : patch[key]
  return {
    taxRegime: regime,
    taxId,
    legalName: own("legalName"),
    fiscalAddress: own("fiscalAddress"),
  }
}

/**
 * Las ventas de la tienda, para la moneda: los pedidos de clientas que no se anularon y los
 * anulados que todavía tienen dinero en su moneda (un pago confirmado o por confirmar, o un link
 * de pago sin vencer). Los de prueba no cuentan. Con una sola, la moneda queda fija.
 */
async function salesIn(tx: Db, storeId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(saleOrder)
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.test, false),
        sql`(${saleOrder.state} <> 'cancelled' or ${saleOrder.linkExpiresAt} > now()
          or exists (select 1 from order_payment p
            where p.order_id = ${saleOrder.id} and p.status <> 'mismatch'))`,
      ),
    )
  return row?.n ?? 0
}

/**
 * Si la tienda ya tiene importes escritos (productos, envíos, lo que paga a un repartidor, el
 * monto con que Sofi pasa el chat o el presupuesto de Argos): al cambiar a una moneda con otros
 * decimales, esas cifras cambiarían.
 */
async function hasAmountsIn(tx: Db, storeId: string): Promise<boolean> {
  const [row] = await tx.execute<{ amounts: boolean }>(sql`select (
    exists (select 1 from ${product} where ${product.storeId} = ${storeId})
    -- Una carga descartada o ya creada no pasa más cifras al catálogo.
    or exists (select 1 from ${bulkLoadItem}
      join ${bulkLoad} on ${bulkLoad.id} = ${bulkLoadItem.loadId}
      where ${bulkLoadItem.storeId} = ${storeId} and ${bulkLoad.state} = 'open')
    or exists (select 1 from ${argosSettings} where ${argosSettings.storeId} = ${storeId})
    or exists (select 1 from ${storeDeliveryMethod} where ${storeDeliveryMethod.storeId} = ${storeId}
      and (${storeDeliveryMethod.priceCents} is not null
        or ${storeDeliveryMethod.maxDiscountCents} is not null
        or ${storeDeliveryMethod.freeFromCents} is not null
        or ${storeDeliveryMethod.freightCents} is not null
        or jsonb_array_length(${storeDeliveryMethod.zones}) > 0))
    or exists (select 1 from ${storeCourier} where ${storeCourier.storeId} = ${storeId}
      and ${storeCourier.payCents} is not null)
    or exists (select 1 from ${storeAgent} where ${storeAgent.storeId} = ${storeId}
      and ${storeAgent.handoffOverCents} is not null)
  ) as amounts`)
  return row?.amounts === true
}

export const CURRENCY_LOCKED =
  "Ya tienes ventas: la moneda queda fija. Cambiarla mezclaría tus ventas en dos monedas."
export const CURRENCY_DECIMALS =
  "Esa moneda usa otra cantidad de decimales y tus cifras cambiarían. Con precios o envíos ya puestos no se puede."

export async function setStoreData(
  appDb: Db,
  person: Person,
  storeId: string,
  input: StoreDataInput,
) {
  const { teamHours, ...rest } = input
  input = rest
  await inStore(appDb, person, storeId, "settings", async (tx) => {
    if (teamHours !== undefined) await saveTeamHoursIn(tx, person, storeId, teamHours)
    const [seen] = await tx
      .select({ currency: store.currency })
      .from(store)
      .where(eq(store.id, storeId))
    if (!seen) throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda en tu cuenta")
    // Un pedido que nace a la vez espera su turno: o se cuenta como venta, o nace ya con la nueva.
    if (input.currency && input.currency !== seen.currency) await lockOrderNumbers(tx, storeId)
    const [before] = await tx
      .select(DATA_COLUMNS)
      .from(store)
      .where(eq(store.id, storeId))
      .for("no key update")
    if (!before) throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda en tu cuenta")
    const touchesTax = TAX_KEYS.some((key) => input[key] !== undefined)
    const next = {
      ...before,
      ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
      ...(touchesTax
        ? taxAfter(before, input, input.country === undefined ? before.country : input.country)
        : {}),
    } as typeof before
    // «Doy factura» va con el RUC y el régimen que quedan: no se enciende sin ellos, y si la tienda
    // pasa a Nuevo RUS o se queda sin RUC se apaga en el mismo cambio.
    const invoiceBlock = invoiceProblem(next.taxRegime, next.taxId)
    if (invoiceBlock) {
      if (input.issuesInvoices === true) throw invalid("issuesInvoices", invoiceBlock)
      next.issuesInvoices = false
    }
    if (next.currency !== before.currency) {
      if ((await salesIn(tx, storeId)) > 0)
        throw new StoreError(409, "CURRENCY_LOCKED", CURRENCY_LOCKED, { currency: CURRENCY_LOCKED })
      if (
        fractionDigits(next.currency) !== fractionDigits(before.currency) &&
        (await hasAmountsIn(tx, storeId))
      )
        throw new StoreError(409, "CURRENCY_DECIMALS", CURRENCY_DECIMALS, {
          currency: CURRENCY_DECIMALS,
        })
    }
    const changed = (Object.keys(DATA_COLUMNS) as Array<keyof typeof before>).filter(
      (key) => before[key] !== next[key],
    )
    if (changed.length === 0) return
    await tx
      .update(store)
      .set(Object.fromEntries(changed.map((key) => [key, next[key]])))
      .where(eq(store.id, storeId))
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.store",
      subject: "Datos de la tienda",
      detail: Object.fromEntries(
        changed.map((key) => [key, { before: before[key], after: next[key] }]),
      ),
    })
    // La administración cobra con el nombre y el país; el selector de las clínicas, con el nombre.
    if (changed.includes("name") || changed.includes("country")) await noteStoreAccount(tx, storeId)
    if (changed.includes("name")) await noteStoreTeam(tx, storeId)
  })
  return storeSummary(appDb, person, storeId)
}

/**
 * El horario de atención, solo si cambió. Sin tocar la versión de las opciones de Sofi
 * (`updated_at`): una pestaña con sus opciones abiertas puede guardar igual. La fila de Sofi nace
 * con la hora cero, como al encender (sin opciones elegidas).
 */
async function saveTeamHoursIn(
  tx: Db,
  person: Person,
  storeId: string,
  hours: z.infer<typeof teamHoursInput> | null,
) {
  await tx
    .insert(storeAgent)
    .values({ storeId, updatedBy: person.userId, updatedAt: new Date(0) })
    .onConflictDoNothing({ target: storeAgent.storeId })
  const [before] = await tx
    .select({ teamHours: storeAgent.teamHours })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
    .for("update")
  const plain = (h: z.infer<typeof teamHoursInput> | null | undefined) =>
    h ? JSON.stringify([h.days, h.from, h.to]) : null
  if (plain(before?.teamHours) === plain(hours)) return
  // Quien lo cambia queda anotado (la regla de la base lo exige, `0007`).
  await tx
    .update(storeAgent)
    .set({ teamHours: hours, updatedBy: person.userId })
    .where(eq(storeAgent.storeId, storeId))
  await tx.insert(storeEvent).values({
    storeId,
    actorUserId: person.userId,
    action: "settings.store",
    subject: "Datos de la tienda",
    detail: { teamHours: { before: before?.teamHours ?? null, after: hours } },
  })
}

/**
 * Lo que muestra Datos de la tienda: lo guardado, lo que hace falta saber para cambiarlo (las
 * ventas, los precios) y lo que vive en otras partes y aquí solo se ve (el recojo en tienda, en
 * Entregas). Quien tiene `settings`, y soporte, que solo mira y no ve el horario.
 */
export async function storeProfile(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "store.view", async (tx, seat) => {
    const edits = can(seat, "settings")
    if (!edits && seat !== "support")
      throw new StoreError(403, "FORBIDDEN", "Tu rol en esta tienda no permite hacerlo")
    const [data] = await tx.select(DATA_COLUMNS).from(store).where(eq(store.id, storeId))
    if (!data) throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda en tu cuenta")
    const [tests] = await tx
      .select({ n: count() })
      .from(saleOrder)
      .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.test, true)))
    const [products] = await tx
      .select({ n: count() })
      .from(product)
      .where(eq(product.storeId, storeId))
    const [example] = await tx
      .select({ name: product.name, priceCents: product.listPriceCents })
      .from(product)
      .where(
        and(eq(product.storeId, storeId), sql`${product.status} is distinct from 'discontinued'`),
      )
      .orderBy(asc(product.createdAt), asc(product.id))
      .limit(1)
    const pickups = await tx
      .select({
        name: storeDeliveryMethod.name,
        details: storeDeliveryMethod.details,
        openingHours: storeDeliveryMethod.openingHours,
      })
      .from(storeDeliveryMethod)
      .where(
        and(
          eq(storeDeliveryMethod.storeId, storeId),
          eq(storeDeliveryMethod.type, "OnSitePickup"),
          eq(storeDeliveryMethod.isActive, true),
        ),
      )
      .orderBy(asc(storeDeliveryMethod.createdAt))
    // Yape y Plin cobran en soles: se avisa al elegir otra moneda. Son billeteras con ese nombre
    // (o las de antes, «yape» y «plin»).
    const [wallets] = await tx
      .select({ n: count() })
      .from(storePaymentMethod)
      .where(
        and(
          eq(storePaymentMethod.storeId, storeId),
          eq(storePaymentMethod.isActive, true),
          inArray(storePaymentMethod.kind, ["wallet", "yape", "plin"]),
          sql`lower(btrim(${storePaymentMethod.name})) in ('yape', 'plin')`,
        ),
      )
    const [agent] = edits
      ? await tx
          .select({ teamHours: storeAgent.teamHours })
          .from(storeAgent)
          .where(and(eq(storeAgent.storeId, storeId), isNotNull(storeAgent.teamHours)))
      : []
    const { name, country, timeZone, currency, orderPrefix, holdHours } = data
    return {
      name,
      country,
      timeZone,
      currency,
      /** Las horas que separa un pedido por pagar. */
      holdHours,
      tax: {
        regime: data.taxRegime,
        taxId: data.taxId,
        legalName: data.legalName,
        fiscalAddress: data.fiscalAddress,
        /** «Doy factura»; y por qué no se puede encender ahora (sin RUC o en Nuevo RUS). */
        issuesInvoices: data.issuesInvoices,
        invoiceBlock: invoiceProblem(data.taxRegime, data.taxId) ?? null,
      },
      contact: {
        whatsapp: data.contactWhatsapp,
        email: data.contactEmail,
        instagram: data.socialInstagram,
        tiktok: data.socialTiktok,
        facebook: data.socialFacebook,
      },
      orderPrefix,
      suggestedPrefix: suggestedPrefix(name),
      /** El número que llevará su próximo pedido: las letras no reinician la cuenta. */
      nextNumber: await nextNumber(tx, storeId, false, { lock: false }),
      sales: await salesIn(tx, storeId),
      testOrders: tests?.n ?? 0,
      products: products?.n ?? 0,
      hasAmounts: await hasAmountsIn(tx, storeId),
      wallets: (wallets?.n ?? 0) > 0,
      example: example ?? null,
      pickups,
      /** El horario de atención, como lo dice Sofi; null: no lo puso (o soporte, que no lo mira). */
      hours: agent?.teamHours ? hoursWords(agent.teamHours) : null,
      teamHours: agent?.teamHours ?? null,
    }
  })
}
