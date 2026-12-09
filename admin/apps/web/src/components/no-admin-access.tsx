/**
 * La cuenta abierta no tiene acceso a la administración (la API responde `STAFF_ONLY`). En vez del
 * «corte momentáneo» de cualquier error, dice con qué cuenta se entró, qué acceso tiene y cómo
 * seguir: entrar con otra cuenta o pedir que la activen.
 */
import { Button } from "@shared/ui"
import { PageShell } from "@shared/ui-patterns"
import { useEffect, useState } from "react"
import { z } from "zod"
import { api } from "../lib/api"
import { authClient } from "../lib/auth-client"
import { loginUrl, panelUrl } from "../lib/host"
import { rememberSeenSession } from "../lib/session"

const accessSchema = z.object({
  staff: z.boolean(),
  registered: z.boolean(),
  partner: z.enum(["activo", "pendiente", "inactivo"]).nullable().optional(),
})

type Access = z.infer<typeof accessSchema>

/** Lo que tiene esta cuenta y qué hacer, en palabras simples. */
export function accessWords(access: Access | undefined): string {
  if (!access) return "Revisando el acceso de esta cuenta…"
  if (access.registered && !access.staff)
    return "Era del equipo de la administración y su acceso está desactivado. Pídele a una administradora que lo vuelva a activar."
  if (access.partner === "pendiente")
    return "Pidió ser partner y espera que la administración lo active. Cuando lo activen, entra aquí para ver sus ganancias."
  if (access.partner === "inactivo")
    return "Su acceso de partner está desactivado. Pídele a la administración que lo vuelva a activar."
  return "No es del equipo de la administración ni partner. Si tienes otra cuenta del equipo, entra con esa."
}

export function NoAdminAccess() {
  const session = authClient.useSession()
  // La pantalla de error puede dibujarse fuera del proveedor de consultas: una lectura simple.
  const [access, setAccess] = useState<{ data?: Access; isError: boolean }>({ isError: false })
  useEffect(() => {
    let alive = true
    api<unknown>("/api/account/admin-access")
      .then((body) => alive && setAccess({ data: accessSchema.parse(body), isError: false }))
      .catch(() => alive && setAccess({ isError: true }))
    return () => {
      alive = false
    }
  }, [])
  const [leaving, setLeaving] = useState(false)
  const user = session.data?.user
  return (
    <PageShell maxWidth="md">
      <section className="mt-10 flex flex-col gap-3 rounded-lg border p-6" aria-labelledby="sin-acceso">
        <h1 id="sin-acceso" className="text-lg font-semibold">
          Esta cuenta no tiene acceso a la administración
        </h1>
        {user ? (
          <p className="text-sm">
            Entraste como <span className="font-medium">{user.name}</span>
            {user.email ? <span className="text-muted-foreground"> ({user.email})</span> : null}.
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground" role="status">
          {access.isError ? "No se pudo revisar el acceso de esta cuenta." : accessWords(access.data)}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            disabled={leaving}
            onClick={async () => {
              setLeaving(true)
              await authClient.signOut().catch(() => undefined)
              rememberSeenSession(null)
              // `switch=1`: el inicio de sesión no saluda a la cuenta de recién, pide otra.
              window.location.assign(`${loginUrl()}&switch=1`)
            }}
          >
            Entrar con otra cuenta
          </Button>
          <Button variant="outline" render={<a href={panelUrl()} />}>
            Volver a mi cuenta
          </Button>
        </div>
      </section>
    </PageShell>
  )
}
