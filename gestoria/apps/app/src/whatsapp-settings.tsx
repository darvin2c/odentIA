import { Badge, Button, toast } from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import {
  ErrorState,
  FormDrawer,
  SkeletonRegion,
  setSubmitErrors,
  submitErrorMessage,
  submitForm,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useId, useRef, useState } from "react"
import { api } from "./lib/api"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Integraciones › WhatsApp › «Perfil y frases» y «Avisos del pedido» (lienzo «WhatsApp: lo que nos
 * falta», tablero 03 pantallas E y F, y tablero 06 pantallas D, E y F). Por tienda y solo si la
 * tienda quiere: las frases se cambian, quitan o apagan; cada aviso se ajusta o se apaga. Lo ve y
 * lo cambia quien tiene `settings` (Dueño y Administrador). gestorIA no muestra lo que cobra Meta.
 */

function Crumb({ name }: { name: string }) {
  const { store } = useStoreContext()
  return (
    <nav aria-label="Ubicación" className="flex flex-wrap items-center gap-2 text-sm">
      <Link
        className="inline-flex min-h-11 items-center text-primary hover:underline"
        to="/s/$id/settings/integrations"
        params={{ id: store.id }}
      >
        Integraciones
      </Link>
      <span aria-hidden>›</span>
      <Link
        className="inline-flex min-h-11 items-center text-primary hover:underline"
        to="/s/$id/settings/integrations/whatsapp"
        params={{ id: store.id }}
      >
        WhatsApp
      </Link>
      <span aria-hidden>›</span>
      <span aria-current="page">{name}</span>
    </nav>
  )
}

/* ------------------------------------------------------------------ perfil y frases */

interface ProfileView {
  profile: { name: string; industry: string | null; website: string | null }
  iceBreakers: string[]
  suggested: string[]
  chosen: boolean
  applied: string | null
  problem: string | null
}

const MAX_PHRASES = 4
const MAX_PHRASE = 80

export function WhatsAppProfilePage() {
  const { store } = useStoreContext()
  const key = ["whatsapp-profile", store.id]
  const view = useQuery({
    queryKey: key,
    queryFn: () => api<ProfileView>(`/api/stores/${store.id}/whatsapp/profile`),
  })

  return (
    <>
      <Crumb name="Perfil y frases" />
      <StoreHeader title="Así te ve tu clienta en WhatsApp" />
      {view.isPending ? (
        <SkeletonRegion message="Cargando el perfil">
          <div className="h-40 animate-pulse rounded-lg bg-muted" />
        </SkeletonRegion>
      ) : view.isError ? (
        <ErrorState error={view.error} onRetry={() => void view.refetch()} />
      ) : (
        <div className="flex max-w-2xl flex-col gap-5 text-sm">
          <p className="text-muted-foreground">
            Lo ve la primera vez que te escribe. Te lo proponemos con los datos de tu tienda; tú
            decides qué va.
          </p>
          <section aria-labelledby="perfil" className="rounded-xl border bg-card px-5 py-4">
            <h2 id="perfil" className="font-semibold">
              Tu perfil
            </h2>
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              <Row label="Nombre">{view.data.profile.name}</Row>
              <Row label="Rubro">
                {view.data.profile.industry ?? "Lo dice tu catálogo cuando subas productos"}
              </Row>
              <Row label="Página">
                {view.data.profile.website ?? "Todavía no tienes página: elígela en Tu marca"}
              </Row>
            </dl>
            <p className="mt-2 text-muted-foreground">
              Sale de lo que ya guardaste. Si lo cambias allá, cambia aquí.{" "}
              <Link
                className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
                to="/s/$id/settings/details"
                params={{ id: store.id }}
              >
                Cambiar en Datos de la tienda
              </Link>
            </p>
          </section>
          <PhrasesSection data={view.data} storeId={store.id} />
          {view.data.problem ? (
            <p role="status" className="rounded-lg border border-warning/40 bg-warning/5 px-4 py-3">
              WhatsApp no dejó escribirlo desde gestorIA: «{view.data.problem}». Cópialo en tu app
              WhatsApp Business, en el perfil de tu empresa. Lo demás funciona igual.
            </p>
          ) : null}
          <p className="text-muted-foreground">
            ¿Y Sofi? Sofi es cómo respondes en todos tus canales. El perfil y las frases son solo de
            tu número de WhatsApp: por eso están aquí.
          </p>
        </div>
      )}
    </>
  )
}

/** «Frases para empezar»: se arma la lista aquí y se guarda toda junta, o se vuelve a las sugeridas. */
function PhrasesSection({ data, storeId }: { data: ProfileView; storeId: string }) {
  const queryClient = useQueryClient()
  const key = ["whatsapp-profile", storeId]
  const draftId = useId()
  // «Guardar» manda la lista; «Volver a las sugeridas» manda `null` (las de gestorIA).
  const intent = useRef<"save" | "suggested">("save")
  const save = useMutation({
    mutationFn: (iceBreakers: string[] | null) =>
      api<ProfileView>(`/api/stores/${storeId}/whatsapp/profile`, {
        method: "PUT",
        body: { iceBreakers },
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(key, saved)
      toast.success(saved.problem ? "Guardado. Revisa el aviso de abajo." : "Guardado")
    },
  })
  const form = useAppForm({
    defaultValues: { phrases: data.iceBreakers, draft: "" },
    onSubmit: async ({ value }) => {
      const saved = await save.mutateAsync(intent.current === "suggested" ? null : value.phrases)
      form.reset({ phrases: saved.iceBreakers, draft: "" })
    },
  })
  const phrases = useStore(form.store, (state) => state.values.phrases)
  const changed = JSON.stringify(phrases) !== JSON.stringify(data.iceBreakers)
  const submit = useFormSubmit(form, { fieldMap: { iceBreakers: "phrases" } })
  const error = useFormSubmitError(form)
  const say = (message: string) => setSubmitErrors(form, { fields: { draft: message } })
  const add = () => {
    const text = form.getFieldValue("draft").trim()
    if (!text) return say("Escribe la frase y toca «Agregar».")
    if (phrases.some((p) => p.toLowerCase() === text.toLowerCase()))
      return say("Esa frase ya está en la lista.")
    form.setFieldValue("phrases", [...phrases, text.slice(0, MAX_PHRASE)])
    form.setFieldValue("draft", "")
  }
  return (
    <section aria-labelledby="frases" className="rounded-xl border bg-card px-5 py-4">
      <h2 id="frases" className="font-semibold">
        Frases para empezar
      </h2>
      <p className="mt-1 text-muted-foreground">
        Tu clienta toca una y te llega como un mensaje suyo. Hasta {MAX_PHRASES}. Cámbialas, quita
        las que no quieras o no pongas ninguna.
      </p>
      {phrases.length === 0 ? (
        <p className="mt-3 rounded-lg bg-muted px-3 py-2">
          Sin frases: tu clienta ve tu perfil y el chat vacío. Sofi responde igual.
        </p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {phrases.map((phrase, index) => (
            <li
              key={phrase}
              className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
            >
              <span className="min-w-0 break-words">{phrase}</span>
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                aria-label={`Quitar «${phrase}»`}
                onClick={() =>
                  form.setFieldValue(
                    "phrases",
                    phrases.filter((_, i) => i !== index),
                  )
                }
              >
                Quitar
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form noValidate onSubmit={submit}>
        {phrases.length < MAX_PHRASES ? (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <form.AppField name="draft">
              {(field) => (
                <field.TextField
                  id={draftId}
                  label="Otra frase"
                  className="min-w-0 flex-1"
                  inputClassName="min-h-11"
                  maxLength={MAX_PHRASE}
                  placeholder="¿Hacen envíos?"
                  // Enter agrega la frase a la lista; lo que se envía al servidor es «Guardar».
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return
                    event.preventDefault()
                    add()
                  }}
                />
              )}
            </form.AppField>
            <Button type="button" variant="outline" className="min-h-11" onClick={add}>
              Agregar
            </Button>
          </div>
        ) : (
          <p className="mt-3 text-muted-foreground">
            Ya tienes {MAX_PHRASES}. Quita una para escribir otra.
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            type="submit"
            className="min-h-11"
            disabled={!changed || save.isPending}
            onClick={() => {
              intent.current = "save"
            }}
          >
            {save.isPending ? "Guardando…" : "Guardar"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            disabled={save.isPending}
            onClick={() => {
              intent.current = "suggested"
              void submitForm(form, { fieldMap: { iceBreakers: "phrases" } })
            }}
          >
            Volver a las sugeridas
          </Button>
        </div>
        {error ? (
          <p role="alert" className="mt-2 text-destructive">
            {error}
          </p>
        ) : null}
      </form>
    </section>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  )
}

/* ------------------------------------------------------------------ avisos del pedido */

type NoticeState = "approved" | "pending" | "rejected" | "missing" | "off"

interface NoticeRow {
  notice: "confirmed" | "payment" | "shipped" | "delivered"
  label: string
  when: string
  button: string | null
  suggested: string
  custom: string | null
  state: NoticeState
  customState: Exclude<NoticeState, "off"> | null
  reason: string | null
  enabled: boolean
}

interface NoticesView {
  connected: boolean
  checked: boolean
  notices: NoticeRow[]
}

const STATE_WORDS: Record<
  NoticeState,
  { label: string; variant: "success" | "outline" | "destructive" }
> = {
  approved: { label: "Aprobado", variant: "success" },
  pending: { label: "En revisión", variant: "outline" },
  rejected: { label: "Rechazado", variant: "destructive" },
  missing: { label: "Sin crear", variant: "outline" },
  off: { label: "Apagado", variant: "outline" },
}

/** Lo gris lo pone gestorIA en cada pedido: así se lee en pantalla. */
const FIELD_WORDS: Record<string, string> = {
  "{nombre}": "nombre",
  "{pedido}": "pedido",
  "{tienda}": "tienda",
  "{monto}": "monto",
}

function Sample({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\{nombre\}|\{pedido\}|\{tienda\}|\{monto\})/).map((part, i) =>
        FIELD_WORDS[part] ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: los trozos de un texto no tienen otro nombre
          <span key={i} className="rounded bg-muted px-1 text-muted-foreground">
            {FIELD_WORDS[part]}
          </span>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: los trozos de un texto no tienen otro nombre
          <span key={i}>{part}</span>
        ),
      )}
    </>
  )
}

function lineOf(row: NoticeRow) {
  if (!row.enabled) return "Apagado por ti: este aviso no sale por WhatsApp."
  const button = row.button ? `Botón «${row.button}»` : "Sin botón"
  // Recién enviado, WhatsApp puede no listarlo todavía: también está en revisión.
  if (row.custom && (row.customState === "pending" || row.customState === "missing"))
    return `${button} · tu texto está en revisión; mientras, sale el sugerido`
  if (row.custom && row.customState === "rejected")
    return `${button} · WhatsApp rechazó tu texto${row.reason ? `: ${row.reason}` : ""}; sale el sugerido`
  return `${button} · ${row.custom && row.customState === "approved" ? "tu texto" : "texto sugerido"}`
}

export function WhatsAppNoticesPage() {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const key = ["whatsapp-notices", store.id]
  const view = useQuery({
    queryKey: key,
    queryFn: () => api<NoticesView>(`/api/stores/${store.id}/whatsapp/notices`),
  })
  const [editing, setEditing] = useState<NoticeRow | null>(null)
  const toggle = useMutation({
    mutationFn: (input: { notice: NoticeRow["notice"]; enabled: boolean }) =>
      api<NoticesView>(`/api/stores/${store.id}/whatsapp/notices`, { method: "PUT", body: input }),
    onSuccess: (saved, input) => {
      queryClient.setQueryData(key, saved)
      toast.success(input.enabled ? "Aviso encendido" : "Aviso apagado")
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const retry = useMutation({
    mutationFn: () =>
      api<NoticesView>(`/api/stores/${store.id}/whatsapp/setup`, { method: "POST" }),
    onSuccess: (saved) => queryClient.setQueryData(key, saved),
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const missing = view.data?.notices.some((n) => n.enabled && n.state === "missing")

  return (
    <>
      <Crumb name="Avisos del pedido" />
      <StoreHeader title="Avisos del pedido" />
      {view.isPending ? (
        <SkeletonRegion message="Cargando los avisos">
          <div className="h-40 animate-pulse rounded-lg bg-muted" />
        </SkeletonRegion>
      ) : view.isError ? (
        <ErrorState error={view.error} onRetry={() => void view.refetch()} />
      ) : (
        <div className="flex max-w-3xl flex-col gap-4 text-sm">
          <p className="text-muted-foreground">
            Salen solos cuando pasaron 24 horas desde el último mensaje de tu clienta. WhatsApp
            revisa cada uno antes de dejarlo salir. Antes de eso, Sofi y tu equipo escriben normal.
          </p>
          {!view.data.connected ? (
            <p className="rounded-lg bg-muted px-4 py-3">
              Se crean en tu WhatsApp cuando lo conectes. Ya puedes ajustarlos o apagarlos.
            </p>
          ) : !view.data.checked ? (
            <p className="rounded-lg bg-muted px-4 py-3">
              Ahora no pudimos preguntarle a WhatsApp cómo van. Vuelve a abrir esta página en un
              rato.
            </p>
          ) : null}
          <ul className="flex flex-col divide-y rounded-xl border bg-card">
            {view.data.notices.map((row) => {
              const state = STATE_WORDS[row.state]
              return (
                <li
                  key={row.notice}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {row.label}
                      {view.data.connected || row.state === "off" ? (
                        <Badge variant={state.variant}>{state.label}</Badge>
                      ) : null}
                    </p>
                    <p className="text-muted-foreground">{lineOf(row)}</p>
                    {row.enabled && row.state === "rejected" && row.reason ? (
                      <p className="text-destructive">WhatsApp dijo: {row.reason}</p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <div className="flex min-h-11 items-center gap-2">
                      <Switch
                        checked={row.enabled}
                        disabled={toggle.isPending}
                        onCheckedChange={(enabled: boolean) =>
                          toggle.mutate({ notice: row.notice, enabled })
                        }
                        aria-label={`${row.enabled ? "Apagar" : "Encender"} «${row.label}»`}
                      />
                      <span>{row.enabled ? "Encendido" : "Apagado"}</span>
                    </div>
                    <Button variant="outline" className="min-h-11" onClick={() => setEditing(row)}>
                      Ajustar
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
          {missing && view.data.connected ? (
            <div className="flex flex-wrap items-center gap-2">
              <p>Algún aviso no se pudo crear en tu WhatsApp.</p>
              <Button
                variant="outline"
                className="min-h-11"
                disabled={retry.isPending}
                onClick={() => retry.mutate()}
              >
                {retry.isPending ? "Creando…" : "Volver a crearlos"}
              </Button>
            </div>
          ) : null}
          <p className="text-muted-foreground">
            Si apagas un aviso o WhatsApp todavía no lo aprueba, ese aviso no sale por WhatsApp
            pasadas las 24 horas. Tu clienta siempre puede ver su pedido en su página.
          </p>
        </div>
      )}
      {editing ? (
        <AdjustNotice
          storeId={store.id}
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => queryClient.setQueryData(key, saved)}
        />
      ) : null}
    </>
  )
}

/** «Ajustar un aviso» (tablero 06, pantalla E): solo las palabras; el botón y los datos, no. */
function AdjustNotice({
  storeId,
  row,
  onClose,
  onSaved,
}: {
  storeId: string
  row: NoticeRow
  onClose: () => void
  onSaved: (view: NoticesView) => void
}) {
  // «Volver al texto sugerido» envía `null`; «Enviar a revisión», lo escrito (o `null` si es lo sugerido).
  const intent = useRef<"write" | "suggested">("write")
  const save = useMutation({
    mutationFn: (next: string | null) =>
      api<NoticesView>(`/api/stores/${storeId}/whatsapp/notices`, {
        method: "PUT",
        body: { notice: row.notice, body: next },
      }),
  })
  const form = useAppForm({
    defaultValues: { body: row.custom ?? row.suggested },
    onSubmit: async ({ value }) => {
      const text = value.body.trim()
      const next = intent.current === "suggested" || text === row.suggested ? null : text
      const view = await save.mutateAsync(next)
      onSaved(view)
      toast.success(
        next ? "Lo mandamos a revisión de WhatsApp" : "Vuelve a salir el texto sugerido",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const body = useStore(form.store, (state) => state.values.body)
  return (
    <FormDrawer
      {...surface}
      className="[&_button]:min-h-11 [&_textarea]:min-h-32"
      open
      title={`Ajustar «${row.label}»`}
      description="Cambia las palabras, no los datos del pedido ni el botón."
      onClose={onClose}
      submitLabel="Enviar a revisión"
      onSubmit={(event) => {
        intent.current = "write"
        surface.onSubmit(event)
      }}
    >
      <div className="flex flex-col gap-4 text-sm">
        <form.AppField name="body">
          {(field) => (
            <field.TextareaField
              label="Texto del aviso"
              maxLength={600}
              description={
                <>
                  Usa {"{nombre}"}, {"{pedido}"}, {"{tienda}"}
                  {row.notice === "payment" ? <> y {"{monto}"}</> : null}: gestorIA los pone en cada
                  pedido.
                </>
              }
            />
          )}
        </form.AppField>
        <div className="rounded-lg bg-muted px-3 py-2">
          <p className="text-xs text-muted-foreground">Así se lee</p>
          <p>
            <Sample text={body} />
          </p>
          {row.button ? <p className="mt-1 font-medium text-primary">{row.button}</p> : null}
        </div>
        {row.button ? (
          <p className="text-muted-foreground">El botón abre la página del pedido. No se cambia.</p>
        ) : null}
        <p>
          <b>WhatsApp revisa el texto nuevo.</b> Suele tardar minutos; a veces, un día. Mientras
          tanto sigue saliendo el texto sugerido. Sin ofertas ni «mira lo nuevo»: WhatsApp lo
          rechaza.
        </p>
        {row.custom ? (
          <Button
            type="button"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => {
              intent.current = "suggested"
              void submitForm(form)
            }}
          >
            Volver al texto sugerido
          </Button>
        ) : null}
      </div>
    </FormDrawer>
  )
}
