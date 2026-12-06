import { createFileRoute } from "@tanstack/react-router"
import { plainSearch, skipIfSignedIn } from "../routing"
import { RegisterPage } from "../sign-in"

export const Route = createFileRoute("/register")({
  validateSearch: plainSearch,
  beforeLoad: skipIfSignedIn,
  component: RegisterPage,
})
