import type { Editor } from "@tiptap/core"
import { cn } from "cn"
import { ListIcon, ListOrderedIcon, Redo2Icon, Undo2Icon } from "lucide-react"
import * as React from "react"
import type { FormattedTextProfile } from "./formatted-text-editor.js"
import { toggleVariants } from "./toggle.js"

/*
 * Lo que comparten el editor y su vista previa mientras baja: los botones de la barra, sus
 * medidas y las del campo. Es liviano (no importa Tiptap, solo sus tipos): así la vista previa
 * pinta la misma barra, apagada, sin esperar la descarga y sin que nada salte al llegar el editor.
 */

export const EDITABLE = cn(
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

export interface Tool {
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

export const TOOLS: readonly Tool[] = [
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

export const PRESSABLE = new Set(["bold", "italic", "strike", "bulletList", "orderedList"])

/** Las clases de la barra, las mismas con el editor listo y mientras baja. */
export const TOOLBAR_CLASS =
  "order-last flex flex-wrap items-center gap-0.5 border-t border-input-border/60 px-1.5 py-1 md:order-first md:border-t-0 md:border-b"

/** Las clases de cada botón de la barra. */
export function toolClass(tool: Tool, profile: FormattedTextProfile) {
  return cn(
    toggleVariants({ size: "default" }),
    "touch:size-11 aria-pressed:bg-primary/10 aria-pressed:text-primary",
    tool.text && (profile === "list" ? "px-2" : "md:px-2"),
    tool.wide && "hidden md:inline-flex",
  )
}

/** El contenido de un botón: su ícono y, desde la tableta, su texto. */
export function ToolContent({ tool, profile }: { tool: Tool; profile: FormattedTextProfile }) {
  return (
    <>
      {tool.icon}
      {tool.text ? <span className={cn(profile !== "list" && "hidden md:inline")}>{tool.text}</span> : null}
    </>
  )
}
