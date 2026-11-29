import { z } from "zod"
import { API_URL } from "./auth-client"

/**
 * Invitación interna: el equipo de ventas manda a un cliente un enlace
 * `/register?invitacion=<token>` que, al abrir su clínica, le aplica el plan
 * negociado. Abrir una clínica no la pide: sin ella se abre igual, con la
 * prueba de siempre. Aquí se guarda el token para que sobreviva a verificar el
 * correo (que vuelve a otra pantalla) y viaja en la cabecera
 * `x-odentia-invitation` al crear la organización. El servidor decide: esto
 * solo la lleva. La clave donde se guarda conserva el nombre de antes: cambiarla
 * dejaría sin su plan negociado a quien esté a medio registro.
 */

const KEY = "odentia.founder-invitation"
/** La invitación vale 14 días: no tiene sentido guardarla más. */
const KEEP_MS = 14 * 86_400_000

export const SALES_INVITATION_HEADER = "x-odentia-invitation"

export function rememberInvitation(token: string): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ token, at: Date.now() }))
  } catch {
    // Sin almacenamiento, el token sigue en la dirección del enlace.
  }
}

export function storedInvitation(): string | null {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = z.object({ token: z.string().min(1), at: z.number() }).safeParse(JSON.parse(raw))
    if (!parsed.success || Date.now() - parsed.data.at > KEEP_MS) {
      window.localStorage.removeItem(KEY)
      return null
    }
    return parsed.data.token
  } catch {
    return null
  }
}

export function forgetInvitation(): void {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // Nada que borrar.
  }
}

const invitationSchema = z.object({
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  clinicName: z.string(),
  expiresAt: z.string(),
  offer: z.object({
    planName: z.string(),
    currency: z.string(),
    priceCents: z.number(),
    trialCreditCents: z.number(),
    trialDays: z.number(),
    discountPercent: z.number().nullable(),
    guaranteeMonths: z.number().nullable(),
  }),
})
export type SalesInvitation = z.infer<typeof invitationSchema>

/** La invitación vigente detrás del token, o null si venció, se usó o se anuló. */
export async function fetchInvitation(token: string): Promise<SalesInvitation | null> {
  const ask = (base: string) => fetch(`${API_URL}${base}/invitation/${encodeURIComponent(token)}`)
  let res = await ask("/api/public/website")
  // El panel se publica antes que la API (ADR 0136): mientras la de antes no tiene la dirección
  // nueva, lo desconocido responde 401 y se le pide en la de antes. Se quita en el cambio siguiente.
  if (res.status === 401) res = await ask("/api/public/founders")
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Error ${res.status}`)
  const body = (await res.json()) as { data?: unknown }
  return invitationSchema.parse(body.data ?? body)
}

export const invitationQuery = (token: string | null) => ({
  queryKey: ["public", "sales-invitation", token],
  queryFn: () => (token ? fetchInvitation(token) : Promise.resolve(null)),
  enabled: Boolean(token),
  staleTime: 60_000,
  retry: false,
})
