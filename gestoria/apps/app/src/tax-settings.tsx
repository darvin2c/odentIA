import { Badge, Button, Input } from "@odentia/ui"
import { ErrorState, LoadingState } from "@odentia/ui-patterns"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type FormEvent, type ReactNode, useState } from "react"
import { IntegrationsCrumb } from "./integrations-crumb"
import { api } from "./lib/api"
import type { StoreProfile } from "./lib/store-details"
import { useStoreContext } from "./stores"

const series = [
  ["receiptSeries", "Boletas"],
  ["invoiceSeries", "Facturas"],
  ["creditReceiptSeries", "Notas de crédito de boleta"],
  ["creditInvoiceSeries", "Notas de crédito de factura"],
] as const
type SeriesField = (typeof series)[number][0]
type Settings = Record<SeriesField, string> & {
  issueAutomatically: boolean
  available: boolean
  enabledSince: string | null
  liveSince: string | null
  firstLiveAccepted: boolean
  certificateExpiresAt: string | null
  solUser: string | null
  seriesLocked: boolean
  problem: string | null
}

const title = "Boletas y facturas"

export function TaxOwnerNotice() {
  const { store } = useStoreContext()
  const query = useQuery({
    queryKey: ["tax-settings", store.id],
    enabled: store.permissions.includes("settings") && store.country === "PE",
    queryFn: () => api<Settings>(`/api/stores/${store.id}/settings/tax`),
    refetchInterval: 30_000,
  })
  const expiration = query.data?.certificateExpiresAt
  const days = expiration ? Math.ceil((Date.parse(expiration) - Date.now()) / 86_400_000) : null
  const warning =
    days !== null && days <= 30
      ? days <= 0
        ? "Tu certificado digital venció."
        : `Tu certificado digital vence en ${days} días.`
      : null
  const problem = (store.role === "owner" ? query.data?.problem : null) ?? warning
  if (!problem) return null
  return (
    <div role="status" className="rounded-xl border bg-card p-4">
      <strong>Revisa tus comprobantes</strong>
      <p className="text-sm text-muted-foreground">{problem}</p>
      <Link
        to="/s/$storeId/settings/integrations/tax"
        params={{ storeId: store.id }}
        className="inline-flex min-h-11 items-center text-sm text-primary hover:underline"
      >
        Revisar Boletas y facturas
      </Link>
    </div>
  )
}

export function TaxIntegrationRow({ storeId }: { storeId: string }) {
  const query = useQuery({
    queryKey: ["tax-settings", storeId],
    queryFn: () => api<Settings>(`/api/stores/${storeId}/settings/tax`),
  })
  const state = query.data
  const status = state?.problem ? "Por revisar" : state?.liveSince ? "Listo" : "En prueba"
  return (
    <Link
      to="/s/$storeId/settings/integrations/tax"
      params={{ storeId }}
      className="flex items-center gap-3 border-t p-4 hover:bg-muted/40"
    >
      <span aria-hidden className="rounded-lg bg-slate-900 p-2 font-semibold text-white">
        BF
      </span>
      <span className="grow">
        <span className="block font-semibold">
          {title}{" "}
          <Badge variant="outline" className="ms-1">
            {status}
          </Badge>
        </span>
        <span className="block text-sm text-muted-foreground">
          {state?.liveSince
            ? `Emitiendo · ${state.receiptSeries} y ${state.invoiceSeries}`
            : "Faltan tus claves de SUNAT para emitir de verdad."}
        </span>
      </span>
      <span aria-hidden>›</span>
    </Link>
  )
}

function encodeCertificate(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
    reader.onerror = () => reject(new Error("No pudimos leer el certificado."))
    reader.readAsDataURL(file)
  })
}

function TaxSettingsSection({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(() => window.matchMedia("(min-width: 768px)").matches)
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="rounded-xl border bg-card"
    >
      <summary className="flex min-h-14 cursor-pointer items-center justify-between px-4 font-semibold">
        {title}
        <Badge
          variant="outline"
          className="border-emerald-200 bg-emerald-50 text-emerald-800 md:border-border md:bg-transparent md:text-foreground"
        >
          <span className="md:hidden">Listo</span>
          <span className="hidden md:inline">Se guarda solo</span>
        </Badge>
      </summary>
      <div className="grid gap-3 border-t p-4">{children}</div>
    </details>
  )
}

export function TaxSettingsPage() {
  const { store } = useStoreContext()
  const base = `/api/stores/${store.id}`
  const [certificate, setCertificate] = useState("")
  const [trialOpen, setTrialOpen] = useState(false)
  const [trialCode, setTrialCode] = useState("")
  const [trialId, setTrialId] = useState(() => crypto.randomUUID())
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const query = useQuery({
    queryKey: ["tax-settings", store.id],
    queryFn: () => api<Settings>(`${base}/settings/tax`),
  })
  const details = useQuery({
    queryKey: ["tax-store-details", store.id],
    queryFn: () => api<StoreProfile>(`${base}/details`),
  })
  const settings = useMutation({
    mutationFn: (input: Partial<Settings>) =>
      api(`${base}/settings/tax`, { method: "PATCH", body: input }),
    onSuccess: () => query.refetch(),
  })
  const documentChoice = useMutation({
    mutationFn: (issuesInvoices: boolean) =>
      api(`${base}/details`, { method: "PATCH", body: { issuesInvoices } }),
    onSuccess: () => details.refetch(),
  })
  const credentials = useMutation({
    mutationFn: async (form: HTMLFormElement) => {
      const data = new FormData(form)
      const file = data.get("pfx")
      if (!(file instanceof File) || !file.size || file.size > 150_000)
        throw new Error("Elige un certificado .pfx de hasta 150 kB.")
      await api(`${base}/settings/tax/credentials`, {
        method: "PUT",
        body: { ...Object.fromEntries(data), pfx: await encodeCertificate(file) },
      })
      form.reset()
      setCertificate("")
    },
    onSuccess: () => query.refetch(),
  })
  const trial = useMutation({
    mutationFn: () =>
      api<{ number: string; state: string }>(`${base}/settings/tax/trial`, {
        method: "POST",
        body: { ubigeo: trialCode, requestId: trialId },
      }),
    onSuccess: () => setTrialId(crypto.randomUUID()),
  })
  const disconnect = useMutation({
    mutationFn: () => api(`${base}/settings/tax/disconnect`, { method: "POST" }),
    onSuccess: async () => {
      setConfirmDisconnect(false)
      await query.refetch()
    },
  })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    credentials.mutate(event.currentTarget)
  }
  const state = query.data
  const tax = details.data?.tax
  const problem =
    credentials.error ?? settings.error ?? documentChoice.error ?? trial.error ?? disconnect.error
  const canInvoice = Boolean(tax && !tax.invoiceBlock)
  return (
    <>
      <IntegrationsCrumb name={title} />
      {query.isPending ? <LoadingState message="Consultando la configuración…" /> : null}
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {state ? (
        <div className="grid max-w-5xl gap-4 md:grid-cols-2 md:items-start">
          <div
            role="status"
            className={`rounded-xl border p-4 md:col-span-2 ${state.liveSince ? "border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30" : "border-amber-200 bg-amber-50 dark:bg-amber-950/30"}`}
          >
            <strong>{state.liveSince ? "Emitiendo de verdad" : "Estás en prueba"}</strong>
            <p className="text-sm text-muted-foreground">
              {state.problem ??
                (state.liveSince
                  ? state.firstLiveAccepted
                    ? "Solo salen comprobantes reales para pedidos nuevos."
                    : "El primer comprobante de una venta nueva confirmará tus claves."
                  : "Faltan tus claves de SUNAT. Los comprobantes de prueba no tienen valor tributario.")}
            </p>
          </div>
          <div className="grid gap-4">
            <section className="hidden gap-2 rounded-xl border bg-card p-4 md:grid">
              <h2 className="font-semibold">Tu empresa</h2>
              <span className="text-sm text-muted-foreground">RUC</span>
              <p>{tax?.taxId ?? "Falta el RUC en Datos de la tienda"}</p>
              <p className="text-sm text-muted-foreground">
                {[tax?.legalName, tax?.fiscalAddress].filter(Boolean).join(" · ") || store.name}
              </p>
            </section>
            <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-semibold">Tus claves de SUNAT</h2>
                  <Badge variant="outline">{state.solUser ? "Guardadas" : "Falta"}</Badge>
                </div>
                <p className="hidden text-sm text-muted-foreground md:block">
                  Sube tu certificado y escribe los datos de tu usuario secundario SOL.
                </p>
              </div>
              <fieldset
                disabled={credentials.isPending || !state.available}
                className="grid gap-3 sm:grid-cols-2"
              >
                <label className="relative grid min-h-20 place-content-center rounded-xl border border-dashed bg-muted/30 p-3 text-center text-sm focus-within:ring-2 focus-within:ring-ring sm:col-span-2">
                  <strong>{certificate || "Elegir el certificado"}</strong>
                  <span className="text-muted-foreground">.pfx o .p12</span>
                  <input
                    name="pfx"
                    type="file"
                    accept=".pfx,.p12"
                    required
                    aria-label="Elegir el certificado"
                    className="absolute inset-0 w-full cursor-pointer opacity-0"
                    onChange={(event) => setCertificate(event.currentTarget.files?.[0]?.name ?? "")}
                  />
                </label>
                <div
                  className={`gap-3 sm:col-span-2 sm:grid-cols-2 ${certificate ? "grid" : "hidden md:grid"}`}
                >
                  <label className="grid gap-1 text-sm">
                    Clave del certificado{" "}
                    <Input name="certificatePassword" type="password" autoComplete="off" />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Usuario secundario SOL{" "}
                    <Input
                      name="solUser"
                      defaultValue={state.solUser ?? ""}
                      maxLength={50}
                      required
                    />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Clave SOL{" "}
                    <Input name="solPassword" type="password" autoComplete="off" required />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Ubigeo fiscal{" "}
                    <Input name="ubigeo" inputMode="numeric" pattern="[0-9]{6}" required />
                  </label>
                </div>
                <Button type="submit" className="min-h-11 rounded-lg sm:col-span-2">
                  {credentials.isPending ? "Revisando…" : "Guardar y revisar"}
                </Button>
              </fieldset>
              {!state.available ? (
                <p className="text-sm text-muted-foreground">
                  La emisión electrónica todavía no está disponible.
                </p>
              ) : null}
            </form>
            <section className="grid gap-3 rounded-xl border bg-card p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">Prueba</h2>
                <Badge variant="outline">En prueba</Badge>
              </div>
              {trial.data ? (
                <p role="status" className="text-sm">
                  Boleta de prueba {trial.data.number} ·{" "}
                  {trial.data.state === "accepted" || trial.data.state === "observed"
                    ? "Aceptada (prueba)"
                    : trial.data.state === "rejected"
                      ? "Rechazada (prueba)"
                      : "En espera (prueba)"}
                </p>
              ) : null}
              {trialOpen ? (
                <form
                  className="grid gap-2"
                  onSubmit={(event) => {
                    event.preventDefault()
                    trial.mutate()
                  }}
                >
                  <label className="grid gap-1 text-sm">
                    Ubigeo fiscal
                    <Input
                      value={trialCode}
                      onChange={(event) => setTrialCode(event.currentTarget.value)}
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      maxLength={6}
                      required
                    />
                  </label>
                  <Button type="submit" variant="outline" disabled={trial.isPending}>
                    {trial.isPending ? "Emitiendo…" : "Emitir boleta de prueba"}
                  </Button>
                </form>
              ) : state.available ? (
                <Button variant="outline" type="button" onClick={() => setTrialOpen(true)}>
                  Emitir boleta de prueba
                </Button>
              ) : null}
            </section>
          </div>
          <div className="grid gap-4">
            <TaxSettingsSection title="Qué emites">
              <span>Boletas</span>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(tax?.issuesInvoices)}
                  disabled={!canInvoice || documentChoice.isPending}
                  onChange={(event) => documentChoice.mutate(event.currentTarget.checked)}
                />
                Facturas
              </label>
              {!canInvoice ? (
                <p className="text-sm text-muted-foreground">
                  Las facturas dependen del régimen de la tienda.
                </p>
              ) : null}
            </TaxSettingsSection>
            <TaxSettingsSection title="Numeración">
              <div className="grid gap-3 sm:grid-cols-2">
                {series.map(([name, label]) => (
                  <label key={name} className="grid gap-1 text-sm">
                    {label}
                    <Input
                      key={state[name]}
                      defaultValue={state[name]}
                      maxLength={4}
                      disabled={settings.isPending || state.seriesLocked}
                      onBlur={(event) => {
                        const value = event.currentTarget.value.trim().toUpperCase()
                        if (value !== state[name]) settings.mutate({ [name]: value })
                      }}
                    />
                  </label>
                ))}
              </div>
            </TaxSettingsSection>
            <TaxSettingsSection title="Cuándo sale">
              <fieldset className="grid gap-3" disabled={settings.isPending}>
                {(
                  [
                    [true, "Sola, cuando el pedido queda pagado"],
                    [false, "Cuando yo la emita"],
                  ] as const
                ).map(([automatic, label]) => (
                  <label key={label} className="flex min-h-11 items-center gap-2">
                    <input
                      type="radio"
                      name="issueWhen"
                      checked={state.issueAutomatically === automatic}
                      onChange={() => settings.mutate({ issueAutomatically: automatic })}
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
            </TaxSettingsSection>
          </div>
          {problem ? (
            <p role="alert" className="text-sm text-destructive md:col-span-2">
              {problem.message}
            </p>
          ) : null}
          {state.enabledSince && state.solUser ? (
            <div className="grid gap-2 md:col-span-2">
              {confirmDisconnect ? (
                <>
                  <p className="text-sm">
                    Los próximos pedidos dejarán de emitir automáticamente. Conservas los
                    comprobantes anteriores.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={() => setConfirmDisconnect(false)}>
                      Cancelar
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={disconnect.isPending}
                      onClick={() => disconnect.mutate()}
                    >
                      Desconectar emisión
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  variant="outline"
                  className="min-h-11 justify-self-start"
                  onClick={() => setConfirmDisconnect(true)}
                >
                  Desconectar
                </Button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
