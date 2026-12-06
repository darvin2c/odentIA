import { createFileRoute } from "@tanstack/react-router"
import { plainSearch } from "../routing"
import { ForgotPasswordPage } from "../sign-in"

export const Route = createFileRoute("/forgot-password")({
  validateSearch: plainSearch,
  component: ForgotPasswordPage,
})
