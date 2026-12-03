import { visibleLength } from "@odentia/text-format"
import { cn } from "cn"
import * as React from "react"

/*
 * Escribir un texto con formato y ver el formato al escribir, sin asteriscos. Lo que entrega es el
 * texto con las marcas de WhatsApp (`*negrita*`, `_cursiva_`, `~tachado~`, «- » y «1. »), el mismo
 * que lee `@odentia/text-format`: no se guarda HTML ni el formato del editor.
 *
 * El editor (Tiptap, fijo en 3.35.1 y limitado a esos formatos) se descarga aparte, al montarse.
 * Mientras baja, o si no baja, se escribe en el campo simple de siempre con el mismo valor: nada
 * se pierde, porque lo guardado es texto.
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

const Core = React.lazy(() => import("./formatted-text-editor-core.js"))

/** Si el editor no baja (mala señal), queda el campo simple. */
class LoadBoundary extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** El campo simple de respaldo, con el mismo valor y el mismo contador. */
function PlainFallback(props: FormattedTextEditorProps & { focused?: React.RefObject<boolean> }) {
  const { value, onChange, maxLength, placeholder, disabled, tools, status, id, name, onBlur, className } = props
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

function FormattedTextEditor(props: FormattedTextEditorProps) {
  // Si la persona escribía en el campo simple cuando llegó el editor, el foco pasa al editor.
  const focused = React.useRef(false)
  const fallback = <PlainFallback {...props} focused={focused} />
  return (
    <LoadBoundary fallback={<PlainFallback {...props} />}>
      <React.Suspense fallback={fallback}>
        <Core {...props} takeFocus={focused.current} />
      </React.Suspense>
    </LoadBoundary>
  )
}

export { FormattedTextEditor }
