import { Button, RadioGroup, toast } from "@odentia/ui"
import {
  ErrorState,
  FormDrawer,
  PageNotice,
  SkeletonRegion,
  submitErrorMessage,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import { IntegrationsCrumb } from "./integrations-crumb"
import { ApiError, api } from "./lib/api"
import { type SignupNumber, signupExtras } from "./lib/meta-channels"
import { when } from "./lib/orders"
import { fromFacebook, readSessionEvent, type SessionEvent, stepWords } from "./lib/whatsapp-signup"
import {
  ChannelCard,
  ChoiceRow,
  Fact,
  LostBox,
  OwnAppLink,
  SofiLine,
  TryIt,
  useCanEdit,
  WHATSAPP_KEY,
} from "./meta-chats"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Configuración › Integraciones › WhatsApp (lienzo «Conectar WhatsApp, Instagram y Messenger»,
 * tablero 04): primero se dice qué número se conecta y después un solo botón, «Conectar con
 * Facebook»; lo demás se elige en la ventana de Meta. Con tu propia app de Meta es otro camino
 * (`OwnAppPage`). La clave se guarda cifrada y no vuelve. Lo cambia quien tiene `settings` (Dueño y
 * Administrador).
 */

export interface WhatsAppStatus {
  revoked?: boolean
  available: boolean
  /** La ventana de Meta de «Conectar con Facebook»; null si gestorIA aún no la tiene. */
  facebook?: { appId: string; configId: string; graphVersion: string } | null
  connected: {
    displayNumber: string
    verifiedName: string | null
    hint: string
    connectedAt: string
    /** `keys`: con la app propia de la tienda. */
    connectedWith?: "facebook" | "keys"
    businessApp?: boolean
  } | null
  /** Se cayó: cuándo y por qué (`LOST_WORDS`). */
  lost?: { at: string; reason: string | null } | null
  week?: {
    received: number
    lastReceivedAt: string | null
    sent: number
    late: number
    failed: number
    unsure: number
  }
}

const KEY = WHATSAPP_KEY
const BILLING_URL = "https://business.facebook.com/billing_hub/payment_methods"
/** «Pruébalo» se dice mientras la conexión es reciente. */
const FRESH_MS = 15 * 60 * 1000

export function WhatsAppPage() {
  const { store } = useStoreContext()
  const canEdit = useCanEdit()
  const status = useQuery({
    queryKey: KEY(store.id),
    queryFn: () => api<WhatsAppStatus>(`/api/stores/${store.id}/whatsapp`),
  })
  const [drawer, setDrawer] = useState<"desconectar" | null>(null)
  const data = status.data
  const connected = data?.connected ?? null
  const lost = data?.lost ?? (data?.revoked ? { at: "", reason: null } : null)
  const state = !data ? null : lost ? "lost" : connected ? "connected" : "none"

  return (
    <>
      <IntegrationsCrumb name="WhatsApp" />
      <StoreHeader title="WhatsApp" />
      <ChannelCard
        channel="whatsapp"
        state={state}
        description="Lo que te escriben llega a la Bandeja y Sofi te ayuda a responder desde tu número."
      >
        {status.isPending ? (
          <SkeletonRegion message="Cargando tu WhatsApp">
            <div className="h-16 animate-pulse rounded-lg bg-muted" />
          </SkeletonRegion>
        ) : status.isError ? (
          <ErrorState
            className="[&_button]:min-h-11"
            error={status.error}
            onRetry={() => void status.refetch()}
          />
        ) : connected && !lost ? (
          <Connected
            storeId={store.id}
            status={data!}
            canEdit={canEdit}
            onDisconnect={() => setDrawer("desconectar")}
          />
        ) : (
          <NotConnected
            storeId={store.id}
            status={data!}
            canEdit={canEdit}
            lost={lost}
            onDisconnect={connected ? () => setDrawer("desconectar") : undefined}
          />
        )}
      </ChannelCard>
      {drawer === "desconectar" && connected ? (
        <DisconnectDrawer
          storeId={store.id}
          number={connected.displayNumber}
          onClose={() => setDrawer(null)}
        />
      ) : null}
    </>
  )
}

/**
 * Lo que cambia en el celular al conectar el WhatsApp Business que ya usa la tienda, plegado antes
 * del botón. Lo de los «!» lo dice Meta de la coexistencia con la app WhatsApp Business.
 */
const CHANGES: { ok: boolean; text: ReactNode }[] = [
  { ok: true, text: "Tus chats de antes se quedan en tu celular. A gestorIA llegan los nuevos." },
  {
    ok: true,
    text: "Sigues usando tu WhatsApp Business del celular, con el mismo número. Lo que escribas ahí también se ve en la Bandeja.",
  },
  {
    ok: false,
    text: "WhatsApp Web y tus otros equipos se desenlazan. Los vuelves a enlazar después.",
  },
  {
    ok: false,
    text: "Tus listas de difusión quedan solo para leer y se apagan los mensajes temporales y los de «ver una vez».",
  },
  { ok: false, text: "Los grupos no pasan a gestorIA." },
  { ok: false, text: "Abre la app del celular al menos cada dos semanas, o se desconecta." },
]

/** Sin conectar o caído: qué número, lo que cambia, lo que hay a la mano y el botón. */
function NotConnected({
  storeId,
  status,
  canEdit,
  lost,
  onDisconnect,
}: {
  storeId: string
  status: WhatsAppStatus
  canEdit: boolean
  lost: { at: string; reason: string | null } | null
  onDisconnect?: () => void
}) {
  const wasNew =
    status.connected?.connectedWith === "facebook" && status.connected.businessApp === false
  const [number, setNumber] = useState<SignupNumber>(wasNew ? "new" : "phone_app")
  const ownApp = status.connected?.connectedWith === "keys"
  const reconnect = Boolean(lost)
  const label = reconnect ? "Volver a conectar" : "Conectar con Facebook"
  return (
    <div className="flex flex-col gap-4 text-sm">
      {lost ? (
        <>
          <LostBox channel="whatsapp" at={lost.at} reason={lost.reason} />
        </>
      ) : null}
      {!canEdit ? (
        <p className="text-muted-foreground">Lo conecta el Dueño o un Administrador.</p>
      ) : ownApp ? (
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            render={
              <Link to="/s/$id/settings/integrations/whatsapp/own-app" params={{ id: storeId }} />
            }
          >
            Volver a conectar
          </Button>
          {onDisconnect ? (
            <Button variant="ghost" className="min-h-11" onClick={onDisconnect}>
              Desconectar
            </Button>
          ) : null}
        </div>
      ) : !status.facebook ? (
        <>
          <p className="text-muted-foreground">
            El botón de Facebook todavía no está listo. Mientras tanto, conéctalo con tu propia app
            de Meta: Soporte te ayuda.
          </p>
          {reconnect ? (
            <div>
              <Button
                className="min-h-11"
                render={
                  <Link
                    to="/s/$id/settings/integrations/whatsapp/own-app"
                    params={{ id: storeId }}
                  />
                }
              >
                Volver a conectar con tu propia app de Meta
              </Button>
            </div>
          ) : (
            <OwnAppLink channel="whatsapp" />
          )}
        </>
      ) : (
        <>
          <section aria-labelledby="wa-number" className="flex flex-col gap-2">
            <h3 id="wa-number" className="font-semibold">
              ¿Qué número vas a conectar?
            </h3>
            <RadioGroup
              aria-labelledby="wa-number"
              value={number}
              onValueChange={(next) => setNumber(next as SignupNumber)}
              className="flex flex-col gap-2"
            >
              <ChoiceRow
                value="phone_app"
                title="El WhatsApp Business de mi celular"
                detail="Lo sigues usando en tu celular, con tus chats. Lo que escribas ahí también se ve en la Bandeja."
              />
              <ChoiceRow
                value="new"
                title="Un número nuevo"
                detail="Un chip o un fijo que no usa WhatsApp. Te llega un código por SMS o llamada."
              />
            </RadioGroup>
          </section>
          {number === "phone_app" ? (
            <details className="rounded-lg border px-4 py-3">
              <summary className="min-h-11 cursor-pointer py-2 font-semibold sm:min-h-0 sm:py-0">
                Lo que cambia en tu celular
              </summary>
              <ul className="mt-2 flex flex-col gap-1.5">
                {CHANGES.map((line, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: una lista fija, que no cambia de orden
                  <li key={i} className="flex gap-2">
                    <span
                      aria-hidden
                      className={
                        line.ok ? "font-semibold text-success" : "font-semibold text-warning"
                      }
                    >
                      {line.ok ? "✓" : "!"}
                    </span>
                    <span>
                      <span className="sr-only">{line.ok ? "Se mantiene: " : "Ojo: "}</span>
                      {line.text}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <p className="rounded-lg bg-muted px-4 py-3">
            <b>Ten a la mano:</b>{" "}
            {number === "phone_app"
              ? "tu Facebook y tu celular con WhatsApp Business abierto. Toma unos cinco minutos. ¿Tu número está en el WhatsApp normal? Pásalo antes a WhatsApp Business: es gratis y conservas tus chats."
              : "tu Facebook y el celular donde te llega el código del número nuevo, por SMS o llamada. Toma unos cinco minutos."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <FacebookConnect
              storeId={storeId}
              config={status.facebook}
              label={label}
              number={number}
            />
            {onDisconnect ? (
              <Button variant="ghost" className="min-h-11" onClick={onDisconnect}>
                Desconectar
              </Button>
            ) : null}
          </div>
          <OwnAppLink channel="whatsapp" />
        </>
      )}
    </div>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Connected({
  storeId,
  status,
  canEdit,
  onDisconnect,
}: {
  storeId: string
  status: WhatsAppStatus
  canEdit: boolean
  onDisconnect: () => void
}) {
  const line = status.connected!
  const week = status.week
  const [now] = useState(() => Date.now())
  const fresh = now - new Date(line.connectedAt).getTime() < FRESH_MS
  const ownApp = line.connectedWith === "keys"
  const number: SignupNumber = line.businessApp === false ? "new" : "phone_app"
  return (
    <div className="flex flex-col gap-4 text-sm">
      {fresh ? (
        <TryIt>
          {line.displayNumber} quedó conectado. Pruébalo: escríbele a tu número desde otro celular.
          El mensaje aparece en la Bandeja en unos segundos.
        </TryIt>
      ) : null}
      <SofiLine where="WhatsApp" canEdit={canEdit} />
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <Fact label="Número">{line.displayNumber}</Fact>
        <Fact label="Nombre en WhatsApp">{line.verifiedName ?? "Meta no lo dijo"}</Fact>
        <Fact label="Conectado">
          {when(line.connectedAt)} · {ownApp ? "con tu app" : "con el botón"}
        </Fact>
        <Fact label="Tu app del celular">
          {line.businessApp ? "La sigues usando" : "No la usa"}
        </Fact>
      </dl>
      <PageNotice
        tone="aviso"
        label="Aviso"
        action={
          <Button
            variant="outline"
            className="min-h-11"
            render={<a href={BILLING_URL} target="_blank" rel="noreferrer" />}
          >
            Agregar un medio de pago en Meta
          </Button>
        }
      >
        Responder a tus clientas dentro de las 24 horas es gratis. Para mandar un aviso del pedido
        después de ese plazo, Meta cobra por mensaje y te pide un medio de pago en tu cuenta.
      </PageNotice>
      {week ? (
        <div className="flex flex-col gap-1.5 rounded-lg border px-4 py-3">
          <b>Últimos 7 días</b>
          <p>
            {week.received === 0
              ? "Todavía no llegó ningún mensaje."
              : `${plural(week.received, "mensaje recibido", "mensajes recibidos")}${week.lastReceivedAt ? `, el último ${when(week.lastReceivedAt)}` : ""}`.replace(
                  /\.?$/,
                  ".",
                )}{" "}
            {plural(week.sent, "respuesta enviada", "respuestas enviadas")}.
          </p>
          {week.late > 0 ? (
            <p className="text-warning">
              {plural(week.late, "mensaje no salió", "mensajes no salieron")}: pasaron más de 24
              horas desde lo último que escribió la clienta y WhatsApp solo deja escribirle con un
              mensaje aprobado. Puedes elegirlo en la Bandeja.
            </p>
          ) : null}
          {week.failed > 0 ? (
            <p className="text-destructive">
              {plural(week.failed, "mensaje no lo aceptó", "mensajes no los aceptó")} WhatsApp.
            </p>
          ) : null}
          {week.unsure > 0 ? (
            <p className="text-warning">
              De {plural(week.unsure, "mensaje", "mensajes")} no sabemos si salió: Meta no
              respondió. No se vuelve a enviar, para que a la clienta no le llegue dos veces.
            </p>
          ) : null}
        </div>
      ) : null}
      <ul className="flex flex-col divide-y rounded-lg border">
        <SubLine
          storeId={storeId}
          title="Perfil y frases para empezar"
          detail="Lo que ve tu clienta la primera vez que te escribe."
          to="/s/$id/settings/integrations/whatsapp/profile"
          action="Cambiar"
        />
        <SubLine
          storeId={storeId}
          title="Avisos del pedido"
          detail="Salen solos cuando pasaron 24 horas desde el último mensaje de tu clienta."
          to="/s/$id/settings/integrations/whatsapp/notices"
          action="Ver avisos"
        />
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="min-h-11"
          render={<Link to="/s/$id/inbox" params={{ id: storeId }} />}
        >
          Ir a la Bandeja
        </Button>
        {canEdit && status.facebook && !ownApp ? (
          <FacebookConnect
            storeId={storeId}
            config={status.facebook}
            label="Cambiar de número"
            variant="outline"
            number={number}
          />
        ) : null}
        {canEdit ? (
          <Button className="min-h-11" variant="ghost" onClick={onDisconnect}>
            Desconectar
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function SubLine({
  storeId,
  title,
  detail,
  to,
  action,
}: {
  storeId: string
  title: string
  detail: string
  to:
    | "/s/$id/settings/integrations/whatsapp/profile"
    | "/s/$id/settings/integrations/whatsapp/notices"
  action: string
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{detail}</p>
      </div>
      <Link
        to={to}
        params={{ id: storeId }}
        className="inline-flex min-h-11 items-center rounded-md px-3 font-medium text-primary hover:underline"
      >
        {action}
      </Link>
    </li>
  )
}

/* ----------------------------------------------------------- «Conectar con Facebook» */

const SDK_URL = "https://connect.facebook.net/en_US/sdk.js"
const SDK_SCRIPT_ID = "gestoria-facebook-sdk"
/** Un navegador deja abrir una ventana solo poco después de un clic. */
const CLICK_STILL_VALID_MS = 4000
/** El permiso vive 30 segundos: no se espera más que esto al aviso que trae el número. */
const WAIT_FOR_NUMBER_MS = 8000
/** Una respuesta casi instantánea sin permiso: la ventana no llegó a abrirse. */
const POPUP_BLOCKED_MS = 1500

interface FacebookSdk {
  init(options: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void
  login(
    callback: (response: { authResponse?: { code?: string } | null }) => void,
    options: {
      config_id: string
      response_type: "code"
      override_default_response_type: true
      extras: Record<string, unknown>
    },
  ): void
}
type FacebookWindow = Window & { FB?: FacebookSdk; fbAsyncInit?: () => void }
let sdkLoading: Promise<FacebookSdk> | null = null

function loadFacebookSdk(config: { appId: string; graphVersion: string }): Promise<FacebookSdk> {
  const host = window as FacebookWindow
  if (host.FB) return Promise.resolve(host.FB)
  sdkLoading ??= new Promise<FacebookSdk>((resolve, reject) => {
    const fail = () => {
      sdkLoading = null
      document.getElementById(SDK_SCRIPT_ID)?.remove()
      reject(new Error("No se pudo cargar el SDK de Meta"))
    }
    host.fbAsyncInit = () => {
      const sdk = host.FB
      if (!sdk) return fail()
      sdk.init({
        appId: config.appId,
        autoLogAppEvents: true,
        xfbml: true,
        version: config.graphVersion,
      })
      resolve(sdk)
    }
    const script = document.createElement("script")
    script.id = SDK_SCRIPT_ID
    script.src = SDK_URL
    script.async = true
    script.defer = true
    script.crossOrigin = "anonymous"
    script.onerror = fail
    document.head.appendChild(script)
  })
  return sdkLoading
}

type Phase = "idle" | "loading" | "ready" | "window" | "saving"
const NOTHING = "No se conectó nada."
const AGAIN = "Puedes volver a intentarlo cuando quieras."

/**
 * «Conectar con Facebook» (registro insertado de Meta, v5). Con `phone_app` la ventana conserva la
 * app WhatsApp Business del celular (coexistencia); con `new` es el registro normal de un número
 * nuevo (`signupExtras`). La ventana es de Meta: gestorIA nunca ve la contraseña ni escribe la
 * ruta dentro de la app, porque la dice Meta. Al terminar envía lo que devolvió la ventana y la
 * página pasa sola a «Conectado». SIN PROBAR CONTRA META.
 */
function FacebookConnect({
  storeId,
  config,
  label,
  variant,
  number,
}: {
  storeId: string
  config: NonNullable<WhatsAppStatus["facebook"]>
  label: string
  variant?: "outline"
  number: SignupNumber
}) {
  const queryClient = useQueryClient()
  const [phase, setPhase] = useState<Phase>("idle")
  const [problem, setProblem] = useState<string | null>(null)
  const attempt = useRef(0)
  const session = useRef<{ code: string | null; event: SessionEvent | null; timer: number | null }>(
    {
      code: null,
      event: null,
      timer: null,
    },
  )
  const save = useMutation({
    mutationFn: (body: {
      code: string
      wabaId: string
      phoneNumberId?: string
      businessApp: boolean
      number: SignupNumber
    }) =>
      api<{ displayNumber: string }>(`/api/stores/${storeId}/whatsapp/signup`, {
        method: "POST",
        body,
      }),
  })
  const saveRef = useRef(save.mutateAsync)
  saveRef.current = save.mutateAsync

  useEffect(() => {
    loadFacebookSdk(config).catch(() => {})
  }, [config])

  const stopWaiting = useCallback(() => {
    if (session.current.timer) window.clearTimeout(session.current.timer)
    session.current = { code: null, event: null, timer: null }
  }, [])

  const fail = useCallback(
    (text: string) => {
      attempt.current += 1
      stopWaiting()
      setProblem(text)
      setPhase("idle")
    },
    [stopWaiting],
  )

  const settle = useCallback(() => {
    const { code, event } = session.current
    if (event?.kind === "error")
      return fail(
        event.message ? `${NOTHING} Meta dijo: «${event.message}». Vuelve a intentarlo.` : NOTHING,
      )
    if (event?.kind === "cancelled") return fail(`${NOTHING} ${stepWords(event.step)} ${AGAIN}`)
    if (event?.kind === "no-number")
      return fail(
        "Terminaste sin elegir un número. Vuelve a intentarlo y elige el número de tu tienda.",
      )
    if (!code || event?.kind !== "finished") return
    const mine = attempt.current
    stopWaiting()
    setPhase("saving")
    saveRef
      .current({
        code,
        wabaId: event.wabaId,
        ...(event.phoneNumberId ? { phoneNumberId: event.phoneNumberId } : {}),
        businessApp: event.businessApp,
        number,
      })
      .then(async (saved) => {
        if (attempt.current !== mine) return
        attempt.current += 1
        setPhase("idle")
        await queryClient.invalidateQueries({ queryKey: KEY(storeId) })
        toast.success(`WhatsApp ${saved.displayNumber} conectado`)
      })
      .catch((error: unknown) => {
        if (attempt.current !== mine) return
        fail(
          error instanceof ApiError
            ? error.message
            : "No pudimos terminar de conectar. Vuelve a intentarlo.",
        )
      })
  }, [fail, stopWaiting, queryClient, storeId, number])

  useEffect(() => {
    if (phase !== "window") return
    const mine = attempt.current
    const onMessage = (event: MessageEvent) => {
      if (attempt.current !== mine || !fromFacebook(event.origin)) return
      const read = readSessionEvent(event.data)
      if (!read) return
      session.current.event = read
      settle()
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [phase, settle])

  useEffect(
    () => () => {
      attempt.current += 1
      if (session.current.timer) window.clearTimeout(session.current.timer)
    },
    [],
  )

  function openWindow(sdk: FacebookSdk) {
    const mine = attempt.current
    const openedAt = Date.now()
    stopWaiting()
    setPhase("window")
    sdk.login(
      (response) => {
        if (attempt.current !== mine) return
        const code = response.authResponse?.code ?? null
        if (!code) {
          if (session.current.event && session.current.event.kind !== "finished") return settle()
          const blocked = Date.now() - openedAt < POPUP_BLOCKED_MS
          return fail(
            blocked
              ? `${NOTHING} Si la ventana de Meta no llegó a abrirse, permite las ventanas emergentes de esta página.`
              : `${NOTHING} Saliste de la ventana de Meta antes de terminar. ${AGAIN}`,
          )
        }
        session.current.code = code
        session.current.timer = window.setTimeout(() => {
          if (attempt.current !== mine) return
          fail(
            "Meta no dijo qué número elegiste. Vuelve a intentarlo y termina la ventana de Meta.",
          )
        }, WAIT_FOR_NUMBER_MS)
        settle()
      },
      {
        config_id: config.configId,
        response_type: "code",
        override_default_response_type: true,
        extras: signupExtras(number),
      },
    )
  }

  function start() {
    setProblem(null)
    const loaded = (window as FacebookWindow).FB
    if (loaded) return openWindow(loaded)
    attempt.current += 1
    const mine = attempt.current
    const clickedAt = Date.now()
    setPhase("loading")
    loadFacebookSdk(config)
      .then((sdk) => {
        if (attempt.current !== mine) return
        if (Date.now() - clickedAt > CLICK_STILL_VALID_MS) return setPhase("ready")
        openWindow(sdk)
      })
      .catch(() => {
        if (attempt.current !== mine) return
        fail(
          `No pudimos abrir la ventana de Meta. Revisa tu conexión o si tu navegador bloquea facebook.com. ${AGAIN}`,
        )
      })
  }

  const busy = phase === "loading" || phase === "window" || phase === "saving"
  return (
    <div className="flex flex-col gap-3 text-sm">
      {phase === "window" ? (
        <div className="rounded-lg border px-4 py-3">
          <p className="font-semibold">Conectando… Sigue los pasos en la ventana de Meta</p>
          <ol className="mt-2 flex flex-col gap-1.5">
            <li>
              <b>1. Entra con Facebook.</b> Elige o crea tu negocio y escribe el número de tu
              tienda.
            </li>
            <li>
              <b>2. {number === "new" ? "Escribe el código." : "Confirma en tu celular."}</b>{" "}
              {number === "new"
                ? "Te llega por SMS o llamada al número nuevo."
                : "En WhatsApp Business toca el aviso de Meta y escanea el código que ves en la ventana."}
            </li>
            <li>
              <b>3. Vuelves aquí conectada.</b> Esta página cambia sola.
            </li>
          </ol>
          <p className="mt-2 text-muted-foreground">Aquí no tienes que escribir nada.</p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {phase === "window" ? (
          <>
            <Button
              className="min-h-11"
              variant="outline"
              onClick={() => {
                const sdk = (window as FacebookWindow).FB
                if (sdk) openWindow(sdk)
              }}
            >
              Abrir la ventana otra vez
            </Button>
            <Button
              className="min-h-11"
              variant="ghost"
              onClick={() => fail(`${NOTHING} Cancelaste la conexión. ${AGAIN}`)}
            >
              Cancelar
            </Button>
          </>
        ) : (
          <Button className="min-h-11 w-fit" variant={variant} disabled={busy} onClick={start}>
            {phase === "ready" ? "Abrir la ventana de Meta" : problem ? "Volver a intentar" : label}
          </Button>
        )}
      </div>
      {phase === "idle" && !problem && variant !== "outline" ? (
        <p className="text-muted-foreground">
          Se abre la ventana de Meta encima de gestorIA. Al terminar, sigues aquí.
        </p>
      ) : null}
      <p
        role="status"
        aria-live="polite"
        className={busy || phase === "ready" ? "text-muted-foreground" : "sr-only"}
      >
        {phase === "loading"
          ? "Abriendo la ventana de Meta…"
          : phase === "ready"
            ? "La ventana de Meta está lista. Pulsa otra vez para abrirla."
            : phase === "window"
              ? "Sigue en la ventana de Meta. Esta página espera a que termines."
              : phase === "saving"
                ? "Terminando de conectar…"
                : ""}
      </p>
      {problem ? (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  )
}

function DisconnectDrawer({
  storeId,
  number,
  onClose,
}: {
  storeId: string
  number: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api(`/api/stores/${storeId}/whatsapp`, { method: "DELETE" }),
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      open
      dock={false}
      title={`Desconectar ${number}`}
      onClose={onClose}
      submitLabel="Desconectar"
      isSubmitting={remove.isPending}
      error={remove.isError ? submitErrorMessage(remove.error) : null}
      onSubmit={(event) => {
        event.preventDefault()
        remove.mutate(undefined, {
          onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: KEY(storeId) })
            toast.success("WhatsApp desconectado")
            onClose()
          },
        })
      }}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>
          Lo que te escriban ya no llega a gestorIA y Sofi deja de responder por WhatsApp. Las
          conversaciones que ya llegaron se quedan.
        </p>
        <p className="text-muted-foreground">
          Tu número no cambia en Meta: puedes volver a conectarlo cuando quieras.
        </p>
      </div>
    </FormDrawer>
  )
}
