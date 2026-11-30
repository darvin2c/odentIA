import { randomBytes } from "node:crypto"
import { type Db, storePaymentLink, storePaymentLinkTrial } from "@gestoria/db"
import { and, desc, eq, gt, isNull } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { PROVIDER_METHODS } from "./culqi-gateway.js"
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
  IZIPAY_MERCHANT_CODE,
  IZIPAY_SDK,
  type IzipayCredentials,
  izipayAmount,
} from "./payment-izipay.js"
import { openSecret, sealSecret } from "./secrets.js"
import { inStore, StoreError } from "./stores.js"

/**
 * Izipay en Integraciones (lienzo de pasarelas, tablero 04): se conecta con los cuatro datos de su
 * panel (Desarrolladores › Claves): el código de comercio, la «Clave API» (del nuevo botón de pagos),
 * la «Clave Hash» (firma de sus avisos) y la «Clave pública» (abre su ventana). Las tres claves se
 * guardan cifradas (`secrets.ts`) y nunca vuelven enteras. Se revisan con Izipay al guardar: si da el
 * permiso de su ventana, las reconoce. Prueba o de verdad lo elige la tienda: son dos paneles.
 *
 * Igual que Culqi y Mercado Pago (decisión 9): empieza en modo prueba y solo dice «Conectado» del
 * todo después de pagar el pedido de prueba en su ventana.
 */

export const izipayKeysInput = z.object({
  mode: z.enum(["test", "live"]),
  merchantCode: z.string().trim().max(20),
  apiKey: z.string().trim().max(200),
  hashKey: z.string().trim().max(200),
  publicKey: z.string().trim().max(2000),
})

type KeyFields = "merchantCode" | "apiKey" | "hashKey" | "publicKey"

/** Lo que se ve mal antes de preguntar a Izipay; cada mensaje va en el campo que corrige. */
export function izipayKeysProblem(
  input: z.infer<typeof izipayKeysInput>,
): Partial<Record<KeyFields, string>> | null {
  const problems: Partial<Record<KeyFields, string>> = {}
  if (!IZIPAY_MERCHANT_CODE.test(input.merchantCode))
    problems.merchantCode = "El código de comercio son solo números (por ejemplo, 4001834)."
  if (input.apiKey.length < 16)
    problems.apiKey = "Pega la «Clave API» del nuevo botón de pagos, entera."
  if (input.hashKey.length < 16) problems.hashKey = "Pega la «Clave Hash», entera."
  if (!/BEGIN PUBLIC KEY|^[A-Za-z0-9+/=\s-]{100,}$/.test(input.publicKey))
    problems.publicKey =
      "Pega la «Clave pública» entera: es un texto largo que suele empezar con «-----BEGIN PUBLIC KEY-----»."
  if (input.apiKey && input.apiKey === input.hashKey)
    problems.hashKey = "Esa es otra vez la Clave API. Copia la que dice «Clave Hash»."
  return Object.keys(problems).length > 0 ? problems : null
}

function unavailable(): StoreError {
  return new StoreError(409, "LINK_UNAVAILABLE", "Conectar Izipay todavía no está disponible.")
}

/** Un número de pedido para Izipay: de 5 a 15 letras y números. */
export function izipayNumber(prefix: string): string {
  return `${prefix}${randomBytes(8).toString("hex")}`.slice(0, 15).toUpperCase()
}

async function verifyIzipayKeys(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof izipayKeysInput>,
  deps: LinkDeps,
  now: Date,
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.izipay
  if (!key || !adapter) throw unavailable()
  await inStore(appDb, person, storeId, "settings", async () => {})
  const problems = izipayKeysProblem(input)
  if (problems)
    throw new StoreError(
      400,
      "LINK_KEYS",
      Object.values(problems)[0] ?? "Revisa los datos.",
      problems,
    )
  tryBudget(storeId, now.getTime())
  const number = izipayNumber("CHK")
  const permit = await adapter.token(
    { mode: input.mode, merchantCode: input.merchantCode, apiKey: input.apiKey },
    { transactionId: number, orderNumber: number, amountCents: 0 },
  )
  if (permit.kind === "sin_permiso") {
    const message =
      input.mode === "live"
        ? "Izipay no reconoce ese código de comercio con esa Clave API de producción. Cópialos de nuevo de panel.izipay.pe › Desarrolladores › Claves."
        : "Izipay no reconoce ese código de comercio con esa Clave API de prueba. Cópialos de nuevo de sandbox-panel.izipay.pe › Desarrolladores › Claves."
    throw new StoreError(400, "LINK_KEYS", message, { apiKey: message })
  }
  return key
}

/** Conecta Izipay con sus cuatro datos, ya revisados; las claves quedan cifradas y atadas a la tienda. */
export async function connectIzipay(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof izipayKeysInput>,
  deps: LinkDeps,
  now = new Date(),
) {
  const key = await verifyIzipayKeys(appDb, person, storeId, input, deps, now)
  await inStore(appDb, person, storeId, "settings", async (tx) => {
    await saveConnection(tx, person, storeId, {
      provider: "izipay",
      accessTokenEnc: sealSecret(key, storeId, input.apiKey),
      // La Clave Hash firma la respuesta de su ventana y sus avisos.
      webhookSecretEnc: sealSecret(key, storeId, input.hashKey),
      publicKeyEnc: sealSecret(key, storeId, input.publicKey),
      refreshTokenEnc: null,
      expiresAt: null,
      mode: input.mode,
      providerUserId: input.merchantCode,
      accountLabel: `Comercio ${input.merchantCode}`,
      revokedAt: null,
      hint: input.apiKey.slice(-4),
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

/** Lo que ve la pantalla de Izipay: cómo está, el modo, el comercio, sus formas de pago y la prueba. */
export async function izipayStatus(
  appDb: Db,
  person: Person,
  storeId: string,
  deps: LinkDeps,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "store.view", async (tx) => {
    const link = await linkStateIn(tx, storeId, now, "izipay")
    const [row] = link
      ? await tx
          .select({
            methods: storePaymentLink.methods,
            merchantCode: storePaymentLink.providerUserId,
          })
          .from(storePaymentLink)
          .where(
            and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, "izipay")),
          )
      : []
    const [trial] = link
      ? await tx
          .select(trialColumns)
          .from(storePaymentLinkTrial)
          .where(
            and(
              eq(storePaymentLinkTrial.storeId, storeId),
              eq(storePaymentLinkTrial.provider, "izipay"),
              gt(storePaymentLinkTrial.createdAt, link.row.connectedAt),
            ),
          )
          .orderBy(desc(storePaymentLinkTrial.paidAt), desc(storePaymentLinkTrial.createdAt))
          .limit(1)
      : []
    return {
      available: Boolean(deps.secretsKey && deps.adapters.izipay),
      /** Las formas que Izipay ofrece en su ventana (cada una con su interruptor). */
      offered: PROVIDER_METHODS.izipay,
      /**
       * Adónde avisa Izipay cuando se paga: gestorIA lo manda en cada pago (`urlIPN`), así que no hay
       * que pegarlo en su panel. Se muestra por si el comercio quiere revisarlo.
       */
      webhookURL: new URL(`/webhooks/payments/izipay/${storeId}`, deps.apiURL).toString(),
      connection: link
        ? {
            state: link.state,
            mode: link.mode,
            hint: link.row.hint,
            merchantCode: row?.merchantCode ?? null,
            connectedAt: link.row.connectedAt,
            inUse: (await inUseIn(tx, storeId)) === "izipay",
            methods: row?.methods ?? ["card"],
          }
        : null,
      trial: trial ? { ...trial, paymentRef: undefined } : null,
    }
  })
}

/** Lo que necesita la ventana de Izipay (en la página del pedido o en la prueba). */
export interface IzipayWindow {
  provider: "izipay"
  sdkURL: string
  token: string
  keyRSA: string
  merchantCode: string
  transactionId: string
  orderNumber: string
  amount: string
  currency: string
  /** Las formas encendidas, con los códigos de Izipay, separadas por coma. */
  payMethod: string
  urlIPN: string
}

const IZIPAY_CODES: Record<string, string> = {
  card: "CARD",
  yape: "YAPE_CODE",
  wallet: "QR",
  plin: "PAGO_PUSH",
  apple_pay: "APPLE_PAY",
}

export function izipayPayMethod(methods: readonly string[]): string {
  return methods
    .map((method) => IZIPAY_CODES[method])
    .filter(Boolean)
    .join(",")
}

/** Las credenciales de Izipay de la tienda, abiertas solo donde se usan (servidor). */
export async function izipayCredentialsIn(tx: Db, storeId: string, key: Buffer) {
  const [row] = await tx
    .select({
      apiKey: storePaymentLink.accessTokenEnc,
      hashKey: storePaymentLink.webhookSecretEnc,
      publicKey: storePaymentLink.publicKeyEnc,
      merchantCode: storePaymentLink.providerUserId,
      mode: storePaymentLink.mode,
      methods: storePaymentLink.methods,
    })
    .from(storePaymentLink)
    .where(and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, "izipay")))
  if (!row?.merchantCode || !row.publicKey || !row.hashKey) return null
  const credentials: IzipayCredentials = {
    mode: row.mode,
    merchantCode: row.merchantCode,
    apiKey: openSecret(key, storeId, row.apiKey),
  }
  return {
    credentials,
    sealedApiKey: row.apiKey,
    hashKey: openSecret(key, storeId, row.hashKey),
    keyRSA: openSecret(key, storeId, row.publicKey),
    methods: row.methods,
  }
}

/**
 * «Probar con S/ 1»: abre la ventana de Izipay con las claves de prueba (no cobra dinero de
 * verdad). Un doble toque no crea otro: si hay uno sin pagar de los últimos 15 minutos, es ese.
 */
export async function startIzipayTrial(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  deps: LinkDeps,
  now = new Date(),
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.izipay
  if (!key || !adapter) throw unavailable()
  const prepared = await inStore(appDb, person, storeId, "settings", async (tx) => {
    const link = await linkStateIn(tx, storeId, now, "izipay")
    if (!link?.usable) throw new StoreError(409, "LINK_NOT_CONNECTED", "Primero conecta Izipay.")
    if (link.mode !== "test")
      throw new StoreError(
        409,
        "LINK_REAL_MODE",
        "Ya cobras de verdad: el pago de prueba es solo con las claves de prueba.",
      )
    const izi = await izipayCredentialsIn(tx, storeId, key)
    if (!izi) throw new StoreError(409, "LINK_NOT_CONNECTED", "Primero conecta Izipay.")
    const { currency } = await storeRow(tx, storeId)
    const [open] = await tx
      .select(trialColumns)
      .from(storePaymentLinkTrial)
      .where(
        and(
          eq(storePaymentLinkTrial.storeId, storeId),
          eq(storePaymentLinkTrial.provider, "izipay"),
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
            provider: "izipay",
            amountCents: trialCents(currency),
            createdBy: person.userId,
          })
          .returning(trialColumns)
      )[0]!
    return { trial, currency, izi }
  })
  // Cada apertura lleva su número (Izipay los quiere únicos); se guarda para consultarlo después.
  const orderNumber = izipayNumber("T")
  const permit = await adapter.token(prepared.izi.credentials, {
    transactionId: orderNumber,
    orderNumber,
    amountCents: prepared.trial.amountCents,
  })
  if (permit.kind === "sin_permiso")
    throw new StoreError(409, "LINK_KEYS", "Izipay ya no reconoce tus claves de prueba.")
  await ownerDb
    .update(storePaymentLinkTrial)
    .set({ paymentRef: orderNumber })
    .where(
      and(eq(storePaymentLinkTrial.id, prepared.trial.id), isNull(storePaymentLinkTrial.paidAt)),
    )
  const window: IzipayWindow = {
    provider: "izipay",
    sdkURL: IZIPAY_SDK[prepared.izi.credentials.mode],
    token: permit.token,
    keyRSA: prepared.izi.keyRSA,
    merchantCode: prepared.izi.credentials.merchantCode,
    transactionId: orderNumber,
    orderNumber,
    amount: izipayAmount(prepared.trial.amountCents),
    currency: prepared.currency,
    payMethod: izipayPayMethod(prepared.izi.methods),
    urlIPN: new URL(`/webhooks/payments/izipay/${storeId}`, deps.apiURL).toString(),
  }
  return { trial: { ...prepared.trial, paymentRef: undefined }, window }
}

/**
 * Después de pagar en la ventana de prueba: gestorIA le pregunta a Izipay por esa orden. Queda pagado
 * solo si Izipay dice «Autorizado», por lo que valía y en la moneda de la tienda. Lo anota el sistema.
 */
export async function confirmIzipayTrial(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  trialId: string,
  deps: LinkDeps,
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.izipay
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
          eq(storePaymentLinkTrial.provider, "izipay"),
        ),
      )
    if (!trial) throw new StoreError(404, "NOT_FOUND", "Ese pago de prueba ya no está.")
    const izi = await izipayCredentialsIn(tx, storeId, key)
    const { currency } = await storeRow(tx, storeId)
    return { trial, izi, currency }
  })
  const { trial, izi, currency } = prepared
  if (trial.paidAt) return { kind: "paid" as const }
  if (!izi || !trial.paymentRef) return { kind: "pending" as const }
  const read = await adapter.order(izi.credentials, trial.paymentRef)
  if (!read || read.state !== "Autorizado") return { kind: "pending" as const }
  if (read.amountCents !== trial.amountCents || read.currency !== currency)
    return {
      kind: "in_doubt" as const,
      message:
        "Izipay cobró un monto o una moneda distintos a los de la prueba. Revísalo en tu panel.",
    }
  await ownerDb
    .update(storePaymentLinkTrial)
    .set({ paidAt: new Date(), paidCents: read.amountCents })
    .where(and(eq(storePaymentLinkTrial.id, trial.id), isNull(storePaymentLinkTrial.paidAt)))
  return { kind: "paid" as const }
}
