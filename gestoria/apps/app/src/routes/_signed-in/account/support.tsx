import { createFileRoute } from "@tanstack/react-router"
import { AccountSupportRoute } from "../../../account"
import { plainSearch } from "../../../routing"

export const Route = createFileRoute("/_signed-in/account/support")({
  validateSearch: plainSearch,
  component: AccountSupportRoute,
})
