import { Button, Input, toast } from "@odentia/ui"
import { DetailDrawer, ErrorState, LoadingState, submitErrorMessage } from "@odentia/ui-patterns"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { type ReactNode, type Ref, useRef, useState } from "react"
import { CULQI_KEY, type CulqiMethod, culqiMethodsLine } from "./culqi"
import { UseGatewayDrawer } from "./gateway-switch"
import { IZIPAY_KEY, type IzipayMethod, izipayMethodsLine } from "./izipay"
import { api } from "./lib/api"
import {
  GATEWAY_COVERAGE,
  GATEWAY_NAMES,
  GATEWAY_OFFERS,
  GATEWAYS_KEY,
  type GatewayProvider,
  type GatewayRow,
  type GatewaysStatus,
  gatewayShown,
  gatewayState,
  type IntegrationState,
  integrationAction,
} from "./lib/integrations"
import type { LinkStatus } from "./lib/payment-methods"
import { money } from "./lib/store"
import { trialCents } from "./mercado-pago"
import { TaxIntegrationRow } from "./tax-settings"
import { NIUBIZ_KEY, NIUBIZ_METHODS_LINE } from "./niubiz"
import { StoreHeader, useStoreContext } from "./stores"
import type { WhatsAppStatus } from "./whatsapp"

type ChatChannel = "instagram" | "messenger"

const CHAT_NAMES: Record<ChatChannel, string> = { instagram: "Instagram", messenger: "Messenger" }

const GATEWAY_PATHS: Record<
  GatewayProvider,
  | "/s/$storeId/settings/integrations/mercado-pago"
  | "/s/$storeId/settings/integrations/culqi"
  | "/s/$storeId/settings/integrations/izipay"
  | "/s/$storeId/settings/integrations/niubiz"
> = {
  mercadopago: "/s/$storeId/settings/integrations/mercado-pago",
  culqi: "/s/$storeId/settings/integrations/culqi",
  izipay: "/s/$storeId/settings/integrations/izipay",
  niubiz: "/s/$storeId/settings/integrations/niubiz",
}

/**
 * Integraciones (lienzo «Cobros sin país»): lo que la tienda ya tiene conectado, en un solo
 * grupo, y «Agregar conexión» para lo que falta. Se cobra en línea con una sola pasarela: la
 * que está en uso es una fila más; las demás salen en «Agregar conexión» y, si ya estaban
 * conectadas, «Cambiar a esta» las pone en uso sin pedir claves. Cobros abre el cajón directo
 * en «Para cobrar en línea» con `?connect=gateway`.
 */
export function IntegrationsPage() {
  const { store } = useStoreContext()
  const storeId = store.id
  const canEdit = store.permissions.includes("settings")
  const search = useSearch({ strict: false }) as { connect?: string }
  const navigate = useNavigate()
  const [adding, setAdding] = useState<"all" | "gateway" | null>(
    canEdit && search.connect === "gateway" ? "gateway" : null,
  )
  const [using, setUsing] = useState<GatewayProvider | null>(null)

  const whatsapp = useQuery({
    queryKey: ["whatsapp", storeId],
    queryFn: () => api<WhatsAppStatus>(`/api/stores/${storeId}/whatsapp`),
  })
  const social = useQuery({
    queryKey: ["social-channels", storeId],
    queryFn: () => api<SocialLine[]>(`/api/stores/${storeId}/social-channels`),
  })
  const gateways = useQuery({
    queryKey: GATEWAYS_KEY(storeId),
    queryFn: () => api<GatewaysStatus>(`/api/stores/${storeId}/payment-gateways`),
  })
  // Solo para saber si se puede conectar (el servidor puede tener la pasarela apagada).
  const mercadoPago = useQuery({
    queryKey: ["link-de-pago", storeId],
    queryFn: () => api<LinkStatus>(`/api/stores/${storeId}/payment-link`),
    enabled: canEdit,
  })
  const culqi = useQuery({
    queryKey: ["culqi", storeId],
    queryFn: () => api<{ available: boolean }>(`/api/stores/${storeId}/payment-gateways/culqi`),
    enabled: canEdit,
  })
  const izipay = useQuery({
    queryKey: IZIPAY_KEY(storeId),
    queryFn: () => api<{ available: boolean }>(`/api/stores/${storeId}/payment-gateways/izipay`),
    enabled: canEdit,
  })
  const niubiz = useQuery({
    queryKey: NIUBIZ_KEY(storeId),
    queryFn: () => api<{ available: boolean }>(`/api/stores/${storeId}/payment-gateways/niubiz`),
    enabled: canEdit,
  })
  const availability: Record<GatewayProvider, boolean> = {
    mercadopago: Boolean(mercadoPago.data?.available),
    culqi: Boolean(culqi.data?.available),
    izipay: Boolean(izipay.data?.available),
    niubiz: Boolean(niubiz.data?.available),
  }

  const closeAdding = () => {
    setAdding(null)
    if (search.connect)
      void navigate({
        to: "/s/$id/settings/integrations",
        params: { id: storeId },
        search: {},
        replace: true,
      })
  }

  const pending = whatsapp.isPending || social.isPending || gateways.isPending
  const failed = (
    [
      ["whatsapp", whatsapp],
      ["social", social],
      ["gateways", gateways],
    ] as const
  ).filter(([, query]) => query.isError)

  const wa = whatsapp.data
  const waState: IntegrationState | null = wa?.connected
    ? "Conectado"
    : wa?.revoked
      ? "Se cayó"
      : null
  const chatLines = (social.data ?? []).filter((line) => line.channel in CHAT_NAMES)
  const shown = gateways.data ? gatewayShown(gateways.data) : undefined
  const shownState = shown ? gatewayState(shown) : null

  const missingChats: ChatMissing[] = []
  if (wa && !waState)
    missingChats.push({
      key: "whatsapp",
      name: "WhatsApp",
      detail:
        wa.pilotAvailable && !wa.available
          ? "Puedes usar la aplicación de Meta de tu tienda."
          : wa.available
            ? "Recibe mensajes y responde desde tu número."
            : "La conexión todavía no está disponible.",
      available: Boolean(wa.available || wa.pilotAvailable),
    })
  if (social.data)
    for (const channel of ["instagram", "messenger"] as const)
      if (!chatLines.some((line) => line.channel === channel))
        missingChats.push({
          key: channel,
          name: CHAT_NAMES[channel],
          detail:
            channel === "instagram"
              ? "Recibe y responde los mensajes de tu Instagram."
              : "Recibe y responde los mensajes de tu página de Facebook.",
          available: true,
        })

  const connectedCount = (waState ? 1 : 0) + chatLines.length + (shown ? 1 : 0)
  const nothing = !pending && failed.length === 0 && connectedCount === 0

  const sections = (
    heading: "h2" | "h3",
    done: () => void,
    gatewayRef?: Ref<HTMLElement>,
    onlyGateways = false,
  ) => (
    <AddSections
      heading={heading}
      storeId={storeId}
      // Desde Cobros («Elegir pasarela»), solo las pasarelas: los chats no se buscan ahí.
      missingChats={onlyGateways ? [] : missingChats}
      shown={shown}
      gateways={gateways.data}
      availability={availability}
      onChosen={(provider) => {
        done()
        setUsing(provider)
      }}
      onChatConnected={() => {
        void social.refetch()
        done()
      }}
      gatewayRef={gatewayRef}
    />
  )

  return (
    <>
      <StoreHeader
        title="Integraciones"
        subtitle="Lo que tienes conectado con tu tienda."
        primary={
          canEdit
            ? {
                label: "Agregar conexión",
                icon: <Plus aria-hidden />,
                onClick: () => setAdding("all"),
              }
            : undefined
        }
      />
      {pending ? (
        <LoadingState message="Consultando tus conexiones…" />
      ) : (
        <>
          {failed.map(([key, query]) => (
            <ErrorState
              key={key}
              className="[&_button]:min-h-11"
              error={query.error}
              onRetry={() => void query.refetch()}
            />
          ))}
          {connectedCount > 0 ? (
            <section
              aria-label={`Conectado · ${connectedCount}`}
              className="overflow-hidden rounded-xl border bg-card"
            >
              <h2 className="px-4 py-3 font-semibold">Conectado · {connectedCount}</h2>
              <ul>
                {waState && wa ? (
                  <li className="border-t px-4 py-3">
                    <IntegrationRow
                      name="WhatsApp"
                      state={waState}
                      detail={wa.connected?.displayNumber}
                      action={
                        <PageButton
                          label={integrationAction(waState)}
                          name="WhatsApp"
                          path="/s/$storeId/settings/integrations/whatsapp"
                          storeId={storeId}
                        />
                      }
                    />
                  </li>
                ) : null}
                {chatLines.map((line) => (
                  <li key={line.channel} className="border-t px-4 py-3">
                    <ChatRow storeId={storeId} line={line} onChange={() => void social.refetch()} />
                  </li>
                ))}
                {shown && shownState ? (
                  <li className="border-t px-4 py-3">
                    <GatewayRowItem
                      gateway={shown}
                      state={shownState}
                      storeId={storeId}
                      currency={store.currency}
                    />
                  </li>
                ) : null}
              </ul>
            </section>
          ) : null}
          {canEdit && store.country === "PE" ? (
            <section
              className="overflow-hidden rounded-xl border bg-card"
              aria-label="Comprobantes"
            >
              <h2 className="bg-muted/30 px-4 py-3 text-xs font-semibold uppercase tracking-wide">
                Comprobantes{" "}
                <span className="ms-1 rounded bg-orange-800 px-1.5 py-0.5 text-[10px] text-white">
                  NUEVO
                </span>
              </h2>
              <TaxIntegrationRow storeId={storeId} />
            </section>
          ) : null}
          {nothing ? (
            <div className="flex flex-col gap-6">
              <p className="text-sm text-muted-foreground">
                Todavía no conectas nada. Empieza por lo que más uses; lo demás puede esperar.
              </p>
              {canEdit ? sections("h2", () => {}) : null}
            </div>
          ) : null}
        </>
      )}
      {adding ? (
        <DetailDrawer
          open
          dock={false}
          size="lg"
          onClose={closeAdding}
          title={
            adding === "gateway"
              ? shown
                ? "Cambiar de pasarela"
                : "Elige tu pasarela"
              : "Agregar conexión"
          }
          description={
            adding === "gateway"
              ? "La empresa que cobra por ti con tarjeta o billetera: el pago queda confirmado solo. Se cobra con una sola."
              : "Lo que gestorIA tiene para conectar."
          }
          closeLabel="Listo"
        >
          {sections("h3", closeAdding, undefined, adding === "gateway")}
        </DetailDrawer>
      ) : null}
      {using ? (
        <UseGatewayDrawer
          storeId={storeId}
          provider={using}
          current={shown?.provider ?? null}
          onClose={() => setUsing(null)}
        />
      ) : null}
    </>
  )
}

interface ChatMissing {
  key: "whatsapp" | ChatChannel
  name: string
  detail: string
  available: boolean
}

/** Las dos secciones de lo que falta conectar: sirven en el cajón y cuando no hay nada conectado. */
function AddSections({
  heading: Heading,
  storeId,
  missingChats,
  shown,
  gateways,
  availability,
  onChosen,
  onChatConnected,
  gatewayRef,
}: {
  heading: "h2" | "h3"
  storeId: string
  missingChats: ChatMissing[]
  shown: GatewayRow | undefined
  gateways: GatewaysStatus | undefined
  availability: Record<GatewayProvider, boolean>
  /** Una pasarela ya conectada que se pone en uso: pide su confirmación. */
  onChosen: (provider: GatewayProvider) => void
  onChatConnected: () => void
  gatewayRef?: Ref<HTMLElement>
}) {
  const [open, setOpen] = useState<ChatChannel | null>(null)
  const sectionId = useRef(`add-${Math.random().toString(36).slice(2, 8)}`).current
  return (
    <div className="flex flex-col gap-6">
      {missingChats.length > 0 ? (
        <section aria-labelledby={`${sectionId}-chats`} className="flex flex-col gap-2">
          <Heading id={`${sectionId}-chats`} className="font-semibold">
            Para conversar con tus clientas
          </Heading>
          <ul className="divide-y rounded-xl border bg-card">
            {missingChats.map((chat) => {
              const channel = chat.key === "whatsapp" ? null : chat.key
              return (
                <li key={chat.key} className="flex flex-col gap-3 px-4 py-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{chat.name}</p>
                      <p className="text-sm text-muted-foreground">{chat.detail}</p>
                    </div>
                    {chat.available ? (
                      channel ? (
                        <Button
                          variant="outline"
                          className="min-h-11 w-full sm:w-auto"
                          aria-expanded={open === channel}
                          aria-label={`${open === channel ? "Cerrar" : "Conectar"} ${chat.name}`}
                          onClick={() => setOpen(open === channel ? null : channel)}
                        >
                          {open === channel ? "Cerrar" : "Conectar"}
                        </Button>
                      ) : (
                        <PageButton
                          label="Conectar"
                          name={chat.name}
                          path="/s/$storeId/settings/integrations/whatsapp"
                          storeId={storeId}
                        />
                      )
                    ) : null}
                  </div>
                  {channel && open === channel ? (
                    <ChatForm
                      storeId={storeId}
                      channel={channel}
                      onDone={() => {
                        setOpen(null)
                        onChatConnected()
                      }}
                    />
                  ) : null}
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}
      <section
        ref={gatewayRef}
        aria-labelledby={`${sectionId}-gateways`}
        className="flex scroll-mt-4 flex-col gap-2"
      >
        <Heading id={`${sectionId}-gateways`} className="font-semibold">
          Para cobrar en línea
        </Heading>
        {shown ? (
          <p className="text-sm text-muted-foreground">
            Ya cobras con {GATEWAY_NAMES[shown.provider]}. Se cobra con una sola: si conectas otra,
            la reemplaza.
          </p>
        ) : null}
        <ul className="divide-y rounded-xl border bg-card">
          {(Object.keys(GATEWAY_NAMES) as GatewayProvider[])
            .filter((provider) => provider !== shown?.provider)
            .map((provider) => {
              const gateway = gateways?.gateways.find((g) => g.provider === provider)
              const name = GATEWAY_NAMES[provider]
              const usable = gateway?.state === "conectada" && gateway.mode === "live"
              const reachable = availability[provider] || Boolean(gateway)
              const label = shown
                ? "Cambiar a esta"
                : gateway
                  ? integrationAction(gatewayState(gateway))
                  : "Conectar"
              return (
                <li
                  key={provider}
                  className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{name}</p>
                    <p className="text-sm text-muted-foreground">{GATEWAY_OFFERS[provider]}</p>
                    <p className="text-sm text-muted-foreground">{GATEWAY_COVERAGE[provider]}</p>
                    {reachable ? null : (
                      <p className="text-sm text-muted-foreground">
                        La conexión todavía no está disponible.
                      </p>
                    )}
                  </div>
                  {reachable ? (
                    usable ? (
                      <Button
                        className="min-h-11 w-full sm:w-auto"
                        aria-label={`${label} ${name}`}
                        onClick={() => onChosen(provider)}
                      >
                        {label}
                      </Button>
                    ) : (
                      <PageButton
                        label={label}
                        name={name}
                        path={GATEWAY_PATHS[provider]}
                        storeId={storeId}
                      />
                    )
                  ) : null}
                </li>
              )
            })}
        </ul>
      </section>
    </div>
  )
}

function GatewayRowItem({
  gateway,
  state,
  storeId,
  currency,
}: {
  gateway: GatewayRow
  state: IntegrationState
  storeId: string
  currency: string
}) {
  const provider = gateway.provider
  // Las formas de pago que Culqi e Izipay tienen encendidas: se leen del estado de su propia pantalla.
  const culqiStatus = useQuery({
    queryKey: CULQI_KEY(storeId),
    queryFn: () =>
      api<{ connection: { methods?: CulqiMethod[] } | null }>(
        `/api/stores/${storeId}/payment-gateways/culqi`,
      ),
    enabled: provider === "culqi",
  })
  const izipayStatus = useQuery({
    queryKey: IZIPAY_KEY(storeId),
    queryFn: () =>
      api<{ connection: { methods?: IzipayMethod[]; merchantCode?: string } | null }>(
        `/api/stores/${storeId}/payment-gateways/izipay`,
      ),
    enabled: provider === "izipay",
  })
  const culqiMethods = culqiStatus.data?.connection?.methods
  const izipayMethods = izipayStatus.data?.connection?.methods
  const charges =
    provider === "culqi"
      ? culqiMethods?.length
        ? culqiMethodsLine(culqiMethods)
        : "Tarjeta y más"
      : provider === "izipay"
        ? izipayMethods?.length
          ? izipayMethodsLine(izipayMethods)
          : "Tarjeta y más"
        : provider === "niubiz"
          ? NIUBIZ_METHODS_LINE
          : GATEWAY_OFFERS.mercadopago
  const detail =
    state === "Falta un paso"
      ? `Modo prueba · falta probar con ${money(trialCents(currency), currency)}`
      : `Cobro en línea · ${charges}`
  return (
    <IntegrationRow
      name={GATEWAY_NAMES[provider]}
      state={state}
      detail={detail}
      action={
        <PageButton
          label={integrationAction(state)}
          name={GATEWAY_NAMES[provider]}
          path={GATEWAY_PATHS[provider]}
          storeId={storeId}
        />
      }
    />
  )
}

/** Un chat de Meta conectado (o por revisar): su estado y, al abrirlo, permisos y desconectar. */
function ChatRow({
  storeId,
  line,
  onChange,
}: {
  storeId: string
  line: SocialLine
  onChange: () => void
}) {
  const channel = line.channel as ChatChannel
  const name = CHAT_NAMES[channel]
  const [open, setOpen] = useState(false)
  const panelId = `chat-${channel}-panel`
  return (
    <div className="flex flex-col gap-3">
      <IntegrationRow
        name={name}
        state={line.verified ? "Conectado" : "Revisar conexión"}
        detail={line.name}
        action={
          <Button
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={`${open ? "Cerrar" : "Ver"} ${name}`}
            onClick={() => setOpen(!open)}
          >
            {open ? "Cerrar" : "Ver"}
          </Button>
        }
      />
      {open ? (
        <div id={panelId} className="flex flex-col gap-3">
          <MetaPermissionsBox
            storeId={storeId}
            channel={channel}
            permissions={line.permissions}
            onChange={onChange}
          />
          <ChatForm storeId={storeId} channel={channel} connected onDone={() => setOpen(false)} />
        </div>
      ) : null}
    </div>
  )
}

/** Conectar un chat de Meta con la clave de acceso de la página; si ya está, también desconectarlo. */
function ChatForm({
  storeId,
  channel,
  connected = false,
  onDone,
}: {
  storeId: string
  channel: ChatChannel
  connected?: boolean
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const base = `/api/stores/${storeId}/social-channels/${channel}`
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["social-channels", storeId] })
  return (
    <form
      className="grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        setBusy(true)
        setError("")
        try {
          await api(base, {
            method: "POST",
            body: { accessToken: new FormData(form).get("accessToken") },
          })
          form.reset()
          await refresh()
          onDone()
        } catch (err) {
          setError(err instanceof Error ? err.message : "No se pudo conectar el canal")
        } finally {
          setBusy(false)
        }
      }}
    >
      <label className="text-sm">
        Clave de acceso de la página de Facebook
        <input
          type="password"
          name="accessToken"
          autoComplete="new-password"
          required
          className="mt-1 block min-h-11 w-full rounded border p-2"
        />
      </label>
      {channel === "instagram" && (
        <p className="text-sm">Usa la página vinculada a la cuenta profesional de Instagram.</p>
      )}
      <Button disabled={busy} type="submit" className="min-h-11">
        {busy ? "Verificando con Meta…" : "Verificar y conectar"}
      </Button>
      {error && <p role="alert">{error}</p>}
      {connected && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError("")
            try {
              await api(base, { method: "DELETE" })
              await refresh()
              onDone()
            } catch (err) {
              setError(err instanceof Error ? err.message : "No se pudo desconectar el canal")
            } finally {
              setBusy(false)
            }
          }}
        >
          Desconectar de la Bandeja
        </Button>
      )}
    </form>
  )
}

/** Lo que la tienda le dejó hacer a gestorIA en Meta: de esto depende publicar y anunciar. */
interface MetaPermissions {
  facebookPublish: boolean
  instagramPublish: boolean
  facebookInsights: boolean
  instagramInsights: boolean
  ads: boolean
  adAccountId: string | null
}
interface SocialLine {
  channel: string
  name: string
  verified: boolean
  permissions: MetaPermissions
}

/** Qué permisos dio la tienda, en palabras, y dónde elegir su cuenta de anuncios. */
function MetaPermissionsBox({
  storeId,
  channel,
  permissions,
  onChange,
}: {
  storeId: string
  channel: "instagram" | "messenger"
  permissions: MetaPermissions
  onChange: () => void
}) {
  const [account, setAccount] = useState(permissions.adAccountId ?? "")
  const [busy, setBusy] = useState(false)
  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await what()
      toast.success(done)
      onChange()
    } catch (error) {
      toast.error(submitErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const publish =
    channel === "instagram" ? permissions.instagramPublish : permissions.facebookPublish
  return (
    <div
      className="space-y-2 rounded-lg border p-3 text-sm"
      data-testid={`meta-permissions-${channel}`}
    >
      <p className="font-medium">Lo que le dejaste hacer a gestorIA</p>
      <ul className="space-y-1">
        <li>Mensajes · conectado</li>
        <li>
          Publicar en {channel === "instagram" ? "Instagram" : "tu página"} ·{" "}
          {publish ? "permitido" : "sin permiso"}
        </li>
        {channel === "messenger" && (
          <li>
            Anunciar y leer el gasto ·{" "}
            {permissions.ads
              ? `permitido (${permissions.adAccountId})`
              : permissions.adAccountId
                ? "sin permiso para esa cuenta"
                : "falta elegir tu cuenta de anuncios"}
          </li>
        )}
      </ul>
      {!publish && !permissions.ads && (
        <p className="text-muted-foreground">
          Publicar y anunciar piden permisos nuevos que Meta revisa antes de darlos. Sin ellos, cada
          promoción dice «Apagado» y se puede copiar el texto y bajar la imagen.
        </p>
      )}
      {channel === "messenger" && (
        <label className="block">
          Cuenta de anuncios de Meta (act_…)
          <Input
            value={account}
            placeholder="act_1234567890"
            onChange={(e) => setAccount(e.target.value)}
          />
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {channel === "messenger" && (
          <Button
            type="button"
            className="min-h-11"
            disabled={busy}
            onClick={() =>
              void run(
                () =>
                  api(`/api/stores/${storeId}/meta/ad-account`, {
                    method: "PUT",
                    body: { adAccountId: account.trim() || null },
                  }),
                "Cuenta de anuncios guardada.",
              )
            }
          >
            Guardar la cuenta
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={() =>
            void run(
              () => api(`/api/stores/${storeId}/meta/permissions`, { method: "POST" }),
              "Permisos revisados.",
            )
          }
        >
          Revisar permisos
        </Button>
      </div>
    </div>
  )
}

/** El botón que lleva a la página de una conexión. */
function PageButton({
  label,
  name,
  path,
  storeId,
}: {
  label: string
  name: string
  path:
    | "/s/$storeId/settings/integrations/whatsapp"
    | "/s/$storeId/settings/integrations/mercado-pago"
    | "/s/$storeId/settings/integrations/culqi"
    | "/s/$storeId/settings/integrations/izipay"
    | "/s/$storeId/settings/integrations/niubiz"
  storeId: string
}) {
  return (
    <Button
      className="min-h-11 w-full sm:w-auto sm:min-w-11"
      variant="outline"
      aria-label={`${label} ${name}`}
      render={<Link to={path} params={{ storeId }} />}
    >
      {label}
    </Button>
  )
}

/** Una conexión: su nombre, su estado, una línea de detalle y su botón. Una columna en el celular. */
export function IntegrationRow({
  name,
  state,
  detail,
  action,
}: {
  name: string
  state: IntegrationState
  detail?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold">{name}</h3>
        <p
          className={`text-sm ${state === "Se cayó" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {state}
        </p>
        {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">{action}</div> : null}
    </div>
  )
}
