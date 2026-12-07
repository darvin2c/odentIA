/**
 * Lo que se escribe en la ficha de un caso de Soporte, cada cosa su propio
 * `useAppForm`: la respuesta a la clínica y la nota interna, la respuesta común
 * a varios casos y el pedido de acceso para mirar.
 *
 * Los borradores viven en la página (uno por caso) y cada formulario nace con el
 * suyo (`initial`) y lo devuelve al escribir (`onDraft`): cambiar de ficha
 * conserva cada texto y nunca manda el de un caso en otro. Solo se limpian al
 * enviarse con éxito; si el servidor rechaza, el texto se queda y el motivo sale
 * junto al campo o junto al botón.
 */
import {
  ConfirmDialog,
  clearSubmitErrors,
  SubmitButton,
  submitForm,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useRef, useState } from "react"
import { z } from "zod"

/** Lo que acepta el servidor en un mensaje de soporte. */
const BODY_MAX = 4000

function bodySchema(empty: string) {
  return z.object({
    body: z
      .string()
      .trim()
      .min(1, empty)
      .max(BODY_MAX, `Escribe como mucho ${BODY_MAX} caracteres`),
  })
}

/** El mensaje de error que no es de ningún campo, junto a los botones. */
function FormError({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  ) : null
}

/** «Responder a la clínica» o «Nota interna»: un texto y un botón que lo envía. */
export function CaseTextForm({
  id,
  label,
  rows,
  empty,
  submitLabel,
  variant,
  initial,
  onDraft,
  send,
}: {
  /** Id del campo de texto. */
  id: string
  label: string
  rows: number
  /** Lo que se dice si se envía sin escribir nada. */
  empty: string
  submitLabel: string
  variant?: "default" | "outline"
  /** El borrador de este caso al abrir la ficha. */
  initial: string
  /** Cada cambio del texto, para que la página lo guarde por caso. */
  onDraft: (text: string) => void
  /** Envía el texto ya recortado; si lanza, el rechazo se dice en el formulario. */
  send: (body: string) => Promise<unknown>
}) {
  // Congelado: lo que escribe la persona no vuelve a ser el valor inicial del formulario.
  const [start] = useState(initial)
  const form = useAppForm({
    defaultValues: { body: start },
    validators: { onSubmit: bodySchema(empty) },
    onSubmit: async ({ value, formApi }) => {
      await send(value.body.trim())
      formApi.reset({ body: "" })
    },
  })
  const onSubmit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  const pending = useStore(form.store, (state) => state.isSubmitting)
  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-1.5">
      <form.AppField name="body" listeners={{ onChange: ({ value }) => onDraft(value) }}>
        {(field) => <field.TextareaField id={id} label={label} rows={rows} maxLength={BODY_MAX} />}
      </form.AppField>
      <SubmitButton
        type="submit"
        variant={variant}
        className="min-h-11 self-start sm:min-h-9"
        pending={pending}
      >
        {submitLabel}
      </SubmitButton>
      <FormError message={error} />
    </form>
  )
}

/** «Responder a N casos con el mismo texto»: un mensaje privado por caso. */
export function ManyReplyForm({
  recipients,
  initial,
  onDraft,
  send,
}: {
  /** Las clínicas destinatarias, en el orden de los casos elegidos. */
  recipients: string[]
  initial: string
  onDraft: (text: string) => void
  send: (body: string) => Promise<unknown>
}) {
  const [start] = useState(initial)
  const form = useAppForm({
    defaultValues: { body: start },
    validators: { onSubmit: bodySchema("Escribe la respuesta") },
    onSubmit: async ({ value }) => {
      await send(value.body.trim())
    },
  })
  const onSubmit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  const pending = useStore(form.store, (state) => state.isSubmitting)
  return (
    <section
      aria-label="Responder a varios casos"
      className="flex flex-col gap-2 rounded-xl border px-3 py-2.5"
    >
      <h3 className="text-sm font-bold">
        Responder a {recipients.length} casos con el mismo texto
      </h3>
      <p className="text-sm text-muted-foreground">
        Destinatarias: {recipients.join(" · ")}. Cada caso recibe su propio mensaje privado.
      </p>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-2">
        <form.AppField name="body" listeners={{ onChange: ({ value }) => onDraft(value) }}>
          {(field) => (
            <field.TextareaField
              id="soporte-varios"
              label="Respuesta común"
              rows={3}
              maxLength={BODY_MAX}
            />
          )}
        </form.AppField>
        <SubmitButton type="submit" className="min-h-11 self-start sm:min-h-9" pending={pending}>
          Confirmar y enviar a estas organizaciones
        </SubmitButton>
        <FormError message={error} />
      </form>
    </section>
  )
}

const ACCESS_MINUTES = [
  { value: "15", label: "15 minutos" },
  { value: "30", label: "30 minutos" },
  { value: "60", label: "1 hora" },
] as const

const CONFIG_ONLY = "configuracion"

/**
 * «¿Pedir acceso para mirar?»: con qué rol y por cuánto tiempo. El formulario es
 * del caso (la página lo monta con `key` del caso): lo elegido en uno no se manda
 * en otro. La vista previa dice el mensaje que queda en el caso con lo elegido.
 */
export function AccessRequestDialog({
  open,
  description,
  requestText,
  roles,
  onClose,
  request,
}: {
  open: boolean
  /** A quién le llega y quién lo autoriza. */
  description: string
  /** El mensaje que arma el servidor con lo de siempre (la configuración, 30 minutos). */
  requestText: string
  /** Los roles de la clínica con que se puede pedir mirar. */
  roles: { value: string; label: string }[]
  onClose: () => void
  request: (input: { viewRole: string | null; minutes: number }) => Promise<unknown>
}) {
  // Un segundo clic antes de que se pinte «Pidiendo…» no manda otro pedido.
  const sending = useRef(false)
  const form = useAppForm({
    defaultValues: { viewRole: CONFIG_ONLY, minutes: "30" },
    onSubmit: async ({ value }) => {
      if (sending.current) return
      sending.current = true
      try {
        await request({
          viewRole: value.viewRole === CONFIG_ONLY ? null : value.viewRole,
          minutes: Number.parseInt(value.minutes, 10),
        })
      } finally {
        sending.current = false
      }
    },
  })
  const error = useFormSubmitError(form)
  const pending = useStore(form.store, (state) => state.isSubmitting)
  const asked = useStore(form.store, (state) => state.values)
  const roleLabel = roles.find((role) => role.value === asked.viewRole)?.label ?? asked.viewRole
  return (
    <ConfirmDialog
      open={open}
      title="¿Pedir acceso para mirar?"
      description={description}
      confirmLabel="Pedir acceso"
      cancelLabel="Volver"
      variant="default"
      pending={pending}
      error={error}
      onConfirm={() => void submitForm(form)}
      onClose={() => {
        clearSubmitErrors(form)
        onClose()
      }}
    >
      <div className="flex flex-col gap-1.5 text-sm">
        <form.AppField name="viewRole">
          {(field) => (
            <field.SelectField
              label="¿Con qué rol necesitas mirar?"
              options={[
                { value: CONFIG_ONLY, label: "Solo la configuración (ningún paciente)" },
                ...roles,
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="minutes">
          {(field) => (
            <field.SelectField label="¿Por cuánto tiempo?" options={[...ACCESS_MINUTES]} />
          )}
        </form.AppField>
        <p className="font-semibold">Este mensaje queda en el caso (con lo que elijas):</p>
        <blockquote className="rounded-xl bg-primary-soft px-3 py-2 whitespace-pre-wrap">
          {/* El servidor arma el texto con lo de siempre; aquí se ve con lo elegido. */}
          {requestText
            .replace(
              "la configuración de tu clínica",
              asked.viewRole === CONFIG_ONLY
                ? "la configuración de tu clínica"
                : `tu clínica como ${roleLabel}`,
            )
            .replace("30 minutos", `${asked.minutes} minutos`)}
        </blockquote>
        <p className="text-muted-foreground">
          El caso pasa a «Esperando a la clínica». Si no lo ven en 15 minutos, les llega el correo
          de que soporte necesita algo.
        </p>
      </div>
    </ConfirmDialog>
  )
}
