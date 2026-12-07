import { describe, expect, it } from "vitest"

/**
 * Todo formulario del panel es `useAppForm` (ADR 0113; `shared/packages/ui-patterns/AGENTS.md`): lo que
 * falta se dice en su campo, el rechazo del servidor llega a su campo con `submitForm` (nunca con
 * `form.handleSubmit()` suelto) y no se valida con el navegador (`required`, `<form>` sin
 * `noValidate`). Esta prueba lee el código como texto y falla si aparece un formulario nuevo fuera
 * de esa forma.
 *
 * Alcance: `apps/app/src` (el panel). La tienda pública (`apps/storefront`) y Reparto
 * (`apps/reparto-android`) tendrán su propia guardia.
 */

const web = import.meta.glob<string>(
  ["../**/*.tsx", "!../**/*.test.*", "!../**/*.stories.*", "!../routeTree.gen.ts"],
  { query: "?raw", import: "default", eager: true },
)

const name = (file: string) => file.replace(/^\.\.\//, "")

/**
 * No son formularios de datos: simuladores y controles que no guardan nada (la clienta de prueba,
 * «Así lo dice Sofi», el paso de cantidad de la vitrina). Un `<form>` ahí no envía a ningún servidor.
 */
const NOT_FORMS: Record<string, string> = {
  "delivery-settings/try-address.tsx": "simulador «Probar una dirección»: no guarda ni cobra",
  "delivery-settings/sofi.tsx": "simulador «Así lo dice Sofi»: no guarda nada",
  "storefront/chat.tsx": "simulador «Prueba: no se envía nada ni se cobra»",
  "storefront/product.tsx": "stepper de cantidad: `preventDefault` y nada más",
  "gateway-switch.tsx": "confirmación sin campos (cambiar de pasarela)",
  "whatsapp.tsx": "confirmación sin campos (desconectar el número)",
  "promotions.tsx": "buscador de la lista: filtra, no guarda",
  "stores.tsx": "buscador de «Elige tu tienda»: filtra, no guarda",
  "parts.tsx": "pieza común de campo de archivo (va dentro de un `field.Control`)",
  "warranty-fields.tsx": "control compuesto (va dentro de un `field.Control`)",
  "fields.tsx": "las piezas propias de campo de la app (monto con moneda, interruptor)",
  "order/drawer.tsx":
    "`ActionForm`: el contenedor de cada acción del pedido; su `onSubmit` es el `useFormSurface` de quien lo usa",
}

/**
 * Formularios que todavía no pasan a `useAppForm`, por entrega. Esta lista solo puede achicarse: al
 * migrar un archivo se quita de aquí (la prueba también falla si queda uno que ya cumple).
 */
const PENDING: Record<string, string> = {
  "tax-settings.tsx":
    "entrega «dinero y comprobantes» (A5 series que se guardan solas, A6 claves de SUNAT); la boleta de prueba (A7) ya es useAppForm",
  "order/tax.tsx":
    "entrega «dinero y comprobantes» (A8 emitir boleta o factura, A9 nota de crédito)",
  "promotion-form.tsx": "entrega «dinero y comprobantes» (A12 promoción)",
  "inventory.tsx": "entrega «dinero y comprobantes» (A13 movimiento de inventario)",
  "product/details.tsx": "entrega «dinero y comprobantes» (B4 respuesta a «Lo que Sofi no supo»)",
  "inbox.tsx": "entrega «mensajes y Meta» (C1 responder a la clienta)",
  "create-store.tsx": "entrega «mensajes y Meta» (C6 «Crea tu tienda»)",
  "promotion-meta.tsx": "entrega «mensajes y Meta» (C8 publicar en redes, C9 anuncio)",
  "new-product.tsx": "entrega «ficha y producto nuevo» (B2)",
  "product/sheet.tsx": "entrega «ficha y producto nuevo» (B1, la ficha con su borrador propio)",
  "product/sidebar.tsx": "entrega «ficha y producto nuevo» (B1)",
  "product/text.tsx": "entrega «ficha y producto nuevo» (B1)",
  "product/variants.tsx": "entrega «ficha y producto nuevo» (B1)",
  "product/price.tsx": "entrega «ficha y producto nuevo» (B1)",
  "product/warranty.tsx": "entrega «ficha y producto nuevo» (B1)",
}

/**
 * Pendientes que esta prueba no puede ver por su forma (no tienen `<form>` ni controles sueltos que
 * delaten el problema): se anotan a mano y se quitan al migrar.
 */
const PENDING_BY_HAND: Record<string, string> = {
  "return-policy.tsx": "entrega «dinero y comprobantes» (A10 «Productos con otra regla»)",
}

const REMEDY =
  "Usa `useAppForm` de @shared/ui-patterns (con `useFormSurface` o `useFormSubmit`; el rechazo del servidor, con `submitForm`) y dilo en el campo. Si de verdad no guarda nada, anótalo en NOT_FORMS de esta prueba con su motivo."

/** La etiqueta de apertura que empieza en `at`, hasta su `>` (las llaves pueden traer `>`). */
function openingTag(source: string, at: number): string {
  let depth = 0
  for (let i = at; i < source.length; i++) {
    const char = source[i]
    if (char === "{") depth++
    else if (char === "}") depth--
    else if (char === ">" && depth === 0) return source.slice(at, i + 1)
  }
  return source.slice(at)
}

/** El código sin comentarios (un `<form>` en un comentario no es un formulario). */
const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")

/** Un problema por cada forma de formulario que el patrón común no admite. */
function problemsOf(raw: string): string[] {
  const out: string[] = []
  const source = withoutComments(raw)
  const usesAppForm = /\buseAppForm\b/.test(source)
  const nativeForms = [...source.matchAll(/<form(?=[\s>])/g)].map((m) =>
    openingTag(source, m.index),
  )
  if (nativeForms.length > 0 && !usesAppForm) out.push("tiene un <form> sin useAppForm")
  if (!usesAppForm && /\bonSubmit=\{/.test(source)) out.push("envía con onSubmit sin useAppForm")
  if (nativeForms.some((tag) => !/\bnoValidate\b/.test(tag)))
    out.push("tiene un <form> sin noValidate (valida el navegador)")
  if (nativeForms.some((tag) => /\bonSubmit=\{\s*(async\s*)?(\(|\w+\s*=>)/.test(tag)))
    out.push("tiene un <form> con su propio onSubmit en línea: usa useFormSubmit o useFormSurface")
  // Controles de texto sueltos en una pantalla sin `useAppForm`: un formulario hecho a mano.
  if (!usesAppForm && /<(?:Input|Textarea|input|select|textarea)\b/.test(source))
    out.push("tiene campos sueltos sin useAppForm")
  // Un control nativo suelto (archivo, casilla, opción y color van dentro de un `field.Control`).
  if (
    [...source.matchAll(/<(?:input|select|textarea)(?=[\s>])/g)].some(
      (m) => !/\btype="(?:file|checkbox|radio|color)"/.test(openingTag(source, m.index)),
    )
  )
    out.push("tiene un <input>, <select> o <textarea> nativo suelto: usa los campos de useAppForm")
  if (
    /^\s*required(=\{[^}]*\})?\s*$/m.test(source) ||
    /<(?:[Ii]nput|Textarea|[Ss]elect)\b[^>]*\srequired\b/s.test(source)
  )
    out.push("usa `required` del navegador")
  if (/\b(?:form|formApi)\.handleSubmit\(/.test(source))
    out.push(
      "llama a form.handleSubmit() (el rechazo del servidor no llega a su campo): usa submitForm(form)",
    )
  return out
}

describe("los formularios del panel son useAppForm", () => {
  it("lee el código del panel", () => {
    expect(Object.keys(web).length).toBeGreaterThan(40)
  })

  it("los archivos de las listas existen (si uno se mueve o se borra, se quita de la lista)", () => {
    const files = new Set(Object.keys(web).map(name))
    for (const file of [
      ...Object.keys(NOT_FORMS),
      ...Object.keys(PENDING),
      ...Object.keys(PENDING_BY_HAND),
    ])
      expect(files.has(file), file).toBe(true)
  })

  it("ningún formulario nuevo queda fuera de useAppForm", () => {
    const found = Object.entries(web)
      .filter(
        ([file]) =>
          !(name(file) in NOT_FORMS) &&
          !(name(file) in PENDING) &&
          !(name(file) in PENDING_BY_HAND),
      )
      .flatMap(([file, source]) => problemsOf(source).map((problem) => `${name(file)}: ${problem}`))
    expect(found, REMEDY).toEqual([])
  })

  it("lo pendiente sigue pendiente: si un archivo ya cumple, se quita de PENDING", () => {
    const cleared = Object.entries(web)
      .filter(([file, source]) => name(file) in PENDING && problemsOf(source).length === 0)
      .map(([file]) => `${name(file)} ya cumple: quítalo de PENDING`)
    expect(cleared).toEqual([])
  })
})
