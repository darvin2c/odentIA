import type {
  DemoStoreKind,
  MessageAuthor,
  ProductIndustry,
  ProductOption,
  ReturnRubro,
} from "@gestoria/db"
import type { LngLat } from "../geo/geo.js"

/**
 * La receta de una tienda de demo (ADR 0254): lo que cambia de un tipo de tienda a otro. El armado
 * (`build.ts`) es uno solo y la lee: sumar un tipo es escribir su receta, sin copiar el armado.
 * Los nombres de productos y variantes de `orders` y `sofi` son los del catálogo de la receta
 * (`recipes.test.ts` lo comprueba), y los montos que dicen sus conversaciones cuadran con sus
 * precios.
 */

export type Rgb = [number, number, number]

export interface DemoProduct {
  name: string
  category: string
  description: string
  listPriceCents: number
  minPriceCents?: number
  options: ProductOption[]
  /** El precio propio de algunas variantes, por su primer valor. */
  priceBy?: Record<string, number>
  /** Cuántas entraron de cada variante (cero: agotada), y a qué costo. */
  stock: (values: string[]) => number
  costCents: (values: string[]) => number
  /** Su garantía propia (si no, vale la de la tienda): plazo ISO 8601 y lo que cubre, o ninguna. */
  warranty?: { kind: "custom"; duration: string; covers: string } | { kind: "none" }
  /** Los colores de sus fotos de un color, si no tiene fotos de verdad. */
  colors: Rgb[]
  /** Sus fotos de `seed-photos/` (sin «.jpg»), en orden, con su licencia en `CREDITS.txt`. */
  photos?: string[]
  /** Cuántos días dura (lo que se acaba: Argos lo ofrece de nuevo). */
  lastsDays?: number
  /** Hace cuántos días entró (lo nuevo: Argos lo ofrece). Por omisión, ocho. */
  daysAgo?: number
}

/** Una variante del catálogo: el producto y sus valores, en el orden de sus opciones. */
export type Pick = readonly [product: string, values: readonly string[]]

export type Line = readonly [MessageAuthor, string]

export interface DemoRecipe {
  kind: DemoStoreKind
  /** El rubro de sus productos (la plantilla de la ficha) y de su política de cambios. */
  industry: ProductIndustry
  returns: ReturnRubro
  /** Su garantía: plazo ISO 8601 y lo que cubre. */
  warranty: { duration: string; covers: string }
  /** «Tu marca»: el color (hex en minúsculas) y los dos del sello del logo. */
  brand: { color: string; outer: Rgb; inner: Rgb }
  /** Desde dónde despacha: el distrito (UBIGEO), el punto y lo que dice el recojo. */
  shipFrom: { ubigeo: string; point: LngLat; pickup: string }
  catalog: DemoProduct[]
  /** Un precio por cantidad y una promoción de la semana. */
  quantityPrice: { product: string; minQuantity: number; unitPriceCents: number }
  promotion: { product: string; name: string; percentOff: number }
  /** Lo que se parece y lo que combina. */
  links: readonly (readonly [string, string, "similar" | "matches"])[]
  /** Los pedidos, uno en cada estado: cada uno con su variante. */
  orders: {
    delivered: Pick
    canceled: Pick
    paid: Pick
    paidToo: Pick
    onTheWay: Pick
    toProvince: Pick
    /** Dos de la misma, para recoger. */
    pickupTwo: Pick
    /** Negoció un precio y mandó su captura: el pago queda por confirmar. */
    toConfirm: { pick: Pick; unitCents: number }
    /** Adelanta una parte y el resto lo paga al recibir. */
    partPayment: { pick: Pick; unitCents: number; advanceCents: number }
    /** Pagó y pidió otra variante: se corrige el mismo pedido. */
    corrected: { from: Pick; to: Pick }
    /** No contestó cuando llegó el repartidor: vuelve a salir mañana. */
    missed: Pick
  }
  /** Las clientas de Clientes: una con nota y su posible duplicada, y una que se unió. */
  customers: { first: Pick; second: Pick; note: string; mergedA: Pick; mergedB: Pick }
  sofi: {
    /** Negoció: el pedido va a `unitCents`, con el envío gratis, y su captura es de ese monto. */
    negotiated: { pick: Pick; unitCents: number; lines: Line[] }
    /** Armó su pedido y no pagó: Argos le pide a Sofi recordárselo. */
    unpaid: { pick: Pick; lines: Line[] }
    /** Pidió una variante agotada: Sofi quedó en avisarle. */
    soldOut: { pick: Pick; lines: Line[] }
    /**
     * Un reclamo que Sofi pasó a una persona, con su motivo, del pedido entregado de ese chat (`pick`):
     * en la Bandeja se ve «Cambio o devolución» en su pedido.
     */
    complaint: { pick: Pick; lines: Line[]; reason: string }
    /** «Lo que sabe»: preguntas con su respuesta. */
    answers: readonly (readonly [string, string])[]
    /** «Lo que aprendió»: quién preguntó, cómo lo escribió y la pregunta que se anota. */
    gaps: readonly (readonly [string, string, string])[]
  }
}
