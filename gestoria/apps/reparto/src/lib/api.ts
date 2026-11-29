import { API_URL, ApiError, api } from "@gestoria/entrada/api"
import type {
  CourierDone,
  CourierInvitationView,
  CourierMe,
  CourierPlataToday,
  CourierToday,
} from "../../../api/src/reparto-vista"

/**
 * Lo que gestorIA Reparto le pide al servidor de gestorIA: solo lo del repartidor
 * (`/api/courier/*`, ADR 0247). Lo que ve y lo que cobra lo arma el servidor; la app no calcula.
 */

export type {
  CourierDay,
  CourierDone,
  CourierHandover,
  CourierInvitationView,
  CourierMe,
  CourierOrder,
  CourierPickup,
  CourierPlata,
  CourierStore,
  DoorMethod,
} from "../../../api/src/reparto-vista"

export { MISSED_CHOICES, PICKUP_CONDITIONS } from "../../../api/src/reparto-vista"

export const getMe = () => api<CourierMe>("/api/courier/me")
export const getToday = () => api<CourierToday>("/api/courier/today")
/** «Mi plata hoy»: las cifras las cuenta el servidor. */
export const getMoney = () => api<CourierPlataToday>("/api/courier/money")

/** La invitación antes de entrar: de qué tienda es y si sirve. No lleva sesión. */
export async function getInvitation(code: string): Promise<CourierInvitationView> {
  let response: Response
  try {
    response = await fetch(`${API_URL}/courier-invitations/${encodeURIComponent(code)}`)
  } catch {
    throw new ApiError(0, "NETWORK", "No hay conexión. Revisa tu internet e inténtalo de nuevo.")
  }
  const body = (await response.json().catch(() => ({}))) as {
    invitation?: CourierInvitationView
    error?: { code?: string; message?: string }
  }
  if (response.ok && body.invitation) return body.invitation
  throw new ApiError(
    response.status,
    body.error?.code ?? "ERROR",
    body.error?.message ?? "No pudimos abrir la invitación.",
  )
}

export const acceptInvitation = (code: string) =>
  api<{ storeId: string }>(`/api/courier/invitations/${encodeURIComponent(code)}/accept`, {
    method: "POST",
  })

export const saveProfile = (body: { name: string; vehicle: string; plate: string }) =>
  api<CourierMe>("/api/courier/profile", { method: "PATCH", body })

export const saveProfilePhoto = (photo: Blob) =>
  api<CourierMe>("/api/courier/profile/photo", {
    method: "POST",
    raw: { type: photo.type || "image/jpeg", data: photo },
  })

export const leaveStore = (storeId: string) =>
  api<{ unassigned: number }>(`/api/courier/stores/${storeId}/leave`, { method: "POST" })

/** Una imagen que pide sesión (la foto del producto o la suya), como enlace del navegador. */
const images = new Map<string, Promise<string>>()
export function imageURL(path: string): Promise<string> {
  let found = images.get(path)
  if (!found) {
    found = api<Blob>(path, { as: "blob" }).then((blob) => URL.createObjectURL(blob))
    // Si falla (sin señal), se vuelve a pedir la próxima vez.
    found.catch(() => images.delete(path))
    images.set(path, found)
  }
  return found
}

/** Olvida una imagen guardada (la foto del perfil cambió). */
export function forgetImage(path: string): void {
  images.delete(path)
}

export const productPhotoPath = (storeId: string, photoId: string) =>
  `/api/courier/stores/${storeId}/photos/${photoId}`

/** Lo que manda la cola: una acción con su clave y, si lleva, su foto. */
export function sendAction(action: {
  key: string
  storeId: string
  orderId: string
  path: "shipped" | "delivered" | "receipt" | "agency" | "picked-up" | "not-delivered"
  data: Record<string, unknown>
  photo: Blob | null
  field: string | null
}): Promise<CourierDone> {
  const url = `/api/courier/stores/${action.storeId}/orders/${action.orderId}/${action.path}`
  const body = { ...action.data, key: action.key }
  if (!action.photo || !action.field) return api<CourierDone>(url, { method: "POST", body })
  const form = new FormData()
  form.set("datos", JSON.stringify(body))
  form.set(action.field, action.photo, "foto.jpg")
  return api<CourierDone>(url, { method: "POST", form })
}
