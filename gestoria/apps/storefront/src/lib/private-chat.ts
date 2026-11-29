/**
 * La sesión de la conversación privada en el navegador de la clienta. El prefijo `__Host-` obliga
 * al navegador a guardarla solo para el dominio de su tienda (sin `Domain`), por HTTPS y en «/».
 */
export const CHAT_COOKIE = "__Host-gestoria_chat"

/** `lax`: llega al volver desde WhatsApp, pero no con un formulario de otra web. */
export const CHAT_COOKIE_OPTIONS = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax",
} as const

/** El secreto del enlace y el de la sesión: 32 bytes en base64url. */
export const CHAT_SECRET = /^[A-Za-z0-9_-]{43}$/
