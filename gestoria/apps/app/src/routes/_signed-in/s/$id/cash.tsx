import { createFileRoute } from "@tanstack/react-router"
import { CashPage } from "../../../../cash"

export const Route = createFileRoute("/_signed-in/s/$id/cash")({ component: CashPage })
