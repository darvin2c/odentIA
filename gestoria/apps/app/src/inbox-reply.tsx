import { Button } from "@shared/ui"
import {
  Attachment as AttachmentChip,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
} from "@shared/ui/components/ai-elements/attachments"
import {
  PromptInput,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from "@shared/ui/components/ai-elements/prompt-input"
import { SpeechInput } from "@shared/ui/components/ai-elements/speech-input"
import {
  DetailDrawer,
  ErrorState,
  LoadingState,
  submitForm,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { CornerDownLeft, FileText, Paperclip } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { type Chat, channels, type Draft } from "./inbox-chat"
import { api } from "./lib/api"

/** Lo que WhatsApp, Instagram y Messenger aceptan como adjunto desde la Bandeja. */
const ACCEPT =
  "image/jpeg,image/png,image/webp,audio/ogg,audio/mpeg,audio/wav,audio/mp4,application/pdf"

/** Dictar usa la voz del navegador (Chrome, Edge, Safari); donde no la hay, no se ofrece. */
function canDictate() {
  return (
    typeof window !== "undefined" &&
    ("SpeechRecognition" in window || "webkitSpeechRecognition" in window)
  )
}

/**
 * Responder a la clienta (PromptInput de AI Elements). El borrador vive en la Bandeja (por chat,
 * para que sobreviva al cambiar de chat) y esta caja lo muestra: cada tecla le da un `id` nuevo, y
 * un reintento tras un fallo conserva el mismo `id` para que el mensaje no salga dos veces.
 * Enter envía y Mayús+Enter baja de línea, como en WhatsApp Web. Con un archivo elegido sale primero
 * el archivo y después el texto, cada uno con su `id`: si falla el texto, el reintento no repite el
 * archivo (la Bandeja lo quita al subirlo).
 */
export function ReplyForm({
  chat,
  draft,
  needsTemplate,
  onDraft,
  send,
  busy,
  header,
  file,
  onPickFile,
  onRemoveFile,
  uploadFile,
  onTemplates,
}: {
  chat: Chat
  draft: Draft | undefined
  needsTemplate: boolean
  onDraft: (draft: Draft) => void
  send: (input: Draft & { chatId: string }) => Promise<unknown>
  busy: boolean
  /** Por dónde y hasta cuándo se responde: la línea de arriba de la caja. */
  header?: ReactNode
  /** El archivo elegido para este chat, si lo hay. */
  file?: { id: string; file: File } | undefined
  /** Sin esto no se ofrece adjuntar (fuera de las 24 horas, por ejemplo). */
  onPickFile?: (file: File) => void
  onRemoveFile?: () => void
  uploadFile?: () => Promise<unknown>
  /** Abre los mensajes aprobados de WhatsApp. */
  onTemplates?: () => void
}) {
  const latest = useRef({ draft, needsTemplate, busy, file, uploadFile })
  latest.current = { draft, needsTemplate, busy, file, uploadFile }
  const picker = useRef<HTMLInputElement>(null)
  const form = useAppForm({
    defaultValues: { text: draft?.text ?? "" },
    validators: {
      onSubmit: ({ value }) => {
        const text = value.text.trim()
        if (!text && !latest.current.file) return { fields: { text: "Escribe la respuesta." } }
        if (text && latest.current.needsTemplate)
          return {
            fields: {
              text:
                chat.channel === "whatsapp"
                  ? "Pasaron 24 horas desde su último mensaje: elige un mensaje aprobado para escribirle."
                  : "Pasaron 24 horas desde su último mensaje: podrás responder cuando la clienta vuelva a escribir.",
            },
          }
        return undefined
      },
    },
    onSubmit: async ({ value }) => {
      const { draft: current, busy: sending, file: chosen, uploadFile: upload } = latest.current
      if (sending) return
      if (chosen && upload) await upload()
      if (!value.text.trim()) return
      await send({
        chatId: chat.id,
        text: value.text,
        id: current?.id ?? crypto.randomUUID(),
        ...(current?.template ? { template: current.template } : {}),
      })
      setSent((n) => n + 1)
    },
  })
  // Un mensaje aprobado elegido o el envío ya hecho cambian el borrador desde fuera: el campo lo sigue.
  const outside = draft?.text ?? ""
  useEffect(() => {
    if (form.state.values.text !== outside)
      form.setFieldValue("text", outside, { dontRunListeners: true })
  }, [form, outside])
  const error = useFormSubmitError(form)
  const sending = useStore(form.store, (state) => state.isSubmitting)
  const text = useStore(form.store, (state) => state.values.text)
  // La vista previa del archivo elegido: se libera al cambiarlo o al salir.
  const preview = useMemo(() => (file ? URL.createObjectURL(file.file) : ""), [file])
  useEffect(() => () => (preview ? URL.revokeObjectURL(preview) : undefined), [preview])
  const label = `Responder por ${channels[chat.channel]}`
  // Cada envío vuelve a montar el dictado: si seguía escuchando, se apaga con el mensaje que salió.
  const [sent, setSent] = useState(0)
  return (
    <div className="flex flex-col gap-1.5">
      <form.AppField
        name="text"
        // Otro texto, otro mensaje: el `id` nuevo y sin la plantilla que se había elegido.
        listeners={{
          onChange: ({ value }) => onDraft({ text: value, id: crypto.randomUUID() }),
        }}
      >
        {(field) => (
          <field.Control label="Respuesta" hideLabel>
            {(control) => (
              <PromptInput
                className="bg-background shadow-xs"
                onSubmit={async (_message, event) => {
                  // `event.target`: PromptInput espera antes de llamar y para entonces no hay `currentTarget`.
                  const sent = await submitForm(form, { root: event.target as HTMLFormElement })
                  // Lanza para que PromptInput conserve lo escrito y se pueda reintentar.
                  if (!sent) throw new Error("No se envió")
                }}
              >
                {header ? (
                  <PromptInputHeader className="w-full flex-wrap gap-x-2 gap-y-1 pb-0 text-xs text-muted-foreground">
                    {header}
                  </PromptInputHeader>
                ) : null}
                {file ? (
                  <PromptInputHeader className="w-full pb-0">
                    <Attachments variant="inline">
                      <AttachmentChip
                        data={{
                          id: file.id,
                          type: "file",
                          url: preview,
                          mediaType: file.file.type,
                          filename: file.file.name,
                        }}
                        onRemove={onRemoveFile}
                      >
                        <AttachmentPreview />
                        <AttachmentInfo />
                        <AttachmentRemove label="Quitar el archivo" />
                      </AttachmentChip>
                    </Attachments>
                  </PromptInputHeader>
                ) : null}
                <PromptInputBody>
                  <PromptInputTextarea
                    {...control.props}
                    aria-label="Respuesta"
                    rows={1}
                    maxLength={4000}
                    className="min-h-11 max-h-48"
                    placeholder={
                      file
                        ? "Agrega un texto, si quieres… (Enter envía)"
                        : "Escribe una respuesta… (Enter envía, Mayús+Enter baja de línea)"
                    }
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value)}
                    // PromptInput guarda lo pegado como adjunto propio, que la Bandeja no envía: un texto
                    // se pega como texto, y una captura sola pasa a ser el archivo de este chat.
                    onPaste={(e) => {
                      const data = e.clipboardData
                      if (data.types.includes("text/plain")) return
                      const pasted = Array.from(data.files).find((f) => ACCEPT.includes(f.type))
                      if (!pasted || !onPickFile) return
                      e.preventDefault()
                      onPickFile(pasted)
                    }}
                  />
                </PromptInputBody>
                <PromptInputFooter>
                  <PromptInputTools>
                    {onPickFile ? (
                      <>
                        <PromptInputButton
                          // Sin `tooltip`: el de PromptInputButton envuelve un botón dentro de otro.
                          title="Adjuntar una foto, un audio o un PDF"
                          aria-label="Adjuntar archivo"
                          className="max-sm:size-11"
                          onClick={() => picker.current?.click()}
                        >
                          <Paperclip className="size-4" aria-hidden />
                        </PromptInputButton>
                        <input
                          ref={picker}
                          className="sr-only"
                          tabIndex={-1}
                          aria-hidden
                          type="file"
                          accept={ACCEPT}
                          onChange={(e) => {
                            const chosen = e.currentTarget.files?.[0]
                            if (chosen) onPickFile(chosen)
                            e.currentTarget.value = ""
                          }}
                        />
                      </>
                    ) : null}
                    {onTemplates ? (
                      <PromptInputButton
                        title="Mensajes aprobados de WhatsApp"
                        className="max-sm:min-h-11 max-sm:min-w-11"
                        onClick={onTemplates}
                      >
                        <FileText className="size-4" aria-hidden />
                        <span className="max-sm:sr-only">Mensaje aprobado</span>
                      </PromptInputButton>
                    ) : null}
                    {canDictate() ? (
                      <SpeechInput
                        key={sent}
                        lang="es-PE"
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Dictar la respuesta"
                        title="Dictar la respuesta"
                        className="max-sm:size-11"
                        onTranscriptionChange={(said) =>
                          field.handleChange(
                            text.trim() ? `${text.trimEnd()} ${said.trim()}` : said.trim(),
                          )
                        }
                      />
                    ) : null}
                  </PromptInputTools>
                  <PromptInputSubmit
                    size="sm"
                    aria-label={label}
                    title={`${label} (Enter)`}
                    className="min-h-11 gap-1.5 px-3 sm:min-h-8"
                    disabled={sending || busy}
                  >
                    Responder
                    <CornerDownLeft className="size-3.5 max-sm:hidden" aria-hidden />
                  </PromptInputSubmit>
                </PromptInputFooter>
              </PromptInput>
            )}
          </field.Control>
        )}
      </form.AppField>
      {error ? (
        <p role="alert" className="px-1 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

type Template = {
  name: string
  language: string
  /** El nombre que se lee en el selector («Pedido confirmado»). */
  title?: string
  body: string
  variables: number
  link?: string | null
  /** Qué es cada {{n}}, en orden; `key` nulo es un dato ajeno que gestorIA no conoce. */
  fields?: { key: "name" | "order" | "store" | "amount" | null; label: string }[]
  /** Lo que sugiere el chat para cada dato (vacío si no lo tiene). */
  values?: Partial<Record<"name" | "order" | "store" | "amount", string>>
}

/** El nombre de cada dato, aunque la API no lo mande. */
const fieldLabel = (row: Template, index: number) =>
  row.fields?.[index]?.label ?? `Dato ${index + 1}`

/** Los datos sugeridos del chat para una plantilla, en el orden de sus {{n}}. */
function suggested(row: Template): string[] {
  return Array.from({ length: row.variables }, (_, i) => {
    const key = row.fields?.[i]?.key
    return (key && row.values?.[key]) || ""
  })
}

/**
 * Los mensajes aprobados de WhatsApp, en su cajón: se elige uno, se llenan sus datos viendo cómo
 * queda y pasa a la caja de respuesta para revisarlo antes de enviarlo.
 */
export function TemplatesDrawer({
  path,
  open,
  onClose,
  choose,
}: {
  path: string
  open: boolean
  onClose: () => void
  choose: (text: string, name: string, language: string) => void
}) {
  const query = useQuery({
    queryKey: ["templates", path],
    enabled: open,
    queryFn: () => api<Template[]>(path),
  })
  const rows = useRef(query.data)
  rows.current = query.data
  const form = useAppForm({
    defaultValues: { template: "", values: [] as string[] },
    validators: {
      onSubmit: ({ value }) => {
        const row = rows.current?.find((t) => `${t.name}/${t.language}` === value.template)
        if (!row) return { fields: { template: "Elige un mensaje." } }
        for (let i = 0; i < row.variables; i++)
          if (!value.values[i]?.trim())
            return { fields: { [`values[${i}]`]: `Escribe ${fieldLabel(row, i).toLowerCase()}.` } }
        return undefined
      },
    },
    onSubmit: ({ value }) => {
      const row = rows.current?.find((t) => `${t.name}/${t.language}` === value.template)
      if (!row) return
      choose(fill(row.body, value.values), row.name, row.language)
      form.reset()
      onClose()
    },
  })
  const submit = useFormSubmit(form)
  const selected = useStore(form.store, (state) => state.values.template)
  const values = useStore(form.store, (state) => state.values.values)
  const row = query.data?.find((t) => `${t.name}/${t.language}` === selected)
  const missing = row
    ? Array.from({ length: row.variables }, (_, i) => i).filter((i) => !values[i]?.trim())
    : []
  return (
    <DetailDrawer
      open={open}
      // Encima de la Bandeja, sin apretarla: se elige y se vuelve a la caja de respuesta.
      dock={false}
      onClose={onClose}
      title="Mensajes aprobados de WhatsApp"
      description="Mensajes que WhatsApp ya aprobó. Dentro de las 24 horas de su último mensaje puedes usarlos o escribir lo que quieras; pasadas las 24 horas, WhatsApp solo deja escribirle con uno de estos."
    >
      {query.isPending ? (
        <LoadingState message="Consultando WhatsApp" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data.length ? (
        <p className="text-sm">La cuenta aún no tiene mensajes aprobados disponibles.</p>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-4">
          <form.AppField
            name="template"
            listeners={{
              onChange: ({ value }) => {
                const next = rows.current?.find((t) => `${t.name}/${t.language}` === value)
                form.setFieldValue("values", next ? suggested(next) : [])
              },
            }}
          >
            {(field) => (
              <field.SelectField
                label="Mensaje"
                placeholder="Elige un mensaje"
                options={[
                  { value: "", label: "Elige un mensaje" },
                  ...query.data.map((t) => ({
                    value: `${t.name}/${t.language}`,
                    label: t.title ?? t.name.replace(/_+/g, " "),
                  })),
                ]}
              />
            )}
          </form.AppField>
          {row && (
            <>
              {Array.from({ length: row.variables }, (_, i) => i).map((index) => (
                <form.AppField key={index} name={`values[${index}]`}>
                  {(field) => <field.TextField label={fieldLabel(row, index)} maxLength={180} />}
                </form.AppField>
              ))}
              <figure className="flex flex-col gap-1.5">
                <figcaption className="text-xs font-medium text-muted-foreground">
                  Así le llega
                </figcaption>
                <p className="ml-auto max-w-[90%] whitespace-pre-wrap rounded-2xl rounded-br-md border border-primary/20 bg-primary/10 px-3.5 py-2 text-sm">
                  {filled(row, values)}
                </p>
                {row.link ? (
                  <p className="text-right text-xs font-medium text-primary">
                    {row.link} · abre la página del último pedido de este chat
                  </p>
                ) : null}
              </figure>
              <Button type="submit" className="min-h-11 self-start" disabled={missing.length > 0}>
                Usar en la respuesta
              </Button>
              {missing.length > 0 ? (
                <p className="text-xs text-muted-foreground">
                  Falta: {missing.map((i) => fieldLabel(row, i).toLowerCase()).join(", ")}.
                </p>
              ) : null}
            </>
          )}
        </form>
      )}
    </DetailDrawer>
  )
}

/** La plantilla con sus datos puestos; lo que falta queda como `{{n}}`. */
function fill(body: string, values: readonly string[]): string {
  return body.replace(
    /\{\{(\d+)\}\}/g,
    (placeholder, n: string) => values[Number(n) - 1]?.trim() || placeholder,
  )
}

/** La vista previa: los datos puestos; lo que falta se ve como «[Nombre de la clienta]» resaltado. */
function filled(row: Template, values: readonly string[]) {
  return row.body.split(/(\{\{\d+\}\})/).map((part, i) => {
    const n = /^\{\{(\d+)\}\}$/.exec(part)?.[1]
    if (!n) return part
    const value = values[Number(n) - 1]?.trim()
    return value ? (
      value
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: piezas fijas de un mismo texto
      <mark key={i} className="rounded bg-warning/20 px-1">
        [{fieldLabel(row, Number(n) - 1)}]
      </mark>
    )
  })
}
