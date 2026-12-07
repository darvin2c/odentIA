import { createFileRoute } from "@tanstack/react-router"
import { plainSearch, skipIfSignedIn } from "../routing"
import { LoginPage } from "../sign-in"

export const Route = createFileRoute("/login")({
  validateSearch: plainSearch,
  beforeLoad: skipIfSignedIn,
  component: LoginPage,
})
