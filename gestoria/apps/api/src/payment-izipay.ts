import { createHmac, timingSafeEqual } from "node:crypto"
import { StoreError } from "./stores.js"

/**
 * Izipay (lienzo de pasarelas, tablero 04): su ventana de pago (el «nuevo botón de pagos», su
 * programa web `checkout.izipay.pe`) se abre dentro de la página del pedido de gestorIA. gestorIA
 * pide desde su servidor un permiso de un solo uso (`/security/v1/Token/Generate`, vale 15 minutos)
 * con el código de comercio y la «Clave API» de la tienda; la ventana lo usa con la «Clave pública».
 *
 * Lo confirmado en su documentación oficial (developers.izipay.pe, su contrato `api-v1-esp.yaml` y
 * la página de parámetros del programa web, 29 nov 2026):
 * - Ambientes: integración `https://sandbox-api-pw.izipay.pe` y producción `https://api-pw.izipay.pe`.
 * - El número de pedido va de 5 a 15 caracteres; el monto, como texto con dos decimales («149.00»).
 * - Las formas de pago de la ventana (`config.order.payMethod`, separadas por coma): CARD, QR,
 *   APPLE_PAY, YAPE_CODE y PAGO_PUSH (Plin).
 * - La firma de la respuesta y del aviso: HMAC-SHA256 de `payloadHttp` con la «Clave Hash», en
 *   base64, comparada con `signature`.
 * - La orden se consulta con `/orderinfo/v1/Transaction/Search` (`merchantCode`, `numberOrden`, con
 *   un permiso del mismo `transactionId`); «Autorizado» en `stateMessage` es el pago aprobado.
 *
 * gestorIA nunca da un pedido por pagado solo por la firma: además le pregunta a Izipay por la orden y
 * comprueba el monto, la moneda y el número.
 */

export type IzipayMode = "test" | "live"

const HOSTS: Record<IzipayMode, string> = {
  test: "https://sandbox-api-pw.izipay.pe",
  live: "https://api-pw.izipay.pe",
}

/** El programa de la ventana, en cada ambiente. */
export const IZIPAY_SDK: Record<IzipayMode, string> = {
  test: "https://sandbox-checkout.izipay.pe/payments/v1/js/index.js",
  live: "https://checkout.izipay.pe/payments/v1/js/index.js",
}

const TIMEOUT_MS = 15_000

export interface IzipayCredentials {
  mode: IzipayMode
  merchantCode: string
  /** La «Clave API» del nuevo botón de pagos: solo sirve para pedir el permiso. */
  apiKey: string
}

export interface IzipayOrder {
  orderNumber: string
  /** «Autorizado» es el pago aprobado. */
  state: string
  amountCents: number
  currency: string
  /** El número de la operación en Izipay. */
  ref: string
}

export interface IzipayAdapter {
  /**
   * Pide el permiso de un solo uso para abrir la ventana (o para consultar una orden). «sin_permiso»
   * si Izipay rechaza el código de comercio o la clave.
   */
  token(
    credentials: IzipayCredentials,
    input: { transactionId: string; orderNumber: string; amountCents: number },
  ): Promise<{ kind: "ok"; token: string } | { kind: "sin_permiso" } | { kind: "rejected" }>
  /** La orden, leída de Izipay; null si no la conoce. */
  order(credentials: IzipayCredentials, orderNumber: string): Promise<IzipayOrder | null>
}

export const IZIPAY_MERCHANT_CODE = /^[0-9]{4,15}$/
export const IZIPAY_ORDER_NUMBER = /^[A-Za-z0-9]{5,15}$/

/** El monto como lo pide Izipay: texto con dos decimales, sin separador de miles. */
export function izipayAmount(cents: number): string {
  return (cents / 100).toFixed(2)
}

function centsOf(amount: unknown): number | null {
  const text = typeof amount === "number" ? amount.toFixed(2) : String(amount ?? "")
  if (!/^\d{1,11}(\.\d{1,2})?$/.test(text)) return null
  return Math.round(Number(text) * 100)
}

/**
 * La firma de Izipay (respuesta de la ventana y aviso): HMAC-SHA256 de `payloadHttp` con la Clave
 * Hash, en base64. Se compara en tiempo constante.
 */
export function izipaySignatureOk(
  hashKey: string,
  payloadHttp: string,
  signature: string,
): boolean {
  const expected = createHmac("sha256", Buffer.from(hashKey, "utf8"))
    .update(Buffer.from(payloadHttp, "utf8"))
    .digest()
  const given = Buffer.from(signature, "base64")
  return given.length === expected.length && timingSafeEqual(given, expected)
}

function unreachable(): StoreError {
  return new StoreError(
    409,
    "LINK_PROVIDER",
    "Izipay no respondió. Inténtalo de nuevo en un momento.",
  )
}

export function izipay(fetcher: typeof fetch = fetch): IzipayAdapter {
  async function token(
    credentials: IzipayCredentials,
    input: { transactionId: string; orderNumber: string; amountCents: number },
  ): Promise<{ kind: "ok"; token: string } | { kind: "sin_permiso" } | { kind: "rejected" }> {
    let response: Response
    try {
      response = await fetcher(`${HOSTS[credentials.mode]}/security/v1/Token/Generate`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          transactionId: input.transactionId,
        },
        body: JSON.stringify({
          requestSource: "ECOMMERCE",
          merchantCode: credentials.merchantCode,
          orderNumber: input.orderNumber,
          publicKey: credentials.apiKey,
          amount: izipayAmount(input.amountCents),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw unreachable()
    }
    const body = (await response.json().catch(() => ({}))) as {
      code?: string
      response?: { token?: string }
    }
    if (response.ok && body.code === "00" && typeof body.response?.token === "string")
      return { kind: "ok", token: body.response.token }
    // 401/403: no reconoce el código de comercio o la clave. Otro 4xx (un dato que no le gustó) no
    // prueba que las claves dejaron de servir; 408 y 429 son «no respondió».
    if (response.status === 401 || response.status === 403) return { kind: "sin_permiso" }
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      response.status !== 429
    )
      return { kind: "rejected" }
    throw unreachable()
  }
  return {
    token,
    async order(credentials, orderNumber) {
      if (!IZIPAY_ORDER_NUMBER.test(orderNumber)) return null
      const permit = await token(credentials, {
        transactionId: orderNumber,
        orderNumber,
        amountCents: 0,
      })
      if (permit.kind === "rejected") throw unreachable()
      if (permit.kind !== "ok")
        throw new StoreError(
          409,
          "LINK_REVOKED",
          "Izipay ya no reconoce las claves de la tienda. Vuelve a conectarla en Configuración › Integraciones › Izipay.",
        )
      let response: Response
      try {
        response = await fetcher(`${HOSTS[credentials.mode]}/orderinfo/v1/Transaction/Search`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            authorization: `Bearer ${permit.token}`,
            transactionId: orderNumber,
          },
          body: JSON.stringify({
            merchantCode: credentials.merchantCode,
            numberOrden: orderNumber,
            language: "ESP",
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        throw unreachable()
      }
      if (response.status === 404) return null
      if (response.status >= 500) throw unreachable()
      const body = (await response.json().catch(() => ({}))) as {
        code?: string
        response?: {
          order?: {
            orderNumber?: string
            stateMessage?: string
            amount?: unknown
            currency?: string
            uniqueId?: string
          }[]
        }
      }
      const found = body.response?.order?.find((item) => item.orderNumber === orderNumber)
      if (!found) return null
      const amountCents = centsOf(found.amount)
      if (amountCents === null) return null
      return {
        orderNumber,
        state: String(found.stateMessage ?? ""),
        amountCents,
        currency: String(found.currency ?? ""),
        ref: String(found.uniqueId ?? orderNumber),
      }
    },
  }
}
