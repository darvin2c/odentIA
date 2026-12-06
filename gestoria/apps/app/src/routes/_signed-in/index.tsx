import { createFileRoute } from "@tanstack/react-router"
import { StoresPage } from "../../stores"

export const Route = createFileRoute("/_signed-in/")({
  validateSearch: (s: Record<string, unknown>) => ({
    ...(String(s.change) === "1" || String(s.cambiar) === "1" ? { change: 1 as const } : {}),
  }),
  component: StoresPage,
})
