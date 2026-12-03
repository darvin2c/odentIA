/** El nombre sale del dominio que recibió el Worker. La API comprueba el enlace vigente. */
export function storeOf(hostname: string, local = false): string | null {
  const suffix = local && hostname.endsWith(".localhost") ? ".localhost" : ".gestoria24.com"
  if (!hostname.endsWith(suffix)) return null
  const name = hostname.slice(0, -suffix.length)
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name) && !name.includes("--") ? name : null
}

/**
 * La administración es una sola para todas las apps del grupo y vive en el dominio de odentIA
 * (ADR 0091). `admin.gestoria24.com` es una puerta más, como `admin.latidia72.com`: lleva allá
 * con el pase (ADR 0215), que trae la sesión de gestorIA. «admin» nunca es una tienda (está
 * reservado). Fuera de producción no hay puerta: en local cada sistema corre solo.
 */
export function adminDoorOf(hostname: string): string | null {
  if (hostname !== "admin.gestoria24.com") return null
  const pase = new URL("https://api.odentia32.com/api/auth/pase/ir")
  pase.searchParams.set("desde", "gestoria24.com")
  pase.searchParams.set("next", "https://admin.odentia32.com/")
  return pase.href
}
