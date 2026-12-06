import { AccessLinkPasswordGate } from "@odentia/ui-patterns"
import { createFileRoute, Outlet } from "@tanstack/react-router"
import { authFetch } from "../lib/account"
import { requireSession } from "../routing"

// Todo lo que pide haber entrado: las tiendas, la cuenta y las invitaciones.
export const Route = createFileRoute("/_signed-in")({
  beforeLoad: requireSession,
  component: SignedIn,
})

function SignedIn() {
  return (
    <>
      {/* Tras entrar con el enlace de «¿Olvidaste tu contraseña?», pide la nueva aquí mismo. */}
      <AccessLinkPasswordGate request={authFetch} />
      <Outlet />
    </>
  )
}
