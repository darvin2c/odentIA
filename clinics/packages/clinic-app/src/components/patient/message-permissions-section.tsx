import { Button, cn, FieldLabel, RadioGroup, RadioGroupItem } from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import {
  clearSubmitErrors,
  ConfirmDialog,
  ErrorState,
  LoadingState,
  submitForm,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useId, useRef, useState } from "react"
import { apiFetch } from "../../lib/api"
import { useCan } from "../../lib/crm"
import { activeOrgLocale } from "../../lib/locale"
import type { PatientFull } from "../../lib/patients"

type Purpose = "recordatorio" | "seguimiento" | "novedades" | "avisos"
/** Un interruptor, o «ningún mensaje». */
type Choice = "recordatorio" | "seguimiento" | "novedades" | "ninguno"
type How = "presencial" | "telefono" | "conversacion"

interface MessagePermission {
  purpose: Purpose
  granted: boolean | null
  source: string | null
  at: string | null
}

/**
 * Los tres tipos que la persona puede apagar, con los mismos nombres que ve en
 * «Tus mensajes» (ADR 0040). Recordatorios y seguimiento llegan sin pedir
 * permiso hasta que los apaga; las novedades, solo con su sí.
 */
const SWITCHES: { purpose: Exclude<Choice, "ninguno">; title: string; detail: string }[] = [
  { purpose: "recordatorio", title: "Recordatorios de sus citas", detail: "Un día antes y unas horas antes." },
  { purpose: "seguimiento", title: "Controles y seguimiento", detail: "Cuándo le toca su control, o si faltó a una cita." },
  { purpose: "novedades", title: "Novedades y promociones", detail: "Campañas y ofertas de la clínica: solo si lo aceptó." },
]

const HOW: { id: How; label: string }[] = [
  { id: "presencial", label: "En persona" },
  { id: "telefono", label: "Por teléfono" },
  { id: "conversacion", label: "Por la conversación" },
]

/** Cómo quedó registrado, con las palabras de la pantalla. */
const SAID: Record<string, string> = {
  registro: "al registrarse",
  presencial: "en persona",
  telefono: "por teléfono",
  conversacion: "por la conversación",
  portal: "en el portal",
  enlace: "en su enlace",
  baja: "desde un mensaje",
  revocacion_datos: "al revocar su consentimiento de datos",
}

function dayOf(at: string | null): string | null {
  return at ? new Date(at).toLocaleDateString(activeOrgLocale(), { day: "numeric", month: "short" }) : null
}

/** «Encendido» o «Apagado · lo pidió por teléfono · 15 oct». */
function stateOf(row: MessagePermission, on: boolean): string {
  const when = dayOf(row.at)
  const how = row.source ? SAID[row.source] : null
  if (row.granted === null || !when) return on ? "Encendido" : "Apagado: aún no lo aceptó"
  return [on ? "Encendido" : "Apagado", how ? `lo dijo ${how}` : null, when].filter(Boolean).join(" · ")
}

/** A quién se le escribe lo de este paciente: su persona preferida o él mismo. */
export function messageRecipientOf(detail: PatientFull) {
  const active = detail.contacts.filter((contact) => contact.isActive)
  return active.find((contact) => contact.isPreferred) ?? active.find((contact) => contact.relationship === "self") ?? null
}

/**
 * «Tus mensajes» desde la página de la persona (ADR 0040): los mismos tres
 * interruptores que ella ve en su enlace, la fila fija de los avisos de sus
 * citas y papeles, y «No quiere ningún mensaje de la clínica», que también
 * apaga los avisos. Recepción anota aquí lo que la persona pide por teléfono,
 * en persona o por la conversación: cada cambio pide antes cómo lo dijo.
 */
export function MessagePermissionsSection({
  contactId,
  recipientName,
}: {
  contactId: string | null | undefined
  /** Quien recibe los mensajes si no es la propia persona (el tutor de un menor). */
  recipientName?: string | null
}): React.JSX.Element | null {
  const uid = useId()
  const can = useCan()
  const canWrite = can("patients.write") || can("crm.write")
  const queryClient = useQueryClient()
  const key = ["message-permissions", contactId]
  const query = useQuery({
    queryKey: key,
    enabled: !!contactId,
    queryFn: () => apiFetch<{ data: MessagePermission[] }>(`/api/agent/admin/people/${contactId}/permissions`),
  })
  // El cambio a medias (qué interruptor y hacia dónde): cambiarlo no guarda nada. Cómo lo dijo la persona es
  // el dato del formulario, y «Guardar» envía los dos juntos.
  const [editing, setEditing] = useState<{ choice: Choice; receive: boolean } | null>(null)
  const [confirmNothing, setConfirmNothing] = useState(false)
  // Lo que el envío lee al momento de guardar.
  const latest = useRef({ editing, confirmNothing })
  latest.current = { editing, confirmNothing }
  const save = useMutation({
    mutationFn: (input: { choice: Choice; receive: boolean; how: How }) =>
      apiFetch<{ data: MessagePermission[] }>(`/api/agent/admin/people/${contactId}/permissions`, {
        method: "POST",
        body: JSON.stringify({ tipo: input.choice, recibir: input.receive, source: input.how }),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(key, result)
      setEditing(null)
      setConfirmNothing(false)
    },
  })
  const form = useAppForm({
    defaultValues: { how: "telefono" as How },
    onSubmit: async ({ value }) => {
      const { editing: change, confirmNothing: confirmed } = latest.current
      if (!change) return
      // Dejar de recibir todo se confirma antes de guardar: el envío espera el «Sí» del diálogo.
      if (change.choice === "ninguno" && !change.receive && !confirmed) {
        setConfirmNothing(true)
        return
      }
      // Lanza si el servidor lo rechaza: el formulario lo dice junto a «Guardar».
      await save.mutateAsync({ choice: change.choice, receive: change.receive, how: value.how })
    },
  })
  const submit = useFormSubmit(form, { fieldMap: { source: "how" } })
  // Siempre hay una opción elegida: lo que rechace el servidor es del cambio entero, junto a «Guardar».
  const error = useFormSubmitError(form)

  /** Abre el cambio a medias, sin el error de antes y con la respuesta de siempre elegida. */
  const startEditing = (choice: Choice, receive: boolean, how: How) => {
    clearSubmitErrors(form)
    form.reset({ how })
    setEditing({ choice, receive })
  }
  if (!contactId) return null
  const rows = query.data?.data ?? []
  const rowOf = (purpose: Purpose): MessagePermission =>
    rows.find((candidate) => candidate.purpose === purpose) ?? { purpose, granted: null, source: null, at: null }
  const nothing = rowOf("avisos").granted === false
  /** Lo que llega hoy: recordatorios y seguimiento hasta que los apaga; novedades solo con su sí. */
  const isOn = (purpose: Exclude<Choice, "ninguno">) => {
    if (nothing) return false
    const granted = rowOf(purpose).granted
    return purpose === "novedades" ? granted === true : granted !== false
  }
  const errorId = `${uid}-error`
  const who = recipientName ?? "la persona"

  /** Cómo lo dijo, antes de guardar un cambio. */
  const howChooser = (choice: Choice) =>
    editing && editing.choice === choice ? (
      <form noValidate onSubmit={submit} className="flex flex-col gap-2">
        <form.AppField name="how">
          {(field) => (
            <field.Group legend={editing.receive ? "¿Cómo lo pidió?" : "¿Cómo pidió dejar de recibirlos?"} className="gap-2">
              {(control) => (
                <RadioGroup
                  className="flex flex-wrap gap-2"
                  value={field.state.value}
                  aria-invalid={control.invalid || undefined}
                  aria-describedby={control.describedBy}
                  onValueChange={(how) => field.handleChange(how as How)}
                >
                  {HOW.map((option) => (
                    <FieldLabel
                      key={option.id}
                      className={cn(
                        "flex h-10 w-auto cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm font-normal",
                        field.state.value === option.id && "border-primary bg-primary-soft",
                      )}
                    >
                      <RadioGroupItem value={option.id} />
                      {option.label}
                    </FieldLabel>
                  ))}
                </RadioGroup>
              )}
            </field.Group>
          )}
        </form.AppField>
        {error && !confirmNothing ? (
          <p id={errorId} role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={save.isPending}>
            {save.isPending ? "Guardando…" : "Guardar"}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={save.isPending} onClick={() => setEditing(null)}>
            Cancelar
          </Button>
        </div>
      </form>
    ) : null

  return (
    <div className="flex flex-col gap-2 border-t pt-3 text-sm">
      <p className="text-xs font-medium text-muted-foreground">Mensajes de la clínica</p>
      <p className="text-muted-foreground">
        Lo que {recipientName ? `${recipientName} recibe` : "recibe"} sin haber escrito primero. Son los mismos interruptores
        que ve en su enlace, en «Tus mensajes».
      </p>
      {query.isPending ? (
        <LoadingState message="Cargando sus mensajes…" />
      ) : query.isError ? (
        <ErrorState title="No se pudo cargar lo que recibe" onRetry={() => void query.refetch()} />
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {nothing ? (
            <li className="flex flex-col gap-2 p-3">
              <div className="font-medium">No recibe ningún mensaje de la clínica</div>
              <div className="text-muted-foreground">
                Tampoco los avisos de sus citas y papeles
                {rowOf("avisos").source ? ` · lo dijo ${SAID[rowOf("avisos").source ?? ""] ?? ""}` : ""}
                {dayOf(rowOf("avisos").at) ? ` · ${dayOf(rowOf("avisos").at)}` : ""}. Si hay que avisarle algo, llámala.
              </div>
              {canWrite && editing?.choice !== "ninguno" ? (
                <div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={save.isPending}
                    onClick={() => {
                      save.reset()
                      startEditing("ninguno", true, "presencial")
                    }}
                  >
                    Volver a enviarle mensajes
                  </Button>
                </div>
              ) : null}
              {howChooser("ninguno")}
            </li>
          ) : null}
          {SWITCHES.map((item) => {
            const labelId = `${uid}-${item.purpose}`
            const on = isOn(item.purpose)
            return (
              <li key={item.purpose} className="flex flex-col gap-3 p-3">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div id={labelId} className="font-medium">
                      {item.title}
                    </div>
                    <div className="text-muted-foreground">{item.detail}</div>
                    <div className="text-muted-foreground">{stateOf(rowOf(item.purpose), on)}</div>
                  </div>
                  <Switch
                    aria-labelledby={labelId}
                    checked={editing?.choice === item.purpose ? editing.receive : on}
                    disabled={!canWrite || save.isPending}
                    onCheckedChange={(receive: boolean) => {
                      save.reset()
                      // Volver al estado guardado cancela el cambio que estaba a medias.
                      if (receive === on) setEditing(null)
                      else startEditing(item.purpose, receive, "telefono")
                    }}
                  />
                </div>
                {howChooser(item.purpose)}
              </li>
            )
          })}
          <li className="flex items-start gap-3 p-3">
            <div className="min-w-0 flex-1">
              <div className="font-medium">Avisos de sus citas y papeles</div>
              <div className="text-muted-foreground">
                Si su cita se reserva, cambia o se cancela, y cuando su presupuesto o su receta están listos. Son parte de su
                atención.
              </div>
            </div>
            <span className="shrink-0 font-medium">{nothing ? "No" : "Siempre"}</span>
          </li>
        </ul>
      )}
      {!nothing && canWrite && !query.isPending && !query.isError ? (
        <div className="flex flex-col gap-2">
          {editing?.choice === "ninguno" ? (
            howChooser("ninguno")
          ) : (
            <Button
              variant="link"
              className="h-auto self-start p-0 text-destructive"
              disabled={save.isPending}
              onClick={() => {
                save.reset()
                startEditing("ninguno", false, "telefono")
              }}
            >
              No quiere ningún mensaje de la clínica
            </Button>
          )}
        </div>
      ) : null}
      <p className="text-muted-foreground">
        Se le escribe por WhatsApp o, si no tiene, por correo. Puede elegirlos por su cuenta desde su enlace o desde cualquier
        mensaje.
      </p>
      <ConfirmDialog
        open={confirmNothing}
        onClose={() => {
          if (!save.isPending) setConfirmNothing(false)
        }}
        title={`¿${who} no quiere ningún mensaje de la clínica?`}
        description="Dejarán de llegarle también los avisos de sus citas y papeles: si su cita cambia, habrá que llamarla. Lo verás en su página."
        confirmLabel="Sí, no enviarle nada"
        error={confirmNothing ? error : null}
        pending={save.isPending}
        onConfirm={() => {
          // El «Sí» del diálogo envía el mismo formulario. Sin `fieldMap`: lo que el servidor señale de «cómo lo pidió»
          // se dice en el diálogo, que es lo que se ve, y no en el campo que queda detrás.
          void submitForm(form)
        }}
      />
    </div>
  )
}
