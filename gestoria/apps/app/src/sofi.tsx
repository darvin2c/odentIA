import {
  Badge,
  Button,
  cn,
  FieldGroup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@shared/ui"
import {
  AgentMark,
  ConfirmDialog,
  DetailDrawer,
  DetailField,
  DetailList,
  EmptyState,
  ErrorState,
  FormDrawer,
  FormFieldGroup,
  LoadingState,
  PageNotice,
  RadioChips,
  submitErrorMessage,
  useAppForm,
  useFieldContext,
  useFormSurface,
  ViewTabs,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { type UseQueryResult, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { Check, Lightbulb, MessageCircle, Minus, Pause, Play, Plus, Trash2 } from "lucide-react"
import { createContext, type ReactNode, useContext, useEffect, useId, useState } from "react"
import { z } from "zod"
import { MoneyInput, ToggleField } from "./fields"
import { api } from "./lib/api"
import { when } from "./lib/orders"
import { AGENT_STOP_WORDS } from "./lib/plan"
import { anchorOf } from "./lib/product"
import { notYoursText, sectionById, seesSection } from "./lib/settings"
import {
  type AgentSettings,
  type KnowledgeView,
  type SofiMissing,
  type SofiOverview,
  type SofiSources,
  TONES,
} from "./lib/sofi"
import { type CatalogItem, money, moneyInput, readMoney } from "./lib/store"
import { ClientTestDrawer, TEST_DRAWER_FULL } from "./product/try"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * «Sofi» (tablero 8 de «gestorIA · Configuración, de nuevo», y lienzo «gestorIA · Sofi, solo lo
 * suyo»; ADR 0234). La tienda elige, no escribe instrucciones: cómo habla (con un ejemplo de cada
 * tono), qué puede ofrecer para cerrar y cuándo le pasa el chat. «Lo que sabe» muestra todo lo de
 * cara a la clienta que Sofi lee, por de dónde sale, y lo que falta para vender; cada cosa se
 * cambia en su página y aquí solo se escriben las preguntas que le enseña la tienda. «Lo que
 * aprendió» propone lo que Sofi no supo responder en conversaciones de verdad, y nada se agrega
 * solo. Lo que no es de Sofi vive en su página: los mensajes de después de la venta en Argos ›
 * Reglas y el horario de atención en Datos de la tienda.
 *
 * «Probar a Sofi» es un botón arriba que abre un panel al lado, como los formularios (en el celular,
 * a pantalla completa), con el «Por qué» de cada respuesta: solo lo que de verdad le llegó. La
 * conversación de prueba se guarda por producto en la pestaña: cerrar y abrir el panel la conserva.
 *
 * Cada parte se ve resumida y se cambia con «Cambiar», en el formulario común de la columna
 * lateral. El mínimo y la oferta única no se eligen: los pone el servidor.
 */

export const SOFI_KEY = (storeId: string) => ["sofi", storeId]
const KNOWS_KEY = (storeId: string) => ["sofi-sabe", storeId]
const SOURCES_KEY = (storeId: string) => ["sofi-fuentes", storeId]
const CONFIG_KEY = (storeId: string) => ["configuracion", storeId]

type Part = "habla" | "ofrece" | "persona" | "sabe" | "aprendio"

/**
 * «?part=learned» abre «Lo que aprendió» (Reportes lleva ahí lo que gestorIA propone) y
 * «?test=open» abre la prueba: un enlace «Probar a Sofi» desde otra página, como el paso de los
 * primeros pasos de Inicio (`?setup=sofi`), llega con el panel ya abierto.
 */
export function sofiSearch(search: Record<string, unknown>): {
  part?: "learned"
  test?: "open"
} {
  return {
    ...(search.part === "learned" ? { part: "learned" as const } : {}),
    ...(search.test === "open" || search.setup === "sofi" ? { test: "open" as const } : {}),
  }
}

/** Lo que espera en «Lo que aprendió», en una línea. */
function learnedWords(questions: number, fits: number): string {
  return [
    questions === 0
      ? null
      : questions === 1
        ? "1 pregunta que Sofi no supo responder"
        : `${questions} preguntas que Sofi no supo responder`,
    fits === 0
      ? null
      : fits === 1
        ? "1 producto que vuelve por la talla"
        : `${fits} productos que vuelven por la talla`,
  ]
    .filter(Boolean)
    .join(" y ")
}

const PARTS: Part[] = ["habla", "ofrece", "persona", "sabe", "aprendio"]
const partKey = (storeId: string) => `gestoria.sofi-part.${storeId}`

/** La pestaña que tenía abierta en esta pestaña del navegador; si no se puede leer, ninguna. */
function readPart(storeId: string): Part | null {
  try {
    const saved = window.sessionStorage.getItem(partKey(storeId))
    return PARTS.find((p) => p === saved) ?? null
  } catch {
    return null
  }
}

function keepPart(storeId: string, part: Part) {
  try {
    window.sessionStorage.setItem(partKey(storeId), part)
  } catch {
    // Sin almacenamiento, la pestaña vuelve a «Cómo habla»: no se pierde nada.
  }
}

/** Abre la prueba: el aviso de «Guardado» la ofrece para probar el cambio. */
const OpenTestContext = createContext<() => void>(() => {})

/** «Guardado», con «Probar» para ver el cambio en la prueba. */
function useSavedToast() {
  const openTest = useContext(OpenTestContext)
  return (message = "Guardado") =>
    toast.success(message, { action: { label: "Probar", onClick: openTest } })
}

export function SofiPage() {
  const { store } = useStoreContext()
  if (!seesSection(store, sectionById("sofi"))) {
    const message = notYoursText(store, sectionById("sofi"))
    return (
      <>
        <StoreHeader title="Sofi" />
        <EmptyState icon={MessageCircle} title={message.title} description={message.description} />
      </>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SofiContent />
    </div>
  )
}

function SofiContent() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const overview = useQuery({
    queryKey: SOFI_KEY(store.id),
    queryFn: () => api<SofiOverview>(`/api/stores/${store.id}/sofi`),
  })
  const knows = useQuery({
    queryKey: KNOWS_KEY(store.id),
    queryFn: () => api<KnowledgeView>(`/api/stores/${store.id}/sofi/knowledge`),
  })
  // Lo que lee de las otras páginas: se vuelve a pedir al volver, así lo cambiado allá ya se ve.
  const sources = useQuery({
    queryKey: SOURCES_KEY(store.id),
    queryFn: () => api<SofiSources>(`/api/stores/${store.id}/sofi/sources`),
  })
  const search = useSearch({ strict: false }) as { part?: string; test?: string }
  // La pestaña se recuerda en la pestaña del navegador: al volver de «Cambiar en Cobros», sigue
  // en «Lo que sabe».
  const [part, setPartState] = useState<Part>(() =>
    search.part === "learned" ? "aprendio" : (readPart(store.id) ?? "habla"),
  )
  const setPart = (next: Part) => {
    setPartState(next)
    keepPart(store.id, next)
  }
  // El producto elegido en la prueba sigue elegido al cerrar y abrir el panel.
  const [picked, setPicked] = useState<string | null>(null)
  // Abrir o cerrar la prueba no cambia la dirección: un formulario a medio llenar al lado no
  // pregunta «¿Salir sin guardar?». Un enlace con «?test=open» la abre al llegar.
  const [testing, setTestingState] = useState(search.test === "open")
  const setTesting = (open: boolean) => setTestingState(open)
  useEffect(() => {
    if (search.test === "open")
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => ({ ...prev, test: undefined }),
        replace: true,
      })
  }, [search.test, navigate])
  const questions = knows.data?.gaps.length ?? 0
  const fits = knows.data?.fits.length ?? 0
  const toAnswer = questions + fits
  // Una tienda que vende por tallas habla de tallas; las demás, de cambios a secas (decisión 16).
  const sizes = sources.data?.catalog.sizes ?? false
  return (
    <OpenTestContext.Provider value={() => setTesting(true)}>
      <StoreHeader
        title="Sofi"
        subtitle="Tu vendedora: tú eliges cómo habla, qué ofrece y qué te deja a ti."
        primary={{
          label: "Probar a Sofi",
          icon: <MessageCircle aria-hidden />,
          onClick: () => setTesting(true),
        }}
      />
      {/* Las frases para empezar son del número de WhatsApp: se cambian allá (lienzo de WhatsApp, decisión 5). */}
      {store.permissions.includes("settings") ? (
        <Link
          to="/s/$id/settings/integrations/whatsapp/profile"
          params={{ id: store.id }}
          className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-primary hover:underline"
        >
          Frases para empezar en WhatsApp
        </Link>
      ) : null}
      {overview.isPending ? <LoadingState message="Cargando a Sofi" /> : null}
      {overview.isError ? (
        <ErrorState
          error={overview.error instanceof Error ? overview.error : "No se pudo cargar"}
          onRetry={() => void overview.refetch()}
        />
      ) : null}
      {overview.data ? (
        <div className="@container flex flex-col gap-4">
          {overview.data.agentStop ? (
            <PageNotice
              tone="limite"
              label="En pausa"
              action={
                store.permissions.includes("plan") ? (
                  <Link to="/s/$id/settings/plan" params={{ id: store.id }} className="underline">
                    Ver tu plan
                  </Link>
                ) : undefined
              }
            >
              {AGENT_STOP_WORDS[overview.data.agentStop]} La prueba de aquí sigue funcionando.
            </PageNotice>
          ) : null}
          <StatusCard overview={overview.data} />
          <ViewTabs
            label="Qué ajustar de Sofi"
            value={part}
            onValueChange={setPart}
            options={[
              { value: "habla", label: "Cómo habla" },
              { value: "ofrece", label: "Qué ofrece" },
              { value: "persona", label: "Cuándo te deja un mensaje" },
              { value: "sabe", label: "Lo que sabe" },
              {
                value: "aprendio",
                label: "Lo que aprendió",
                ...(toAnswer > 0 ? { count: toAnswer } : {}),
              },
            ]}
          />
          {/* En el teléfono las pestañas se deslizan y «Lo que aprendió» queda al final, fuera de
              la vista: lo que tiene por responder se dice aquí, a la vista, con su botón. */}
          {toAnswer > 0 && part !== "aprendio" ? (
            <Button
              variant="outline"
              className="h-auto min-h-11 w-full justify-between whitespace-normal text-left @3xl:hidden"
              onClick={() => setPart("aprendio")}
            >
              <span>{learnedWords(questions, fits)}</span>
              <span className="shrink-0 font-semibold">{fits > 0 ? "Revisar" : "Responder"}</span>
            </Button>
          ) : null}
          <section aria-label="Cómo trabaja Sofi" className="flex min-w-0 flex-col gap-4">
            {part === "habla" ? <HowSheTalks overview={overview.data} /> : null}
            {part === "ofrece" ? <WhatSheOffers overview={overview.data} /> : null}
            {part === "persona" ? <WhenToPerson overview={overview.data} /> : null}
            {part === "sabe" || part === "aprendio" ? (
              knows.isError ? (
                <ErrorState
                  error={knows.error instanceof Error ? knows.error : "No se pudo cargar"}
                  onRetry={() => void knows.refetch()}
                />
              ) : !knows.data ? (
                <LoadingState message="Cargando lo que sabe" />
              ) : part === "sabe" ? (
                <WhatSheKnows view={knows.data} sources={sources} />
              ) : (
                <WhatSheLearned view={knows.data} sizes={sizes} />
              )
            ) : null}
          </section>
        </div>
      ) : null}
      {/* Como los formularios: al lado en una ventana ancha (si la columna está libre; si no,
          encima) y a pantalla completa en el teléfono. */}
      {testing ? (
        <TestAsClient
          picked={picked}
          onPick={setPicked}
          sizes={sizes}
          onClose={() => setTesting(false)}
        />
      ) : null}
    </OpenTestContext.Provider>
  )
}

/* ------------------------------------------------------------------ guardar */

/**
 * Guarda lo que cambió este formulario, nada más, con la versión que se vio al abrirlo: si otra
 * persona (u otra pestaña) cambió a Sofi después, el servidor lo rechaza y el formulario lo dice,
 * en vez de pisar lo suyo. Lo de antes se fija al abrir: aunque la página se ponga al día, este
 * formulario sigue comparando con lo que la persona vio. Encender o pausar va aparte.
 */
function useSaveSettings(overview: SofiOverview) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [seen] = useState(() => ({ settings: overview.settings, version: overview.version }))
  return useMutation({
    mutationFn: async (change: Partial<Omit<AgentSettings, "enabled">>) => {
      const changed = Object.fromEntries(
        Object.entries(change).filter(
          ([key, value]) => !sameValue(value, seen.settings[key as keyof AgentSettings]),
        ),
      )
      if (Object.keys(changed).length === 0) return null
      return api(`/api/stores/${store.id}/sofi`, {
        method: "PATCH",
        body: { ...changed, version: seen.version },
      })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SOFI_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: CONFIG_KEY(store.id) })
    },
    // Lo nuevo de la otra persona queda a la vista al cerrar el formulario.
    onError: () => void queryClient.invalidateQueries({ queryKey: SOFI_KEY(store.id) }),
  })
}

/**
 * Lo mismo, con «Se presenta como» vacío igual a sin nombre y el horario por su contenido (la base
 * devuelve sus llaves en otro orden).
 */
function sameValue(next: unknown, before: unknown): boolean {
  const plain = (value: unknown): unknown => {
    if (typeof value === "string") return value.trim() || null
    if (Array.isArray(value)) return value.map(plain)
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, inner]) => [key, plain(inner)]),
      )
    return value ?? null
  }
  return JSON.stringify(plain(next)) === JSON.stringify(plain(before))
}

/** Encender o pausar: su propia operación, que no toca lo elegido. */
export function useSetEnabled() {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (enabled: boolean) =>
      api(`/api/stores/${store.id}/sofi/status`, { method: "PATCH", body: { enabled } }),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: SOFI_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: CONFIG_KEY(store.id) })
    },
  })
}

/** Una tarjeta de la página con su título y «Cambiar». */
function Panel({
  title,
  description,
  onChange,
  changeLabel = "Cambiar",
  children,
}: {
  title: string
  description?: ReactNode
  onChange?: () => void
  changeLabel?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="elevated flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={id} className="text-base font-semibold">
            {title}
          </h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {onChange ? (
          <Button variant="outline" size="sm" onClick={onChange} className="shrink-0">
            {changeLabel}
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  )
}

/** Una línea con su marca: ✓ lo que hace, — lo que no. */
function Line({ on, title, detail }: { on: boolean; title: string; detail?: ReactNode }) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
          on ? "bg-primary text-primary-foreground" : "bg-surface-muted text-muted-foreground",
        )}
      >
        {on ? <Check className="size-3.5" /> : <Minus className="size-3.5" />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className={cn("text-sm font-medium", !on && "text-muted-foreground")}>
          {title}
          <span className="sr-only">{on ? ": sí" : ": no"}</span>
        </span>
        {detail ? <span className="text-sm text-muted-foreground">{detail}</span> : null}
      </span>
    </li>
  )
}

/* ------------------------------------------------------------------ estado */

/**
 * Si Sofi atiende, con lo que de verdad pasa (decisión 15): con WhatsApp conectado atiende sus
 * chats; sin él, lo dice y lleva a conectarlo.
 */
function StatusCard({ overview }: { overview: SofiOverview }) {
  const { store } = useStoreContext()
  const { settings } = overview
  const toggle = useSetEnabled()
  const name = settings.displayName ?? `Sofi, de ${overview.shopName}`
  return (
    <section
      aria-label="Si Sofi atiende"
      className="elevated flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4"
    >
      <AgentMark size="md" />
      <div className="flex min-w-0 flex-1 basis-56 flex-col">
        <p className="flex flex-wrap items-center gap-2 font-semibold">
          {name}
          <Badge variant={settings.enabled ? "success" : "outline"}>
            {settings.enabled ? "Encendida" : "Apagada"}
          </Badge>
        </p>
        <p className="text-sm text-muted-foreground">
          {!settings.enabled ? (
            "Tus chats esperan a una persona. La prueba funciona igual."
          ) : overview.whatsapp ? (
            "Atiende tus chats de WhatsApp. Pruébala cuando quieras."
          ) : (
            <>
              Aún no conectas WhatsApp. Mientras, pruébala aquí.{" "}
              <Link
                to="/s/$id/settings/integrations/whatsapp"
                params={{ id: store.id }}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Conectar WhatsApp
              </Link>
            </>
          )}
        </p>
      </div>
      <Button
        variant="outline"
        disabled={toggle.isPending}
        onClick={() =>
          toggle.mutate(!settings.enabled, {
            onSuccess: () => toast.success(settings.enabled ? "Sofi en pausa" : "Sofi encendida"),
            onError: (error) => toast.error(submitErrorMessage(error)),
          })
        }
      >
        {settings.enabled ? <Pause aria-hidden /> : <Play aria-hidden />}
        {settings.enabled ? "Pausar" : "Encender"}
      </Button>
    </section>
  )
}

/* --------------------------------------------------------------- cómo habla */

function HowSheTalks({ overview }: { overview: SofiOverview }) {
  const { store } = useStoreContext()
  const { settings } = overview
  const [editing, setEditing] = useState(false)
  const tone = TONES.find((t) => t.value === settings.tone)!
  return (
    <Panel
      title="Cómo habla"
      description="Elige su tono viendo cómo respondería. Nunca le escribes instrucciones."
      onChange={() => setEditing(true)}
    >
      <div className="flex flex-col gap-2 rounded-lg border bg-surface-muted p-3">
        <p className="text-xs font-medium text-muted-foreground">Su tono: {tone.label}</p>
        <p className="w-fit max-w-full rounded-2xl border bg-card px-3 py-2 text-sm">
          {tone.example}
        </p>
      </div>
      <DetailList className="@lg:grid-cols-3">
        <DetailField label="Trata a la clienta de">
          {settings.address === "informal" ? "Tú" : "Usted"}
        </DetailField>
        <DetailField label="Emojis">{settings.emojis === "none" ? "Ninguno" : "Pocos"}</DetailField>
        <DetailField label="Se presenta como">
          {settings.displayName ?? `Sofi, de ${overview.shopName}`}
        </DetailField>
      </DetailList>
      {editing ? <TalkForm overview={overview} onClose={() => setEditing(false)} /> : null}
    </Panel>
  )
}

const talkSchema = z.object({
  tone: z.enum(["friendly", "formal", "direct"]),
  address: z.enum(["informal", "formal"]),
  emojis: z.enum(["none", "few"]),
  displayName: z.string().trim().max(60, "Máximo 60 caracteres"),
})

function TalkForm({ overview, onClose }: { overview: SofiOverview; onClose: () => void }) {
  const { settings } = overview
  const { store } = useStoreContext()
  const save = useSaveSettings(overview)
  const saved = useSavedToast()
  const form = useAppForm({
    defaultValues: {
      tone: settings.tone,
      address: settings.address,
      emojis: settings.emojis,
      displayName: settings.displayName ?? "",
    },
    validators: { onSubmit: talkSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      saved()
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Cambiar cómo habla"
      description="Lo que elijas lo usa en todas sus respuestas, desde la siguiente."
      submitLabel="Guardar"
      onClose={onClose}
    >
      <FieldGroup className="gap-5">
        <form.AppField name="tone">{() => <ToneField />}</form.AppField>
        <form.AppField name="address">
          {(field) => (
            <FormFieldGroup legend="Trata a la clienta de">
              {(control) => (
                <RadioChips
                  aria-label="Trata a la clienta de"
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
                  value={field.state.value}
                  onChange={(next) => field.handleChange(next as "informal" | "formal")}
                  options={[
                    { value: "informal", label: "Tú" },
                    { value: "formal", label: "Usted" },
                  ]}
                />
              )}
            </FormFieldGroup>
          )}
        </form.AppField>
        <form.AppField name="emojis">
          {(field) => (
            <FormFieldGroup legend="Emojis">
              {(control) => (
                <RadioChips
                  aria-label="Emojis"
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
                  value={field.state.value}
                  onChange={(next) => field.handleChange(next as "none" | "few")}
                  options={[
                    { value: "none", label: "Ninguno" },
                    { value: "few", label: "Pocos" },
                  ]}
                />
              )}
            </FormFieldGroup>
          )}
        </form.AppField>
        <form.AppField name="displayName">
          {(field) => (
            <field.TextField
              label="Se presenta como"
              placeholder={`Sofi, de ${overview.shopName}`}
              maxLength={60}
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/** El tono: tres tarjetas, cada una con cómo respondería. Un grupo de radios accesible. */
function ToneField() {
  const field = useFieldContext<AgentSettings["tone"]>()
  return (
    <FormFieldGroup legend="Su tono">
      {(control) => (
        <div aria-describedby={control.describedBy} className="flex flex-col gap-2">
          {TONES.map((tone) => {
            const chosen = field.state.value === tone.value
            return (
              <label
                key={tone.value}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/30",
                  chosen ? "border-primary bg-primary/5" : "hover:bg-surface-muted",
                )}
              >
                <input
                  type="radio"
                  name="tone"
                  value={tone.value}
                  checked={chosen}
                  onChange={() => field.handleChange(tone.value)}
                  onBlur={control.onBlur}
                  className="mt-1 size-4 accent-[var(--primary)]"
                />
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm font-medium">{tone.label}</span>
                  <span className="text-sm text-muted-foreground">{tone.example}</span>
                </span>
              </label>
            )
          })}
        </div>
      )}
    </FormFieldGroup>
  )
}

/* --------------------------------------------------------------- qué ofrece */

/**
 * Hasta cuándo se dice, en «Qué ofrece», que los mensajes de después de la venta pasaron a Argos:
 * un mes, para quien los buscaba aquí (lienzo «gestorIA · Sofi, solo lo suyo», tablero 03).
 */
const FOLLOW_UPS_MOVED_UNTIL = new Date("2027-01-01T00:00:00Z")

/** Lo que Sofi hace siempre al ofrecer: no se elige, lo frena el servidor (ADR 0224). */
const ALWAYS = [
  "Dice primero el precio completo y ofrece solo si la clienta duda después.",
  "Ofrece una sola vez, con como mucho la mitad de lo que hay sobre tu mínimo.",
  "A cambio de pagar dentro de 24 horas (o de tus horas de separado, si son menos).",
  "Nunca baja del mínimo de cada producto. Con pago al recibir, no hay oferta.",
]

function WhatSheOffers({ overview }: { overview: SofiOverview }) {
  const { store } = useStoreContext()
  const { settings } = overview
  const [editing, setEditing] = useState(false)
  return (
    <>
      <Panel
        title="Qué puede ofrecer para cerrar una venta"
        description="Solo cuando ve que puede perder la venta, y solo lo que marques."
        onChange={() => setEditing(true)}
      >
        <ul className="divide-y">
          <Line
            on={settings.offerShipping}
            title="Envío gratis o más barato"
            detail="Cuando ve que la clienta lo duda."
          />
          <Line
            on={settings.offerDiscount}
            title="Un descuento"
            detail="Hasta lo que queda sobre tu precio mínimo."
          />
          <Line
            on={settings.offerGift}
            title="Un regalo"
            detail="Algo que combina con su compra."
          />
          {/* Con «Un descuento» ya va incluida: se muestra solo cuando se elige aparte. */}
          {settings.offerDiscount ? null : (
            <Line
              on={settings.offerSecond}
              title="Una rebaja si lleva dos o más"
              detail="Para quien duda entre dos."
            />
          )}
        </ul>
        <div className="flex gap-3 rounded-lg bg-surface-muted p-3 text-sm">
          <Lightbulb aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium">Siempre igual, no se cambia:</p>
            <ul className="flex list-disc flex-col gap-0.5 pl-4">
              {ALWAYS.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="text-muted-foreground">
              El mínimo lo pones en{" "}
              <Link
                to="/s/$id/catalog"
                params={{ id: store.id }}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Catálogo
              </Link>
              .
            </p>
          </div>
        </div>
      </Panel>
      {new Date() < FOLLOW_UPS_MOVED_UNTIL ? (
        <p className="text-sm text-muted-foreground">
          Los mensajes de después de la venta (agradecer, recordar el pago, avisar lo que volvió)
          ahora están en{" "}
          <Link
            to="/s/$id/argos"
            params={{ id: store.id }}
            search={{ view: "rules" }}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Argos › Reglas
          </Link>
          .
        </p>
      ) : null}
      {editing ? <OffersForm overview={overview} onClose={() => setEditing(false)} /> : null}
    </>
  )
}

function OffersForm({ overview, onClose }: { overview: SofiOverview; onClose: () => void }) {
  const { settings } = overview
  const save = useSaveSettings(overview)
  const saved = useSavedToast()
  const form = useAppForm({
    defaultValues: {
      offerShipping: settings.offerShipping,
      offerDiscount: settings.offerDiscount,
      offerGift: settings.offerGift,
      offerSecond: settings.offerSecond,
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      saved()
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const discount = useStore(form.store, (s) => s.values.offerDiscount)
  return (
    <FormDrawer
      {...surface}
      open
      title="Qué puede ofrecer"
      description="Todo sale del mismo margen sobre tu precio mínimo: nunca baja de él."
      submitLabel="Guardar"
      onClose={onClose}
    >
      <FieldGroup className="gap-4">
        <form.AppField name="offerShipping">
          {() => (
            <ToggleField
              label="Envío gratis o más barato"
              description="Hasta lo que dejaste rebajar en cada forma de entrega."
            />
          )}
        </form.AppField>
        <form.AppField name="offerDiscount">
          {() => <ToggleField label="Un descuento" description="Sobre el precio del producto." />}
        </form.AppField>
        <form.AppField name="offerGift">
          {() => <ToggleField label="Un regalo" description="Algo que combina, a su mínimo." />}
        </form.AppField>
        {discount ? null : (
          <form.AppField name="offerSecond">
            {() => (
              <ToggleField
                label="Una rebaja solo si lleva dos o más"
                description="Para quien duda entre dos."
              />
            )}
          </form.AppField>
        )}
      </FieldGroup>
    </FormDrawer>
  )
}

/* ------------------------------------------------- cuándo te deja un mensaje */

/**
 * Dos bloques (decisión 18): lo que Sofi deja marcado para una persona, y lo que revisa una persona
 * mientras Sofi sigue atendiendo. Sofi nunca se calla (ADR 0247): en los dos sigue contestando.
 * El horario es de la tienda: aquí se ve y se elige qué hace Sofi fuera de él; se cambia en Datos
 * de la tienda (decisión 10).
 */
function WhenToPerson({ overview }: { overview: SofiOverview }) {
  const { store } = useStoreContext()
  const { settings, words } = overview
  const [editing, setEditing] = useState(false)
  const link = "font-medium text-primary underline-offset-4 hover:underline"
  return (
    <>
      <Panel
        title="Te deja el mensaje marcado cuando…"
        description={
          <>
            Ese mensaje de la clienta queda marcado en la Bandeja para que lo respondas tú, y Sofi
            sigue contestando lo demás. Te llega el aviso al celular si lo tienes encendido en{" "}
            <Link to="/s/$id/settings/notifications" params={{ id: store.id }} className={link}>
              Avisos al celular
            </Link>
            .
          </>
        }
        onChange={() => setEditing(true)}
      >
        <ul className="divide-y">
          <Line on title="La clienta pide hablar con una persona" detail="Siempre." />
          <Line
            on
            title="Sofi no sabe la respuesta"
            detail="Siempre. Nunca inventa: te lo deja y lo verás en «Lo que aprendió»."
          />
          <Line on={settings.handoffUpset} title="La clienta está molesta" />
          <Line
            on={settings.handoffOverCents !== null}
            title={
              settings.handoffOverCents !== null
                ? `El pedido pasa de ${money(settings.handoffOverCents, store.currency)}`
                : "El pedido pasa de un monto"
            }
            detail="Para atender tú las compras grandes."
          />
        </ul>
      </Panel>
      <Panel
        title="Lo revisa una persona y Sofi sigue atendiendo"
        description="Cambios, devoluciones y reclamos: Sofi lo anota para tu equipo y sigue contestando lo demás."
        onChange={() => setEditing(true)}
      >
        <DetailList>
          <DetailField label="Los cambios dentro de tu política los aprueba">
            {settings.handoffReturns ? "Una persona" : "Sofi"}
          </DetailField>
          <DetailField label="Lo demás">
            Lo que sale de tu política, los reclamos y devolver dinero: siempre una persona.
          </DetailField>
        </DetailList>
      </Panel>
      <Panel title="Horario de atención" onChange={() => setEditing(true)}>
        <DetailList>
          <DetailField label="Atienden">
            {words ? capitalize(words.hours) : "Sin horario: Sofi no dice cuándo responden"}
          </DetailField>
          <DetailField label="Fuera de ese horario">
            {settings.afterHoursSells
              ? "Sofi sigue vendiendo: cobra con tus medios de pago y arma pedidos"
              : "Sofi solo avisa cuándo le responden y el chat espera a una persona"}
          </DetailField>
        </DetailList>
        {/* Solo cuando el chat espera a una persona: lo demás lo dice Sofi con sus palabras. */}
        {words && !settings.afterHoursSells ? (
          <p className="rounded-lg bg-surface-muted p-3 text-sm">
            <span className="text-muted-foreground">Fuera de ese horario, avisa así: </span>«
            {words.afterHours}»
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          El horario es de tu tienda: {words ? "se cambia" : "ponlo"} en{" "}
          <Link to="/s/$id/settings/details" params={{ id: store.id }} className={link}>
            Datos de la tienda
          </Link>
          .
        </p>
      </Panel>
      {editing ? <HandoffForm overview={overview} onClose={() => setEditing(false)} /> : null}
    </>
  )
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function HandoffForm({ overview, onClose }: { overview: SofiOverview; onClose: () => void }) {
  const { settings, words } = overview
  const { store } = useStoreContext()
  const save = useSaveSettings(overview)
  const saved = useSavedToast()
  const form = useAppForm({
    defaultValues: {
      handoffUpset: settings.handoffUpset,
      returns: settings.handoffReturns ? "person" : "sofi",
      overOn: settings.handoffOverCents !== null,
      over: moneyInput(settings.handoffOverCents, store.currency),
      afterHours: settings.afterHoursSells ? "vende" : "espera",
    },
    validators: {
      onSubmit: z
        .object({
          handoffUpset: z.boolean(),
          returns: z.string(),
          overOn: z.boolean(),
          over: z.string(),
          afterHours: z.string(),
        })
        .superRefine((value, ctx) => {
          if (value.overOn && !readMoney(value.over, store.currency))
            ctx.addIssue({ code: "custom", path: ["over"], message: "Escribe el monto" })
        }),
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        handoffUpset: value.handoffUpset,
        handoffReturns: value.returns === "person",
        handoffOverCents: value.overOn ? readMoney(value.over, store.currency) : null,
        afterHoursSells: value.afterHours === "vende",
      })
      saved()
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: (key) => (key === "handoffOverCents" ? "over" : undefined),
  })
  const overOn = useStore(form.store, (s) => s.values.overOn)
  return (
    <FormDrawer
      {...surface}
      open
      title="Cuándo te deja un mensaje"
      description="Pedir una persona o algo que no sabe: siempre te deja ese mensaje marcado. Un reclamo, un cambio o una devolución te llegan como un tema. En todo, Sofi sigue contestando lo demás."
      submitLabel="Guardar"
      onClose={onClose}
    >
      <FieldGroup className="gap-5">
        <form.AppField name="handoffUpset">
          {() => <ToggleField label="Si la clienta está molesta" />}
        </form.AppField>
        <form.AppField name="overOn">
          {() => (
            <ToggleField
              label="Si el pedido pasa de un monto"
              description="Para atender tú las compras grandes."
            />
          )}
        </form.AppField>
        {overOn ? (
          <form.AppField name="over">
            {(field) => (
              <field.Control label="El pedido pasa de" className="max-w-48">
                {(control) => (
                  <MoneyInput
                    control={control}
                    currency={store.currency}
                    value={field.state.value}
                    onChange={field.handleChange}
                    inputMode="decimal"
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="returns">
          {(field) => (
            <FormFieldGroup
              legend="Los cambios dentro de tu política los aprueba"
              description="Si los aprueba Sofi, solo los que cuestan lo mismo y tienen stock; lo demás te lo deja a ti. Revisar lo que volvió y devolver dinero siempre lo hace una persona."
            >
              {(control) => (
                <RadioChips
                  aria-label="Los cambios dentro de tu política los aprueba"
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
                  value={field.state.value}
                  onChange={(next) => field.handleChange(next)}
                  options={[
                    { value: "person", label: "Una persona" },
                    { value: "sofi", label: "Sofi" },
                  ]}
                />
              )}
            </FormFieldGroup>
          )}
        </form.AppField>
        <form.AppField name="afterHours">
          {(field) => (
            <FormFieldGroup
              legend="Fuera de tu horario de atención"
              description={
                words
                  ? `Atienden ${words.hours.replace(/\.$/, "")}. El horario se cambia en Datos de la tienda.`
                  : "Todavía no pones tu horario: se pone en Datos de la tienda. Sin él, Sofi atiende como dentro del horario."
              }
            >
              {(control) => (
                <RadioChips
                  aria-label="Fuera de tu horario de atención"
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
                  value={field.state.value}
                  onChange={(next) => field.handleChange(next)}
                  options={[
                    { value: "vende", label: "Sofi sigue vendiendo" },
                    { value: "espera", label: "Espera a una persona" },
                  ]}
                />
              )}
            </FormFieldGroup>
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/* --------------------------------------------------------------- lo que sabe */

type AnswerTarget = { id: string; question: string; answer: string } | "nueva"

type FitNote = KnowledgeView["fitNotes"][number]

/** Cuántas formas de entrega se ven en su grupo; las demás, «y N más». */
const SHOWN_DELIVERIES = 3

const MISSING_NAMES: Record<SofiMissing, string> = {
  delivery: "Entregas",
  payment: "Cobros",
  hours: "Horario",
  policy: "Cambios y devoluciones",
}

const COLLECTION_NOTE = {
  link: "se paga en línea",
  proof: "la clienta manda la captura y una persona la confirma",
  on_delivery: "solo donde la entrega lo acepta",
} as const

/** Un grupo de «Lo que sabe»: de dónde sale, lo que Sofi sabe y dónde se cambia. */
function Source({
  id,
  title,
  from,
  missing,
  note,
  link,
  children,
}: {
  id: string
  title: string
  from: string
  /** Lo que falta para vender, con lo que pasa mientras: va en naranja. */
  missing?: ReactNode
  /** Cómo lo usa Sofi en el chat, en una línea gris. */
  note?: string
  link?: ReactNode
  children?: ReactNode
}) {
  const headingId = useId()
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={cn(
        "elevated flex scroll-mt-4 flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5",
        missing && "border-warning/50",
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={headingId} className="text-base font-semibold">
          {title}
        </h2>
        <span className="text-xs text-muted-foreground">{from}</span>
      </div>
      {missing ? (
        <p className="rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground">
          {missing}
        </p>
      ) : null}
      {children}
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
      {link ? <div className="text-sm">{link}</div> : null}
    </section>
  )
}

/** «Cambiar en …»: lleva a la página donde se cambia esa parte. */
function GoTo({
  to,
  label,
  search,
}: {
  to: string
  label: string
  search?: Record<string, string>
}) {
  const { store } = useStoreContext()
  return (
    <Link
      to={`/s/${store.id}${to}`}
      {...(search ? { search } : {})}
      className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline-offset-4 hover:underline sm:min-h-0"
    >
      {label} →
    </Link>
  )
}

/**
 * «Lo que sabe» (lienzo «gestorIA · Sofi, solo lo suyo», tablero 04): todo lo de cara a la
 * clienta que Sofi lee, agrupado por de dónde sale, con su enlace para cambiarlo. Lo que falta
 * para vender va primero y en naranja; no tener local no falta. Lo único que se escribe aquí son
 * las preguntas que le enseña la tienda.
 */
function WhatSheKnows({
  view,
  sources,
}: {
  view: KnowledgeView
  sources: UseQueryResult<SofiSources>
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<AnswerTarget | null>(null)
  const [stopping, setStopping] = useState<FitNote | null>(null)
  const stop = useMutation({
    mutationFn: (note: FitNote) =>
      api(`/api/stores/${store.id}/sofi/knowledge/fit/${note.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: KNOWS_KEY(store.id) })
      toast.success("Sofi ya no lo dice")
      setStopping(null)
    },
  })
  const data = sources.data
  const missing = new Set(data?.missing ?? [])

  const groups: { id: string; missing: boolean; node: ReactNode }[] = data
    ? [
        {
          id: "sabe-entregas",
          missing: missing.has("delivery"),
          node: (
            <Source
              id="sabe-entregas"
              title="Cómo entregas"
              from="Sale de Entregas"
              missing={
                missing.has("delivery")
                  ? "Sin formas de entrega encendidas. Si preguntan por el envío, Sofi te deja el mensaje."
                  : undefined
              }
              note={
                missing.has("delivery")
                  ? undefined
                  : "Dice el costo exacto de cada pedido y a qué zonas llega."
              }
              link={
                <GoTo
                  to="/settings/delivery"
                  label={missing.has("delivery") ? "Poner en Entregas" : "Cambiar en Entregas"}
                />
              }
            >
              {data.deliveries.length > 0 ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {data.deliveries.slice(0, SHOWN_DELIVERIES).map((d) => (
                    <li key={d.id} className="break-words">
                      <span className="font-medium">
                        {d.name === d.kind ? d.kind : `${d.kind} · ${d.name}`}
                      </span>
                      {d.words.length ? ` · ${d.words.join(" · ")}` : ""}
                    </li>
                  ))}
                  {data.deliveries.length > SHOWN_DELIVERIES ? (
                    <li className="text-muted-foreground">
                      y {data.deliveries.length - SHOWN_DELIVERIES} más
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </Source>
          ),
        },
        {
          id: "sabe-cobros",
          missing: missing.has("payment"),
          node: (
            <Source
              id="sabe-cobros"
              title="Cómo cobras"
              from="Sale de Cobros"
              missing={
                missing.has("payment")
                  ? "Sin medios de pago encendidos. Sofi arma el pedido pero no puede cobrarlo: te deja el mensaje."
                  : undefined
              }
              note={
                missing.has("payment")
                  ? undefined
                  : "Cobra en ese orden. Nunca da un pago por recibido: lo confirma tu equipo."
              }
              link={
                <GoTo
                  to="/settings/payment-methods"
                  label={missing.has("payment") ? "Poner en Cobros" : "Cambiar en Cobros"}
                />
              }
            >
              {data.payments.length > 0 ? (
                <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm">
                  {data.payments.map((p) => (
                    <li key={p.id} className="break-words">
                      <span className="font-medium">{p.name}</span> ·{" "}
                      {COLLECTION_NOTE[p.collection]}
                    </li>
                  ))}
                </ol>
              ) : null}
            </Source>
          ),
        },
        {
          id: "sabe-politica",
          missing: missing.has("policy"),
          node: (
            <Source
              id="sabe-politica"
              title="Cambios, devoluciones y garantía"
              from="Sale de Cambios y devoluciones"
              missing={
                missing.has("policy")
                  ? "Todavía no guardaste tu política. Sofi usa la de entrada de gestorIA: revísala."
                  : undefined
              }
              note="La dice con esas palabras, también fuera del horario."
              link={
                <GoTo
                  to="/settings/returns"
                  label={
                    missing.has("policy")
                      ? "Revisar en Cambios y devoluciones"
                      : "Cambiar en Cambios y devoluciones"
                  }
                />
              }
            >
              <ul className="flex flex-col gap-1 text-sm">
                {data.policy.lines.slice(0, 3).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </Source>
          ),
        },
        {
          id: "sabe-tienda",
          missing: missing.has("hours"),
          node: (
            <Source
              id="sabe-tienda"
              title="Tu tienda y cómo te contactan"
              from="Sale de Datos de la tienda"
              missing={
                missing.has("hours")
                  ? "Sin horario. Sofi no dice cuándo responde una persona."
                  : undefined
              }
              note="El contacto lo da solo si la clienta lo pide."
              link={<GoTo to="/settings/details" label="Cambiar en Datos de la tienda" />}
            >
              <ul className="flex flex-col gap-1 text-sm">
                {data.store.hours ? <li>Atienden {data.store.hours.replace(/\.$/, "")}.</li> : null}
                <li className="break-words">
                  {data.store.contact.length > 0
                    ? data.store.contact.map((c) => c.label).join(" · ")
                    : "Sin contacto puesto: no lo da."}
                </li>
                <li className="break-words">
                  {data.store.pickups.length > 0
                    ? `Local: ${data.store.pickups.map((p) => p.details || p.name).join(" · ")} (el de «Recojo en tienda», en Entregas).`
                    : "Sin local: Sofi dice que venden por internet y envían."}
                </li>
                {data.store.issuesInvoices ? (
                  <li>Das factura: la clienta la pide en la página de su pedido.</li>
                ) : null}
              </ul>
            </Source>
          ),
        },
        {
          id: "sabe-productos",
          missing: false,
          node: (
            <Source
              id="sabe-productos"
              title="Tus productos"
              from="Sale de Catálogo"
              note="No ofrece lo agotado ni lo que ya no vendes."
              link={<GoTo to="/catalog" label="Cambiar en Catálogo" />}
            >
              <p className="text-sm">
                {data.catalog.onSale === 1
                  ? "1 producto a la venta."
                  : `${data.catalog.onSale} productos a la venta.`}{" "}
                De cada uno lee precio, opciones, stock, descripción, garantía y fotos.
              </p>
              {view.fitNotes.length > 0 ? (
                <ul className="divide-y">
                  {view.fitNotes.map((note) => (
                    <li key={note.id} className="flex items-start justify-between gap-3 py-2.5">
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-sm font-medium">{note.name}</span>
                        <span className="text-sm break-words">
                          Sofi dice al ofrecerlo: «{note.words}».
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {note.decidedBy ? `Lo aprobó ${note.decidedBy}` : "Lo aprobó tu equipo"} ·{" "}
                          {when(note.decidedAt)}
                        </span>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="shrink-0"
                        aria-label={`Dejar de decir lo de ${note.name}`}
                        onClick={() => setStopping(note)}
                      >
                        Dejar de decirlo
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {view.productsWithoutDescription.length === 0 ? (
                data.catalog.onSale > 0 ? (
                  <p className="flex items-center gap-2 text-sm">
                    <Check aria-hidden className="size-4 text-primary" />
                    Todos tus productos tienen descripción.
                  </p>
                ) : null
              ) : (
                <ul className="divide-y">
                  {view.productsWithoutDescription.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="flex min-w-0 flex-col">
                        <span className="text-sm font-medium">{p.name}</span>
                        <span className="text-sm text-muted-foreground">
                          Le falta la descripción: sin ella, Sofi no sabe el material ni cómo se
                          cuida.
                        </span>
                      </div>
                      <Link
                        to="/s/$id/catalog"
                        params={{ id: store.id }}
                        search={{ product: p.id }}
                        className="shrink-0 text-sm font-medium text-primary underline-offset-4 hover:underline"
                      >
                        Completar
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Source>
          ),
        },
        {
          id: "sabe-promociones",
          missing: false,
          node: (
            <Source
              id="sabe-promociones"
              title="Promociones"
              from="Sale de Promociones"
              note={
                data.promotions.length > 0
                  ? "Ya van aplicadas en el precio que dice Sofi. No las suma entre sí ni con su oferta."
                  : undefined
              }
              link={
                <GoTo
                  to="/promotions"
                  label={data.promotions.length > 0 ? "Cambiar en Promociones" : "Ver Promociones"}
                />
              }
            >
              <p className="text-sm break-words">
                {data.promotions.length === 0
                  ? "Ninguna vigente. Sofi vende a tu precio."
                  : `${data.promotions.length === 1 ? "1 vigente" : `${data.promotions.length} vigentes`}: ${data.promotions.map((p) => `«${p.name}»`).join(", ")}.`}
              </p>
            </Source>
          ),
        },
        {
          id: "sabe-clienta",
          missing: false,
          node: (
            <Source
              id="sabe-clienta"
              title="De cada clienta"
              from="Sofi lo ve sola"
              note="Aquí no se ven datos de nadie: cada clienta está en Clientes."
              link={<GoTo to="/customers" label="Ver Clientes" />}
            >
              <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
                <li>Si es su primera compra o ya compró, y hace cuánto.</li>
                <li>Si tiene saldo a favor, para recordárselo.</li>
                <li>Si aceptó que le avisen de novedades, o pidió que no.</li>
                <li>Sus pedidos de ese chat y cómo van, y lo que tiene en el carrito.</li>
              </ul>
            </Source>
          ),
        },
      ]
    : []
  // Lo que tiene algo por poner va primero.
  const ordered = [...groups.filter((g) => g.missing), ...groups.filter((g) => !g.missing)]

  return (
    <>
      {sources.isError ? (
        <ErrorState
          error={sources.error instanceof Error ? sources.error : "No se pudo cargar"}
          onRetry={() => void sources.refetch()}
        />
      ) : !data ? (
        <LoadingState message="Cargando lo que sabe" />
      ) : data.missing.length > 0 ? (
        <div
          role="status"
          className="flex flex-col gap-1 rounded-xl border border-warning/50 bg-warning-soft p-4 text-sm text-warning-soft-foreground"
        >
          <p className="font-semibold">
            {data.missing.length === 1
              ? "A Sofi le falta 1 cosa para vender bien."
              : `A Sofi le faltan ${data.missing.length} cosas para vender bien.`}{" "}
            Cada grupo dice qué hace mientras falte.
          </p>
          <p>{data.missing.map((m) => MISSING_NAMES[m]).join(" · ")}</p>
        </div>
      ) : (
        <p className="flex items-start gap-2 rounded-xl border bg-card p-4 text-sm">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>
            Sofi tiene todo para atender. Aquí ves lo que sabe de tu negocio: cada cosa se cambia en
            su página; aquí solo se agrega lo que tú le enseñas.
          </span>
        </p>
      )}
      {ordered.map((g) => (
        <div key={g.id} className="contents">
          {g.node}
        </div>
      ))}
      <Source
        id="sabe-ensenaste"
        title="Lo que tú le enseñaste"
        from="Se cambia aquí"
        note="Lo que no está en ningún grupo y te preguntan seguido. Lo que Sofi no supo aparece en «Lo que aprendió»."
        link={
          <Button variant="outline" size="sm" onClick={() => setEditing("nueva")}>
            <Plus aria-hidden />
            Agregar una pregunta
          </Button>
        }
      >
        {view.answers.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Todavía no le enseñaste nada. Por ejemplo: «¿Hacen envíos los domingos?».
          </p>
        ) : (
          <ul className="divide-y">
            {view.answers.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="text-sm font-medium break-words">{a.question}</p>
                  <p className="text-sm whitespace-pre-wrap text-muted-foreground break-words">
                    {a.answer}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="shrink-0"
                  aria-label={`Editar «${a.question}»`}
                  onClick={() => setEditing(a)}
                >
                  Editar
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Source>
      {editing ? <AnswerForm target={editing} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={stopping !== null}
        title={`¿Dejar de decirlo de ${stopping?.name ?? ""}?`}
        description="Sofi ya no lo dice al ofrecerlo. Si vuelve seguido por lo mismo, gestorIA te lo propone otra vez en «Lo que aprendió»."
        confirmLabel="Dejar de decirlo"
        pending={stop.isPending}
        error={stop.isError ? submitErrorMessage(stop.error) : null}
        onConfirm={() => {
          if (stopping) stop.mutate(stopping)
        }}
        onClose={() => {
          stop.reset()
          setStopping(null)
        }}
      />
    </>
  )
}

const answerSchema = z.object({
  question: z.string().trim().min(3, "Escribe la pregunta como la haría una clienta").max(200),
  answer: z.string().trim().min(1, "Escribe la respuesta").max(1000),
})

function AnswerForm({ target, onClose }: { target: AnswerTarget; onClose: () => void }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const existing = target === "nueva" ? null : target
  const [asking, setAsking] = useState(false)
  const save = useMutation({
    mutationFn: (body: z.infer<typeof answerSchema>) =>
      existing
        ? api(`/api/stores/${store.id}/sofi/knowledge/${existing.id}`, { method: "PATCH", body })
        : api(`/api/stores/${store.id}/sofi/knowledge`, { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KNOWS_KEY(store.id) }),
  })
  const remove = useMutation({
    mutationFn: () =>
      api(`/api/stores/${store.id}/sofi/knowledge/${existing!.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: KNOWS_KEY(store.id) })
      toast.success("Pregunta quitada")
      setAsking(false)
      onClose()
    },
  })
  const form = useAppForm({
    defaultValues: { question: existing?.question ?? "", answer: existing?.answer ?? "" },
    validators: { onSubmit: answerSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      toast.success("Guardado: Sofi ya lo sabe")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <>
      <FormDrawer
        {...surface}
        open
        title={existing ? "Editar lo que sabe" : "Agregar a lo que sabe"}
        description="Una pregunta y su respuesta. Sofi la lee cuando una clienta pregunta eso."
        submitLabel="Guardar"
        onClose={onClose}
        {...(existing
          ? { secondaryAction: { label: "Quitar", onClick: () => setAsking(true) } }
          : {})}
      >
        <FieldGroup className="gap-4">
          <form.AppField name="question">
            {(field) => (
              <field.TextField label="Pregunta" placeholder="¿Hacen cambios?" maxLength={200} />
            )}
          </form.AppField>
          <form.AppField name="answer">
            {(field) => (
              <field.TextareaField
                label="Respuesta"
                rows={4}
                maxLength={1000}
                placeholder="Sí, dentro de 7 días, sin usar y en su empaque."
              />
            )}
          </form.AppField>
        </FieldGroup>
      </FormDrawer>
      {existing ? (
        <ConfirmDialog
          open={asking}
          title={`¿Quitar «${existing.question}»?`}
          description="Sofi deja de saberlo. Si una clienta lo pregunta, te dejará ese mensaje marcado."
          confirmLabel="Quitar"
          pending={remove.isPending}
          error={remove.isError ? submitErrorMessage(remove.error) : null}
          onConfirm={() => remove.mutate()}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  )
}

/* ----------------------------------------------------------- lo que aprendió */

type Gap = KnowledgeView["gaps"][number]
type Fit = KnowledgeView["fits"][number]

function WhatSheLearned({ view, sizes }: { view: KnowledgeView; sizes: boolean }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [answering, setAnswering] = useState<Gap | null>(null)
  // Lo que gestorIA aprende de lo que vuelve: una persona decide si Sofi lo dice.
  const decide = useMutation({
    mutationFn: ({ fit, approve }: { fit: Fit; approve: boolean }) =>
      api(`/api/stores/${store.id}/sofi/learned/fit${approve ? "" : "/discard"}`, {
        method: "POST",
        body: { productId: fit.productId, motive: fit.motive },
      }),
    onSuccess: async (_, { approve }) => {
      await queryClient.invalidateQueries({ queryKey: KNOWS_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: CONFIG_KEY(store.id) })
      toast.success(approve ? "Listo: Sofi lo dice al ofrecerlo" : "Quitada de la lista")
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const dismiss = useMutation({
    mutationFn: (key: string) =>
      api(`/api/stores/${store.id}/sofi/learned/remove`, { method: "POST", body: { key } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: KNOWS_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: CONFIG_KEY(store.id) })
      toast.success("Quitada de la lista")
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  return (
    <Panel
      title="Lo que aprendió"
      description={
        sizes
          ? "Lo que clientas preguntaron en tus chats y Sofi no supo responder, y lo que vuelve seguido por la talla. Lo decides una vez y Sofi ya lo sabe."
          : "Lo que clientas preguntaron en tus chats y Sofi no supo responder. Lo decides una vez y Sofi ya lo sabe."
      }
    >
      {view.gaps.length === 0 && view.fits.length === 0 ? (
        <EmptyState
          icon={Lightbulb}
          title="Nada por revisar"
          description={
            sizes
              ? "Cuando Sofi no sepa algo en un chat, no lo inventa: te deja ese mensaje marcado y la pregunta aparece aquí. Si un producto vuelve seguido porque le queda chico o grande, también."
              : "Cuando Sofi no sepa algo en un chat, no lo inventa: te deja ese mensaje marcado y la pregunta aparece aquí."
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {view.fits.map((fit) => (
            <li
              key={`${fit.productId}-${fit.motive}`}
              className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-sm font-medium break-words">
                  {fit.name} volvió {fit.returned} veces por «{fit.motiveName}»
                </p>
                <p className="text-sm text-muted-foreground">
                  {fit.delivered > 0
                    ? `Son ${fit.returned} de ${fit.delivered} unidades entregadas en los últimos 60 días. `
                    : ""}
                  ¿Que Sofi lo diga al ofrecerlo?
                </p>
                <p className="text-sm break-words">Sofi diría: «{fit.words}».</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  size="sm"
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ fit, approve: true })}
                >
                  Que Sofi lo diga
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Quitar lo de ${fit.name}`}
                  disabled={decide.isPending}
                  onClick={() => decide.mutate({ fit, approve: false })}
                >
                  <Trash2 aria-hidden />
                  <span className="max-sm:sr-only">Quitar</span>
                </Button>
              </div>
            </li>
          ))}
          {view.gaps.map((gap) => (
            <li
              key={gap.key}
              className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-sm font-medium break-words">«{gap.question}»</p>
                <p className="text-sm text-muted-foreground">
                  {gap.conversations === 1
                    ? "1 clienta lo preguntó."
                    : `${gap.conversations} clientas lo preguntaron.`}{" "}
                  Sofi no sabía y te pasó el chat.
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button size="sm" onClick={() => setAnswering(gap)}>
                  Responder
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Quitar «${gap.question}»`}
                  disabled={dismiss.isPending}
                  onClick={() => dismiss.mutate(gap.key)}
                >
                  <Trash2 aria-hidden />
                  <span className="max-sm:sr-only">Quitar</span>
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted-foreground">
        Nada se agrega solo: lo que respondes o apruebas queda en «Lo que sabe», y lo puedes
        cambiar.
      </p>
      {answering ? <GapForm gap={answering} onClose={() => setAnswering(null)} /> : null}
    </Panel>
  )
}

function GapForm({ gap, onClose }: { gap: Gap; onClose: () => void }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: z.infer<typeof answerSchema>) =>
      api(`/api/stores/${store.id}/sofi/learned/reply`, {
        method: "POST",
        body: { ...body, key: gap.key },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: KNOWS_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: CONFIG_KEY(store.id) })
    },
  })
  const form = useAppForm({
    defaultValues: { question: gap.question, answer: "" },
    validators: { onSubmit: answerSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      toast.success("Guardado en «Lo que sabe»")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Responder"
      description="Se guarda en «Lo que sabe» y Sofi lo usa desde el siguiente chat."
      submitLabel="Guardar"
      onClose={onClose}
    >
      <FieldGroup className="gap-4">
        <form.AppField name="question">
          {(field) => <field.TextField label="Pregunta" maxLength={200} />}
        </form.AppField>
        <form.AppField name="answer">
          {(field) => <field.TextareaField label="Respuesta" rows={4} maxLength={1000} />}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/* ------------------------------------------------------------------- probar a Sofi */

const TEST_TITLE = "Probar a Sofi"
const TEST_DESCRIPTION =
  "Como clienta, con un producto: el chat, la vitrina y el pago de prueba. No es una venta: no se envía, no se cobra ni mueve stock."

/**
 * «Probar a Sofi», en su panel: lo mismo que vive la clienta, siempre con el flujo de verdad (el
 * chat de WhatsApp, la vitrina por link, el mismo carrito, la oferta con plazo y «Pagar ahora» de
 * prueba), con el producto que se elige. Es la pieza de «Probar como clienta» de la ficha
 * (`ClientTestDrawer`): nunca un chat suelto de preguntas y respuestas.
 */
function TestAsClient({
  picked,
  onPick,
  sizes,
  onClose,
}: {
  picked: string | null
  onPick: (id: string) => void
  /** La tienda habla de tallas: la sugerencia de la prueba lo pregunta así. */
  sizes: boolean
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const catalog = useQuery({
    queryKey: ["catalogo", store.id],
    queryFn: () => api<{ products: CatalogItem[] }>(`/api/stores/${store.id}/catalog`),
  })
  // Solo lo que se vende: lo que ya no se vende no lo ofrece Sofi.
  const products = (catalog.data?.products ?? []).filter((p) => p.state !== "discontinued")
  const product =
    products.find((p) => p.id === picked) ??
    products.find((p) => p.readiness.sellsAlone && p.stock > 0) ??
    products[0] ??
    null
  const selectId = useId()

  if (!product)
    return (
      <DetailDrawer
        open
        onClose={onClose}
        size="lg"
        title={TEST_TITLE}
        description={TEST_DESCRIPTION}
        className={TEST_DRAWER_FULL}
      >
        {catalog.isError ? (
          <ErrorState
            error={catalog.error instanceof Error ? catalog.error : "No se pudo cargar"}
            onRetry={() => void catalog.refetch()}
          />
        ) : catalog.isPending ? (
          <LoadingState message="Cargando tus productos" />
        ) : (
          <EmptyState
            title="Agrega un producto para probar"
            description="La prueba es la de la clienta: pregunta por un producto, lo ve en la vitrina y lo paga de prueba."
            actionLabel="Ir al catálogo"
            onAction={() => void navigate({ to: "/s/$id/catalog", params: { id: store.id } })}
          />
        )}
      </DetailDrawer>
    )
  const chooser =
    products.length > 1 ? (
      <div className="flex flex-col gap-1">
        <label htmlFor={selectId} className="text-xs font-medium text-muted-foreground">
          Producto
        </label>
        <Select
          items={Object.fromEntries(products.map((p) => [p.id, p.name]))}
          value={product.id}
          onValueChange={(next) => next && onPick(String(next))}
        >
          <SelectTrigger id={selectId} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {products.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    ) : null
  return (
    <ClientTestDrawer
      key={product.id}
      storeId={store.id}
      productId={product.id}
      readiness={product.readiness}
      edit={store.permissions.includes("settings")}
      extraQuick={[
        sizes ? "¿Hacen cambios de talla?" : "¿Hacen cambios?",
        "Quiero hablar con una persona",
      ]}
      // A la ficha, en el dato del que salió (`#dato-<clave>`, `#precio`, `#variantes`…).
      onGo={(target) =>
        void navigate({
          to: "/s/$id/catalog/$productId",
          params: { id: store.id, productId: product.id },
          hash: anchorOf(target),
        })
      }
      chooser={chooser}
      title={TEST_TITLE}
      description={TEST_DESCRIPTION}
      onClose={onClose}
    />
  )
}
