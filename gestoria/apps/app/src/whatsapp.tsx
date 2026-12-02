import { Badge, Button, FieldGroup, toast } from "@odentia/ui"
import {
  ErrorState,
  FormDrawer,
  SkeletonRegion,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { MessageCircle } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import { z } from "zod"
import { IntegrationsCrumb } from "./integrations-crumb"
import { API_URL, ApiError, api } from "./lib/api"
import { when } from "./lib/orders"
import {
  fromFacebook,
  LOST_WORDS,
  readSessionEvent,
  type SessionEvent,
} from "./lib/whatsapp-signup"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Configuración › Integraciones › WhatsApp (lienzo «WhatsApp: lo que nos falta», tablero 03): «Sin
 * conectar», «Conectado» y «Se cayó». Se conecta con «Conectar con Facebook» y la tienda conserva su
 * app WhatsApp Business; pegar los datos queda para la tienda demo. La clave se guarda cifrada y no
 * vuelve. Lo cambia quien tiene `settings` (Dueño y Administrador).
 */

export interface WhatsAppStatus {
  revoked?: boolean
  pilotAvailable?: boolean
  pilot?: "pending" | "verified" | null
  available: boolean
  /** La ventana de Meta de «Conectar con Facebook»; null si gestorIA aún no la tiene. */
  facebook?: { appId: string; configId: string; graphVersion: string } | null
  /** Pegar los datos del número: solo la tienda demo (número de prueba de Meta). */
  pasteAllowed?: boolean
  connected: {
    displayNumber: string
    verifiedName: string | null
    hint: string
    connectedAt: string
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

const KEY = (storeId: string) => ["whatsapp", storeId]

function PilotSettings({
  storeId,
  state,
  refresh,
}: {
  storeId: string
  state?: WhatsAppStatus["pilot"]
  refresh: () => void
}) {
  const [setup, setSetup] = useState<{ webhookPath: string; verifyToken: string } | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer font-semibold">Aplicación de Meta de la tienda</summary>
      {state === "verified" ? (
        <p className="mt-2">Meta verificó la dirección. Ya puedes conectar el número.</p>
      ) : (
        <>
          <p className="my-2 text-sm">
            Para la prueba piloto, usa la aplicación de Meta de esta tienda. Guarda sus datos y
            verifica la dirección antes de conectar el número.
          </p>
          {setup ? (
            <div className="space-y-2">
              <p>En Meta, copia estos datos en la configuración del webhook.</p>
              <label className="block">
                Dirección
                <input
                  className="block w-full rounded border p-2"
                  readOnly
                  value={new URL(setup.webhookPath, API_URL || location.origin).href}
                />
              </label>
              <label className="block">
                Token de verificación
                <input
                  className="block w-full rounded border p-2"
                  readOnly
                  type="password"
                  value={setup.verifyToken}
                />
              </label>
              <Button onClick={refresh}>Comprobar verificación</Button>
            </div>
          ) : (
            <form
              className="grid max-w-md gap-3"
              onSubmit={async (e) => {
                e.preventDefault()
                const form = e.currentTarget
                const fields = new FormData(form)
                setBusy(true)
                setError("")
                try {
                  const result = await api<{ webhookPath: string; verifyToken: string }>(
                    `/api/stores/${storeId}/meta-app`,
                    {
                      method: "POST",
                      body: { appId: fields.get("appId"), appSecret: fields.get("appSecret") },
                    },
                  )
                  form.reset()
                  setSetup(result)
                  refresh()
                } catch (err) {
                  setError(submitErrorMessage(err))
                } finally {
                  setBusy(false)
                }
              }}
            >
              <label>
                Identificador de la aplicación
                <input
                  className="block w-full rounded border p-2"
                  required
                  name="appId"
                  inputMode="numeric"
                  autoComplete="off"
                />
              </label>
              <label>
                Clave secreta de la aplicación
                <input
                  className="block w-full rounded border p-2"
                  required
                  name="appSecret"
                  type="password"
                  autoComplete="new-password"
                />
              </label>
              <Button type="submit" disabled={busy}>
                {state === "pending" ? "Generar otro token de verificación" : "Preparar webhook"}
              </Button>
            </form>
          )}
        </>
      )}
      {state && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError("")
            try {
              await api(`/api/stores/${storeId}/meta-app`, { method: "DELETE" })
              setSetup(null)
              refresh()
            } catch (err) {
              setError(submitErrorMessage(err))
            } finally {
              setBusy(false)
            }
          }}
        >
          Quitar la aplicación piloto
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}

export function WhatsAppPage() {
  const { store } = useStoreContext()
  const status = useQuery({
    queryKey: KEY(store.id),
    queryFn: () => api<WhatsAppStatus>(`/api/stores/${store.id}/whatsapp`),
  })
  const [drawer, setDrawer] = useState<"conectar" | "desconectar" | null>(null)
  const data = status.data
  const connected = data?.connected ?? null
  const lost = data?.lost ?? null
  const state = !data ? null : lost ? "lost" : connected ? "connected" : "none"

  return (
    <>
      <IntegrationsCrumb name="WhatsApp" />
      <StoreHeader title="WhatsApp" />
      {data?.pilotAvailable && data.pasteAllowed && !connected && (
        <PilotSettings
          key={store.id}
          storeId={store.id}
          state={data.pilot}
          refresh={() => void status.refetch()}
        />
      )}
      <section
        aria-labelledby="integraciones-whatsapp"
        className="elevated overflow-hidden rounded-xl border bg-card"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-4">
          <div className="flex min-w-0 gap-3">
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted"
            >
              <MessageCircle className="size-5" />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 id="integraciones-whatsapp" className="text-base font-semibold">
                WhatsApp
              </h2>
              <p className="text-sm text-muted-foreground">
                Lo que te escriben llega a gestorIA y Sofi responde desde tu número.
              </p>
            </div>
          </div>
          {state === "connected" ? (
            <Badge variant="success">Conectado</Badge>
          ) : state === "lost" ? (
            <Badge variant="destructive">Se cayó</Badge>
          ) : state === "none" ? (
            <Badge variant="outline">Sin conectar</Badge>
          ) : null}
        </div>
        <div className="border-t px-5 py-4">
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
          ) : !data?.available || (!data.facebook && !data.pasteAllowed) ? (
            <p className="text-sm text-muted-foreground">
              La conexión con WhatsApp todavía no está disponible. Mientras tanto, vende con tu
              celular y anota los pedidos aquí.
            </p>
          ) : lost && connected ? (
            <Lost
              storeId={store.id}
              status={data}
              onPaste={() => setDrawer("conectar")}
              onDisconnect={() => setDrawer("desconectar")}
            />
          ) : connected ? (
            <Connected
              storeId={store.id}
              status={data}
              onPaste={() => setDrawer("conectar")}
              onDisconnect={() => setDrawer("desconectar")}
            />
          ) : (
            <NotConnected storeId={store.id} status={data} onPaste={() => setDrawer("conectar")} />
          )}
        </div>
      </section>
      {drawer === "conectar" ? (
        <ConnectDrawer storeId={store.id} onClose={() => setDrawer(null)} />
      ) : null}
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
 * Lo que cambia en el celular al conectar, siempre a la vista antes del botón (tablero 03,
 * pantalla A). Lo de los «!» lo dice Meta de la coexistencia con la app WhatsApp Business.
 */
const BEFORE_CONNECT: { ok: boolean; text: ReactNode }[] = [
  {
    ok: true,
    text: (
      <>
        Sigues usando tu <b>WhatsApp Business</b> del celular, con el mismo número.
      </>
    ),
  },
  { ok: true, text: "Lo que escribas desde el celular también se ve en la Bandeja." },
  { ok: true, text: "Tus chats de antes se quedan en tu celular. A gestorIA llegan los nuevos." },
  { ok: false, text: "Tus listas de difusión quedan solo para leer." },
  { ok: false, text: "Se apagan los mensajes temporales y los de «ver una vez»." },
  { ok: false, text: "Los grupos no pasan a gestorIA." },
  {
    ok: false,
    text: "WhatsApp Web y tus otros equipos se desenlazan: los vuelves a enlazar después.",
  },
  { ok: false, text: "Abre la app del celular al menos cada dos semanas. Si no, se desconecta." },
]

function BeforeConnect() {
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>
        <b>Lo que ganas:</b> tus chats de WhatsApp llegan a la Bandeja junto a cada pedido, Sofi
        responde desde tu número a cualquier hora, muestra tus productos con foto y precio, y tu
        clienta recibe los avisos de su pedido.
      </p>
      <div className="rounded-lg border px-4 py-3">
        <h3 className="font-semibold">Antes de conectar: lo que cambia en tu celular</h3>
        <ul className="mt-2 flex flex-col gap-1.5">
          {BEFORE_CONNECT.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: una lista fija, que no cambia de orden
            <li key={i} className="flex gap-2">
              <span
                aria-hidden
                className={line.ok ? "font-semibold text-success" : "font-semibold text-warning"}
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
      </div>
      <p className="rounded-lg bg-muted px-4 py-3">
        <b>Ten a la mano</b> tu celular con WhatsApp Business abierto y tu cuenta de Facebook. Toma
        unos cinco minutos. Si tu número está en el WhatsApp normal, pásalo antes a WhatsApp
        Business: es gratis y conservas tus chats.
      </p>
    </div>
  )
}

function NotConnected({
  storeId,
  status,
  onPaste,
}: {
  storeId: string
  status: WhatsAppStatus
  onPaste: () => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <BeforeConnect />
      {status.facebook ? (
        <FacebookConnect storeId={storeId} config={status.facebook} label="Conectar con Facebook" />
      ) : null}
      {status.pasteAllowed ? <PasteOption onPaste={onPaste} /> : null}
    </div>
  )
}

/** Pegar los datos: solo la tienda demo, con el número de prueba de Meta (decisión 2). */
function PasteOption({ onPaste }: { onPaste: () => void }) {
  return (
    <details className="rounded-lg border px-4 py-3 text-sm">
      <summary className="cursor-pointer font-medium">¿Usas el número de prueba de Meta?</summary>
      <p className="mt-2 text-muted-foreground">
        En la tienda demo se conecta pegando los datos del número de prueba. Ese número solo escribe
        a los celulares que verificaste en Meta.
      </p>
      <Button className="mt-2 min-h-11" variant="outline" onClick={onPaste}>
        Pegar los datos del número
      </Button>
    </details>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Connected({
  storeId,
  status,
  onPaste,
  onDisconnect,
}: {
  storeId: string
  status: WhatsAppStatus
  onPaste: () => void
  onDisconnect: () => void
}) {
  const line = status.connected!
  const week = status.week
  return (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <Fact label="Número">{line.displayNumber}</Fact>
        <Fact label="Nombre en WhatsApp">{line.verifiedName ?? "Meta no lo dijo"}</Fact>
        <Fact label="Conectado desde">{when(line.connectedAt)}</Fact>
        <Fact label="Tu app del celular">
          {line.businessApp
            ? "Sigue funcionando"
            : line.connectedWith === "keys"
              ? "Número de prueba"
              : "No la usa"}
        </Fact>
      </dl>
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
        {status.facebook && line.connectedWith === "facebook" ? (
          <FacebookConnect
            storeId={storeId}
            config={status.facebook}
            label="Cambiar de número"
            variant="outline"
          />
        ) : status.pasteAllowed ? (
          <Button className="min-h-11" variant="outline" onClick={onPaste}>
            Cambiar los datos
          </Button>
        ) : null}
        <Button className="min-h-11" variant="ghost" onClick={onDisconnect}>
          Desconectar
        </Button>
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

/** «Se cayó» (tablero 03, pantallas D e I): qué pasó, qué pasa mientras y cómo se arregla. */
function Lost({
  storeId,
  status,
  onPaste,
  onDisconnect,
}: {
  storeId: string
  status: WhatsAppStatus
  onPaste: () => void
  onDisconnect: () => void
}) {
  const lost = status.lost!
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div
        role="alert"
        className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3"
      >
        <p className="font-semibold">Tu WhatsApp se desconectó {when(lost.at)}.</p>
        <p>{LOST_WORDS[lost.reason ?? "unknown"] ?? LOST_WORDS.unknown}</p>
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Fact label="Los chats que ya llegaron">Se quedan en la Bandeja.</Fact>
        <Fact label="Lo que te escriban ahora">
          Llega solo a tu celular. Sofi no responde por WhatsApp.
        </Fact>
        <Fact label="Los avisos del pedido">
          Quedan esperando y salen al reconectar, si todavía sirven.
        </Fact>
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        {status.facebook ? (
          <FacebookConnect storeId={storeId} config={status.facebook} label="Volver a conectar" />
        ) : status.pasteAllowed ? (
          <Button className="min-h-11" onClick={onPaste}>
            Volver a conectar
          </Button>
        ) : null}
        <Button className="min-h-11" variant="ghost" onClick={onDisconnect}>
          Desconectar
        </Button>
      </div>
      <p className="text-muted-foreground">Son los mismos pasos. No pierdes nada.</p>
    </div>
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
const NOTHING = "No se conectó nada. Puedes volver a intentarlo."

/**
 * «Conectar con Facebook» (registro insertado de Meta, decisión 2), siempre en el modo que conserva
 * la app WhatsApp Business del celular (decisión 3). La ventana es de Meta: gestorIA nunca ve la
 * contraseña ni escribe la ruta dentro de la app, porque la dice Meta. Al terminar envía lo que
 * devolvió la ventana y la página pasa sola a «Conectado». SIN PROBAR CONTRA META.
 */
function FacebookConnect({
  storeId,
  config,
  label,
  variant,
}: {
  storeId: string
  config: NonNullable<WhatsAppStatus["facebook"]>
  label: string
  variant?: "outline"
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
        event.message
          ? `No se conectó nada. Meta dijo: «${event.message}». Vuelve a intentarlo.`
          : NOTHING,
      )
    if (event?.kind === "cancelled")
      return fail(`Cerraste la ventana de Meta sin terminar. ${NOTHING}`)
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
  }, [fail, stopWaiting, queryClient, storeId])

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
              : `Cerraste la ventana de Meta sin terminar. ${NOTHING}`,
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
        // El número sigue en la app WhatsApp Business del celular (coexistencia).
        extras: {
          setup: {},
          featureType: "whatsapp_business_app_onboarding",
          sessionInfoVersion: "3",
        },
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
          `No pudimos abrir la ventana de Meta. Revisa tu conexión o si tu navegador bloquea facebook.com. ${NOTHING}`,
        )
      })
  }

  const busy = phase === "loading" || phase === "window" || phase === "saving"
  return (
    <div className="flex flex-col gap-3 text-sm">
      {phase === "window" ? (
        <div className="rounded-lg border px-4 py-3">
          <p className="font-semibold">Sigue los pasos en la ventana de Meta</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>Entra con Facebook y elige tu negocio y el número de tu tienda.</li>
            <li>La ventana de Meta te muestra un código. Meta te dice dónde tocar en tu app.</li>
            <li>Al terminar, esta página cambia sola a «Conectado».</li>
          </ol>
          <p className="mt-2 text-muted-foreground">Aquí no tienes que escribir nada.</p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button className="min-h-11 w-fit" variant={variant} disabled={busy} onClick={start}>
          {phase === "ready" ? "Abrir la ventana de Meta" : problem ? "Volver a intentar" : label}
        </Button>
        {phase === "window" ? (
          <Button
            className="min-h-11"
            variant="ghost"
            onClick={() => fail(`Cancelaste la conexión. ${NOTHING}`)}
          >
            Cancelar
          </Button>
        ) : null}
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

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate">{children}</dd>
    </div>
  )
}

const connectShape = z.object({
  phoneNumberId: z.string(),
  wabaId: z.string(),
  accessToken: z.string(),
})

/**
 * Los datos del número, con los nombres que se ven en «WhatsApp › Configuración de la API» de la
 * aplicación en Meta. El servidor los revisa con Meta antes de guardar y la clave no vuelve.
 */
function ConnectDrawer({ storeId, onClose }: { storeId: string; onClose: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: z.infer<typeof connectShape>) =>
      api<{ displayNumber: string }>(`/api/stores/${storeId}/whatsapp`, {
        method: "POST",
        body,
      }),
  })
  const form = useAppForm({
    defaultValues: { phoneNumberId: "", wabaId: "", accessToken: "" },
    validators: { onSubmit: connectShape },
    onSubmit: async ({ value }) => {
      const saved = await save.mutateAsync(value)
      await queryClient.invalidateQueries({ queryKey: KEY(storeId) })
      toast.success(`WhatsApp ${saved.displayNumber} conectado`)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      {...surface}
      open
      title="Conectar tu WhatsApp"
      description="Copia los datos de «WhatsApp › Configuración de la API» en la aplicación gestorIA de Meta."
      onClose={onClose}
      submitLabel={save.isPending ? "Revisando con Meta…" : "Conectar"}
    >
      <FieldGroup className="gap-5">
        <form.AppField name="phoneNumberId">
          {(field) => (
            <field.TextField
              label="Identificador del número"
              inputMode="numeric"
              autoComplete="off"
              description="«Identificador de número de teléfono»: solo números."
            />
          )}
        </form.AppField>
        <form.AppField name="wabaId">
          {(field) => (
            <field.TextField
              label="Identificador de la cuenta de WhatsApp Business"
              inputMode="numeric"
              autoComplete="off"
              description="Está debajo del identificador del número."
            />
          )}
        </form.AppField>
        <form.AppField name="accessToken">
          {(field) => (
            <field.TextField
              label="Clave de acceso"
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
              description="La guardamos cifrada y no se vuelve a mostrar. La de prueba de Meta vence en un día: después hay que pegar otra."
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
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
