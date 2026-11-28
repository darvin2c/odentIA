/**
 * El padrón del RUC: la razón social y la dirección fiscal con que figura un RUC, para proponerlas
 * en Datos de la tienda (lienzo aprobado el 28 nov, decisión 6). Es un adaptador: sin su clave
 * (`GESTORIA_DECOLECTA_TOKEN`) no se ofrece y se escriben a mano. Solo propone: lo que se guarda
 * lo decide la dueña en la pantalla. Solo el servidor lo llama, con el RUC y nada más de la tienda.
 */

export interface TaxRecord {
  legalName: string
  /** La dirección como la da el padrón; null si no la da (pasa en personas naturales). */
  address: string | null
}

export interface TaxRegistry {
  /** Lo que figura del RUC; null si no está. Lanza `RegistryUnavailable` si no se pudo mirar. */
  lookup(ruc: string): Promise<TaxRecord | null>
}

export class RegistryUnavailable extends Error {}

const DECOLECTA_URL = "https://api.decolecta.com/v1/sunat/ruc"
const TIMEOUT_MS = 6_000

const text = (value: unknown): string => {
  const clean = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
  return clean === "-" ? "" : clean
}

/** La dirección con su distrito, provincia y departamento, si no vienen ya escritos en ella. */
function addressOf(body: Record<string, unknown>): string | null {
  const street = text(body.direccion)
  if (!street) return null
  const place = [body.distrito, body.provincia, body.departamento].map(text).filter(Boolean)
  const district = place[0]
  if (!district || street.toUpperCase().includes(district.toUpperCase()))
    return street.slice(0, 250)
  return [street, ...place].join(", ").slice(0, 250)
}

/** decolecta (https://decolecta.gitbook.io/docs): datos de SUNAT con una clave propia. */
export function decolectaRegistry(token: string, fetcher: typeof fetch = fetch): TaxRegistry {
  return {
    async lookup(ruc) {
      let response: Response
      let body: unknown
      try {
        response = await fetcher(`${DECOLECTA_URL}?numero=${encodeURIComponent(ruc)}`, {
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
        // 404 y 422 («ruc no valido»): ese RUC no figura.
        if (response.status === 404 || response.status === 422) return null
        if (!response.ok) throw new RegistryUnavailable(`El padrón respondió ${response.status}`)
        body = await response.json()
      } catch (error) {
        if (error instanceof RegistryUnavailable) throw error
        throw new RegistryUnavailable("No se pudo mirar el padrón", { cause: error })
      }
      const record = (body ?? {}) as Record<string, unknown>
      const legalName = text(record.razon_social).slice(0, 160)
      // Lo de otro RUC no se propone.
      if (!legalName || text(record.numero_documento) !== ruc) return null
      return { legalName, address: addressOf(record) }
    },
  }
}
