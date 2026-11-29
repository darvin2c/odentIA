import { PendingSignOut, pendingSignOut } from "./sign-out"
import { DeliveryStatus } from "./delivery-status"
import "./styles.css"
import { authFetch, hasSession, safeNext } from "@gestoria/sign-in/account"
import { ApiError, SignedOut } from "@gestoria/sign-in/api"
import {
  EntryWordsProvider,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  TwoFactorPage,
  VerifyEmailSentPage,
} from "@gestoria/sign-in/sign-in"
import { BrandProvider, Toaster } from "@odentia/ui"
import {
  AccessLinkPasswordGate,
  applyTheme,
  ErrorState,
  listenForInstall,
  readStoredTheme,
  registerAppWorker,
} from "@odentia/ui-patterns"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query"
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  redirect,
  useRouter,
} from "@tanstack/react-router"
import { type ReactNode, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { AndroidPage } from "./android"
import { InvitationPage } from "./invitation"
import { getMe } from "./lib/api"
import { ProfilePage } from "./profile"
import { QueueProvider } from "./queue"
import { HomePage, homeSearch } from "./today"

/**
 * gestorIA Reparto (tablero 23 del lienzo principal; ADR 0247): la app del repartidor, en
 * `reparto.gestoria24.com`. Entra con la cuenta única (la misma entrada de la app de la tienda,
 * `@gestoria/sign-in`) y habla con el mismo servidor, solo con lo del repartidor. En el celular
 * cubre toda la pantalla; en una ventana ancha se ve centrada, como un celular.
 */

applyTheme(readStoredTheme())
window
  .matchMedia("(prefers-color-scheme: dark)")
  .addEventListener("change", () => applyTheme(readStoredTheme()))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) =>
        !(error instanceof SignedOut) &&
        !(error instanceof ApiError && (error.status === 403 || error.status === 404)) &&
        count < 1,
    },
  },
})

/** Las palabras del repartidor en la entrada: es la misma cuenta. */
const WORDS = { login: "Entra a repartir", register: "Tu cuenta es la misma en todas tus apps." }

async function requireSession({ location }: { location: { href: string } }) {
  if (!(await hasSession())) throw redirect({ to: "/login", search: { next: location.href } })
}

async function skipIfSignedIn({ search }: { search: Record<string, unknown> }) {
  const signedIn = await hasSession().catch(() => false)
  if (signedIn) {
    const next = safeNext(typeof search.next === "string" ? search.next : null) ?? "/"
    throw redirect({ href: next })
  }
}

const search = (s: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(s)
      .filter(([, v]) => typeof v === "string" || typeof v === "number")
      .map(([k, v]) => [k, String(v)]),
  )

/** El marco de la app: todo el celular; en una ventana ancha, un celular centrado. */
function PhoneFrame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-muted md:flex md:items-center md:justify-center md:p-6">
      <div className="relative h-dvh w-full overflow-hidden bg-background md:h-[min(880px,calc(100dvh-3rem))] md:max-w-[420px] md:rounded-[2rem] md:border md:shadow-xl">
        {children}
      </div>
    </div>
  )
}

const rootRoute = createRootRoute({
  component: () => (
    <EntryWordsProvider value={WORDS}>
      <Outlet />
      <Toaster position="top-center" richColors />
    </EntryWordsProvider>
  ),
  notFoundComponent: () => (
    <PhoneFrame>
      <div className="p-6">
        <ErrorState
          title="Página no encontrada"
          message="Esta dirección no es de gestorIA Reparto."
        />
        <a className="mt-4 inline-block underline" href="/">
          Ir a mis entregas
        </a>
      </div>
    </PhoneFrame>
  ),
})

/** Con sesión: la cola de lo marcado es de esta cuenta. */
function SignedInLayout() {
  const me = useQuery({ queryKey: ["yo"], queryFn: getMe })
  return (
    <PhoneFrame>
      <AccessLinkPasswordGate request={authFetch} />
      {me.data ? (
        <QueueProvider who={me.data.person.email}>
          <Outlet />
        </QueueProvider>
      ) : me.isError ? (
        <div className="p-4">
          <ErrorState error={me.error} onRetry={() => void me.refetch()} />
        </div>
      ) : null}
    </PhoneFrame>
  )
}

const signedIn = createRoute({
  getParentRoute: () => rootRoute,
  id: "con-sesion",
  beforeLoad: requireSession,
  component: SignedInLayout,
})

function RouteError({ error, reset }: { error: unknown; reset: () => void }) {
  const router = useRouter()
  return (
    <PhoneFrame>
      <div className="p-6">
        <ErrorState
          error={error instanceof Error ? error : "No se pudo abrir esta página"}
          onRetry={() => {
            reset()
            void router.invalidate()
          }}
        />
      </div>
    </PhoneFrame>
  )
}

const entry = (path: string, component: () => ReactNode, guard = true) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    validateSearch: search,
    ...(guard ? { beforeLoad: skipIfSignedIn } : {}),
    component,
  })

const routeTree = rootRoute.addChildren([
  entry("/delivery", DeliveryStatus, false),
  entry("/android", AndroidPage, false),
  entry("/login", LoginPage),
  entry("/register", RegisterPage),
  entry("/verify-email-sent", VerifyEmailSentPage, false),
  entry("/forgot-password", ForgotPasswordPage, false),
  entry("/two-factor", TwoFactorPage, false),
  // La invitación se abre sin sesión: dice de qué tienda es y lleva a entrar.
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/i/$code",
    component: () => (
      <PhoneFrame>
        <InvitationPage />
      </PhoneFrame>
    ),
  }),
  signedIn.addChildren([
    createRoute({
      getParentRoute: () => signedIn,
      path: "/",
      validateSearch: homeSearch,
      component: HomePage,
    }),
    createRoute({
      getParentRoute: () => signedIn,
      path: "/profile",
      validateSearch: search,
      component: ProfilePage,
    }),
  ]),
])

const router = createRouter({ routeTree, defaultErrorComponent: RouteError })

// La app instalable: guarda el ofrecimiento de instalar (se ofrece en su perfil) y registra el
// service worker, que con la app abierta le pasa al router la pantalla de un aviso.
listenForInstall()
registerAppWorker((href) => void router.navigate({ href }), "reparto:abrir")

// Si la sesión de la cuenta vence a mitad, se vuelve a entrar y se vuelve aquí.
queryClient.getQueryCache().subscribe((event) => {
  if (event.type === "updated" && event.query.state.error instanceof SignedOut)
    window.location.assign(
      `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
    )
})

const container = document.getElementById("app")
if (container)
  createRoot(container).render(
    <StrictMode>
      <BrandProvider brand="gestoria">
        <QueryClientProvider client={queryClient}>
          {pendingSignOut() ? <PendingSignOut /> : <RouterProvider router={router} />}
        </QueryClientProvider>
      </BrandProvider>
    </StrictMode>,
  )
