import { Badge, Button, Input, toast } from "@odentia/ui"
import { ErrorState, FormDrawer, LoadingState, submitErrorMessage } from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type ReactNode, useState } from "react"
import { CULQI_KEY, type CulqiMethod, culqiMethodsLine } from "./culqi"
import { IZIPAY_KEY, type IzipayMethod, izipayMethodsLine } from "./izipay"
import { api } from "./lib/api"
import {
  GATEWAY_NAMES,
  GATEWAY_RELATED_KEYS,
  GATEWAYS_KEY,
  type GatewayProvider,
  type GatewayRow,
  type GatewaysStatus,
  gatewayState,
  type IntegrationState,
  integrationAction,
} from "./lib/integrations"
import type { LinkStatus } from "./lib/payment-methods"
import { money } from "./lib/store"
import { trialCents } from "./mercado-pago"
import { NIUBIZ_KEY, NIUBIZ_METHODS_LINE } from "./niubiz"
import { StoreHeader, useStoreContext } from "./stores"
import type { WhatsAppStatus } from "./whatsapp"

export function IntegrationsPage() {
  const { store } = useStoreContext()
  const whatsapp = useQuery({
    queryKey: ["whatsapp", store.id],
    queryFn: () => api<WhatsAppStatus>(`/api/stores/${store.id}/whatsapp`),
  })
  return (
    <>
      <StoreHeader title="Integraciones" />
      <p className="text-sm text-muted-foreground">
        Las cuentas que conectas con tu tienda, en un solo lugar.
      </p>
      <IntegrationGroup title="Chats">
        <li className="border-t px-4 py-3">
          {whatsapp.isPending ? (
            <LoadingState message="Consultando WhatsApp…" />
          ) : whatsapp.isError ? (
            <ErrorState
              className="[&_button]:min-h-11"
              error={whatsapp.error}
              onRetry={() => void whatsapp.refetch()}
            />
          ) : (
            <IntegrationRow
              name="WhatsApp"
              state={
                whatsapp.data.connected
                  ? "Conectado"
                  : whatsapp.data.revoked
                    ? "Se cayó"
                    : "Sin conectar"
              }
              detail={
                whatsapp.data.connected?.displayNumber ??
                (whatsapp.data.pilotAvailable && !whatsapp.data.available
                  ? "Puedes usar la aplicación de Meta de tu tienda."
                  : whatsapp.data.available
                    ? "Recibe mensajes y responde desde tu número."
                    : "La conexión todavía no está disponible.")
              }
              path="/s/$storeId/settings/integrations/whatsapp"
              storeId={store.id}
              available={Boolean(
                whatsapp.data.available || whatsapp.data.pilotAvailable || whatsapp.data.connected,
              )}
            />
          )}
        </li>
        <SocialRows storeId={store.id} />
      </IntegrationGroup>
      <GatewayGroups
        storeId={store.id}
        currency={store.currency}
        canEdit={store.permissions.includes("settings")}
      />
    </>
  )
}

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
 * «Cobras en línea con» (la pasarela en uso, sola) y «Otras pasarelas» (cada una una vez). Con
 * cuál se cobra se elige aquí; cada pasarela se conecta en su página.
 */
function GatewayGroups({
  storeId,
  currency,
  canEdit,
}: {
  storeId: string
  currency: string
  canEdit: boolean
}) {
  const gateways = useQuery({
    queryKey: GATEWAYS_KEY(storeId),
    queryFn: () => api<GatewaysStatus>(`/api/stores/${storeId}/payment-gateways`),
  })
  // Solo para saber si se puede conectar (el servidor puede tener la pasarela apagada).
  const mercadoPago = useQuery({
    queryKey: ["link-de-pago", storeId],
    queryFn: () => api<LinkStatus>(`/api/stores/${storeId}/payment-link`),
  })
  const culqi = useQuery({
    queryKey: ["culqi", storeId],
    queryFn: () => api<{ available: boolean }>(`/api/stores/${storeId}/payment-gateways/culqi`),
  })
  const izipay = useQuery({
    queryKey: IZIPAY_KEY(storeId),
    queryFn: () => api<{ available: boolean }>(`/api/stores/${storeId}/payment-gateways/izipay`),
  })
  const niubiz = useQuery({
    queryKey: NIUBIZ_KEY(storeId),
    queryFn: () => api<{ available: boolean }>(`/api/stores/${storeId}/payment-gateways/niubiz`),
  })
  const [using, setUsing] = useState<GatewayProvider | null>(null)
  if (gateways.isPending || gateways.isError)
    return (
      <IntegrationGroup title="Cobras en línea con">
        <li className="border-t px-4 py-3">
          {gateways.isPending ? (
            <LoadingState message="Consultando tus pasarelas…" />
          ) : (
            <ErrorState
              className="[&_button]:min-h-11"
              error={gateways.error}
              onRetry={() => void gateways.refetch()}
            />
          )}
        </li>
      </IntegrationGroup>
    )

  const { inUse, gateways: connected } = gateways.data
  const availability: Record<GatewayProvider, boolean> = {
    mercadopago: Boolean(mercadoPago.data?.available),
    culqi: Boolean(culqi.data?.available),
    izipay: Boolean(izipay.data?.available),
    niubiz: Boolean(niubiz.data?.available),
  }
  const rowOf = (provider: GatewayProvider) => {
    const gateway = connected.find((item) => item.provider === provider)
    return (
      <GatewayRowItem
        provider={provider}
        gateway={gateway}
        storeId={storeId}
        currency={currency}
        available={availability[provider] || Boolean(gateway)}
        canUse={canEdit}
        onUse={() => setUsing(provider)}
      />
    )
  }
  const others = (Object.keys(GATEWAY_NAMES) as GatewayProvider[]).filter(
    (provider) => provider !== inUse,
  )
  return (
    <>
      <IntegrationGroup title="Cobras en línea con">
        {inUse ? (
          <li className="border-t px-4 py-3">{rowOf(inUse)}</li>
        ) : (
          <li className="border-t px-4 py-3 text-sm text-muted-foreground">
            Todavía no cobras en línea. Conecta una pasarela abajo.
          </li>
        )}
      </IntegrationGroup>
      <IntegrationGroup title="Otras pasarelas">
        {others.map((provider) => (
          <li key={provider} className="border-t px-4 py-3">
            {rowOf(provider)}
          </li>
        ))}
      </IntegrationGroup>
      {using ? (
        <UseGatewayDrawer storeId={storeId} provider={using} onClose={() => setUsing(null)} />
      ) : null}
    </>
  )
}

function GatewayRowItem({
  provider,
  gateway,
  storeId,
  currency,
  available,
  canUse,
  onUse,
}: {
  provider: GatewayProvider
  gateway: GatewayRow | undefined
  storeId: string
  currency: string
  available: boolean
  canUse: boolean
  onUse: () => void
}) {
  const state = gatewayState(gateway)
  // Las formas de pago que Culqi tiene encendidas: se leen del estado de su propia pantalla.
  const culqiStatus = useQuery({
    queryKey: CULQI_KEY(storeId),
    queryFn: () =>
      api<{ connection: { methods?: CulqiMethod[] } | null }>(
        `/api/stores/${storeId}/payment-gateways/culqi`,
      ),
    enabled: provider === "culqi" && Boolean(gateway),
  })
  const izipayStatus = useQuery({
    queryKey: IZIPAY_KEY(storeId),
    queryFn: () =>
      api<{ connection: { methods?: IzipayMethod[]; merchantCode?: string } | null }>(
        `/api/stores/${storeId}/payment-gateways/izipay`,
      ),
    enabled: provider === "izipay" && Boolean(gateway),
  })
  const izipayMethods = izipayStatus.data?.connection?.methods
  const izipayLine = izipayMethods?.length ? izipayMethodsLine(izipayMethods) : "Tarjeta y más"
  const culqiMethods = culqiStatus.data?.connection?.methods
  const culqiLine = culqiMethods?.length ? culqiMethodsLine(culqiMethods) : "Tarjeta y más"
  let detail: string
  if (!gateway) {
    if (!available) detail = "La conexión todavía no está disponible."
    else
      detail =
        provider === "culqi"
          ? "Tarjeta, Yape, billeteras y más"
          : provider === "izipay"
            ? "Tarjeta, Yape, Plin, QR y más"
            : provider === "niubiz"
              ? NIUBIZ_METHODS_LINE
              : "Cobra con tu cuenta de Mercado Pago."
  } else if (state === "Falta un paso") {
    detail = `Modo prueba · falta probar con ${money(trialCents(currency), currency)}`
  } else {
    detail = [
      gateway.account
        ? provider === "izipay" || provider === "niubiz"
          ? gateway.account
          : `Cuenta ${gateway.account}`
        : `Llave terminada en ••${gateway.hint}`,
      provider === "culqi"
        ? culqiLine
        : provider === "izipay"
          ? izipayLine
          : provider === "niubiz"
            ? NIUBIZ_METHODS_LINE
            : null,
    ]
      .filter(Boolean)
      .join(" · ")
  }
  const usable = canUse && gateway?.state === "conectada" && gateway.mode === "live"
  return (
    <IntegrationRow
      name={GATEWAY_NAMES[provider]}
      state={state}
      detail={detail}
      path={GATEWAY_PATHS[provider]}
      storeId={storeId}
      available={available}
      inUse={gateway?.inUse}
      onUse={usable && !gateway?.inUse ? onUse : undefined}
    />
  )
}

/** «Usar esta»: confirma con qué pasarela se cobran los links nuevos y deja deshacerlo. */
function UseGatewayDrawer({
  storeId,
  provider,
  onClose,
}: {
  storeId: string
  provider: GatewayProvider
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const name = GATEWAY_NAMES[provider]
  const refresh = () =>
    Promise.all(
      GATEWAY_RELATED_KEYS(storeId).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    )
  const choose = useMutation({
    mutationFn: (next: GatewayProvider) =>
      api<{ inUse: GatewayProvider | null; before: GatewayProvider | null }>(
        `/api/stores/${storeId}/payment-gateways/in-use`,
        { method: "PUT", body: { provider: next } },
      ),
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      open
      dock={false}
      title={`¿Cobrar con ${name}?`}
      onClose={onClose}
      submitLabel={`Cobrar con ${name}`}
      isSubmitting={choose.isPending}
      error={choose.isError ? submitErrorMessage(choose.error) : null}
      onSubmit={(event) => {
        event.preventDefault()
        choose.mutate(provider, {
          onSuccess: async ({ before }) => {
            await refresh()
            toast.success(`Ahora cobras con ${name}`, {
              action: before
                ? {
                    label: "Deshacer",
                    onClick: () =>
                      choose.mutate(before, {
                        onSuccess: () => void refresh(),
                        onError: (error) => toast.error(submitErrorMessage(error)),
                      }),
                  }
                : undefined,
            })
            onClose()
          },
        })
      }}
    >
      <p className="text-sm">
        Desde ahora, «Pagar ahora» de tus pedidos abre {name}, también en los links que ya enviaste:
        el link es tuyo y no cambia. Un pago que una clienta ya empezó con la otra se sigue
        revisando.
      </p>
    </FormDrawer>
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
  const publish = channel === "instagram" ? permissions.instagramPublish : permissions.facebookPublish
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm" data-testid={`meta-permissions-${channel}`}>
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
          Publicar y anunciar piden permisos nuevos que Meta revisa antes de darlos. Sin ellos,
          cada promoción dice «Apagado» y se puede copiar el texto y bajar la imagen.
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

function SocialRows({ storeId }: { storeId: string }) {
  const base = `/api/stores/${storeId}/social-channels`
  const lines = useQuery({
    queryKey: ["social-channels", storeId],
    queryFn: () => api<SocialLine[]>(base),
  })
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return (
    <>
      {(["instagram", "messenger"] as const).map((channel) => {
        const name = channel === "instagram" ? "Instagram" : "Messenger"
        const active = lines.data?.find((row) => row.channel === channel)
        return (
          <li key={channel} className="space-y-3 border-t px-4 py-3">
            {lines.isPending ? (
              <LoadingState message={`Consultando ${name}…`} />
            ) : lines.isError ? (
              <ErrorState error={lines.error} onRetry={() => void lines.refetch()} />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{name}</h3>
                    <p className="text-sm">
                      {active
                        ? `${active.verified ? "Conectado" : "Revisar conexión"} · ${active.name}`
                        : "Sin conectar"}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setOpen(open === channel ? null : channel)
                      setError("")
                    }}
                  >
                    {open === channel ? "Cerrar" : active ? "Ver conexión" : "Conectar"}
                  </Button>
                </div>
                {active && (
                  <MetaPermissionsBox
                    storeId={storeId}
                    channel={channel}
                    permissions={active.permissions}
                    onChange={() => void lines.refetch()}
                  />
                )}
                {open === channel && (
                  <form
                    className="grid gap-2"
                    onSubmit={async (e) => {
                      e.preventDefault()
                      const form = e.currentTarget
                      setBusy(true)
                      setError("")
                      try {
                        await api(base + "/" + channel, {
                          method: "POST",
                          body: { accessToken: new FormData(form).get("accessToken") },
                        })
                        form.reset()
                        await lines.refetch()
                        setOpen(null)
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : "No se pudo conectar el canal",
                        )
                      } finally {
                        setBusy(false)
                      }
                    }}
                  >
                    <label>
                      Clave de acceso de la página de Facebook
                      <input
                        type="password"
                        name="accessToken"
                        autoComplete="new-password"
                        required
                        className="mt-1 block w-full rounded border p-2"
                      />
                    </label>
                    {channel === "instagram" && (
                      <p className="text-sm">
                        Usa la página vinculada a la cuenta profesional de Instagram.
                      </p>
                    )}
                    <Button disabled={busy} type="submit">
                      {busy ? "Verificando con Meta…" : "Verificar y conectar"}
                    </Button>
                    {error && <p role="alert">{error}</p>}
                    {active && (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true)
                          setError("")
                          try {
                            await api(base + "/" + channel, { method: "DELETE" })
                            await lines.refetch()
                            setOpen(null)
                          } catch (err) {
                            setError(
                              err instanceof Error
                                ? err.message
                                : "No se pudo desconectar el canal",
                            )
                          } finally {
                            setBusy(false)
                          }
                        }}
                      >
                        Desconectar de la Bandeja
                      </Button>
                    )}
                  </form>
                )}
              </>
            )}
          </li>
        )
      })}
    </>
  )
}

function IntegrationGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-xl border bg-card">
      <h2 className="px-4 py-3 font-semibold">{title}</h2>
      <ul>{children}</ul>
    </section>
  )
}

export function IntegrationRow({
  name,
  state,
  detail,
  path,
  storeId,
  available = true,
  inUse = false,
  onUse,
}: {
  name: string
  state: IntegrationState
  detail?: string
  path?:
    | "/s/$storeId/settings/integrations/whatsapp"
    | "/s/$storeId/settings/integrations/mercado-pago"
    | "/s/$storeId/settings/integrations/culqi"
    | "/s/$storeId/settings/integrations/izipay"
    | "/s/$storeId/settings/integrations/niubiz"
  storeId?: string
  available?: boolean
  /** La pasarela con que se cobran los links nuevos. */
  inUse?: boolean
  /** «Usar esta»: solo en una pasarela conectada de verdad que todavía no cobra. */
  onUse?: () => void
}) {
  const action = available ? integrationAction(state) : "Ver"
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">{name}</h3>
          {inUse ? <Badge variant="soft">En uso</Badge> : null}
        </div>
        <p
          className={`text-sm ${state === "Se cayó" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {state}
        </p>
        {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
      </div>
      {path && storeId && state !== "Pronto" ? (
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {onUse ? (
            <Button
              className="min-h-11 min-w-11"
              aria-label={`Usar ${name} para cobrar el link`}
              onClick={onUse}
            >
              Usar esta
            </Button>
          ) : null}
          <Button
            className="min-h-11 min-w-11"
            variant="outline"
            aria-label={`${action} ${name}`}
            render={<Link to={path} params={{ storeId }} />}
          >
            {action}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
