import { createFileRoute } from "@tanstack/react-router"
import { HomePage } from "../../../../home"

// Inicio (tableros 5 y 16): lo que le toca a cada rol y los primeros pasos de una tienda nueva.
export const Route = createFileRoute("/_signed-in/s/$id/")({ component: HomePage })
