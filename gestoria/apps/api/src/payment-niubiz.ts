import { StoreError } from "./stores.js"

/**
 * Niubiz (lienzo de pasarelas; la última de las tres de Perú): su «Botón de pago web» (`checkout.js`)
 * se abre dentro de la página del pedido de gestorIA. Lo confirmado en su documentación oficial
 * (desarrolladores.niubiz.com.pe: «Botón de pago web», «API de seguridad», «Token de sesión» y
 * «API de autorización», 30 nov 2026):
 * - Ambientes: pruebas `https://apisandbox.vnforappstest.com` y producción `https://apiprod.vnforapps.com`;
 *   el programa de la ventana, `static-content-qas.vnforapps.com/env/sandbox/js/checkout.js` y
 *   `static-content.vnforapps.com/v2/js/checkout.js`. Toda llamada a su API va de servidor a servidor.
 * - Seguridad: `GET /api.security/v1/security` con usuario y contraseña (Basic) → 201 con el permiso
 *   en texto (vale 60 minutos); 401, credenciales que no reconoce.
 * - Sesión: `POST /api.ecommerce/v2/ecommerce/token/session/{merchantId}` con `channel` «web», el monto,
 *   `antifraud.clientIp` y `dataMap` → `sessionKey`. Sirve una vez.
 * - La ventana devuelve un `transactionToken` (o, con PagoEfectivo, el código CIP).
 * - Autorización: `POST /api.authorization/v3/authorization/ecommerce/{merchantId}` con `order.tokenId`,
 *   `purchaseNumber` (hasta 12 caracteres, único), el monto y la moneda. Aprobado: `dataMap.STATUS`
 *   «Authorized» con `ACTION_CODE` «000». Rechazado: 400 «Not Authorized». El mismo pedido repetido
 *   responde 406 (política de idempotencia). Más de 60 segundos: 504.
 *
 * Lo que NO tiene (por eso hay cosas que gestorIA no puede hacer con Niubiz, y la pantalla lo dice):
 * - No publica una consulta del estado de una venta: si la autorización no responde, gestorIA no puede
 *   preguntarle si cobró. Queda en duda y una persona lo revisa en su portal (comercio.niubiz.com.pe).
 *   Nunca se vuelve a autorizar sola.
 * - Las formas de pago de la ventana (Yape, QR, Plin, cuotas, Cuotéalo, PagoEfectivo) las enciende
 *   Niubiz en el contrato del comercio: no hay un dato del programa para elegirlas.
 * - El aviso de PagoEfectivo llega sin firma y no hay cómo consultarlo: gestorIA no lo da por pagado.
 */

export type NiubizMode = "test" | "live"

const HOSTS: Record<NiubizMode, string> = {
  test: "https://apisandbox.vnforappstest.com",
  live: "https://apiprod.vnforapps.com",
}

/** El programa de la ventana, en cada ambiente. */
export const NIUBIZ_SDK: Record<NiubizMode, string> = {
  test: "https://static-content-qas.vnforapps.com/env/sandbox/js/checkout.js",
  live: "https://static-content.vnforapps.com/v2/js/checkout.js",
}

/** La autorización espera hasta 60 segundos del lado de Niubiz; se le da un poco más. */
const AUTHORIZE_TIMEOUT_MS = 70_000
const TIMEOUT_MS = 15_000

export interface NiubizCredentials {
  mode: NiubizMode
  /** El código de comercio (9 cifras). */
  merchantId: string
  /** El usuario y la contraseña de la API que entrega Niubiz. */
  user: string
  password: string
}

export const NIUBIZ_MERCHANT_ID = /^[0-9]{9}$/
/** El número de compra: hasta 12 caracteres; gestorIA usa 12 cifras. */
export const NIUBIZ_PURCHASE_NUMBER = /^[0-9]{12}$/
/** El código que devuelve la ventana (32 caracteres según Niubiz; se acepta un margen). */
export const NIUBIZ_TRANSACTION_TOKEN = /^[A-Za-z0-9-]{16,64}$/

export type NiubizAuthorization =
  | {
      kind: "authorized"
      /** El número de la transacción en Niubiz. */
      ref: string
      purchaseNumber: string
      amountCents: number
      currency: string
    }
  | { kind: "declined"; message: string }
  | { kind: "in_doubt"; message: string }

export interface NiubizAdapter {
  /** El permiso de la API (vale una hora). «sin_permiso» si no reconoce el usuario o la contraseña. */
  accessToken(
    credentials: NiubizCredentials,
  ): Promise<{ kind: "ok"; token: string } | { kind: "sin_permiso" }>
  /** La sesión de la ventana (sirve una vez), por el monto exacto. */
  session(
    credentials: NiubizCredentials,
    accessToken: string,
    input: { amountCents: number; clientIp: string; email?: string | null },
  ): Promise<{ kind: "ok"; sessionKey: string } | { kind: "sin_permiso" } | { kind: "rejected" }>
  /**
   * Autoriza el pago con el código de la ventana (dinero). Se llama una sola vez por código: lo que
   * no se sabe vuelve «in_doubt», nunca se reintenta.
   */
  authorize(
    credentials: NiubizCredentials,
    accessToken: string,
    input: {
      transactionToken: string
      purchaseNumber: string
      amountCents: number
      currency: string
    },
  ): Promise<NiubizAuthorization>
}

/**
 * Lo que se guarda cifrado de Niubiz es un solo secreto con el usuario y la contraseña de su API
 * (`niubizSecret`); el código de comercio va aparte (`provider_user_id`).
 */
export function niubizSecret(user: string, password: string): string {
  return JSON.stringify({ user, password })
}

/** Las credenciales, del secreto ya abierto; null si no se puede leer. */
export function niubizCredentialsOf(
  secret: string,
  merchantId: string,
  mode: NiubizMode,
): NiubizCredentials | null {
  try {
    const parsed = JSON.parse(secret) as { user?: unknown; password?: unknown }
    if (typeof parsed.user !== "string" || typeof parsed.password !== "string") return null
    return { mode, merchantId, user: parsed.user, password: parsed.password }
  } catch {
    return null
  }
}

/** El monto como lo pide Niubiz: número con dos decimales. */
export function niubizAmount(cents: number): number {
  return Math.round(cents) / 100
}

function centsOf(amount: unknown): number | null {
  const text = typeof amount === "number" ? amount.toFixed(2) : String(amount ?? "")
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(text)) return null
  return Math.round(Number(text) * 100)
}

function unreachable(): StoreError {
  return new StoreError(
    409,
    "LINK_PROVIDER",
    "Niubiz no respondió. Inténtalo de nuevo en un momento.",
  )
}

export function niubiz(fetcher: typeof fetch = fetch): NiubizAdapter {
  return {
    async accessToken(credentials) {
      let response: Response
      try {
        response = await fetcher(`${HOSTS[credentials.mode]}/api.security/v1/security`, {
          method: "GET",
          headers: {
            authorization: `Basic ${Buffer.from(`${credentials.user}:${credentials.password}`).toString("base64")}`,
            accept: "text/plain",
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        throw unreachable()
      }
      const text = (await response.text().catch(() => "")).trim()
      if (
        (response.status === 200 || response.status === 201) &&
        /^[A-Za-z0-9._-]{20,4000}$/.test(text)
      )
        return { kind: "ok", token: text }
      if (response.status === 401 || response.status === 403) return { kind: "sin_permiso" }
      throw unreachable()
    },

    async session(credentials, accessToken, input) {
      let response: Response
      try {
        response = await fetcher(
          `${HOSTS[credentials.mode]}/api.ecommerce/v2/ecommerce/token/session/${credentials.merchantId}`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              authorization: accessToken,
            },
            body: JSON.stringify({
              channel: "web",
              amount: niubizAmount(input.amountCents),
              antifraud: {
                clientIp: input.clientIp,
                merchantDefineData: {
                  ...(input.email ? { MDD4: input.email } : {}),
                  MDD75: "Invitado",
                },
              },
              dataMap: {},
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
        )
      } catch {
        throw unreachable()
      }
      const body = (await response.json().catch(() => ({}))) as { sessionKey?: unknown }
      if (response.ok && typeof body.sessionKey === "string" && body.sessionKey.length >= 16)
        return { kind: "ok", sessionKey: body.sessionKey }
      if (response.status === 401 || response.status === 403) return { kind: "sin_permiso" }
      if (
        response.status >= 400 &&
        response.status < 500 &&
        response.status !== 408 &&
        response.status !== 429
      )
        return { kind: "rejected" }
      throw unreachable()
    },

    async authorize(credentials, accessToken, input) {
      const doubt = (message: string): NiubizAuthorization => ({ kind: "in_doubt", message })
      let response: Response
      try {
        response = await fetcher(
          `${HOSTS[credentials.mode]}/api.authorization/v3/authorization/ecommerce/${credentials.merchantId}`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              authorization: accessToken,
            },
            body: JSON.stringify({
              channel: "web",
              captureType: "manual",
              countable: true,
              order: {
                tokenId: input.transactionToken,
                purchaseNumber: input.purchaseNumber,
                amount: niubizAmount(input.amountCents),
                currency: input.currency,
              },
            }),
            signal: AbortSignal.timeout(AUTHORIZE_TIMEOUT_MS),
          },
        )
      } catch {
        // Se cortó o no respondió a tiempo: no se sabe si autorizó.
        return doubt("Niubiz no respondió si el pago entró.")
      }
      const body = (await response.json().catch(() => null)) as {
        order?: {
          purchaseNumber?: unknown
          amount?: unknown
          authorizedAmount?: unknown
          currency?: unknown
          transactionId?: unknown
        }
        dataMap?: Record<string, unknown>
        data?: Record<string, unknown>
        errorMessage?: unknown
      } | null
      if (response.status === 200 && body) {
        const map = body.dataMap ?? {}
        const status = String(map.STATUS ?? "")
        const code = String(map.ACTION_CODE ?? "")
        if (status === "Authorized" && code === "000") {
          const amountCents = centsOf(body.order?.authorizedAmount ?? body.order?.amount)
          const ref = String(map.TRANSACTION_ID ?? body.order?.transactionId ?? "")
          const currency = String(body.order?.currency ?? "")
          const purchaseNumber = String(body.order?.purchaseNumber ?? input.purchaseNumber)
          // Autorizó pero no se puede leer por cuánto: lo revisa una persona.
          if (amountCents === null || !ref || !/^[A-Z]{3}$/.test(currency))
            return doubt("Niubiz autorizó el pago, pero no dijo bien por cuánto.")
          return { kind: "authorized", ref, purchaseNumber, amountCents, currency }
        }
        if (status === "Not Authorized" || status === "Voided" || status === "Rejected")
          return { kind: "declined", message: declinedText(map) }
        return doubt("Niubiz respondió algo que no se entiende.")
      }
      // Rechazado: Niubiz dice «Not Authorized».
      if (response.status === 400)
        return { kind: "declined", message: declinedText(body?.data ?? {}) }
      // 401: no reconoció el permiso; no autorizó.
      if (response.status === 401 || response.status === 403)
        return { kind: "declined", message: "El pago en línea no está disponible ahora." }
      // 406 (el mismo pedido ya llegó antes), 408, 429, 5xx o 504: no se sabe.
      return doubt("Niubiz no respondió si el pago entró.")
    },
  }
}

/** Lo que se le dice a la clienta de un rechazo: el texto de Niubiz si lo da, corto. */
function declinedText(map: Record<string, unknown>): string {
  const said = String(map.ACTION_DESCRIPTION ?? "").trim()
  return said && said.length <= 120
    ? `Niubiz no aprobó el pago: ${said}. Prueba con otra tarjeta u otra forma de pagar.`
    : "Niubiz no aprobó el pago. Prueba con otra tarjeta u otra forma de pagar."
}
