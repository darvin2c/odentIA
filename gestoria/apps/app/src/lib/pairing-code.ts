/**
 * El código de «Mi QR» del repartidor como llega a la tienda: escaneado o escrito, con espacios,
 * guiones o minúsculas. Ocho letras y números, sin 0, 1, I, L ni O (el servidor lo vuelve a
 * comprobar). Null: no es un código de «Mi QR».
 */
export function pairingCodeOf(text: string): string | null {
  const code = text.replace(/[\s-]/g, "").toUpperCase()
  return /^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/.test(code) ? code : null
}

/** Por qué no abrió la cámara, según el error estándar de `getUserMedia`. */
export function cameraProblem(error: unknown): string {
  const name = error instanceof Error ? error.name : ""
  if (name === "NotAllowedError")
    return "El navegador no dejó usar la cámara. Dale permiso o escribe el código."
  if (name === "NotReadableError")
    return "Otra app está usando la cámara. Ciérrala o escribe el código."
  return "No se pudo usar la cámara. Escribe el código que sale debajo del QR."
}
