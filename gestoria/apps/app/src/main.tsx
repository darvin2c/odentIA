// Primero: lo que falta en navegadores antiguos, antes de que alguien lo use.
import "./lib/compat"
import { BrandProvider, Toaster } from "@odentia/ui"
import {
  AccessLinkPasswordGate,
  applyTheme,
  ErrorState,
  RouteErrorScreen,
  readStoredTheme,
} from "@odentia/ui-patterns"
import { watchNewVersion } from "@odentia/ui-patterns/new-version"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  redirect,
  useRouter,
} from "@tanstack/react-router"
import { type ComponentType, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { AccountSupportRoute, PROFILE_PATH, ProfilePage, SUPPORT_PATH } from "./account"
import { ArgosPage } from "./argos"
import { BrandPage } from "./brand"
import { BulkLoadPage } from "./bulk-load"
import { CashPage } from "./cash"
import { CatalogPage } from "./catalog"
import { OrderPageSkeleton } from "./components/skeletons/order"
import { NewStorePage } from "./create-store"
import { CulqiPage } from "./culqi"
import { CustomerPage, CustomersIndex, CustomersLayout } from "./customers"
import { DeliveriesPage } from "./delivery-settings/page"
import { DispatchPage } from "./dispatch"
import { HomePage } from "./home"
import { InboxPage } from "./inbox"
import { IntegrationsPage } from "./integrations"
import { InventoryPage, inventorySearch } from "./inventory"
import { IzipayPage } from "./izipay"
import { AccountUnavailable, authFetch, hasSession, safeNext } from "./lib/account"
import { ApiError, SignedOut } from "./lib/api"
import { argosTabOf } from "./lib/argos"
import { customerSearch } from "./lib/customers"
import { dispatchSearch } from "./lib/dispatch"
import { currentPath } from "./lib/legacy-paths"
import { startInstalledApp } from "./lib/notices"
import { readUrl, toUrl } from "./lib/url-params"
import { MercadoPagoPage } from "./mercado-pago"
import { MercadoPagoReturnPage } from "./mercadopago-callback"
import { NewProductPage } from "./new-product"
import { NiubizPage } from "./niubiz"
import { DeviceNoticesPage } from "./notices"
import { orderDrawerSearch } from "./order/drawer"
import { OrderPage } from "./order/page"
import { OrdersPage, ordersSearch } from "./orders"
import { PaymentMethodsPage } from "./payment-methods"
import { PlanPage } from "./plan"
import { ProductPage } from "./product/product"
import { PromotionsPage } from "./promotions"
import { ReportsPage } from "./reports"
import { ReturnPolicyPage } from "./return-policy"
import { ConfigFrame, ConfigHomePage, StoreDataPage } from "./settings"
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  TwoFactorPage,
  VerifyEmailSentPage,
} from "./sign-in"
import { SofiPage, sofiSearch } from "./sofi"
import { InvitationPage, StoreLayout, StoresPage } from "./stores"
import { TaxSettingsPage } from "./tax-settings"
import "./styles.css"
import { readLoginReturn } from "./lib/meta-channels"
import { OwnAppPage, SocialChannelPage } from "./meta-chats"
import { TeamPage } from "./team"
import { WhatsAppPage } from "./whatsapp"
import { WhatsAppNoticesPage, WhatsAppProfilePage } from "./whatsapp-settings"

// El tema que eligió la persona en «Apariencia» (el mismo de las clínicas), o el de su equipo.
// Dentro de la tienda lo lleva el menú de la persona; aquí vale también para la entrada.
applyTheme(readStoredTheme())
window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", () => applyTheme(readStoredTheme()))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Sin sesión no se reintenta: se manda a entrar.
      // Un rechazo de permisos (403) no cambia al reintentarlo.
      retry: (count, error) =>
        !(error instanceof SignedOut) &&
        !(error instanceof ApiError && error.status === 403) &&
        count < 1,
    },
  },
})

/**
 * Con sesión de la cuenta sigue; sin ella, a entrar, volviendo después aquí. Si la cuenta no
 * responde, la pantalla lo dice y deja reintentar: no manda a entrar a quien ya entró.
 */
async function requireSession({ location }: { location: { href: string } }) {
  if (!(await hasSession())) throw redirect({ to: "/login", search: { next: location.href } })
}

/** Quien ya entró no ve las pantallas de entrar. Si la cuenta no responde, se queda aquí. */
async function skipIfSignedIn({ search }: { search: Record<string, unknown> }) {
  const signedIn = await hasSession().catch(() => false)
  if (signedIn) {
    const next = safeNext(typeof search.next === "string" ? search.next : null) ?? "/"
    throw redirect({ href: next })
  }
}

const rootRoute = createRootRoute({
  // Las direcciones de antes, en español (`/tiendas/<id>/pedidos`), llevan a las de ahora: hay
  // enlaces que ya salieron con ellas (`lib/legacy-paths.ts`).
  beforeLoad: ({ location }) => {
    const to = currentPath(location.href)
    if (to) throw redirect({ href: to, replace: true })
  },
  component: () => (
    <>
      <Outlet />
      {/* Arriba, como en las clínicas: abajo taparía los botones de los cajones. */}
      <Toaster position="top-center" richColors />
    </>
  ),
  notFoundComponent: () => (
    <div className="mx-auto max-w-md p-6">
      <ErrorState title="Página no encontrada" message="Esta dirección no es de gestorIA." />
      <a className="mt-4 inline-block underline" href="/">
        Ir al inicio
      </a>
    </div>
  ),
})

const search = (s: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(s)
      .filter(([, v]) => typeof v === "string" || typeof v === "number")
      .map(([k, v]) => [k, String(v)]),
  )

const signedIn = createRoute({
  getParentRoute: () => rootRoute,
  id: "con-sesion",
  beforeLoad: requireSession,
  component: () => (
    <>
      {/* Tras entrar con el enlace de «¿Olvidaste tu contraseña?», pide la nueva aquí mismo. */}
      <AccessLinkPasswordGate request={authFetch} />
      <Outlet />
    </>
  ),
})

// La tienda y sus secciones: el menú del día (Inicio, Despachos, los pedidos, las clientas, el
// catálogo y su producto, Caja, Reportes, Argos), y al pie Configuración y la Ayuda.
// «?order=…&action=…» abre, en cualquier pantalla de la tienda, el cajón «pedido + lo que toca»
// (`order/drawer.tsx`): Pedidos, la página del pedido, Inicio y Despachos lo usan igual.
const storeRoute = createRoute({
  getParentRoute: () => signedIn,
  path: "/s/$id",
  validateSearch: orderDrawerSearch,
  component: StoreLayout,
})

/** Un apartado de Configuración, dentro de su armazón (los grupos a la izquierda). */
const inConfig = (Page: ComponentType) => () => (
  <ConfigFrame>
    <Page />
  </ConfigFrame>
)

/** Lo que trae la vuelta de Meta en la dirección (`lib/meta-channels.ts`, `readLoginReturn`). */
const loginReturnSearch = (
  s: Record<string, unknown>,
): { connected?: "1"; choose?: string; finish?: string; error?: string } => {
  const read = readLoginReturn(s)
  return {
    ...(read.connected ? { connected: "1" as const } : {}),
    ...(read.choose ? { choose: read.choose } : {}),
    ...(read.finish ? { finish: read.finish } : {}),
    ...(read.error ? { error: read.error } : {}),
  }
}

// Clientes (entrega 4): la lista y la ficha, cada una en su página. La dirección lleva lo que se
// busca y los filtros de la lista («?q=…&segment=riesgo&measure=38&sort=gasto»): vale también en la
// ficha, para volver a la lista como estaba.
const customersRoute = createRoute({
  getParentRoute: () => storeRoute,
  path: "/customers",
  validateSearch: customerSearch,
  component: CustomersLayout,
})
const storeChildren = [
  // Inicio (tableros 5 y 16): lo que le toca a cada rol y los primeros pasos de una tienda nueva.
  createRoute({ getParentRoute: () => storeRoute, path: "/", component: HomePage }),
  // Pedidos: la lista con su etapa y sus filtros en la dirección («?view=to_collect&day=today»), y
  // «?my_turn=yes» abre «Te toca». Cada pedido tiene su página.
  createRoute({ getParentRoute: () => storeRoute, path: "/inbox", component: InboxPage }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/orders",
    validateSearch: ordersSearch,
    component: OrdersPage,
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/orders/$orderId",
    component: OrderPage,
    pendingComponent: OrderPageSkeleton,
  }),
  // Despachos y Caja (entrega 3): qué sale, cuándo y quién lo lleva, y el efectivo del día.
  // Despachos: el día (o su semana) y sus filtros en la dirección («?day=…&courier=…&step=…»).
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/dispatch",
    validateSearch: dispatchSearch,
    component: DispatchPage,
  }),
  createRoute({ getParentRoute: () => storeRoute, path: "/cash", component: CashPage }),
  customersRoute.addChildren([
    createRoute({ getParentRoute: () => customersRoute, path: "/", component: CustomersIndex }),
    createRoute({
      getParentRoute: () => customersRoute,
      path: "/$customerId",
      component: CustomerPage,
    }),
  ]),
  createRoute({ getParentRoute: () => storeRoute, path: "/reports", component: ReportsPage }),
  // Argos (ADR 0240): lo que hizo, lo que hará, sus campañas y sus reglas; «?view=» abre la
  // pestaña. Solo quien ve Reportes; a quien no, la pantalla se lo dice sin mostrarla.
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/argos",
    validateSearch: (s: Record<string, unknown>): { view?: string } => {
      const view = argosTabOf(readUrl("view", s.view))
      return view === "done" ? {} : { view: toUrl("view", view) }
    },
    component: ArgosPage,
  }),
  createRoute({ getParentRoute: () => storeRoute, path: "/promotions", component: PromotionsPage }),
  createRoute({ getParentRoute: () => storeRoute, path: "/catalog", component: CatalogPage }),
  // «Nuevo producto» (tablero 03) y «Cargar muchos» (ADR 0236): antes de la ficha, que toma cualquier nombre.
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/catalog/new",
    validateSearch: (s: Record<string, unknown>): { draft?: string } =>
      typeof s.draft === "string" && s.draft ? { draft: s.draft } : {},
    component: NewProductPage,
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/catalog/import",
    component: BulkLoadPage,
  }),
  // Catálogo › Inventario (lienzo del kardex): lo que vale lo que hay y todos los movimientos.
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/catalog/inventory",
    validateSearch: inventorySearch,
    component: InventoryPage,
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/catalog/$productId",
    component: ProductPage,
  }),
  // Configuración (tablero 10): cada apartado con su dirección, en el orden de su menú. Abre con
  // «Lo que falta» (lienzo «gestorIA · Configuración, de nuevo», tablero 3).
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings",
    component: inConfig(ConfigHomePage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/details",
    component: inConfig(StoreDataPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/brand",
    component: inConfig(BrandPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/team",
    component: inConfig(TeamPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/sofi",
    // «?part=learned» abre «Lo que aprendió» (desde Reportes).
    validateSearch: sofiSearch,
    component: SofiPage,
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/payment-methods",
    component: inConfig(PaymentMethodsPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/returns",
    component: inConfig(ReturnPolicyPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/delivery",
    component: inConfig(DeliveriesPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations",
    // `?connect=gateway` abre «Agregar conexión» en «Para cobrar en línea» (lo usa Cobros).
    validateSearch: (s: Record<string, unknown>): { connect?: "gateway" } =>
      s.connect === "gateway" ? { connect: "gateway" } : {},
    component: inConfig(IntegrationsPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/tax",
    component: inConfig(TaxSettingsPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/whatsapp",
    component: inConfig(WhatsAppPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/whatsapp/profile",
    component: inConfig(WhatsAppProfilePage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/whatsapp/notices",
    component: inConfig(WhatsAppNoticesPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/whatsapp/own-app",
    component: inConfig(() => <OwnAppPage channel="whatsapp" />),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/instagram",
    // La vuelta de Instagram trae `?finish=<inicio de sesión>` o `?error=<código>`.
    validateSearch: loginReturnSearch,
    component: inConfig(() => <SocialChannelPage channel="instagram" />),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/instagram/own-app",
    component: inConfig(() => <OwnAppPage channel="instagram" />),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/messenger",
    // La vuelta de Facebook trae `?finish=<inicio de sesión>` o `?error=<código>`.
    validateSearch: loginReturnSearch,
    component: inConfig(() => <SocialChannelPage channel="messenger" />),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/messenger/own-app",
    component: inConfig(() => <OwnAppPage channel="messenger" />),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/mercado-pago",
    component: inConfig(MercadoPagoPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/culqi",
    component: inConfig(CulqiPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/izipay",
    component: inConfig(IzipayPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/integrations/niubiz",
    component: inConfig(NiubizPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/notifications",
    component: inConfig(DeviceNoticesPage),
  }),
  createRoute({
    getParentRoute: () => storeRoute,
    path: "/settings/plan",
    component: inConfig(PlanPage),
  }),
]

/**
 * Una página que no se pudo abrir. Lo que dijo el servidor o la cuenta (en español) se muestra y
 * «Reintentar» vuelve a comprobar la sesión: `reset` limpia el error, `invalidate` vuelve a cargar.
 * Cualquier otro error (casi siempre una versión nueva con la pestaña abierta) nunca se muestra en
 * crudo: la misma pantalla que las clínicas (`RouteErrorScreen`), que recarga.
 */
function RouteError({ error, reset }: { error: unknown; reset: () => void }) {
  const router = useRouter()
  const known = error instanceof ApiError || error instanceof AccountUnavailable
  if (!known) return <RouteErrorScreen />
  return (
    <div className="mx-auto max-w-md p-6">
      <ErrorState
        error={error instanceof Error ? error : "No se pudo abrir esta página"}
        onRetry={() => {
          reset()
          void router.invalidate()
        }}
      />
    </div>
  )
}

const routeTree = rootRoute.addChildren([
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/login",
    validateSearch: search,
    beforeLoad: skipIfSignedIn,
    component: LoginPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/register",
    validateSearch: search,
    beforeLoad: skipIfSignedIn,
    component: RegisterPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/verify-email-sent",
    validateSearch: search,
    component: VerifyEmailSentPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/forgot-password",
    validateSearch: search,
    component: ForgotPasswordPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/two-factor",
    validateSearch: search,
    component: TwoFactorPage,
  }),
  signedIn.addChildren([
    createRoute({
      getParentRoute: () => signedIn,
      path: "/",
      validateSearch: (s: Record<string, unknown>) => ({
        ...(String(s.change) === "1" || String(s.cambiar) === "1" ? { change: 1 as const } : {}),
      }),
      component: StoresPage,
    }),
    createRoute({
      getParentRoute: () => signedIn,
      path: "/s/new",
      component: NewStorePage,
    }),
    storeRoute.addChildren(storeChildren),
    // La vuelta de Mercado Pago al conectar la pasarela (Integraciones): su dirección es fija.
    createRoute({
      getParentRoute: () => signedIn,
      path: "/mercadopago/callback",
      validateSearch: search,
      component: MercadoPagoReturnPage,
    }),
    createRoute({
      getParentRoute: () => signedIn,
      path: "/invitation/$id",
      component: InvitationPage,
    }),
    // La cuenta de la persona, la misma de todas sus apps (ADR 0218): `?edit=` abre su cajón,
    // `?store=` deja volver a la tienda desde la que se llegó y `?case=` abre un caso de soporte.
    createRoute({
      getParentRoute: () => signedIn,
      path: PROFILE_PATH,
      validateSearch: search,
      component: ProfilePage,
    }),
    createRoute({
      getParentRoute: () => signedIn,
      path: SUPPORT_PATH,
      validateSearch: search,
      component: AccountSupportRoute,
    }),
  ]),
])

const router = createRouter({
  routeTree,
  defaultErrorComponent: RouteError,
})

// La app instalable (tablero 15): el service worker muestra los avisos y, con la app abierta, al
// tocar uno le pasa la pantalla al router, que respeta lo que se está escribiendo.
startInstalledApp((href) => void router.navigate({ href }))

// Si la sesión de la cuenta vence a mitad, cualquier pantalla manda a entrar. Si a soporte se le
// terminó el acceso (o la tienda todavía no responde), la tienda se vuelve a mirar: deja de salir
// en su lista y la pantalla dice por qué (ADR 0219).
queryClient.getQueryCache().subscribe((event) => {
  const error =
    event.type === "updated" && event.action.type === "error" ? event.action.error : null
  if (
    error instanceof ApiError &&
    error.code.startsWith("SUPPORT_") &&
    event.query.queryKey[0] !== "yo" &&
    event.query.queryKey[0] !== "soporte-mio"
  )
    void queryClient.invalidateQueries({ queryKey: ["yo"] })
  if (event.type === "updated" && event.query.state.error instanceof SignedOut) {
    window.location.assign(
      `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
    )
  }
})

// Una versión nueva desplegada con la pestaña abierta: se avisa con «Recargar», no se recarga sola.
watchNewVersion()

const container = document.getElementById("app")
if (container)
  createRoot(container).render(
    <StrictMode>
      <BrandProvider brand="gestoria">
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </BrandProvider>
    </StrictMode>,
  )
