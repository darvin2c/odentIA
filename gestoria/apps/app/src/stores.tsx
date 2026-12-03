import { Avatar, AvatarFallback, AvatarImage, Button, Input, toast } from "@odentia/ui"
import { brandColorCss } from "@odentia/ui/lib/brand-color"
import {
  AlsoHave,
  AppShell,
  type AppShellNavEntry,
  type AppShellNavItem,
  Brand,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  HeaderUtilitiesProvider,
  LoadingState,
  NoticeStrip,
  PageHeader,
  type PageHeaderProps,
  PageShell,
  type Place,
  PlaceSwitcher,
  type RowActionItem,
  RowActions,
  SideDockProvider,
  SideDockSlot,
  type StripNotice,
  SubmitButton,
  submitErrorMessage,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router"
import {
  ArrowLeft,
  ArrowLeftRight,
  Banknote,
  ChartColumn,
  ChevronRight,
  CreditCard,
  House,
  KeyRound,
  LogOut,
  MailOpen,
  Megaphone,
  MessageCircle,
  Package,
  Tags,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Store,
  Truck,
  UserRound,
} from "lucide-react"
import {
  createContext,
  type MouseEventHandler,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { AccountChrome, StaffEntryCard, signOutAccount, useAdminAccess } from "./account-chrome"
import { HelpMenuItem, StoreHelpButton } from "./help"
import { accountToken, authClient, forgetToken, forgetUser } from "./lib/account"
import { ApiError, api, type Me, type MyStore, type MySupportState, ROLES } from "./lib/api"
import { ARGOS_KEY, type ArgosView } from "./lib/argos"
import { LINK_DOMAIN } from "./lib/brand"
import {
  markSelectorSeen,
  openedAgoText,
  readLastStore,
  rememberLastStore,
  selectorSeenBefore,
} from "./lib/create-store"
import { DraftGuard } from "./lib/draft-guard"
import { elsewhereGroups, useElsewhere } from "./lib/elsewhere"
import { configEntryFor, sectionById, seesSection } from "./lib/settings"
import { atTime, endedMessage, sentence, stripMessage } from "./lib/support"
import { readUrl } from "./lib/url-params"
import { OrderDrawerHost } from "./order/drawer"
import { NoShowHost } from "./order/not-coming"
import { SetupStepHint, SidebarSetupChecklist } from "./setup-menu"
import type { Team } from "./team"

/** Lo que la persona ve al entrar: sus tiendas y sus invitaciones. */
export function useMe() {
  return useQuery({ queryKey: ["yo"], queryFn: () => api<Me>("/api/me") })
}

const signOut = signOutAccount

/**
 * El enlace del router con lo que le pasan el armazón y el selector (`aria-current`, `title`,
 * `onClick`). `exact`: el armazón decide cuál es el destino activo, no cada prefijo de la ruta.
 */
export function RouterLink({
  to,
  search,
  children,
  ...rest
}: {
  to: string
  search?: Record<string, string>
  className?: string
  children: ReactNode
  title?: string
  onClick?: MouseEventHandler<HTMLAnchorElement>
}) {
  return (
    <Link to={to} search={search} activeOptions={{ exact: true }} {...rest}>
      {children}
    </Link>
  )
}

/** Mientras se sabe quién es y qué tiendas tiene: el aviso a la vista, sin el armazón. */
function Opening({ message }: { message: string }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas p-4">
      <LoadingState kind="indeterminate" message={message} className="w-full max-w-sm" />
    </div>
  )
}

/** Lo que no se pudo abrir antes de saber quién es: el error y «Reintentar», sin el armazón. */
function OpeningFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas p-4">
      <div className="w-full max-w-md">
        <ErrorState
          error={error instanceof Error ? error : "No se pudo cargar"}
          onRetry={onRetry}
        />
      </div>
    </div>
  )
}

/**
 * La franja de arriba de la tienda (`NoticeStrip`, una sola a la vista, la más grave primero),
 * con lo de soporte de gestorIA (ADR 0219; lienzo «gestorIA · Configuración, de nuevo», decisión
 * 10):
 *
 * - A soporte que mira: qué tienda, hasta cuándo y que no cambia nada. No se cierra; «Salir»
 *   termina solo esta mirada, nunca la sesión (que es la misma de la administración). Sigue al
 *   permiso: cada medio minuto y al vencer vuelve a preguntar, así lo que estaba a la vista no
 *   queda abierto después de que la tienda la saca o de que se termina el tiempo.
 * - A quien puede responderle (`team.manage`): el pedido de soporte para mirar la tienda, una
 *   sola vez aquí y no en cada apartado, y quién mira ahora. Se responde en Equipo y repartidores.
 */
function StoreStrip({ store }: { store: MyStore }) {
  const queryClient = useQueryClient()
  const watching = store.supportUntil
  const until = watching ?? ""
  const answers = store.permissions.includes("team.manage")
  const team = useQuery({
    queryKey: ["equipo", store.id],
    queryFn: () => api<Team>(`/api/stores/${store.id}/team`),
    enabled: answers,
    refetchInterval: answers ? 120_000 : false,
  })
  useEffect(() => {
    if (!watching) return
    const check = () => void queryClient.invalidateQueries({ queryKey: ["yo"] })
    const timer = window.setInterval(check, 30_000)
    const left = new Date(until).getTime() - Date.now()
    const atEnd = left > 0 ? window.setTimeout(check, left + 1_000) : undefined
    return () => {
      window.clearInterval(timer)
      if (atEnd) window.clearTimeout(atEnd)
    }
  }, [watching, until, queryClient])
  const leave = useMutation({
    mutationFn: () => api(`/api/stores/${store.id}/support/leave`, { method: "POST" }),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["yo"] }),
    onError: (error) => toast.error(error.message),
  })
  const notices: StripNotice[] = []
  // Una tienda de demo (ADR 0254) lo dice siempre, arriba: lo que se ve es de ejemplo.
  if (store.demo)
    notices.push({
      id: "tienda-demo",
      tone: "aviso",
      message:
        "Tienda de demo: sus clientas, pedidos y conversaciones son de ejemplo, y no se cobra nada.",
      short: "Tienda de demo",
    })
  if (watching)
    notices.push({
      id: "soporte-mirando",
      tone: "alarma",
      message: stripMessage(store.name, until),
      short: `Solo mirar · hasta ${atTime(until)}`,
      action: {
        label: "Salir",
        onSelect: () => {
          if (!leave.isPending) leave.mutate()
        },
      },
    })
  const toTeam = `/s/${store.id}/settings/team`
  for (const row of team.data?.support ?? []) {
    if (row.status === "requested")
      notices.push({
        id: `soporte-pide-${row.id}`,
        tone: "aviso",
        message: `${row.staffName} pide mirar tu tienda ${row.minutes} minutos. Solo mira: no cambia nada.`,
        short: `Soporte pide mirar ${row.minutes} minutos`,
        action: { label: "Revisar", to: toTeam },
      })
    else if (row.status === "active" && row.expiresAt)
      notices.push({
        id: `soporte-vigente-${row.id}`,
        tone: "aviso",
        message: `${row.staffName} ${row.usedAt ? "está mirando" : "puede mirar"} tu tienda hasta ${sentence(atTime(row.expiresAt))}`,
        short: `Soporte mira hasta ${atTime(row.expiresAt)}`,
        action: { label: "Ver", to: toTeam },
      })
  }
  if (notices.length === 0) return null
  const onlyDemo = notices.every((notice) => notice.id === "tienda-demo")
  return (
    <NoticeStrip
      label={onlyDemo ? "Tienda de demo" : "Soporte de gestorIA"}
      notices={notices}
      LinkComponent={RouterLink}
    />
  )
}

/**
 * El selector de tiendas, el mismo de las clínicas (`PlaceSwitcher`): la tienda y el rol de
 * quien está («Tienda · Dueño»), «Plan y pagos» si es del Dueño, sus otras tiendas y, al final,
 * sus invitaciones y crear otra.
 */
function StoreSwitcher({ me, store }: { me: Me; store: MyStore }) {
  const navigate = useNavigate()
  // Sus clínicas van en «También tienes» (ADR 0255). Soporte mirando una tienda ajena, no.
  const elsewhere = useElsewhere()
  // Bajo el nombre cabe una palabra: «Soporte», no «Soporte de gestorIA» (lo dice la franja).
  const roleOf = (item: MyStore) => (item.role === "support" ? "Soporte" : ROLES[item.role].name)
  const places: Place[] = me.stores.map((item) => ({
    id: item.id,
    name: item.name,
    brand: "gestoria",
    role: roleOf(item),
    href: `/s/${item.id}`,
  }))
  if (store.role !== "support") places.push(...(elsewhere.data ?? []))
  const invitations = me.invitations.length
  return (
    <PlaceSwitcher
      current={{ id: store.id, name: store.name, brand: "gestoria", role: roleOf(store) }}
      places={places}
      actions={
        store.permissions.includes("plan")
          ? [
              {
                label: "Plan y pagos",
                icon: <CreditCard aria-hidden />,
                onSelect: () =>
                  void navigate({
                    to: "/s/$id/settings/plan",
                    params: { id: store.id },
                  }),
              },
            ]
          : []
      }
      footerActions={[
        ...(invitations > 0
          ? [
              {
                label:
                  invitations === 1 ? "Ver tu invitación" : `Ver tus ${invitations} invitaciones`,
                icon: <MailOpen aria-hidden />,
                onSelect: () => void navigate({ to: "/", search: { change: 1 } }),
              },
            ]
          : []),
        // Soporte mirando una tienda ajena no viene a cambiar ni a crear su tienda.
        ...(store.role === "support"
          ? []
          : [
              {
                label: "Cambiar de tienda",
                icon: <ArrowLeftRight aria-hidden />,
                onSelect: () => void navigate({ to: "/", search: { change: 1 } }),
              },
              {
                label: "Crear otra tienda",
                icon: <Plus aria-hidden />,
                onSelect: () => void navigate({ to: "/s/new" }),
              },
            ]),
      ]}
      menuLabel="Menú de la tienda"
    />
  )
}

/**
 * El armazón de gestorIA, el mismo de las clínicas (`AppShell`; lienzo «Una cuenta, todas las
 * apps», tableros 6 y 7): la barra lateral con la marca, el selector de tiendas y las secciones
 * de la tienda; abajo, la persona con su nombre y su correo, Apariencia y «Cerrar sesión». Fuera
 * de una tienda (elegirla, crearla, una invitación), solo «Tus tiendas».
 */
export function Shell({
  me,
  store,
  bare = false,
  children,
}: {
  me: Me
  store?: MyStore
  /** La página pone su propio `PageShell` (las pantallas de la cuenta). */
  bare?: boolean
  children: ReactNode
}) {
  const { pathname } = useLocation()
  // La foto y el nombre, los de la cuenta: cambian en Mi perfil sin esperar otro token.
  const live = authClient.useSession().data?.user
  const canDispatch = store?.permissions.includes("deliveries") ?? false
  const dispatch = useQuery({
    queryKey: ["despachos-resumen", store?.id],
    queryFn: () => api<{ missed: number }>(`/api/stores/${store?.id}/dispatch/summary`),
    enabled: canDispatch,
    refetchInterval: 120_000,
  })
  // Lo que espera el sí de quien decide: el número de Argos en el menú (la misma consulta que su
  // pantalla, así no se pide dos veces).
  const decides = store?.permissions.includes("argos.decide") ?? false
  const argos = useQuery({
    queryKey: ARGOS_KEY(store?.id ?? ""),
    queryFn: () => api<ArgosView>(`/api/stores/${store?.id}/argos`),
    enabled: decides,
    refetchInterval: 300_000,
  })
  const items: AppShellNavEntry[] = store
    ? storeSections(store, dispatch.data?.missed ?? 0, argos.data?.waiting.length ?? 0)
    : [{ label: "Tus tiendas", to: "/", icon: Store }]
  // `store` deja en la cuenta el enlace para volver a esta tienda, como «Mi perfil» de la
  // clínica; vacía, fuera de una tienda, olvida la de antes. Ya en la cuenta, se conserva.
  const from: { store?: string } = pathname.startsWith("/account") ? {} : { store: store?.id ?? "" }
  return (
    <AppShell
      notice={store ? <StoreStrip store={store} /> : undefined}
      items={items}
      LinkComponent={RouterLink}
      pathname={pathname}
      user={{
        name: live?.name ?? me.person.name,
        email: live?.email ?? me.person.email,
        avatarUrl: live?.image ?? null,
        givenNames: live?.firstName ?? null,
        familyName: live?.lastName ?? null,
      }}
      userMenuItems={
        store?.role === "support"
          ? []
          : [
              {
                label: "Mi perfil",
                icon: UserRound,
                to: "/account",
                ...(from ? { search: from } : {}),
              },
              {
                label: "Cambiar contraseña",
                icon: KeyRound,
                to: "/account",
                search: { edit: "password", ...from },
              },
            ]
      }
      sidebarFooter={
        store ? <SidebarSetupChecklist store={store} userId={me.person.userId} /> : undefined
      }
      footerItems={store ? storeFooter(store) : undefined}
      brand={<Brand />}
      brandIcon={<Brand compact />}
      switcher={store ? <StoreSwitcher me={me} store={store} /> : undefined}
      // La sesión es la misma en las apps abiertas desde aquí con el pase (ADR 0215): se cierra en
      // todas. Soporte llegó desde la administración: se le dice antes que también la cierra.
      signOutHint={
        store?.role === "support"
          ? "También cierra la administración: es la misma sesión. Para dejar de mirar, usa «Salir» arriba"
          : "Cierra tu sesión aquí y en las apps que abriste desde aquí"
      }
      onSignOut={() => void signOut()}
    >
      {/* La columna lateral, como en las clínicas: en una ventana ancha, lo que se abre al lado (la
          Ayuda, un formulario de la cuenta) va a la derecha de la página, que le cede el ancho, y
          salir con algo escrito pregunta antes. La Ayuda (ADR 0227) está en la cabecera de cada
          pantalla de la tienda; con la fila compacta (el teléfono), en su menú ⋯. */}
      <SideDockProvider draftGuard={DraftGuard}>
        <HeaderUtilitiesProvider
          value={
            store
              ? { utilities: <StoreHelpButton store={store} />, menuItems: <HelpMenuItem /> }
              : {}
          }
        >
          {/* La estructura no cambia al abrir o cerrar la columna: la página nunca se remonta. */}
          <div className="flex min-w-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              {bare ? children : <PageShell className="flex flex-col gap-6">{children}</PageShell>}
            </div>
            <SideDockSlot />
          </div>
          {/* El cajón «pedido + lo que toca», uno para toda la tienda: se abre con la dirección. */}
          {store ? <OrderDrawerHost /> : null}
          {/* «Kevin no viene hoy»: desde «Por repartidor» o desde el cajón de una de sus entregas. */}
          {store?.permissions.includes("deliveries") ? <NoShowHost /> : null}
        </HeaderUtilitiesProvider>
      </SideDockProvider>
    </AppShell>
  )
}

/** Con este número de tiendas aparece el buscador (igual que odentIA, tablero 05). */
const SEARCH_FROM = 6

/** Inicial con color estable: los mismos tokens de «Elige tu clínica» de odentIA. */
const SERIES_INICIAL = ["text-series-1", "text-series-2", "text-series-3"] as const

/**
 * «Elige tu tienda» (lienzo «gestorIA · Crear tu tienda», tablero 05): igual a «Elige tu clínica»
 * de odentIA (`apps/panel/src/routes/_app/index.tsx`). Página completa sin el menú de la app, con
 * la tarjeta de Administración para el equipo, invitaciones con Aceptar/Rechazar, filas con logo o
 * inicial, buscador desde 6, salir con «⋯» (no Dueño), «Crear otra tienda» y soporte.
 *
 * - Sin tiendas ni invitaciones (y no equipo): entra directo al paso 1 de «Crea tu tienda».
 * - Con una sola tienda y sin invitaciones (y no equipo): entra directo a ella, salvo `?change=1`
 *   o cuando el selector ya se mostró en esta pestaña.
 */
export function StoresPage() {
  const me = useMe()
  const admin = useAdminAccess()
  const search = useSearch({ strict: false }) as { change?: number; cambiar?: number }
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [query, setQuery] = useState("")
  const [leaving, setLeaving] = useState<MyStore | null>(null)
  const userId = me.data?.person.userId ?? ""
  const [blockAuto, setBlockAuto] = useState(false)
  const [lastOpened, setLastOpened] = useState<{ storeId: string; at: number | null } | null>(null)
  const seenInit = useRef(false)

  useEffect(() => {
    if (!userId) return
    setLastOpened(readLastStore(userId))
    if (!seenInit.current) {
      seenInit.current = true
      if (selectorSeenBefore(userId)) setBlockAuto(true)
      markSelectorSeen(userId)
    }
  }, [userId])

  const leave = useMutation({
    mutationFn: (item: MyStore) => api(`/api/stores/${item.id}/leave`, { method: "POST" }),
    onSuccess: async () => {
      setBlockAuto(true)
      setLeaving(null)
      await queryClient.invalidateQueries({ queryKey: ["yo"] })
      toast.success("Saliste de la tienda")
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })

  const stores = me.data?.stores ?? []
  const invitations = me.data?.invitations ?? []
  const isStaff = admin.data?.staff === true
  // Lo de la persona en las otras apps (ADR 0255). Si la cuenta no responde, sin el bloque:
  // nunca traba entrar a sus tiendas.
  const elsewhere = useElsewhere()
  const otherPlaces = elsewhere.data ?? []
  // Con algo en otra app hay dónde elegir: no se entra ni se crea solo. Mientras pregunta, espera.
  const elsewhereSettled = !elsewhere.isPending && otherPlaces.length === 0
  const wantsPicker = search.change === 1 || search.cambiar === 1

  const only =
    me.isSuccess &&
    !admin.isPending &&
    !wantsPicker &&
    !blockAuto &&
    !isStaff &&
    elsewhereSettled &&
    stores.length === 1 &&
    invitations.length === 0
      ? stores[0]
      : null

  const autoCreate =
    me.isSuccess &&
    !admin.isPending &&
    !wantsPicker &&
    !blockAuto &&
    !isStaff &&
    elsewhereSettled &&
    stores.length === 0 &&
    invitations.length === 0

  const autoNavigated = useRef(false)
  useEffect(() => {
    if (autoNavigated.current) return
    if (only) {
      autoNavigated.current = true
      rememberLastStore(userId, only.id)
      void navigate({ to: "/s/$id", params: { id: only.id }, replace: true })
    } else if (autoCreate) {
      autoNavigated.current = true
      void navigate({ to: "/s/new", replace: true })
    }
  }, [only, autoCreate, navigate, userId])

  const lastId = lastOpened?.storeId ?? null
  const ordered = useMemo(() => {
    const list = [...stores]
    list.sort((a, b) => (a.id === lastId ? -1 : b.id === lastId ? 1 : 0))
    const q = query.trim().toLowerCase()
    if (!q) return list
    return list.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.link?.toLowerCase().includes(q) ?? false) ||
        (item.link ? `${item.link}${LINK_DOMAIN}`.toLowerCase().includes(q) : false),
    )
  }, [stores, lastId, query])

  if (me.isPending || admin.isPending || elsewhere.isPending || only || autoCreate)
    return (
      <Opening
        message={
          only
            ? "Abriendo tu tienda…"
            : autoCreate
              ? "Preparando tu tienda…"
              : "Cargando tus tiendas…"
        }
      />
    )
  if (me.isError) return <OpeningFailed error={me.error} onRetry={() => void me.refetch()} />

  const { person } = me.data

  return (
    <AccountChrome me={me.data}>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-10 sm:py-14">
        <div className="flex flex-col items-center gap-1 text-center">
          <h1 className="text-xl font-semibold">Elige tu tienda</h1>
          <p className="text-sm text-muted-foreground">Entraste como {person.email}</p>
        </div>

        <StaffEntryCard />

        {invitations.length > 0 ? (
          <section aria-labelledby="invitations-title" className="space-y-3">
            <h2 id="invitations-title" className="text-sm font-semibold">
              Invitaciones pendientes
            </h2>
            <ul className="space-y-3">
              {invitations.map((invitation) => (
                <InvitationItem
                  key={invitation.id}
                  invitation={invitation}
                  onRespond={() => setBlockAuto(true)}
                />
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-label="Tiendas" className="space-y-3">
          {stores.length === 0 ? (
            <EmptyState
              title="Todavía no perteneces a una tienda"
              description={
                invitations.length > 0
                  ? "Acepta una invitación o crea tu propia tienda."
                  : `Crea tu tienda para empezar hoy. Si trabajas en una que ya usa gestorIA, pide a quien la administra que te invite a ${person.email}.`
              }
            />
          ) : (
            <>
              {stores.length >= SEARCH_FROM ? (
                <div className="relative">
                  <Search
                    className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar tienda…"
                    aria-label="Buscar tienda"
                    className="pl-9"
                  />
                </div>
              ) : null}
              {ordered.length === 0 ? (
                <p className="rounded-xl border bg-card p-4 text-center text-sm text-muted-foreground">
                  Ninguna tienda coincide con «{query.trim()}».
                </p>
              ) : (
                <ul className="space-y-3">
                  {ordered.map((item) => (
                    <StoreRow
                      key={item.id}
                      store={item}
                      openedAt={item.id === lastId ? (lastOpened?.at ?? null) : undefined}
                      userId={person.userId}
                      onLeave={() => setLeaving(item)}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </section>

        <AlsoHave groups={elsewhereGroups(otherPlaces)} />

        <footer className="flex flex-col items-center gap-3 border-t pt-6">
          <Button
            variant={stores.length > 0 || invitations.length > 0 ? "outline" : "default"}
            render={<Link to="/s/new" />}
          >
            <Plus className="size-4" aria-hidden />
            {stores.length > 0 ? "Crear otra tienda" : "Crear mi tienda"}
          </Button>
          <p className="text-sm text-muted-foreground">
            ¿Necesitas ayuda?{" "}
            <Link to="/account/support" search={{ store: "" }} className="underline">
              Contacta con soporte
            </Link>
          </p>
        </footer>

        <ConfirmDialog
          open={leaving !== null}
          title={`Salir de ${leaving?.name ?? "la tienda"}`}
          description="Perderás el acceso a esta tienda. Lo que registraste se conserva con tu autoría; para volver necesitarás una invitación."
          confirmLabel="Salir de la tienda"
          pending={leave.isPending}
          onClose={() => setLeaving(null)}
          onConfirm={() => {
            if (leaving) leave.mutate(leaving)
          }}
        />
      </main>
    </AccountChrome>
  )
}

/** Carga el logo de la tienda con la sesión si tiene uno; si no, null (se muestra su inicial). */
function useStoreLogoUrl(storeId: string, version: number | null): string | null {
  const blob = useQuery({
    queryKey: ["marca-imagen", storeId, "logo", version],
    queryFn: () => api<Blob>(`/api/stores/${storeId}/brand/logo?v=${version}`, { as: "blob" }),
    enabled: version !== null,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob.data) {
      setUrl(null)
      return
    }
    const next = URL.createObjectURL(blob.data)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob.data])
  return url
}

function StoreRow({
  store,
  openedAt,
  userId,
  onLeave,
}: {
  store: MyStore
  openedAt?: number | null
  userId: string
  onLeave: () => void
}) {
  const logoUrl = useStoreLogoUrl(store.id, store.logo?.version ?? null)
  const initial = store.name.trim().charAt(0).toUpperCase() || "T"
  let serie = 0
  for (const ch of store.name)
    serie = (serie * 31 + (ch.codePointAt(0) ?? 0)) % SERIES_INICIAL.length
  const actions: RowActionItem[] = store.canLeave
    ? [
        {
          key: "salir",
          label: "Salir de esta tienda",
          tone: "danger",
          icon: <LogOut className="size-4" aria-hidden />,
          onSelect: onLeave,
        },
      ]
    : []
  const roleLabel = store.role === "support" ? "Soporte" : ROLES[store.role].name
  const subtitle = [
    store.link ? `${store.link}${LINK_DOMAIN}` : null,
    roleLabel,
    openedAt !== undefined ? openedAgoText(openedAt) : null,
  ]
    .filter(Boolean)
    .join(" · ")
  return (
    <li className="relative flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-muted/50 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring">
      <Avatar className="size-11 shrink-0">
        {logoUrl ? <AvatarImage src={logoUrl} alt="" /> : null}
        <AvatarFallback
          className={`bg-muted font-semibold ${SERIES_INICIAL[serie] ?? "text-series-1"}`}
        >
          {initial}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 basis-48">
        <Link
          to="/s/$id"
          params={{ id: store.id }}
          onClick={() => rememberLastStore(userId, store.id)}
          aria-label={`Entrar a ${store.name}`}
          className="font-medium break-words before:absolute before:inset-0 before:rounded-xl focus-visible:outline-none"
        >
          {store.name}
        </Link>
        <p className="mt-0.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">{subtitle}</p>
      </div>
      <div className="relative flex shrink-0 items-center gap-1">
        <ChevronRight className="size-5 shrink-0 text-muted-foreground max-sm:hidden" aria-hidden />
        {actions.length > 0 ? (
          <RowActions label={`Acciones de ${store.name}`} items={actions} />
        ) : null}
      </div>
    </li>
  )
}

function InvitationItem({
  invitation,
  onRespond,
}: {
  invitation: Me["invitations"][number]
  onRespond?: () => void
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [rejecting, setRejecting] = useState(false)
  const accept = useMutation({
    mutationFn: () =>
      api<{ storeId: string }>(`/api/invitations/${invitation.id}/accept`, { method: "POST" }),
    onSuccess: async ({ storeId }) => {
      onRespond?.()
      await queryClient.invalidateQueries({ queryKey: ["yo"] })
      toast.success(`Ya eres parte de ${invitation.storeName}`)
      await navigate({ to: "/s/$id", params: { id: storeId } })
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const reject = useMutation({
    mutationFn: () => api(`/api/invitations/${invitation.id}/reject`, { method: "POST" }),
    onSuccess: async () => {
      setRejecting(false)
      onRespond?.()
      await queryClient.invalidateQueries({ queryKey: ["yo"] })
      toast.success("Invitación rechazada")
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const initial = invitation.storeName.trim().charAt(0).toUpperCase() || "T"
  const pending = accept.isPending || reject.isPending
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-card p-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar className="size-11 shrink-0">
          <AvatarFallback className="bg-muted font-semibold text-series-3">
            {initial}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <p className="font-medium break-words">{invitation.storeName}</p>
          <p className="text-sm text-muted-foreground">
            {invitation.invitedBy ? `${invitation.invitedBy} te invita` : "Te invita"} como{" "}
            {ROLES[invitation.role].name}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 gap-2 max-sm:w-full max-sm:justify-end">
        <Button variant="ghost" disabled={pending} onClick={() => setRejecting(true)}>
          Rechazar
        </Button>
        <SubmitButton pending={accept.isPending} disabled={pending} onClick={() => accept.mutate()}>
          Aceptar
        </SubmitButton>
      </div>
      <ConfirmDialog
        open={rejecting}
        title="Rechazar invitación"
        description={`No entrarás a ${invitation.storeName}. Si cambias de opinión, tendrán que invitarte de nuevo.`}
        confirmLabel="Rechazar invitación"
        pending={reject.isPending}
        onClose={() => setRejecting(false)}
        onConfirm={() => reject.mutate()}
      />
    </li>
  )
}

/** Las monedas de ISO 4217 con su nombre en español; las de la región primero. */
export function useCurrencies() {
  return useMemo(() => {
    const names = new Intl.DisplayNames(["es"], { type: "currency" })
    const first = ["PEN", "USD", "BOB", "COP", "CLP", "MXN", "ARS", "EUR"]
    const all = Intl.supportedValuesOf("currency")
    const label = (code: string) => `${names.of(code) ?? code} (${code})`
    return [
      ...first.filter((code) => all.includes(code)).map((code) => ({ code, label: label(code) })),
      ...all.filter((code) => !first.includes(code)).map((code) => ({ code, label: label(code) })),
    ]
  }, [])
}

/** La tienda en la que se trabaja, para cada pantalla de dentro. */
const StoreContext = createContext<{ store: MyStore; meId: string } | null>(null)

export function useStoreContext() {
  const value = useContext(StoreContext)
  if (!value) throw new Error("useStoreContext fuera de la tienda")
  return value
}

/**
 * El menú del día (lienzo «gestorIA como odentIA», tablero 4): arriba lo diario, con Inicio
 * primero y Despachos antes de Pedidos, y en «Gestión» lo que se mira de la tienda, con Caja. Solo
 * lo que ya existe: la Bandeja se suma cuando llegue su pantalla, en su lugar. Configuración y
 * Ayuda van al pie (`storeFooter`). El número de Despachos es lo que no se entregó y todavía no
 * sale; el de Argos, lo que espera el sí de quien decide.
 */
function storeSections(store: MyStore, missed: number, argosWaiting: number): AppShellNavEntry[] {
  const id = store.id
  // Soporte de gestorIA solo mira: sin pedidos, clientas ni conversaciones (`sales.handle`).
  const attends = store.permissions.includes("sales.handle")
  const seesSofi = seesSection(store, sectionById("sofi"))
  const seesArgos = store.permissions.includes("reports.view")
  return [
    // Inicio (tablero 5): lo que le toca a cada rol, para todo el equipo que atiende.
    ...(attends ? [{ label: "Inicio", to: `/s/${id}`, icon: House }] : []),
    ...(attends ? [{ label: "Bandeja", to: `/s/${id}/inbox`, icon: MessageCircle }] : []),
    ...(store.permissions.includes("deliveries")
      ? [
          {
            label: "Despachos",
            to: `/s/${id}/dispatch`,
            icon: Truck,
            ...(missed > 0
              ? {
                  badge: missed,
                  badgeLabel: missed === 1 ? "1 no se entregó" : `${missed} no se entregaron`,
                }
              : {}),
          },
        ]
      : []),
    ...(attends
      ? [
          { label: "Pedidos", to: `/s/${id}/orders`, icon: ReceiptText },
          // Del día a día (entrega 4): cada clienta con sus compras, para todo el equipo que atiende.
          { label: "Clientes", to: `/s/${id}/customers`, icon: UserRound },
        ]
      : []),
    {
      label: "Gestión",
      children: [
        { label: "Catálogo", to: `/s/${id}/catalog`, icon: Package },
        { label: "Promociones", to: `/s/${id}/promotions`, icon: Tags },
        // Caja: lo cobrado del día y el efectivo de cada repartidor, solo Dueño y Administrador.
        ...(store.permissions.includes("cash")
          ? [{ label: "Caja", to: `/s/${id}/cash`, icon: Banknote }]
          : []),
        // Reportes: solo Dueño y Administrador.
        ...(store.permissions.includes("reports.view")
          ? [{ label: "Reportes", to: `/s/${id}/reports`, icon: ChartColumn }]
          : []),
      ],
    },
    ...(seesSofi || seesArgos
      ? [
          {
            label: "Tus agentes",
            children: [
              ...(seesSofi ? [{ label: "Sofi", to: `/s/${id}/sofi`, icon: MessageCircle }] : []),
              ...(seesArgos
                ? [
                    // Argos (ADR 0240): sus campañas, lo que hará y sus reglas.
                    {
                      label: "Argos",
                      to: `/s/${id}/argos`,
                      icon: Megaphone,
                      ...(argosWaiting > 0
                        ? {
                            badge: argosWaiting,
                            badgeLabel:
                              argosWaiting === 1
                                ? "1 encargo espera tu sí"
                                : `${argosWaiting} encargos esperan tu sí`,
                          }
                        : {}),
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
  ]
}

/**
 * Al pie, como en las clínicas: Configuración, si quien está ve algún apartado (Ventas ve solo sus
 * avisos al celular: no ve lo que no puede tocar). La Ayuda está en la cabecera.
 */
function storeFooter(store: MyStore): AppShellNavItem[] {
  // Abre en «Lo que falta» o, si no la ve, en lo primero suyo: a Ventas, sus avisos al celular.
  const first = configEntryFor(store)
  return first
    ? [{ label: "Configuración", to: `/s/${store.id}${first.path}`, icon: Settings }]
    : []
}

/**
 * La tienda en el armazón: sus secciones en la barra lateral y su nombre y el rol de quien está
 * en el selector (lienzo B, tableros 6 y 7; «Una cuenta, todas las apps», tablero 6). Lo que
 * llega después (WhatsApp) se suma como otra sección.
 */
export function StoreLayout() {
  const { id } = useParams({ strict: false }) as { id: string }
  const { pathname } = useLocation()
  const me = useMe()
  const store = me.data?.stores.find((s) => s.id === id)
  const userId = me.data?.person.userId

  useEffect(() => {
    if (userId && store) rememberLastStore(userId, store.id)
  }, [userId, store])

  if (me.isPending) return <Opening message="Abriendo tu tienda…" />
  if (me.isError) return <OpeningFailed error={me.error} onRetry={() => void me.refetch()} />
  if (!store) return <NotYours me={me.data} id={id} />
  // Quien solo mira (soporte) entra por el catálogo: Inicio, los pedidos y las clientas no son suyos.
  const inside = pathname.slice(`/s/${id}`.length).replace(/\/$/, "")
  if (
    !store.permissions.includes("sales.handle") &&
    (inside === "" ||
      inside === "/orders" ||
      inside.startsWith("/customers") ||
      inside === "/dispatch" ||
      inside === "/cash")
  )
    return <Navigate to="/s/$id/catalog" params={{ id }} replace />
  // El color de «Tu marca» pinta la app de todo el equipo, como el de cada clínica (los tonos para
  // que se lea salen de la misma cuenta). Sin color, el naranja de gestorIA.
  const brandCss = brandColorCss(store.brandColor)
  return (
    <StoreContext.Provider value={{ store, meId: me.data.person.userId }}>
      {brandCss ? <style>{brandCss}</style> : null}
      <Shell me={me.data} store={store}>
        <Outlet />
      </Shell>
    </StoreContext.Provider>
  )
}

/**
 * Una tienda que no está en la lista de la persona. Si alguna vez tuvo una entrada de soporte en
 * ella, el servidor dice cómo está la suya (ADR 0219): la tienda todavía no responde, hay que
 * abrirla desde la administración o el acceso terminó, con su motivo. A cualquier otra persona, que
 * no la encontramos.
 */
function NotYours({ me, id }: { me: Me; id: string }) {
  const queryClient = useQueryClient()
  const state = useQuery({
    queryKey: ["soporte-mio", id],
    queryFn: async () => {
      const first = await api<MySupportState>(`/api/stores/${id}/support/mine`)
      if (first.state !== "code_required") return first
      // Un token pedido antes de abrirla desde la administración no trae el código: otro, una vez.
      await accountToken(true)
      return api<MySupportState>(`/api/stores/${id}/support/mine`)
    },
    retry: false,
    // Pedir el estado pide un token nuevo si falta el código: no a cada vuelta a la pestaña.
    refetchOnWindowFocus: false,
  })
  const ready = state.data?.state === "can_view"
  useEffect(() => {
    if (ready) void queryClient.invalidateQueries({ queryKey: ["yo"] })
  }, [ready, queryClient])
  const retry = () =>
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ["soporte-mio", id] }),
      queryClient.invalidateQueries({ queryKey: ["yo"] }),
    ])
  if (state.isPending || ready) return <Opening message="Abriendo la tienda…" />
  const found = state.data
  if (!found) {
    if (state.error instanceof ApiError && state.error.status !== 404)
      return <OpeningFailed error={state.error} onRetry={retry} />
    return (
      <Shell me={me}>
        <PageHeader title="Tienda no encontrada" />
        <ErrorState
          title="No encontramos esa tienda en tu cuenta"
          message="Puede que te hayan quitado del equipo."
        />
        <Button variant="outline" render={<Link to="/" />} className="self-start">
          Ver tus tiendas
        </Button>
      </Shell>
    )
  }
  // Abierta desde un enlace (la administración), la pestaña se puede cerrar desde aquí.
  const closable = typeof window !== "undefined" && window.history.length <= 1
  const close = closable ? (
    <Button variant="outline" className="self-start" onClick={() => window.close()}>
      Cerrar esta pestaña
    </Button>
  ) : null
  return (
    <Shell me={me}>
      {found.state === "pending" ? (
        <>
          <PageHeader title="La tienda todavía no responde" />
          <p className="max-w-prose text-sm text-muted-foreground">
            Su Dueño o un Administrador decide si entras. Cuando te deje entrar, vuelve a abrirla
            desde la cuenta de la tienda en la administración.
          </p>
          <Button variant="outline" className="self-start" onClick={retry}>
            Volver a probar
          </Button>
        </>
      ) : found.state === "code_required" ? (
        <>
          <PageHeader title="Para mirar esta tienda, ábrela desde la administración" />
          <p className="max-w-prose text-sm text-muted-foreground">
            Como soporte, se mira desde la cuenta de la tienda en la administración, con tu código.
            Tu acceso sigue hasta {sentence(atTime(found.until))}
          </p>
          {close}
        </>
      ) : found.state === "ended" ? (
        <>
          <PageHeader title="El acceso terminó" />
          <div className="flex max-w-prose flex-col gap-2 text-sm">
            <p>{endedMessage(found)}</p>
            <p className="text-muted-foreground">
              Si hace falta seguir, pídelo otra vez desde la cuenta en la administración.
            </p>
          </div>
          {close}
        </>
      ) : null}
    </Shell>
  )
}

/**
 * El encabezado de cada sección de la tienda (`PageHeader`). Lo que soporte de gestorIA pide o
 * tiene abierto va una sola vez, en la franja de arriba (`StoreStrip`), y se responde en Equipo y
 * repartidores. Si se llegó desde los primeros pasos de Inicio, arriba va «Volver a Inicio».
 */
export function StoreHeader(props: PageHeaderProps) {
  const { store, meId } = useStoreContext()
  const { search } = useLocation()
  const query = search as Record<string, unknown>
  // Abierto desde los primeros pasos de Inicio (`?from=home`; el de antes, `?desde=inicio`, lo cambia `lib/legacy-paths.ts`): un toque para volver a la lista.
  const fromHome = readUrl("from", query.from) === "home"
  const setupStep = typeof query.setup === "string" ? query.setup : null
  return (
    <>
      {fromHome ? (
        <Link
          to="/s/$id"
          params={{ id: store.id }}
          className="-mb-3 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:min-h-0"
        >
          <ArrowLeft aria-hidden className="size-4" />
          Volver a Inicio
        </Link>
      ) : null}
      <PageHeader {...props} />
      {setupStep ? <SetupStepHint store={store} userId={meId} stepId={setupStep} /> : null}
    </>
  )
}

/**
 * El enlace de una invitación. Lleva hasta aquí; aceptar exige haber entrado con la cuenta del
 * correo invitado. Si es otra cuenta, lo dice y deja entrar con la correcta.
 */
export function InvitationPage() {
  const { id } = useParams({ strict: false }) as { id: string }
  const me = useMe()
  const invitation = me.data?.invitations.find((i) => i.id === id)

  if (me.isPending) return <Opening message="Abriendo tu invitación…" />
  if (me.isError) return <OpeningFailed error={me.error} onRetry={() => void me.refetch()} />
  if (invitation)
    return (
      <AccountChrome me={me.data} backToStores={me.data.stores.length > 0}>
        <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-10 sm:py-14">
          <div className="flex flex-col gap-1">
            <h1 className="text-xl font-semibold">Te invitaron a {invitation.storeName}</h1>
            <p className="text-sm text-muted-foreground">
              Al aceptar, entras a su equipo con tu cuenta.
            </p>
          </div>
          <ul className="space-y-3">
            <InvitationItem invitation={invitation} />
          </ul>
        </main>
      </AccountChrome>
    )
  return (
    <AccountChrome me={me.data} backToStores={me.data.stores.length > 0}>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-10 sm:py-14">
        <h1 className="text-xl font-semibold">Invitación</h1>
        <ErrorState
          title="Esta invitación no está disponible"
          message={`Ya no está vigente, ya la aceptaste o es para otro correo. Entraste como ${me.data.person.email}.`}
        />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" render={<Link to="/" search={{ change: 1 }} />}>
            Ver tus tiendas
          </Button>
          <Button
            variant="ghost"
            onClick={async () => {
              // Otra cuenta: la entrada ya no saluda a esta persona.
              forgetUser()
              forgetToken()
              await authClient.signOut().catch(() => undefined)
              window.location.assign(`/login?next=${encodeURIComponent(`/invitation/${id}`)}`)
            }}
          >
            Entrar con otra cuenta
          </Button>
        </div>
      </main>
    </AccountChrome>
  )
}
