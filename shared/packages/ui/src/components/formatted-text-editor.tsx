import { visibleLength } from "@odentia/text-format"
import { cn } from "cn"
import * as React from "react"
import { FormattedText } from "./formatted-text.js"
import { EDITABLE, TOOLBAR_CLASS, TOOLS, ToolContent, toolClass } from "./formatted-text-toolbar.js"

/*
 * Escribir un texto con formato y ver el formato al escribir, sin asteriscos. Lo que entrega es el
 * texto con las marcas de WhatsApp (`*negrita*`, `_cursiva_`, `~tachado~`, «- » y «1. »), el mismo
 * que lee `@odentia/text-format`: no se guarda HTML ni el formato del editor.
 *
 * El editor (Tiptap, fijo en 3.35.1 y limitado a esos formatos) se descarga aparte, al montarse.
 * Mientras baja se ve el texto con su formato y la barra apagada; si no baja, reintenta solo y
 * deja «Reintentar». Si la persona toca para escribir antes, pasa al campo simple con el mismo valor:
 * nada se pierde, porque lo guardado es texto.
 *
 * Perfiles: `whatsapp` (negrita, cursiva, tachado, lista y lista numerada) y `list` (solo lista,
 * para los textos cortos). El componente no llama a ninguna IA: «Mejorar» y lo que sea de la
 * pantalla van en `tools`; «Borrador guardado» o «Sin señal», en `status`.
 */

export type FormattedTextProfile = "whatsapp" | "list"

export interface FormattedTextEditorProps {
  /** El texto guardado, con marcas. */
  value: string
  onChange: (value: string) => void
  profile?: FormattedTextProfile
  /** Tope de letras: cuenta lo que se ve, sin marcas. Muestra «46 de 500». */
  maxLength?: number
  placeholder?: string
  disabled?: boolean
  /** Botones de la pantalla al final de la barra («Mejorar»). */
  tools?: React.ReactNode
  /** Lo que se dice junto al contador («✓ Borrador guardado»). */
  status?: React.ReactNode
  id?: string
  name?: string
  "aria-invalid"?: boolean | "true" | "false"
  "aria-describedby"?: string
  "aria-label"?: string
  "aria-labelledby"?: string
  onBlur?: () => void
  className?: string
  /** Quién baja el editor: solo para pruebas e historias (simular que tarda o que falla). */
  loadEditor?: () => Promise<{ default: React.ComponentType<FormattedTextEditorProps & { takeFocus?: boolean }> }>
}

const FRAME =
  "flex w-full flex-col overflow-hidden rounded-2xl border border-input-border bg-input/50 text-base text-foreground transition-[color,box-shadow,background-color] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30 md:text-sm has-[[aria-invalid=true]]:border-destructive has-[[aria-invalid=true]]:ring-3 has-[[aria-invalid=true]]:ring-destructive/20 dark:has-[[aria-invalid=true]]:ring-destructive/40"

/** El marco común: el campo, y abajo lo que dice el campo y el contador. */
export function EditorFrame({
  toolbar,
  children,
  status,
  maxLength,
  value,
  disabled,
  className,
}: {
  toolbar?: React.ReactNode
  children: React.ReactNode
  status?: React.ReactNode
  maxLength?: number
  value: string
  disabled?: boolean
  className?: string
}) {
  const length = maxLength ? visibleLength(value) : 0
  const over = maxLength ? length > maxLength : false
  return (
    <div
      data-slot="formatted-text-editor"
      data-disabled={disabled || undefined}
      className={cn(FRAME, disabled && "cursor-not-allowed opacity-50", className)}
    >
      {toolbar}
      {children}
      {status != null || maxLength ? (
        <div className="flex min-h-7 items-center gap-3 px-3 pb-2 text-xs text-muted-foreground">
          <div className="min-w-0 flex-1">{status}</div>
          {maxLength ? (
            <span className={cn("shrink-0 tabular-nums", over && "font-medium text-destructive")} aria-live={over ? "polite" : undefined}>
              {length} de {maxLength}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

type CoreComponent = React.ComponentType<FormattedTextEditorProps & { takeFocus?: boolean }>
type CoreLoader = () => Promise<{ default: CoreComponent }>

const loadCore: CoreLoader = () => import("./formatted-text-editor-core.js")

/** Una vez bajado, el editor se queda: los demás campos nacen con él, sin vista previa. */
let loadedCore: CoreComponent | null = null

/** Esperas entre un intento y el siguiente (ms): tres reintentos solos, cada vez más lejos. */
const RETRY_DELAYS = [1500, 4000, 9000] as const

interface LoadState {
  Core: CoreComponent | null
  /** Intentos fallidos seguidos. */
  failures: number
  /** Ya no reintenta solo: queda «Reintentar». */
  gaveUp: boolean
}

/*
 * Baja el editor aparte. No usa `React.lazy` porque este guarda la promesa rechazada y nunca
 * vuelve a pedirlo: aquí cada intento llama de nuevo al cargador.
 */
function useEditorLoader(load: CoreLoader) {
  const [state, setState] = React.useState<LoadState>({ Core: load === loadCore ? loadedCore : null, failures: 0, gaveUp: false })
  const [round, setRound] = React.useState(0)
  React.useEffect(() => {
    if (state.Core) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const attempt = (n: number) => {
      load().then(
        (module) => {
          if (!alive) return
          if (load === loadCore) loadedCore = module.default
          setState({ Core: module.default, failures: 0, gaveUp: false })
        },
        () => {
          if (!alive) return
          const delay = RETRY_DELAYS[n]
          setState({ Core: null, failures: n + 1, gaveUp: delay === undefined })
          if (delay !== undefined) timer = setTimeout(() => attempt(n + 1), delay)
        },
      )
    }
    attempt(0)
    return () => {
      alive = false
      clearTimeout(timer)
    }
    // Solo cuando se pide de nuevo: el cargador no cambia entre pintadas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round])
  const retry = React.useCallback(() => {
    setState((current) => ({ ...current, failures: 0, gaveUp: false }))
    setRound((current) => current + 1)
  }, [])
  return { ...state, retry }
}

/** Lo que se dice en el pie mientras el editor no está. */
function Note({ children, retry }: { children: React.ReactNode; retry?: () => void }) {
  return (
    <span role="status" className="inline-flex flex-wrap items-center gap-x-2">
      {children}
      {retry ? (
        <button type="button" onClick={retry} className="rounded-sm font-medium text-primary underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/30">
          Reintentar
        </button>
      ) : null}
    </span>
  )
}

/** El pie: lo de la pantalla («Borrador guardado») y, si el editor no está, lo que pasa con él. */
function withNote(status: React.ReactNode, note: React.ReactNode) {
  if (note == null) return status
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {status}
      {note}
    </span>
  )
}

/** El campo simple, con el mismo valor y el mismo contador. */
function PlainFallback(props: FormattedTextEditorProps & { focused?: React.RefObject<boolean>; autoFocusEnd?: boolean }) {
  const { value, onChange, maxLength, placeholder, disabled, tools, status, id, name, onBlur, className } = props
  const ref = React.useRef<HTMLTextAreaElement>(null)
  // Si llegó tocando la vista previa para escribir, el cursor queda al final del texto.
  React.useEffect(() => {
    const field = ref.current
    if (!props.autoFocusEnd || !field) return
    field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
    // Solo al pasar a escribir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <EditorFrame
      value={value}
      maxLength={maxLength}
      status={status}
      disabled={disabled}
      className={className}
      toolbar={tools ? <div className="order-last flex justify-end gap-1 px-2 pb-2 md:order-first md:pt-2 md:pb-0">{tools}</div> : null}
    >
      <textarea
        ref={ref}
        data-slot="formatted-text-fallback"
        id={id}
        name={name}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={props["aria-invalid"]}
        aria-describedby={props["aria-describedby"]}
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => {
          if (props.focused) props.focused.current = true
        }}
        onBlur={() => {
          if (props.focused) props.focused.current = false
          onBlur?.()
        }}
        className="field-sizing-content min-h-24 w-full resize-none bg-transparent px-3 py-3 outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
    </EditorFrame>
  )
}

/*
 * Mientras el editor baja (o no baja): el texto con su formato, sin asteriscos, y la barra
 * apagada con los mismos botones y las mismas medidas. Tocarlo para escribir pasa al campo simple.
 */
function Preview(props: FormattedTextEditorProps & { note: React.ReactNode; onWrite: () => void }) {
  const { value, profile = "whatsapp", maxLength, placeholder, disabled, tools, status, id, className, note, onWrite } = props
  const shown = TOOLS.filter((tool) => tool.profiles.includes(profile))
  return (
    <EditorFrame
      value={value}
      maxLength={maxLength}
      status={withNote(status, note)}
      disabled={disabled}
      className={className}
      toolbar={
        <div role="toolbar" aria-label="Formato" aria-orientation="horizontal" className={TOOLBAR_CLASS}>
          {shown.map((tool) => (
            <button key={tool.key} type="button" disabled aria-label={tool.label} title={tool.label} className={toolClass(tool, profile)}>
              <ToolContent tool={tool} profile={profile} />
            </button>
          ))}
          {tools ? <div className="ml-auto flex items-center gap-1">{tools}</div> : null}
        </div>
      }
    >
      <div
        data-slot="formatted-text-preview"
        id={id}
        role="textbox"
        aria-multiline="true"
        aria-readonly="true"
        aria-invalid={props["aria-invalid"]}
        aria-describedby={props["aria-describedby"]}
        aria-label={props["aria-label"]}
        aria-labelledby={props["aria-labelledby"]}
        tabIndex={disabled ? undefined : 0}
        onFocus={disabled ? undefined : onWrite}
        onPointerDown={disabled ? undefined : onWrite}
        className={cn(EDITABLE, "cursor-text")}
      >
        {value.trim() ? (
          <FormattedText value={value} className="space-y-0 [&_ol]:space-y-0 [&_ul]:space-y-0" />
        ) : (
          <p className="text-muted-foreground">{placeholder}</p>
        )}
      </div>
    </EditorFrame>
  )
}

function FormattedTextEditor({ loadEditor = loadCore, ...props }: FormattedTextEditorProps) {
  const { Core, failures, gaveUp, retry } = useEditorLoader(loadEditor)
  // Si la persona escribía en el campo simple cuando llegó el editor, el foco pasa al editor.
  const focused = React.useRef(false)
  const [writing, setWriting] = React.useState(false)
  if (Core) return <Core {...props} takeFocus={focused.current} />
  if (writing)
    return (
      <PlainFallback
        {...props}
        focused={focused}
        autoFocusEnd
        status={withNote(
          props.status,
          <Note retry={failures > 0 ? retry : undefined}>Sin el editor, la negrita va entre asteriscos. Tu clienta la ve en negrita.</Note>,
        )}
      />
    )
  const note =
    failures === 0 ? (
      <Note>Preparando el editor…</Note>
    ) : (
      <Note retry={retry}>{gaveUp ? "No cargó el editor." : "No cargó el editor. Lo intento de nuevo solo."}</Note>
    )
  return <Preview {...props} note={note} onWrite={() => setWriting(true)} />
}

export { FormattedTextEditor }
