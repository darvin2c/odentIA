import { StoreError } from "./stores.js"

/**
 * Culqi (lienzo de pasarelas, tablero 05): la clienta abre su ventana (Checkout Custom,
 * `js.culqi.com/checkout-js`) con la llave pública de la tienda; con tarjeta, la ventana entrega un
 * código (`tkn_…`) y gestorIA crea el cargo desde el servidor con la llave secreta
 * (`POST https://api.culqi.com/v2/charges`). Así gestorIA sabe qué se pagó sin leer ningún aviso:
 * la respuesta del cargo, de la API de Culqi, es la comprobación.
 *
 * Lo confirmado en su documentación (29 nov 2026): las llaves son `pk_(test|live)_…` y
 * `sk_(test|live)_…` (CulqiPanel › Desarrollo › API Keys); la misma API atiende prueba y real
 * según la llave; el monto va en céntimos; un cargo exitoso responde 201 con `object: "charge"`;
 * una tarjeta rechazada, 402 con `type: "card_error"`; una llave que no sirve, 401; y un 200 pide
 * los datos de 3DS (no hubo cargo). Sin `order`, la ventana solo muestra tarjetas.
 *
 * Lo que su documentación no confirma, y por eso no se supone: una clave para no cobrar dos veces
 * (si el cargo se corta, no se sabe si entró y no se reintenta: lo mira una persona en CulqiPanel);
 * la «orden» para Yape (queda «pronto»); validar la llave pública desde el servidor (lo prueba el
 * pago de prueba).
 */

export interface CulqiChargeInput {
  amountCents: number
  currency: string
  /** El correo que la clienta escribió en la ventana de Culqi: Culqi lo pide para cobrar. */
  email: string
  /** El código de la tarjeta que entregó la ventana (`tkn_…`). Sirve una vez. */
  sourceId: string
  description: string
  /** Lo que el cargo lleva para reconocerlo en CulqiPanel (a lo más 20 pares). */
  metadata: Record<string, string>
}

/**
 * Lo que respondió Culqi al cobrar: entró (con su número, monto y moneda leídos de la respuesta),
 * no entró (con lo que se le dice a la clienta), o no se sabe (se cortó, tardó o respondió con un
 * error suyo). Lo que no se sabe no se cobra otra vez solo.
 */
export type CulqiCharge =
  | { kind: "paid"; ref: string; amountCents: number; currency: string }
  | { kind: "declined"; message: string }
  | { kind: "in_doubt"; message: string }

/** Una orden de Culqi (billeteras, banca móvil, agentes y Cuotéalo), leída de su API. */
export interface CulqiOrder {
  id: string
  /** created · pending · paid · expired · deleted (según su contrato). */
  state: string
  amountCents: number
  currency: string
  /** El número que le puso gestorIA: el id del intento de pago. */
  orderNumber: string
}

export interface CulqiOrderInput {
  amountCents: number
  currency: string
  description: string
  /** Único en la cuenta de Culqi, hasta 36: el id del intento de pago. */
  orderNumber: string
  expiresAt: Date
  client: { firstName: string; lastName: string; email: string; phone: string }
  metadata: Record<string, string>
}

export interface CulqiAdapter {
  /** Si Culqi reconoce la llave secreta; «sin_permiso» si responde que no sirve (401). */
  check(secretKey: string): Promise<"ok" | "sin_permiso">
  /** Crea el cargo con el código de la tarjeta o de Yape. Un corte responde «in_doubt». */
  charge(secretKey: string, input: CulqiChargeInput): Promise<CulqiCharge>
  /**
   * Crea la orden con que la clienta paga en su app o en un agente. Su número es único: pedirla
   * otra vez con el mismo no crea otra, Culqi la rechaza (y se lee la que hay).
   */
  createOrder?(
    secretKey: string,
    input: CulqiOrderInput,
  ): Promise<{ kind: "created"; id: string } | { kind: "rejected"; message: string }>
  /** La orden, leída de Culqi; null si su cuenta no la conoce. */
  order?(secretKey: string, id: string): Promise<CulqiOrder | null>
  /** Anula una orden que nadie pagó; false si Culqi no la anuló (o no contestó). */
  deleteOrder?(secretKey: string, id: string): Promise<boolean>
}

export const CULQI_ORDER_ID = /^ord_(test|live)_[A-Za-z0-9]{1,80}$/
/** Lo mínimo y máximo de una orden de Culqi (en céntimos, según su contrato). */
export const CULQI_ORDER_MIN = 600
export const CULQI_ORDER_MAX = 700_000

const API = "https://api.culqi.com"
/** Lo que dura una llamada a Culqi antes de rendirse. */
const TIMEOUT_MS = 15_000

export const CULQI_PUBLIC_KEY = /^pk_(test|live)_[A-Za-z0-9]{8,80}$/
export const CULQI_SECRET_KEY = /^sk_(test|live)_[A-Za-z0-9]{8,80}$/

/** Prueba o de verdad lo dice la llave: `_test_` es de prueba, `_live_` de verdad. */
export function culqiModeOf(key: string): "test" | "live" {
  return key.includes("_live_") ? "live" : "test"
}

/**
 * Lo que se ve mal en las dos llaves antes de preguntar a Culqi (tablero 05: el campo reconoce al
 * momento el dato equivocado). Cada mensaje va en el campo que corrige.
 */
export function culqiKeysProblem(
  publicKey: string,
  secretKey: string,
  mode: "test" | "live",
): { publicKey?: string; secretKey?: string } | null {
  const where = mode === "live" ? "de producción (_live_)" : "de prueba (_test_)"
  const problems: { publicKey?: string; secretKey?: string } = {}
  if (!publicKey) problems.publicKey = "Pega aquí la llave pública: empieza con pk_."
  else if (publicKey.startsWith("sk_"))
    problems.publicKey =
      "Esa es la llave secreta (empieza con sk_). Aquí va la pública, la que empieza con pk_."
  else if (!CULQI_PUBLIC_KEY.test(publicKey))
    problems.publicKey =
      "Eso no parece una llave pública de Culqi: empieza con pk_test_ o pk_live_."
  if (!secretKey) problems.secretKey = "Pega aquí la llave secreta: empieza con sk_."
  else if (secretKey.startsWith("pk_"))
    problems.secretKey =
      "Esa es otra vez la pública (empieza con pk_). Toca «Ver» en la fila de la llave secreta y copia la que empieza con sk_."
  else if (!CULQI_SECRET_KEY.test(secretKey))
    problems.secretKey =
      "Eso no parece una llave secreta de Culqi: empieza con sk_test_ o sk_live_."
  if (problems.publicKey || problems.secretKey) return problems
  if (culqiModeOf(publicKey) !== culqiModeOf(secretKey))
    return {
      secretKey:
        "Las dos llaves tienen que ser del mismo ambiente: las dos _test_ o las dos _live_.",
    }
  if (culqiModeOf(secretKey) !== mode)
    return {
      secretKey:
        mode === "live"
          ? `Para cobrar de verdad copia las llaves ${where}, en CulqiPanel con «Producción».`
          : `Para probar, copia las llaves ${where}: con ellas no se cobra dinero de verdad.`,
    }
  return null
}

function unreachable(): StoreError {
  return new StoreError(
    409,
    "LINK_PROVIDER",
    "Culqi no respondió. Inténtalo de nuevo en un momento.",
  )
}

/** Culqi ya no reconoce la llave secreta de la tienda al usarla. */
export const CULQI_REVOKED = "LINK_REVOKED"

export function culqi(fetcher: typeof fetch = fetch): CulqiAdapter {
  const headers = (secretKey: string) => ({
    authorization: `Bearer ${secretKey}`,
    "content-type": "application/json",
    accept: "application/json",
  })
  return {
    async check(secretKey) {
      let response: Response
      try {
        // No hay una consulta solo para revisar la llave: la lista de cargos pide solo la llave
        // secreta y no cambia nada (`limit=1`).
        response = await fetcher(`${API}/v2/charges?limit=1`, {
          headers: headers(secretKey),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        throw unreachable()
      }
      if (response.status === 401) return "sin_permiso"
      if (!response.ok) throw unreachable()
      return "ok"
    },
    async charge(secretKey, input) {
      let response: Response
      try {
        response = await fetcher(`${API}/v2/charges`, {
          method: "POST",
          headers: headers(secretKey),
          body: JSON.stringify({
            amount: input.amountCents,
            currency_code: input.currency,
            email: input.email,
            source_id: input.sourceId,
            description: input.description.slice(0, 80),
            metadata: input.metadata,
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        // Se cortó o tardó: Culqi pudo cobrar. No se reintenta.
        return { kind: "in_doubt", message: "Culqi no respondió a tiempo." }
      }
      const body = (await response.json().catch(() => ({}))) as {
        object?: string
        id?: string
        amount?: number
        currency?: string
        currency_code?: string
        type?: string
        user_message?: string
        outcome?: { type?: string }
        response_code?: string
      }
      if (response.status === 401)
        throw new StoreError(
          409,
          CULQI_REVOKED,
          "Culqi ya no reconoce la llave secreta de la tienda. Vuelve a conectarla en Configuración › Integraciones › Culqi.",
        )
      if (response.status === 201) {
        const currency = body.currency ?? body.currency_code ?? ""
        const failed =
          (body.outcome?.type && body.outcome.type !== "venta_exitosa") ||
          (body.response_code && body.response_code !== "venta_exitosa")
        if (
          body.object !== "charge" ||
          typeof body.id !== "string" ||
          !/^chr_(test|live)_[A-Za-z0-9]{1,80}$/.test(body.id) ||
          typeof body.amount !== "number" ||
          failed
        )
          // Cobró algo que no se reconoce: lo mira una persona, nunca se da por pagado.
          return { kind: "in_doubt", message: "Culqi respondió un cargo que no se reconoce." }
        return { kind: "paid", ref: body.id, amountCents: body.amount, currency }
      }
      // 200: Culqi pide los datos de 3DS; el cargo no se hizo. Esa verificación todavía no está.
      if (response.status === 200)
        return {
          kind: "declined",
          message:
            "Tu banco pide un paso más que esta página todavía no hace. Prueba con otra tarjeta o paga de otra forma.",
        }
      // 402 (tarjeta rechazada) y 400/422 (datos): no hubo cargo.
      if (response.status === 402 || response.status === 400 || response.status === 422)
        return {
          kind: "declined",
          message:
            body.type === "card_error" && body.user_message
              ? body.user_message.slice(0, 200)
              : "Culqi no aceptó el pago. Revisa los datos o prueba con otra tarjeta.",
        }
      // 429: Culqi no atendió (demasiadas a la vez); no cobró. (También para la orden.)
      if (response.status === 429)
        return { kind: "declined", message: "Culqi está ocupado. Prueba otra vez en un momento." }
      // 5xx u otro: no se sabe si cobró.
      return { kind: "in_doubt", message: `Culqi respondió ${response.status}.` }
    },
    async createOrder(secretKey, input) {
      let response: Response
      try {
        response = await fetcher(`${API}/v2/orders`, {
          method: "POST",
          headers: headers(secretKey),
          body: JSON.stringify({
            amount: input.amountCents,
            currency_code: input.currency,
            description: input.description.slice(0, 80).padEnd(5, "."),
            order_number: input.orderNumber,
            // En segundos Unix, como lo pide su contrato; tiene que ser futura.
            expiration_date: String(Math.floor(input.expiresAt.getTime() / 1000)),
            client_details: {
              first_name: input.client.firstName.slice(0, 50).padEnd(2, "."),
              last_name: input.client.lastName.slice(0, 50).padEnd(2, "."),
              email: input.client.email,
              phone_number: input.client.phone.slice(0, 15),
            },
            confirm: true,
            metadata: input.metadata,
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        throw unreachable()
      }
      if (response.status === 401)
        throw new StoreError(
          409,
          CULQI_REVOKED,
          "Culqi ya no reconoce la llave secreta de la tienda.",
        )
      const body = (await response.json().catch(() => ({}))) as {
        id?: string
        user_message?: string
        merchant_message?: string
      }
      if (response.status === 201 && typeof body.id === "string" && CULQI_ORDER_ID.test(body.id))
        return { kind: "created", id: body.id }
      if (response.status >= 500) throw unreachable()
      return {
        kind: "rejected",
        message: (body.user_message ?? "Culqi no abrió ese pago. Prueba con tarjeta.").slice(
          0,
          200,
        ),
      }
    },
    async order(secretKey, id) {
      if (!CULQI_ORDER_ID.test(id)) return null
      let response: Response
      try {
        response = await fetcher(`${API}/v2/orders/${encodeURIComponent(id)}`, {
          headers: headers(secretKey),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch {
        throw unreachable()
      }
      if (response.status === 404) return null
      if (response.status === 401)
        throw new StoreError(
          409,
          CULQI_REVOKED,
          "Culqi ya no reconoce la llave secreta de la tienda.",
        )
      if (!response.ok) throw unreachable()
      const body = (await response.json().catch(() => ({}))) as {
        id?: string
        state?: string
        amount?: number
        currency_code?: string
        order_number?: string
      }
      if (body.id !== id || typeof body.amount !== "number") return null
      return {
        id,
        state: String(body.state ?? ""),
        amountCents: body.amount,
        currency: String(body.currency_code ?? ""),
        orderNumber: String(body.order_number ?? ""),
      }
    },
    async deleteOrder(secretKey, id) {
      if (!CULQI_ORDER_ID.test(id)) return false
      try {
        const response = await fetcher(`${API}/v2/orders/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: headers(secretKey),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        // 404: Culqi ya no la tiene; para gestorIA es lo mismo que anulada.
        return response.status === 204 || response.status === 404 || response.ok
      } catch {
        return false
      }
    },
  }
}
