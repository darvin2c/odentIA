import {
  type Db,
  GATEWAY_METHODS,
  type GatewayMethod,
  storeEvent,
  storePaymentLink,
  storePaymentLinkTrial,
} from "@gestoria/db"
import { and, desc, eq, gt, isNull } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { type LinkDeps, storeRow, withLinkToken } from "./orders.js"
import { culqiKeysProblem } from "./payment-culqi.js"
import {
  inUseIn,
  linkStateIn,
  linkTokenIn,
  saveConnection,
  TRIAL_REUSE_MS,
  trialCents,
  tryBudget,
} from "./payment-gateway.js"
import { openSecret, sealSecret } from "./secrets.js"
import { inStore, StoreError } from "./stores.js"

/**
 * Culqi en Integraciones (lienzo de pasarelas, tablero 05): se conecta con las dos llaves de su
 * panel, la pública y la secreta, que se guardan cifradas (`secrets.ts`) y nunca vuelven enteras.
 * La secreta se revisa con Culqi antes de guardarla; la pública no se puede revisar desde el
 * servidor: la prueba el pago de prueba, que se hace en la ventana de Culqi con la llave pública y
 * se cobra aquí con la secreta. Prueba o de verdad lo dicen las llaves (`_test_` o `_live_`).
 *
 * Igual que Mercado Pago (decisión 9): empieza en modo prueba y solo dice «Conectado» del todo
 * después de pagar el pedido de prueba; «Cobrar de verdad» pide las llaves de producción.
 */

export const culqiKeysInput = z.object({
  mode: z.enum(["test", "live"]),
  publicKey: z.string().trim().max(120),
  secretKey: z.string().trim().max(120),
})

function unavailable(): StoreError {
  return new StoreError(409, "LINK_UNAVAILABLE", "Conectar Culqi todavía no está disponible.")
}

/** Revisa las llaves: su forma (cada campo dice qué corregir) y que Culqi reconozca la secreta. */
async function verifyCulqiKeys(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof culqiKeysInput>,
  deps: LinkDeps,
  now: Date,
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.culqi
  if (!key || !adapter) throw unavailable()
  // Primero el permiso: quien no conecta no usa esto para preguntar por llaves.
  await inStore(appDb, person, storeId, "settings", async () => {})
  const problems = culqiKeysProblem(input.publicKey, input.secretKey, input.mode)
  if (problems)
    throw new StoreError(
      400,
      "LINK_KEYS",
      problems.secretKey ?? problems.publicKey ?? "Revisa las llaves.",
      problems,
    )
  tryBudget(storeId, now.getTime())
  if ((await adapter.check(input.secretKey)) === "sin_permiso") {
    const message =
      "Culqi no reconoce esa llave secreta. Cópiala de nuevo desde Desarrollo › API Keys, entera."
    throw new StoreError(400, "LINK_KEYS", message, { secretKey: message })
  }
  return key
}

/** «Probar y guardar» sin guardar: dice si Culqi reconoce la llave secreta. */
export async function tryCulqiKeys(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof culqiKeysInput>,
  deps: LinkDeps,
  now = new Date(),
) {
  await verifyCulqiKeys(appDb, person, storeId, input, deps, now)
  return { ok: true as const }
}

/** Conecta Culqi con sus dos llaves, ya revisadas; quedan cifradas y atadas a la tienda. */
export async function connectCulqi(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof culqiKeysInput>,
  deps: LinkDeps,
  now = new Date(),
) {
  const key = await verifyCulqiKeys(appDb, person, storeId, input, deps, now)
  await inStore(appDb, person, storeId, "settings", async (tx) => {
    await saveConnection(tx, person, storeId, {
      provider: "culqi",
      accessTokenEnc: sealSecret(key, storeId, input.secretKey),
      publicKeyEnc: sealSecret(key, storeId, input.publicKey),
      refreshTokenEnc: null,
      expiresAt: null,
      mode: input.mode,
      providerUserId: null,
      accountLabel: null,
      revokedAt: null,
      webhookSecretEnc: null,
      hint: input.secretKey.slice(-4),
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
}

/** Lo que ve la pantalla de Culqi: cómo está, el modo, los últimos caracteres y la prueba. */
export async function culqiStatus(
  appDb: Db,
  person: Person,
  storeId: string,
  deps: LinkDeps,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "store.view", async (tx) => {
    const link = await linkStateIn(tx, storeId, now, "culqi")
    const [trial] = link
      ? await tx
          .select(trialColumns)
          .from(storePaymentLinkTrial)
          .where(
            and(
              eq(storePaymentLinkTrial.storeId, storeId),
              eq(storePaymentLinkTrial.provider, "culqi"),
              gt(storePaymentLinkTrial.createdAt, link.row.connectedAt),
            ),
          )
          .orderBy(desc(storePaymentLinkTrial.paidAt), desc(storePaymentLinkTrial.createdAt))
          .limit(1)
      : []
    return {
      available: Boolean(deps.secretsKey && deps.adapters.culqi),
      /**
       * Adónde avisa Culqi cuando se paga una orden (billeteras, agentes…): la tienda la pega en
       * CulqiPanel › Eventos › Webhooks. Sin ella igual se confirma: gestorIA pregunta cada 5 minutos.
       */
      webhookURL: new URL(`/webhooks/payments/culqi/${storeId}`, deps.apiURL).toString(),
      connection: link
        ? {
            state: link.state,
            mode: link.mode,
            hint: link.row.hint,
            connectedAt: link.row.connectedAt,
            inUse: (await inUseIn(tx, storeId)) === "culqi",
            /** Las formas de pago encendidas en la ventana de Culqi. */
            methods: (
              await tx
                .select({ methods: storePaymentLink.methods })
                .from(storePaymentLink)
                .where(
                  and(
                    eq(storePaymentLink.storeId, storeId),
                    eq(storePaymentLink.provider, "culqi"),
                  ),
                )
            )[0]?.methods ?? ["card"],
          }
        : null,
      trial: trial ?? null,
    }
  })
}

/**
 * «Probar con S/ 1»: prepara el pago de prueba (solo en modo prueba: con las llaves de prueba no
 * se cobra dinero de verdad) y da lo que la ventana de Culqi necesita, con la llave pública. Un
 * doble toque no crea otro: si hay uno sin pagar de los últimos 15 minutos, es ese.
 */
export async function startCulqiTrial(
  appDb: Db,
  person: Person,
  storeId: string,
  deps: LinkDeps,
  now = new Date(),
) {
  const key = deps.secretsKey
  if (!key) throw unavailable()
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const link = await linkStateIn(tx, storeId, now, "culqi")
    if (!link?.usable) throw new StoreError(409, "LINK_NOT_CONNECTED", "Primero conecta Culqi.")
    if (link.mode !== "test")
      throw new StoreError(
        409,
        "LINK_REAL_MODE",
        "Ya cobras de verdad: el pago de prueba es solo con las llaves de prueba.",
      )
    const [row] = await tx
      .select({ publicKeyEnc: storePaymentLink.publicKeyEnc })
      .from(storePaymentLink)
      .where(and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, "culqi")))
    const { name, currency } = await storeRow(tx, storeId)
    const [open] = await tx
      .select(trialColumns)
      .from(storePaymentLinkTrial)
      .where(
        and(
          eq(storePaymentLinkTrial.storeId, storeId),
          eq(storePaymentLinkTrial.provider, "culqi"),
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
            provider: "culqi",
            amountCents: trialCents(currency),
            createdBy: person.userId,
          })
          .returning(trialColumns)
      )[0]!
    return {
      trial,
      currency,
      title: `Prueba de gestorIA · ${name}`.slice(0, 80),
      // La llave pública abre la ventana de Culqi en el navegador: para eso existe.
      publicKey: openSecret(key, storeId, row!.publicKeyEnc!),
    }
  })
}

export const culqiChargeInput = z.object({
  /** El código de la tarjeta que entrega la ventana de Culqi. */
  sourceId: z
    .string()
    .trim()
    .regex(/^tkn_(test|live)_[A-Za-z0-9]{1,80}$/),
  email: z.email().max(120),
})

/**
 * Cobra el pago de prueba con la llave secreta. La respuesta de Culqi es la comprobación: queda
 * pagado solo si entró por lo que valía y en la moneda de la tienda. Lo anota el sistema (el dueño
 * de la base), como el aviso de Mercado Pago. Si no se sabe si entró, no se cobra otra vez solo.
 */
export async function chargeCulqiTrial(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  trialId: string,
  input: z.infer<typeof culqiChargeInput>,
  deps: LinkDeps,
  now = new Date(),
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.culqi
  if (!key || !adapter) throw unavailable()
  if (!z.uuid().safeParse(trialId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese pago de prueba ya no está.")
  const prepared = await inStore(appDb, person, storeId, "settings", async (tx) => {
    const link = await linkStateIn(tx, storeId, now, "culqi")
    if (!link?.usable) throw new StoreError(409, "LINK_NOT_CONNECTED", "Primero conecta Culqi.")
    if (link.mode !== "test")
      throw new StoreError(409, "LINK_REAL_MODE", "El pago de prueba es solo en modo prueba.")
    const [trial] = await tx
      .select(trialColumns)
      .from(storePaymentLinkTrial)
      .where(
        and(
          eq(storePaymentLinkTrial.id, trialId),
          eq(storePaymentLinkTrial.storeId, storeId),
          eq(storePaymentLinkTrial.provider, "culqi"),
          gt(storePaymentLinkTrial.createdAt, link.row.connectedAt),
        ),
      )
    if (!trial) throw new StoreError(404, "NOT_FOUND", "Ese pago de prueba ya no está.")
    if (trial.paidAt) return { already: trial }
    const { name, currency } = await storeRow(tx, storeId)
    return { trial, name, currency, sealed: await linkTokenIn(tx, storeId, "culqi") }
  })
  if ("already" in prepared) return { kind: "paid" as const, trial: prepared.already }
  const { trial, name, currency, sealed } = prepared
  const result = await withLinkToken(deps, storeId, sealed, () =>
    adapter.charge(openSecret(key, storeId, sealed), {
      amountCents: trial.amountCents,
      currency,
      email: input.email,
      sourceId: input.sourceId,
      description: `Prueba de gestorIA · ${name}`,
      metadata: { gestoria_trial: trial.id },
    }),
  )
  if (result.kind === "declined") return { kind: "declined" as const, message: result.message }
  if (result.kind === "in_doubt")
    return {
      kind: "in_doubt" as const,
      message:
        "No sabemos si el pago de prueba entró. Míralo en CulqiPanel, en Transacciones, antes de probar otra vez.",
    }
  if (result.amountCents !== trial.amountCents || result.currency !== currency)
    return {
      kind: "in_doubt" as const,
      message:
        "Culqi cobró un monto o una moneda distintos a los de la prueba. Revísalo en CulqiPanel.",
    }
  const [paid] = await ownerDb
    .update(storePaymentLinkTrial)
    .set({ paidAt: new Date(), paidCents: result.amountCents, paymentRef: result.ref })
    .where(
      and(
        eq(storePaymentLinkTrial.id, trial.id),
        eq(storePaymentLinkTrial.storeId, storeId),
        isNull(storePaymentLinkTrial.paidAt),
      ),
    )
    .returning(trialColumns)
  return { kind: "paid" as const, trial: paid ?? trial }
}

export const culqiMethodsInput = z.object({
  methods: z.array(z.enum(GATEWAY_METHODS)).min(1).max(GATEWAY_METHODS.length),
})

/** Lo que cada pasarela ofrece en su ventana: lo demás no se puede encender en ella. */
export const PROVIDER_METHODS: Record<"culqi" | "izipay", readonly GatewayMethod[]> = {
  culqi: ["card", "yape", "wallet", "mobile_banking", "agent", "installments"],
  izipay: ["card", "yape", "wallet", "plin", "apple_pay"],
}

/**
 * Enciende o apaga cada forma de pago de una pasarela (lienzo de pasarelas: una integración trae
 * todo lo del proveedor y la tienda elige). Su ventana muestra solo las encendidas; las que la cuenta
 * de la tienda no tenga activadas, el proveedor no las cobra. Lo escribe el sistema tras revisar el
 * permiso: la conexión puede ser de otra persona del equipo.
 */
export async function setGatewayMethods(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  provider: "culqi" | "izipay",
  input: z.infer<typeof culqiMethodsInput>,
) {
  await inStore(appDb, person, storeId, "settings", async () => {})
  const offered = PROVIDER_METHODS[provider]
  const methods = offered.filter((method) => input.methods.includes(method))
  if (methods.length === 0)
    throw new StoreError(400, "BAD_INPUT", "Deja al menos una forma de pago encendida.")
  return ownerDb.transaction(async (tx) => {
    const [row] = await tx
      .update(storePaymentLink)
      .set({ methods: [...methods] })
      .where(and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, provider)))
      .returning({ methods: storePaymentLink.methods })
    if (!row)
      throw new StoreError(
        409,
        "LINK_NOT_CONNECTED",
        `Primero conecta ${provider === "culqi" ? "Culqi" : "Izipay"}.`,
      )
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.payment",
      subject: "Link de pago",
      detail: { provider, methods },
    })
    return { methods: row.methods }
  })
}

export const setCulqiMethods = (
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof culqiMethodsInput>,
) => setGatewayMethods(appDb, ownerDb, person, storeId, "culqi", input)
