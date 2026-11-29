import { Button } from "@odentia/ui"
import { ErrorState, LoadingState } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type ReactNode, useState } from "react"
import { api } from "./lib/api"
import { type IntegrationState, integrationAction, paymentLinkState } from "./lib/integrations"
import type { LinkStatus } from "./lib/payment-methods"
import { StoreHeader, useStoreContext } from "./stores"
import type { WhatsAppStatus } from "./whatsapp"

export function IntegrationsPage() {
  const { store } = useStoreContext()
  const whatsapp = useQuery({
    queryKey: ["whatsapp", store.id],
    queryFn: () => api<WhatsAppStatus>(`/api/stores/${store.id}/whatsapp`),
  })
  const payment = useQuery({
    queryKey: ["link-de-pago", store.id],
    queryFn: () => api<LinkStatus>(`/api/stores/${store.id}/payment-link`),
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
      <IntegrationGroup title="Cobros con link">
        <li className="border-t px-4 py-3">
          {payment.isPending ? (
            <LoadingState message="Consultando Mercado Pago…" />
          ) : payment.isError ? (
            <ErrorState
              className="[&_button]:min-h-11"
              error={payment.error}
              onRetry={() => void payment.refetch()}
            />
          ) : (
            <IntegrationRow
              name="Mercado Pago"
              state={paymentLinkState(payment.data)}
              detail={
                payment.data.connection?.account
                  ? `Cuenta ${payment.data.connection.account}`
                  : payment.data.available
                    ? "Cobra con tu cuenta de Mercado Pago."
                    : "La conexión todavía no está disponible."
              }
              path="/s/$storeId/settings/integrations/mercado-pago"
              storeId={store.id}
              available={payment.data.available || Boolean(payment.data.connection)}
            />
          )}
        </li>
        {["Culqi", "Izipay", "Niubiz"].map((name) => (
          <li key={name} className="border-t px-4 py-3">
            <IntegrationRow name={name} state="Pronto" />
          </li>
        ))}
      </IntegrationGroup>
    </>
  )
}

function SocialRows({ storeId }: { storeId: string }) {
  const base = `/api/stores/${storeId}/social-channels`
  const lines = useQuery({
    queryKey: ["social-channels", storeId],
    queryFn: () => api<{ channel: string; name: string; verified: boolean }[]>(base),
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
}: {
  name: string
  state: IntegrationState
  detail?: string
  path?:
    | "/s/$storeId/settings/integrations/whatsapp"
    | "/s/$storeId/settings/integrations/mercado-pago"
  storeId?: string
  available?: boolean
}) {
  const action = available ? integrationAction(state) : "Ver"
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold">{name}</h3>
        <p
          className={`text-sm ${state === "Se cayó" ? "text-destructive" : "text-muted-foreground"}`}
        >
          {state}
        </p>
        {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
      </div>
      {path && storeId && state !== "Pronto" ? (
        <Button
          className="min-h-11 min-w-11 shrink-0"
          variant="outline"
          aria-label={`${action} ${name}`}
          render={<Link to={path} params={{ storeId }} />}
        >
          {action}
        </Button>
      ) : null}
    </div>
  )
}
