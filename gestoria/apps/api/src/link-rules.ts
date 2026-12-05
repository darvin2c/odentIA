/**
 * Reglas de la dirección web de una tienda (`<nombre>.gestoria24.com`, lienzos «gestorIA ·
 * Configuración, de nuevo» y «Crear tu tienda», decisión 3):
 * - De 3 a 63 letras sin tilde, números y guiones sueltos.
 * - Nombres reservados y parecidos («adm1n», «pago-facil», «mi-gestoria»).
 * - Se conservan las 3 direcciones anteriores (`MAX_PREVIOUS_LINKS`); al cambiar una cuarta vez se
 *   suelta la más antigua y queda bloqueada 90 días (`LINK_COOLDOWN_DAYS`) antes de que otra
 *   tienda pueda tomarla.
 *
 * Módulo sin dependencias: lo comparten `brand.ts` y `stores.ts` sin ciclos.
 */

/**
 * Los nombres que no puede tomar una tienda (tablero 21): los de gestorIA y los que se usan para
 * engañar (entrar, pagar, verificar). También los que se les parecen: con números en lugar de
 * letras («adm1n»), con guiones o con algo más pegado («pago-facil», «soporte24»).
 */
export const RESERVED_LINK_NAMES = [
  "account",
  "app",
  "api",
  "servidor",
  "account",
  "www",
  "media",
  "admin",
  "acceso",
  "login",
  "cuenta",
  "pago",
  "pagos",
  "soporte",
  "ayuda",
  "seguridad",
  "verificar",
  "gestoria",
] as const

/** Lo más corto y lo más largo que puede ser (lo que cabe en un nombre de dominio). */
export const LINK_NAME_MIN = 3
export const LINK_NAME_MAX = 63

/** Cuántas direcciones anteriores conserva cada tienda (decisión 3 del lienzo «Crear tu tienda»). */
export const MAX_PREVIOUS_LINKS = 3
/** Días que una dirección soltada queda bloqueada antes de que otra tienda pueda tomarla. */
export const LINK_COOLDOWN_DAYS = 90

/** Las cifras que se usan por letras: «4dm1n» se lee «admin». */
const LOOKALIKE: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
}

/** Qué tiene mal un nombre del link, dicho a la persona; null si vale. */
export function linkNameProblem(name: string): string | null {
  if (name.length < LINK_NAME_MIN) return `Usa al menos ${LINK_NAME_MIN} letras o números`
  if (name.length > LINK_NAME_MAX) return `Hasta ${LINK_NAME_MAX} letras o números`
  if (!/^[a-z0-9-]+$/.test(name))
    return "Solo letras sin tildes, números y guiones: sin espacios, eñes ni mayúsculas"
  if (name.startsWith("-") || name.endsWith("-") || name.includes("--"))
    return "Un guion va solo y entre letras o números"
  const read = name.replace(/[0-9]/g, (digit) => LOOKALIKE[digit] ?? digit)
  const parts = [name, read, ...name.split("-"), ...read.split("-")]
  const bare = (part: string) => part.replace(/[0-9]+$/, "")
  const reserved = RESERVED_LINK_NAMES.some(
    (word) =>
      parts.some((part) => part === word || bare(part) === word) ||
      // gestorIA no se presta, ni pegado a otra palabra.
      (word === "gestoria" && read.replaceAll("-", "").includes(word)),
  )
  return reserved ? "Ese nombre está reservado. Prueba con el de tu tienda." : null
}
