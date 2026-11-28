import { useSyncExternalStore } from "react"
import type { RubroId } from "../datos"

/*
 * Configuración › Datos de la tienda (prototipo): lo que se guarda, en memoria, por caso.
 * Las reglas (el RUC y su dígito de control, el IGV, la vista previa del prefijo) son las que
 * llevaría el servidor: aquí viven en funciones puras para poder probarlas.
 */

export type Regimen = "rus" | "rer" | "rmt" | "general"
export type TieneRuc = "si" | "no"

export const REGIMENES: Record<
  Regimen,
  { label: string; corto: string; igv: boolean; comprobantes: string; quien: string }
> = {
  rus: {
    label: "Nuevo RUS",
    corto: "Una cuota fija al mes",
    igv: false,
    comprobantes: "Solo boletas",
    quien: "Solo personas naturales (RUC 10).",
  },
  rer: {
    label: "RER",
    corto: "Un % de tus ventas al mes",
    igv: true,
    comprobantes: "Boletas y facturas",
    quien: "Personas y empresas.",
  },
  rmt: {
    label: "MYPE Tributario",
    corto: "Para negocios que ya crecieron",
    igv: true,
    comprobantes: "Boletas y facturas",
    quien: "Personas y empresas.",
  },
  general: {
    label: "Régimen General",
    corto: "El de las empresas más grandes",
    igv: true,
    comprobantes: "Boletas y facturas",
    quien: "Personas y empresas.",
  },
}

export const IGV_PCT = 18

/** ¿Este régimen separa el IGV en Reportes y en el resumen del pedido? */
export const separaIgv = (r: Regimen | null | undefined): boolean => (r ? REGIMENES[r].igv : false)

/* ───────────── El RUC ───────────── */

const PESOS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]

/** El dígito de control del RUC: módulo 11 sobre las diez primeras cifras (guía de SUNAT). */
export function digitoRuc(diez: string): number {
  const suma = PESOS.reduce((acc, p, i) => acc + p * Number(diez[i]), 0)
  const r = 11 - (suma % 11)
  return r === 10 ? 0 : r === 11 ? 1 : r
}

export type TipoRuc = "persona" | "empresa"

/** Lo que dice el campo mientras la persona escribe (`blur`: ya salió del campo). */
export function errorRuc(raw: string, blur: boolean): string | undefined {
  const v = raw.replace(/\s/g, "")
  if (!v) return undefined
  if (!/^\d+$/.test(v)) return "El RUC lleva solo números, sin letras ni guiones."
  if (v.length < 11) return blur ? `Un RUC tiene 11 cifras y escribiste ${v.length}.` : undefined
  if (v.length > 11) return "Te sobra una cifra: un RUC tiene 11."
  if (!v.startsWith("10") && !v.startsWith("20"))
    return "Tu RUC debe empezar con 10 (persona) o 20 (empresa). Mira bien el primer par de cifras."
  if (digitoRuc(v.slice(0, 10)) !== Number(v[10]))
    return "Ese RUC no existe: la última cifra no coincide. Revisa que no tenga un número cambiado."
  return undefined
}

export const rucValido = (raw: string): boolean => {
  const v = raw.replace(/\s/g, "")
  return v.length === 11 && errorRuc(v, true) === undefined
}

export const tipoRuc = (raw: string): TipoRuc | null =>
  !rucValido(raw) ? null : raw.startsWith("10") ? "persona" : "empresa"

/** Lo que devolvería el padrón de SUNAT (aquí, simulado con dos casos). */
export interface Padron {
  razonSocial: string
  direccion: string
  estado: string
}
export const PADRON_SIMULADO: Record<string, Padron> = {
  "10456789124": {
    razonSocial: "QUISPE HUAMAN ROSA MARIA",
    direccion: "JR. CARABAYA 540, LIMA, LIMA, LIMA",
    estado: "ACTIVO · HABIDO",
  },
  "20512345671": {
    razonSocial: "INVERSIONES CASA LUNA S.A.C.",
    direccion: "AV. AREQUIPA 1234 OF. 302, LINCE, LIMA, LIMA",
    estado: "ACTIVO · HABIDO",
  },
}
/** Un RUC válido que el padrón simulado no conoce: se escribe a mano. */
export const consultaPadron = (ruc: string): Padron | null => PADRON_SIMULADO[ruc] ?? null

/* ───────────── El IGV ───────────── */

/** De un precio con IGV: lo que queda sin IGV y el IGV, en centavos. */
export function partirIgv(totalCents: number): { base: number; igv: number } {
  const base = Math.round(totalCents / (1 + IGV_PCT / 100))
  return { base, igv: totalCents - base }
}

/* ───────────── Monedas ───────────── */

export const MONEDAS = [
  { code: "PEN", label: "Soles (S/)", simbolo: "S/" },
  { code: "USD", label: "Dólares (US$)", simbolo: "US$" },
  { code: "MXN", label: "Pesos mexicanos (MX$)", simbolo: "MX$" },
  { code: "COP", label: "Pesos colombianos (COL$)", simbolo: "COL$" },
  { code: "CLP", label: "Pesos chilenos (CLP$)", simbolo: "CLP$" },
  { code: "ARS", label: "Pesos argentinos (AR$)", simbolo: "AR$" },
  { code: "BOB", label: "Bolivianos (Bs)", simbolo: "Bs" },
] as const
export const monedaDe = (code: string) => MONEDAS.find((m) => m.code === code) ?? MONEDAS[0]

export const PAISES = [
  { value: "PE", label: "Perú" },
  { value: "MX", label: "México" },
  { value: "CO", label: "Colombia" },
  { value: "CL", label: "Chile" },
  { value: "AR", label: "Argentina" },
  { value: "BO", label: "Bolivia" },
]
export const HORAS = [
  { value: "America/Lima", label: "Lima, Bogotá, Quito (UTC−5)" },
  { value: "America/Mexico_City", label: "Ciudad de México (UTC−6)" },
  { value: "America/Santiago", label: "Santiago (UTC−4)" },
  { value: "America/Argentina/Buenos_Aires", label: "Buenos Aires (UTC−3)" },
  { value: "America/La_Paz", label: "La Paz (UTC−4)" },
]

/* ───────────── El prefijo del pedido ───────────── */

export const PREFIJO_RE = /^[A-Z]{2,4}$/
export const errorPrefijo = (p: string): string | undefined =>
  PREFIJO_RE.test(p) ? undefined : "Usa de 2 a 4 letras, sin números ni espacios. Ejemplo: CR."
/** El que propone gestorIA: las iniciales del nombre («Calzados Rosa» → CR). */
export function prefijoPropuesto(nombre: string): string {
  const letras = nombre
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/\s+/)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .filter((l) => /[A-Z]/.test(l))
    .join("")
  return (letras.length >= 2 ? letras : (nombre.slice(0, 2).toUpperCase() || "PE")).slice(0, 4)
}
export const numeroEjemplo = (prefijo: string, n = 147): string =>
  `${PREFIJO_RE.test(prefijo) ? prefijo : "··"}-${String(n).padStart(4, "0")}`

/* ───────────── Lo guardado, por caso ───────────── */

export type CasoId = "rosa" | "empresa" | "nueva"

export interface Datos {
  name: string
  country: string
  timeZone: string
  currency: string
  tieneRuc: TieneRuc | null
  ruc: string
  razonSocial: string
  direccionFiscal: string
  regimen: Regimen | null
  whatsapp: string | null
  email: string
  instagram: string
  tiktok: string
  facebook: string
  prefijo: string
}

/** Lo que no se edita aquí: viene de otras partes de Configuración y solo se enlaza. */
export interface Ajeno {
  tiendaFisica: string | null
  horario: string
  ventas: number
  pruebas: number
}

export const CASOS: Record<
  CasoId,
  { label: string; rubro: RubroId; datos: Datos; ajeno: Ajeno }
> = {
  rosa: {
    label: "Rosa, con ventas",
    rubro: "calzado",
    datos: {
      name: "Calzados Rosa",
      country: "PE",
      timeZone: "America/Lima",
      currency: "PEN",
      tieneRuc: null,
      ruc: "",
      razonSocial: "",
      direccionFiscal: "",
      regimen: null,
      whatsapp: null,
      email: "",
      instagram: "",
      tiktok: "",
      facebook: "",
      prefijo: prefijoPropuesto("Calzados Rosa"),
    },
    ajeno: {
      tiendaFisica: "Jr. Carabaya 540, Lima (recojo en tienda)",
      horario: "Lunes a sábado, de 9:00 a 19:00",
      ventas: 47,
      pruebas: 0,
    },
  },
  empresa: {
    label: "Empresa, RUC 20",
    rubro: "hogar",
    datos: {
      name: "Casa Luna",
      country: "PE",
      timeZone: "America/Lima",
      currency: "PEN",
      tieneRuc: "si",
      ruc: "20512345671",
      razonSocial: "INVERSIONES CASA LUNA S.A.C.",
      direccionFiscal: "AV. AREQUIPA 1234 OF. 302, LINCE, LIMA, LIMA",
      regimen: "rmt",
      whatsapp: "+51987654321",
      email: "ventas@casaluna.pe",
      instagram: "@casaluna.pe",
      tiktok: "@casaluna",
      facebook: "",
      prefijo: "CL",
    },
    ajeno: {
      tiendaFisica: null,
      horario: "Lunes a viernes, de 10:00 a 18:00",
      ventas: 212,
      pruebas: 0,
    },
  },
  nueva: {
    label: "Tienda nueva",
    rubro: "cosmetica",
    datos: {
      name: "Brillo Natural",
      country: "PE",
      timeZone: "America/Lima",
      currency: "PEN",
      tieneRuc: null,
      ruc: "",
      razonSocial: "",
      direccionFiscal: "",
      regimen: null,
      whatsapp: null,
      email: "",
      instagram: "",
      tiktok: "",
      facebook: "",
      prefijo: prefijoPropuesto("Brillo Natural"),
    },
    ajeno: { tiendaFisica: null, horario: "Sin horario todavía", ventas: 0, pruebas: 2 },
  },
}

/** Los productos del catálogo con precio, para el aviso al cambiar de moneda. */
export const PRODUCTOS_CATALOGO: Record<CasoId, number> = { rosa: 24, empresa: 58, nueva: 12 }
/** Un producto y su precio con IGV, para el ejemplo. */
export const EJEMPLO: Record<RubroId, { producto: string; precio: number }> = {
  calzado: { producto: "Sandalia plataforma", precio: 189 },
  ropa: { producto: "Vestido lino", precio: 159 },
  cosmetica: { producto: "Labial rojo mate", precio: 45 },
  tecnologia: { producto: "Audífonos inalámbricos", precio: 129 },
  hogar: { producto: "Manta tejida", precio: 189 },
}

interface Estado {
  guardado: Record<CasoId, Datos>
  version: number
  aviso: Record<CasoId, string | null>
}
const clon = (): Record<CasoId, Datos> => ({
  rosa: { ...CASOS.rosa.datos },
  empresa: { ...CASOS.empresa.datos },
  nueva: { ...CASOS.nueva.datos },
})
let S: Estado = { guardado: clon(), version: 0, aviso: { rosa: null, empresa: null, nueva: null } }
const subs = new Set<() => void>()
const emit = () => {
  S = { ...S, version: S.version + 1 }
  for (const f of subs) f()
}
export function useDatosGuardados(caso: CasoId): { datos: Datos; aviso: string | null } {
  const s = useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => S,
  )
  return { datos: s.guardado[caso], aviso: s.aviso[caso] }
}
export function guardarDatos(caso: CasoId, d: Datos, aviso: string | null = null) {
  S = { ...S, guardado: { ...S.guardado, [caso]: d }, aviso: { ...S.aviso, [caso]: aviso } }
  emit()
}
export function cerrarAviso(caso: CasoId) {
  S = { ...S, aviso: { ...S.aviso, [caso]: null } }
  emit()
}
export function reiniciarDatos() {
  S = { guardado: clon(), version: 0, aviso: { rosa: null, empresa: null, nueva: null } }
  emit()
}

/** Datos de todo el equipo mirando: Soporte solo lee; Ventas no llega aquí. */
export const dinero = (cents: number, simbolo: string): string =>
  `${simbolo} ${(cents / 100).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
