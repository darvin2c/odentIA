import { Badge, Button } from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import {
  addSubmitErrors,
  clearSubmitErrors,
  ErrorState,
  LoadingState,
  SUBMIT_ERROR_WORDS,
  submitErrorOf,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { z } from "zod"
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

const trialShape = z.object({
  ubigeo: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, "Escribe los seis dígitos del distrito de tu domicilio fiscal."),
})

/** «Emitir boleta de prueba»: el ubigeo fiscal; lo que falta o no vale se dice en su campo. */
function TrialForm({
  code,
  onCode,
  pending,
  onIssue,
}: {
  code: string
  /** El ubigeo escrito queda en la página: también lo usa «Tus claves de SUNAT». */
  onCode: (code: string) => void
  pending: boolean
  onIssue: (ubigeo: string) => Promise<void>
}) {
  const form = useAppForm({
    defaultValues: { ubigeo: code },
    validators: { onSubmit: trialShape },
    onSubmit: async ({ value }) => {
      await onIssue(value.ubigeo.trim())
    },
  })
  const submit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  return (
    <form noValidate className="grid gap-2" onSubmit={submit}>
      <form.AppField name="ubigeo" listeners={{ onChange: ({ value }) => onCode(value) }}>
        {(field) => <field.TextField label="Ubigeo fiscal" inputMode="numeric" maxLength={6} />}
      </form.AppField>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Emitiendo…" : "Emitir boleta de prueba"}
      </Button>
    </form>
  )
}

/** Lo más que pesa el certificado que se manda (el servidor guarda hasta 200 000 en base64). */
const CERTIFICATE_MAX_BYTES = 150_000

const credentialsShape = z.object({
  pfx: z.custom<File | null>().superRefine((file, ctx) => {
    if (!(file instanceof File) || file.size === 0)
      ctx.addIssue({ code: "custom", message: "Elige un certificado .pfx de hasta 150 kB." })
    else if (file.size > CERTIFICATE_MAX_BYTES)
      ctx.addIssue({
        code: "custom",
        message: "El certificado pesa más de 150 kB. Elige un .pfx de hasta 150 kB.",
      })
  }),
  certificatePassword: z.string().max(200, "La contraseña del certificado es demasiado larga."),
  solUser: z
    .string()
    .trim()
    .min(1, "Escribe el usuario secundario.")
    .max(50, "El usuario secundario tiene hasta 50 caracteres."),
  solPassword: z.string().min(1, "Escribe la clave.").max(200, "La clave es demasiado larga."),
  ubigeo: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, "Escribe los seis dígitos del distrito de tu domicilio fiscal."),
})

interface CredentialsBody {
  pfx: string
  certificatePassword: string
  solUser: string
  solPassword: string
  ubigeo: string
}

/**
 * «Tus claves de SUNAT». El certificado (en base64) y las claves viven solo en el formulario y
 * viajan solo en el cuerpo del PUT: nunca en la dirección, en el almacenamiento del navegador ni
 * en un borrador. Al guardar bien se vacían.
 */
function CredentialsForm({
  solUser,
  ubigeo,
  available,
  onSave,
}: {
  solUser: string | null
  /** El ubigeo que ya se escribió en la prueba (valor inicial). */
  ubigeo: string
  available: boolean
  onSave: (body: CredentialsBody) => Promise<void>
}) {
  const [initialUbigeo] = useState(ubigeo)
  const fileInput = useRef<HTMLInputElement>(null)
  const form = useAppForm({
    defaultValues: {
      pfx: null as File | null,
      certificatePassword: "",
      solUser: solUser ?? "",
      solPassword: "",
      ubigeo: initialUbigeo,
    },
    validators: { onSubmit: credentialsShape },
    onSubmit: async ({ value }) => {
      const file = value.pfx as File
      const body = {
        pfx: await encodeCertificate(file),
        certificatePassword: value.certificatePassword,
        solUser: value.solUser.trim(),
        solPassword: value.solPassword,
        ubigeo: value.ubigeo.trim(),
      }
      await onSave(body)
      // Guardado: nada de lo secreto se queda en la pantalla.
      form.reset({
        pfx: null,
        certificatePassword: "",
        solUser: body.solUser,
        solPassword: "",
        ubigeo: body.ubigeo,
      })
      if (fileInput.current) fileInput.current.value = ""
    },
  })
  const submit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  const sending = useStore(form.store, (state) => state.isSubmitting)
  const chosen = useStore(form.store, (state) => state.values.pfx)
  return (
    <form noValidate onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Tus claves de SUNAT</h2>
          <Badge variant="outline">{solUser ? "Guardadas" : "Falta"}</Badge>
        </div>
      </div>
      <fieldset disabled={sending || !available} className="grid gap-3 sm:grid-cols-2">
        <form.AppField name="pfx">
          {(field) => (
            <field.Control label="Elegir el certificado" hideLabel className="sm:col-span-2">
              {(control) => (
                <div className="relative grid min-h-20 place-content-center rounded-xl border border-dashed bg-muted/30 p-3 text-center text-sm focus-within:ring-2 focus-within:ring-ring">
                  <strong>{chosen?.name || "Elegir el certificado"}</strong>
                  <span className="text-muted-foreground">.pfx o .p12</span>
                  <input
                    ref={fileInput}
                    id={control.id}
                    name="pfx"
                    type="file"
                    accept=".pfx,.p12"
                    aria-invalid={control.invalid || undefined}
                    aria-describedby={control.describedBy}
                    className="absolute inset-0 w-full cursor-pointer opacity-0"
                    onBlur={control.onBlur}
                    onChange={(event) => field.handleChange(event.currentTarget.files?.[0] ?? null)}
                  />
                </div>
              )}
            </field.Control>
          )}
        </form.AppField>
        <div className={`gap-3 sm:col-span-2 sm:grid-cols-2 ${chosen ? "grid" : "hidden md:grid"}`}>
          <form.AppField name="certificatePassword">
            {(field) => (
              <field.TextField
                label="Contraseña del certificado"
                type="password"
                autoComplete="off"
                className="sm:col-span-2"
                inputClassName="rounded-lg"
              />
            )}
          </form.AppField>
          <form.AppField name="solUser">
            {(field) => (
              <field.TextField label="Usuario secundario" maxLength={50} inputClassName="rounded-lg" />
            )}
          </form.AppField>
          <form.AppField name="solPassword">
            {(field) => (
              <field.TextField
                label="Clave"
                type="password"
                autoComplete="off"
                inputClassName="rounded-lg"
              />
            )}
          </form.AppField>
          <form.AppField name="ubigeo">
            {(field) => (
              <field.TextField
                label="Ubigeo fiscal"
                description="Emitay pide los seis dígitos del distrito de tu domicilio fiscal."
                inputMode="numeric"
                className="sm:col-span-2"
                inputClassName="rounded-lg"
              />
            )}
          </form.AppField>
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">
          No es tu Clave SOL de siempre: SUNAT pide un usuario secundario. El certificado y las
          claves no se guardan en gestorIA: pasan directo al servicio que firma.
        </p>
        {error ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
          <a
            className="text-sm font-medium text-primary hover:underline"
            href="https://cpe.sunat.gob.pe/certificado-digital"
            target="_blank"
            rel="noreferrer"
          >
            ¿No tienes certificado?
          </a>
          <Button type="submit" className="min-h-11 grow rounded-lg sm:grow-0">
            {sending ? "Revisando…" : "Guardar y revisar"}
          </Button>
        </div>
      </fieldset>
      {!available ? (
        <p className="text-sm text-muted-foreground">
          La emisión electrónica todavía no está disponible.
        </p>
      ) : null}
    </form>
  )
}

type Autosaved = Record<SeriesField, string> & { issueAutomatically: boolean }

const autosavedOf = (state: Settings): Autosaved => ({
  receiptSeries: state.receiptSeries,
  invoiceSeries: state.invoiceSeries,
  creditReceiptSeries: state.creditReceiptSeries,
  creditInvoiceSeries: state.creditInvoiceSeries,
  issueAutomatically: state.issueAutomatically,
})

/**
 * «Numeración» y «Cuándo sale»: no tienen «Guardar». Cada serie se guarda al salir del campo y el
 * modo al tocarlo, una a una y en el orden en que se tocaron (una cola: dos PATCH nunca corren a
 * la vez). Lo que el servidor rechaza se dice en el campo y no se da por guardado.
 */
function AutosavedSettings({
  state,
  save,
}: {
  state: Settings
  /** Manda el cambio y vuelve a leer lo guardado; lanza si el servidor lo rechaza. */
  save: (patch: Partial<Autosaved>) => Promise<void>
}) {
  const saved = useRef<Autosaved>(autosavedOf(state))
  const queue = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    saved.current = autosavedOf(state)
  }, [state])
  const form = useAppForm({ defaultValues: autosavedOf(state) })

  function change(name: keyof Autosaved, raw: string | boolean) {
    const value = typeof raw === "string" ? raw.trim().toUpperCase() : raw
    const run = async () => {
      if (value === saved.current[name]) {
        // Sin cambio de fondo: solo queda escrito como se guardaría («b002 » → «B002»).
        if (typeof value === "string") form.setFieldValue(name as SeriesField, value)
        return
      }
      try {
        await save({ [name]: value })
        saved.current = { ...saved.current, [name]: value }
        form.setFieldValue(name, value as never)
        clearSubmitErrors(form, (field) => field === name)
      } catch (error) {
        const { form: general, fields } = submitErrorOf(error)
        // Un modo que no se pudo guardar vuelve a lo guardado; una serie queda escrita para corregirla.
        if (name === "issueAutomatically") form.setFieldValue(name, saved.current[name])
        addSubmitErrors(form, {
          [name]: fields[name] ?? general ?? Object.values(fields)[0] ?? SUBMIT_ERROR_WORDS.invalid,
        })
      }
    }
    queue.current = queue.current.then(run, run)
    return queue.current
  }

  return (
    <>
      <TaxSettingsSection title="Numeración">
        <div className="grid gap-3 sm:grid-cols-2">
          {series.map(([name, label]) => (
            <form.AppField
              key={name}
              name={name}
              listeners={{ onBlur: ({ value }) => void change(name, value) }}
            >
              {(field) => (
                <field.TextField
                  label={label}
                  maxLength={4}
                  disabled={state.seriesLocked}
                  inputClassName="rounded-lg"
                />
              )}
            </form.AppField>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Cada serie tiene 4 caracteres: las de boletas y sus notas empiezan con B; las de
          facturas y sus notas, con F. Emitay asigna el correlativo (hasta 8 dígitos). Si ya
          emites en otro sistema, usa series distintas para que los números no se crucen.
        </p>
      </TaxSettingsSection>
      <TaxSettingsSection title="Cuándo sale">
        <form.AppField name="issueAutomatically">
          {(field) => (
            <field.Group legend={<span className="sr-only">Cuándo sale</span>}>
              {() => (
                <div className="grid gap-3">
                  {(
                    [
                      [true, "Sola, cuando el pedido queda pagado"],
                      [false, "Cuando yo la emita"],
                    ] as const
                  ).map(([automatic, label]) => (
                    <label
                      key={label}
                      className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${field.state.value === automatic ? "border-primary bg-primary/5" : ""}`}
                    >
                      <input
                        type="radio"
                        className="accent-primary"
                        name="issueWhen"
                        checked={field.state.value === automatic}
                        onChange={() => {
                          field.handleChange(automatic)
                          void change("issueAutomatically", automatic)
                        }}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              )}
            </field.Group>
          )}
        </form.AppField>
        <p className="text-xs text-muted-foreground">
          Tus precios ya incluyen el IGV; el comprobante lo separa solo.
        </p>
      </TaxSettingsSection>
    </>
  )
}

export function TaxSettingsPage() {
  const { store } = useStoreContext()
  const base = `/api/stores/${store.id}`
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
    queryFn: async () => (await api<{ details: StoreProfile }>(`${base}/details`)).details,
  })
  /** Guarda un cambio de «Numeración» o «Cuándo sale» y lee lo guardado; lanza si lo rechazan. */
  async function saveSettings(patch: Partial<Autosaved>) {
    await api(`${base}/settings/tax`, { method: "PATCH", body: patch })
    await query.refetch()
  }
  const documentChoice = useMutation({
    mutationFn: (issuesInvoices: boolean) =>
      api(`${base}/details`, { method: "PATCH", body: { issuesInvoices } }),
    onSuccess: () => details.refetch(),
  })
  async function saveCredentials(body: CredentialsBody) {
    await api(`${base}/settings/tax/credentials`, { method: "PUT", body })
    await query.refetch()
  }
  const trial = useMutation({
    // `requestId` es la clave de idempotencia: cambia solo al salir bien, nunca al fallar.
    mutationFn: (ubigeo: string) =>
      api<{ id: string; number: string; state: string }>(`${base}/settings/tax/trial`, {
        method: "POST",
        body: { ubigeo, requestId: trialId },
      }),
    onSuccess: () => {
      setTrialId(crypto.randomUUID())
      setTrialOpen(false)
    },
  })
  const trialPdf = useMutation({
    mutationFn: async (id: string) => {
      const file = await api<Blob>(`${base}/settings/tax/trial/${id}/pdf`, { as: "blob" })
      const url = URL.createObjectURL(file)
      const link = document.createElement("a")
      link.href = url
      link.download = "boleta-de-prueba.pdf"
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    },
  })
  const disconnect = useMutation({
    mutationFn: () => api(`${base}/settings/tax/disconnect`, { method: "POST" }),
    onSuccess: async () => {
      setConfirmDisconnect(false)
      await query.refetch()
    },
  })
  const state = query.data
  const tax = details.data?.tax
  const problem = documentChoice.error ?? trialPdf.error ?? disconnect.error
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
                  : "Ya puedes emitir boletas de prueba: van al ambiente de prueba de SUNAT y no valen. Para emitir de verdad faltan tus claves de SUNAT. Una vez revisadas, solo se emitirán comprobantes reales para pedidos nuevos.")}
            </p>
          </div>
          <div className="grid gap-4">
            <section className="hidden gap-2 rounded-xl border bg-card p-4 md:grid">
              <div className="flex justify-between">
                <h2 className="font-semibold">Tu empresa</h2>
                {tax?.taxId && <Badge variant="outline">Listo</Badge>}
              </div>
              <span className="text-sm text-muted-foreground">RUC</span>
              <p className="rounded-lg border px-3 py-2">
                {tax?.taxId ?? "Falta el RUC en Datos de la tienda"}
              </p>
              <p className="text-sm text-muted-foreground">
                {[tax?.legalName, tax?.fiscalAddress].filter(Boolean).join(" · ") || store.name}
              </p>
              <p className="text-xs text-muted-foreground">Viene de Datos de la tienda.</p>
            </section>
            <CredentialsForm
              solUser={state.solUser}
              ubigeo={trialCode}
              available={state.available}
              onSave={saveCredentials}
            />
            <section className="grid gap-3 rounded-xl border bg-card p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">Prueba</h2>
                <Badge variant="outline">En prueba</Badge>
              </div>
              {trial.data ? (
                <div className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
                  <div className="flex justify-between gap-3">
                    <span>Boleta de prueba</span>
                    <span>
                      <strong>{trial.data.number}</strong> · numeración de prueba, aparte
                    </span>
                  </div>
                  <div className="flex justify-between gap-3" role="status">
                    <span>Resultado</span>
                    <span>
                      {trial.data.state === "accepted" || trial.data.state === "observed"
                        ? "Aceptada (prueba)"
                        : trial.data.state === "rejected"
                          ? "Rechazada (prueba)"
                          : "En espera (prueba)"}
                    </span>
                  </div>
                  {["accepted", "observed"].includes(trial.data.state) && (
                    <Button
                      variant="ghost"
                      className="justify-self-end rounded-lg"
                      disabled={trialPdf.isPending}
                      onClick={() => trialPdf.mutate(trial.data.id)}
                    >
                      Ver el PDF de prueba ›
                    </Button>
                  )}
                </div>
              ) : null}
              {trialOpen ? (
                <TrialForm
                  code={trialCode}
                  onCode={setTrialCode}
                  pending={trial.isPending}
                  onIssue={async (ubigeo) => {
                    await trial.mutateAsync(ubigeo)
                  }}
                />
              ) : state.available ? (
                <Button
                  variant="outline"
                  className="justify-self-end rounded-lg"
                  type="button"
                  disabled={trial.isPending}
                  onClick={() => (trialCode ? trial.mutate(trialCode) : setTrialOpen(true))}
                >
                  {trial.isPending
                    ? "Emitiendo…"
                    : trial.data
                      ? "Emitir otra de prueba"
                      : "Emitir boleta de prueba"}
                </Button>
              ) : null}
            </section>
          </div>
          <div className="grid gap-4">
            <TaxSettingsSection title="Qué emites">
              <div className="flex items-start gap-3">
                <Switch aria-label="Boletas" checked disabled />
                <div>
                  <strong>Boletas</strong>
                  <p className="text-xs text-muted-foreground">Siempre, a toda clienta.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Switch
                  aria-label="Facturas"
                  checked={Boolean(tax?.issuesInvoices)}
                  disabled={!canInvoice || documentChoice.isPending}
                  onCheckedChange={(checked) => documentChoice.mutate(checked)}
                />
                <div>
                  <strong>Facturas</strong>
                  <p className="text-xs text-muted-foreground">
                    Solo si la clienta la pide con su RUC.{" "}
                    {tax?.regime === "rmt"
                      ? "Tu régimen (MYPE Tributario) permite dar factura."
                      : tax?.invoiceBlock}
                  </p>
                </div>
              </div>
              <p className="rounded-lg bg-muted/40 p-2 text-xs text-muted-foreground">
                En Nuevo RUS no se puede dar factura: el interruptor queda apagado y la clienta no
                ve «¿Necesitas factura?».
              </p>
            </TaxSettingsSection>
            <AutosavedSettings state={state} save={saveSettings} />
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
