import { docToText, type DocNode, toDoc } from "@odentia/text-format"
import { type Editor, type JSONContent, markInputRule } from "@tiptap/core"
import { Bold } from "@tiptap/extension-bold"
import { Document } from "@tiptap/extension-document"
import { HardBreak } from "@tiptap/extension-hard-break"
import { Italic } from "@tiptap/extension-italic"
import { BulletList, ListItem, OrderedList } from "@tiptap/extension-list"
import { Paragraph } from "@tiptap/extension-paragraph"
import { Strike } from "@tiptap/extension-strike"
import { Text } from "@tiptap/extension-text"
import { Placeholder, UndoRedo } from "@tiptap/extensions"
import { EditorContent, useEditor, useEditorState } from "@tiptap/react"
import { cn } from "cn"
import { ListIcon, ListOrderedIcon, Redo2Icon, Undo2Icon } from "lucide-react"
import * as React from "react"
import { EditorFrame, type FormattedTextEditorProps, type FormattedTextProfile } from "./formatted-text-editor.js"
import { toggleVariants } from "./toggle.js"

/*
 * El editor limitado. Lo que no está en la lista de extensiones no existe: un título, un color,
 * una tabla o una imagen pegados quedan como texto o no entran.
 *
 * Las marcas se escriben como en WhatsApp (`*negrita*`, `_cursiva_`, `~tachado~`), no como en
 * Markdown, donde `*texto*` es cursiva. Las listas son de un solo nivel: Tab sale del campo.
 */

const markRule = (sign: string) =>
  new RegExp(`(?:^|\\s)(\\${sign}(?!\\s)([^${sign}]+)(?<!\\s)\\${sign})$`)

const asWhatsApp = <T extends typeof Bold | typeof Italic | typeof Strike>(extension: T, sign: string) =>
  extension.extend({
    addInputRules() {
      return [markInputRule({ find: markRule(sign), type: this.type })]
    },
    addPasteRules() {
      return []
    },
  })

const WhatsAppBold = asWhatsApp(Bold, "*")
const WhatsAppItalic = asWhatsApp(Italic, "_")
const WhatsAppStrike = asWhatsApp(Strike, "~")

/** Un punto de la lista sin sublistas: Enter da otro punto y Tab no lo mete adentro. */
const OneLevelItem = ListItem.extend({
  addKeyboardShortcuts() {
    return { Enter: () => this.editor.commands.splitListItem(this.name) }
  },
})

const PROFILE_EXTENSIONS = {
  whatsapp: [WhatsAppBold, WhatsAppItalic, WhatsAppStrike, BulletList, OrderedList, OneLevelItem],
  list: [BulletList, OneLevelItem],
} as const

/** Lo guardado, con solo lo que el perfil permite: lo demás queda como texto. */
function allowed(doc: DocNode, profile: FormattedTextProfile): JSONContent {
  if (profile === "whatsapp") return doc as JSONContent
  const clean = (node: DocNode): DocNode => {
    const type = node.type === "orderedList" ? "bulletList" : node.type
    const { marks: _marks, attrs: _attrs, ...rest } = node
    return { ...rest, type, ...(node.content ? { content: node.content.map(clean) } : {}) }
  }
  return clean(doc) as JSONContent
}

const EDITABLE = cn(
  "min-h-24 w-full px-3 py-3 outline-none",
  "[&_p+p]:mt-2 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_strong]:font-semibold",
  "[&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-muted-foreground [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
)

/** La letra del botón en español: N de negrita, C de cursiva, T de tachado. */
const Letter = ({ className, children }: { className: string; children: string }) => (
  <span aria-hidden className={cn("inline-block w-4 text-center text-[0.95rem] leading-none", className)}>
    {children}
  </span>
)

interface Tool {
  key: string
  label: string
  shortcut: string
  icon: React.ReactNode
  /** Texto a la vista desde la tableta («Lista»); en el teléfono, solo el ícono. */
  text?: string
  active: (editor: Editor) => boolean
  run: (editor: Editor) => void
  profiles: readonly FormattedTextProfile[]
  /** Solo desde la tableta: en el teléfono el teclado ya lo tiene. */
  wide?: boolean
}

const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl"

const TOOLS: readonly Tool[] = [
  {
    key: "bold",
    label: "Negrita",
    shortcut: `${mod}+B`,
    icon: <Letter className="font-bold">N</Letter>,
    active: (e) => e.isActive("bold"),
    run: (e) => e.chain().focus().toggleBold().run(),
    profiles: ["whatsapp"],
  },
  {
    key: "italic",
    label: "Cursiva",
    shortcut: `${mod}+I`,
    icon: <Letter className="font-serif italic">C</Letter>,
    active: (e) => e.isActive("italic"),
    run: (e) => e.chain().focus().toggleItalic().run(),
    profiles: ["whatsapp"],
  },
  {
    key: "strike",
    label: "Tachado",
    shortcut: `${mod}+Mayús+S`,
    icon: <Letter className="line-through">T</Letter>,
    active: (e) => e.isActive("strike"),
    run: (e) => e.chain().focus().toggleStrike().run(),
    profiles: ["whatsapp"],
  },
  {
    key: "bulletList",
    label: "Lista",
    shortcut: `${mod}+Mayús+8`,
    icon: <ListIcon aria-hidden />,
    text: "Lista",
    active: (e) => e.isActive("bulletList"),
    run: (e) => e.chain().focus().toggleBulletList().run(),
    profiles: ["whatsapp", "list"],
  },
  {
    key: "orderedList",
    label: "Lista numerada",
    shortcut: `${mod}+Mayús+7`,
    icon: <ListOrderedIcon aria-hidden />,
    text: "Numerada",
    active: (e) => e.isActive("orderedList"),
    run: (e) => e.chain().focus().toggleOrderedList().run(),
    profiles: ["whatsapp"],
  },
  {
    key: "undo",
    label: "Deshacer",
    shortcut: `${mod}+Z`,
    icon: <Undo2Icon aria-hidden />,
    active: () => false,
    run: (e) => e.chain().focus().undo().run(),
    profiles: ["whatsapp"],
    wide: true,
  },
  {
    key: "redo",
    label: "Rehacer",
    shortcut: `${mod}+Mayús+Z`,
    icon: <Redo2Icon aria-hidden />,
    active: () => false,
    run: (e) => e.chain().focus().redo().run(),
    profiles: ["whatsapp"],
    wide: true,
  },
]

const PRESSABLE = new Set(["bold", "italic", "strike", "bulletList", "orderedList"])

/** La barra: una sola parada de Tab y flechas para moverse (patrón «toolbar» de WAI-ARIA). */
function Toolbar({ editor, profile, tools, disabled }: { editor: Editor; profile: FormattedTextProfile; tools?: React.ReactNode; disabled?: boolean }) {
  const shown = TOOLS.filter((tool) => tool.profiles.includes(profile))
  const active = useEditorState({
    editor,
    selector: ({ editor: current }) => Object.fromEntries(shown.map((tool) => [tool.key, current ? tool.active(current) : false])),
  })
  const ref = React.useRef<HTMLDivElement>(null)
  // Los botones que se ven, también los de la pantalla («Mejorar»): una sola parada de Tab para
  // todos, la del último que tuvo el foco.
  const reachable = () =>
    [...(ref.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])].filter(
      // Sin los que esconde el ancho (deshacer en el teléfono).
      (button) => button === document.activeElement || (typeof button.checkVisibility === "function" ? button.checkVisibility() : true),
    )
  const [stop, setStop] = React.useState(0)
  React.useEffect(() => {
    const buttons = reachable()
    const at = Math.min(stop, buttons.length - 1)
    for (const [index, button] of buttons.entries()) button.tabIndex = index === at ? 0 : -1
  })
  const onFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const at = reachable().indexOf(event.target as unknown as HTMLButtonElement)
    if (at >= 0 && at !== stop) setStop(at)
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = reachable()
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    const next =
      event.key === "ArrowRight" ? (at + 1) % buttons.length
      : event.key === "ArrowLeft" ? (at - 1 + buttons.length) % buttons.length
      : event.key === "Home" ? 0
      : event.key === "End" ? buttons.length - 1
      : -1
    if (next < 0) return
    event.preventDefault()
    buttons[next]?.focus()
  }
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Formato"
      aria-orientation="horizontal"
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      className="order-last flex flex-wrap items-center gap-0.5 border-t border-input-border/60 px-1.5 py-1 md:order-first md:border-t-0 md:border-b"
    >
      {shown.map((tool) => (
        <button
          key={tool.key}
          type="button"
          disabled={disabled}
          aria-label={tool.label}
          aria-keyshortcuts={tool.shortcut.replace("Mayús", "Shift").replace("⌘", "Meta")}
          aria-pressed={PRESSABLE.has(tool.key) ? Boolean(active?.[tool.key]) : undefined}
          title={`${tool.label} (${tool.shortcut})`}
          // Que el clic no le quite el foco ni la selección al texto.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => tool.run(editor)}
          className={cn(
            toggleVariants({ size: "default" }),
            "touch:size-11 aria-pressed:bg-primary/10 aria-pressed:text-primary",
            tool.text && (profile === "list" ? "px-2" : "md:px-2"),
            tool.wide && "hidden md:inline-flex",
          )}
        >
          {tool.icon}
          {tool.text ? <span className={cn(profile !== "list" && "hidden md:inline")}>{tool.text}</span> : null}
        </button>
      ))}
      {tools ? <div className="ml-auto flex items-center gap-1">{tools}</div> : null}
    </div>
  )
}

/** El campo del editor, si ya está montado (antes, Tiptap no deja leerlo). */
function viewDom(editor: Editor | null): HTMLElement | null {
  if (!editor || editor.isDestroyed) return null
  try {
    return editor.view.dom
  } catch {
    return null
  }
}

export default function FormattedTextEditorCore(props: FormattedTextEditorProps & { takeFocus?: boolean }) {
  const { value, onChange, profile = "whatsapp", maxLength, placeholder, disabled, tools, status, id, onBlur, className } = props
  const emitted = React.useRef(value)
  const latest = React.useRef({ onChange, onBlur })
  latest.current = { onChange, onBlur }

  const editor = useEditor(
    {
      extensions: [
        Document,
        Paragraph,
        Text,
        HardBreak,
        UndoRedo,
        Placeholder.configure({ placeholder: placeholder ?? "" }),
        ...PROFILE_EXTENSIONS[profile],
      ],
      content: allowed(toDoc(value), profile),
      editable: !disabled,
      // Si la persona ya escribía en el campo simple mientras bajaba el editor, sigue aquí, al final.
      autofocus: props.takeFocus ? "end" : false,
      editorProps: {
        attributes: {
          class: EDITABLE,
          role: "textbox",
          "aria-multiline": "true",
          ...(id ? { id } : {}),
          ...(props.name ? { "data-name": props.name } : {}),
          ...(props["aria-label"] ? { "aria-label": props["aria-label"] } : {}),
          ...(props["aria-labelledby"] ? { "aria-labelledby": props["aria-labelledby"] } : {}),
          ...(props["aria-describedby"] ? { "aria-describedby": props["aria-describedby"] } : {}),
          ...(props["aria-invalid"] ? { "aria-invalid": String(props["aria-invalid"]) } : {}),
        },
        // Lo pegado sin formato (de WhatsApp, de un bloc de notas) se lee con el mismo lector de lo
        // guardado: `*hola*` llega en negrita. Lo pegado con formato (Docs, Word) lo filtra la lista.
        handlePaste(_view, event) {
          const data = event.clipboardData
          if (!data || data.getData("text/html")) return false
          const text = data.getData("text/plain")
          if (!text || !current.editor) return false
          const doc = allowed(toDoc(text), profile)
          current.editor.chain().focus().insertContent(doc.content ?? []).run()
          return true
        },
      },
      onUpdate: ({ editor: changed }) => {
        const text = docToText(changed.getJSON() as DocNode)
        if (text === emitted.current) return
        emitted.current = text
        latest.current.onChange(text)
      },
      onBlur: () => latest.current.onBlur?.(),
    },
    [profile],
  )
  const current = React.useRef<{ editor: Editor | null }>({ editor: null }).current
  current.editor = editor

  // Un valor que llega de afuera («Usar» de la IA, «Deshacer», otro producto) reemplaza lo escrito.
  React.useEffect(() => {
    if (!editor || value === emitted.current) return
    emitted.current = value
    editor.commands.setContent(allowed(toDoc(value), profile), { emitUpdate: false })
  }, [editor, value, profile])

  React.useEffect(() => {
    editor?.setEditable(!disabled)
  }, [editor, disabled])

  // Las demás llegan en cada pintada: el editor guarda las del primer montaje.
  React.useEffect(() => {
    const dom = viewDom(editor)
    if (!dom) return
    const set = (key: string, next: string | undefined) => (next ? dom.setAttribute(key, next) : dom.removeAttribute(key))
    set("aria-describedby", props["aria-describedby"])
    set("aria-invalid", props["aria-invalid"] ? String(props["aria-invalid"]) : undefined)
    set("aria-label", props["aria-label"])
    if (props["aria-labelledby"]) set("aria-labelledby", props["aria-labelledby"])
  }, [editor, props["aria-describedby"], props["aria-invalid"], props["aria-label"], props["aria-labelledby"]])

  // Tocar la etiqueta del campo (`<label for>`) pone el cursor en el texto, como en un campo simple.
  React.useEffect(() => {
    if (!editor || !id || typeof document === "undefined") return
    const labels = [...document.querySelectorAll<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`)]
    const focus = () => editor.commands.focus()
    for (const label of labels) label.addEventListener("click", focus)
    // Un `<label for>` no le da nombre a un campo que no es `<input>`: se lo da `aria-labelledby`.
    if (labels.length && !props["aria-label"] && !props["aria-labelledby"]) {
      for (const [index, label] of labels.entries()) label.id ||= `${id}-etiqueta${index ? `-${index}` : ""}`
      viewDom(editor)?.setAttribute("aria-labelledby", labels.map((label) => label.id).join(" "))
    }
    return () => {
      for (const label of labels) label.removeEventListener("click", focus)
    }
  }, [editor, id])

  if (!editor) return null
  return (
    <EditorFrame
      value={value}
      maxLength={maxLength}
      status={status}
      disabled={disabled}
      className={className}
      toolbar={<Toolbar editor={editor} profile={profile} tools={tools} disabled={disabled} />}
    >
      <EditorContent editor={editor} className="min-w-0" />
    </EditorFrame>
  )
}
