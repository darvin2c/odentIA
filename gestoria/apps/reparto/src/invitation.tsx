import { authClient, hasSession } from "@gestoria/sign-in/account"
import { Button, buttonVariants, cn, toast } from "@odentia/ui"
import { Brand, ErrorState, LoadingState } from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useParams } from "@tanstack/react-router"
import { Mail } from "lucide-react"
import { acceptInvitation, getInvitation, getMe } from "./lib/api"

/**
 * La invitación de una tienda (tablero 23): el link de un solo uso que la tienda le mandó por
 * WhatsApp (`/i/<código>`). Dice de qué tienda es; sin sesión, entra con su cuenta (la misma de
 * todas las apps) y vuelve aquí; con sesión, «Aceptar» y la tienda se suma a «Mis tiendas». El link
 * sirve una vez, es de esa tienda y vence en 7 días.
 */

/** «Continuar con Google» solo si la cuenta lo tiene encendido para gestorIA (al desplegar). */
const GOOGLE = import.meta.env.VITE_GOOGLE_LOGIN === "1"

const STATE_TEXT = {
  usada: "Este link ya se usó. Si eres tú, entra a tu cuenta; si no, pídele uno nuevo a la tienda.",
  vencida: "Este link venció: sirve 7 días. Pídele uno nuevo a la tienda.",
  anulada: "La tienda anuló este link. Pídele uno nuevo.",
} as const

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("")
}

export function InvitationPage() {
  const { code } = useParams({ strict: false }) as { code: string }
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const invitation = useQuery({
    queryKey: ["invitacion", code],
    queryFn: () => getInvitation(code),
    retry: false,
  })
  const session = useQuery({
    queryKey: ["sesion"],
    queryFn: () => hasSession().catch(() => false),
  })
  const accept = useMutation({
    mutationFn: () => acceptInvitation(code),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      const me = await queryClient.fetchQuery({ queryKey: ["yo"], queryFn: getMe })
      toast.success(`Listo: ya repartes para ${invitation.data?.storeName ?? "la tienda"}.`)
      await navigate(
        me.profile
          ? { to: "/", replace: true }
          : { to: "/profile", search: { first: "1" }, replace: true },
      )
    },
  })
  const next = `/i/${code}`

  if (invitation.isPending || session.isPending)
    return <LoadingState message="Abriendo la invitación" />
  if (invitation.isError)
    return (
      <div className="p-4">
        <ErrorState title="No encontramos esta invitación" error={invitation.error} />
      </div>
    )
  const { storeName, color, state } = invitation.data
  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto bg-background p-6 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <span className="flex items-center gap-2">
        {/* El logotipo mide su ancho (h-auto, max-w-full): la caja lo deja en 7 rem. */}
        <span className="block w-28">
          <Brand />
        </span>
        <span className="text-sm font-semibold text-muted-foreground">Reparto</span>
      </span>
      <div className="flex flex-col items-start gap-3">
        <span
          className="flex size-14 items-center justify-center rounded-2xl bg-primary text-lg font-bold text-primary-foreground"
          style={color ? { background: color } : undefined}
          aria-hidden
        >
          {initials(storeName)}
        </span>
        <h1 className="text-2xl font-bold leading-tight">{storeName} te invita a repartir</h1>
        <p className="text-[15px] text-muted-foreground">
          Vas a ver sus entregas, marcar cuando sales y entregas, y cobrar en la puerta.
        </p>
      </div>
      {state !== "abierta" ? (
        <p role="alert" className="rounded-xl bg-warning-soft p-3 text-[15px]">
          {STATE_TEXT[state]}
        </p>
      ) : session.data ? (
        <div className="flex flex-col gap-2">
          <Button
            className="h-14 text-base"
            disabled={accept.isPending}
            onClick={() => accept.mutate()}
          >
            {accept.isPending ? "Aceptando…" : "Aceptar"}
          </Button>
          {accept.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {accept.error.message}
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            Con tu cuenta de siempre: si ya repartes para otras tiendas, esta se suma a «Mis
            tiendas».
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {GOOGLE && !("ReactNativeWebView" in window) ? (
            <Button
              variant="outline"
              className="h-14 text-base"
              onClick={async () => {
                const { error } = await authClient.signIn
                  .social({ provider: "google", callbackURL: `${window.location.origin}${next}` })
                  .catch(() => ({ error: true }))
                if (error) toast.error("No pudimos conectar con Google. Entra con tu correo.")
              }}
            >
              Continuar con Google
            </Button>
          ) : null}
          <Link to="/login" search={{ next }} className={cn(buttonVariants(), "h-14 text-base")}>
            <Mail aria-hidden />
            Entrar con mi correo
          </Link>
          <p className="text-sm text-muted-foreground">
            Es la misma cuenta de todas las apps del grupo. ¿No tienes una?{" "}
            <Link to="/register" search={{ next }} className="font-medium text-primary underline">
              Créala aquí
            </Link>
            .
          </p>
        </div>
      )}
      {state === "abierta" ? (
        <p className="mt-auto text-xs text-muted-foreground">
          El link sirve una vez, es de {storeName} y vence en 7 días. gestorIA Reparto no te cobra
          nada.
        </p>
      ) : null}
    </div>
  )
}
