import { Badge, Button, toast } from "@shared/ui"
import {
  DatePickerButton,
  ErrorState,
  isUnconfirmedSubmit,
  LoadingState,
  submitErrorMessage,
  submitForm,
  TimeSelect,
  useAppForm,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type ReactNode, useRef, useState } from "react"
import { MoneyInput } from "./fields"
import { api } from "./lib/api"
import { money, readMoney } from "./lib/store"
import { useStoreContext } from "./stores"

/**
 * Publicar y anunciar una promoción en Meta, y su balance (lienzo «Crear productos y promociones»,
 * tablero 07). Todo lo calcula y lo decide el servidor: aquí solo se muestra y se pide.
 *
 * - Publicar y anunciar se encienden según los permisos de la conexión de la tienda, no por un
 *   interruptor aparte; sin ellos la pantalla lo dice. «Copiar el texto» y «Descargar la imagen»
 *   sirven siempre.
 * - Cada número dice de dónde sale: «De Meta» (aproximado, con atraso) o «De gestorIA» (exacto).
 * - Lo que el lienzo marca «Por confirmar» de Meta se marca igual.
 */

type Network = "facebook" | "instagram"
type PostState = "draft" | "scheduled" | "sending" | "published" | "unknown" | "failed"
type AdState = "draft" | "in_review" | "active" | "paused" | "rejected" | "ended" | "unknown"

interface Post {
  id: string
  /** De ejemplo (la demo): sus números no vienen de Meta. */
  demo?: boolean
  network: Network
  state: PostState
  text: string
  photoIds: string[]
  scheduledAt: string | null
  publishedAt: string | null
  permalink: string | null
  error: string | null
  insights: Record<string, number> | null
  insightsAt: string | null
  stats: {
    /** Nulo si hay más de una publicación de esa red: las entradas se cuentan por red. */
    entered: number | null
    enteredByNetwork: number | null
    wrote: number
    bought: number
    soldCents: number
  } | null
}
interface Ad {
  id: string
  demo?: boolean
  postId: string | null
  objective: "traffic" | "whatsapp"
  budgetCents: number
  currency: string
  startsAt: string
  endsAt: string
  state: AdState
  pausedReason: string | null
  error: string | null
  adAccountId: string
}
interface AdBalance {
  spendCents: number | null
  spendCurrency: string | null
  impressions: number | null
  clicks: number | null
  readAt: string | null
  wrote: number
  bought: number
  soldCents: number
  perUnitCents: number | null
  left: { costCents: number; withoutCost: number; leftCents: number } | null
}
interface MetaView {
  promotion: { id: string; name: string; endsAt: string; over: boolean }
  currency: string
  availability: {
    connected: boolean
    facebookPublish: boolean
    instagramPublish: boolean
    ads: boolean
    adAccountId: string | null
    missing: string[]
  }
  draft: {
    text: string
    link: string | null
    photos: { id: string; productName: string; url: string | null }[]
  }
  posts: Post[]
  ad: Ad | null
  canAdvertise: boolean
  openAd: boolean
  balance: {
    viewed: number | null
    entered: number
    wrote: number
    bought: number
    soldCents: number
    ad: AdBalance | null
  } | null
}

const NETWORK = { facebook: "Facebook", instagram: "Instagram" } as const
const POST_STATE: Record<PostState, string> = {
  draft: "Borrador",
  scheduled: "Programada",
  sending: "Enviando…",
  published: "Publicada",
  unknown: "En duda",
  failed: "No salió",
}
const AD_STATE: Record<
  AdState,
  { label: string; tone: "success" | "warning" | "destructive" | "secondary" }
> = {
  draft: { label: "Borrador", tone: "secondary" },
  in_review: { label: "En revisión", tone: "warning" },
  active: { label: "Activo", tone: "success" },
  paused: { label: "Pausado", tone: "secondary" },
  rejected: { label: "Rechazado", tone: "destructive" },
  ended: { label: "Terminado", tone: "secondary" },
  unknown: { label: "En duda", tone: "warning" },
}
const PAUSED_WORDS: Record<string, string> = {
  ended: "Se pausó solo porque la promoción terminó.",
  sold_out: "Se pausó solo porque se acabaron las unidades de la promoción.",
  manual: "Lo pausaste tú.",
  checked: "Lo confirmaste a mano: gestorIA no lee su gasto.",
}

const nf = new Intl.NumberFormat("es-PE")

/** Una unidad entera de la moneda («S/ 1»), en su unidad menor. */
const oneOf = (currency: string) =>
  10 **
  (new Intl.NumberFormat("es-PE", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits ?? 2)

/** Lo que el lienzo marca «Por confirmar»: algo de Meta que todavía no está comprobado. */
function Pending({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-md border border-dashed border-warning/50 bg-warning-soft px-3 py-2 text-xs font-semibold text-warning">
      Por confirmar · {children}
    </p>
  )
}

function Card({
  title,
  children,
  aside,
}: {
  title: string
  children: ReactNode
  aside?: ReactNode
}) {
  return (
    <section className="rounded-xl border bg-card">
      <header className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <h3 className="text-base font-semibold">{title}</h3>
        {aside}
      </header>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  )
}

function Source({ from }: { from: "Meta" | "gestorIA" }) {
  return <Badge variant={from === "Meta" ? "soft" : "warning"}>De {from}</Badge>
}

function Tile({
  label,
  from,
  value,
  note,
}: {
  label: string
  from: "Meta" | "gestorIA"
  value: string
  note: string
}) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        {label}
        <Source from={from} />
      </div>
      <p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
      <p className="text-sm text-muted-foreground">{note}</p>
    </div>
  )
}

/** Cómo se verá en la red: la tienda, el texto y la primera foto. */
function Preview({
  network,
  name,
  text,
  photo,
  link,
  ad,
}: {
  network: Network | "ad"
  name: string
  text: string
  photo: string | null
  link: string | null
  ad?: boolean
}) {
  const instagram = network === "instagram"
  const host = link ? new URL(link).host.toUpperCase() : ""
  return (
    <figure className="overflow-hidden rounded-xl border bg-card text-sm">
      <figcaption className="flex items-center gap-2 p-3">
        <span
          aria-hidden="true"
          className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground"
        >
          {name.slice(0, 2).toUpperCase()}
        </span>
        <span>
          <span className="block font-semibold">{name}</span>
          <span className="block text-xs text-muted-foreground">{ad ? "Publicidad" : "Ahora"}</span>
        </span>
      </figcaption>
      {!instagram && <p className="whitespace-pre-line px-3 pb-3">{text}</p>}
      {photo ? (
        <img src={photo} alt="" className="aspect-square w-full object-cover" />
      ) : (
        <div className="flex aspect-[3/2] items-center justify-center bg-muted text-xs text-muted-foreground">
          Sin foto
        </div>
      )}
      {instagram && (
        <p className="whitespace-pre-line p-3">
          <b>{name}</b> {text}
          {"\n"}Link en el perfil.
        </p>
      )}
      {!instagram && host && (
        <p className="border-t bg-muted px-3 py-2 text-xs">
          {host}
          <br />
          <b className="text-sm">{name}</b>
        </p>
      )}
    </figure>
  )
}

export function PromotionMeta({ promotionId }: { promotionId: string }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const key = ["promotion-meta", store.id, promotionId]
  const path = `/api/stores/${store.id}/promotions/${promotionId}/meta`
  const view = useQuery({
    queryKey: key,
    queryFn: () => api<MetaView>(path),
    refetchInterval: 60_000,
  })
  const [mode, setMode] = useState<"publish" | "ad" | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: key })
  const act = useMutation({
    mutationFn: ({
      url,
      method = "POST",
      body,
    }: {
      url: string
      method?: string
      body?: unknown
    }) => api(path + url, { method, body }),
    onSuccess: () => void refresh(),
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  if (view.isPending) return <LoadingState message="Consultando Meta…" />
  if (view.isError) return <ErrorState error={view.error} onRetry={() => void view.refetch()} />
  const data = view.data
  const can = data.availability
  const canPublish = (can.facebookPublish || can.instagramPublish) && !data.promotion.over
  const published = data.posts.filter((p) => p.state === "published" && !p.error)
  const state = !can.connected
    ? { label: "Apagado", tone: "secondary" as const }
    : canPublish || can.ads
      ? { label: "Lista", tone: "success" as const }
      : { label: "Falta permiso", tone: "warning" as const }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        data.draft.text + (data.draft.link ? `\n${data.draft.link}` : ""),
      )
      toast.success("Texto copiado.")
    } catch {
      toast.error("No se pudo copiar. Selecciona el texto y cópialo.")
    }
  }

  /** La imagen de la promoción: por su enlace firmado, o por la foto del producto si no lo hay. */
  const download = async () => {
    const photo = data.draft.photos[0]
    if (!photo) return
    try {
      let href = photo.url
      let temporary = false
      if (!href) {
        const blob = await api<Blob>(`/api/stores/${store.id}/photos/${photo.id}`, { as: "blob" })
        href = URL.createObjectURL(blob)
        temporary = true
      }
      const link = document.createElement("a")
      link.href = href
      link.download = `${photo.productName}.jpg`
      link.rel = "noreferrer"
      link.click()
      if (temporary) setTimeout(() => URL.revokeObjectURL(href), 10_000)
    } catch {
      toast.error("No se pudo descargar la imagen.")
    }
  }

  return (
    <div className="space-y-4" data-testid="promotion-meta">
      <Card
        title="Publicar y anunciar en Meta"
        aside={<Badge variant={state.tone}>{state.label}</Badge>}
      >
        {!can.connected ? (
          <>
            <p className="font-medium">Se enciende cuando conectes tu página</p>
            <p className="text-sm text-muted-foreground">
              Mientras tanto, copia el texto y descarga la imagen, y publícala tú. El link ya lleva
              la cuenta de quién entra y compra.
            </p>
          </>
        ) : can.missing.length === 3 ? (
          <>
            <p className="font-medium">Falta el permiso de publicar y de anunciar</p>
            <p className="text-sm text-muted-foreground">
              Tu conexión de hoy solo es para mensajes. Dale a gestorIA permiso para publicar en tu
              página y en tu Instagram, y para usar tu cuenta de anuncios.
            </p>
          </>
        ) : (
          <ul className="space-y-1 text-sm">
            <li>
              Facebook · {can.facebookPublish ? "puede publicar" : "falta el permiso de publicar"}
            </li>
            <li>
              Instagram · {can.instagramPublish ? "puede publicar" : "falta el permiso de publicar"}
            </li>
            <li>
              Cuenta de anuncios ·{" "}
              {can.ads ? (can.adAccountId ?? "lista") : "falta el permiso o elegir la cuenta"}
            </li>
          </ul>
        )}
        {data.promotion.over && (
          <p className="text-sm text-muted-foreground">
            La promoción terminó: lo que ya publicaste se queda como está y no se publica más.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {data.promotion.over ? null : (
            <Button
              className="min-h-11"
              disabled={!canPublish}
              onClick={() => setMode(mode === "publish" ? null : "publish")}
            >
              Publicar
            </Button>
          )}
          <Button
            className="min-h-11"
            variant="outline"
            disabled={!can.ads || !data.canAdvertise || data.openAd || published.length === 0}
            onClick={() => setMode(mode === "ad" ? null : "ad")}
          >
            Crear un anuncio
          </Button>
          <Button className="min-h-11" variant="outline" onClick={() => void copy()}>
            Copiar el texto
          </Button>
          {data.draft.photos[0] && (
            <Button className="min-h-11" variant="outline" onClick={() => void download()}>
              Descargar la imagen
            </Button>
          )}
          {(!can.connected || can.missing.length > 0) && (
            <Button
              className="min-h-11"
              variant="ghost"
              render={
                <Link to="/s/$storeId/settings/integrations" params={{ storeId: store.id }} />
              }
            >
              {can.connected ? "Dar permiso" : "Conectar"} en Integraciones ›
            </Button>
          )}
        </div>
        {can.ads && published.length === 0 && !data.openAd && (
          <p className="text-sm text-muted-foreground">
            Para anunciar, primero publica en tu página o en Instagram.
          </p>
        )}
      </Card>

      {mode === "publish" && canPublish && (
        <PublishPanel
          data={data}
          storeName={store.name}
          busy={act.isPending}
          onDone={() => {
            setMode(null)
            void refresh()
          }}
          path={path}
          onChange={() => void refresh()}
        />
      )}
      {mode === "ad" && data.canAdvertise && (
        <AdPanel
          data={data}
          storeName={store.name}
          currency={store.currency}
          path={path}
          onChange={() => void refresh()}
          onDone={() => {
            setMode(null)
            void refresh()
          }}
        />
      )}

      {data.posts.length > 0 && (
        <Card title="Publicaciones">
          <PostsTable data={data} act={act.mutate} busy={act.isPending} timeZone={store.timeZone} />
          <p className="text-sm text-muted-foreground">
            Lo de Meta puede tardar hasta 48 horas en ponerse al día y es aproximado. Lo de gestorIA
            es exacto: sale de tus pedidos.
          </p>
        </Card>
      )}

      {data.balance && (
        <Balance
          data={data}
          currency={store.currency}
          act={act.mutate}
          busy={act.isPending}
          path={path}
        />
      )}
      {!data.balance && data.ad && <AdStatus ad={data.ad} act={act.mutate} busy={act.isPending} />}
    </div>
  )
}

/* ------------------------------------------------------------------------ publicar */

/** La publicación que el panel creó en una red y lo último que se supo de ella. */
interface KnownPost {
  id: string
  key: string
  state: PostState
}

/**
 * Cómo está esa publicación: lo que respondió el servidor la última vez, salvo una «En duda» que la
 * persona ya resolvió en la lista (entonces manda la lista).
 */
function stateOfKnown(known: KnownPost | undefined, posts: Post[]): PostState | undefined {
  if (!known) return undefined
  const row = posts.find((p) => p.id === known.id)
  return known.state === "unknown" && row && row.state !== "unknown" ? row.state : known.state
}

export function PublishPanel({
  data,
  storeName,
  path,
  busy,
  onDone,
  onChange,
}: {
  data: MetaView
  storeName: string
  path: string
  busy: boolean
  onDone: () => void
  /** Algo cambió en Meta aunque no terminó todo: la lista de publicaciones se vuelve a leer. */
  onChange: () => void
}) {
  const can = data.availability
  const [scheduling, setScheduling] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // Qué botón se pulsó: «Publicar ahora» o «Programar». Las dos salen por el mismo formulario.
  const intent = useRef<"now" | "schedule">("now")
  // La publicación que este panel creó en cada red y lo último que se supo de ella: un reintento solo
  // manda las que faltan y reutiliza el borrador. Lo que la persona resuelve en la lista (una «En duda»)
  // se lee de `data.posts`, que es del servidor.
  const [known, setKnown] = useState<Partial<Record<Network, KnownPost>>>({})
  const latest = useRef({ known, posts: data.posts })
  latest.current = { known, posts: data.posts }
  const form = useAppForm({
    defaultValues: {
      facebook: can.facebookPublish,
      instagram: can.instagramPublish,
      photoIds: data.draft.photos.slice(0, 3).map((p) => p.id),
      text: data.draft.text,
      link: data.draft.link ?? "",
      atDay: "",
      atTime: "",
    },
    validators: {
      onSubmit: ({ value }) => {
        const fields: Record<string, string> = {}
        const networks = chosenOf(value)
        if (networks.length === 0) fields.facebook = "Elige dónde publicar."
        if (!value.text.trim()) fields.text = "Escribe el texto de la publicación."
        if (networks.includes("instagram") && value.photoIds.length === 0)
          fields.photoIds = "Instagram pide al menos una foto."
        if (intent.current === "now" && !data.draft.link)
          fields.link = "Guarda primero el enlace de tu tienda en Tu marca."
        if (intent.current === "schedule") {
          if (!value.atDay) fields.atDay = "Elige el día."
          if (!value.atTime) fields.atTime = "Elige la hora."
        }
        return Object.keys(fields).length > 0 ? { fields } : undefined
      },
    },
    onSubmit: async ({ value }) => {
      const when =
        intent.current === "schedule"
          ? new Date(`${value.atDay}T${value.atTime}`).toISOString()
          : null
      const next = { ...latest.current.known }
      const failures: string[] = []
      const doubtful: Network[] = []
      for (const network of chosenOf(value)) {
        const before = next[network]
        const was = stateOfKnown(before, latest.current.posts)
        // Lo que ya salió (o quedó en duda) no se vuelve a mandar: el panel lo dice.
        if (was === "published" || was === "scheduled" || was === "unknown" || was === "sending")
          continue
        let sent = false
        try {
          const key = JSON.stringify([value.text, value.photoIds, when])
          let made = before && before.key === key ? { ...before, state: was ?? before.state } : null
          if (!made) {
            const response = await api<{ post: { id: string; state: PostState } }>(
              `${path}/posts`,
              {
                method: "POST",
                body: { network, text: value.text, photoIds: value.photoIds, scheduledAt: when },
              },
            )
            made = { id: response.post.id, key, state: response.post.state }
          }
          next[network] = made
          if (when) {
            if (made.state !== "scheduled")
              failures.push(`${NETWORK[network]}: no quedó programada.`)
            continue
          }
          sent = true
          const response = await api<{ post: { state: PostState; error: string | null } }>(
            `${path}/posts/${made.id}/publish`,
            { method: "POST" },
          )
          next[network] = { ...made, state: response.post.state }
          // El servidor responde 200 aunque Meta no la haya publicado: manda lo que dice `state`.
          if (response.post.state === "failed" || response.post.state === "draft")
            failures.push(
              `${NETWORK[network]}: ${response.post.error ?? "No salió. Prueba de nuevo."}`,
            )
          else if (response.post.state !== "published") doubtful.push(network)
        } catch (error) {
          const made = next[network]
          // Sin saber si Meta la recibió, no se vuelve a mandar: se mira en la lista («En duda»).
          if (sent && made && isUnconfirmedSubmit(error)) {
            next[network] = { ...made, state: "unknown" }
            doubtful.push(network)
          } else failures.push(`${NETWORK[network]}: ${submitErrorMessage(error)}`)
        }
      }
      setKnown(next)
      if (failures.length > 0 || doubtful.length > 0) onChange()
      if (failures.length > 0) throw new Error(failures.join(" "))
      const unclear = (Object.keys(next) as Network[]).filter(
        (n) => stateOfKnown(next[n], latest.current.posts) === "unknown",
      )
      toast.success(
        unclear.length > 0
          ? `Listo, menos ${unclear.map((n) => NETWORK[n]).join(" y ")}: quedó en duda. Míralo en la lista de publicaciones.`
          : when
            ? "Publicación programada."
            : "Listo: se envió a Meta.",
      )
      onDone()
    },
  })
  const chosenOf = (value: { facebook: boolean; instagram: boolean }): Network[] =>
    (["facebook", "instagram"] as const).filter(
      (n) => value[n] && (n === "facebook" ? can.facebookPublish : can.instagramPublish),
    )
  const values = useStore(form.store, (state) => state.values)
  const sending = useStore(form.store, (state) => state.isSubmitting)
  const error = useFormSubmitError(form)
  const chosen = chosenOf(values)
  const photo = data.draft.photos.find((p) => p.id === values.photoIds[0])?.url ?? null
  const run = (next: "now" | "schedule") => {
    intent.current = next
    void submitForm(form, { root: root.current })
  }
  return (
    <div ref={root} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card title="Dónde">
          {(["facebook", "instagram"] as const).map((n) => {
            const allowed = n === "facebook" ? can.facebookPublish : can.instagramPublish
            return (
              <form.AppField key={n} name={n}>
                {(field) => (
                  <field.CheckboxField
                    disabled={!allowed}
                    className="min-h-11 items-center"
                    label={
                      <>
                        <b>{NETWORK[n]}</b>
                        {!allowed && (
                          <span className="text-sm text-muted-foreground"> · falta el permiso</span>
                        )}
                      </>
                    }
                  />
                )}
              </form.AppField>
            )
          })}
        </Card>
        <Card title="Fotos">
          {data.draft.photos.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Los productos de la promoción no tienen fotos. Instagram pide al menos una.
            </p>
          ) : (
            <form.AppField name="photoIds">
              {(field) => (
                <field.Group legend={<span className="sr-only">Fotos</span>}>
                  {() => (
                    <ul className="flex flex-wrap gap-2">
                      {data.draft.photos.map((p) => {
                        const on = field.state.value.includes(p.id)
                        return (
                          <li key={p.id}>
                            <button
                              type="button"
                              aria-pressed={on}
                              aria-label={`Foto de ${p.productName}`}
                              onClick={() =>
                                field.handleChange(
                                  on
                                    ? field.state.value.filter((i) => i !== p.id)
                                    : [...field.state.value, p.id].slice(0, 10),
                                )
                              }
                              className="size-20 overflow-hidden rounded-lg border-2 border-transparent aria-pressed:border-primary"
                            >
                              {p.url && (
                                <img src={p.url} alt="" className="size-full object-cover" />
                              )}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </field.Group>
              )}
            </form.AppField>
          )}
          <p className="text-sm text-muted-foreground">
            Las del producto. Sale la primera foto que elijas.
          </p>
        </Card>
        <Card title="Texto">
          <form.AppField name="text">
            {(field) => (
              <field.TextareaField
                label="Texto de la publicación"
                hideLabel
                rows={5}
                maxLength={2000}
              />
            )}
          </form.AppField>
          <p className="text-sm text-muted-foreground">
            Lo arma gestorIA con los datos de la promoción: precio, hasta cuándo y unidades. Puedes
            cambiarlo. Si cambias el precio de la promoción después, lo publicado no cambia solo.
          </p>
        </Card>
        <Card title="El link">
          <form.AppField name="link">
            {(field) => (
              <field.Control label="El link" hideLabel>
                {(control) => (
                  <p
                    id={control.id}
                    aria-describedby={control.describedBy}
                    className="rounded-md border bg-muted px-3 py-2 font-mono text-sm break-all"
                  >
                    {data.draft.link ?? "Guarda primero el enlace de tu tienda en Tu marca."}
                  </p>
                )}
              </field.Control>
            )}
          </form.AppField>
          <p className="text-sm text-muted-foreground">
            Lleva a la promoción en tu vitrina. Con él gestorIA cuenta quién entró, escribió y
            compró. En Instagram los links del texto no se pueden tocar: ahí el texto dice «link en
            el perfil».
          </p>
          <Pending>Instagram: links en el texto de una publicación</Pending>
        </Card>
      </div>
      <div className="space-y-4">
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            className="min-h-11"
            type="button"
            variant="outline"
            disabled={sending || busy}
            onClick={() => setScheduling(!scheduling)}
          >
            Programar…
          </Button>
          <Button
            className="min-h-11"
            type="button"
            disabled={sending || busy}
            onClick={() => run("now")}
          >
            {sending && intent.current === "now" ? "Enviando…" : "Publicar ahora"}
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {(["facebook", "instagram"] as const).map((n) => {
          const state = stateOfKnown(known[n], data.posts)
          const note =
            state === "published"
              ? `Ya salió en ${NETWORK[n]}: no se vuelve a enviar.`
              : state === "scheduled"
                ? `Ya está programada en ${NETWORK[n]}: no se vuelve a enviar.`
                : state === "unknown" || state === "sending"
                  ? `${NETWORK[n]} está en duda: míralo en la lista de publicaciones y dinos si salió.`
                  : null
          return note ? (
            <p key={n} role="status" className="text-sm text-muted-foreground">
              {note}
            </p>
          ) : null
        })}
        {scheduling && (
          <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-3">
            <div className="flex gap-2 text-sm">
              <form.AppField name="atDay">
                {(field) => (
                  <field.Control label="Cuándo: día">
                    {(control) => (
                      <DatePickerButton
                        aria-label="Día de la publicación"
                        id={control.id}
                        aria-invalid={control.invalid || undefined}
                        aria-describedby={control.describedBy}
                        value={field.state.value}
                        onChange={(day) => field.handleChange(day)}
                      />
                    )}
                  </field.Control>
                )}
              </form.AppField>
              <form.AppField name="atTime">
                {(field) => (
                  <field.Control label="Hora">
                    {(control) => (
                      <TimeSelect
                        aria-label="Hora de la publicación"
                        id={control.id}
                        invalid={control.invalid}
                        aria-describedby={control.describedBy}
                        value={field.state.value}
                        onChange={(time) => field.handleChange(time)}
                      />
                    )}
                  </field.Control>
                )}
              </form.AppField>
            </div>
            <Button
              className="min-h-11"
              type="button"
              disabled={sending}
              onClick={() => run("schedule")}
            >
              Programar
            </Button>
          </div>
        )}
        {chosen.map((n) => (
          <div key={n} className="space-y-1">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {NETWORK[n]}
            </p>
            <Preview
              network={n}
              name={storeName}
              text={values.text}
              photo={photo}
              link={data.draft.link}
            />
          </div>
        ))}
        <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          Esto es una publicación normal de la página: no cuesta. Para pagar por más alcance está
          «Crear un anuncio».
        </p>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------------ las publicaciones */

function PostsTable({
  data,
  act,
  busy,
  timeZone,
}: {
  data: MetaView
  act: (v: { url: string; method?: string; body?: unknown }) => void
  busy: boolean
  timeZone: string
}) {
  const when = (iso: string | null) =>
    iso
      ? new Intl.DateTimeFormat("es", {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
          timeZone,
        }).format(new Date(iso))
      : "—"
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-sm">
          <thead className="text-left text-xs text-muted-foreground uppercase">
            <tr>
              <th className="py-2 pr-3">Dónde</th>
              <th className="pr-3">Cuándo</th>
              <th className="pr-3">La vieron</th>
              <th className="pr-3">Reacciones</th>
              <th className="pr-3">Entraron</th>
              <th className="pr-3">Compraron</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.posts.map((p) => (
              <tr key={p.id} className="border-t align-top">
                <td className="py-2 pr-3 font-medium">
                  {p.permalink ? (
                    <a href={p.permalink} target="_blank" rel="noreferrer" className="underline">
                      {NETWORK[p.network]} ↗
                    </a>
                  ) : (
                    NETWORK[p.network]
                  )}
                  <span className="block text-xs font-normal text-muted-foreground">
                    {POST_STATE[p.state]}
                    {p.demo ? " · demo, números de ejemplo" : ""}
                  </span>
                </td>
                <td className="pr-3">{when(p.publishedAt ?? p.scheduledAt)}</td>
                <td className="pr-3 tabular-nums">
                  {p.insights?.views === undefined ? "—" : nf.format(p.insights.views)}
                </td>
                <td className="pr-3 tabular-nums">
                  {p.insights?.reactions === undefined ? "—" : nf.format(p.insights.reactions)}
                </td>
                <td className="pr-3 tabular-nums">
                  {p.stats && p.stats.entered !== null ? nf.format(p.stats.entered) : "—"}
                </td>
                <td className="pr-3 tabular-nums">{p.stats ? nf.format(p.stats.bought) : "—"}</td>
                <td className="text-right">
                  {["draft", "scheduled", "failed"].includes(p.state) && (
                    <span className="flex flex-wrap justify-end gap-1">
                      {p.state !== "scheduled" && (
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => act({ url: `/posts/${p.id}/publish` })}
                        >
                          Publicar
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => act({ url: `/posts/${p.id}`, method: "DELETE" })}
                      >
                        {p.state === "scheduled" ? "Cancelar" : "Quitar"}
                      </Button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {[...new Set(data.posts.filter((p) => p.stats?.entered === null).map((p) => p.network))].map(
        (network) => (
          <p key={network} className="text-sm text-muted-foreground">
            Entraron{" "}
            {nf.format(data.posts.find((p) => p.network === network)?.stats?.enteredByNetwork ?? 0)}{" "}
            desde {NETWORK[network]} en total: hay más de una publicación en esa red y las entradas
            no se reparten entre ellas.
          </p>
        ),
      )}
      {data.posts
        .filter((p) => p.state === "failed" && p.error)
        .map((p) => (
          <p key={p.id} role="alert" className="text-sm text-destructive">
            {NETWORK[p.network]}: {p.error}
          </p>
        ))}
      {data.posts
        .filter((p) => p.state === "unknown")
        .map((p) => (
          <div
            key={p.id}
            role="alert"
            className="rounded-xl border border-warning/50 bg-warning-soft p-3"
          >
            <p className="font-semibold">No sabemos si se publicó en {NETWORK[p.network]}</p>
            <p className="text-sm">
              {NETWORK[p.network]} no respondió a tiempo. No lo intentamos de nuevo para no
              publicarla dos veces. Mira tu {NETWORK[p.network]} y dinos.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy}
                onClick={() => act({ url: `/posts/${p.id}/resolve`, body: { published: true } })}
              >
                Sí se publicó
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => act({ url: `/posts/${p.id}/resolve`, body: { published: false } })}
              >
                No está: publicar otra vez
              </Button>
            </div>
          </div>
        ))}
    </div>
  )
}

/* ------------------------------------------------------------------------ crear un anuncio */

function dayStart(day: string) {
  return new Date(`${day}T00:00:00`)
}
function dayEnd(day: string) {
  return new Date(`${day}T23:59:59`)
}

export function AdPanel({
  data,
  storeName,
  currency,
  path,
  onDone,
  onChange,
}: {
  data: MetaView
  storeName: string
  currency: string
  path: string
  onDone: () => void
  /** Algo cambió en Meta aunque no terminó todo: se vuelve a leer el anuncio. */
  onChange: () => void
}) {
  const published = data.posts.filter((p) => p.state === "published")
  const today = new Date().toISOString().slice(0, 10)
  const last = data.promotion.endsAt.slice(0, 10)
  const root = useRef<HTMLDivElement>(null)
  // «Guardar sin enviar» o «Enviar a Meta»: las dos salen por el mismo formulario.
  const intent = useRef<"save" | "submit">("submit")
  // El anuncio ya creado con estos datos: si el envío a Meta falla, reintentar no crea otro.
  const created = useRef<{ key: string; adId: string; unsure: boolean } | null>(null)
  const form = useAppForm({
    defaultValues: {
      postId: published[0]?.id ?? "",
      goal: "traffic" as "traffic" | "whatsapp",
      budget: "",
      from: today,
      to: last < today ? today : last,
      ageMin: "18",
      ageMax: "65",
      gender: "all" as "all" | "men" | "women",
    },
    validators: {
      onSubmit: ({ value }) => {
        const fields: Record<string, string> = {}
        if (!published.some((p) => p.id === value.postId))
          fields.postId = "Elige la publicación que se anuncia."
        const budget = readMoney(value.budget, currency)
        if (budget === null)
          fields.budget = "Escribe cuánto quieres gastar en total, por ejemplo 60.00."
        else if (budget <= 0) fields.budget = "El presupuesto tiene que ser mayor que cero."
        if (!value.from) fields.from = "Elige el día en que empieza."
        if (!value.to) fields.to = "Elige el día en que termina."
        else if (value.from && value.from > value.to)
          fields.to = "«Hasta» no puede ser antes de «Desde»."
        const min = readAge(value.ageMin)
        const max = readAge(value.ageMax)
        if (min === null) fields.ageMin = "Escribe la edad con números, de 18 a 65."
        if (max === null) fields.ageMax = "Escribe la edad con números, de 18 a 65."
        if (min !== null && max !== null && min > max)
          fields.ageMax = "La edad final no puede ser menor que la inicial."
        return Object.keys(fields).length > 0 ? { fields } : undefined
      },
    },
    onSubmit: async ({ value }) => {
      const key = JSON.stringify(value)
      if (created.current?.key !== key) {
        const start = dayStart(value.from)
        const made = await api<{ ad: { id: string } }>(`${path}/ads`, {
          method: "POST",
          body: {
            postId: value.postId,
            goal: value.goal,
            budgetCents: readMoney(value.budget, currency),
            // Si empieza hoy, empieza ahora; el fin es el final del último día.
            startsAt: (start.getTime() < Date.now() ? new Date() : start).toISOString(),
            endsAt: dayEnd(value.to).toISOString(),
            audience: {
              ageMin: readAge(value.ageMin),
              ageMax: readAge(value.ageMax),
              gender: value.gender,
            },
          },
        })
        created.current = { key, adId: made.ad.id, unsure: false }
      }
      const ad = created.current
      if (intent.current === "submit") {
        // Es dinero en Meta: si no se sabe si lo recibió, no se manda otra vez a ciegas. Cuando la
        // persona lo resuelve (el anuncio ya no está «En duda»), se puede volver a enviar.
        const resolved = data.ad?.id === ad.adId && data.ad.state !== "unknown"
        if (ad.unsure && !resolved)
          throw new Error(
            "No sabemos si Meta recibió el anuncio. Mira su estado abajo antes de volver a enviarlo.",
          )
        ad.unsure = false
        let sent: { ad: { state: AdState; error: string | null } }
        try {
          sent = await api(`${path}/ads/${ad.adId}/submit`, { method: "POST" })
        } catch (error) {
          if (isUnconfirmedSubmit(error) || (error as { code?: string }).code === "AD_UNKNOWN")
            ad.unsure = true
          onChange()
          throw error
        }
        // El servidor responde 200 aunque Meta no lo haya creado: manda lo que dice `state`.
        if (sent.ad.state === "unknown") {
          ad.unsure = true
          onChange()
          throw new Error(
            sent.ad.error ??
              "Meta no respondió. No lo enviamos de nuevo solo: míralo en tu cuenta de anuncios.",
          )
        }
        if (sent.ad.state !== "in_review" && sent.ad.state !== "active") {
          onChange()
          throw new Error(
            sent.ad.error ?? "Meta no aceptó el anuncio. Revisa los datos y prueba de nuevo.",
          )
        }
      }
      toast.success(
        intent.current === "submit"
          ? "Enviado a Meta: lo revisan antes de mostrarlo."
          : "Anuncio guardado.",
      )
      onDone()
    },
  })
  const values = useStore(form.store, (state) => state.values)
  const sending = useStore(form.store, (state) => state.isSubmitting)
  const error = useFormSubmitError(form)
  const { postId, goal, budget, from, to } = values
  const post = published.find((p) => p.id === postId)
  const cents = readMoney(budget, currency)
  const days = Math.max(
    1,
    Math.round((dayEnd(to || today).getTime() - dayStart(from || today).getTime()) / 86_400_000),
  )
  const valid = Boolean(post && cents && cents > 0 && from && to && from <= to)
  const run = (next: "save" | "submit") => {
    intent.current = next
    void submitForm(form, {
      root: root.current,
      fieldMap: {
        "audience.ageMin": "ageMin",
        "audience.ageMax": "ageMax",
        budgetCents: "budget",
        startsAt: "from",
        endsAt: "to",
      },
    })
  }
  return (
    <div ref={root} className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            className="min-h-11"
            type="button"
            variant="outline"
            disabled={sending}
            onClick={() => run("save")}
          >
            Guardar sin enviar
          </Button>
          <Button
            className="min-h-11"
            type="button"
            disabled={sending}
            onClick={() => run("submit")}
          >
            {sending && intent.current === "submit" ? "Enviando…" : "Enviar a Meta"}
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Card title="Tu cuenta de anuncios">
          <p className="font-medium">{data.availability.adAccountId}</p>
          <p className="text-sm text-muted-foreground">
            Es tu cuenta de Meta. Meta te cobra a ti, con el medio de pago que tienes allá. gestorIA
            no cobra, no recibe ni adelanta ese dinero.
          </p>
        </Card>
        <Card title="Qué se anuncia">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
              <label>
                <input
                  type="radio"
                  name="ad-source"
                  className="mr-2"
                  checked
                  readOnly
                  aria-describedby="ad-source-help"
                />
                <b>La publicación que ya hiciste</b>
              </label>
              <span id="ad-source-help" className="block text-sm text-muted-foreground">
                Con su foto y su texto
              </span>
              {published.length > 1 && (
                <form.AppField name="postId">
                  {(field) => (
                    <field.SelectField
                      label="Publicación"
                      hideLabel
                      className="mt-2"
                      options={published.map((p) => ({ value: p.id, label: NETWORK[p.network] }))}
                    />
                  )}
                </form.AppField>
              )}
            </div>
            <div className="rounded-lg border border-dashed p-3 text-muted-foreground">
              <b>Una nueva, solo para el anuncio</b>
              <span className="block text-sm">Con otra foto u otro texto. Todavía no está.</span>
            </div>
          </div>
        </Card>
        <Card title="Qué quieres lograr">
          <form.AppField name="goal">
            {(field) => (
              <field.Group legend={<span className="sr-only">Qué quieres lograr</span>}>
                {() => (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(
                      [
                        [
                          "traffic",
                          "Que entren a tu vitrina",
                          "Al tocar el anuncio llegan a la promoción, con su link.",
                        ],
                        [
                          "whatsapp",
                          "Que te escriban por WhatsApp",
                          "Al tocarlo se abre el chat con Sofi. Meta avisa de qué anuncio vino cada chat.",
                        ],
                      ] as const
                    ).map(([value, title, help]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={goal === value}
                        onClick={() => field.handleChange(value)}
                        className="rounded-lg border p-3 text-left aria-pressed:border-primary aria-pressed:bg-primary-soft"
                      >
                        <b>{title}</b>
                        <span className="block text-sm text-muted-foreground">{help}</span>
                      </button>
                    ))}
                  </div>
                )}
              </field.Group>
            )}
          </form.AppField>
        </Card>
        <Card title="Cuánto y qué días">
          <div className="flex flex-wrap gap-3">
            <form.AppField name="budget">
              {(field) => (
                <field.Control
                  label="Presupuesto total"
                  id="promotion-meta-field-2"
                  className="w-auto text-sm"
                >
                  {(control) => (
                    <MoneyInput
                      control={{
                        ...control,
                        props: {
                          ...control.props,
                          "aria-describedby": [control.describedBy, "ad-budget-help"]
                            .filter(Boolean)
                            .join(" "),
                        },
                      }}
                      currency={currency}
                      placeholder="60.00"
                      value={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
            <form.AppField name="from">
              {(field) => (
                <field.Control label="Desde" className="w-auto text-sm">
                  {(control) => (
                    <DatePickerButton
                      aria-label="Desde"
                      id={control.id}
                      aria-invalid={control.invalid || undefined}
                      aria-describedby={control.describedBy}
                      value={field.state.value}
                      min={today}
                      max={last}
                      onChange={(day) => field.handleChange(day)}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
            <form.AppField name="to">
              {(field) => (
                <field.Control label="Hasta" className="w-auto text-sm">
                  {(control) => (
                    <DatePickerButton
                      aria-label="Hasta"
                      id={control.id}
                      aria-invalid={control.invalid || undefined}
                      aria-describedby={control.describedBy}
                      value={field.state.value}
                      min={from}
                      max={last}
                      onChange={(day) => field.handleChange(day)}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
          </div>
          <p id="ad-budget-help" className="text-sm text-muted-foreground">
            {cents && valid
              ? `Meta reparte ${money(cents, currency)} en esos ${days} días y no gasta más que eso. `
              : "Escribe cuánto quieres gastar en total. "}
            Va en la moneda de tu cuenta de anuncios. El anuncio nunca dura más que la promoción.
          </p>
          <Pending>Meta: presupuesto mínimo según la moneda de la cuenta</Pending>
        </Card>
        <Card title="A quién se muestra">
          <div className="flex flex-wrap items-start gap-3">
            <p className="text-sm">
              <b>Dónde</b>
              <span className="block text-muted-foreground">Todo el país de tu tienda</span>
            </p>
            <form.AppField name="ageMin">
              {(field) => (
                <field.TextField
                  id="promotion-meta-field-5"
                  label="Edad desde"
                  inputMode="numeric"
                  inputClassName="w-24"
                  className="w-auto text-sm"
                />
              )}
            </form.AppField>
            <form.AppField name="ageMax">
              {(field) => (
                <field.TextField
                  id="promotion-meta-field-6"
                  label="hasta"
                  inputMode="numeric"
                  inputClassName="w-24"
                  className="w-auto text-sm"
                />
              )}
            </form.AppField>
          </div>
          <form.AppField name="gender">
            {(field) => (
              <field.Group legend={<span className="sr-only">Quiénes</span>}>
                {() => (
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ["all", "Todas las personas"],
                        ["women", "Mujeres"],
                        ["men", "Hombres"],
                      ] as const
                    ).map(([value, label]) => (
                      <Button
                        key={value}
                        type="button"
                        size="sm"
                        variant={field.state.value === value ? "default" : "outline"}
                        aria-pressed={field.state.value === value}
                        onClick={() => field.handleChange(value)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                )}
              </field.Group>
            )}
          </form.AppField>
          <p className="text-sm text-muted-foreground">Solo esto. Lo demás lo afina Meta.</p>
          <Pending>Meta: elegir una ciudad o región pide su clave de lugar</Pending>
        </Card>
      </div>
      <div className="space-y-4">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Así se verá
        </p>
        <Preview
          network={post?.network ?? "facebook"}
          name={storeName}
          text={post?.text ?? data.draft.text}
          photo={data.draft.photos.find((p) => p.url)?.url ?? null}
          link={data.draft.link}
          ad
        />
        <Card title="Antes de enviar">
          <ul className="space-y-2 text-sm">
            <li>✓ Meta revisa el anuncio antes de mostrarlo. Puede tardar o rechazarlo.</li>
            <li>✓ Lo pausas cuando quieras, desde aquí.</li>
            <li>✓ Si la promoción termina o se acaban sus unidades, gestorIA lo pausa solo.</li>
            <li>✓ Lo gastado lo cobra Meta en tu cuenta de anuncios.</li>
          </ul>
        </Card>
      </div>
    </div>
  )
}

/** Una edad de Meta: entero de 18 a 65 (lo mismo que acepta el servidor); null si no se lee. */
function readAge(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null
  const age = Number(text)
  return age >= 18 && age <= 65 ? age : null
}

/* ------------------------------------------------------------------------ el anuncio y su balance */

function AdStatus({
  ad,
  act,
  busy,
}: {
  ad: Ad
  act: (v: { url: string; method?: string; body?: unknown }) => void
  busy: boolean
}) {
  const st = AD_STATE[ad.state]
  return (
    <Card
      title="Anuncio"
      aside={
        <div className="flex items-center gap-2">
          <Badge variant={st.tone}>{st.label}</Badge>
          {ad.demo && <Badge variant="outline">Demo · números de ejemplo</Badge>}
          {["active", "in_review"].includes(ad.state) && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => act({ url: `/ads/${ad.id}/toggle`, body: { action: "pause" } })}
            >
              Pausar
            </Button>
          )}
          {ad.state === "paused" && ad.adAccountId && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => act({ url: `/ads/${ad.id}/toggle`, body: { action: "resume" } })}
            >
              Volver a encender
            </Button>
          )}
          {ad.state === "draft" && (
            <Button size="sm" disabled={busy} onClick={() => act({ url: `/ads/${ad.id}/submit` })}>
              Enviar a Meta
            </Button>
          )}
        </div>
      }
    >
      {ad.state === "in_review" && (
        <p className="text-sm">En revisión: Meta todavía no lo muestra. No gasta.</p>
      )}
      {ad.state === "rejected" && (
        <p role="alert" className="text-sm">
          Rechazado: {ad.error ?? "Meta no lo aprobó."} Corrígelo y envíalo otra vez. No gastó.
        </p>
      )}
      {ad.state === "paused" && ad.pausedReason && (
        <p className="text-sm">
          {PAUSED_WORDS[ad.pausedReason] ?? "Está pausado."} Deja de gastar y el balance queda con
          lo que hubo.
        </p>
      )}
      {ad.state === "ended" && (
        <p className="text-sm">Terminado: dejó de gastar. El balance queda con lo que hubo.</p>
      )}
      {ad.state === "unknown" && (
        <div role="alert" className="rounded-xl border border-warning/50 bg-warning-soft p-3">
          <p className="font-semibold">No sabemos si se creó</p>
          <p className="text-sm">
            Meta no respondió. No se envía de nuevo solo: míralo en tu cuenta de anuncios y dinos si
            está.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => act({ url: `/ads/${ad.id}/resolve`, body: { exists: true } })}
            >
              Sí está
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => act({ url: `/ads/${ad.id}/resolve`, body: { exists: false } })}
            >
              No está: enviar otra vez
            </Button>
          </div>
        </div>
      )}
    </Card>
  )
}

function Balance({
  data,
  currency,
  act,
  busy,
  path,
}: {
  data: MetaView
  currency: string
  act: (v: { url: string; method?: string; body?: unknown }) => void
  busy: boolean
  path: string
}) {
  const b = data.balance!
  const ad = data.ad
  const ab = b.ad
  const days = useQuery({
    queryKey: ["promotion-meta-days", path, ad?.id],
    enabled: Boolean(
      ad?.id &&
        !ad.demo &&
        ad.adAccountId &&
        ["active", "paused", "ended", "in_review"].includes(ad.state),
    ),
    queryFn: () =>
      api<{
        days: {
          day: string
          spendCents: number
          currency: string
          impressions: number | null
          clicks: number | null
        }[]
      }>(`${path}/ads/${ad!.id}/days`),
    retry: false,
  })
  const sameCurrency = ab?.spendCurrency === currency
  return (
    <div className="space-y-4">
      <Card title="Cómo va la promoción">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile
            label="La vieron"
            from="Meta"
            value={b.viewed === null ? "—" : nf.format(b.viewed)}
            note="Veces que salió en tus publicaciones"
          />
          <Tile
            label="Entraron"
            from="gestorIA"
            value={nf.format(b.entered)}
            note="Abrieron el link de la promoción"
          />
          <Tile
            label="Escribieron"
            from="gestorIA"
            value={nf.format(b.wrote)}
            note="Conversaciones que empezaron ahí"
          />
          <Tile
            label="Compraron"
            from="gestorIA"
            value={nf.format(b.bought)}
            note={`Pedidos pagados · ${money(b.soldCents, currency)}`}
          />
        </div>
      </Card>
      {ad && <AdStatus ad={ad} act={act} busy={busy} />}
      {ad && ab && (
        <>
          {ab.perUnitCents !== null && ab.spendCents ? (
            <section className="rounded-xl border border-success/40 bg-success-soft p-4 text-success">
              <p className="text-sm">Resultado</p>
              <p className="text-2xl font-bold">
                Vendiste {money(ab.perUnitCents, currency)} por cada{" "}
                {money(oneOf(currency), currency)} de anuncio
              </p>
              <p className="text-sm">
                {money(ab.soldCents, currency)} vendidos con el anuncio, entre{" "}
                {money(ab.spendCents, currency)} gastados.
              </p>
              {ab.left && (
                <p className="mt-2 text-sm">
                  <b>Te quedaron {money(ab.left.leftCents, currency)}</b> ={" "}
                  {money(ab.soldCents, currency)} vendidos − {money(ab.left.costCents, currency)} de
                  costo − {money(ab.spendCents, currency)} del anuncio. Sin la comisión del cobro.
                  {ab.left.withoutCost > 0 &&
                    ` Hay ${ab.left.withoutCost} producto(s) sin costo anotado.`}{" "}
                  Solo lo ven el Dueño y el Administrador.
                </p>
              )}
            </section>
          ) : (
            <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
              {ab.spendCents !== null && !sameCurrency
                ? `El gasto viene en ${ab.spendCurrency}, no en la moneda de tu tienda: no se calcula cuánto vendiste por cada sol de anuncio.`
                : "Cuando Meta dé el gasto, aquí sale cuánto vendiste por cada sol de anuncio."}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Tile
              label="Gastó"
              from="Meta"
              value={
                ab.spendCents === null || !ab.spendCurrency
                  ? "—"
                  : money(ab.spendCents, ab.spendCurrency)
              }
              note={`De los ${money(ad.budgetCents, ad.currency)} que pusiste`}
            />
            <Tile
              label="Lo vieron"
              from="Meta"
              value={ab.impressions === null ? "—" : nf.format(ab.impressions)}
              note="Veces que salió el anuncio"
            />
            <Tile
              label="Lo tocaron"
              from="Meta"
              value={ab.clicks === null ? "—" : nf.format(ab.clicks)}
              note="Tocaron el anuncio"
            />
            <Tile
              label="Escribieron"
              from="gestorIA"
              value={nf.format(ab.wrote)}
              note="Chats que empezaron por el anuncio"
            />
            <Tile
              label="Compraron"
              from="gestorIA"
              value={nf.format(ab.bought)}
              note="Pedidos pagados del anuncio y su publicación mientras estuvo encendido"
            />
            <Tile
              label="Vendió"
              from="gestorIA"
              value={money(ab.soldCents, currency)}
              note="Lo cobrado de esos pedidos"
            />
          </div>
          {days.data && days.data.days.length > 0 && (
            <Card title="Cómo va, día por día">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[28rem] text-sm">
                  <thead className="text-left text-xs text-muted-foreground uppercase">
                    <tr>
                      <th className="py-2 pr-3">Día</th>
                      <th className="pr-3">Gastó</th>
                      <th className="pr-3">Lo vieron</th>
                      <th>Lo tocaron</th>
                    </tr>
                  </thead>
                  <tbody>
                    {days.data.days.map((d) => (
                      <tr key={d.day} className="border-t">
                        <td className="py-2 pr-3 font-medium">{d.day}</td>
                        <td className="pr-3 tabular-nums">{money(d.spendCents, d.currency)}</td>
                        <td className="pr-3 tabular-nums">
                          {d.impressions === null ? "—" : nf.format(d.impressions)}
                        </td>
                        <td className="tabular-nums">
                          {d.clicks === null ? "—" : nf.format(d.clicks)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          <p className="text-sm text-muted-foreground">
            Lo de Meta puede llegar con atraso y corregirse después. Lo de gestorIA sale de tus
            pedidos pagados.
          </p>
          <Pending>Meta: cada cuánto se actualiza el gasto y en qué moneda llega</Pending>
        </>
      )}
    </div>
  )
}
