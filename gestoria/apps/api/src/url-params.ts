/** Valores de los enlaces anteriores y sus equivalentes actuales. */
export const URL_VALUES = {
  /** Los filtros de Pedidos. */
  filter: {
    abiertos: "open",
    hoy: "today",
    por_confirmar: "to_confirm",
    por_pagar: "to_pay",
    para_entregar: "to_deliver",
    entregados: "delivered",
    anulados: "cancelled",
  },
  /** Las pestañas de Argos. */
  view: { hizo: "done", hara: "planned", campanas: "campaigns", reglas: "rules" },
  /** Desde dónde se abrió un apartado. */
  from: { inicio: "home" },
  /** Los grupos que Argos le calcula a cada clienta (la API ya los guarda en inglés). */
  segment: {
    vip: "vip",
    frequent: "frequent",
    new: "new",
    at_risk: "at_risk",
    dormant: "dormant",
    lost: "lost",
    no_purchases: "no_purchases",
  },
  promotions: { yes: "yes", no: "no" },
  /** El orden de Clientes; con «-», al revés. */
  sort: { recent: "recent", "-recent": "-recent", spent: "spent", "-spent": "-spent" },
  /** El periodo de Reportes. */
  period: { hoy: "today", semana: "week", mes: "month" },
  /** A qué producto va una foto de «Cargar muchos» (o el id de uno). */
  product: { nuevo: "new", suelta: "loose" },
  /** Cómo quedó Mercado Pago al volver de conectarlo. */
  mp: { prueba: "test", real: "live" },
} as const satisfies Record<string, Record<string, string>>

export type UrlKind = keyof typeof URL_VALUES

/**
 * Lo que la dirección llevaba en español, de lo que la API ya guarda en inglés: todavía se lee y
 * pasa al valor de ahora (los enlaces que ya salieron).
 */
const LEGACY_VALUES: Partial<Record<UrlKind, Record<string, string>>> = {
  segment: {
    frecuente: "frequent",
    nueva: "new",
    riesgo: "at_risk",
    dormida: "dormant",
    perdida: "lost",
    sin_compras: "no_purchases",
  },
  promotions: { si: "yes" },
  sort: { reciente: "recent", "-reciente": "-recent", gasto: "spent", "-gasto": "-spent" },
}

/** El valor actual al leer un enlace antiguo o formar uno nuevo. */
export function fromUrl(kind: UrlKind, value: string): string {
  const before = LEGACY_VALUES[kind]
  if (before && Object.hasOwn(before, value)) return before[value] as string
  const values: Record<string, string> = URL_VALUES[kind]
  return Object.hasOwn(values, value) ? (values[value] as string) : value
}

export const toUrl = fromUrl

/** Lo mismo, para lo que llega sin tipo de la dirección: solo texto; lo demás, nada. */
export function readUrl(kind: UrlKind, value: unknown): string | undefined {
  return typeof value === "string" ? fromUrl(kind, value) : undefined
}
