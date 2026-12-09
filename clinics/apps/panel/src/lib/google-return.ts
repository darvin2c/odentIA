/**
 * A dónde vuelve la persona después de Google. Better Auth termina el acceso en la API
 * (`api.<dominio>/api/auth/callback/google`): una dirección relativa como «/» la resuelve
 * ahí y la persona quedaba en la raíz de la API, con su JSON de «Recurso no encontrado».
 * Por eso las dos direcciones van completas, en el origen de esta pantalla: si entra, a
 * donde iba; si falla, a «Entrar», que dice qué pasó (Better Auth le suma `?error=<código>`).
 */
export function googleReturn(origin: string, callbackURL: string): { callbackURL: string; errorCallbackURL: string } {
  const target = new URL(callbackURL, origin)
  const login = new URL("/login", origin)
  // Quien iba a otro lugar (una clínica, la administración) sigue yendo ahí al volver a intentar.
  if (target.href !== new URL("/", origin).href) login.searchParams.set("next", target.href)
  return { callbackURL: target.href, errorCallbackURL: login.href }
}

/**
 * El código con que Better Auth vuelve de un acceso con Google que no terminó, dicho para la
 * persona. Los de `state_*` salen cuando el paso por Google tardó más de lo que dura la
 * petición (10 minutos, p. ej. al verificar el teléfono) o se terminó en otra pestaña.
 */
export function googleErrorMessage(code: string): string {
  if (code.startsWith("state_")) return "El acceso con Google venció antes de terminar. Vuelve a intentarlo."
  if (code === "access_denied") return "No se completó el acceso con Google. Puedes intentarlo de nuevo o entrar con tu correo."
  if (code === "account not linked")
    return "Ese correo ya tiene una cuenta con contraseña. Entra con tu correo y contraseña."
  return "No pudimos entrar con Google. Vuelve a intentarlo o entra con tu correo."
}
