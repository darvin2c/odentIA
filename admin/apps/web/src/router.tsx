import { configureZodMessages } from "@clinics/clinical"
import { RouteErrorScreen, PagePending } from "@shared/ui-patterns"
import { createRouter, type ErrorComponentProps, type Router } from "@tanstack/react-router"
import { NoAdminAccess } from "./components/no-admin-access"
import { ApiError } from "./lib/api"
import { routeTree } from "./routeTree.gen"

/** Una cuenta sin acceso no es un corte: dice con cuál se entró y qué acceso tiene. */
function AdminRouteError({ error }: ErrorComponentProps) {
  if (error instanceof ApiError && error.shape.code === "STAFF_ONLY") return <NoAdminAccess />
  return <RouteErrorScreen />
}

// Lo que dice una regla sin mensaje propio, en el español de la interfaz.
configureZodMessages()

export type AdminRouter = Router<typeof routeTree>

export function getRouter() {
  return createRouter({
    routeTree,
    defaultErrorComponent: AdminRouteError,
    scrollRestoration: true,
    // Si la pantalla tarda en llegar, su esqueleto en vez de la anterior sin ninguna señal.
    defaultPendingComponent: PagePending,
    defaultPendingMs: 150,
    defaultPendingMinMs: 150,
  })
}

declare module "@tanstack/react-router" {
  interface Register {
    router: AdminRouter
  }
}
