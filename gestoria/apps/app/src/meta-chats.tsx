import {
  Badge,
  Button,
  Checkbox,
  FieldGroup,
  FieldLabel,
  RadioGroup,
  RadioGroupItem,
  toast,
} from "@shared/ui"
import {
  ConfirmDialog,
  ErrorState,
  FormDrawer,
  PageNotice,
  SkeletonRegion,
  submitErrorMessage,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { Camera, Check, Copy, ExternalLink, MessageCircle, MessagesSquare } from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { z } from "zod"
import { IntegrationsCrumb } from "./integrations-crumb"
import { ApiError, api } from "./lib/api"
import {
  CHANNEL_NAMES,
  CHANNEL_PURPOSE,
  canReconnect,
  defaultPage,
  handle,
  LOST_STILL,
  loginErrorNeedsOwnApp,
  loginErrorWords,
  lostWords,
  META_APP_KEY,
  type MetaApp,
  type MetaChannel,
  type OwnAppStep,
  offerInstagram,
  ownAppProgress,
  type PickPage,
  readLoginReturn,
  SOCIAL_KEY,
  type SocialChannel,
  type SocialChannels,
  type SocialLine,
  SUPPORT_EMAIL,
  tokenExpiresWords,
} from "./lib/meta-channels"
import { when } from "./lib/orders"
import type { SofiOverview } from "./lib/sofi"
import { SOFI_KEY, useSetEnabled } from "./sofi"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Lo que comparten las páginas de WhatsApp, Instagram y Messenger (lienzo «Conectar WhatsApp,
 * Instagram y Messenger», tableros 04 a 09): el mismo encabezado, la línea de Sofi, «se cayó», la
 * guía de «Con tu propia app de Meta» y las dos páginas nuevas, la de Instagram y la de Messenger.
 * Todo lo cambia quien tiene `settings`; lo demás lo mira.
 */

/** El nombre del interruptor en Instagram: la Ayuda lo cita tal cual. */
const ALLOW_MESSAGES = "«Permitir acceso a los mensajes»"

export const WHATSAPP_KEY = (storeId: string) => ["whatsapp", storeId]

const ICONS: Record<MetaChannel, typeof MessageCircle> = {
  whatsapp: MessageCircle,
  instagram: Camera,
  messenger: MessagesSquare,
}

export function useCanEdit(): boolean {
  return useStoreContext().store.permissions.includes("settings")
}

/** La tarjeta de un chat: el mismo encabezado en los tres, con su estado. */
export function ChannelCard({
  channel,
  state,
  description,
  children,
}: {
  channel: MetaChannel
  state: "none" | "connected" | "lost" | null
  description?: string
  children: ReactNode
}) {
  const Icon = ICONS[channel]
  const name = CHANNEL_NAMES[channel]
  return (
    <section
      aria-labelledby={`chat-${channel}`}
      className="elevated overflow-hidden rounded-xl border bg-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-4">
        <div className="flex min-w-0 gap-3">
          <span
            aria-hidden
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted"
          >
            <Icon className="size-5" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id={`chat-${channel}`} className="text-base font-semibold">
              {name}
            </h2>
            <p className="text-sm text-muted-foreground">
              {description ?? CHANNEL_PURPOSE[channel]}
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
      <div className="border-t px-5 py-4">{children}</div>
    </section>
  )
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  )
}

/** Cómo saber que funciona: escribirse desde otro celular o cuenta. */
export function TryIt({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex gap-2 rounded-lg bg-success-soft px-4 py-3 text-sm">
      <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
      <span>{children}</span>
    </p>
  )
}

/**
 * Si Sofi va a responder por este chat. Sofi se enciende para toda la tienda: encendida, contesta
 * también a las clientas de siempre; apagada, responde la persona.
 */
export function SofiLine({ where, canEdit }: { where: string; canEdit: boolean }) {
  const { store } = useStoreContext()
  const overview = useQuery({
    queryKey: SOFI_KEY(store.id),
    queryFn: () => api<SofiOverview>(`/api/stores/${store.id}/sofi`),
  })
  const toggle = useSetEnabled()
  if (!overview.data) return null
  const enabled = overview.data.settings.enabled
  const action = canEdit ? (
    <Button
      variant="outline"
      size="sm"
      className="min-h-11"
      disabled={toggle.isPending}
      onClick={() =>
        toggle.mutate(!enabled, {
          onError: (error) => toast.error(submitErrorMessage(error)),
        })
      }
    >
      {enabled ? "Pausar Sofi" : "Encender Sofi"}
    </Button>
  ) : null
  return enabled ? (
    <PageNotice tone="alarma" label="Sofi" action={action}>
      Sofi está encendida: desde ahora responde a quien te escriba por {where}, también a tus
      clientas de siempre.
    </PageNotice>
  ) : (
    <PageNotice tone="aviso" label="Sofi" action={action}>
      Sofi está apagada: respondes tú.
    </PageNotice>
  )
}

/** El otro camino, siempre abajo y aparte: tu propia app de Meta. */
/**
 * El botón de Meta que Meta todavía no habilita para gestorIA: se ve en su lugar, apagado y con
 * «Muy pronto», para que la tienda sepa que viene; mientras tanto conecta con su propia app.
 */
export function SoonButton({ label }: { label: string }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button className="min-h-11 w-full sm:w-fit" disabled aria-describedby={id}>
          {label}
        </Button>
        <Badge variant="outline">Muy pronto</Badge>
      </div>
      <p id={id} className="text-muted-foreground">
        Meta todavía no habilita este botón. Mientras tanto, conéctalo con tu propia app de Meta.
      </p>
    </div>
  )
}

export function OwnAppLink({ channel }: { channel: MetaChannel }) {
  const { store } = useStoreContext()
  return (
    <p className="text-sm text-muted-foreground">
      ¿Ya tienes tu propia app en Meta?{" "}
      <Link
        to={`/s/$id/settings/integrations/${channel}/own-app`}
        params={{ id: store.id }}
        className="inline-flex min-h-11 items-center font-medium text-primary hover:underline sm:min-h-0"
      >
        Conectar con tu propia app de Meta
      </Link>{" "}
      · Soporte te ayuda a armarla
    </p>
  )
}

/** `when()` ya acaba en punto («11:21 a. m.»): no se le pone otro. */
const endSentence = (text: string) => (text.endsWith(".") ? text : `${text}.`)

/** «Se cayó»: arriba de la página del canal, qué pasó y el botón para arreglarlo. */
export function LostBox({
  channel,
  at,
  reason,
  action,
}: {
  channel: MetaChannel
  at: string | null
  reason: string | null | undefined
  action?: ReactNode
}) {
  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"
    >
      <p className="font-semibold">
        Tu {CHANNEL_NAMES[channel]} se desconectó{at ? ` ${endSentence(when(at))}` : "."}
      </p>
      <p>{lostWords(channel, reason)}</p>
      <p className="text-muted-foreground">
        Los chats que ya llegaron se quedan en la Bandeja. {LOST_STILL}
      </p>
      {action ? <div className="flex flex-wrap gap-2">{action}</div> : null}
    </div>
  )
}

/** Las partes de un cajón de confirmar un permiso o una página, con el aspecto de las filas. */
export function ChoiceRow({
  value,
  disabled,
  title,
  detail,
}: {
  value: string
  disabled?: boolean
  title: string
  detail: string
}) {
  return (
    <FieldLabel
      className={`flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 text-sm font-normal ${disabled ? "cursor-not-allowed opacity-60" : ""}`}
    >
      <RadioGroupItem value={value} disabled={disabled} className="mt-0.5" />
      <span className="flex min-w-0 flex-col">
        <span className="font-semibold">{title}</span>
        <span className="text-muted-foreground">{detail}</span>
      </span>
    </FieldLabel>
  )
}

/* ------------------------------------------------------------- Instagram y Messenger */

function useLogin(storeId: string, channel: SocialChannel) {
  return useMutation({
    mutationFn: (publish?: boolean) =>
      api<{ url: string }>(`/api/stores/${storeId}/social-channels/${channel}/login`, {
        method: "POST",
        body: publish ? { publish: true } : {},
      }),
    // La pantalla entera pasa a Meta y vuelve a esta misma página.
    onSuccess: ({ url }) => location.assign(url),
  })
}

const BASE = (storeId: string, channel: SocialChannel) =>
  `/api/stores/${storeId}/social-channels/${channel}`

/** La página de Instagram o de Messenger: conectar con el botón, conectado y «Se cayó». */
export function SocialChannelPage({ channel }: { channel: SocialChannel }) {
  const { store } = useStoreContext()
  const storeId = store.id
  const canEdit = useCanEdit()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const [back] = useState(() => readLoginReturn(search))
  const name = CHANNEL_NAMES[channel]
  const social = useQuery({
    queryKey: SOCIAL_KEY(storeId),
    queryFn: () => api<SocialChannels>(`/api/stores/${storeId}/social-channels`),
  })
  const queryClient = useQueryClient()
  const data = social.data
  const line = data?.lines.find((item) => item.channel === channel)
  const lost = line?.lost ?? null
  const state = !data ? null : lost ? "lost" : line ? "connected" : "none"
  // Un Instagram unido a la página entra, vuelve a entrar y publica por el login de Messenger.
  const loginChannel: SocialChannel = line?.via === "facebook" ? "messenger" : channel
  const login = useLogin(storeId, loginChannel)
  const buttonOn = data?.buttons[loginChannel] ?? false
  const publishOn = loginChannel === "messenger" && Boolean(data?.buttons.messengerPublish)
  const [leaving, setLeaving] = useState(false)
  // Lo que trajo la vuelta de Meta: el aviso de error, la elección de página y «quedó conectada».
  const [notice, setNotice] = useState<string | null>(back.error)
  const [justConnected, setJustConnected] = useState(back.connected)
  const [selection, setSelection] = useState<string | null>(back.choose)
  const [finishing, setFinishing] = useState(Boolean(back.finish && canEdit))
  const started = useRef(false)

  // La vuelta ya se leyó: la dirección queda limpia, y `finish` se manda una sola vez (el servidor
  // lo toma una sola vez: recargar no lo repite porque ya no está en la dirección).
  useEffect(() => {
    if (!(back.finish || back.error || back.connected || back.choose)) return
    void navigate({
      to: `/s/$id/settings/integrations/${channel}`,
      params: { id: storeId },
      search: {},
      replace: true,
    })
    if (!back.finish || !canEdit || started.current) return
    started.current = true
    api<{ connected?: string[]; selectionId?: string }>(`${BASE(storeId, channel)}/login/finish`, {
      method: "POST",
      body: { loginId: back.finish },
    })
      .then(async (done) => {
        await queryClient.invalidateQueries({ queryKey: SOCIAL_KEY(storeId) })
        if (done.selectionId) setSelection(done.selectionId)
        else setJustConnected(true)
      })
      .catch((error: unknown) => setNotice(error instanceof ApiError ? error.code : "FAILED"))
      .finally(() => setFinishing(false))
  }, [back, canEdit, channel, navigate, queryClient, storeId])

  if (selection && channel === "messenger" && canEdit)
    return (
      <>
        <IntegrationsCrumb name={name} />
        <StoreHeader title="Messenger" />
        <PagePicker
          storeId={storeId}
          selectionId={selection}
          onBack={() => setSelection(null)}
          onDone={() => {
            setSelection(null)
            setJustConnected(true)
          }}
        />
      </>
    )

  const reconnect =
    line && canEdit && canReconnect(lost?.reason) ? (
      line.connectedWith === "own_app" ? (
        <Button
          className="min-h-11"
          render={
            <Link to={`/s/$id/settings/integrations/${channel}/own-app`} params={{ id: storeId }} />
          }
        >
          Volver a conectar
        </Button>
      ) : buttonOn ? (
        <Button className="min-h-11" disabled={login.isPending} onClick={() => login.mutate(false)}>
          Volver a conectar
        </Button>
      ) : (
        // Sin el botón de Meta no hay cómo volver a conectar desde aquí: queda la app propia.
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground">
            Meta todavía no habilita este botón. Mientras tanto, vuelve a conectar con tu propia app
            de Meta: Soporte te ayuda.
          </p>
          <div>
            <Button
              className="min-h-11"
              render={
                <Link
                  to={`/s/$id/settings/integrations/${channel}/own-app`}
                  params={{ id: storeId }}
                />
              }
            >
              Volver a conectar con tu propia app de Meta
            </Button>
          </div>
        </div>
      )
    ) : null

  return (
    <>
      <IntegrationsCrumb name={name} />
      <StoreHeader title={name} />
      {notice && line && !lost ? (
        // Ya estaba conectado: el intento que falló no cambió nada.
        <PageNotice tone="aviso" label="Sin cambios">
          No cambió nada: tu {name} sigue conectado como estaba. {loginErrorWords(notice, channel)}
        </PageNotice>
      ) : notice ? (
        <PageNotice
          tone="alarma"
          label="No se conectó"
          action={
            loginErrorNeedsOwnApp(notice) ? (
              <Button
                variant="outline"
                className="min-h-11"
                render={
                  <Link
                    to={`/s/$id/settings/integrations/${channel}/own-app`}
                    params={{ id: storeId }}
                  />
                }
              >
                Con tu propia app
              </Button>
            ) : undefined
          }
        >
          {loginErrorWords(notice, channel)}
        </PageNotice>
      ) : null}
      <ChannelCard channel={channel} state={state}>
        {finishing ? (
          <SkeletonRegion message="Conectando…">
            <p className="text-sm text-muted-foreground">Conectando…</p>
          </SkeletonRegion>
        ) : social.isPending ? (
          <SkeletonRegion message={`Cargando tu ${name}`}>
            <div className="h-16 animate-pulse rounded-lg bg-muted" />
          </SkeletonRegion>
        ) : social.isError ? (
          <ErrorState
            className="[&_button]:min-h-11"
            error={social.error}
            onRetry={() => void social.refetch()}
          />
        ) : line ? (
          <ConnectedSocial
            storeId={storeId}
            channel={channel}
            line={line}
            lines={data?.lines ?? []}
            justConnected={justConnected}
            canEdit={canEdit}
            reconnect={reconnect}
            buttonOn={buttonOn}
            publishOn={publishOn}
            onLoginPublish={() => login.mutate(true)}
            onChangePage={() => login.mutate(false)}
            busy={login.isPending}
            onDisconnect={() => setLeaving(true)}
          />
        ) : (
          <NotConnectedSocial
            channel={channel}
            canEdit={canEdit}
            buttonOn={buttonOn}
            busy={login.isPending}
            onConnect={() => login.mutate(false)}
          />
        )}
        {login.isError ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {login.error instanceof ApiError && login.error.code === "BUTTON_OFF"
              ? loginErrorWords("not_enabled", channel)
              : submitErrorMessage(login.error)}
          </p>
        ) : null}
      </ChannelCard>
      {line ? (
        <DisconnectSocial
          open={leaving}
          storeId={storeId}
          channel={channel}
          line={line}
          onClose={() => setLeaving(false)}
        />
      ) : null}
    </>
  )
}

function NotConnectedSocial({
  channel,
  canEdit,
  buttonOn,
  busy,
  onConnect,
}: {
  channel: SocialChannel
  canEdit: boolean
  buttonOn: boolean
  busy: boolean
  onConnect: () => void
}) {
  return (
    <div className="flex flex-col gap-4 text-sm">
      {channel === "instagram" ? (
        <div className="rounded-lg border px-4 py-3">
          <h3 className="font-semibold">Antes, en tu Instagram</h3>
          <ol className="mt-2 flex flex-col gap-2">
            <li className="flex gap-2">
              <span aria-hidden className="font-semibold">
                1
              </span>
              <span>
                <b>Tu cuenta es profesional.</b> De empresa o de creador. Si es personal, cámbiala
                gratis en Configuración › Tipo de cuenta.
              </span>
            </li>
            <li className="flex gap-2">
              <span aria-hidden className="font-semibold">
                2
              </span>
              <span>
                <b>Permite el acceso a tus mensajes.</b> Configuración › Mensajes y respuestas a
                historias › Controles de mensajes › Herramientas conectadas › enciende{" "}
                {ALLOW_MESSAGES}.
              </span>
            </li>
          </ol>
        </div>
      ) : null}
      <p className="rounded-lg bg-muted px-4 py-3">
        <b>Ten a la mano:</b>{" "}
        {channel === "instagram"
          ? "tu Facebook, o el correo y la contraseña del Instagram de tu tienda. Meta te mostrará tus cuentas de Instagram: marca solo la de tu tienda y acepta lo que te pide."
          : "tu Facebook. Tienes que ser administradora de la página de tu tienda. Facebook te mostrará tus páginas: marca la de tu tienda y acepta todo lo que te pide. Si quitas un permiso, Facebook no conecta nada."}
      </p>
      {!canEdit ? (
        <p className="text-muted-foreground">Lo conecta el Dueño o un Administrador.</p>
      ) : buttonOn ? (
        <Button className="min-h-11 w-full sm:w-fit" disabled={busy} onClick={onConnect}>
          {busy
            ? "Abriendo…"
            : channel === "instagram"
              ? "Conectar con Instagram"
              : "Conectar con Facebook"}
        </Button>
      ) : (
        <SoonButton
          label={channel === "instagram" ? "Conectar con Instagram" : "Conectar con Facebook"}
        />
      )}
      {channel === "messenger" ? (
        <details className="rounded-lg border px-4 py-3">
          <summary className="min-h-11 cursor-pointer py-2 font-medium sm:min-h-0 sm:py-0">
            No tengo página de Facebook
          </summary>
          <p className="mt-2 text-muted-foreground">
            No hace falta crearla: puedes vender por WhatsApp e Instagram. Si más adelante creas
            una, la conectas aquí.
          </p>
        </details>
      ) : null}
      {canEdit ? <OwnAppLink channel={channel} /> : null}
    </div>
  )
}

function ConnectedSocial({
  storeId,
  channel,
  line,
  lines,
  justConnected,
  canEdit,
  reconnect,
  buttonOn,
  publishOn,
  onLoginPublish,
  onChangePage,
  busy,
  onDisconnect,
}: {
  storeId: string
  channel: SocialChannel
  line: SocialLine
  lines: SocialLine[]
  justConnected: boolean
  canEdit: boolean
  reconnect: ReactNode
  buttonOn: boolean
  publishOn: boolean
  onLoginPublish: () => void
  onChangePage: () => void
  busy: boolean
  onDisconnect: () => void
}) {
  const alsoInstagram =
    channel === "messenger" && lines.some((item) => item.channel === "instagram")
  const where = alsoInstagram ? "Messenger e Instagram" : CHANNEL_NAMES[channel]
  return (
    <div className="flex flex-col gap-4 text-sm">
      {line.lost ? (
        <LostBox channel={channel} at={line.lost.at} reason={line.lost.reason} action={reconnect} />
      ) : (
        <>
          {justConnected ? (
            <TryIt>
              {channel === "instagram"
                ? `${line.name} quedó conectada. Pruébalo: escríbele desde otra cuenta de Instagram. El mensaje aparece en la Bandeja en unos segundos.`
                : `${alsoInstagram ? `La página «${line.name}» y su Instagram quedaron conectadas` : `La página «${line.name}» quedó conectada`}. Pruébalo: escríbele a tu página desde otra cuenta de Facebook.`}
            </TryIt>
          ) : null}
          <SofiLine where={where} canEdit={canEdit} />
        </>
      )}
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <Fact label={channel === "instagram" ? "Cuenta" : "Página"}>{line.name}</Fact>
        <Fact label="Conectada">
          {when(line.connectedAt)}
          {line.connectedByName ? `, por ${line.connectedByName}` : ""} ·{" "}
          {line.connectedWith === "own_app" ? "con tu app" : "con el botón"}
        </Fact>
      </dl>
      {!line.lost ? (
        <PermissionsBox
          storeId={storeId}
          channel={channel}
          line={line}
          canEdit={canEdit}
          publishOn={publishOn}
          busy={busy}
          onPublish={onLoginPublish}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="min-h-11"
          render={<Link to="/s/$id/inbox" params={{ id: storeId }} />}
        >
          Ir a la Bandeja
        </Button>
        {canEdit && channel === "messenger" && buttonOn && line.connectedWith === "button" ? (
          <Button variant="outline" className="min-h-11" disabled={busy} onClick={onChangePage}>
            Cambiar de página
          </Button>
        ) : null}
        {canEdit ? (
          <Button variant="ghost" className="min-h-11" onClick={onDisconnect}>
            Desconectar
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/** Lo que dejó hacer a gestorIA en Meta: mensajes, publicar y (Messenger) anunciar. */
function PermissionsBox({
  storeId,
  channel,
  line,
  canEdit,
  publishOn,
  busy,
  onPublish,
}: {
  storeId: string
  channel: SocialChannel
  line: SocialLine
  canEdit: boolean
  /** Se puede pedir el permiso de publicar: por el login de Messenger con su configuración. */
  publishOn: boolean
  busy: boolean
  onPublish: () => void
}) {
  const queryClient = useQueryClient()
  const review = useMutation({
    mutationFn: () => api(`/api/stores/${storeId}/meta/permissions`, { method: "POST" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SOCIAL_KEY(storeId) })
      toast.success("Permisos revisados.")
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const permissions = line.permissions
  const publish =
    channel === "instagram" ? permissions.instagramPublish : permissions.facebookPublish
  const [choosing, setChoosing] = useState(false)
  const adsAccount = permissions.adAccountId
  return (
    <section
      className="rounded-lg border"
      aria-label="Lo que dejaste hacer a gestorIA"
      data-testid={`meta-permissions-${channel}`}
    >
      <h3 className="px-4 py-3 font-semibold">Lo que dejaste hacer a gestorIA</h3>
      <ul className="divide-y border-t">
        <PermissionRow
          title="Recibir y responder mensajes"
          detail={
            channel === "instagram"
              ? "Lo que te escriben a tu Instagram llega a la Bandeja."
              : "Lo que te escriben a la página llega a la Bandeja."
          }
          allowed={line.verified}
        />
        <PermissionRow
          title={
            channel === "instagram"
              ? "Publicar tus promociones en tu Instagram"
              : "Publicar tus promociones en la página"
          }
          detail="Desde cada promoción, con un toque. Sin este permiso, copias el texto y bajas la imagen."
          allowed={publish}
          action={
            !publish && canEdit && publishOn && line.connectedWith === "button" ? (
              <Button variant="outline" className="min-h-11" disabled={busy} onClick={onPublish}>
                Permitir publicar
              </Button>
            ) : undefined
          }
        />
        {channel === "messenger" ? (
          <PermissionRow
            title="Anunciar y ver cuánto gastas"
            detail={
              adsAccount
                ? permissions.ads
                  ? `Cuenta de anuncios: ${adsAccount}.`
                  : `Sin permiso para anunciar con la cuenta ${adsAccount}.`
                : "Elige la cuenta de anuncios de tu negocio."
            }
            allowed={permissions.ads}
            action={
              canEdit ? (
                <Button variant="outline" className="min-h-11" onClick={() => setChoosing(true)}>
                  {adsAccount ? "Cambiar cuenta" : "Elegir cuenta de anuncios"}
                </Button>
              ) : undefined
            }
          />
        ) : null}
      </ul>
      {line.connectedWith === "own_app" && canEdit ? (
        <div className="border-t px-4 py-3">
          <Button
            variant="outline"
            className="min-h-11"
            disabled={review.isPending}
            onClick={() => review.mutate()}
          >
            Revisar permisos
          </Button>
          <p className="mt-1 text-muted-foreground">
            Con tu app, los permisos los das en Meta. Si los cambiaste, revísalos aquí.
          </p>
        </div>
      ) : null}
      {choosing ? (
        <AdAccountDrawer
          storeId={storeId}
          current={adsAccount}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </section>
  )
}

function PermissionRow({
  title,
  detail,
  allowed,
  action,
}: {
  title: string
  detail: string
  allowed: boolean
  action?: ReactNode
}) {
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">{detail}</p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {allowed ? (
          <Badge variant="success">Permitido</Badge>
        ) : (
          <Badge variant="outline">Sin permiso</Badge>
        )}
        {action}
      </div>
    </li>
  )
}

interface AdAccount {
  id: string
  name: string
  currency: string | null
  canAdvertise: boolean
}

/** La cuenta de anuncios se elige de la lista de Meta; nada se escribe a mano. */
function AdAccountDrawer({
  storeId,
  current,
  onClose,
}: {
  storeId: string
  current: string | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const accounts = useQuery({
    queryKey: ["meta-ad-accounts", storeId],
    queryFn: () => api<AdAccount[]>(`/api/stores/${storeId}/meta/ad-accounts`),
  })
  const save = useMutation({
    mutationFn: (adAccountId: string | null) =>
      api(`/api/stores/${storeId}/meta/ad-account`, { method: "PUT", body: { adAccountId } }),
  })
  const form = useAppForm({
    defaultValues: { adAccountId: current ?? "" },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value.adAccountId || null)
      await queryClient.invalidateQueries({ queryKey: SOCIAL_KEY(storeId) })
      toast.success("Cuenta de anuncios guardada.")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const options = [
    { value: "", label: "Ninguna" },
    ...(accounts.data ?? []).map((account) => ({
      value: account.id,
      label: `${account.name}${account.currency ? ` · ${account.currency}` : ""}${account.canAdvertise ? "" : " · no puede anunciar"}`,
      disabled: !account.canAdvertise,
    })),
  ]
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      {...surface}
      open
      title="Cuenta de anuncios"
      description="La lista es la que Meta te muestra. Elige la de tu negocio."
      onClose={onClose}
      isLoading={accounts.isPending}
      submitLabel="Guardar la cuenta"
    >
      {accounts.isError ? (
        <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : (
        <FieldGroup className="gap-5">
          <form.AppField name="adAccountId">
            {(field) => <field.SelectField label="Cuenta de anuncios" options={options} />}
          </form.AppField>
        </FieldGroup>
      )}
    </FormDrawer>
  )
}

function DisconnectSocial({
  open,
  storeId,
  channel,
  line,
  onClose,
}: {
  open: boolean
  storeId: string
  channel: SocialChannel
  line: SocialLine
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api(BASE(storeId, channel), { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SOCIAL_KEY(storeId) })
      toast.success(`${CHANNEL_NAMES[channel]} desconectado`)
      onClose()
    },
  })
  return (
    <ConfirmDialog
      open={open}
      title={
        channel === "messenger"
          ? `¿Desconectar la página «${line.name}»?`
          : `¿Desconectar ${line.name}?`
      }
      description={`Lo que te escriban ya no llega a gestorIA y Sofi deja de responder por ${CHANNEL_NAMES[channel]}. Las conversaciones que ya llegaron se quedan. Puedes volver a conectarla cuando quieras.`}
      confirmLabel="Desconectar"
      pending={remove.isPending}
      error={remove.isError ? submitErrorMessage(remove.error) : null}
      onConfirm={() => remove.mutate()}
      onClose={onClose}
    />
  )
}

/** Al volver de Facebook: elegir cuál de las páginas es la de la tienda. */
function PagePicker({
  storeId,
  selectionId,
  onBack,
  onDone,
}: {
  storeId: string
  selectionId: string
  onBack: () => void
  onDone: () => void
}) {
  const social = useQuery({
    queryKey: SOCIAL_KEY(storeId),
    queryFn: () => api<SocialChannels>(`/api/stores/${storeId}/social-channels`),
  })
  const selection = useQuery({
    queryKey: ["messenger-selection", storeId, selectionId],
    queryFn: () =>
      api<{ expiresAt: string; pages: PickPage[] }>(
        `/api/stores/${storeId}/social-channels/messenger/selection/${encodeURIComponent(selectionId)}`,
      ),
    retry: false,
  })
  const pages = selection.data?.pages ?? []
  const storeHasInstagram = (social.data?.lines ?? []).some((line) => line.channel === "instagram")
  const back = (
    <Button variant="outline" className="min-h-11" onClick={onBack}>
      Volver a intentar
    </Button>
  )
  return (
    <section
      aria-labelledby="pick-page"
      className="elevated flex flex-col gap-4 rounded-xl border bg-card px-5 py-4 text-sm"
    >
      <div>
        <h2 id="pick-page" className="text-base font-semibold">
          ¿Cuál es la página de tu tienda?
        </h2>
        {selection.data ? (
          <p className="text-muted-foreground">
            {pages.length === 1
              ? "Marcaste 1 página en Facebook."
              : `Marcaste ${pages.length} páginas en Facebook. Elige una.`}
          </p>
        ) : null}
      </div>
      {selection.isPending ? (
        <SkeletonRegion message="Cargando tus páginas">
          <div className="h-24 animate-pulse rounded-lg bg-muted" />
        </SkeletonRegion>
      ) : selection.isError ? (
        <div className="flex flex-col gap-3">
          <ErrorState error={selection.error} />
          <div>{back}</div>
        </div>
      ) : pages.length === 0 ? (
        <div className="flex flex-col gap-3">
          <p>Facebook no mandó ninguna página. Vuelve a intentarlo y marca la de tu tienda.</p>
          <div>{back}</div>
        </div>
      ) : (
        <PageChoice
          storeId={storeId}
          selectionId={selectionId}
          pages={pages}
          storeHasInstagram={storeHasInstagram}
          onDone={onDone}
        />
      )}
    </section>
  )
}

/** Elegir la página (y, si se ofrece, su Instagram unido) y conectarla. */
function PageChoice({
  storeId,
  selectionId,
  pages,
  storeHasInstagram,
  onDone,
}: {
  storeId: string
  selectionId: string
  pages: PickPage[]
  storeHasInstagram: boolean
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const connect = useMutation({
    mutationFn: (body: { pageId: string; alsoInstagram: boolean }) =>
      api<{ connected: string[] }>(
        `/api/stores/${storeId}/social-channels/messenger/selection/${encodeURIComponent(selectionId)}`,
        { method: "POST", body },
      ),
  })
  const form = useAppForm({
    defaultValues: { pageId: defaultPage(pages), alsoInstagram: true },
    validators: {
      onSubmit: z.object({
        pageId: z.string().min(1, "Elige la página de tu tienda."),
        alsoInstagram: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      const offer = offerInstagram(
        pages.find((item) => item.id === value.pageId),
        storeHasInstagram,
      )
      await connect.mutateAsync({
        pageId: value.pageId,
        alsoInstagram: offer && value.alsoInstagram,
      })
      await queryClient.invalidateQueries({ queryKey: SOCIAL_KEY(storeId) })
      onDone()
    },
  })
  const submit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  const chosen = useStore(form.store, (state) => state.values.pageId)
  const page = pages.find((item) => item.id === chosen)
  const offer = offerInstagram(page, storeHasInstagram)
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <form.AppField name="pageId">
        {(field) => (
          <field.Group legend={<span className="sr-only">Páginas de Facebook</span>}>
            {(control) => (
              <RadioGroup
                aria-labelledby="pick-page"
                aria-invalid={control.invalid || undefined}
                aria-describedby={control.describedBy}
                value={field.state.value}
                onValueChange={(next) => {
                  field.handleChange(next as string)
                  field.handleBlur()
                }}
                className="flex flex-col gap-2"
              >
                {pages.map((item) => (
                  <ChoiceRow
                    key={item.id}
                    value={item.id}
                    disabled={item.takenByOtherStore}
                    title={item.name}
                    detail={
                      item.takenByOtherStore
                        ? "Ya está conectada en otra tienda de gestorIA."
                        : item.instagram
                          ? `Instagram unido: ${handle(item.instagram.username)}`
                          : "Sin Instagram unido"
                    }
                  />
                ))}
              </RadioGroup>
            )}
          </field.Group>
        )}
      </form.AppField>
      {offer && page?.instagram ? (
        <form.AppField name="alsoInstagram">
          {(field) => (
            <FieldLabel className="flex min-h-11 w-full font-normal cursor-pointer items-start gap-3 rounded-lg bg-muted px-4 py-3">
              <Checkbox
                checked={field.state.value}
                onCheckedChange={(next) => field.handleChange(next === true)}
                className="mt-0.5"
              />
              <span className="flex min-w-0 flex-col">
                <span className="font-semibold">
                  Conectar también {handle(page.instagram?.username)}{" "}
                  <Badge variant="success">Recomendado</Badge>
                </span>
                <span className="text-muted-foreground">
                  El Instagram unido a esta página. Sus mensajes directos también llegan a la
                  Bandeja.
                </span>
              </span>
            </FieldLabel>
          )}
        </form.AppField>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-11 w-full sm:w-auto" disabled={connect.isPending}>
          {connect.isPending ? "Conectando…" : "Conectar esta página"}
        </Button>
      </div>
    </form>
  )
}

/* ------------------------------------------------------------ Con tu propia app de Meta */

const appShape = z.object({
  appId: z
    .string()
    .trim()
    .regex(/^\d{5,}$/, "Solo números: el identificador de tu app."),
  appSecret: z
    .string()
    .trim()
    .regex(
      /^[A-Za-z0-9]{32}$/,
      "Esa clave secreta no está completa: tiene 32 letras y números. Cópiala de nuevo desde Configuración › Básica.",
    ),
})

const whatsappShape = z.object({
  phoneNumberId: z.string().trim().regex(/^\d+$/, "Solo números."),
  wabaId: z.string().trim().regex(/^\d+$/, "Solo números."),
  accessToken: z.string().trim().min(20, "Pega la clave que no vence."),
})

const pageShape = z.object({
  phoneNumberId: z.string(),
  wabaId: z.string(),
  accessToken: z.string().trim().min(20, "Pega la clave de la página."),
})

const OPEN_META = "https://developers.facebook.com/apps/"

const HOW_TO: Record<MetaChannel, { webhook: string; step4: string }> = {
  whatsapp: {
    webhook:
      "En tu app: WhatsApp › Configuración › Webhook › Editar. Pega los dos, toca «Verificar y guardar» y activa «messages».",
    step4: "",
  },
  messenger: {
    webhook:
      "En tu app: Messenger › Configuración › Webhooks › Agregar. Pega los dos, toca «Verificar y guardar» y suscribe tu página a «messages».",
    step4:
      "Es la clave de tu página, de las que no vencen: en Configuración del negocio › Usuarios del sistema, con tu página asignada. Genera la clave, elige tu app y «Nunca».",
  },
  instagram: {
    webhook:
      "En tu app: Instagram › Configuración › Webhooks › Agregar. Pega los dos, toca «Verificar y guardar» y activa «messages».",
    step4:
      "Con tu propia app, Instagram usa la página unida a tu Instagram. Pega la clave de esa página, de las que no vencen: Configuración del negocio › Usuarios del sistema, con tu página asignada. Genera la clave, elige tu app y «Nunca».",
  },
}

/** Una clave que vence se dice con su fecha, antes de guardar. */
function expiresMessage(error: unknown): string | null {
  if (error instanceof ApiError && error.code === "TOKEN_EXPIRES")
    return error.fields.expiresAt ? tokenExpiresWords(error.fields.expiresAt) : error.message
  return null
}

/** La guía de un canal con su propia app: cuatro pasos en orden, cada uno con su ayuda. */
export function OwnAppPage({ channel }: { channel: MetaChannel }) {
  const { store } = useStoreContext()
  const storeId = store.id
  const canEdit = useCanEdit()
  const navigate = useNavigate()
  const name = CHANNEL_NAMES[channel]
  const app = useQuery({
    queryKey: META_APP_KEY(storeId),
    queryFn: () => api<MetaApp>(`/api/stores/${storeId}/meta-app`),
    // Meta confirma la dirección cuando la persona toca «Verificar y guardar»: se mira sola.
    refetchInterval: (query) => (query.state.data?.state === "pending" ? 4000 : false),
  })
  const [editing, setEditing] = useState<"app" | "channel" | null>(null)
  const progress = ownAppProgress(app.data, false)
  const data = app.data

  return (
    <>
      <nav aria-label="Ubicación" className="flex flex-wrap items-center gap-2 text-sm">
        <Link
          className="inline-flex min-h-11 items-center text-primary hover:underline"
          to="/s/$id/settings/integrations"
          params={{ id: storeId }}
        >
          Integraciones
        </Link>
        <span aria-hidden>›</span>
        <Link
          className="inline-flex min-h-11 items-center text-primary hover:underline"
          to={`/s/$id/settings/integrations/${channel}`}
          params={{ id: storeId }}
        >
          {name}
        </Link>
        <span aria-hidden>›</span>
        <span aria-current="page">Con tu propia app</span>
      </nav>
      <PageNotice
        tone="aviso"
        label="Soporte"
        action={
          <Button
            variant="outline"
            className="min-h-11"
            render={
              <a
                href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Armar mi app de Meta para ${name}`)}`}
              />
            }
          >
            Pedir ayuda a Soporte
          </Button>
        }
      >
        ¿Primera vez en Meta para desarrolladores? Soporte te ayuda a armarla, paso a paso.
      </PageNotice>
      <StoreHeader
        title="Con tu propia app de Meta"
        subtitle={`${name}: tu app, tu cuenta y tus claves. gestorIA solo recibe y responde los mensajes.`}
      />
      {!canEdit ? (
        <p className="text-sm text-muted-foreground">Lo conecta el Dueño o un Administrador.</p>
      ) : app.isPending ? (
        <SkeletonRegion message="Cargando la guía">
          <div className="h-32 animate-pulse rounded-lg bg-muted" />
        </SkeletonRegion>
      ) : app.isError ? (
        <ErrorState
          className="[&_button]:min-h-11"
          error={app.error}
          onRetry={() => void app.refetch()}
        />
      ) : (
        <ol className="flex flex-col gap-3">
          <Step
            n={1}
            done={progress.done[1]}
            open={progress.open === 1}
            title="Crea tu app en Meta"
            summary="Guardado · Meta lo confirma en el paso 3, cuando verifique la dirección."
          >
            <p>
              En Meta para desarrolladores toca «Crear app», elige el tipo «Empresa» y agrega{" "}
              {channel === "whatsapp"
                ? "WhatsApp"
                : channel === "messenger"
                  ? "Messenger"
                  : "Instagram"}
              .
            </p>
            {channel !== "whatsapp" ? (
              <p className="rounded-lg bg-muted px-3 py-2">
                Tu app tiene que estar <b>publicada</b>: mientras está «en desarrollo», solo llegan
                los mensajes de personas con un rol en tu app.
              </p>
            ) : null}
            <Where>
              Entra en developers.facebook.com › Mis apps › Crear app. Meta puede cambiar los
              nombres de sus pantallas.
            </Where>
            <div>
              <Button
                variant="outline"
                className="min-h-11"
                render={<a href={OPEN_META} target="_blank" rel="noreferrer" />}
              >
                Abrir Meta para desarrolladores <ExternalLink aria-hidden className="size-4" />
              </Button>
            </div>
          </Step>
          <Step
            n={2}
            done={progress.done[2]}
            open={progress.open === 1}
            title="Pega el identificador y la clave secreta de tu app"
            summary={
              data?.appId
                ? `Guardado · App ${data.appId.length > 8 ? `${data.appId.slice(0, 4)}…${data.appId.slice(-4)}` : data.appId}. La clave secreta se guardó y no se vuelve a mostrar.`
                : undefined
            }
            action={
              <Button
                variant={progress.done[2] ? "ghost" : "default"}
                className="min-h-11"
                onClick={() => setEditing("app")}
              >
                {progress.done[2] ? "Cambiar" : "Pegar los datos"}
              </Button>
            }
          >
            <Where>
              En tu app: Configuración de la app › Básica. El identificador está arriba; la clave
              secreta, con «Mostrar».
            </Where>
          </Step>
          <Step
            n={3}
            done={progress.done[3]}
            open={progress.open === 3}
            locked={!progress.done[2]}
            lockedText="Se abre cuando pegues los datos de tu app."
            title="Copia esta dirección y este código en tu app"
          >
            {data?.webhookUrl && data.verifyToken ? (
              <>
                <p>{HOW_TO[channel].webhook}</p>
                <CopyRow label="Dirección de avisos" value={data.webhookUrl} />
                <CopyRow label="Código de verificación" value={data.verifyToken} />
                <p role="status" className="text-muted-foreground">
                  {data.state === "verified"
                    ? "Meta confirmó la dirección."
                    : "Esperando que Meta confirme la dirección. Esta parte cambia sola cuando toques «Verificar y guardar» en Meta."}
                </p>
              </>
            ) : null}
          </Step>
          <Step
            n={4}
            done={false}
            open={progress.open === 4}
            locked={!progress.done[3]}
            lockedText="Se abre cuando Meta confirme la dirección."
            title={
              channel === "whatsapp"
                ? "Pega los datos de tu número y conecta"
                : "Pega la clave de la página y conecta"
            }
            action={
              <Button className="min-h-11" onClick={() => setEditing("channel")}>
                {channel === "whatsapp" ? "Pegar los datos" : "Pegar la clave"}
              </Button>
            }
          >
            {channel === "whatsapp" ? (
              <>
                <Where>
                  En tu app: WhatsApp › Configuración de la API, debajo de tu número. La clave que
                  no vence: Configuración del negocio › Usuarios del sistema › Generar clave. Elige
                  tu app, «Nunca» y los dos permisos de WhatsApp.
                </Where>
                <p className="text-muted-foreground">
                  Si la clave vence, gestorIA lo dice antes de guardar. No se guarda nada hasta que
                  todo esté bien.
                </p>
              </>
            ) : (
              <>
                <Where>{HOW_TO[channel].step4}</Where>
                <p className="text-muted-foreground">
                  Si la clave vence, gestorIA lo dice antes de guardar.
                </p>
              </>
            )}
          </Step>
        </ol>
      )}
      <div>
        <Button
          variant="ghost"
          className="min-h-11"
          render={<Link to={`/s/$id/settings/integrations/${channel}`} params={{ id: storeId }} />}
        >
          Volver al botón
        </Button>
      </div>
      {editing === "app" ? (
        <AppDrawer
          storeId={storeId}
          onClose={() => setEditing(null)}
          onSaved={() => void app.refetch()}
        />
      ) : null}
      {editing === "channel" ? (
        <ChannelKeysDrawer
          storeId={storeId}
          channel={channel}
          onClose={() => setEditing(null)}
          onConnected={() => {
            setEditing(null)
            void navigate({
              to: `/s/$id/settings/integrations/${channel}`,
              params: { id: storeId },
              search: channel === "whatsapp" ? {} : { connected: "1" },
            })
          }}
        />
      ) : null}
    </>
  )
}

/** Un paso: en verde al quedar hecho; el que no toca todavía dice cuándo se abre. */
function Step({
  n,
  done,
  open,
  locked,
  lockedText,
  title,
  summary,
  action,
  children,
}: {
  n: OwnAppStep
  done: boolean
  open: boolean
  locked?: boolean
  lockedText?: string
  title: string
  summary?: string
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <li
      aria-current={open && !locked ? "step" : undefined}
      className={`rounded-xl border bg-card px-4 py-3 text-sm ${done ? "border-success/40 bg-success-soft" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="flex min-w-0 items-start gap-2 text-sm font-semibold">
          <span
            aria-hidden
            className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs ${done ? "bg-success text-success-foreground" : "bg-muted"}`}
          >
            {done ? <Check className="size-3.5" /> : n}
          </span>
          <span>
            {title}
            {done ? <span className="sr-only"> (guardado)</span> : null}
          </span>
        </h2>
        {!locked && action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {locked ? (
        <p className="mt-2 text-muted-foreground">{lockedText}</p>
      ) : done && summary ? (
        <p className="mt-2">{summary}</p>
      ) : (
        <div className="mt-2 flex flex-col gap-3">{children}</div>
      )}
    </li>
  )
}

function Where({ children }: { children: ReactNode }) {
  return (
    <details className="rounded-lg border px-3 py-2">
      <summary className="min-h-11 cursor-pointer py-2 font-medium sm:min-h-0 sm:py-0">
        ¿Dónde lo encuentro?
      </summary>
      <p className="mt-2 text-muted-foreground">{children}</p>
    </details>
  )
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 basis-56 break-all rounded-lg bg-muted px-3 py-2 text-xs">
          {value}
        </code>
        <Button
          variant="outline"
          className="min-h-11"
          aria-label={`Copiar ${label.toLowerCase()}`}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value)
              setCopied(true)
              window.setTimeout(() => setCopied(false), 2000)
            } catch {
              toast.error("No se pudo copiar. Selecciona el texto y cópialo.")
            }
          }}
        >
          <Copy aria-hidden className="size-4" /> {copied ? "Copiado" : "Copiar"}
        </Button>
      </div>
    </div>
  )
}

function AppDrawer({
  storeId,
  onClose,
  onSaved,
}: {
  storeId: string
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: z.infer<typeof appShape>) =>
      api(`/api/stores/${storeId}/meta-app`, { method: "POST", body }),
  })
  const form = useAppForm({
    defaultValues: { appId: "", appSecret: "" },
    validators: { onSubmit: appShape },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      onSaved()
      toast.success("Datos de tu app guardados.")
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    formMessage: (error) =>
      error instanceof ApiError && error.code === "CONNECTED"
        ? "Hay un canal conectado con tu app de antes. Para cambiar la app, abre ese canal (WhatsApp, Instagram o Messenger), toca «Desconectar» y vuelve a intentarlo."
        : null,
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      {...surface}
      open
      title="Los datos de tu app"
      description="Los copias de «Configuración de la app › Básica» en Meta. La clave secreta se guarda cifrada y no se vuelve a mostrar."
      onClose={onClose}
      submitLabel="Guardar"
    >
      <FieldGroup className="gap-5">
        <form.AppField name="appId">
          {(field) => (
            <field.TextField
              label="Identificador de la app"
              inputMode="numeric"
              autoComplete="off"
              description="Está arriba en «Básica». Solo números."
            />
          )}
        </form.AppField>
        <form.AppField name="appSecret">
          {(field) => (
            <field.TextField
              label="Clave secreta de la app"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              description="Toca «Mostrar» en Meta para verla."
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/** El último paso: los datos del número (WhatsApp) o la clave de la página (Messenger e Instagram). */
function ChannelKeysDrawer({
  storeId,
  channel,
  onClose,
  onConnected,
}: {
  storeId: string
  channel: MetaChannel
  onClose: () => void
  onConnected: () => void
}) {
  const queryClient = useQueryClient()
  const whatsapp = channel === "whatsapp"
  const save = useMutation({
    mutationFn: (body: Record<string, string>) =>
      api(whatsapp ? `/api/stores/${storeId}/whatsapp` : BASE(storeId, channel), {
        method: "POST",
        body,
      }),
  })
  const form = useAppForm({
    defaultValues: { phoneNumberId: "", wabaId: "", accessToken: "" },
    validators: { onSubmit: whatsapp ? whatsappShape : pageShape },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(whatsapp ? value : { accessToken: value.accessToken })
      await queryClient.invalidateQueries({
        queryKey: whatsapp ? WHATSAPP_KEY(storeId) : SOCIAL_KEY(storeId),
      })
      toast.success(`${CHANNEL_NAMES[channel]} conectado`)
      onConnected()
    },
  })
  const surface = useFormSurface(form, { formMessage: expiresMessage })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      {...surface}
      open
      title={whatsapp ? "Los datos de tu número" : "La clave de tu página"}
      description="Se revisa todo con Meta antes de guardar; la clave se guarda cifrada y no se vuelve a mostrar."
      onClose={onClose}
      submitLabel={save.isPending ? "Revisando con Meta…" : "Comprobar y conectar"}
    >
      <FieldGroup className="gap-5">
        {whatsapp ? (
          <>
            <form.AppField name="phoneNumberId">
              {(field) => (
                <field.TextField
                  label="Identificador del número"
                  inputMode="numeric"
                  autoComplete="off"
                  description="En tu app: WhatsApp › Configuración de la API, debajo de tu número."
                />
              )}
            </form.AppField>
            <form.AppField name="wabaId">
              {(field) => (
                <field.TextField
                  label="Identificador de la cuenta de WhatsApp Business"
                  inputMode="numeric"
                  autoComplete="off"
                  description="En el mismo lugar, arriba. Es otro número: no es el del teléfono."
                />
              )}
            </form.AppField>
          </>
        ) : null}
        <form.AppField name="accessToken">
          {(field) => (
            <field.TextField
              label={whatsapp ? "Clave que no vence" : "Clave de la página que no vence"}
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              inputClassName="font-mono text-xs"
              description="En Configuración del negocio › Usuarios del sistema › Generar clave. Elige tu app y «Nunca»."
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}
