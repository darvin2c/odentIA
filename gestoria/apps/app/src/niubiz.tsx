import { Badge, Button, FieldGroup, toast } from "@odentia/ui"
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
import { type ReactNode, useRef, useState } from "react"
import { z } from "zod"
import { IntegrationsCrumb } from "./integrations-crumb"
import { ApiError, api } from "./lib/api"
import { GATEWAY_NAMES, GATEWAY_RELATED_KEYS, type GatewayProvider } from "./lib/integrations"
import { when } from "./lib/orders"
import { money } from "./lib/store"
import { trialCents } from "./mercado-pago"
import { GatewaySwitchNotice } from "./gateway-switch"
import { StoreHeader, useStoreContext } from "./stores"

export const NIUBIZ_KEY = (storeId: string) => ["niubiz", storeId]
const NIUBIZ_PORTAL = "https://comercio.niubiz.com.pe/"

export type NiubizMethodId = "card" | "yape" | "plin" | "wallet" | "installments" | "pagoefectivo"
type NiubizMethodState = "works" | "contract" | "blocked"

/** Cada forma de la ventana de Niubiz con su nombre y el porqué de su estado (sin interruptores). */
const NIUBIZ_METHOD_LABELS: Record<NiubizMethodId, string> = {
  card: "Tarjeta de crédito o débito",
  yape: "Yape",
  plin: "Plin",
  wallet: "QR de billeteras",
  installments: "Cuotas y Cuotéalo",
  pagoefectivo: "PagoEfectivo",
}

const NIUBIZ_STATE_TEXT: Record<NiubizMethodState, { badge: string; why: string }> = {
  works: {
    badge: "Funciona",
    why: "Funciona: Niubiz responde al cobrar si lo aprobó y gestorIA revisa el monto y la moneda antes de darlo por pagado.",
  },
  contract: {
    badge: "Depende de tu contrato",
    why: "Depende de tu contrato: las enciende Niubiz en tu comercio; gestorIA no puede encenderlas ni apagarlas. Si Niubiz las muestra, el pago pasa por la misma aprobación que la tarjeta.",
  },
  blocked: {
    badge: "No funciona",
    why: "No funciona con gestorIA: Niubiz avisa ese pago sin firma y no deja consultarlo, así que no podemos comprobar que se pagó. Si aparece en tu ventana, pídele a Niubiz que lo quite; si una clienta lo elige, la página le pide pagar de otra forma.",
  },
}

/** Lo que se dice de la forma de cobrar en la fila de Integraciones. */
export const NIUBIZ_METHODS_LINE = "Tarjeta y lo que tu contrato con Niubiz tenga"

interface NiubizStatus {
  available: boolean
  methods: { id: NiubizMethodId; state: NiubizMethodState }[]
  connection: {
    state: "conectada" | "vencida" | "sin_permiso"
    mode: "test" | "live"
    merchantId: string | null
    connectedAt: string
    inUse: boolean
  } | null
  trial: {
    id: string
    amountCents: number
    createdAt: string
    paidAt: string | null
    paidCents: number | null
  } | null
}

export function NiubizPage() {
  const { store } = useStoreContext()
  return (
    <>
      <IntegrationsCrumb name="Niubiz" />
      <StoreHeader title="Niubiz" />
      <GatewaySwitchNotice
        storeId={store.id}
        provider="niubiz"
        canEdit={store.permissions.includes("settings")}
      />
      <NiubizCard
        storeId={store.id}
        currency={store.currency}
        canEdit={store.permissions.includes("settings")}
      />
    </>
  )
}

/* ------------------------------------------------- la ventana de Niubiz (su botón de pagos) */

/** Lo que la ventana de Niubiz necesita para abrirse; lo manda el servidor. */
interface NiubizWindow {
  provider: "niubiz"
  sdkURL: string
  sessionToken: string
  merchantId: string
  purchaseNumber: string
  amount: number
  currency: string
}

/** Lo que devuelve la ventana al terminar (su biblioteca no trae tipos). */
interface NiubizCompleteParams {
  transactionToken?: string
  channel?: string
}

/** Lo mínimo que usamos de la ventana de Niubiz. */
interface VisanetCheckoutApi {
  configure: (options: {
    sessiontoken: string
    channel: "web"
    merchantid: string
    purchasenumber: string
    /** Con dos decimales, como lo pide Niubiz («1.00»). */
    amount: string
    expirationminutes: string
    timeouturl: string
    merchantlogo: string
    formbuttoncolor: string
    complete: (params: NiubizCompleteParams) => void
  }) => void
  open: () => void
}

declare global {
  interface Window {
    VisanetCheckout?: VisanetCheckoutApi
  }
}

/** Solo las bibliotecas que Niubiz publica (pruebas y producción). */
const NIUBIZ_SDK_PREFIXES = [
  "https://static-content-qas.vnforapps.com/",
  "https://static-content.vnforapps.com/",
]

const WINDOW_FAILED =
  "No se pudo abrir la ventana de Niubiz. Revisa tu conexión e inténtalo de nuevo."

class WindowError extends Error {}

let scriptLoading: { url: string; promise: Promise<void> } | null = null

/** Baja la biblioteca de Niubiz una sola vez; si falla, la próxima vez vuelve a intentar. */
function loadNiubizScript(url: string): Promise<void> {
  if (!NIUBIZ_SDK_PREFIXES.some((prefix) => url.startsWith(prefix)))
    return Promise.reject(new WindowError(WINDOW_FAILED))
  if (window.VisanetCheckout) return Promise.resolve()
  if (scriptLoading?.url === url) return scriptLoading.promise
  const promise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script")
    script.src = url
    script.async = true
    script.onload = () =>
      window.VisanetCheckout ? resolve() : reject(new WindowError(WINDOW_FAILED))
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

type TrialOutcome =
  | { kind: "paid" }
  | { kind: "declined"; message: string }
  | { kind: "in_doubt"; message: string }
  | { kind: "error"; message: string }

const IN_DOUBT =
  "No sabemos si el pago de prueba entró. Míralo en el portal de pruebas de Niubiz antes de probar otra vez."

const PAGOEFECTIVO_TRIAL =
  "PagoEfectivo no lo puede comprobar gestorIA: Niubiz avisa ese pago sin firma. Para la prueba, paga con una tarjeta de prueba."

/**
 * «Probar con S/ 1»: el servidor prepara el pago, la ventana de Niubiz toma la tarjeta (nunca pasa
 * por gestorIA) y al terminar el servidor le pide a Niubiz que lo autorice, una vez. Un doble toque
 * no abre dos ventanas; si no se sabe si entró, no se vuelve a cobrar solo.
 */
function useNiubizTrial(storeId: string) {
  const queryClient = useQueryClient()
  const starting = useRef(false)
  const [preparing, setPreparing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [opened, setOpened] = useState(false)
  const [outcome, setOutcome] = useState<TrialOutcome | null>(null)

  const refresh = () =>
    Promise.all(
      GATEWAY_RELATED_KEYS(storeId).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    )

  const confirm = async (trialId: string, transactionToken: string, purchaseNumber: string) => {
    setConfirming(true)
    try {
      const result = await api<{ kind: "paid" | "declined" | "in_doubt"; message?: string }>(
        `/api/stores/${storeId}/payment-gateways/niubiz/trial/${trialId}/confirm`,
        { method: "POST", body: { transactionToken, purchaseNumber } },
      )
      if (result.kind === "paid") setOutcome({ kind: "paid" })
      else if (result.kind === "declined")
        setOutcome({
          kind: "declined",
          message: result.message ?? "Niubiz no aprobó el pago de prueba.",
        })
      else setOutcome({ kind: "in_doubt", message: result.message ?? IN_DOUBT })
      await refresh()
    } catch (error) {
      setOutcome({
        kind: "error",
        message: error instanceof ApiError ? submitErrorMessage(error) : IN_DOUBT,
      })
    } finally {
      setConfirming(false)
    }
  }

  const start = async () => {
    if (starting.current) return
    starting.current = true
    setPreparing(true)
    setOutcome(null)
    try {
      const prepared = await api<{ trial: { id: string }; window: NiubizWindow }>(
        `/api/stores/${storeId}/payment-gateways/niubiz/trial`,
        { method: "POST" },
      )
      const win = prepared.window
      await loadNiubizScript(win.sdkURL)
      const checkout = window.VisanetCheckout
      if (!checkout) throw new WindowError(WINDOW_FAILED)
      checkout.configure({
        sessiontoken: win.sessionToken,
        channel: "web",
        merchantid: win.merchantId,
        purchasenumber: win.purchaseNumber,
        amount: win.amount.toFixed(2),
        expirationminutes: "20",
        timeouturl: location.href,
        merchantlogo: "",
        formbuttoncolor: "#000000",
        complete: (params) => {
          if (params.transactionToken && params.channel !== "pagoefectivo")
            void confirm(prepared.trial.id, params.transactionToken, win.purchaseNumber)
          else if (params.channel === "pagoefectivo")
            setOutcome({ kind: "error", message: PAGOEFECTIVO_TRIAL })
        },
      })
      checkout.open()
      setOpened(true)
      await queryClient.invalidateQueries({ queryKey: NIUBIZ_KEY(storeId) })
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

  return { start, preparing, confirming, opened, outcome }
}

/* ---------------------------------------------------------------- la pantalla */

function NiubizCard({
  storeId,
  currency,
  canEdit,
}: {
  storeId: string
  currency: string
  canEdit: boolean
}) {
  const status = useQuery({
    queryKey: NIUBIZ_KEY(storeId),
    queryFn: () => api<NiubizStatus>(`/api/stores/${storeId}/payment-gateways/niubiz`),
  })
  const trial = useNiubizTrial(storeId)
  const [removing, setRemoving] = useState(false)
  const [keys, setKeys] = useState<"test" | "live" | null>(null)
  const data = status.data
  const connection = data?.connection ?? null
  const trialLabel = money(data?.trial?.amountCents ?? trialCents(currency), currency)

  let body: ReactNode
  if (status.isPending) body = <LoadingState message="Mirando cómo está tu Niubiz…" />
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
        Conectar Niubiz todavía no está disponible en gestorIA. Mientras tanto, cobra a tu número o
        al recibir.
      </p>
    )
  else if (!connection)
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold">Cobrar en línea</span>
          <span className="text-sm text-muted-foreground">
            El dinero llega a tu cuenta de Niubiz, no a gestorIA. Puedes desconectarla cuando
            quieras.
          </span>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Button className="min-h-11" onClick={() => setKeys("test")}>
              <KeyRound aria-hidden />
              Conectar Niubiz
            </Button>
            <ExternalTextLink href="https://www.niubiz.com.pe">
              ¿No tienes cuenta? Pídela en Niubiz
            </ExternalTextLink>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Lo conecta el Dueño o un Administrador.</p>
        )}
        <p className="text-xs text-muted-foreground">
          Pegas tres datos que te dio Niubiz: te guiamos paso a paso, sin saber programar. Empieza
          en modo prueba, con un cobro de {trialLabel}.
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
              Niubiz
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
              Comercio {connection.merchantId ?? "—"} · {NIUBIZ_METHODS_LINE}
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
                    {trial.preparing ? "Abriendo Niubiz…" : `Probar con ${trialLabel}`}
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
            Niubiz ya no reconoce tu usuario o tu contraseña de la API: pudieron cambiarlos. Toca
            «Volver a conectar» y pega los datos de nuevo.
          </p>
        ) : test ? (
          <TrialPanel trial={data?.trial ?? null} currency={currency} flow={trial} />
        ) : null}
        {!broken ? <MethodsPanel methods={data?.methods ?? []} /> : null}
        <div className="flex flex-wrap items-center gap-x-4">
          {canEdit ? (
            <Button
              variant="ghost"
              className="min-h-11 text-danger"
              size="sm"
              onClick={() => setRemoving(true)}
            >
              Desconectar Niubiz
            </Button>
          ) : null}
        </div>
      </div>
    )
  }
  return (
    <section
      aria-labelledby="niubiz-link"
      className="elevated overflow-hidden rounded-xl border bg-card"
    >
      <div className="px-5 py-4">
        <h2 id="niubiz-link" className="font-semibold">
          Tu cuenta para cobrar en línea
        </h2>
        <p className="text-sm text-muted-foreground">
          La clienta paga en la ventana de Niubiz, dentro de la página de su pedido.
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

/* ------------------------------------------------------------ lo que cobra gestorIA */

/**
 * «Qué cobra gestorIA con Niubiz»: cada forma de la ventana con su estado y el porqué. No hay
 * interruptores: las formas las enciende Niubiz en el contrato del comercio.
 */
function MethodsPanel({ methods }: { methods: NiubizStatus["methods"] }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <b className="text-sm">Qué cobra gestorIA con Niubiz</b>
      <ul className="flex flex-col">
        {methods.map((method) => {
          const text = NIUBIZ_STATE_TEXT[method.state]
          return (
            <li
              key={method.id}
              className="flex flex-col gap-1 border-t py-2 first:border-t-0 first:pt-0"
            >
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {NIUBIZ_METHOD_LABELS[method.id] ?? method.id}
                <Badge
                  variant={
                    method.state === "works"
                      ? "success"
                      : method.state === "blocked"
                        ? "destructive"
                        : "outline"
                  }
                >
                  {text.badge}
                </Badge>
              </span>
              <span className="text-sm text-muted-foreground">{text.why}</span>
            </li>
          )
        })}
      </ul>
      <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm">
        Si se corta al cobrar: Niubiz no deja consultar un pago. El pedido queda "en duda" y lo
        revisas en el portal de Niubiz (comercio.niubiz.com.pe) con "Revisé el pago con tarjeta".
      </p>
      <p className="text-sm text-muted-foreground">
        Tarifas: Niubiz no publica una página de tarifas; te las da en tu contrato.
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
  merchantId: z.string(),
  user: z.string(),
  password: z.string(),
})

/**
 * Conectar Niubiz con sus tres datos. El servidor los revisa con Niubiz antes de guardarlos, guarda
 * la contraseña cifrada y nunca la devuelve. Primero se prueba; «Cobrar de verdad» abre este mismo
 * cajón en modo de verdad, con los datos de producción.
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
      api(`/api/stores/${storeId}/payment-gateways/niubiz/keys`, {
        method: "POST",
        body: {
          mode,
          merchantId: keys.merchantId.trim(),
          user: keys.user.trim(),
          password: keys.password,
        },
      }),
  })
  const form = useAppForm({
    defaultValues: { merchantId: "", user: "", password: "" },
    validators: { onSubmit: keysShape },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      await Promise.all(
        GATEWAY_RELATED_KEYS(storeId).map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      toast.success(
        real ? "Listo: ya cobras de verdad con Niubiz" : "Niubiz conectado en modo prueba",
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
      title={real ? "Cobrar de verdad con Niubiz" : "Conectar Niubiz"}
      description="La contraseña se guarda cifrada. Nunca se muestra."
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
            Ten a mano lo que te entregó Niubiz al darte tu comercio.{" "}
            <a
              href={NIUBIZ_PORTAL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1 font-medium text-primary hover:underline"
            >
              Abrir el portal de Niubiz
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </Step>
          <Step n={2}>
            Usa los datos {real ? "de producción" : "de pruebas"}: no se mezclan con los del otro
            ambiente.
          </Step>
          <Step n={3}>Pega aquí estos tres datos.</Step>
        </ol>
        <form.AppField name="merchantId">
          {(field) => (
            <field.TextField
              label="Código de comercio"
              description="Son 9 números."
              placeholder="456879852"
              autoComplete="off"
              inputMode="numeric"
              spellCheck={false}
              inputClassName="font-mono text-xs"
            />
          )}
        </form.AppField>
        <form.AppField name="user">
          {(field) => (
            <field.TextField
              label="Usuario de la API"
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
            />
          )}
        </form.AppField>
        <form.AppField name="password">
          {(field) => (
            <field.TextField
              label="Contraseña de la API"
              type="password"
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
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
}: {
  trial: NiubizStatus["trial"]
  currency: string
  flow: ReturnType<typeof useNiubizTrial>
}) {
  const paid = Boolean(trial?.paidAt)
  const steps: { done: boolean; text: string }[] = [
    { done: flow.opened || paid, text: "Abres la ventana de Niubiz en gestorIA" },
    { done: paid, text: "Pagas con una tarjeta de prueba de Niubiz" },
    {
      done: paid,
      text: paid
        ? `gestorIA le pide a Niubiz que lo autorice y responde: entró ${money(trial?.paidCents ?? 0, currency)}`
        : "gestorIA le pide a Niubiz que autorice el pago",
    },
    { done: paid, text: "Queda pagado, sin que nadie confirme" },
  ]
  return (
    <div className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <b className="flex-1 text-sm">
          {trial ? `Pago de prueba · ${money(trial.amountCents, currency)}` : "La prueba"}
        </b>
        {trial?.paidAt ? (
          <Badge variant="success">Pagado solo · {when(trial.paidAt)}</Badge>
        ) : flow.confirming ? (
          <Badge variant="outline">Mirando con Niubiz…</Badge>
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
      api<{ inUse: GatewayProvider | null }>(`/api/stores/${storeId}/payment-gateways/niubiz`, {
        method: "DELETE",
      }),
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      open
      dock={false}
      title="Desconectar Niubiz"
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
                ? "Niubiz desconectado"
                : inUse
                  ? `Niubiz desconectado. Ahora cobras con ${GATEWAY_NAMES[inUse]}`
                  : "Niubiz desconectado. Ya no cobras en línea",
            )
            onClose()
          },
        })
      }}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>
          Sofi deja de cobrar con Niubiz. Si Niubiz cobraba en línea, desde ahora cobra la otra
          pasarela conectada.
        </p>
        <p className="text-muted-foreground">
          Tu cuenta de Niubiz no cambia: puedes volver a conectarla cuando quieras.
        </p>
      </div>
    </FormDrawer>
  )
}
