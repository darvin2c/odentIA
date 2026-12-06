// Primero: lo que falta en navegadores antiguos, antes de que alguien lo use.
import "./lib/compat"
import { listenForInstall } from "@odentia/ui-patterns"
import { StartClient } from "@tanstack/react-start/client"
import { StrictMode, startTransition } from "react"
import { hydrateRoot } from "react-dom/client"
import { currentPath } from "./lib/legacy-paths"

// Una dirección de antes, en español, abierta de entrada (un enlace que ya salió) pasa a la de
// ahora antes de arrancar: la raíz viene ya cargada en la página de arranque y su `beforeLoad`
// corre solo al navegar dentro de la app (`routes/__root.tsx`).
const legacy = currentPath(window.location.pathname + window.location.search + window.location.hash)
if (legacy) window.history.replaceState(window.history.state, "", legacy)

// El ofrecimiento de instalar puede llegar antes de que la app monte: se guarda desde el arranque,
// como en las clínicas (`clinic-app/src/lib/pwa.ts`). La raíz lo vuelve a pedir sin repetir nada.
listenForInstall()

// La entrada del navegador de Start, la de siempre (`@tanstack/react-start`), con `lib/compat` antes
// que todo: sin ella, Despachos y Contraentrega se caen en un iPhone con iOS 16.
startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <StartClient />
    </StrictMode>,
  )
})
