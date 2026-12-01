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
import { useStore } from "@tanstack/react-form"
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
import { StoreHeader, useStoreContext } from "./stores"

export const CULQI_KEY = (storeId: string) => ["culqi", storeId]
const CULQI_PANEL = "https://culqipanel.culqi.com/login"
const CULQI_SCRIPT = "https://js.culqi.com/checkout-js"

export type CulqiMethod = "card" | "yape" | "wallet" | "mobile_banking" | "agent" | "installments"

/** Las formas de pago de Culqi, en el orden en que se muestran, con su nombre para la persona. */
export const CULQI_METHODS: { id: CulqiMethod; label: string; short: string }[] = [
  { id: "card", label: "Tarjeta de crédito o débito", short: "Tarjeta" },
  { id: "yape", label: "Yape", short: "Yape" },
  { id: "wallet", label: "Billeteras con QR (Yape, Plin y otras)", short: "Billeteras" },
  { id: "mobile_banking", label: "Banca móvil", short: "Banca móvil" },
  { id: "agent", label: "Agentes y bodegas (efectivo)", short: "Agentes" },
  { id: "installments", label: "Cuotas con Cuotéalo", short: "Cuotas" },
]

/** Los nombres cortos de las formas encendidas, para la línea de la fila. */
export function culqiMethodsLine(methods: CulqiMethod[]): string {
  return CULQI_METHODS.filter((method) => methods.includes(method.id))
    .map((method) => method.short)
    .join(" · ")
}

interface CulqiStatus {
  available: boolean
  webhookURL?: string
  connection: {
    state: "conectada" | "vencida" | "sin_permiso"
    mode: "test" | "live"
    hint: string
    connectedAt: string
    inUse: boolean
    methods: CulqiMethod[]
  } | null
  trial: {
    id: string
    amountCents: number
    createdAt: string
    paidAt: string | null
    paidCents: number | null
  } | null
}

export function CulqiPage() {
  const { store } = useStoreContext()
  return (
    <>
      <IntegrationsCrumb name="Culqi" />
      <StoreHeader title="Culqi" />
      <GatewaySwitchNotice
        storeId={store.id}
        provider="culqi"
        canEdit={store.permissions.includes("settings")}
      />
      <CulqiCard
        storeId={store.id}
        currency={store.currency}
        canEdit={store.permissions.includes("settings")}
      />
    </>
  )
}

/* ------------------------------------------------- la ventana de Culqi (Checkout) */

/** Lo mínimo que usamos de la ventana de pago de Culqi (su biblioteca no trae tipos). */
interface CulqiCheckoutInstance {
  token?: { id: string; email?: string }
  error?: { user_message?: string }
  culqi: () => void
  open: () => void
  close: () => void
}

interface CulqiCheckoutConfig {
  settings: { title: string; currency: string; amount: number }
  options: { lang: string; paymentMethods: Record<string, boolean> }
}

declare global {
  interface Window {
    CulqiCheckout?: new (publicKey: string, config: CulqiCheckoutConfig) => CulqiCheckoutInstance
  }
}

const WINDOW_FAILED =
  "No se pudo abrir la ventana de Culqi. Revisa tu conexión e inténtalo de nuevo."

class WindowError extends Error {}

let scriptLoading: Promise<void> | null = null

/** Baja la biblioteca de Culqi una sola vez; si falla, la próxima vez vuelve a intentar. */
function loadCulqiScript(): Promise<void> {
  if (window.CulqiCheckout) return Promise.resolve()
  scriptLoading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script")
    script.src = CULQI_SCRIPT
    script.async = true
    script.onload = () =>
      window.CulqiCheckout ? resolve() : reject(new WindowError(WINDOW_FAILED))
    script.onerror = () => reject(new WindowError(WINDOW_FAILED))
    document.head.appendChild(script)
  }).catch((error: unknown) => {
    scriptLoading = null
    document.querySelector(`script[src="${CULQI_SCRIPT}"]`)?.remove()
    throw error
  })
  return scriptLoading
}

type TrialOutcome =
  | { kind: "paid" }
  | { kind: "declined"; message: string }
  | { kind: "in_doubt"; message: string }
  | { kind: "error"; message: string }

type ChargeResult =
  | { kind: "paid"; trial: unknown }
  | { kind: "declined"; message: string }
  | { kind: "in_doubt"; message: string }

const IN_DOUBT =
  "No sabemos si el pago de prueba entró. Míralo en CulqiPanel, en Transacciones, antes de probar otra vez."

/**
 * «Probar con S/ 1»: el servidor prepara el pago, la ventana de Culqi toma la tarjeta (nunca
 * pasa por gestorIA) y el servidor cobra con la llave secreta. Un doble toque no abre dos
 * ventanas ni cobra dos veces; si no se sabe si entró, no se vuelve a cobrar solo.
 */
function useCulqiTrial(storeId: string) {
  const queryClient = useQueryClient()
  const starting = useRef(false)
  const charging = useRef(false)
  const [preparing, setPreparing] = useState(false)
  const [paying, setPaying] = useState(false)
  const [opened, setOpened] = useState(false)
  const [outcome, setOutcome] = useState<TrialOutcome | null>(null)
  // La tarjeta ya se leyó pero Culqi no mandó el correo: se pide antes de cobrar.
  const [needEmail, setNeedEmail] = useState<{ trialId: string; sourceId: string } | null>(null)

  const charge = async (trialId: string, sourceId: string, email: string) => {
    if (charging.current) return
    charging.current = true
    setPaying(true)
    setNeedEmail(null)
    try {
      const result = await api<ChargeResult>(
        `/api/stores/${storeId}/payment-gateways/culqi/trial/${trialId}/charge`,
        { method: "POST", body: { sourceId, email } },
      )
      setOutcome(result.kind === "paid" ? { kind: "paid" } : result)
      await Promise.all(
        GATEWAY_RELATED_KEYS(storeId).map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
    } catch (error) {
      // Un rechazo del servidor se dice tal cual; si la respuesta no llegó, no se sabe si entró.
      setOutcome({
        kind: "error",
        message: error instanceof ApiError ? submitErrorMessage(error) : IN_DOUBT,
      })
    } finally {
      charging.current = false
      setPaying(false)
    }
  }

  const start = async () => {
    if (starting.current) return
    starting.current = true
    setPreparing(true)
    setOutcome(null)
    setNeedEmail(null)
    try {
      const prepared = await api<{
        trial: { id: string; amountCents: number }
        currency: string
        title: string
        publicKey: string
      }>(`/api/stores/${storeId}/payment-gateways/culqi/trial`, { method: "POST" })
      await loadCulqiScript()
      const Checkout = window.CulqiCheckout
      if (!Checkout) throw new WindowError(WINDOW_FAILED)
      const culqi = new Checkout(prepared.publicKey, {
        settings: {
          title: prepared.title,
          currency: prepared.currency,
          amount: prepared.trial.amountCents,
        },
        options: {
          lang: "auto",
          paymentMethods: {
            tarjeta: true,
            yape: false,
            billetera: false,
            bancaMovil: false,
            agente: false,
            cuotealo: false,
          },
        },
      })
      culqi.culqi = () => {
        if (culqi.token) {
          const sourceId = culqi.token.id
          const email = culqi.token.email?.trim()
          culqi.close()
          if (email) void charge(prepared.trial.id, sourceId, email)
          else setNeedEmail({ trialId: prepared.trial.id, sourceId })
        } else if (culqi.error) {
          setOutcome({
            kind: "error",
            message: culqi.error.user_message ?? "Culqi no pudo leer la tarjeta.",
          })
        }
      }
      culqi.open()
      setOpened(true)
      await queryClient.invalidateQueries({ queryKey: CULQI_KEY(storeId) })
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

  return { start, charge, preparing, paying, opened, outcome, needEmail }
}

/* ---------------------------------------------------------------- la pantalla */

function CulqiCard({
  storeId,
  currency,
  canEdit,
}: {
  storeId: string
  currency: string
  canEdit: boolean
}) {
  const status = useQuery({
    queryKey: CULQI_KEY(storeId),
    queryFn: () => api<CulqiStatus>(`/api/stores/${storeId}/payment-gateways/culqi`),
  })
  const trial = useCulqiTrial(storeId)
  const [removing, setRemoving] = useState(false)
  const [keys, setKeys] = useState<"test" | "live" | null>(null)
  const data = status.data
  const connection = data?.connection ?? null
  const trialLabel = money(data?.trial?.amountCents ?? trialCents(currency), currency)

  let body: ReactNode
  if (status.isPending) body = <LoadingState message="Mirando cómo está tu Culqi…" />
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
        Conectar Culqi todavía no está disponible en gestorIA. Mientras tanto, cobra a tu número o
        al recibir.
      </p>
    )
  else if (!connection)
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold">Cobrar en línea</span>
          <span className="text-sm text-muted-foreground">
            El dinero llega a tu cuenta de Culqi, no a gestorIA. Puedes desconectarla cuando
            quieras.
          </span>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Button className="min-h-11" onClick={() => setKeys("test")}>
              <KeyRound aria-hidden />
              Conectar Culqi
            </Button>
            <ExternalTextLink href="https://culqi.com">
              ¿No tienes cuenta? Créala en Culqi
            </ExternalTextLink>
            <ExternalTextLink href="https://culqi.com/precios">
              Ver las tarifas de Culqi
            </ExternalTextLink>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Lo conecta el Dueño o un Administrador.</p>
        )}
        <p className="text-xs text-muted-foreground">
          Copias dos llaves de tu CulqiPanel y las pegas aquí: te guiamos paso a paso, sin saber
          programar. Empieza en modo prueba, con un cobro de {trialLabel}.
        </p>
      </div>
    )
  else {
    const test = connection.mode === "test"
    const broken = connection.state !== "conectada"
    body = (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2 font-semibold">
              Culqi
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
              Llave terminada en ••{connection.hint} · {culqiMethodsLine(connection.methods ?? [])}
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
                    disabled={trial.preparing || trial.paying}
                    aria-busy={trial.preparing || trial.paying || undefined}
                    onClick={() => void trial.start()}
                  >
                    {trial.preparing ? "Abriendo Culqi…" : `Probar con ${trialLabel}`}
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
            Culqi ya no reconoce tu llave secreta: pudiste renovarla en CulqiPanel. Toca «Volver a
            conectar» y pega las llaves de nuevo.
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
            webhookURL={data?.webhookURL}
            canEdit={canEdit}
          />
        ) : null}
        {canEdit ? (
          <div>
            <Button
              variant="ghost"
              className="min-h-11 text-danger"
              size="sm"
              onClick={() => setRemoving(true)}
            >
              Desconectar Culqi
            </Button>
          </div>
        ) : null}
      </div>
    )
  }
  return (
    <section
      aria-labelledby="culqi-link"
      className="elevated overflow-hidden rounded-xl border bg-card"
    >
      <div className="px-5 py-4">
        <h2 id="culqi-link" className="font-semibold">
          Tu cuenta para cobrar en línea
        </h2>
        <p className="text-sm text-muted-foreground">
          La clienta paga con tarjeta y Culqi confirma el pago.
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
 * Cada forma de pago de Culqi con su interruptor. Guarda al momento con la lista completa; si
 * falla, vuelve como estaba y lo dice. Siempre queda al menos una encendida.
 */
function MethodsPanel({
  storeId,
  methods,
  webhookURL,
  canEdit,
}: {
  storeId: string
  methods: CulqiMethod[]
  webhookURL: string | undefined
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (next: CulqiMethod[]) =>
      api<{ methods: CulqiMethod[] }>(`/api/stores/${storeId}/payment-gateways/culqi/methods`, {
        method: "PUT",
        body: { methods: next },
      }),
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: CULQI_KEY(storeId) })
      const before = queryClient.getQueryData<CulqiStatus>(CULQI_KEY(storeId))
      queryClient.setQueryData<CulqiStatus>(CULQI_KEY(storeId), (old) =>
        old?.connection ? { ...old, connection: { ...old.connection, methods: next } } : old,
      )
      return { before }
    },
    onError: (error, _next, context) => {
      queryClient.setQueryData(CULQI_KEY(storeId), context?.before)
      toast.error(submitErrorMessage(error))
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: CULQI_KEY(storeId) }),
  })
  const toggle = (id: CulqiMethod, on: boolean) => {
    const next = CULQI_METHODS.map((method) => method.id).filter((candidate) =>
      candidate === id ? on : methods.includes(candidate),
    )
    if (next.length > 0) save.mutate(next)
  }
  const lastOne = methods.length === 1
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (!webhookURL) return
    try {
      await navigator.clipboard.writeText(webhookURL)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error("No se pudo copiar. Selecciona la dirección y cópiala a mano.")
    }
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <b className="text-sm">Formas de pago</b>
      <ul className="flex flex-col">
        {CULQI_METHODS.map((method) => {
          const on = methods.includes(method.id)
          const locked = on && lastOne
          const hintId = `culqi-method-${method.id}-hint`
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
        Enciende solo las que tu cuenta de Culqi tiene activadas. La clienta verá estas en la
        ventana de Culqi.
      </p>
      {webhookURL ? (
        <div className="flex flex-col gap-2 border-t pt-3">
          <b className="text-sm">
            Para que los pagos con billeteras, banca móvil, agentes y cuotas se confirmen al
            instante
          </b>
          <div className="flex flex-wrap gap-2">
            <Input
              readOnly
              aria-label="Dirección para los avisos de Culqi"
              className="min-h-11 min-w-0 flex-1 font-mono text-xs"
              value={webhookURL}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button className="min-h-11" variant="outline" onClick={() => void copy()}>
              {copied ? "Copiado" : "Copiar"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            En CulqiPanel › Eventos › Webhooks, toca «Añadir», pega esta dirección y marca los
            eventos de órdenes. Sin esto también se confirman, pero pueden tardar unos minutos.
          </p>
        </div>
      ) : null}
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

const keysShape = z.object({ publicKey: z.string(), secretKey: z.string() })

/** Lo que se nota al pegar, antes de enviar: el servidor es quien decide. */
function keyHints(mode: "test" | "live", publicKey: string, secretKey: string): string[] {
  const hints: string[] = []
  const pub = publicKey.trim()
  const sec = secretKey.trim()
  if (sec.startsWith("pk_"))
    hints.push(
      "Esa es otra vez la pública (empieza con pk_). Toca «Ver» en la fila de la llave secreta y copia la que empieza con sk_.",
    )
  if (pub.startsWith("sk_"))
    hints.push("Esa es la secreta (empieza con sk_). Aquí va la pública, la que empieza con pk_.")
  const wrong = mode === "test" ? "live" : "test"
  if (
    (pub.startsWith("pk_") || sec.startsWith("sk_")) &&
    (pub.includes(`_${wrong}_`) || sec.includes(`_${wrong}_`))
  )
    hints.push(
      mode === "test"
        ? "Esas llaves son de verdad (dicen «live»). Para probar usa las de prueba (dicen «test»)."
        : "Esas llaves son de prueba (dicen «test»). Para cobrar de verdad usa las de producción (dicen «live»).",
    )
  return hints
}

/**
 * Conectar Culqi con sus dos llaves, copiadas de CulqiPanel. El servidor las revisa con Culqi
 * antes de guardarlas, las guarda cifradas y nunca las devuelve; el modo (prueba o de verdad) se
 * sabe por la llave.
 */
function KeysDrawer({
  storeId,
  currency,
  mode,
  onClose,
}: {
  storeId: string
  currency: string
  mode: "test" | "live"
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const real = mode === "live"
  const save = useMutation({
    mutationFn: (keys: { publicKey: string; secretKey: string }) =>
      api(`/api/stores/${storeId}/payment-gateways/culqi/keys`, {
        method: "POST",
        body: { mode, publicKey: keys.publicKey.trim(), secretKey: keys.secretKey.trim() },
      }),
  })
  const form = useAppForm({
    defaultValues: { publicKey: "", secretKey: "" },
    validators: { onSubmit: keysShape },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      await Promise.all(
        GATEWAY_RELATED_KEYS(storeId).map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      )
      toast.success(
        real ? "Listo: ya cobras de verdad con Culqi" : "Culqi conectado en modo prueba",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const publicKey = useStore(form.store, (s) => s.values.publicKey)
  const secretKey = useStore(form.store, (s) => s.values.secretKey)
  const hints = keyHints(mode, publicKey, secretKey)
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      {...surface}
      open
      title={real ? "Cobrar de verdad con Culqi" : "Conectar Culqi"}
      description="Se guardan cifradas. Nunca se muestran enteras."
      onClose={onClose}
      submitLabel="Probar y guardar"
    >
      <FieldGroup className="gap-5">
        <ol className="flex flex-col gap-3 text-sm">
          <Step n={1}>
            Entra a CulqiPanel con tu cuenta.{" "}
            <a
              href={CULQI_PANEL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1 font-medium text-primary hover:underline"
            >
              Abrir CulqiPanel
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </Step>
          <Step n={2}>
            {real
              ? "Abre Desarrollo › API Keys, con el ambiente de producción."
              : "Abre Desarrollo › API Keys."}
          </Step>
          <Step n={3}>
            Copia la llave pública (empieza con pk_) y, en la fila de la llave secreta, toca «Ver» y
            copia la que empieza con sk_.
          </Step>
        </ol>
        <form.AppField name="publicKey">
          {(field) => (
            <field.TextField
              label="Llave pública"
              placeholder={real ? "pk_live_…" : "pk_test_…"}
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
            />
          )}
        </form.AppField>
        <form.AppField name="secretKey">
          {(field) => (
            <field.TextField
              label="Llave secreta"
              type="password"
              placeholder={real ? "sk_live_…" : "sk_test_…"}
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
            />
          )}
        </form.AppField>
        {hints.length > 0 ? (
          <div role="status" className="flex flex-col gap-1 text-sm text-warning">
            {hints.map((hint) => (
              <p key={hint}>{hint}</p>
            ))}
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Prueba o de verdad se sabe por la llave: si dice «test» es de prueba; si dice «live», de
          verdad.
          {real
            ? ""
            : ` En modo prueba nada se cobra de verdad: pruebas con un cobro de ${money(trialCents(currency), currency)}.`}
        </p>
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
  trial: CulqiStatus["trial"]
  currency: string
  flow: ReturnType<typeof useCulqiTrial>
  canEdit: boolean
}) {
  const paid = Boolean(trial?.paidAt)
  const steps: { done: boolean; text: string }[] = [
    { done: flow.opened || paid, text: "Abres la ventana de Culqi en gestorIA" },
    {
      done: paid,
      text: "Pagas con la tarjeta de prueba de Culqi (4111 1111 1111 1111, 09/30, CVV 123)",
    },
    {
      done: paid,
      text: paid
        ? `gestorIA cobra con tu llave secreta y Culqi responde: entró ${money(trial?.paidCents ?? 0, currency)}`
        : "gestorIA cobra con tu llave secreta y Culqi responde si entró",
    },
    { done: paid, text: "Queda pagado, sin que nadie confirme" },
  ]
  const [email, setEmail] = useState("")
  const askEmail = flow.needEmail
  const submitEmail = (event: FormEvent) => {
    event.preventDefault()
    if (askEmail && email.includes("@"))
      void flow.charge(askEmail.trialId, askEmail.sourceId, email.trim())
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <b className="flex-1 text-sm">
          {trial ? `Pago de prueba · ${money(trial.amountCents, currency)}` : "La prueba"}
        </b>
        {trial?.paidAt ? (
          <Badge variant="success">Pagado solo · {when(trial.paidAt)}</Badge>
        ) : flow.paying ? (
          <Badge variant="outline">Cobrando…</Badge>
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
      {askEmail && canEdit ? (
        <form onSubmit={submitEmail} className="flex flex-col gap-2">
          <Label htmlFor="culqi-trial-email">Correo para el pago de prueba</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="culqi-trial-email"
              type="email"
              autoComplete="email"
              className="min-h-11 w-full max-w-72"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Button
              className="min-h-11"
              type="submit"
              disabled={!email.includes("@") || flow.paying}
            >
              Cobrar la prueba
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Culqi no mandó el correo de la tarjeta y lo necesita para cobrar.
          </p>
        </form>
      ) : null}
      {flow.outcome && flow.outcome.kind !== "paid" ? (
        <p
          role="alert"
          className={`rounded-lg px-3 py-2 text-sm ${flow.outcome.kind === "in_doubt" ? "bg-warning-soft" : "bg-danger-soft"}`}
        >
          {flow.outcome.message}
        </p>
      ) : null}
      {flow.opened && !paid && !flow.paying && !flow.outcome && !askEmail ? (
        <p role="status" className="rounded-lg bg-surface-muted px-3 py-2 text-sm">
          Si la ventana de Culqi no te deja pagar, ciérrala: suele ser que la llave pública no es de
          la misma cuenta que la secreta. Cópialas otra vez de CulqiPanel › Desarrollo › API Keys y
          vuelve a probar.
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
      api<{ inUse: GatewayProvider | null }>(`/api/stores/${storeId}/payment-gateways/culqi`, {
        method: "DELETE",
      }),
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      open
      dock={false}
      title="Desconectar Culqi"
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
                ? "Culqi desconectado"
                : inUse
                  ? `Culqi desconectado. Ahora cobras con ${GATEWAY_NAMES[inUse]}`
                  : "Culqi desconectado. Ya no cobras en línea",
            )
            onClose()
          },
        })
      }}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>
          Sofi deja de cobrar con Culqi. Si Culqi cobraba en línea, desde ahora cobra la otra
          pasarela conectada.
        </p>
        <p className="text-muted-foreground">
          Tu cuenta de Culqi no cambia: puedes volver a conectarla cuando quieras.
        </p>
      </div>
    </FormDrawer>
  )
}
