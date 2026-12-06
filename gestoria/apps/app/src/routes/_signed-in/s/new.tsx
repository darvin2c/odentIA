import { createFileRoute } from "@tanstack/react-router"
import { NewStorePage } from "../../../create-store"

export const Route = createFileRoute("/_signed-in/s/new")({ component: NewStorePage })
