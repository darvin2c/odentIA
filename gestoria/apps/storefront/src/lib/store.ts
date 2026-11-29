/** El nombre sale del dominio que recibió el Worker. La API comprueba el enlace vigente. */
export function storeOf(hostname: string, local = false): string | null {
  const suffix = local && hostname.endsWith(".localhost") ? ".localhost" : ".gestoria24.com"
  if (!hostname.endsWith(suffix)) return null
  const name = hostname.slice(0, -suffix.length)
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name) && !name.includes("--") ? name : null
}
