import { createFileRoute } from "@tanstack/react-router"
import { ProfilePage } from "../../../account"
import { plainSearch } from "../../../routing"

// La cuenta de la persona, la misma de todas sus apps (ADR 0218): `?edit=` abre su cajón,
// `?store=` deja volver a la tienda desde la que se llegó y `?case=` abre un caso de soporte.
export const Route = createFileRoute("/_signed-in/account/")({
  validateSearch: plainSearch,
  component: ProfilePage,
})
