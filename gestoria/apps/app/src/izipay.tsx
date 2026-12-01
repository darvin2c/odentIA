import { Badge, Button, FieldGroup, Input, Label, toast } from "@odentia/ui"
import { Switch } from "@odentia/ui/components/switch"
import {
  ErrorState,
  FormDrawer,
  LoadingState,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Check, CircleDashed, ExternalLink, KeyRound } from "lucide-react"
import { type FormEvent, type ReactNode, useRef, useState } from "react"
import { z } from "zod"
import { IntegrationsCrumb } from "./integrations-crumb"
import { ApiError, api } from "./lib/api"
import { GATEWAY_NAMES, GATEWAY_RELATED_KEYS, type GatewayProvider } from "./lib/integrations"
import { when } from "./lib/orders"
import { money } from "./lib/store"
import { trialCents } from "./mercado-pago"
import { GatewaySwitchNotice } from "./gateway-switch"
import { StoreHeader, useMe, useStoreContext } from "./stores"

export const IZIPAY_KEY = (storeId: string) => ["izipay", storeId]
const IZIPAY_PANEL_TEST = "https://sandbox-panel.izipay.pe"
const IZIPAY_PANEL_LIVE = "https://panel.izipay.pe"
const IZIPAY_TARIFFS = "https://www.izipay.pe/pdf/tarifario"

export type IzipayMethod = "card" | "yape" | "wallet" | "plin" | "apple_pay"

/** Las formas de pago de Izipay, en el orden en que se muestran, con su nombre para la persona. */
export const IZIPAY_METHODS: { id: IzipayMethod; label: string; short: string }[] = [
  { id: "card", label: "Tarjeta de crédito o débito", short: "Tarjeta" },
  { id: "yape", label: "Yape", short: "Yape" },
  { id: "wallet", label: "QR (billeteras)", short: "QR" },
  { id: "plin", label: "Plin", short: "Plin" },
  { id: "apple_pay", label: "Apple Pay", short: "Apple Pay" },
]

/** Los nombres cortos de las formas encendidas, para la línea de la fila. */
export function izipayMethodsLine(methods: IzipayMethod[]): string {
  return IZIPAY_METHODS.filter((method) => methods.includes(method.id))
    .map((method) => method.short)
    .join(" · ")
}

interface IzipayStatus {
  available: boolean
  offered?: IzipayMethod[]
  webhookURL?: string
  connection: {
    state: "conectada" | "vencida" | "sin_permiso"
    mode: "test" | "live"
    hint: string
    merchantCode: string
    connectedAt: string
    inUse: boolean
    methods: IzipayMethod[]
  } | null
  trial: {
    id: string
    amountCents: number
    createdAt: string
    paidAt: string | null
    paidCents: number | null
  } | null
}

export function IzipayPage() {
  const { store } = useStoreContext()
  return (
    <>
      <IntegrationsCrumb name="Izipay" />
      <StoreHeader title="Izipay" />
      <GatewaySwitchNotice
        storeId={store.id}
        provider="izipay"
        canEdit={store.permissions.includes("settings")}
      />
      <IzipayCard
        storeId={store.id}
        currency={store.currency}
        canEdit={store.permissions.includes("settings")}
      />
    </>
  )
}

/* ------------------------------------------------- la ventana de Izipay (su botón de pagos) */

/** Lo que la ventana de Izipay necesita para abrirse; lo manda el servidor. */
interface IzipayWindow {
  sdkURL: string
  token: string
  keyRSA: string
  merchantCode: string
  transactionId: string
  orderNumber: string
  amount: string
  currency: string
  payMethod: string
  urlIPN: string
}

/** Lo mínimo que usamos de la ventana de pago de Izipay (su biblioteca no trae tipos). */
interface IzipayConfig {
  transactionId: string
  action: "pay"
  merchantCode: string
  order: {
    orderNumber: string
    currency: string
    amount: string
    processType: "AT"
    merchantBuyerId: string
    dateTimeTransaction: string
    payMethod: string
  }
  billing: {
    firstName: string
    lastName: string
    email: string
    phoneNumber: string
    street: string
    city: string
    state: string
    country: string
    postalCode: string
    documentType: string
    document: string
  }
  render: { typeForm: "pop-up" }
  urlIPN: string
}

interface IzipayCheckoutInstance {
  LoadForm: (options: {
    authorization: string
    keyRSA: string
    callbackResponse: (response: unknown) => void
  }) => void
}

declare global {
  interface Window {
    Izipay?: new (options: { config: IzipayConfig }) => IzipayCheckoutInstance
  }
}

const WINDOW_FAILED =
  "No se pudo abrir la ventana de Izipay. Revisa tu conexión e inténtalo de nuevo."

class WindowError extends Error {}

let scriptLoading: { url: string; promise: Promise<void> } | null = null

/** Baja la biblioteca de Izipay una sola vez; si falla, la próxima vez vuelve a intentar. */
function loadIzipayScript(url: string): Promise<void> {
  if (window.Izipay) return Promise.resolve()
  if (!url.startsWith("https://")) return Promise.reject(new WindowError(WINDOW_FAILED))
  if (scriptLoading?.url === url) return scriptLoading.promise
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script")
    script.src = url
    script.async = true
    script.onload = () => (window.Izipay ? resolve() : reject(new WindowError(WINDOW_FAILED)))
    script.onerror = () => reject(new WindowError(WINDOW_FAILED))
    document.head.appendChild(script)
  }).catch((error: unknown) => {
    scriptLoading = null
    for (const script of document.querySelectorAll("script"))
      if (script.src === url) script.remove()
    throw error
  })
  scriptLoading = { url, promise }
  return promise
}

/** Nombre y apellido para la ventana: la primera palabra y el resto. */
function splitName(full: string): { firstName: string; lastName: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean)
  return { firstName: parts[0] ?? "Prueba", lastName: parts.slice(1).join(" ") || "gestorIA" }
}

type TrialOutcome =
  | { kind: "paid" }
  | { kind: "pending"; message: string }
  | { kind: "in_doubt"; message: string }
  | { kind: "error"; message: string }

const IN_DOUBT =
  "No sabemos si el pago de prueba entró. Míralo en tu panel de Izipay antes de probar otra vez."

/**
 * «Probar con S/ 1»: el servidor prepara el pago, la ventana de Izipay toma la tarjeta (nunca pasa
 * por gestorIA) y después el servidor le pregunta a Izipay si entró. Un doble toque no abre dos
 * ventanas; si no se sabe si entró, no se vuelve a cobrar solo.
 */
function useIzipayTrial(storeId: string) {
  const queryClient = useQueryClient()
  const me = useMe()
  const starting = useRef(false)
  const [preparing, setPreparing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [opened, setOpened] = useState(false)
  const [outcome, setOutcome] = useState<TrialOutcome | null>(null)
  const [needEmail, setNeedEmail] = useState(false)
  const person = me.data?.person
  const knownEmail = person?.email?.trim() ?? ""

  const refresh = () =>
    Promise.all(
      GATEWAY_RELATED_KEYS(storeId).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    )

  const confirm = async (trialId: string) => {
    setConfirming(true)
    try {
      // «Pendiente»: Izipay todavía no responde; se vuelve a preguntar unas veces, sin cobrar nada.
      for (let attempt = 0; attempt < 5; attempt++) {
        const result = await api<{ kind: "paid" | "pending" | "in_doubt"; message?: string }>(
          `/api/stores/${storeId}/payment-gateways/izipay/trial/${trialId}/confirm`,
          { method: "POST" },
        )
        if (result.kind === "paid") {
          setOutcome({ kind: "paid" })
          await refresh()
          return
        }
        if (result.kind === "in_doubt") {
          setOutcome({ kind: "in_doubt", message: result.message ?? IN_DOUBT })
          return
        }
        setOutcome({
          kind: "pending",
          message: result.message ?? "Izipay todavía no confirma el pago. Seguimos mirando…",
        })
        await new Promise((resolve) => setTimeout(resolve, 3000))
      }
    } catch (error) {
      setOutcome({
        kind: "error",
        message: error instanceof ApiError ? submitErrorMessage(error) : IN_DOUBT,
      })
    } finally {
      setConfirming(false)
    }
  }

  const start = async (typedEmail?: string) => {
    if (starting.current) return
    const email = (typedEmail ?? knownEmail).trim()
    if (!email) {
      setNeedEmail(true)
      return
    }
    starting.current = true
    setPreparing(true)
    setOutcome(null)
    setNeedEmail(false)
    try {
      const prepared = await api<{ trial: { id: string }; window: IzipayWindow }>(
        `/api/stores/${storeId}/payment-gateways/izipay/trial`,
        { method: "POST" },
      )
      const win = prepared.window
      await loadIzipayScript(win.sdkURL)
      const Izipay = window.Izipay
      if (!Izipay) throw new WindowError(WINDOW_FAILED)
      const { firstName, lastName } = splitName(person?.name ?? "")
      const checkout = new Izipay({
        config: {
          transactionId: win.transactionId,
          action: "pay",
          merchantCode: win.merchantCode,
          order: {
            orderNumber: win.orderNumber,
            currency: win.currency,
            amount: win.amount,
            processType: "AT",
            merchantBuyerId: win.merchantCode,
            dateTimeTransaction: `${Date.now()}000`,
            payMethod: win.payMethod,
          },
          billing: {
            firstName,
            lastName,
            email,
            phoneNumber: "999999999",
            street: "-",
            city: "Lima",
            state: "Lima",
            country: "PE",
            postalCode: "15000",
            documentType: "DNI",
            document: "00000000",
          },
          render: { typeForm: "pop-up" },
          urlIPN: win.urlIPN,
        },
      })
      checkout.LoadForm({
        authorization: win.token,
        keyRSA: win.keyRSA,
        callbackResponse: () => void confirm(prepared.trial.id),
      })
      setOpened(true)
      await queryClient.invalidateQueries({ queryKey: IZIPAY_KEY(storeId) })
    } catch (error) {
      setOutcome({
        kind: "error",
        message: error instanceof WindowError ? error.message : submitErrorMessage(error),
      })
    } finally {
      starting.current = false
      setPreparing(false)
    }
  }

  return { start, preparing, confirming, opened, outcome, needEmail }
}

/* ---------------------------------------------------------------- la pantalla */

function IzipayCard({
  storeId,
  currency,
  canEdit,
}: {
  storeId: string
  currency: string
  canEdit: boolean
}) {
  const status = useQuery({
    queryKey: IZIPAY_KEY(storeId),
    queryFn: () => api<IzipayStatus>(`/api/stores/${storeId}/payment-gateways/izipay`),
  })
  const trial = useIzipayTrial(storeId)
  const [removing, setRemoving] = useState(false)
  const [keys, setKeys] = useState<"test" | "live" | null>(null)
  const data = status.data
  const connection = data?.connection ?? null
  const trialLabel = money(data?.trial?.amountCents ?? trialCents(currency), currency)

  let body: ReactNode
  if (status.isPending) body = <LoadingState message="Mirando cómo está tu Izipay…" />
  else if (status.isError)
    body = (
      <ErrorState
        className="[&_button]:min-h-11"
        error={status.error}
        onRetry={() => void status.refetch()}
      />
    )
  else if (!data?.available && !connection)
    body = (
      <p className="text-sm text-muted-foreground">
        Conectar Izipay todavía no está disponible en gestorIA. Mientras tanto, cobra a tu número o
        al recibir.
      </p>
    )
  else if (!connection)
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold">Cobrar en línea</span>
          <span className="text-sm text-muted-foreground">
            El dinero llega a tu cuenta de Izipay, no a gestorIA. Puedes desconectarla cuando
            quieras.
          </span>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Button className="min-h-11" onClick={() => setKeys("test")}>
              <KeyRound aria-hidden />
              Conectar Izipay
            </Button>
            <ExternalTextLink href="https://www.izipay.pe">
              ¿No tienes cuenta? Créala en Izipay
            </ExternalTextLink>
            <ExternalTextLink href={IZIPAY_TARIFFS}>Ver las tarifas de Izipay</ExternalTextLink>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Lo conecta el Dueño o un Administrador.</p>
        )}
        <p className="text-xs text-muted-foreground">
          Copias cuatro datos de tu panel de Izipay y los pegas aquí: te guiamos paso a paso, sin
          saber programar. Empieza en modo prueba, con un cobro de {trialLabel}.
        </p>
      </div>
    )
  else {
    const test = connection.mode === "test"
    const broken = connection.state !== "conectada"
    const busy = trial.preparing || trial.confirming
    body = (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2 font-semibold">
              Izipay
              {connection.inUse ? <Badge variant="soft">En uso</Badge> : null}
              {broken ? (
                <Badge variant="destructive">Se cayó</Badge>
              ) : test ? (
                <Badge variant="warning">Modo prueba</Badge>
              ) : (
                <Badge variant="success">Conectado</Badge>
              )}
            </span>
            <span className="text-sm text-muted-foreground">
              Comercio {connection.merchantCode} · {izipayMethodsLine(connection.methods ?? [])}
            </span>
          </div>
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              {broken ? (
                <Button className="min-h-11" onClick={() => setKeys(connection.mode)}>
                  Volver a conectar
                </Button>
              ) : test ? (
                <>
                  <Button
                    className="min-h-11"
                    variant="outline"
                    disabled={busy}
                    aria-busy={busy || undefined}
                    onClick={() => void trial.start()}
                  >
                    {trial.preparing ? "Abriendo Izipay…" : `Probar con ${trialLabel}`}
                  </Button>
                  <Button className="min-h-11" onClick={() => setKeys("live")}>
                    Cobrar de verdad
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        {broken ? (
          <p role="status" className="rounded-lg bg-danger-soft px-3 py-2 text-sm">
            Izipay ya no reconoce tus claves: pudiste renovarlas en tu panel. Toca «Volver a
            conectar» y pega los datos de nuevo.
          </p>
        ) : test ? (
          <TrialPanel
            trial={data?.trial ?? null}
            currency={currency}
            flow={trial}
            canEdit={canEdit}
          />
        ) : null}
        {!broken ? (
          <MethodsPanel
            storeId={storeId}
            methods={connection.methods ?? ["card"]}
            canEdit={canEdit}
          />
        ) : null}
        <div className="flex flex-wrap items-center gap-x-4">
          <ExternalTextLink href={IZIPAY_TARIFFS}>Ver las tarifas de Izipay</ExternalTextLink>
          {canEdit ? (
            <Button
              variant="ghost"
              className="min-h-11 text-danger"
              size="sm"
              onClick={() => setRemoving(true)}
            >
              Desconectar Izipay
            </Button>
          ) : null}
        </div>
      </div>
    )
  }
  return (
    <section
      aria-labelledby="izipay-link"
      className="elevated overflow-hidden rounded-xl border bg-card"
    >
      <div className="px-5 py-4">
        <h2 id="izipay-link" className="font-semibold">
          Tu cuenta para cobrar en línea
        </h2>
        <p className="text-sm text-muted-foreground">
          La clienta paga en la ventana de Izipay, dentro de la página de su pedido.
        </p>
      </div>
      <div className="border-t px-5 py-4">{body}</div>
      {removing ? (
        <DisconnectDrawer
          storeId={storeId}
          wasInUse={Boolean(connection?.inUse)}
          onClose={() => setRemoving(false)}
        />
      ) : null}
      {keys ? (
        <KeysDrawer
          storeId={storeId}
          currency={currency}
          mode={keys}
          onClose={() => setKeys(null)}
        />
      ) : null}
    </section>
  )
}

/* ------------------------------------------------------------ las formas de pago */

/**
 * Cada forma de pago de Izipay con su interruptor. Guarda al momento con la lista completa; si
 * falla, vuelve como estaba y lo dice. Siempre queda al menos una encendida.
 */
function MethodsPanel({
  storeId,
  methods,
  canEdit,
}: {
  storeId: string
  methods: IzipayMethod[]
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (next: IzipayMethod[]) =>
      api<{ methods: IzipayMethod[] }>(`/api/stores/${storeId}/payment-gateways/izipay/methods`, {
        method: "PUT",
        body: { methods: next },
      }),
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: IZIPAY_KEY(storeId) })
      const before = queryClient.getQueryData<IzipayStatus>(IZIPAY_KEY(storeId))
      queryClient.setQueryData<IzipayStatus>(IZIPAY_KEY(storeId), (old) =>
        old?.connection ? { ...old, connection: { ...old.connection, methods: next } } : old,
      )
      return { before }
    },
    onError: (error, _next, context) => {
      queryClient.setQueryData(IZIPAY_KEY(storeId), context?.before)
      toast.error(submitErrorMessage(error))
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: IZIPAY_KEY(storeId) }),
  })
  const toggle = (id: IzipayMethod, on: boolean) => {
    const next = IZIPAY_METHODS.map((method) => method.id).filter((candidate) =>
      candidate === id ? on : methods.includes(candidate),
    )
    if (next.length > 0) save.mutate(next)
  }
  const lastOne = methods.length === 1
  return (
    <div className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <b className="text-sm">Formas de pago</b>
      <ul className="flex flex-col">
        {IZIPAY_METHODS.map((method) => {
          const on = methods.includes(method.id)
          const locked = on && lastOne
          const hintId = `izipay-method-${method.id}-hint`
          return (
            <li
              key={method.id}
              className="flex min-h-11 items-center justify-between gap-3 border-t py-1 first:border-t-0"
            >
              <span className="min-w-0 text-sm">{method.label}</span>
              {canEdit ? (
                <>
                  <Switch
                    className="after:-inset-y-3.5"
                    checked={on}
                    disabled={locked}
                    title={locked ? "Deja al menos una encendida" : undefined}
                    aria-label={`${method.label}: ${on ? "encendido" : "apagado"}`}
                    aria-describedby={locked ? hintId : undefined}
                    onCheckedChange={(next) => toggle(method.id, next)}
                  />
                  {locked ? (
                    <span id={hintId} className="sr-only">
                      Deja al menos una encendida
                    </span>
                  ) : null}
                </>
              ) : (
                <Badge variant="outline">{on ? "Encendido" : "Apagado"}</Badge>
              )}
            </li>
          )
        })}
      </ul>
      <p className="text-xs text-muted-foreground">
        Enciende solo las que tu cuenta de Izipay tiene activadas.
      </p>
    </div>
  )
}

function ExternalTextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1 text-sm text-primary hover:underline"
    >
      {children}
      <ExternalLink aria-hidden className="size-3.5" />
    </a>
  )
}

/* -------------------------------------------------------------------- las llaves */

const keysShape = z.object({
  merchantCode: z.string(),
  apiKey: z.string(),
  hashKey: z.string(),
  publicKey: z.string(),
})

/**
 * Conectar Izipay con sus cuatro datos, copiados de su panel. El servidor los revisa con Izipay
 * antes de guardarlos, guarda las claves cifradas y nunca las devuelve. Primero se prueba; «Cobrar
 * de verdad» abre este mismo cajón en modo de verdad, con los datos del panel de producción.
 */
function KeysDrawer({
  storeId,
  currency,
  mode: firstMode,
  onClose,
}: {
  storeId: string
  currency: string
  mode: "test" | "live"
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<"test" | "live">(firstMode)
  const real = mode === "live"
  const save = useMutation({
    mutationFn: (keys: z.infer<typeof keysShape>) =>
      api(`/api/stores/${storeId}/payment-gateways/izipay/keys`, {
        method: "POST",
        body: {
          mode,
          merchantCode: keys.merchantCode.trim(),
          apiKey: keys.apiKey.trim(),
          hashKey: keys.hashKey.trim(),
          publicKey: keys.publicKey.trim(),
        },
      }),
  })
  const form = useAppForm({
    defaultValues: { merchantCode: "", apiKey: "", hashKey: "", publicKey: "" },
    validators: { onSubmit: keysShape },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      await Promise.all(
        GATEWAY_RELATED_KEYS(storeId).map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      toast.success(
        real ? "Listo: ya cobras de verdad con Izipay" : "Izipay conectado en modo prueba",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      {...surface}
      open
      title={real ? "Cobrar de verdad con Izipay" : "Conectar Izipay"}
      description="Se guardan cifradas. Nunca se muestran enteras."
      onClose={onClose}
      submitLabel="Probar y guardar"
    >
      <FieldGroup className="gap-5">
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="sr-only">Con qué datos cobras</legend>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant={real ? "outline" : "default"}
              aria-pressed={!real}
              onClick={() => setMode("test")}
            >
              Prueba
            </Button>
            <Button
              type="button"
              variant={real ? "default" : "outline"}
              aria-pressed={real}
              onClick={() => setMode("live")}
            >
              De verdad
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {real
              ? "Con los datos de producción, el dinero entra de verdad a tu cuenta."
              : `En modo prueba nada se cobra de verdad: pruebas con un cobro de ${money(trialCents(currency), currency)}.`}
          </p>
        </fieldset>
        <ol className="flex flex-col gap-3 text-sm">
          <Step n={1}>
            Entra a tu panel de Izipay.{" "}
            <a
              href={real ? IZIPAY_PANEL_LIVE : IZIPAY_PANEL_TEST}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1 font-medium text-primary hover:underline"
            >
              {real ? "Abrir panel.izipay.pe" : "Abrir sandbox-panel.izipay.pe"}
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </Step>
          <Step n={2}>Abre Desarrolladores › Claves.</Step>
          <Step n={3}>Copia estos cuatro datos y pégalos aquí.</Step>
        </ol>
        <form.AppField name="merchantCode">
          {(field) => (
            <field.TextField
              label="Código de comercio"
              placeholder="4001834"
              autoComplete="off"
              inputMode="numeric"
              spellCheck={false}
              inputClassName="font-mono text-xs"
            />
          )}
        </form.AppField>
        <form.AppField name="apiKey">
          {(field) => (
            <field.TextField
              label="Clave API"
              description="La del nuevo botón de pagos"
              type="password"
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
            />
          )}
        </form.AppField>
        <form.AppField name="hashKey">
          {(field) => (
            <field.TextField
              label="Clave Hash"
              type="password"
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
            />
          )}
        </form.AppField>
        <form.AppField name="publicKey">
          {(field) => (
            <field.TextareaField
              label="Clave pública"
              placeholder="-----BEGIN PUBLIC KEY-----"
              autoComplete="off"
              spellCheck={false}
              rows={5}
              textareaClassName="font-mono text-xs"
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-muted text-xs font-semibold"
      >
        {n}
      </span>
      <span className="min-w-0 pt-0.5">{children}</span>
    </li>
  )
}

/* ------------------------------------------------------------------- la prueba */

/** «Probar con S/ 1»: los pasos de la prueba, cada uno cuando de verdad pasó. */
function TrialPanel({
  trial,
  currency,
  flow,
  canEdit,
}: {
  trial: IzipayStatus["trial"]
  currency: string
  flow: ReturnType<typeof useIzipayTrial>
  canEdit: boolean
}) {
  const paid = Boolean(trial?.paidAt)
  const steps: { done: boolean; text: string }[] = [
    { done: flow.opened || paid, text: "Abres la ventana de Izipay en gestorIA" },
    { done: paid, text: "Pagas con una tarjeta de prueba de Izipay" },
    {
      done: paid,
      text: paid
        ? `gestorIA le pregunta a Izipay y responde: entró ${money(trial?.paidCents ?? 0, currency)}`
        : "gestorIA le pregunta a Izipay si el pago entró",
    },
    { done: paid, text: "Queda pagado, sin que nadie confirme" },
  ]
  const [email, setEmail] = useState("")
  const submitEmail = (event: FormEvent) => {
    event.preventDefault()
    if (email.includes("@")) void flow.start(email.trim())
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <b className="flex-1 text-sm">
          {trial ? `Pago de prueba · ${money(trial.amountCents, currency)}` : "La prueba"}
        </b>
        {trial?.paidAt ? (
          <Badge variant="success">Pagado solo · {when(trial.paidAt)}</Badge>
        ) : flow.confirming ? (
          <Badge variant="outline">Mirando con Izipay…</Badge>
        ) : null}
      </div>
      <ol className="flex flex-col gap-1.5 text-sm">
        {steps.map((step) => (
          <li key={step.text} className="flex items-center gap-2">
            {step.done ? (
              <Check aria-hidden className="size-4 shrink-0 text-success" />
            ) : (
              <CircleDashed aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span className={step.done ? undefined : "text-muted-foreground"}>
              {step.text}
              <span className="sr-only">{step.done ? " (hecho)" : " (falta)"}</span>
            </span>
          </li>
        ))}
      </ol>
      {flow.needEmail && canEdit ? (
        <form onSubmit={submitEmail} className="flex flex-col gap-2">
          <Label htmlFor="izipay-trial-email">Correo para el pago de prueba</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="izipay-trial-email"
              type="email"
              autoComplete="email"
              className="min-h-11 w-full max-w-72"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Button
              className="min-h-11"
              type="submit"
              disabled={!email.includes("@") || flow.preparing}
            >
              Abrir la prueba
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Izipay pide un correo para abrir su ventana de pago.
          </p>
        </form>
      ) : null}
      {flow.outcome && flow.outcome.kind !== "paid" ? (
        <p
          role="alert"
          className={`rounded-lg px-3 py-2 text-sm ${flow.outcome.kind === "error" ? "bg-danger-soft" : "bg-warning-soft"}`}
        >
          {flow.outcome.message}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        En modo prueba nada se cobra de verdad. Cuando te guste, toca «Cobrar de verdad».
      </p>
    </div>
  )
}

/* -------------------------------------------------------------- desconectar */

function DisconnectDrawer({
  storeId,
  wasInUse,
  onClose,
}: {
  storeId: string
  wasInUse: boolean
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () =>
      api<{ inUse: GatewayProvider | null }>(`/api/stores/${storeId}/payment-gateways/izipay`, {
        method: "DELETE",
      }),
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      open
      dock={false}
      title="Desconectar Izipay"
      onClose={onClose}
      submitLabel="Desconectar"
      isSubmitting={remove.isPending}
      error={remove.isError ? submitErrorMessage(remove.error) : null}
      onSubmit={(event) => {
        event.preventDefault()
        remove.mutate(undefined, {
          onSuccess: async ({ inUse }) => {
            await Promise.all(
              GATEWAY_RELATED_KEYS(storeId).map((queryKey) =>
                queryClient.invalidateQueries({ queryKey }),
              ),
            )
            toast.success(
              !wasInUse
                ? "Izipay desconectado"
                : inUse
                  ? `Izipay desconectado. Ahora cobras con ${GATEWAY_NAMES[inUse]}`
                  : "Izipay desconectado. Ya no cobras en línea",
            )
            onClose()
          },
        })
      }}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>
          Sofi deja de cobrar con Izipay. Si Izipay cobraba en línea, desde ahora cobra la otra
          pasarela conectada.
        </p>
        <p className="text-muted-foreground">
          Tu cuenta de Izipay no cambia: puedes volver a conectarla cuando quieras.
        </p>
      </div>
    </FormDrawer>
  )
}
