import { createFileRoute } from "@tanstack/react-router"
import { ArgosPage } from "../../../../argos"
import { argosTabOf } from "../../../../lib/argos"
import { readUrl, toUrl } from "../../../../lib/url-params"

// Argos (ADR 0240): lo que hizo, lo que hará, sus campañas y sus reglas; «?view=» abre la
// pestaña. Solo quien ve Reportes; a quien no, la pantalla se lo dice sin mostrarla.
export const Route = createFileRoute("/_signed-in/s/$id/argos")({
  validateSearch: (s: Record<string, unknown>): { view?: string } => {
    const view = argosTabOf(readUrl("view", s.view))
    return view === "done" ? {} : { view: toUrl("view", view) }
  },
  component: ArgosPage,
})
