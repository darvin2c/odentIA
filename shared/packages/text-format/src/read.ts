/**
 * El lector del texto con formato: lo que escribe una persona y se guarda como texto con las marcas
 * de WhatsApp (`*negrita*`, `_cursiva_`, `~tachado~`, «- » y «1. » para las listas). Entiende también
 * `**negrita**`, que se guardaba antes, así que lo ya escrito se abre bien sin migrar nada.
 *
 * Con `links`, además `[texto](https://…)` y las direcciones sueltas como enlace (correo y vitrina).
 * Solo enlaces `https:` y `mailto:`; una dirección `javascript:` o `http:` queda como texto.
 *
 * Lo que no es una de esas marcas (títulos, tablas, `<b>`, `<script>`) es texto y se pinta como
 * texto: ninguna salida arma HTML con lo que escribió alguien.
 *
 * Un signo que la persona escribió como letra y se leería como marca se guarda con `\` delante
 * (`Escribe \*así\*`); el lector lo devuelve sin la barra.
 */

export type TextInline =
  | { kind: "text"; text: string }
  | { kind: "strong"; children: TextInline[] }
  | { kind: "em"; children: TextInline[] }
  | { kind: "strike"; children: TextInline[] }
  | { kind: "link"; href: string; text: string }

export type TextBlock =
  | { kind: "paragraph"; lines: TextInline[][] }
  | {
      kind: "list"
      ordered: boolean
      /** El número con que empieza una lista numerada: se respeta el que escribió. */
      start: number
      items: TextInline[][]
    }

export interface ReadOptions {
  /** Enlaces con texto y direcciones sueltas (correo, vitrina). Sin esto, son texto. */
  links?: boolean
}

export const BULLET_LINE = /^\s{0,3}[-*+•]\s+(.*)$/
export const NUMBERED_LINE = /^\s{0,3}(\d{1,9})[.)]\s+(.*)$/

/**
 * Los signos que la barra `\` vuelve letra: solo los de las marcas. Cualquier otra barra es texto
 * («\\servidor\carpeta», «C:\(x)» quedan como se escribieron).
 */
const ESCAPABLE = /\\([*_~])/g
const unescapeSigns = (text: string) => text.replace(ESCAPABLE, "$1")

/** Un renglón de párrafo guardado con `\` para no leerse como punto de lista («\- », «1\. »). */
const unguardLine = (line: string) =>
  line.replace(/^(\s*)\\([-*+•]\s)/, "$1$2").replace(/^(\s*\d{1,9})\\([.)]\s)/, "$1$2")

/** Un enlace que se acepta: https con host, o mailto con una dirección. */
export function safeHref(raw: string): string | null {
  const href = raw.trim()
  if (/^mailto:[^\s<>"@]+@[^\s<>"@]+\.[^\s<>"@]+$/i.test(href)) return href
  try {
    const url = new URL(href)
    return url.protocol === "https:" && url.hostname ? href : null
  } catch {
    return null
  }
}

/*
 * Un solo recorrido por la línea: enlace con texto, negrita (con ** o con *), cursiva (con _),
 * tachado (con ~) y dirección suelta. La marca va pegada al texto y no corta palabras
 * («foto_1_final», «2*3*4» quedan como están); una marca con `\` delante es letra. Lo que no
 * cierra queda como texto, con sus marcas.
 */
const MARKS = String.raw`\*\*(?=\S)(.+?)(?<=[^\s\\]|\\[*_~])\*\*|(?<![\p{L}\p{N}*\\])\*(?=[^\s*])(.+?)(?<=[^\s*\\]|\\[*_~])\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_\\])_(?=[^\s_])(.+?)(?<=[^\s_\\]|\\[*_~])_(?![\p{L}\p{N}_])|(?<![\p{L}\p{N}~\\])~(?=[^\s~])(.+?)(?<=[^\s~\\]|\\[*_~])~(?![\p{L}\p{N}~])`
const LINK = String.raw`\[([^\]\n]{1,500})\]\(((?:[^()\s]|\([^()\s]{0,500}\)){1,2000})\)`
const BARE = String.raw`((?:https:\/\/|mailto:)[^\s<>"]+)`
const INLINE_WITH_LINKS = new RegExp(`${LINK}|${MARKS}|${BARE}`, "gu")
const INLINE_MARKS = new RegExp(`()()${MARKS}()`, "gu")

/**
 * Lo que cierra una oración no es parte de la dirección suelta: «https://a.pe.» o
 * «(ver https://a.pe)». Un «)» que cierra uno de la dirección se queda:
 * «https://es.wikipedia.org/wiki/Lima_(Perú)».
 */
function trimUrl(url: string): { url: string; rest: string } {
  const count = (text: string, char: string) => text.split(char).length - 1
  let end = url.length
  while (end > 0) {
    const head = url.slice(0, end)
    const last = head.at(-1) ?? ""
    if (/[.,;:!?\]'"»]/.test(last)) end--
    else if (last === ")" && count(head, ")") > count(head, "(")) end--
    else break
  }
  return { url: url.slice(0, end), rest: url.slice(end) }
}

function pushText(out: TextInline[], text: string) {
  if (!text) return
  const last = out.at(-1)
  if (last?.kind === "text") last.text += text
  else out.push({ kind: "text", text })
}

/** Las marcas de una línea. */
export function readInline(line: string, options: ReadOptions = {}): TextInline[] {
  const out: TextInline[] = []
  const pattern = options.links ? INLINE_WITH_LINKS : INLINE_MARKS
  let at = 0
  for (const match of line.matchAll(pattern)) {
    const start = match.index ?? 0
    pushText(out, unescapeSigns(line.slice(at, start)))
    at = start + match[0].length
    const [whole, linkText, linkHref, double, star, under, tilde, bare] = match
    if (linkText && linkHref) {
      const href = safeHref(linkHref)
      if (href) out.push({ kind: "link", href, text: unescapeSigns(linkText) })
      else pushText(out, whole)
    } else if (double !== undefined || star !== undefined) {
      out.push({ kind: "strong", children: readInline(double ?? star ?? "", options) })
    } else if (under !== undefined) {
      out.push({ kind: "em", children: readInline(under, options) })
    } else if (tilde !== undefined) {
      out.push({ kind: "strike", children: readInline(tilde, options) })
    } else if (bare) {
      const { url, rest } = trimUrl(bare)
      const href = safeHref(url)
      if (href) out.push({ kind: "link", href, text: url.replace(/^mailto:/i, "") })
      else pushText(out, url)
      pushText(out, rest)
    } else {
      pushText(out, whole)
    }
  }
  pushText(out, unescapeSigns(line.slice(at)))
  return out
}

/** Los bloques del texto: párrafos (separados por una línea en blanco) y listas de un nivel. */
export function readText(text: string | null | undefined, options: ReadOptions = {}): TextBlock[] {
  const blocks: TextBlock[] = []
  let paragraph: string[] = []
  let list: { ordered: boolean; start: number; items: string[] } | null = null
  const flushParagraph = () => {
    if (paragraph.length)
      blocks.push({ kind: "paragraph", lines: paragraph.map((l) => readInline(l, options)) })
    paragraph = []
  }
  const flushList = () => {
    if (list)
      blocks.push({
        kind: "list",
        ordered: list.ordered,
        start: list.start,
        items: list.items.map((item) => readInline(item, options)),
      })
    list = null
  }
  for (const raw of String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")) {
    const line = raw.trimEnd()
    if (!line.trim()) {
      flushParagraph()
      flushList()
      continue
    }
    const bullet = BULLET_LINE.exec(line)
    const numbered = bullet ? null : NUMBERED_LINE.exec(line)
    if (bullet || numbered) {
      flushParagraph()
      const ordered = Boolean(numbered)
      if (list && list.ordered !== ordered) flushList()
      list ??= { ordered, start: numbered ? Number(numbered[1]) : 1, items: [] }
      list.items.push(((numbered ? numbered[2] : bullet?.[1]) ?? "").trim())
      continue
    }
    flushList()
    paragraph.push(unguardLine(line.trim()))
  }
  flushParagraph()
  flushList()
  return blocks
}
