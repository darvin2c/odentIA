import { ErrorState, PagePending, RouteErrorScreen } from "@odentia/ui-patterns"
import { type AnyRouter, createRouter, useRouter } from "@tanstack/react-router"
import { AccountUnavailable } from "./lib/account"
import { ApiError } from "./lib/api"
import { routeTree } from "./routeTree.gen"

// Las pantallas arman sus direcciones como texto (`/s/${id}/orders`, `/s/$storeId/…`), como cuando
// las rutas estaban en un solo archivo: el router se registra sin tipos de rutas (`AnyRouter`) para
// no tocarlas al pasar a Start. Las direcciones las prueban los e2e.
export function getRouter(): AnyRouter {
  return createRouter({
    routeTree,
    defaultErrorComponent: RouteError,
    // Al acercar el puntero (o el foco) a un enlace se baja el código de esa pantalla y corre su
    // `beforeLoad`: al hacer clic ya está lista.
    defaultPreload: "intent",
    // Si la pantalla tarda en llegar, su esqueleto en vez de la anterior sin ninguna señal.
    defaultPendingComponent: PagePending,
    defaultPendingMs: 150,
    defaultPendingMinMs: 150,
  })
}

/**
 * Una página que no se pudo abrir. Si fue el servidor de gestorIA o la cuenta (también al entrar),
 * la pantalla dice qué pasó y deja reintentar, que vuelve a comprobar la sesión: `reset` solo
 * limpia el error, `invalidate` vuelve a cargar. Lo demás, la pantalla común de las apps.
 */
function RouteError({ error, reset }: { error: unknown; reset: () => void }) {
  const router = useRouter()
  if (!(error instanceof ApiError || error instanceof AccountUnavailable))
    return <RouteErrorScreen />
  return (
    <div className="mx-auto max-w-md p-6">
      <ErrorState
        error={error}
        onRetry={() => {
          reset()
          void router.invalidate()
        }}
      />
    </div>
  )
}
