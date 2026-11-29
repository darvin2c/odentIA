/**
 * Los valores que llegan en la dirección, en inglés (`?filter=to_deliver`), y los de la API y la
 * base, que siguen en español (`para_entregar`) hasta que se renombren. Se traducen solo al leer
 * la dirección (`fromUrl`), y el de antes, en español, también vale mientras se despliega. La web
 * tiene la misma tabla (`apps/app/src/lib/url-params.ts`); `url-params.test.ts` la fija aquí.
 */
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
  /** Los grupos que Argos le calcula a cada clienta. */
  segment: {
    vip: "vip",
    frecuente: "frequent",
    nueva: "new",
    riesgo: "at_risk",
    dormida: "dormant",
    perdida: "lost",
    sin_compras: "no_purchases",
  },
  promotions: { si: "yes", no: "no" },
  /** El orden de Clientes; con «-», al revés. */
  sort: { reciente: "recent", "-reciente": "-recent", gasto: "spent", "-gasto": "-spent" },
  /** El periodo de Reportes. */
  period: { hoy: "today", semana: "week", mes: "month" },
  /** A qué producto va una foto de «Cargar muchos» (o el id de uno). */
  product: { nuevo: "new", suelta: "loose" },
  /** Cómo quedó Mercado Pago al volver de conectarlo. */
  mp: { prueba: "test", real: "live" },
} as const satisfies Record<string, Record<string, string>>

export type UrlKind = keyof typeof URL_VALUES

/** El valor de la dirección para uno de la API («para_entregar» → «to_deliver»); otro, igual. */
export function toUrl(kind: UrlKind, value: string): string {
  const values: Record<string, string> = URL_VALUES[kind]
  return Object.hasOwn(values, value) ? (values[value] as string) : value
}

/**
 * El valor de la API para uno de la dirección («to_deliver» → «para_entregar»). El de antes, en
 * español, también vale: hay enlaces que ya salieron con él. Otro, igual (un id, una fecha).
 */
export function fromUrl(kind: UrlKind, value: string): string {
  const values: Record<string, string> = URL_VALUES[kind]
  if (Object.hasOwn(values, value)) return value
  return Object.keys(values).find((key) => values[key] === value) ?? value
}

/** Lo mismo, para lo que llega sin tipo de la dirección: solo texto; lo demás, nada. */
export function readUrl(kind: UrlKind, value: unknown): string | undefined {
  return typeof value === "string" ? fromUrl(kind, value) : undefined
}
