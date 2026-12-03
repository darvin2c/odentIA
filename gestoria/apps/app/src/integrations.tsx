import { Button } from "@odentia/ui"
import { DetailDrawer, ErrorState, LoadingState } from "@odentia/ui-patterns"
import { type UseQueryResult, useQuery } from "@tanstack/react-query"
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
import {
  CHANNEL_NAMES,
  type ChatRowView,
  type MetaChannel,
  SOCIAL_KEY,
  type SocialChannels,
  socialRowView,
  whatsappRowView,
} from "./lib/meta-channels"
import type { LinkStatus } from "./lib/payment-methods"
import { money } from "./lib/store"
import { trialCents } from "./mercado-pago"
import { NIUBIZ_KEY, NIUBIZ_METHODS_LINE } from "./niubiz"
import { StoreHeader, useStoreContext } from "./stores"
import { TaxIntegrationRow } from "./tax-settings"
import type { WhatsAppStatus } from "./whatsapp"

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
    queryKey: SOCIAL_KEY(storeId),
    queryFn: () => api<SocialChannels>(`/api/stores/${storeId}/social-channels`),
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

  const shown = gateways.data ? gatewayShown(gateways.data) : undefined
  const shownState = shown ? gatewayState(shown) : null
  const nothing = !gateways.isPending && !gateways.isError && !shown

  const sections = (heading: "h2" | "h3", done: () => void, gatewayRef?: Ref<HTMLElement>) => (
    <AddSections
      heading={heading}
      storeId={storeId}
      shown={shown}
      gateways={gateways.data}
      availability={availability}
      onChosen={(provider) => {
        done()
        setUsing(provider)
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
      <ChatsCard storeId={storeId} whatsapp={whatsapp} social={social} />
      {gateways.isPending ? (
        <LoadingState message="Consultando tus conexiones…" />
      ) : (
        <>
          {gateways.isError ? (
            <ErrorState
              className="[&_button]:min-h-11"
              error={gateways.error}
              onRetry={() => void gateways.refetch()}
            />
          ) : null}
          {shown && shownState ? (
            <section
              aria-label="Para cobrar en línea"
              className="overflow-hidden rounded-xl border bg-card"
            >
              <h2 className="px-4 py-3 font-semibold">Para cobrar en línea</h2>
              <ul>
                <li className="border-t px-4 py-3">
                  <GatewayRowItem
                    gateway={shown}
                    state={shownState}
                    storeId={storeId}
                    currency={store.currency}
                  />
                </li>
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
            <div className="flex flex-col gap-6">{canEdit ? sections("h2", () => {}) : null}</div>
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
          {sections("h3", closeAdding)}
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

/** Las pasarelas que faltan: sirven en el cajón y cuando no hay ninguna conectada. */
function AddSections({
  heading: Heading,
  storeId,
  shown,
  gateways,
  availability,
  onChosen,
  gatewayRef,
}: {
  heading: "h2" | "h3"
  storeId: string
  shown: GatewayRow | undefined
  gateways: GatewaysStatus | undefined
  availability: Record<GatewayProvider, boolean>
  /** Una pasarela ya conectada que se pone en uso: pide su confirmación. */
  onChosen: (provider: GatewayProvider) => void
  gatewayRef?: Ref<HTMLElement>
}) {
  const sectionId = useRef(`add-${Math.random().toString(36).slice(2, 8)}`).current
  return (
    <div className="flex flex-col gap-6">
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
    | `/s/$storeId/settings/integrations/${MetaChannel}`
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
        {detail ? (
          <p
            className={`text-sm ${state === "Se cayó" ? "text-destructive" : "text-muted-foreground"}`}
          >
            {detail}
          </p>
        ) : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">{action}</div> : null}
    </div>
  )
}

/**
 * «Tus chats con clientas»: WhatsApp, Instagram y Messenger siempre a la vista, conectados o no
 * (lienzo «Conectar WhatsApp, Instagram y Messenger», tablero 03). Cada fila dice su estado y un
 * solo botón la lleva a la página del canal, donde se explica antes de abrir Meta.
 */
function ChatsCard({
  storeId,
  whatsapp,
  social,
}: {
  storeId: string
  whatsapp: UseQueryResult<WhatsAppStatus>
  social: UseQueryResult<SocialChannels>
}) {
  const rows: { channel: MetaChannel; view: ChatRowView }[] = []
  if (whatsapp.data) rows.push({ channel: "whatsapp", view: whatsappRowView(whatsapp.data) })
  if (social.data)
    for (const channel of ["instagram", "messenger"] as const)
      rows.push({
        channel,
        view: socialRowView(
          social.data.lines.find((line) => line.channel === channel),
          channel,
        ),
      })
  const connected = rows.filter((row) => row.view.state === "Conectado").length
  const failed = [whatsapp, social].filter((query) => query.isError)
  return (
    <section aria-labelledby="chats-heading" className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-3">
        <h2 id="chats-heading" className="font-semibold">
          Tus chats con clientas
        </h2>
        {rows.length === 3 ? (
          <span className="text-sm text-muted-foreground">{connected} de 3 conectados</span>
        ) : null}
      </div>
      {whatsapp.isPending || social.isPending ? (
        <div className="border-t px-4 py-3">
          <LoadingState message="Consultando tus chats…" />
        </div>
      ) : null}
      {failed.map((query, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a lo sumo dos consultas, en orden fijo
        <div key={i} className="border-t px-4 py-3">
          <ErrorState
            className="[&_button]:min-h-11"
            error={query.error}
            onRetry={() => void query.refetch()}
          />
        </div>
      ))}
      <ul>
        {rows.map(({ channel, view }) => (
          <li key={channel} className="border-t px-4 py-3">
            <IntegrationRow
              name={CHANNEL_NAMES[channel]}
              state={view.state}
              detail={view.detail}
              action={
                <PageButton
                  label={view.action}
                  name={CHANNEL_NAMES[channel]}
                  path={`/s/$storeId/settings/integrations/${channel}`}
                  storeId={storeId}
                />
              }
            />
          </li>
        ))}
      </ul>
    </section>
  )
}
