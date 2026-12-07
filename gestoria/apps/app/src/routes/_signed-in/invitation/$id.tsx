import { createFileRoute } from "@tanstack/react-router"
import { InvitationPage } from "../../../stores"

export const Route = createFileRoute("/_signed-in/invitation/$id")({ component: InvitationPage })
