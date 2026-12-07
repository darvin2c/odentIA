import { createFileRoute } from "@tanstack/react-router"
import { plainSearch } from "../routing"
import { VerifyEmailSentPage } from "../sign-in"

export const Route = createFileRoute("/verify-email-sent")({
  validateSearch: plainSearch,
  component: VerifyEmailSentPage,
})
