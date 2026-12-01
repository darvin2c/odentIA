/** El cliente del servidor, el de `@gestoria/sign-in`. */
export { API_URL, ApiError, api, SignedOut } from "@gestoria/sign-in/api"

export type StoreRole = "owner" | "admin" | "sales"

export interface MyStore {
  id: string
  name: string
  /** Dirección web vigente (`calzadosrosa` → `calzadosrosa.gestoria24.com`); null si aún no tiene. */
  link: string | null
  /** Versión del logo guardado, si tiene; null muestra la inicial en «Elige tu tienda». */
  logo: { version: number } | null
  currency: string
  /** La hora de la tienda (IANA, «America/Lima»): con ella se cuenta «hoy». */
  timeZone: string
  /** ISO 3166-1 alfa-2, si lo dijo. */
  country: string | null
  /** El color de «Tu marca» (`#be185d`): pinta la app de todo el equipo. Null: el de gestorIA. */
  brandColor: string | null
  /**
   * Una tienda de demo que armó la administración para presentar gestorIA (ADR 0254): sus
   * clientas y pedidos son de ejemplo. La franja de arriba lo dice.
   */
  demo?: boolean
  /** «support»: soporte de gestorIA con una entrada aceptada, solo a mirar. */
  role: StoreRole | "support"
  permissions: string[]
  /** Hasta cuándo puede mirar soporte; null si es del equipo. */
  supportUntil: string | null
  /** Es la única persona con el rol de Dueño: antes de cerrar su cuenta, se lo da a otra. */
  onlyOwner: boolean
  /** Puede salir de esta tienda desde «Elige tu tienda» (no es Dueño ni soporte). */
  canLeave: boolean
}

/** Cómo terminó una entrada de soporte (ADR 0219). */
export type SupportEnding = "expired" | "revoked" | "left" | "rejected" | "unanswered"

/**
 * La entrada de soporte de gestorIA a la tienda, como la ve el equipo. El Dueño y un
 * Administrador la ven entera; Ventas, solo quién mira ahora y hasta cuándo (sin lo demás).
 */
export interface SupportAccess {
  id: string
  staffName: string
  status: "requested" | "active" | "ended" | "rejected"
  expiresAt: string | null
  usedAt: string | null
  minutes?: number
  reason?: string
  requestedAt?: string
  answeredAt?: string | null
  /** Quién la dejó entrar o dijo que no, y su nombre (si sigue en el equipo). */
  answeredBy?: string | null
  answeredByName?: string | null
  ending?: { reason: SupportEnding; at: string; by: string | null; byName: string | null } | null
}

/** Cómo está la entrada de quien es soporte, dicho por el servidor (ADR 0219). */
export type MySupportState =
  | { state: "pending"; requestedAt: string }
  | { state: "code_required"; until: string }
  | { state: "can_view"; until: string }
  | { state: "ended"; reason: SupportEnding; at: string; byName: string | null }

export interface MyInvitation {
  id: string
  role: StoreRole
  expiresAt: string
  storeId: string
  storeName: string
  invitedBy: string | null
}

export interface Me {
  person: { userId: string; email: string; name: string }
  stores: MyStore[]
  invitations: MyInvitation[]
}

export interface TeamMember {
  userId: string
  role: StoreRole
  since: string
  name: string
  email: string
  image: string | null
}

export interface PendingInvitation {
  id: string
  email: string
  role: StoreRole
  expiresAt: string
  createdAt: string
  expired: boolean
  /** Cómo la llama la tienda hasta que entra con su cuenta. */
  name: string | null
  /** Su celular en E.164, para enviarle la invitación por WhatsApp. */
  phone: string | null
  /** Cuándo se abrió el WhatsApp con ella: «enviada por ti», nunca que llegó. */
  sharedAt: string | null
  /** Quién abrió ese WhatsApp. */
  sharedBy: string | null
}

/** Los nombres de cada rol y lo que puede (decisión 7 del lienzo B), como los ve la persona. */
export const ROLES: Record<StoreRole | "support", { name: string; can: string }> = {
  support: {
    name: "Soporte de gestorIA",
    can: "Solo mira la tienda, su equipo y su catálogo, mientras la tienda lo deja.",
  },
  owner: { name: "Dueño", can: "Todo, también el plan y los pagos a gestorIA." },
  admin: { name: "Administrador", can: "Todo menos el plan. No toca al Dueño." },
  sales: { name: "Ventas", can: "Atiende, confirma pagos y entrega. No cambia la configuración." },
}

export function invitationLink(id: string): string {
  return `${window.location.origin}/invitation/${id}`
}
