/** Las dos tiendas de Entregas del prototipo (sin los límites: esos se cargan solo en Entregas). */
export type TiendaId = "calzado" | "cosmetica"
export type LngLat = [number, number]

export interface TiendaEntrega {
  nombre: string
  ciudad: string
  provincia: string
  /** El punto de despacho que da «Usar mi ubicación» (simulado) y la dirección que lo dice. */
  despacho: LngLat
  direccion: string
  recojo: string
  /** Lo que se ve al abrir el mapa, antes de poner el punto. */
  vista: { centro: LngLat; zoom: number }
  /** Ocho preguntas de una clienta, una por tema de Entregas, para «Así lo dice Sofi». */
  preguntas: string[]
}

export const TIENDAS_ENTREGA: Record<TiendaId, TiendaEntrega> = {
  calzado: {
    nombre: "Calzados Rosa",
    ciudad: "Lima",
    provincia: "Lima y el Callao",
    despacho: [-77.015, -12.0655],
    direccion: "Jr. Gamarra 650, La Victoria",
    recojo: "Jr. Gamarra 650, La Victoria",
    vista: { centro: [-77.03, -12.06], zoom: 9.6 },
    preguntas: [
      "¿cuánto a Surco?",
      "¿cuándo me llega a Lince?",
      "Compro S/ 150: ¿el envío a Surco es gratis?",
      "¿puedo pagar al recibir en Surco?",
      "¿y si no estoy en casa?",
      "¿puedo recogerlo en tienda?",
      "¿envían a Cusco?",
      "¿llegas a Ancón?",
    ],
  },
  cosmetica: {
    nombre: "Hoja Viva",
    ciudad: "Arequipa",
    provincia: "la provincia de Arequipa",
    despacho: [-71.544, -16.385],
    direccion: "Av. Ejército 710, Cayma",
    recojo: "Av. Ejército 710, Cayma",
    vista: { centro: [-71.54, -16.4], zoom: 10.2 },
    preguntas: [
      "¿cuánto a Cerro Colorado?",
      "¿cuándo me llega a Yanahuara?",
      "Compro S/ 100: ¿el envío a Cayma es gratis?",
      "¿puedo pagar al recibir en Yura?",
      "¿y si no estoy en casa?",
      "¿puedo recogerlo en tienda?",
      "¿envían a Lima?",
      "¿llegas a Tarucani?",
    ],
  },
}

/* Los controles de la barra del prototipo: no son parte de gestorIA. */
export type Modo = "distritos" | "anillos"
export type Fondo = "auto" | "sin-calles"
export type Orden = { tipo: "cero" | "armadas"; tienda: TiendaId }

const inicial = new URLSearchParams(location.hash.split("?")[1] ?? "")
let C: { fondo: Fondo; modo: Record<TiendaId, Modo> } = {
  fondo: inicial.get("fondo") === "sin-calles" ? "sin-calles" : "auto",
  modo: { calzado: "distritos", cosmetica: inicial.get("modo") === "anillos" ? "anillos" : "distritos" },
}
/** «?zonas=armadas» abre con las zonas ya confirmadas (para mirar sin armarlas). */
export const ARMADAS_AL_ABRIR = inicial.get("zonas") === "armadas"
const subsC = new Set<() => void>()
const oyentes = new Set<(o: Orden) => void>()
export function subControles(f: () => void) {
  subsC.add(f)
  return () => subsC.delete(f)
}
export const controles = () => C
export function setFondo(fondo: Fondo) {
  C = { ...C, fondo }
  for (const f of subsC) f()
}
export function setModo(t: TiendaId, modo: Modo) {
  C = { ...C, modo: { ...C.modo, [t]: modo } }
  for (const f of subsC) f()
}
export function ordenar(o: Orden) {
  for (const f of oyentes) f(o)
}
export function alOrdenar(f: (o: Orden) => void) {
  oyentes.add(f)
  return () => oyentes.delete(f)
}
