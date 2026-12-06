import {
  type Db,
  type IndustryKey,
  type IndustryValue,
  isOwnIndustry,
  type OwnIndustry,
  PRODUCT_INDUSTRIES,
  type ProductIndustry,
  product,
  storeEvent,
  storeProductType,
  storeTemplateField,
  TEMPLATE_FIELD_TYPES,
  type TemplateFieldType,
} from "@gestoria/db"
import { and, asc, eq, isNotNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { formattedText } from "./description.js"
import { inStore, StoreError } from "./stores.js"
import { sameText } from "./text.js"

/**
 * Los datos de cada rubro (lienzo «La ficha del producto», tablero 10; decisiones 1 y 2): lo que
 * sus clientas preguntan, con lo que Sofi necesita para vender sola y lo que suma. Las plantillas
 * son las del prototipo aprobado y viven aquí; cada tienda ajusta la suya (`store_template_field`):
 * agrega, quita, cambia el orden y si Sofi lo necesita. Nada de esto frena una venta: lo que falta
 * es el nivel de «qué tan lista está para Sofi» (`readinessOf`), no un requisito.
 */

export interface TemplateField {
  /** La clave del dato en `product.industry_data`. */
  key: string
  label: string
  type: TemplateFieldType
  /** Las opciones de un dato de opción. */
  options?: string[]
  /** Las columnas de una tabla por talla («Pecho», «Largo»). */
  columns?: string[]
  /** La unidad de un número, de uno por talla o de una tabla («cm», «h»). */
  unit?: string
  /** Sofi lo necesita para vender sola; si no, suma. */
  needed: boolean
  /** Lo que pregunta la IA cuando no lo ve en las fotos (la usa la propuesta de la IA). */
  ask?: string
  /**
   * Si la IA de fotos puede proponerlo (`ai-photos.ts`): «foto», si se ve en la foto (el material
   * de una lona, la tela de un jean); «etiqueta», solo si se lee escrito en la foto (el contenido,
   * el registro sanitario). Sin él, nunca lo propone: lo pregunta (cómo calza, medidas, garantía).
   */
  visible?: "foto" | "etiqueta"
  /** Palabras con que lo pregunta una clienta (las usa Sofi para encontrarlo). */
  keys?: string[]
  /** Frases listas de un texto: se tocan y quedan como un punto de la lista (tablero 04). */
  phrases?: string[]
  /** La agregó la tienda: puede cambiarle el nombre. */
  own?: true
}

export interface Industry {
  label: string
  /**
   * Lo que suele entrar, para que la IA de fotos elija el tipo: con el nombre solo, una funda de
   * celular iba a «Accesorios de moda» y una taza con café, a «Comida».
   */
  covers?: string
  /** Cómo se llaman las filas y las columnas de la cuadrícula (la columna es nula si no tiene). */
  rowLabel: string
  columnLabel: string | null
  /** Cómo se cuenta: «pares» y «par». */
  unit: string
  unitOne: string
  fields: TemplateField[]
  /** Otras cosas que suelen preguntar de este tipo: se agregan con un toque (tablero 06). */
  suggestions: { label: string; type: TemplateFieldType; options?: string[]; unit?: string }[]
}

/** Las plantillas fijas, las del prototipo (`gestoria/apps/app/prototipo/datos.ts`). */
export const INDUSTRIES: Record<ProductIndustry, Industry> = {
  footwear: {
    label: "Calzado",
    covers: "zapatillas, zapatos, botas, sandalias",
    rowLabel: "Color",
    columnLabel: "Talla",
    unit: "pares",
    unitOne: "par",
    suggestions: [
      { label: "Altura del taco", type: "number", unit: "cm" },
      { label: "Tipo de suela", type: "text" },
      { label: "Forro", type: "text" },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "horma",
        label: "Cómo calza",
        type: "option",
        options: ["Normal", "Chico", "Grande"],
        needed: true,
        ask: "¿Cómo calza? No se ve en las fotos.",
        keys: ["calza", "horma", "talla", "me sirve", "me queda", "pie"],
      },
      {
        key: "ancho",
        label: "Si tienes el pie ancho",
        type: "option",
        options: ["Tu talla de siempre", "Una talla más"],
        needed: false,
        keys: ["ancho", "pie ancho", "empeine"],
      },
      {
        key: "material",
        label: "Material",
        type: "option",
        options: ["Cuero", "Sintético", "Lona", "Gamuza"],
        needed: false,
        visible: "foto",
        ask: "¿De qué material es?",
        keys: ["material", "cuero", "lona", "sintético", "de qué es", "tela"],
      },
      {
        key: "plantilla",
        label: "Largo de la plantilla",
        type: "by_size",
        unit: "cm",
        needed: false,
        keys: ["plantilla", "cm", "centímetros", "mide", "medida", "largo"],
      },
      {
        key: "limpia",
        label: "Cómo se limpia",
        type: "text",
        needed: false,
        keys: ["lava", "limpia", "lavadora", "mancha", "destiñe"],
        phrases: [
          "Paño húmedo",
          "No va a lavadora",
          "Secar a la sombra",
          "Con pasta para calzado",
          "No remojar",
        ],
      },
    ],
  },
  clothing: {
    label: "Ropa",
    covers: "polos, pantalones, vestidos, casacas",
    rowLabel: "Color",
    columnLabel: "Talla",
    unit: "prendas",
    unitOne: "prenda",
    suggestions: [
      { label: "Transparenta", type: "option", options: ["Sí", "No"] },
      { label: "Estira", type: "option", options: ["Sí", "Un poco", "No"] },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "tela",
        label: "Tela",
        type: "option",
        options: ["Algodón", "Piqué de algodón", "Poliéster", "Lino", "Jean"],
        needed: false,
        visible: "foto",
        ask: "¿De qué tela es?",
        keys: ["tela", "algodón", "material", "de qué es"],
      },
      {
        key: "medidas",
        label: "Medidas de la prenda por talla",
        type: "table",
        columns: ["Pecho", "Largo"],
        unit: "cm",
        needed: true,
        keys: ["medida", "mide", "pecho", "largo", "cm", "me queda", "talla"],
      },
      {
        key: "largo",
        label: "Largo",
        type: "option",
        options: ["Corto", "A la cadera", "Largo"],
        needed: false,
        visible: "foto",
        keys: ["largo", "corto"],
      },
      {
        key: "calce",
        label: "Calce",
        type: "option",
        options: ["Ajustado", "Regular", "Holgado"],
        needed: false,
        ask: "¿Cómo queda: ajustado, regular u holgado?",
        keys: ["calce", "queda", "ajustado", "holgado", "me sirve"],
      },
      {
        key: "cuidado",
        label: "Cuidado",
        type: "text",
        needed: false,
        visible: "etiqueta",
        keys: ["lava", "encoge", "lavadora", "plancha", "destiñe"],
        phrases: [
          "Lavar a mano",
          "Lavadora en agua fría",
          "No usar lejía",
          "Planchar al revés",
          "Secar a la sombra",
        ],
      },
    ],
  },
  cosmetics: {
    label: "Cosmética",
    covers: "maquillaje, cuidado de la piel, perfumes",
    rowLabel: "Tono",
    columnLabel: null,
    unit: "unidades",
    unitOne: "unidad",
    suggestions: [
      { label: "Modo de uso", type: "text" },
      { label: "Aroma", type: "text" },
      { label: "Cuánto dura", type: "text" },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "contenido",
        label: "Contenido",
        type: "option",
        options: ["3,5 g", "4 g", "15 ml", "30 ml"],
        needed: true,
        visible: "etiqueta",
        ask: "¿Cuánto contiene? Si se lee en la etiqueta, lo propongo.",
        keys: ["contiene", "gramos", "ml", "cuánto trae", "tamaño"],
      },
      {
        key: "piel",
        label: "Para qué tipo de piel",
        type: "option",
        options: ["Todo tipo", "Seca", "Grasa", "Mixta", "Sensible"],
        needed: true,
        visible: "etiqueta",
        ask: "¿Para qué tipo de piel es?",
        keys: ["piel", "sensible", "grasa", "seca", "alergia"],
      },
      {
        key: "ingredientes",
        label: "Ingredientes clave",
        type: "text",
        needed: false,
        visible: "etiqueta",
        keys: ["ingrediente", "tiene", "karité", "vitamina", "vegano", "cruelty"],
      },
      {
        key: "vence",
        label: "Vencimiento del lote en stock",
        type: "date",
        needed: true,
        ask: "¿Cuándo vence el lote que tienes?",
        keys: ["vence", "vencimiento", "caduca", "dura"],
      },
      {
        key: "nso",
        // Sin país: cada tienda escribe el registro de su país (lienzo de la ficha y la vitrina, tablero 06).
        label: "Registro sanitario",
        type: "text",
        needed: true,
        visible: "etiqueta",
        ask: "¿Cuál es su registro sanitario? Está en el envase.",
        keys: ["registro", "original", "sanitario"],
      },
    ],
  },
  technology: {
    label: "Tecnología",
    covers: "celulares, audífonos, cargadores, fundas y accesorios de celular o computadora",
    rowLabel: "Color",
    columnLabel: "Modelo",
    unit: "unidades",
    unitOne: "unidad",
    suggestions: [
      { label: "Garantía del fabricante", type: "text" },
      { label: "Conexión", type: "text" },
      { label: "Peso", type: "number", unit: "g" },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "compatible",
        label: "Con qué equipos funciona",
        type: "text",
        needed: true,
        visible: "etiqueta",
        ask: "¿Con qué equipos funciona?",
        keys: ["funciona", "iphone", "android", "compatible", "laptop", "sirve con"],
      },
      {
        key: "estado_equipo",
        label: "Nuevo, caja abierta o reacondicionado",
        type: "option",
        options: ["Nuevo", "Caja abierta", "Reacondicionado"],
        needed: true,
        ask: "¿Es nuevo, de caja abierta o reacondicionado?",
        keys: ["nuevo", "original", "usado", "reacondicionado", "caja"],
      },
      {
        key: "incluye",
        label: "Qué trae la caja",
        type: "text",
        needed: false,
        visible: "foto",
        keys: ["trae", "incluye", "cable", "caja", "viene con"],
        phrases: ["Cable de carga", "Cargador", "Manual", "Funda"],
      },
      {
        key: "bateria",
        label: "Batería",
        type: "number",
        unit: "h",
        needed: false,
        keys: ["batería", "dura", "horas", "carga"],
      },
    ],
  },
  home: {
    label: "Hogar",
    covers: "cojines, mantas, lámparas, tazas, vajilla, decoración",
    rowLabel: "Color o acabado",
    columnLabel: "Tamaño",
    unit: "unidades",
    unitOne: "unidad",
    suggestions: [
      { label: "Cuántas piezas trae", type: "number" },
      { label: "Para qué ambiente", type: "text" },
      { label: "Aguanta peso", type: "number", unit: "kg" },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "medidas",
        label: "Medidas",
        type: "text",
        needed: true,
        ask: "¿Qué medidas tiene? No se pueden medir en una foto.",
        keys: ["medida", "mide", "tamaño", "cm", "grande"],
      },
      {
        key: "peso",
        label: "Peso",
        type: "number",
        unit: "kg",
        needed: false,
        keys: ["peso", "pesa", "liviano"],
      },
      {
        key: "material",
        label: "Material",
        type: "option",
        options: ["Algodón", "Lino", "Madera", "Cerámica", "Tela y metal"],
        needed: true,
        visible: "foto",
        ask: "¿De qué material es?",
        keys: ["material", "algodón", "de qué es", "tela"],
      },
      {
        key: "arma",
        label: "Si se arma",
        type: "option",
        options: ["Viene listo", "Se arma fácil", "Lo armamos"],
        needed: true,
        keys: ["arma", "armar", "instala", "listo"],
      },
      {
        key: "limpia",
        label: "Cómo se limpia",
        type: "text",
        needed: false,
        visible: "etiqueta",
        keys: ["lava", "limpia", "funda", "mancha"],
        phrases: ["Paño húmedo", "Funda lavable", "No usar lejía", "Secar a la sombra"],
      },
    ],
  },
  // Los cuatro que quedaron para después del lienzo «La ficha que vende». Lo que no se distingue
  // en una foto (la plata del acero, el algodón del poliéster) solo se propone si está escrito.
  // «de moda»: con «Accesorios» a secas, la IA ponía aquí una funda de celular, que es Tecnología.
  accessories: {
    label: "Accesorios de moda",
    covers: "bolsos, carteras, joyas, relojes, lentes, cinturones",
    rowLabel: "Color",
    columnLabel: "Tamaño",
    unit: "unidades",
    unitOne: "unidad",
    suggestions: [
      { label: "Largo de la cadena", type: "number", unit: "cm" },
      { label: "Cierre", type: "text" },
      { label: "Compartimentos", type: "number" },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "material",
        label: "Material",
        type: "option",
        options: ["Acero", "Plata", "Bañado en oro", "Cuero", "Sintético", "Tela"],
        needed: true,
        visible: "etiqueta",
        ask: "¿De qué material es? En una foto no siempre se distingue la plata del acero o el cuero del sintético.",
        keys: ["material", "plata", "acero", "oro", "cuero", "de qué es", "se pela", "oscurece"],
      },
      {
        key: "medidas",
        label: "Medidas",
        type: "text",
        needed: true,
        ask: "¿Qué medidas tiene? No se pueden medir en una foto.",
        keys: ["medida", "mide", "tamaño", "cm", "largo", "grande", "cabe"],
      },
      {
        key: "incluye",
        label: "Qué trae",
        type: "text",
        needed: false,
        visible: "foto",
        keys: ["trae", "incluye", "caja", "estuche", "regalo", "viene con"],
        phrases: ["Caja", "Estuche", "Bolsa de regalo"],
      },
      {
        key: "cuidado",
        label: "Cómo se cuida",
        type: "text",
        needed: false,
        visible: "etiqueta",
        keys: ["cuida", "limpia", "agua", "oscurece", "guarda"],
        phrases: ["Guardar en su bolsita", "Evitar el agua", "Evitar el perfume", "Paño seco"],
      },
    ],
  },
  food: {
    label: "Comida",
    covers: "comida y bebidas que se comen o se toman",
    rowLabel: "Sabor",
    columnLabel: "Presentación",
    unit: "unidades",
    unitOne: "unidad",
    suggestions: [
      { label: "Porciones", type: "number" },
      { label: "Cómo se prepara", type: "text" },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "contenido",
        label: "Contenido",
        type: "text",
        needed: true,
        visible: "etiqueta",
        ask: "¿Cuánto trae? Si se lee en el envase, lo propongo.",
        keys: ["contiene", "gramos", "kilo", "ml", "cuánto trae", "tamaño", "unidades"],
      },
      {
        key: "vence",
        label: "Vencimiento del lote en stock",
        type: "date",
        needed: true,
        ask: "¿Cuándo vence el lote que tienes?",
        keys: ["vence", "vencimiento", "caduca", "dura", "fresco"],
      },
      {
        key: "conserva",
        label: "Cómo se conserva",
        type: "text",
        needed: true,
        visible: "etiqueta",
        ask: "¿Cómo se conserva? Sirve para saber cómo llega.",
        keys: ["conserva", "refrigera", "refri", "congela", "dura", "llega"],
        phrases: [
          "En un lugar fresco y seco",
          "Refrigerar",
          "Congelar",
          "Refrigerar después de abrir",
        ],
      },
      {
        key: "ingredientes",
        label: "Ingredientes",
        type: "text",
        needed: false,
        visible: "etiqueta",
        keys: ["ingrediente", "tiene", "azúcar", "gluten", "lactosa", "vegano", "maní"],
      },
      {
        key: "registro",
        // Sin país, como en Cosmética: cada tienda escribe el de su país, si lo tiene.
        label: "Registro sanitario",
        type: "text",
        needed: false,
        visible: "etiqueta",
        keys: ["registro", "sanitario", "original"],
      },
    ],
  },
  baby: {
    label: "Bebés",
    covers: "ropa, juguetes y artículos para bebés",
    rowLabel: "Color",
    columnLabel: "Talla",
    unit: "unidades",
    unitOne: "unidad",
    suggestions: [
      { label: "Qué trae", type: "text" },
      { label: "Usa pilas", type: "option", options: ["Sí", "No"] },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "edad",
        label: "Para qué edad",
        type: "option",
        options: ["0 a 3 meses", "3 a 6 meses", "6 a 12 meses", "1 a 2 años", "2 a 4 años"],
        needed: true,
        visible: "etiqueta",
        ask: "¿Para qué edad es?",
        keys: ["edad", "meses", "años", "recién nacido", "talla", "le queda"],
      },
      {
        key: "material",
        label: "Material",
        type: "option",
        options: ["Algodón", "Poliéster", "Plástico", "Silicona", "Madera"],
        needed: true,
        visible: "etiqueta",
        ask: "¿De qué material es?",
        keys: ["material", "algodón", "de qué es", "tela", "plástico", "silicona"],
      },
      {
        key: "medidas",
        label: "Medidas",
        type: "text",
        needed: false,
        keys: ["medida", "mide", "tamaño", "cm", "largo"],
      },
      {
        key: "cuidado",
        label: "Cómo se lava",
        type: "text",
        needed: false,
        visible: "etiqueta",
        keys: ["lava", "lavadora", "hierve", "esteriliza", "limpia"],
        phrases: ["Lavar a mano", "Lavadora en agua fría", "Paño húmedo", "Secar a la sombra"],
      },
    ],
  },
  pets: {
    label: "Mascotas",
    covers: "camas, correas, juguetes y ropa para mascotas",
    rowLabel: "Color",
    columnLabel: "Talla",
    unit: "unidades",
    unitOne: "unidad",
    suggestions: [
      { label: "Peso de la mascota", type: "text" },
      { label: "Aguanta peso", type: "number", unit: "kg" },
      { label: "Hecho en", type: "text" },
    ],
    fields: [
      {
        key: "mascota",
        label: "Para qué mascota",
        type: "option",
        options: ["Perro", "Gato", "Perro y gato", "Otra"],
        needed: true,
        ask: "¿Para qué mascota es?",
        keys: ["perro", "gato", "mascota", "sirve para", "cachorro"],
      },
      {
        key: "medidas",
        label: "Medidas",
        type: "text",
        needed: true,
        ask: "¿Qué medidas tiene? No se pueden medir en una foto.",
        keys: ["medida", "mide", "cm", "cuello", "talla", "tamaño", "raza", "grande"],
      },
      {
        key: "material",
        label: "Material",
        type: "option",
        options: ["Nylon", "Cuero", "Algodón", "Plástico", "Peluche"],
        needed: false,
        visible: "foto",
        keys: ["material", "de qué es", "resiste", "nylon", "cuero"],
      },
      {
        key: "limpia",
        label: "Cómo se limpia",
        type: "text",
        needed: false,
        visible: "etiqueta",
        keys: ["lava", "limpia", "lavadora", "pelos"],
        phrases: ["Lavar a mano", "Lavadora en agua fría", "Paño húmedo", "Funda lavable"],
      },
    ],
  },
}

/**
 * Lo que suelen preguntar de cualquier producto: lo que se ofrece al crear un tipo propio
 * («Velas»). Solo el nombre de la pregunta, nunca la respuesta.
 */
const OWN_SUGGESTIONS: Industry["suggestions"] = [
  { label: "De qué está hecho", type: "text" },
  { label: "Medidas", type: "text" },
  { label: "Peso", type: "text" },
  { label: "Cómo se usa", type: "text" },
  { label: "Cómo se cuida", type: "text" },
  { label: "Hecho en", type: "text" },
]

/**
 * Un tipo fijo, o uno de la tienda (decisión 1): el de la tienda no trae preguntas fijas (todas
 * son suyas) y se cuenta en unidades, con «Color» y «Tamaño» en la cuadrícula.
 */
export function industryOf(key: IndustryKey, name?: string | null): Industry {
  if (!isOwnIndustry(key)) return INDUSTRIES[key]
  return {
    label: name?.trim() || "Tipo propio",
    rowLabel: "Color",
    columnLabel: "Tamaño",
    unit: "unidades",
    unitOne: "unidad",
    fields: [],
    suggestions: OWN_SUGGESTIONS,
  }
}

/** Una clave de tipo que existe: fija, o creada por esta tienda. Si no, nulo. */
export async function industryKeyIn(
  tx: Db,
  storeId: string,
  key: string,
): Promise<IndustryKey | null> {
  const fixed = PRODUCT_INDUSTRIES.find((r) => r === key)
  if (fixed) return fixed
  if (!isOwnIndustry(key)) return null
  const [row] = await tx
    .select({ key: storeProductType.key })
    .from(storeProductType)
    .where(and(eq(storeProductType.storeId, storeId), eq(storeProductType.key, key)))
  return row?.key ?? null
}

/** Los nombres de los tipos propios de la tienda, por su clave. */
export async function ownTypeNames(tx: Db, storeId: string): Promise<Map<string, string>> {
  const rows = await tx
    .select({ key: storeProductType.key, name: storeProductType.name })
    .from(storeProductType)
    .where(eq(storeProductType.storeId, storeId))
  return new Map(rows.map((r) => [r.key, r.name]))
}

/** La plantilla de un rubro para la tienda: la fija con lo que ella ajustó, en su orden. */
export function mergeTemplate(
  industry: IndustryKey,
  rows: Omit<typeof storeTemplateField.$inferSelect, "legacyIndustry">[],
): TemplateField[] {
  const fixed = industryOf(industry).fields
  if (rows.length === 0) return fixed
  const out: TemplateField[] = []
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    if (row.hidden) continue
    const base = fixed.find((f) => f.key === row.key)
    if (base) out.push({ ...base, needed: row.needed })
    else if (row.label && row.type)
      out.push({
        key: row.key,
        label: row.label,
        type: row.type,
        needed: row.needed,
        own: true,
        ...(row.options ? { options: row.options } : {}),
        ...(row.columns ? { columns: row.columns } : {}),
        ...(row.unit ? { unit: row.unit } : {}),
      })
  }
  // Un dato fijo que llegó después de que la tienda ajustó su plantilla se suma al final.
  for (const field of fixed) if (!rows.some((row) => row.key === field.key)) out.push(field)
  return out
}

/**
 * Las plantillas de todos los tipos de la tienda, los fijos y los suyos («Velas»), con el nombre de
 * cada tipo suyo: la IA de fotos elige entre todos (lienzo «La ficha que vende», D7).
 */
export async function allTemplatesIn(tx: Db, storeId: string) {
  const names = await ownTypeNames(tx, storeId)
  const rows = await tx
    .select()
    .from(storeTemplateField)
    .where(eq(storeTemplateField.storeId, storeId))
  const templates = {} as Record<IndustryKey, TemplateField[]>
  for (const key of [...PRODUCT_INDUSTRIES, ...(names.keys() as Iterable<OwnIndustry>)])
    templates[key] = mergeTemplate(
      key,
      rows.filter((row) => row.industry === key),
    )
  return { templates, typeNames: Object.fromEntries(names) as Record<string, string> }
}

export async function templateIn(tx: Db, storeId: string, industry: IndustryKey) {
  const rows = await tx
    .select()
    .from(storeTemplateField)
    .where(and(eq(storeTemplateField.storeId, storeId), eq(storeTemplateField.industry, industry)))
    .orderBy(asc(storeTemplateField.position))
  return mergeTemplate(industry, rows)
}

/** Las plantillas de todos los rubros, como las tiene la tienda: para la ficha y para ajustarlas. */
export async function storeTemplates(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "catalog.view", async (tx) => {
    const rows = await tx
      .select()
      .from(storeTemplateField)
      .where(eq(storeTemplateField.storeId, storeId))
    // A cuántos productos toca cambiar las preguntas de un tipo («Se quita de 12 productos»).
    const counts = await tx
      .select({ industry: product.industry, count: sql<number>`count(*)::int` })
      .from(product)
      .where(and(eq(product.storeId, storeId), isNotNull(product.industry)))
      .groupBy(product.industry)
    const types = await tx
      .select({ key: storeProductType.key, name: storeProductType.name })
      .from(storeProductType)
      .where(eq(storeProductType.storeId, storeId))
      .orderBy(asc(storeProductType.createdAt))
    const ids: { id: IndustryKey; name: string | null }[] = [
      ...PRODUCT_INDUSTRIES.map((id) => ({ id, name: null })),
      ...types.map((t) => ({ id: t.key, name: t.name })),
    ]
    return {
      industries: ids.map(({ id, name }) => {
        const own = rows.filter((row) => row.industry === id)
        const { fields: _fixed, suggestions, ...rest } = industryOf(id, name)
        return {
          id,
          ...rest,
          /** Lo creó la tienda («Velas»): sus preguntas son todas suyas. */
          ownType: name !== null,
          adjusted: own.length > 0,
          products: counts.find((c) => c.industry === id)?.count ?? 0,
          suggestions: suggestions.filter(
            (sug) => !own.some((row) => row.label && sameText(row.label, sug.label) && !row.hidden),
          ),
          fields: mergeTemplate(id, own),
        }
      }),
    }
  })
}

const fieldLabel = z
  .string()
  .trim()
  .min(1, "Escribe el nombre del dato")
  .max(60, "Máximo 60 caracteres")
const shortValue = z.string().trim().min(1, "Escribe cada valor").max(30, "Máximo 30 caracteres")

export const templateInput = z.object({
  fields: z
    .array(
      z.object({
        /** La clave de un dato que ya está; sin ella, es uno nuevo de la tienda. */
        key: z
          .string()
          .regex(/^[a-z][a-z0-9_]{0,39}$/)
          .optional(),
        needed: z.boolean(),
        /** Quitarlo de la plantilla: sus valores en los productos quedan, sin mostrarse. */
        hidden: z.boolean().default(false),
        label: fieldLabel.optional(),
        type: z.enum(TEMPLATE_FIELD_TYPES).optional(),
        options: z.array(shortValue).min(1).max(20).optional(),
        columns: z.array(shortValue).min(1).max(6).optional(),
        unit: z.string().trim().min(1).max(12).optional(),
      }),
    )
    .max(40, "Hasta 40 datos por rubro"),
})

/** La clave de un dato nuevo: su nombre sin tildes, en minúsculas («¿Es vegano?» → «es_vegano»). */
export function fieldKey(label: string, taken: Set<string>): string {
  const base =
    label
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^[^a-z]+/, "")
      .slice(0, 32) || "dato"
  let key = base
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`
  taken.add(key)
  return key
}

/**
 * Guarda la plantilla de un rubro de la tienda tal como queda, en su orden. Un dato fijo solo
 * cambia si Sofi lo necesita, su lugar o si se quita; un dato de la tienda, también su nombre, su
 * tipo y sus valores. Lo que ya guardaron los productos no se toca.
 */
export async function saveTemplate(
  appDb: Db,
  person: Person,
  storeId: string,
  industry: string,
  input: z.infer<typeof templateInput>,
) {
  return inStore(appDb, person, storeId, "settings", (tx) =>
    saveTemplateIn(tx, person, storeId, industry, input),
  )
}

/** Lo mismo, dentro de una transacción que ya tiene el permiso de cambiar la configuración. */
export async function saveTemplateIn(
  tx: Db,
  person: Person,
  storeId: string,
  industry: string,
  input: z.infer<typeof templateInput>,
) {
  const id = await industryKeyIn(tx, storeId, industry)
  if (!id) throw new StoreError(404, "NOT_FOUND", "Ese tipo no existe")
  const fixed = industryOf(id).fields
  const current = await tx
    .select()
    .from(storeTemplateField)
    .where(and(eq(storeTemplateField.storeId, storeId), eq(storeTemplateField.industry, id)))
  const taken = new Set([...fixed.map((f) => f.key), ...current.map((row) => row.key)])
  const fields: Record<string, string> = {}
  const seen = new Set<string>()
  const now = new Date()
  const rows = input.fields.map((field, position) => {
    const base = field.key ? fixed.find((f) => f.key === field.key) : undefined
    const own = field.key ? current.find((row) => row.key === field.key && row.label) : undefined
    if (field.key && !base && !own) fields[`fields.${position}.key`] = "Ese dato ya no está"
    // Los productos ya guardaron valores de su tipo: para otro tipo, se agrega otro dato.
    if (own && field.type && field.type !== own.type)
      fields[`fields.${position}.type`] = "El tipo de un dato no cambia: agrega otro dato"
    const label = field.label ?? own?.label ?? undefined
    const type = field.type ?? own?.type ?? undefined
    if (!base && (!label || !type))
      fields[`fields.${position}.label`] = "Escribe el nombre y el tipo"
    if (!base && type === "option" && !(field.options ?? own?.options)?.length)
      fields[`fields.${position}.options`] = "Escribe las opciones"
    if (!base && type === "table" && !(field.columns ?? own?.columns)?.length)
      fields[`fields.${position}.columns`] = "Escribe las columnas"
    if (!base && label && fixed.some((f) => sameText(f.label, label)) && !field.key)
      fields[`fields.${position}.label`] = "Ese dato ya está en la plantilla"
    const key = field.key ?? fieldKey(label ?? "dato", taken)
    if (seen.has(key)) fields[`fields.${position}.key`] = "Ese dato está dos veces"
    seen.add(key)
    return {
      storeId,
      industry: id,
      key,
      position,
      needed: field.needed,
      hidden: field.hidden,
      label: base ? null : (label ?? null),
      type: base ? null : (type ?? null),
      options: base ? null : (field.options ?? own?.options ?? null),
      columns: base ? null : (field.columns ?? own?.columns ?? null),
      unit: base ? null : (field.unit ?? own?.unit ?? null),
      updatedBy: person.userId,
      updatedAt: now,
    }
  })
  // Un dato fijo que no viene en la lista se quita (queda guardado como quitado).
  for (const field of fixed)
    if (!seen.has(field.key))
      rows.push({
        storeId,
        industry: id,
        key: field.key,
        position: rows.length,
        needed: field.needed,
        hidden: true,
        label: null,
        type: null,
        options: null,
        columns: null,
        unit: null,
        updatedBy: person.userId,
        updatedAt: now,
      })
  // Un dato propio que no viene se guarda quitado: su clave no la toma otro dato con otro tipo.
  for (const row of current)
    if (row.label && !seen.has(row.key))
      rows.push({
        ...row,
        position: rows.length,
        hidden: true,
        updatedBy: person.userId,
        updatedAt: now,
      })
  if (Object.keys(fields).length > 0)
    throw new StoreError(400, "VALIDATION_ERROR", Object.values(fields)[0]!, fields)
  await tx
    .delete(storeTemplateField)
    .where(and(eq(storeTemplateField.storeId, storeId), eq(storeTemplateField.industry, id)))
  await tx.insert(storeTemplateField).values(rows)
  await tx.insert(storeEvent).values({
    storeId,
    actorUserId: person.userId,
    action: "catalog.template",
    subject: industryOf(id, (await ownTypeNames(tx, storeId)).get(id)).label,
    detail: { fields: rows.filter((r) => !r.hidden).map((r) => r.key) },
  })
  return { id, fields: mergeTemplate(id, rows) }
}

export const productTypeInput = z.object({
  name: z.string().trim().min(1, "Escribe el nombre del tipo").max(40, "Máximo 40 caracteres"),
})

/**
 * «Otro tipo: ponle nombre» (decisión 1): la tienda crea un tipo suyo («Velas») y queda en su
 * lista, con las preguntas que ella elija. Si ya existe uno con ese nombre, se usa ese; si es
 * el nombre de un tipo fijo, se usa el fijo. Lo hace quien cambia la ficha.
 */
export async function createProductType(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof productTypeInput>,
): Promise<{ id: IndustryKey; label: string }> {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const { created: _created, ...type } = await createProductTypeIn(tx, person, storeId, input)
    return type
  })
}

/**
 * Lo mismo, dentro de una transacción con el permiso de cambiar la configuración. `created` dice si
 * el tipo es nuevo: uno que ya estaba conserva sus preguntas.
 */
export async function createProductTypeIn(
  tx: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof productTypeInput>,
): Promise<{ id: IndustryKey; label: string; created: boolean }> {
  const fixed = PRODUCT_INDUSTRIES.find((id) => sameText(INDUSTRIES[id].label, input.name))
  if (fixed) return { id: fixed, label: INDUSTRIES[fixed].label, created: false }
  const names = await ownTypeNames(tx, storeId)
  for (const [key, name] of names)
    if (sameText(name, input.name)) return { id: key as OwnIndustry, label: name, created: false }
  if (names.size >= 30)
    throw new StoreError(400, "VALIDATION_ERROR", "Hasta 30 tipos propios por tienda", {
      name: "Hasta 30 tipos propios por tienda",
    })
  const taken = new Set([...names.keys()].map((k) => k.slice(4)))
  const key = `own_${fieldKey(input.name, taken).slice(0, 36)}` as OwnIndustry
  await tx.insert(storeProductType).values({
    storeId,
    key,
    name: input.name,
    createdBy: person.userId,
  })
  await tx.insert(storeEvent).values({
    storeId,
    actorUserId: person.userId,
    action: "catalog.template",
    subject: input.name,
    detail: { key },
  })
  return { id: key, label: input.name, created: true }
}

/* --------------------------------------------------------------- los datos del producto */

const NO_APLICA = z.object({ noAplica: z.literal(true) }).strict()
const measure = z.number().finite().min(0).max(1_000_000)
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/

/** Lo que vale para un dato de la plantilla, o «No aplica». */
function valueSchema(field: TemplateField): z.ZodType<IndustryValue> {
  const one = (() => {
    switch (field.type) {
      case "option":
        return z
          .string()
          .trim()
          .refine((v) => (field.options ?? []).some((o) => sameText(o, v)), {
            message: `Elige una de las opciones de «${field.label}»`,
          })
          .transform((v) => (field.options ?? []).find((o) => sameText(o, v)) ?? v)
      case "number":
        return measure
      case "text":
        // Un texto corto puede llevar su lista («- Paño húmedo»): cuenta lo que se ve.
        return formattedText(500).pipe(z.string().min(1))
      case "by_size":
        return z
          .record(z.string().trim().min(1).max(30), measure)
          .refine((v) => Object.keys(v).length <= 60, "Hasta 60 tallas")
      case "table":
        return z
          .record(z.string().trim().min(1).max(30), z.array(measure.nullable()))
          .refine((v) => Object.keys(v).length <= 60, "Hasta 60 tallas")
          .refine(
            (v) => Object.values(v).every((row) => row.length === (field.columns ?? []).length),
            `Cada fila lleva ${(field.columns ?? []).length} columnas`,
          )
      case "date":
        return z.string().regex(ISO_DATE, "Escribe la fecha como AAAA-MM o AAAA-MM-DD")
    }
  })()
  return z.union([NO_APLICA, one]) as z.ZodType<IndustryValue>
}

/**
 * Pone al día los datos del rubro con lo que trae el cambio: un valor nuevo se comprueba contra la
 * plantilla, `null` lo borra y lo que no viene se queda. Un dato que no está en la plantilla de la
 * tienda no se acepta (uno que se quitó de la plantilla queda guardado, sin mostrarse).
 */
export function applyIndustryData(
  template: TemplateField[],
  current: Record<string, IndustryValue>,
  patch: Record<string, unknown>,
):
  | { ok: true; data: Record<string, IndustryValue> }
  | { ok: false; fields: Record<string, string> } {
  const fields: Record<string, string> = {}
  const data = { ...current }
  for (const [key, raw] of Object.entries(patch)) {
    const field = template.find((f) => f.key === key)
    if (!field) {
      fields[`industryData.${key}`] = "Ese dato no está en la plantilla"
      continue
    }
    if (raw === null || raw === "") {
      delete data[key]
      continue
    }
    const parsed = valueSchema(field).safeParse(raw)
    if (!parsed.success)
      fields[`industryData.${key}`] = parsed.error.issues[0]?.message ?? "No vale"
    else data[key] = parsed.data
  }
  return Object.keys(fields).length > 0 ? { ok: false, fields } : { ok: true, data }
}

/** Si un dato está respondido: con un valor o con «No aplica». */
export function isAnswered(value: IndustryValue | undefined): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === "string") return value.trim() !== ""
  if (typeof value === "number") return true
  if ("noAplica" in value) return true
  return Object.keys(value).length > 0
}

/* ------------------------------------------------- qué tan lista está para Sofi */

/**
 * Los tres niveles de lo que falta (lienzo «Catálogo: lo que falta», tableros 03 y 11):
 * 1 «Para venderlo» (una foto, nombre, precio, stock o por encargo), 2 «Para que Sofi no te
 * pregunte» (tallas, una foto de cada color, el mínimo y los datos del rubro que ella necesita) y
 * 3 «Para que venda mejor» (datos que suman, «Ideal para», ofertas, palabras). Una sola cuenta:
 * la ficha, el catálogo, «Producto nuevo» y Sofi leen esta lista.
 */
export type ReadinessLevelNumber = 1 | 2 | 3

export const READINESS_LEVEL_TITLES: Record<ReadinessLevelNumber, string> = {
  1: "Para venderlo",
  2: "Para que Sofi no te pregunte",
  3: "Para que venda mejor",
}

export interface ReadinessItem {
  /**
   * Lo que mira: `name`, `precio`, `stock`, `fotos`, `sizes`, `photo:<color>`, `min`,
   * `dato:<clave>`, `occasions`, `ofertas`, `palabras`.
   */
  id: string
  label: string
  ok: boolean
  /** En qué nivel cuenta; los de 1 y 2 son lo que Sofi necesita para vender sola. */
  level: ReadinessLevelNumber
}

export type ReadinessLevel = "basica" | "falta_poco" | "lista"

/**
 * Si las tallas cuentan en este rubro: necesarias (nivel 2) en Calzado y Ropa, y solo suman
 * (nivel 3) en Bebés y Mascotas. Los demás no tienen tallas que pedir (decisión 1 del lienzo).
 */
const SIZES_LEVEL: Partial<Record<IndustryKey, 2 | 3>> = {
  footwear: 2,
  clothing: 2,
  baby: 3,
  pets: 3,
}

export const sizesLevelOf = (industry: IndustryKey | null): 2 | 3 | null =>
  (industry && SIZES_LEVEL[industry]) || null

/** Cuántas tallas tiene la cuadrícula: los valores de su opción «Talla». */
export function sizeCountOf(options: { name: string; values: string[] }[]): number {
  return options.find((o) => sameText(o.name, "Talla"))?.values.length ?? 0
}

export interface ReadinessInput {
  name: string
  listPriceCents: number
  minPriceCents: number | null
  /** El stock de las variantes que se venden. */
  stock: number
  /** Por encargo, con cupo o en preventa se vende sin stock. */
  sellsWithoutStock: boolean
  /** Los colores, si tiene: cuáles tienen su foto (propia o una foto de ese color). */
  colors: { value: string; hasPhoto: boolean }[]
  photoCount: number
  rowLabel: string
  /** El rubro y cuántas tallas tiene la cuadrícula: de ahí sale si «Tallas» falta. */
  industry: IndustryKey | null
  sizeCount: number
  template: TemplateField[]
  industryData: Record<string, IndustryValue>
  /** Cuántas ocasiones tiene en «Ideal para». */
  occasionCount: number
  /** Si Sofi puede ofrecer algo (envío, unos soles, un regalo, la 2.ª unidad). */
  offersSomething: boolean
  keywordCount: number
  /**
   * Un producto que todavía es un borrador («Producto nuevo»): no tiene fotos por color, «Ideal
   * para», ofertas ni palabras, así que esas piezas no cuentan.
   */
  draft?: boolean
}

/**
 * Lo que sabe Sofi de un producto y lo que le falta (tablero 10, «qué tan lista está para Sofi»)
 * en tres niveles. Nada de esto frena la venta. «Lista»: no le falta nada de los niveles 1 y 2;
 * «Le falta poco»: uno o dos; «Básica»: más. `firstLevel` es el primer nivel con algo que falta y
 * `firstMissing` sus nombres. El video se sumará cuando haya dónde guardarlo.
 */
export function readinessOf(input: ReadinessInput) {
  const sizesLevel = sizesLevelOf(input.industry)
  const color = input.rowLabel.toLowerCase()
  const items: ReadinessItem[] = [
    { id: "name", label: "Nombre", ok: input.name.trim() !== "", level: 1 },
    { id: "precio", label: "Precio", ok: input.listPriceCents > 0, level: 1 },
    {
      id: "stock",
      label: "Stock por variante",
      ok: input.stock > 0 || input.sellsWithoutStock,
      level: 1,
    },
    {
      id: "fotos",
      label: "Una foto",
      ok: input.photoCount > 0 || input.colors.some((c) => c.hasPhoto),
      level: 1,
    },
    ...(sizesLevel
      ? [{ id: "sizes", label: "Tallas", ok: input.sizeCount > 0, level: sizesLevel }]
      : []),
    ...(input.draft ? [] : input.colors).map((c) => ({
      id: `photo:${c.value}`,
      label: `Foto del ${color} ${c.value}`,
      ok: c.hasPhoto,
      level: 2 as const,
    })),
    { id: "min", label: "Precio mínimo", ok: input.minPriceCents !== null, level: 2 },
    ...input.template.map((field) => ({
      id: `dato:${field.key}`,
      label: field.label,
      ok: isAnswered(input.industryData[field.key]),
      level: field.needed ? (2 as const) : (3 as const),
    })),
    ...(input.draft
      ? []
      : [
          { id: "occasions", label: "Ideal para", ok: input.occasionCount > 0, level: 3 as const },
          {
            id: "ofertas",
            label: "Lo que puede ofrecer",
            ok: input.offersSomething,
            level: 3 as const,
          },
          { id: "palabras", label: "Cómo la buscan", ok: input.keywordCount > 0, level: 3 as const },
        ]),
    // El peso y las medidas para el envío no cuentan: hoy nada los usa (decisión 3 del lienzo).
  ]
  const missing = items.filter((i) => !i.ok)
  const neededMissing = missing.filter((i) => i.level <= 2)
  const firstLevel = missing.length ? Math.min(...missing.map((i) => i.level)) : null
  const level: ReadinessLevel =
    neededMissing.length === 0 ? "lista" : neededMissing.length <= 2 ? "falta_poco" : "basica"
  return {
    level,
    /** Sofi lo vende sola: no le falta nada de los niveles 1 y 2. */
    sellsAlone: neededMissing.length === 0,
    /** Responde todo: no le falta nada. */
    complete: missing.length === 0,
    done: items.filter((i) => i.ok).length,
    total: items.length,
    /** El primer nivel que falta (1, 2 o 3); nulo si no falta nada. */
    firstLevel: firstLevel as ReadinessLevelNumber | null,
    /** Los nombres de lo que falta en ese nivel. */
    firstMissing: missing.filter((i) => i.level === firstLevel).map((i) => i.label),
    items,
  }
}
