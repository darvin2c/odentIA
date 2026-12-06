import { createFileRoute } from "@tanstack/react-router"
import { ReportsPage } from "../../../../reports"

export const Route = createFileRoute("/_signed-in/s/$id/reports")({ component: ReportsPage })
