import { createFileRoute } from "@tanstack/react-router"
import { plainSearch } from "../routing"
import { TwoFactorPage } from "../sign-in"

export const Route = createFileRoute("/two-factor")({
  validateSearch: plainSearch,
  component: TwoFactorPage,
})
