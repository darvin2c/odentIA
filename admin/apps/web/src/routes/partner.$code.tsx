/**
 * El enlace con que un partner invita a otra persona: ve quién la invita, qué significa ser
 * partner y pide serlo. Pide haber entrado (con la cuenta de siempre); sin sesión va a entrar
 * y vuelve aquí. Quien la activa es el equipo: aquí solo queda la solicitud.
 */
import { Button } from "@shared/ui"
import { LoadingState } from "@shared/ui-patterns"
import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useEffect } from "react"
import { z } from "zod"
import { AdminBrand } from "../components/admin-brand"
import { ApiError, api } from "../lib/api"
import { panelUrl } from "../lib/host"

export const Route = createFileRoute("/partner/$code")({
  ssr: false,
  component: PartnerInvitePage,
})

const inviteSchema = z.object({
  inviter: z.string().nullable(),
  firstPaymentBps: z.number(),
  monthlyBps: z.number(),
})

const pct = (bps: number) => `${(bps / 100).toLocaleString("es-PE", { maximumFractionDigits: 2 })} %`
const joinSchema = z.object({ status: z.enum(["pendiente", "ya_partner"]) })

function PartnerInvitePage() {
  const { code } = Route.useParams()
  const invite = useQuery({
    queryKey: ["account", "partner", "invite", code],
    queryFn: async () => inviteSchema.parse(await api<unknown>(`/api/account/partner/invite/${encodeURIComponent(code)}`)),
    retry: false,
  })
  const unauthorized = invite.error instanceof ApiError && invite.error.status === 401
  useEffect(() => {
    if (unauthorized) window.location.assign(panelUrl(`/login?next=${encodeURIComponent(window.location.href)}`))
  }, [unauthorized])

  const join = useMutation({
    mutationFn: async () =>
      joinSchema.parse(await api<unknown>("/api/account/partner/join", { method: "POST", body: JSON.stringify({ code }) })),
  })

  return (
    <div className="flex min-h-dvh flex-col items-center bg-surface-muted px-4 py-6 md:justify-center md:py-10">
      <div className="mb-6">
        <AdminBrand />
      </div>
      <main className="flex w-full max-w-[30rem] flex-col gap-4 rounded-2xl border bg-card p-5 shadow-xs md:p-8">
        {invite.isPending || unauthorized ? (
          <LoadingState kind="indeterminate" />
        ) : invite.isError ? (
          <>
            <h1 className="text-lg font-semibold">No pudimos abrir tu invitación</h1>
            <p className="text-sm text-muted-foreground">{invite.error instanceof Error ? invite.error.message : "Intenta de nuevo."}</p>
            <Button type="button" variant="outline" onClick={() => void invite.refetch()}>
              Reintentar
            </Button>
          </>
        ) : invite.data.inviter === null ? (
          <>
            <h1 className="text-lg font-semibold">Este enlace ya no sirve</h1>
            <p className="text-sm text-muted-foreground">Pídele uno nuevo a quien te invitó.</p>
          </>
        ) : join.isSuccess ? (
          join.data.status === "ya_partner" ? (
            <>
              <h1 className="text-lg font-semibold">Ya eres partner.</h1>
              <Button render={<Link to="/earnings" />}>Ver mis ganancias</Button>
            </>
          ) : (
            <>
              <h1 className="text-lg font-semibold">Listo.</h1>
              <p role="status" className="text-sm text-muted-foreground">
                Te avisaremos cuando te activen; después entra aquí para ver tus ganancias.
              </p>
            </>
          )
        ) : (
          <>
            <h1 className="text-lg font-semibold">{invite.data.inviter} te invita a ser partner</h1>
            <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
              <li>
                Vendes nuestro software y ganas{" "}
                {invite.data.firstPaymentBps >= 10000
                  ? "el primer mes completo"
                  : `el ${pct(invite.data.firstPaymentBps)} del primer mes`}{" "}
                y {pct(invite.data.monthlyBps)} cada mes.
              </li>
              <li>Ganas también con lo que venda la gente que traigas.</li>
              <li>Hay premios por niveles a medida que creces.</li>
            </ul>
            {join.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {join.error instanceof Error ? join.error.message : "No pudimos enviar tu solicitud. Intenta de nuevo."}
              </p>
            ) : null}
            <Button type="button" className="min-h-11" disabled={join.isPending} onClick={() => join.mutate()}>
              Quiero ser partner
            </Button>
          </>
        )}
      </main>
    </div>
  )
}
