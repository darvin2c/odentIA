import { randomInt } from "node:crypto"
import { type Db, storePaymentLink, storePaymentLinkTrial } from "@gestoria/db"
import { and, desc, eq, gt, isNull } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { type LinkDeps, storeRow } from "./orders.js"
import {
  inUseIn,
  linkStateIn,
  saveConnection,
  TRIAL_REUSE_MS,
  trialCents,
  tryBudget,
} from "./payment-gateway.js"
import {
  NIUBIZ_MERCHANT_ID,
  NIUBIZ_PURCHASE_NUMBER,
  NIUBIZ_SDK,
  NIUBIZ_TRANSACTION_TOKEN,
  type NiubizCredentials,
  niubizAmount,
  niubizCredentialsOf,
  niubizSecret,
} from "./payment-niubiz.js"
import { openSecret, sealSecret } from "./secrets.js"
import { inStore, StoreError } from "./stores.js"

/**
 * Niubiz en Integraciones: se conecta con los tres datos que entrega Niubiz al comercio (el código de
 * comercio, y el usuario y la contraseña de su API). La contraseña se guarda cifrada (`secrets.ts`)
 * junto al usuario y nunca vuelve. Se revisan con Niubiz al guardar: si da el permiso de su API, los
 * reconoce. Prueba o de verdad lo elige la tienda (son dos ambientes de Niubiz).
 *
 * Igual que las otras: empieza en modo prueba y solo dice «Conectado» del todo después de pagar el
 * pedido de prueba en su ventana.
 *
 * Lo que se puede y no se puede hacer con Niubiz (lo dice su pantalla, `NIUBIZ_METHODS`): sus formas
 * de pago las enciende Niubiz en el contrato del comercio, así que gestorIA no tiene interruptores
 * para ellas; y Niubiz no publica cómo consultar una venta, así que un pago que no respondió lo revisa
 * una persona.
 */

export const niubizKeysInput = z.object({
  mode: z.enum(["test", "live"]),
  merchantId: z.string().trim().max(20),
  user: z.string().trim().max(120),
  password: z.string().max(200),
})

type KeyFields = "merchantId" | "user" | "password"

/** Lo que se ve mal antes de preguntar a Niubiz; cada mensaje va en el campo que corrige. */
export function niubizKeysProblem(
  input: z.infer<typeof niubizKeysInput>,
): Partial<Record<KeyFields, string>> | null {
  const problems: Partial<Record<KeyFields, string>> = {}
  if (!NIUBIZ_MERCHANT_ID.test(input.merchantId))
    problems.merchantId = "El código de comercio de Niubiz son 9 números (por ejemplo, 456879852)."
  if (input.user.length < 3) problems.user = "Escribe el usuario de la API que te dio Niubiz."
  if (input.password.length < 4) problems.password = "Pega la contraseña de la API, entera."
  return Object.keys(problems).length > 0 ? problems : null
}

/**
 * Las formas de pago de la ventana de Niubiz y si gestorIA puede cobrarlas solas. No llevan
 * interruptor: las enciende Niubiz en el contrato del comercio. La pantalla dice el porqué de cada una.
 * - «works»: Niubiz responde al cobrar si autorizó; gestorIA comprueba monto y moneda.
 * - «contract»: aparecen si tu contrato las tiene; pasan por la misma autorización que la tarjeta.
 * - «blocked»: no se pueden comprobar con Niubiz (PagoEfectivo: aviso sin firma y sin consulta).
 */
export const NIUBIZ_METHODS = [
  { id: "card", state: "works" },
  { id: "yape", state: "contract" },
  { id: "plin", state: "contract" },
  { id: "wallet", state: "contract" },
  { id: "installments", state: "contract" },
  { id: "pagoefectivo", state: "blocked" },
] as const

function unavailable(): StoreError {
  return new StoreError(409, "LINK_UNAVAILABLE", "Conectar Niubiz todavía no está disponible.")
}

/** Un número de compra para Niubiz: 12 cifras, sin cero adelante. */
export function niubizPurchaseNumber(): string {
  return `${randomInt(1, 10)}${String(randomInt(0, 1e11)).padStart(11, "0")}`
}

/** La IP de quien paga, como la pide Niubiz (sin la marca de la vitrina). */
export function niubizIp(ip: string): string {
  const bare = ip.replace(/^web:/, "").trim()
  return /^[0-9a-fA-F:.]{3,64}$/.test(bare) ? bare : "127.0.0.1"
}

/** Conecta Niubiz con sus tres datos, ya revisados con Niubiz; quedan cifrados y atados a la tienda. */
export async function connectNiubiz(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof niubizKeysInput>,
  deps: LinkDeps,
  now = new Date(),
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.niubiz
  if (!key || !adapter) throw unavailable()
  await inStore(appDb, person, storeId, "settings", async () => {})
  const problems = niubizKeysProblem(input)
  if (problems)
    throw new StoreError(
      400,
      "LINK_KEYS",
      Object.values(problems)[0] ?? "Revisa los datos.",
      problems,
    )
  tryBudget(storeId, now.getTime())
  const credentials: NiubizCredentials = {
    mode: input.mode,
    merchantId: input.merchantId,
    user: input.user,
    password: input.password,
  }
  const permit = await adapter.accessToken(credentials)
  if (permit.kind !== "ok") {
    const message =
      input.mode === "live"
        ? "Niubiz no reconoce ese usuario con esa contraseña de producción. Revísalos con lo que te entregó Niubiz."
        : "Niubiz no reconoce ese usuario con esa contraseña de pruebas. Revísalos con lo que te entregó Niubiz."
    throw new StoreError(400, "LINK_KEYS", message, { password: message })
  }
  await inStore(appDb, person, storeId, "settings", async (tx) => {
    await saveConnection(tx, person, storeId, {
      provider: "niubiz",
      accessTokenEnc: sealSecret(key, storeId, niubizSecret(input.user, input.password)),
      webhookSecretEnc: null,
      publicKeyEnc: null,
      refreshTokenEnc: null,
      expiresAt: null,
      mode: input.mode,
      providerUserId: input.merchantId,
      accountLabel: `Comercio ${input.merchantId}`,
      revokedAt: null,
      hint: input.merchantId.slice(-4),
      connectedWith: "keys",
      checkedAt: now,
      connectedBy: person.userId,
      connectedAt: now,
    })
  })
  return { storeId, mode: input.mode }
}

const trialColumns = {
  id: storePaymentLinkTrial.id,
  amountCents: storePaymentLinkTrial.amountCents,
  createdAt: storePaymentLinkTrial.createdAt,
  paidAt: storePaymentLinkTrial.paidAt,
  paidCents: storePaymentLinkTrial.paidCents,
  paymentRef: storePaymentLinkTrial.paymentRef,
}

/** Lo que ve la pantalla de Niubiz: cómo está, el modo, el comercio, sus formas de pago y la prueba. */
export async function niubizStatus(
  appDb: Db,
  person: Person,
  storeId: string,
  deps: LinkDeps,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "store.view", async (tx) => {
    const link = await linkStateIn(tx, storeId, now, "niubiz")
    const [row] = link
      ? await tx
          .select({ merchantId: storePaymentLink.providerUserId })
          .from(storePaymentLink)
          .where(
            and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, "niubiz")),
          )
      : []
    const [trial] = link
      ? await tx
          .select(trialColumns)
          .from(storePaymentLinkTrial)
          .where(
            and(
              eq(storePaymentLinkTrial.storeId, storeId),
              eq(storePaymentLinkTrial.provider, "niubiz"),
              gt(storePaymentLinkTrial.createdAt, link.row.connectedAt),
            ),
          )
          .orderBy(desc(storePaymentLinkTrial.paidAt), desc(storePaymentLinkTrial.createdAt))
          .limit(1)
      : []
    return {
      available: Boolean(deps.secretsKey && deps.adapters.niubiz),
      /** Las formas de la ventana de Niubiz y si gestorIA las cobra sola (sin interruptor). */
      methods: NIUBIZ_METHODS,
      connection: link
        ? {
            state: link.state,
            mode: link.mode,
            merchantId: row?.merchantId ?? null,
            connectedAt: link.row.connectedAt,
            inUse: (await inUseIn(tx, storeId)) === "niubiz",
          }
        : null,
      trial: trial ? { ...trial, paymentRef: undefined } : null,
    }
  })
}

/** Lo que necesita la ventana de Niubiz (en la página del pedido o en la prueba). */
export interface NiubizWindow {
  provider: "niubiz"
  sdkURL: string
  sessionToken: string
  merchantId: string
  purchaseNumber: string
  amount: number
  currency: string
}

/** Las credenciales de Niubiz de la tienda, abiertas solo donde se usan (servidor). */
export async function niubizCredentialsIn(tx: Db, storeId: string, key: Buffer) {
  const [row] = await tx
    .select({
      sealed: storePaymentLink.accessTokenEnc,
      merchantId: storePaymentLink.providerUserId,
      mode: storePaymentLink.mode,
    })
    .from(storePaymentLink)
    .where(and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, "niubiz")))
  if (!row?.merchantId) return null
  const credentials = niubizCredentialsOf(
    openSecret(key, storeId, row.sealed),
    row.merchantId,
    row.mode,
  )
  return credentials ? { credentials, sealed: row.sealed } : null
}

/**
 * «Probar con S/ 1»: abre la ventana de Niubiz con el ambiente de pruebas (no cobra dinero de
 * verdad). Un doble toque no crea otro: si hay uno sin pagar de los últimos 15 minutos, es ese. Cada
 * apertura lleva su número de compra (Niubiz los quiere únicos).
 */
export async function startNiubizTrial(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  clientIp: string,
  deps: LinkDeps,
  now = new Date(),
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.niubiz
  if (!key || !adapter) throw unavailable()
  const prepared = await inStore(appDb, person, storeId, "settings", async (tx) => {
    const link = await linkStateIn(tx, storeId, now, "niubiz")
    if (!link?.usable) throw new StoreError(409, "LINK_NOT_CONNECTED", "Primero conecta Niubiz.")
    if (link.mode !== "test")
      throw new StoreError(
        409,
        "LINK_REAL_MODE",
        "Ya cobras de verdad: el pago de prueba es solo con el ambiente de pruebas.",
      )
    const niu = await niubizCredentialsIn(tx, storeId, key)
    if (!niu) throw new StoreError(409, "LINK_NOT_CONNECTED", "Primero conecta Niubiz.")
    const { currency } = await storeRow(tx, storeId)
    const [open] = await tx
      .select(trialColumns)
      .from(storePaymentLinkTrial)
      .where(
        and(
          eq(storePaymentLinkTrial.storeId, storeId),
          eq(storePaymentLinkTrial.provider, "niubiz"),
          isNull(storePaymentLinkTrial.paidAt),
          gt(storePaymentLinkTrial.createdAt, link.row.connectedAt),
          gt(storePaymentLinkTrial.createdAt, new Date(now.getTime() - TRIAL_REUSE_MS)),
        ),
      )
      .orderBy(desc(storePaymentLinkTrial.createdAt))
      .limit(1)
    const trial =
      open ??
      (
        await tx
          .insert(storePaymentLinkTrial)
          .values({
            storeId,
            provider: "niubiz",
            amountCents: trialCents(currency),
            createdBy: person.userId,
          })
          .returning(trialColumns)
      )[0]!
    return { trial, currency, niu }
  })
  const permit = await adapter.accessToken(prepared.niu.credentials)
  if (permit.kind !== "ok")
    throw new StoreError(409, "LINK_KEYS", "Niubiz no abrió la ventana de prueba con tus datos.")
  const session = await adapter.session(prepared.niu.credentials, permit.token, {
    amountCents: prepared.trial.amountCents,
    clientIp: niubizIp(clientIp),
  })
  if (session.kind !== "ok")
    throw new StoreError(409, "LINK_KEYS", "Niubiz no abrió la ventana de prueba con tus datos.")
  const purchaseNumber = niubizPurchaseNumber()
  await ownerDb
    .update(storePaymentLinkTrial)
    .set({ paymentRef: purchaseNumber })
    .where(
      and(eq(storePaymentLinkTrial.id, prepared.trial.id), isNull(storePaymentLinkTrial.paidAt)),
    )
  const window: NiubizWindow = {
    provider: "niubiz",
    sdkURL: NIUBIZ_SDK[prepared.niu.credentials.mode],
    sessionToken: session.sessionKey,
    merchantId: prepared.niu.credentials.merchantId,
    purchaseNumber,
    amount: niubizAmount(prepared.trial.amountCents),
    currency: prepared.currency,
  }
  return { trial: { ...prepared.trial, paymentRef: undefined }, window }
}

export const niubizTrialInput = z.object({
  transactionToken: z.string().trim().regex(NIUBIZ_TRANSACTION_TOKEN),
  purchaseNumber: z.string().trim().regex(NIUBIZ_PURCHASE_NUMBER),
})

/**
 * Al terminar en la ventana de prueba: gestorIA autoriza ese código con Niubiz, una vez. Queda pagado
 * solo si Niubiz dice «Authorized» por lo que valía y en la moneda de la tienda. Lo anota el sistema.
 */
export async function confirmNiubizTrial(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  trialId: string,
  input: z.infer<typeof niubizTrialInput>,
  deps: LinkDeps,
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.niubiz
  if (!key || !adapter) throw unavailable()
  if (!z.uuid().safeParse(trialId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese pago de prueba ya no está.")
  const prepared = await inStore(appDb, person, storeId, "settings", async (tx) => {
    const [trial] = await tx
      .select({ ...trialColumns })
      .from(storePaymentLinkTrial)
      .where(
        and(
          eq(storePaymentLinkTrial.id, trialId),
          eq(storePaymentLinkTrial.storeId, storeId),
          eq(storePaymentLinkTrial.provider, "niubiz"),
        ),
      )
    if (!trial) throw new StoreError(404, "NOT_FOUND", "Ese pago de prueba ya no está.")
    const niu = await niubizCredentialsIn(tx, storeId, key)
    const { currency } = await storeRow(tx, storeId)
    return { trial, niu, currency }
  })
  const { trial, niu, currency } = prepared
  if (trial.paidAt) return { kind: "paid" as const }
  if (!niu || trial.paymentRef !== input.purchaseNumber)
    throw new StoreError(409, "ORDER_CHANGED", "Esa ventana de prueba ya no vale. Ábrela otra vez.")
  // Se suelta el número antes de autorizar: el mismo código no se autoriza dos veces.
  const [taken] = await ownerDb
    .update(storePaymentLinkTrial)
    .set({ paymentRef: null })
    .where(
      and(
        eq(storePaymentLinkTrial.id, trial.id),
        eq(storePaymentLinkTrial.paymentRef, input.purchaseNumber),
        isNull(storePaymentLinkTrial.paidAt),
      ),
    )
    .returning({ id: storePaymentLinkTrial.id })
  if (!taken)
    throw new StoreError(409, "ORDER_CHANGED", "Esa ventana de prueba ya no vale. Ábrela otra vez.")
  const permit = await adapter.accessToken(niu.credentials)
  if (permit.kind !== "ok")
    return { kind: "declined" as const, message: "Niubiz no reconoce tus datos de la API." }
  const result = await adapter.authorize(niu.credentials, permit.token, {
    transactionToken: input.transactionToken,
    purchaseNumber: input.purchaseNumber,
    amountCents: trial.amountCents,
    currency,
  })
  if (result.kind === "declined") return { kind: "declined" as const, message: result.message }
  if (result.kind === "in_doubt")
    return {
      kind: "in_doubt" as const,
      message: "Niubiz no respondió si el pago de prueba entró. Míralo en su portal de pruebas.",
    }
  if (
    result.amountCents !== trial.amountCents ||
    result.currency !== currency ||
    result.purchaseNumber !== input.purchaseNumber
  )
    return {
      kind: "in_doubt" as const,
      message:
        "Niubiz autorizó un monto o una moneda distintos a los de la prueba. Revísalo en su portal.",
    }
  await ownerDb
    .update(storePaymentLinkTrial)
    .set({ paidAt: new Date(), paidCents: result.amountCents, paymentRef: result.ref })
    .where(and(eq(storePaymentLinkTrial.id, trial.id), isNull(storePaymentLinkTrial.paidAt)))
  return { kind: "paid" as const }
}
