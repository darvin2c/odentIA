import { readSizes } from "../bulk-load"
import type { Proposal } from "./ai"
import type { IndustryTemplate, ProductIndustry, TemplateField } from "./product"
import { readMoney } from "./store"
import type { ProductWarranty } from "./warranty"

/**
 * «Nuevo producto» (tablero 03 del lienzo «Crear productos y promociones»): lo que la pantalla sabe
 * del borrador y cómo se arma lo que se envía. Aquí no se decide nada de precio, stock ni
 * propuestas: lo decide el servidor (`createFromDraft`, `bulk-loads.ts`). Aquí solo se compara lo
 * escrito con lo propuesto para dibujar lo punteado, y se arma el cuerpo de «Crear producto».
 */

export interface DraftForm {
  name: string
  category: string
  description: string
  industry: ProductIndustry | ""
  colors: string[]
  /** Las tallas como se escriben («35 a 42»). */
  sizes: string
  /** El stock de cada color y talla, por `stockKey`. */
  stock: Record<string, string>
  price: string
  min: string
  cost: string
  /** Respuestas y datos del rubro, por su clave. */
  answers: Record<string, string>
  /** «Sí, tengo stock» o «Por encargo», con sus días. */
  mode: "stock" | "order"
  days: string
  webVisible: boolean
  /** La garantía de este producto; de entrada, la de la tienda. */
  warranty: ProductWarranty
}

export const EMPTY_FORM: DraftForm = {
  name: "",
  category: "",
  description: "",
  industry: "",
  colors: [],
  sizes: "",
  stock: {},
  price: "",
  min: "",
  cost: "",
  answers: {},
  mode: "stock",
  days: "",
  webVisible: true,
  warranty: { kind: "store", duration: null, covers: null },
}

/**
 * Lo que de la pantalla no cabe en el producto de la carga y el servidor guarda en su borrador
 * (`bulk_load_item.draft`), para seguirlo desde otro equipo. El costo solo viene con `costs.view`.
 */
export interface DraftExtras {
  industry?: ProductIndustry | null
  stock?: { values: string[]; stock: number }[]
  minPriceCents?: number | null
  costCents?: number | null
  answers?: Record<string, string>
  mode?: "stock" | "order"
  days?: string
  webVisible?: boolean
  warranty?: ProductWarranty
  accepted?: string[]
}

export const stockKey = (color: string, size: string) => `${color}|${size}`

/** Las tallas escritas, sin repetir. */
export const sizesOf = (text: string) => [...new Set(readSizes(text))]

/** Las celdas de la cuadrícula: una por color y talla (o solo por color, o solo por talla). */
export function cellsOf(colors: string[], sizes: string[]) {
  const rows = colors.length ? colors : [""]
  const columns = sizes.length ? sizes : [""]
  return rows.flatMap((color) =>
    columns.map((size) => ({
      key: stockKey(color, size),
      color,
      size,
      values: [color, size].filter(Boolean),
    })),
  )
}

/** «Poner el mismo en todas»: el mismo stock en cada celda. */
export function fillStock(colors: string[], sizes: string[], amount: number) {
  return Object.fromEntries(cellsOf(colors, sizes).map((c) => [c.key, String(amount)]))
}

/** Un número entero de stock; vacío o mal escrito es 0. */
export const stockNumber = (text: string | undefined) => {
  const n = Number((text ?? "").trim())
  return Number.isInteger(n) && n >= 0 && n <= 999_999 ? n : 0
}

export const totalStock = (form: DraftForm) =>
  cellsOf(form.colors, sizesOf(form.sizes)).reduce((n, c) => n + stockNumber(form.stock[c.key]), 0)

/** Lo que la IA propuso, por campo, y de dónde sale cada propuesta. */
export function proposalsOf(proposals: Proposal[]) {
  const text = (field: "name" | "category" | "description") => {
    const p = proposals.find((p) => p.kind === field && typeof p.value === "string")
    return p ? { id: p.id, value: p.value as string, reason: p.reason } : null
  }
  const industry = proposals.find((p) => p.kind === "industry")
  return {
    name: text("name"),
    category: text("category"),
    description: text("description"),
    industry: industry
      ? { id: industry.id, value: industry.value as ProductIndustry, reason: industry.reason }
      : null,
    colors: proposals
      .filter((p) => p.kind === "color")
      .map((p) => {
        const v = p.value as { name: string; hex: string; hex2: string | null; photos: string[] }
        return { id: p.id, reason: p.reason, ...v }
      }),
    fields: Object.fromEntries(
      proposals
        .filter((p) => p.kind === "field")
        .map((p) => [p.field.slice("field:".length), p] as const),
    ),
    questions: Object.fromEntries(
      proposals
        .filter((p) => p.kind === "question")
        .map((p) => [p.field.slice("question:".length), p] as const),
    ),
  }
}
export type Proposed = ReturnType<typeof proposalsOf>

/** El texto de un dato propuesto del rubro. */
export const answerText = (value: unknown) =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : ""

/** Lo que se llena al llegar lo que vio la IA: solo los campos que la persona no tocó. */
export function fillFromProposals(form: DraftForm, proposed: Proposed): DraftForm {
  const next = { ...form, answers: { ...form.answers } }
  if (!next.name.trim() && proposed.name) next.name = proposed.name.value
  if (!next.category.trim() && proposed.category) next.category = proposed.category.value
  if (!next.description.trim() && proposed.description)
    next.description = proposed.description.value
  if (!next.industry && proposed.industry) next.industry = proposed.industry.value
  for (const color of proposed.colors)
    if (!next.colors.some((c) => c.toLowerCase() === color.name.toLowerCase()))
      next.colors = [...next.colors, color.name]
  for (const [key, p] of Object.entries(proposed.fields))
    if (!next.answers[key]) next.answers[key] = answerText(p.value)
  return next
}

/**
 * Qué campos siguen punteados: los que valen lo mismo que propuso la IA y no se aceptaron. Escribir
 * encima lo cambia y deja de ser suyo; ✓ lo acepta.
 */
export function pendingOf(form: DraftForm, proposed: Proposed, accepted: ReadonlySet<string>) {
  const same = (a: string, b: string) => a.trim() === b.trim() && a.trim() !== ""
  const out = new Set<string>()
  if (proposed.name && !accepted.has("name") && same(form.name, proposed.name.value))
    out.add("name")
  if (proposed.category && !accepted.has("category") && same(form.category, proposed.category.value))
    out.add("category")
  if (
    proposed.description &&
    !accepted.has("description") &&
    same(form.description, proposed.description.value)
  )
    out.add("description")
  if (proposed.industry && !accepted.has("industry") && form.industry === proposed.industry.value)
    out.add("industry")
  if (
    !accepted.has("colors") &&
    proposed.colors.some((c) => form.colors.some((x) => x.toLowerCase() === c.name.toLowerCase()))
  )
    out.add("colors")
  for (const [key, p] of Object.entries(proposed.fields))
    if (!accepted.has(`answer:${key}`) && same(form.answers[key] ?? "", answerText(p.value)))
      out.add(`answer:${key}`)
  return out
}

/** Cuántas cosas propone la IA todavía (lo punteado) y cuántas pregunta (lo que no ve y sigue sin respuesta). */
export function proposalCounts(form: DraftForm, proposed: Proposed, accepted: ReadonlySet<string>) {
  const pending = pendingOf(form, proposed, accepted)
  const questions = Object.keys(proposed.questions).filter((k) => !form.answers[k]).length
  return { proposed: pending.size, questions }
}

/** Los datos del rubro que se piden al crear: los que Sofi necesita o que la IA propuso o preguntó. */
export function askedFields(
  template: IndustryTemplate | undefined,
  proposed: Proposed,
): TemplateField[] {
  if (!template) return []
  return template.fields.filter(
    (f) =>
      (f.type === "option" || f.type === "text" || f.type === "number") &&
      (f.needed || f.key in proposed.fields || f.key in proposed.questions),
  )
}

export interface MissingItem {
  id: string
  label: string
  ok: boolean
  note?: string
}

/**
 * «Lo que falta»: lo de «Para guardarlo» (fotos, nombre, precio, stock) y lo de «Para que Sofi lo
 * venda sola» (lo que la plantilla del rubro marca como necesario y el mínimo). Se marca solo; nada
 * de esto frena crear salvo el nombre y el precio.
 */
export function missingOf(
  form: DraftForm,
  photos: number,
  template: IndustryTemplate | undefined,
  currency: string,
) {
  const price = readMoney(form.price, currency)
  const stock = totalStock(form)
  const toSave: MissingItem[] = [
    {
      id: "photos",
      label: "Fotos",
      ok: photos > 0,
      note: photos > 0 ? `${photos} ${photos === 1 ? "foto" : "fotos"}` : undefined,
    },
    { id: "name", label: "Nombre", ok: form.name.trim() !== "" },
    {
      id: "price",
      label: "Precio",
      ok: price !== null,
      note: price !== null ? "Lo pusiste tú" : undefined,
    },
    {
      id: "stock",
      label: "Stock o «por encargo»",
      ok: stock > 0 || (form.mode === "order" && Number(form.days) >= 1),
      note: "Sin esto se crea igual, como agotado",
    },
  ]
  const sofi: MissingItem[] = [
    ...(template?.fields
      .filter((f) => f.needed)
      .map((f) => ({
        id: `answer:${f.key}`,
        label: f.label,
        ok: (form.answers[f.key] ?? "").trim() !== "",
      })) ?? []),
    {
      id: "min",
      label: "Mínimo para negociar",
      ok: readMoney(form.min, currency) !== null,
      note: "Sin él, Sofi no rebaja",
    },
  ]
  return { toSave, sofi }
}

/** Lo que falta para crear, dicho en una línea para el celular. */
export function missingWords(form: DraftForm, currency: string) {
  const out: string[] = []
  if (!form.name.trim()) out.push("nombre")
  if (readMoney(form.price, currency) === null) out.push("precio")
  if (totalStock(form) === 0 && !(form.mode === "order" && Number(form.days) >= 1))
    out.push("stock")
  return out
}

/** El número de un dato del rubro como lo pide la plantilla. */
const answerValue = (field: TemplateField | undefined, text: string): string | number =>
  field?.type === "number" ? Number(text.replace(",", ".")) : text.trim()

/** El cuerpo de «Crear producto»: lo que se ve en pantalla, tal cual. */
export function createBody(
  form: DraftForm,
  currency: string,
  template: IndustryTemplate | undefined,
  canCost: boolean,
) {
  const sizes = sizesOf(form.sizes)
  const answers = Object.fromEntries(
    Object.entries(form.answers)
      .filter(([key, text]) => text.trim() !== "" && template?.fields.some((f) => f.key === key))
      .map(([key, text]) => [key, answerValue(template?.fields.find((f) => f.key === key), text)]),
  )
  const cost = canCost ? readMoney(form.cost || "0", currency) : null
  return {
    name: form.name.trim(),
    category: form.category.trim() || null,
    description: form.description.trim(),
    listPriceCents: readMoney(form.price, currency),
    minPriceCents: readMoney(form.min, currency),
    costCents: canCost && form.cost.trim() ? cost : null,
    colors: form.colors,
    sizes,
    stock: cellsOf(form.colors, sizes).map((c) => ({
      values: c.values,
      stock: stockNumber(form.stock[c.key]),
    })),
    madeToOrderDays: form.mode === "order" && Number(form.days) >= 1 ? Number(form.days) : null,
    webVisible: form.webVisible,
    warranty: form.warranty,
    industry: form.industry || null,
    answers,
  }
}

/** Lo que se guarda solo en el producto del borrador (`PATCH …/products/:item`) mientras se escribe. */
export function itemPatch(form: DraftForm, currency: string) {
  return {
    name: form.name.trim(),
    category: form.category.trim() || null,
    description: form.description.trim(),
    listPriceCents: readMoney(form.price, currency),
    colors: form.colors,
    sizes: sizesOf(form.sizes),
  }
}

/** El borrador que se guarda solo en el servidor junto al producto de la carga. */
export function draftExtras(
  form: DraftForm,
  accepted: Iterable<string>,
  currency: string,
  canCost: boolean,
): DraftExtras {
  const sizes = sizesOf(form.sizes)
  const cost = canCost && form.cost.trim() ? readMoney(form.cost, currency) : null
  return {
    industry: form.industry || null,
    stock: cellsOf(form.colors, sizes).map((c) => ({
      values: c.values,
      stock: stockNumber(form.stock[c.key]),
    })),
    minPriceCents: form.min.trim() ? readMoney(form.min, currency) : null,
    ...(canCost ? { costCents: cost } : {}),
    answers: Object.fromEntries(Object.entries(form.answers).filter(([, text]) => text !== "")),
    mode: form.mode,
    days: form.days,
    webVisible: form.webVisible,
    warranty: form.warranty,
    accepted: [...accepted],
  }
}
