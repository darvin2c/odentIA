import { BrandProvider, Toaster } from "@odentia/ui"
import { applyTheme, ErrorState, readStoredTheme } from "@odentia/ui-patterns"
import { watchNewVersion } from "@odentia/ui-patterns/new-version"
import { QueryClientProvider } from "@tanstack/react-query"
import {
  createRootRoute,
  HeadContent,
  Outlet,
  redirect,
  Scripts,
  useRouter,
} from "@tanstack/react-router"
import { type ReactNode, useEffect, useState } from "react"
import { BOOT_STYLE, BootFallback } from "../components/boot-fallback"
import { currentPath } from "../lib/legacy-paths"
import { startInstalledApp } from "../lib/notices"
import { createQueryClient } from "../lib/query-client"
import appCss from "../styles.css?url"

// El tema que eligió la persona en «Apariencia» (el mismo de las clínicas), o el de su equipo.
// Dentro de la tienda lo lleva el menú de la persona; aquí vale también para la entrada.
if (typeof window !== "undefined") {
  applyTheme(readStoredTheme())
  window
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", () => applyTheme(readStoredTheme()))
}

export const Route = createRootRoute({
  // Las direcciones de antes, en español (`/tiendas/<id>/pedidos`), llevan a las de ahora: hay
  // enlaces que ya salieron con ellas (`lib/legacy-paths.ts`). Esto vale al navegar dentro de la
  // app; la que se abre de entrada la pasa `client.tsx` antes de arrancar.
  beforeLoad: ({ location }) => {
    const to = currentPath(location.href)
    if (to) throw redirect({ href: to, replace: true })
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "robots", content: "noindex, nofollow" },
      { name: "theme-color", content: "#ea580c" },
      { title: "gestorIA" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      // La app instalable (tablero 15): su manifiesto y el ícono para la pantalla de inicio del iPhone.
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/pwa/gestoria-apple-180.png" },
    ],
    styles: [{ children: BOOT_STYLE }],
  }),
  component: RootComponent,
  notFoundComponent: () => (
    <div className="mx-auto max-w-md p-6">
      <ErrorState title="Página no encontrada" message="Esta dirección no es de gestorIA." />
      <a className="mt-4 inline-block underline" href="/">
        Ir al inicio
      </a>
    </div>
  ),
})

function RootComponent() {
  const router = useRouter()
  // Una caché por pestaña: con la sesión vencida manda a entrar, y sigue a soporte (ADR 0219).
  const [queryClient] = useState(createQueryClient)
  // La página de arranque (modo SPA) trae solo el respaldo de la carga; la app se pone encima al
  // montar en el navegador, igual en la primera pintura que en la página armada.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  // Una versión nueva desplegada con la pestaña abierta: se avisa, no se recarga sola.
  useEffect(() => watchNewVersion(), [])
  // La app instalable (tablero 15): el service worker muestra los avisos y, con la app abierta, al
  // tocar uno le pasa la pantalla al router, que respeta lo que se está escribiendo.
  useEffect(() => startInstalledApp((href) => void router.navigate({ href })), [router])
  return (
    <RootDocument>
      <BrandProvider brand="gestoria">
        <QueryClientProvider client={queryClient}>
          {mounted ? <Outlet /> : <BootFallback />}
          {/* Arriba, como en las clínicas: abajo taparía los botones de los cajones. */}
          <Toaster position="top-center" richColors />
        </QueryClientProvider>
      </BrandProvider>
    </RootDocument>
  )
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // El tema se pone en <html> antes de montar (`applyTheme`): no es una diferencia con la página.
    <html lang="es" data-brand="gestoria" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
