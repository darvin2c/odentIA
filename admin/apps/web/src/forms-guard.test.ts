/**
 * Todo formulario de la administración es `useAppForm` (ADR 0113): lo que falta se dice en su
 * campo, el rechazo del servidor llega a su campo y no se valida con el navegador. Esta prueba
 * recorre los `.tsx` y falla si aparece un formulario fuera de ese camino:
 *
 * - un `<textarea>`, un `<select>` o un `<input>` de texto a mano (los campos son `field.*`);
 * - un `<form>` sin `noValidate` o cuyo `onSubmit` no sea el de `useFormSubmit`/`useFormSurface`;
 * - un `onSubmit` en línea que haga otra cosa que cancelar el envío nativo;
 * - un `required` (la validación es de zod, no del navegador).
 *
 * Las excepciones van en `EXCEPTIONS`, cada una con su motivo. No hay archivos pendientes: la
 * lista solo puede achicarse, y una excepción que ya no hace falta también falla.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

const SRC = import.meta.dirname

type Rule = "nativo" | "form" | "onSubmit"

/** Archivo (desde `src/`) → la regla que no cumple a propósito y por qué. */
const EXCEPTIONS: Record<string, { rule: Rule; why: string }[]> = {
  "components/arm/reply-editor.tsx": [
    {
      rule: "nativo",
      why: "El `<textarea>` es el interior del editor de respuestas (texto transparente sobre su copia dibujada): va dentro de `field.Control`, que le da id, error y foco.",
    },
  ],
  "components/arm/reply-files.tsx": [
    {
      rule: "nativo",
      why: "El `<select>` elige un documento del cliente para adjuntarlo, no es un dato del formulario: va dentro de `field.Group` («Adjuntos»). El `<input type=file>` sube al elegir.",
    },
  ],
  "components/arm/email-drawer.tsx": [
    {
      rule: "onSubmit",
      why: "El cajón de lectura del correo: «Responder» solo cambia de pantalla, no guarda nada.",
    },
  ],
  "routes/_app/users.tsx": [
    {
      rule: "form",
      why: "El buscador de la lista (correo o nombre): filtra, no guarda datos ni tiene rechazo del servidor.",
    },
    { rule: "onSubmit", why: "El mismo buscador: su envío fija el texto buscado." },
  ],
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return tsxFiles(path)
    return entry.name.endsWith(".tsx") ? [path] : []
  })
}

/** Sin comentarios: lo que se cita en un comentario no es código. */
function code(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
}

const CANCEL_ONLY = /^onSubmit=\{\(event\) => event\.preventDefault\(\)\}$/

/** Lo que incumple cada regla en un archivo, en palabras de lo que hay que hacer. */
function problems(source: string): Record<Rule, string[]> {
  const found: Record<Rule, string[]> = { nativo: [], form: [], onSubmit: [] }
  for (const match of source.matchAll(/<(textarea|select)(?=[\s>/])/g))
    found.nativo.push(
      `<${match[1]}> a mano: usa \`field.TextareaField\`/\`field.SelectField\` de \`useAppForm\``,
    )
  for (const match of source.matchAll(/<input(?=[\s>/])[^>]*?(?<!=)>/g)) {
    if (!/type="(file|checkbox)"/.test(match[0]))
      found.nativo.push(
        "<input> a mano: usa `field.TextField` (o el campo que toque) de `useAppForm`",
      )
  }
  for (const match of source.matchAll(/\srequired(?:=|\s|\/?>)/g))
    found.nativo.push(
      "`required` valida con el navegador: la regla va en el esquema de zod y el error sale en el campo",
    )
  for (const match of source.matchAll(/<form(?=[\s>])[\s\S]*?(?<!=)>/g)) {
    const tag = match[0]
    if (!/\bnoValidate\b/.test(tag) || !/onSubmit=\{[A-Za-z_]\w*\}/.test(tag))
      found.form.push(
        "<form> sin `noValidate` o con un `onSubmit` propio: usa `useFormSubmit(form)` de `useAppForm` y pásalo como `onSubmit={onSubmit}`",
      )
  }
  for (const match of source.matchAll(/\bonSubmit=\{\([^)]*\) =>/g)) {
    // Desde el `onSubmit=` hasta el cierre de su llave, en la misma línea o en las siguientes.
    const from = match.index ?? 0
    let depth = 0
    let end = from
    for (let i = source.indexOf("{", from); i < source.length; i++) {
      if (source[i] === "{") depth++
      if (source[i] === "}" && --depth === 0) {
        end = i + 1
        break
      }
    }
    if (!CANCEL_ONLY.test(source.slice(from, end)))
      found.onSubmit.push(
        "`onSubmit` en línea que hace algo más que cancelar el envío: el guardado va en `useAppForm({ onSubmit })` y se envía con `submitForm`/`useFormSubmit`",
      )
  }
  return found
}

describe("los formularios de la administración son useAppForm", () => {
  const files = tsxFiles(SRC).map((file) => ({
    path: relative(SRC, file).replaceAll("\\", "/"),
    found: problems(code(file)),
  }))

  it("ningún formulario queda fuera de useAppForm", () => {
    const allowed = (path: string, rule: Rule) =>
      (EXCEPTIONS[path] ?? []).some((exception) => exception.rule === rule)
    const unexpected = files.flatMap(({ path, found }) =>
      (Object.keys(found) as Rule[]).flatMap((rule) =>
        allowed(path, rule) ? [] : found[rule].map((message) => `${path}: ${message}`),
      ),
    )
    expect(
      unexpected,
      "Pasa ese formulario a `useAppForm` (ver `shared/packages/ui-patterns/AGENTS.md`, «Todo formulario es `useAppForm`»); no se agregan excepciones nuevas sin su motivo en `EXCEPTIONS`.",
    ).toEqual([])
  })

  it("cada excepción sigue haciendo falta (la lista solo puede achicarse)", () => {
    const stale = Object.entries(EXCEPTIONS).flatMap(([path, rules]) => {
      const file = files.find((item) => item.path === path)
      if (!file) return [`${path}: el archivo ya no existe; quita su excepción`]
      return rules
        .filter((exception) => file.found[exception.rule].length === 0)
        .map((exception) => `${path}: ya cumple la regla «${exception.rule}»; quita su excepción`)
    })
    expect(stale).toEqual([])
  })
})
