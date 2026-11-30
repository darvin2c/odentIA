import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@odentia/ui"
import { Brand, PersonAvatar, SideDockProvider, SideDockSlot } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronLeft, CircleHelp, KeyRound, LogOut, ShieldCheck, UserRound } from "lucide-react"
import type { ReactNode } from "react"
import { ACCOUNT_API, authClient, forgetToken } from "./lib/account"
import type { Me } from "./lib/api"
import { DraftGuard } from "./lib/draft-guard"
import { device } from "./lib/notices"

/**
 * Cabecera y acceso a Administración fuera de una tienda (tablero 05 del lienzo «Crear tu
 * tienda»), iguales a `apps/panel/src/routes/_app.tsx` y `staff-entry.tsx` de odentIA:
 * - Página completa, sin el menú lateral de la app.
 * - Cabecera con el logo de gestorIA y la foto de la persona con su menú (Mi perfil, Cambiar
 *   contraseña, Soporte, «Administración de gestorIA» solo para el equipo, Cerrar sesión).
 * - Debajo, enlace «‹ Elige tu tienda» cuando corresponde.
 */

export interface AdminAccess {
  staff: boolean
  registered: boolean
  url?: string
}

/**
 * Pregunta a la cuenta (`ACCOUNT_API`) si esta persona es personal activo del grupo. Sin sesión,
 * sin cuenta o si no responde, devuelve `{ staff: false, registered: false }` sin bloquear nada.
 */
export function useAdminAccess() {
  return useQuery<AdminAccess>({
    queryKey: ["cuenta", "admin-access"],
    queryFn: async () => {
      if (!ACCOUNT_API) return { staff: false, registered: false }
      try {
        const res = await fetch(`${ACCOUNT_API}/api/account/admin-access`, {
          credentials: "include",
        })
        if (!res.ok) return { staff: false, registered: false }
        const body = (await res.json()) as {
          data?: { staff?: unknown; registered?: unknown; url?: unknown }
        }
        const staff = body.data?.staff === true
        return {
          staff,
          registered: body.data?.registered === true,
          url: staff && typeof body.data?.url === "string" ? body.data.url : undefined,
        }
      } catch {
        return { staff: false, registered: false }
      }
    },
    staleTime: 60_000,
    retry: false,
  })
}

/** Cierra la sesión de la cuenta en este navegador y olvida los avisos del celular. */
export async function signOutAccount() {
  await device.forgetOnSignOut()
  forgetToken()
  await authClient.signOut().catch(() => undefined)
  window.location.assign("/login")
}

/** Tarjeta «Administración de gestorIA» en «Elige tu tienda», solo para el equipo (como `StaffEntry` de odentIA). */
export function StaffEntryCard() {
  const { data } = useAdminAccess()
  if (!data?.staff || !data.url) return null
  return (
    <a
      href={data.url}
      className="flex items-center gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ShieldCheck className="size-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium">Administración de gestorIA</p>
        <p className="text-sm text-muted-foreground">Tiendas clientes, cobros y soporte</p>
      </div>
    </a>
  )
}

const BACK_LINK_CLASS =
  "inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"

export function AccountChrome({
  me,
  backToStores = false,
  children,
}: {
  me: Me
  /** Muestra «‹ Elige tu tienda» debajo de la cabecera (p. ej. en el alta cuando ya tiene tiendas). */
  backToStores?: boolean
  children: ReactNode
}) {
  const admin = useAdminAccess()
  const live = authClient.useSession().data?.user
  const user = {
    name: live?.name ?? me.person.name,
    email: live?.email ?? me.person.email,
    avatarUrl: live?.image ?? null,
    givenNames: live?.firstName ?? null,
    familyName: live?.lastName ?? null,
  }
  const accountMenu: Array<{
    label: string
    icon: React.ComponentType<{ className?: string }>
    to: string
    search?: Record<string, string>
  }> = [
    { label: "Mi perfil", icon: UserRound, to: "/account", search: { store: "" } },
    {
      label: "Cambiar contraseña",
      icon: KeyRound,
      to: "/account",
      search: { edit: "password", store: "" },
    },
    { label: "Soporte", icon: CircleHelp, to: "/account/support", search: { store: "" } },
  ]
  return (
    <div className="flex min-h-svh bg-background">
      <SideDockProvider draftGuard={DraftGuard}>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <Brand />
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={`Menú de ${user.name || "usuario"}`}
                className="flex items-center gap-2 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <PersonAvatar
                  name={user.name}
                  givenNames={user.givenNames}
                  familyName={user.familyName}
                  src={user.avatarUrl}
                  className="size-9"
                  fallbackClassName="text-xs"
                  decorative
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <div className="px-2 py-1.5">
                  <p className="truncate text-sm font-medium">{user.name || user.email}</p>
                  {user.email ? (
                    <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                  ) : null}
                </div>
                <DropdownMenuSeparator />
                {accountMenu.map((item) => (
                  <DropdownMenuItem
                    key={item.label}
                    render={(menuProps) => {
                      const { onClick, ...rest } = menuProps
                      return (
                        <Link to={item.to} search={item.search} {...rest} onClick={onClick}>
                          {menuProps.children}
                        </Link>
                      )
                    }}
                  >
                    <item.icon />
                    {item.label}
                  </DropdownMenuItem>
                ))}
                {admin.data?.staff && admin.data.url ? (
                  <DropdownMenuItem
                    render={(menuProps) => {
                      const { onClick, ...rest } = menuProps
                      return (
                        <a href={admin.data.url} {...rest} onClick={onClick}>
                          {menuProps.children}
                        </a>
                      )
                    }}
                  >
                    <ShieldCheck />
                    Administración de gestorIA
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void signOutAccount()} className="items-start">
                  <LogOut className="mt-0.5" />
                  <span className="flex min-w-0 flex-col">
                    <span>Cerrar sesión</span>
                    <span className="text-xs text-muted-foreground">
                      Cierra tu sesión aquí y en las apps que abriste desde aquí
                    </span>
                  </span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>
          {backToStores ? (
            <nav aria-label="Volver" className="px-4 sm:px-6">
              <Link to="/" search={{ change: 1 }} className={BACK_LINK_CLASS}>
                <ChevronLeft className="size-4" aria-hidden />
                Elige tu tienda
              </Link>
            </nav>
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col">{children}</div>
        </div>
        <SideDockSlot />
      </SideDockProvider>
    </div>
  )
}
