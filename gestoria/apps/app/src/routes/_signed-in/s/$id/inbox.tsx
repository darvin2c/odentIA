import { createFileRoute } from "@tanstack/react-router"
import { InboxPage } from "../../../../inbox"

export const Route = createFileRoute("/_signed-in/s/$id/inbox")({ component: InboxPage })
