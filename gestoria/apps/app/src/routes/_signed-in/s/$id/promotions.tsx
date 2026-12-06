import { createFileRoute } from "@tanstack/react-router"
import { PromotionsPage } from "../../../../promotions"

export const Route = createFileRoute("/_signed-in/s/$id/promotions")({ component: PromotionsPage })
