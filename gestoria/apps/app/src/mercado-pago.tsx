import { Badge, Button, FieldGroup, toast } from "@odentia/ui"
import {
  addSubmitErrors,
  clearSubmitErrors,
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
import { type ReactNode, useRef, useState } from "react"
import { z } from "zod"
import { IntegrationsCrumb } from "./integrations-crumb"
import { ApiError, api } from "./lib/api"
import { when } from "./lib/orders"
import type { LinkStatus } from "./lib/payment-methods"
import { fractionDigits, money } from "./lib/store"
import { GatewaySwitchNotice } from "./gateway-switch"
import { StoreHeader, useStoreContext } from "./stores"

const LINK_KEY = (storeId: string) => ["link-de-pago", storeId]

export function MercadoPagoPage() {
  const { store } = useStoreContext()
  return (
    <>
      <IntegrationsCrumb name="Mercado Pago" />
      <StoreHeader title="Mercado Pago" />
      <GatewaySwitchNotice
        storeId={store.id}
        provider="mercadopago"
        canEdit={store.permissions.includes("settings")}
      />
      <LinkCard
        storeId={store.id}
        currency={store.currency}
        canEdit={store.permissions.includes("settings")}
      />
    </>
  )
}

/* ---------------------------------------------------------- el link: Mercado Pago */

/** Lo que vale el link de prueba: una unidad de la moneda (S/ 1), como lo crea el servidor. */
export const trialCents = (currency: string) => 10 ** fractionDigits(currency)

function LinkCard({
  storeId,
  currency,
  canEdit,
}: {
  storeId: string
  currency: string
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: LINK_KEY(storeId),
    queryFn: () => api<LinkStatus>(`/api/stores/${storeId}/payment-link`),
    // Mientras espera el pago de prueba (de los últimos 15 minutos), mira cada 5 segundos si
    // Mercado Pago avisó.
    refetchInterval: (query) => {
      const trial = query.state.data?.trial
      const recent = trial && Date.now() - new Date(trial.createdAt).getTime() < 15 * 60_000
      return recent && !trial.paidAt ? 5000 : false
    },
  })
  const connect = useMutation({
    mutationFn: (mode: "test" | "live") =>
      api<{ url: string }>(`/api/stores/${storeId}/payment-link/connect`, {
        method: "POST",
        body: { mode },
      }),
    onSuccess: ({ url }) => {
      window.location.assign(url)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  // Un doble toque llega antes de que el botón se vea ocupado: el segundo no sale (y si sale, el
  // servidor devuelve el mismo link).
  const trialSent = useRef(false)
  const trial = useMutation({
    mutationFn: () =>
      api<{ trial: NonNullable<LinkStatus["trial"]> }>(`/api/stores/${storeId}/payment-link/test`, {
        method: "POST",
      }),
    // El link se abre con «Abrir el link de prueba»: abrirlo solo, tras esperar, lo bloquea el navegador.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: LINK_KEY(storeId) }),
    onError: (error) => toast.error(submitErrorMessage(error)),
    onSettled: () => {
      trialSent.current = false
    },
  })
  const tryLink = () => {
    if (trialSent.current) return
    trialSent.current = true
    trial.mutate()
  }
  const [removing, setRemoving] = useState(false)
  // El cajón de las claves: para conectar en prueba o para «Cobrar de verdad».
  const [keys, setKeys] = useState<"test" | "live" | null>(null)
  const data = status.data
  const connection = data?.connection ?? null
  // Entrar a la cuenta necesita la aplicación de gestorIA en Mercado Pago; si no está, o si la
  // tienda se conectó con sus claves, todo sigue por las claves.
  const byKeys = !data?.accountDoor || connection?.via === "keys"
  const reconnect = (mode: "test" | "live") => (byKeys ? setKeys(mode) : connect.mutate(mode))

  let body: ReactNode
  if (status.isPending) body = <LoadingState message="Mirando cómo está tu Mercado Pago…" />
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
        Conectar Mercado Pago todavía no está disponible en gestorIA. Mientras tanto, cobra a tu
        número o al recibir.
      </p>
    )
  else if (!connection)
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="font-semibold">Cobrar en línea</span>
            <span className="text-sm text-muted-foreground">
              El dinero llega a tu cuenta de Mercado Pago, no a gestorIA. Puedes desconectarla
              cuando quieras.
            </span>
          </div>
        </div>
        {canEdit ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button
                className="min-h-11 bg-[#00b1ea] text-white hover:bg-[#009fd3]"
                disabled={connect.isPending}
                onClick={() => reconnect("test")}
              >
                {byKeys ? <KeyRound aria-hidden /> : null}
                {byKeys
                  ? "Conectar con mis claves"
                  : connect.isPending
                    ? "Abriendo Mercado Pago…"
                    : "Conectar con Mercado Pago"}
              </Button>
              <a
                href="https://www.mercadopago.com.pe"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center text-sm text-primary hover:underline"
              >
                ¿No tienes cuenta? Créala gratis en Mercado Pago, con tu DNI.
              </a>
            </div>
            {data?.accountDoor ? (
              <button
                type="button"
                className="min-h-11 w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                onClick={() => setKeys("test")}
              >
                ¿Prefieres usar tus propias claves?
              </button>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Lo conecta el Dueño o un Administrador.</p>
        )}
        <p className="text-xs text-muted-foreground">
          {data?.accountDoor
            ? "Entras con tu cuenta y das permiso para crear los cobros y ver si se pagaron. No copias ninguna clave."
            : "Copias una clave de tu panel de Mercado Pago y la pegas aquí: te guiamos paso a paso, sin saber programar."}{" "}
          Empieza en modo prueba, con un cobro de {money(trialCents(currency), currency)}.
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
              Mercado Pago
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
              {[
                connection.via === "keys"
                  ? "Conectada con tus claves"
                  : "Conectada entrando a tu cuenta",
                connection.account ? `Cuenta ${connection.account}` : null,
                "Yape y tarjeta en línea",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              {broken ? (
                <Button
                  className="min-h-11"
                  disabled={connect.isPending}
                  onClick={() => reconnect(connection.mode)}
                >
                  Volver a conectar
                </Button>
              ) : test ? (
                <>
                  <Button
                    className="min-h-11"
                    variant="outline"
                    disabled={trial.isPending}
                    aria-busy={trial.isPending || undefined}
                    onClick={tryLink}
                  >
                    {trial.isPending
                      ? "Preparando la prueba…"
                      : `Probar con ${money(trialCents(currency), currency)}`}
                  </Button>
                  <Button
                    className="min-h-11"
                    disabled={connect.isPending}
                    onClick={() => reconnect("live")}
                  >
                    Cobrar de verdad
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        {broken ? (
          <p role="status" className="rounded-lg bg-danger-soft px-3 py-2 text-sm">
            {connection.state === "vencida"
              ? "Mercado Pago ya no deja usar la conexión: venció su permiso. Vuelve a conectar para seguir cobrando en línea; mientras tanto, los pedidos se cobran a tu número o al recibir."
              : connection.via === "keys"
                ? "Mercado Pago ya no reconoce tus claves: pudiste cambiarlas o borrar tu aplicación en su panel. Toca «Volver a conectar» y pega el Access Token de nuevo; mientras tanto, cobra a tu número o al recibir."
                : "Quitaste el permiso de gestorIA en Mercado Pago. Los pagos en línea ya no se confirman solos: vuelve a conectar o cobra a tu número."}
          </p>
        ) : test ? (
          <TrialPanel trial={data?.trial ?? null} currency={currency} />
        ) : null}
        {canEdit ? (
          <div>
            <Button
              variant="ghost"
              className="min-h-11 text-danger"
              size="sm"
              onClick={() => setRemoving(true)}
            >
              Desconectar Mercado Pago
            </Button>
          </div>
        ) : null}
      </div>
    )
  }
  return (
    <section
      aria-labelledby="cobros-link"
      className="elevated overflow-hidden rounded-xl border bg-card"
    >
      <div className="px-5 py-4">
        <h2 id="cobros-link" className="font-semibold">
          Tu cuenta para cobrar en línea
        </h2>
        <p className="text-sm text-muted-foreground">
          La clienta paga con Yape o tarjeta y Mercado Pago confirma el pago.
        </p>
      </div>
      <div className="border-t px-5 py-4">{body}</div>
      {removing && data ? (
        <DisconnectDrawer
          storeId={storeId}
          openLinks={data.openLinks}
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

/** El panel de Mercado Pago Developers, donde la tienda tiene su aplicación y sus credenciales. */
const MP_PANEL = "https://www.mercadopago.com.pe/developers/panel/app"

const keysShape = z.object({ accessToken: z.string() })

/**
 * «Usar mis propias claves»: la tienda copia el Access Token de su aplicación en Mercado Pago
 * Developers y lo pega. Los pasos usan los nombres que ve en su panel. «Probar» pregunta a Mercado
 * Pago de qué cuenta es, sin guardar; conectar lo vuelve a revisar. Lo pegado nunca vuelve: el
 * servidor lo guarda cifrado.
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
  // «Probar» y conectar mandan lo mismo; solo cambia si se guarda.
  const sendKeys = (path: string) => (accessToken: string) =>
    api<{ account: string | null }>(`/api/stores/${storeId}/payment-link/${path}`, {
      method: "POST",
      body: { mode, accessToken },
    })
  const save = useMutation({ mutationFn: sendKeys("keys") })
  // Lo que dijo «Probar», para el token que se probó: si cambia lo pegado, ya no vale.
  const [tried, setTried] = useState<{ token: string; account: string | null } | null>(null)
  const form = useAppForm({
    defaultValues: { accessToken: "" },
    validators: { onSubmit: keysShape },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value.accessToken)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LINK_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", storeId] }),
        queryClient.invalidateQueries({ queryKey: ["pagos-y-entregas", storeId] }),
      ])
      toast.success(
        real
          ? "Listo: ya cobras de verdad con Mercado Pago"
          : "Mercado Pago conectado en modo prueba",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const token = useStore(form.store, (s) => s.values.accessToken).trim()
  const probe = useMutation({
    mutationFn: sendKeys("keys/test"),
    onSuccess: ({ account }, accessToken) => {
      clearSubmitErrors(form, (name) => name === "accessToken")
      setTried({ token: accessToken, account })
    },
    onError: (error) => {
      setTried(null)
      const fields = error instanceof ApiError ? error.shape.fields : {}
      if (fields.accessToken) addSubmitErrors(form, { accessToken: fields.accessToken })
      else toast.error(submitErrorMessage(error))
    },
  })
  const proven = tried && tried.token === token ? tried : null
  const where = real ? "Producción" : "Prueba"

  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      {...surface}
      open
      title={real ? "Cobrar de verdad con tus claves" : "Conectar con tus claves"}
      description={
        real
          ? "Con el Access Token de producción, Sofi ofrece el pago en línea y cada pedido pagado queda pagado solo."
          : `Con el Access Token de prueba nada se cobra de verdad: pruebas con un cobro de ${money(trialCents(currency), currency)}.`
      }
      onClose={onClose}
      submitLabel={real ? "Cobrar de verdad" : "Conectar en modo prueba"}
    >
      <FieldGroup className="gap-5">
        <ol className="flex flex-col gap-3 text-sm">
          <KeysStep n={1}>
            Entra a tu panel de Mercado Pago Developers con tu cuenta de Mercado Pago y abre{" "}
            {"«Tus integraciones»"}.{" "}
            <a
              href={MP_PANEL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-1 font-medium text-primary hover:underline"
            >
              Abrir mi panel
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </KeysStep>
          <KeysStep n={2}>
            Elige tu aplicación. Si todavía no tienes una, créala con el nombre de tu tienda y elige
            Checkout Pro.
          </KeysStep>
          <KeysStep n={3}>
            En el menú de la izquierda abre «Credenciales» y, arriba, elige «{where}».
            {real
              ? " Si te pide «Activar ambiente de producción», complétalo con el rubro y la web de tu tienda."
              : null}
          </KeysStep>
          <KeysStep n={4}>Copia el «Access Token» (no la «Public Key») y pégalo aquí.</KeysStep>
        </ol>
        <form.AppField name="accessToken">
          {(field) => (
            <field.TextField
              label={real ? "Access Token de producción" : "Access Token de prueba"}
              placeholder="APP_USR-…"
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
              description="Lo guardamos cifrado y no se vuelve a mostrar. gestorIA lo usa solo para crear tus cobros en línea y ver si se pagaron."
            />
          )}
        </form.AppField>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            className="min-h-11"
            type="button"
            variant="outline"
            disabled={!token || probe.isPending}
            aria-busy={probe.isPending || undefined}
            onClick={() => probe.mutate(token)}
          >
            {probe.isPending ? "Preguntando a Mercado Pago…" : "Probar"}
          </Button>
          <span role="status" className="text-sm">
            {proven ? (
              <span className="inline-flex min-h-11 items-center gap-1.5 text-success">
                <Check aria-hidden className="size-4 shrink-0" />
                {proven.account
                  ? `Sirve: es la cuenta ${proven.account}`
                  : "Sirve: Mercado Pago la reconoce"}
              </span>
            ) : (
              <span className="text-muted-foreground">
                Pregunta a Mercado Pago si sirve y de qué cuenta es, sin guardar.
              </span>
            )}
          </span>
        </div>
      </FieldGroup>
    </FormDrawer>
  )
}

function KeysStep({ n, children }: { n: number; children: ReactNode }) {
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

/** «Probar con S/ 1»: los pasos de la prueba, cada uno cuando de verdad pasó. */
function TrialPanel({ trial, currency }: { trial: LinkStatus["trial"]; currency: string }) {
  const paid = Boolean(trial?.paidAt)
  const steps: { done: boolean; text: string }[] = [
    { done: Boolean(trial), text: "Creamos el cobro de prueba en tu Mercado Pago" },
    { done: paid, text: "Lo pagas con la tarjeta de prueba de Mercado Pago" },
    {
      done: paid,
      text: paid
        ? `Mercado Pago nos avisó y le preguntamos si entró: entró ${money(trial?.paidCents ?? 0, currency)}`
        : "Mercado Pago nos avisa y le preguntamos si entró",
    },
    { done: paid, text: "Queda pagado, sin que nadie confirme" },
  ]
  return (
    <div className="flex flex-col gap-3 rounded-lg border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <b className="flex-1 text-sm">
          {trial ? `Cobro de prueba · ${money(trial.amountCents, currency)}` : "La prueba"}
        </b>
        {trial?.paidAt ? (
          <Badge variant="success">Pagado solo · {when(trial.paidAt)}</Badge>
        ) : trial ? (
          <Badge variant="outline">Esperando el pago</Badge>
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
      {trial && !paid ? (
        <a
          href={trial.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          <ExternalLink aria-hidden className="size-4" />
          Abrir el cobro de prueba
        </a>
      ) : null}
      <p className="text-xs text-muted-foreground">
        En modo prueba, Sofi no cobra en línea a tus clientas y los pedidos se cobran a tu número o
        al recibir. Cuando te guste, toca «Cobrar de verdad».
      </p>
    </div>
  )
}

/** Desconectar se confirma antes, en un cajón: dice qué pasa con los links ya enviados. */
function DisconnectDrawer({
  storeId,
  openLinks,
  onClose,
}: {
  storeId: string
  openLinks: number
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api(`/api/stores/${storeId}/payment-link`, { method: "DELETE" }),
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      open
      dock={false}
      title="Desconectar Mercado Pago"
      onClose={onClose}
      submitLabel="Desconectar"
      isSubmitting={remove.isPending}
      error={remove.isError ? submitErrorMessage(remove.error) : null}
      onSubmit={(event) => {
        event.preventDefault()
        remove.mutate(undefined, {
          onSuccess: async () => {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: LINK_KEY(storeId) }),
              queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", storeId] }),
              queryClient.invalidateQueries({ queryKey: ["pagos-y-entregas", storeId] }),
            ])
            toast.success("Mercado Pago desconectado")
            onClose()
          },
        })
      }}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>
          {openLinks > 0
            ? `${openLinks === 1 ? "1 pedido enviado para pagar en línea ya no se confirmará solo" : `${openLinks} pedidos enviados para pagar en línea ya no se confirmarán solos`}: si la clienta paga, el dinero llega a tu Mercado Pago y ese pago lo revisas tú.`
            : "No hay pedidos esperando pago en línea."}
        </p>
        <p className="text-muted-foreground">
          Sofi deja de ofrecer el pago en línea. Tu cuenta de Mercado Pago no cambia: puedes volver
          a conectarla cuando quieras.
        </p>
      </div>
    </FormDrawer>
  )
}
