import { Badge, Button, FieldGroup, toast } from "@odentia/ui"
import {
  ErrorState,
  FormDrawer,
  SkeletonRegion,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { MessageCircle } from "lucide-react"
import { type ReactNode, useState } from "react"
import { z } from "zod"
import { IntegrationsCrumb } from "./integrations-crumb"
import { API_URL, api } from "./lib/api"
import { when } from "./lib/orders"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Configuración › Integraciones (tablero 5): por ahora, el WhatsApp de la tienda (B2). Se conecta
 * con los datos del número en la aplicación de gestorIA en Meta; la clave se guarda cifrada y no
 * vuelve. Conectado, lo que la clienta escribe llega a su conversación y Sofi le responde por
 * WhatsApp dentro de las 24 horas de su último mensaje. Lo cambia quien tiene `configuracion`.
 */

export interface WhatsAppStatus {
  revoked?: boolean
  pilotAvailable?: boolean
  pilot?: "pending" | "verified" | null
  available: boolean
  connected: {
    displayNumber: string
    verifiedName: string | null
    hint: string
    connectedAt: string
  } | null
  week?: {
    received: number
    lastReceivedAt: string | null
    sent: number
    late: number
    failed: number
    unsure: number
  }
}

const KEY = (storeId: string) => ["whatsapp", storeId]

function PilotSettings({
  storeId,
  state,
  refresh,
}: {
  storeId: string
  state?: WhatsAppStatus["pilot"]
  refresh: () => void
}) {
  const [setup, setSetup] = useState<{ webhookPath: string; verifyToken: string } | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  return (
    <details className="rounded-xl border bg-card p-4">
      <summary className="cursor-pointer font-semibold">Aplicación de Meta de la tienda</summary>
      {state === "verified" ? (
        <p className="mt-2">Meta verificó la dirección. Ya puedes conectar el número.</p>
      ) : (
        <>
          <p className="my-2 text-sm">
            Para la prueba piloto, usa la aplicación de Meta de esta tienda. Guarda sus datos y
            verifica la dirección antes de conectar el número.
          </p>
          {setup ? (
            <div className="space-y-2">
              <p>En Meta, copia estos datos en la configuración del webhook.</p>
              <label className="block">
                Dirección
                <input
                  className="block w-full rounded border p-2"
                  readOnly
                  value={new URL(setup.webhookPath, API_URL || location.origin).href}
                />
              </label>
              <label className="block">
                Token de verificación
                <input
                  className="block w-full rounded border p-2"
                  readOnly
                  type="password"
                  value={setup.verifyToken}
                />
              </label>
              <Button onClick={refresh}>Comprobar verificación</Button>
            </div>
          ) : (
            <form
              className="grid max-w-md gap-3"
              onSubmit={async (e) => {
                e.preventDefault()
                const form = e.currentTarget
                const fields = new FormData(form)
                setBusy(true)
                setError("")
                try {
                  const result = await api<{ webhookPath: string; verifyToken: string }>(
                    `/api/stores/${storeId}/meta-app`,
                    {
                      method: "POST",
                      body: { appId: fields.get("appId"), appSecret: fields.get("appSecret") },
                    },
                  )
                  form.reset()
                  setSetup(result)
                  refresh()
                } catch (err) {
                  setError(submitErrorMessage(err))
                } finally {
                  setBusy(false)
                }
              }}
            >
              <label>
                Identificador de la aplicación
                <input
                  className="block w-full rounded border p-2"
                  required
                  name="appId"
                  inputMode="numeric"
                  autoComplete="off"
                />
              </label>
              <label>
                Clave secreta de la aplicación
                <input
                  className="block w-full rounded border p-2"
                  required
                  name="appSecret"
                  type="password"
                  autoComplete="new-password"
                />
              </label>
              <Button type="submit" disabled={busy}>
                {state === "pending" ? "Generar otro token de verificación" : "Preparar webhook"}
              </Button>
            </form>
          )}
        </>
      )}
      {state && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setError("")
            try {
              await api(`/api/stores/${storeId}/meta-app`, { method: "DELETE" })
              setSetup(null)
              refresh()
            } catch (err) {
              setError(submitErrorMessage(err))
            } finally {
              setBusy(false)
            }
          }}
        >
          Quitar la aplicación piloto
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}

export function WhatsAppPage() {
  const { store } = useStoreContext()
  const status = useQuery({
    queryKey: KEY(store.id),
    queryFn: () => api<WhatsAppStatus>(`/api/stores/${store.id}/whatsapp`),
  })
  const [drawer, setDrawer] = useState<"conectar" | "desconectar" | null>(null)
  const data = status.data
  const connected = data?.connected ?? null

  return (
    <>
      <IntegrationsCrumb name="WhatsApp" />
      <StoreHeader title="WhatsApp" />
      {data?.pilotAvailable && !connected && (
        <PilotSettings
          key={store.id}
          storeId={store.id}
          state={data.pilot}
          refresh={() => void status.refetch()}
        />
      )}
      <section
        aria-labelledby="integraciones-whatsapp"
        className="elevated overflow-hidden rounded-xl border bg-card"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-4">
          <div className="flex min-w-0 gap-3">
            <span
              aria-hidden
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted"
            >
              <MessageCircle className="size-5" />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 id="integraciones-whatsapp" className="text-base font-semibold">
                WhatsApp
              </h2>
              <p className="text-sm text-muted-foreground">
                Lo que te escriben llega a gestorIA y Sofi responde desde tu número.
              </p>
            </div>
          </div>
          {data ? (
            connected ? (
              <Badge variant="success">Conectado</Badge>
            ) : (
              <Badge variant="outline">{data.revoked ? "Se cayó" : "Sin conectar"}</Badge>
            )
          ) : null}
        </div>
        <div className="border-t px-5 py-4">
          {status.isPending ? (
            <SkeletonRegion message="Cargando tu WhatsApp">
              <div className="h-16 animate-pulse rounded-lg bg-muted" />
            </SkeletonRegion>
          ) : status.isError ? (
            <ErrorState
              className="[&_button]:min-h-11"
              error={status.error}
              onRetry={() => void status.refetch()}
            />
          ) : !data?.available ? (
            <p className="text-sm text-muted-foreground">
              La conexión con WhatsApp todavía no está disponible. Mientras tanto, vende con tu
              celular y anota los pedidos aquí.
            </p>
          ) : connected ? (
            <Connected
              status={data}
              onChange={() => setDrawer("conectar")}
              onDisconnect={() => setDrawer("desconectar")}
            />
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              <p>
                Conecta el número de tu tienda en la Cloud API de WhatsApp. Sofi responde solo si
                está encendida; si no, la conversación espera a una persona.
              </p>
              <Button className="min-h-11 w-fit" onClick={() => setDrawer("conectar")}>
                Conectar mi WhatsApp
              </Button>
            </div>
          )}
        </div>
      </section>
      {drawer === "conectar" ? (
        <ConnectDrawer storeId={store.id} onClose={() => setDrawer(null)} />
      ) : null}
      {drawer === "desconectar" && connected ? (
        <DisconnectDrawer
          storeId={store.id}
          number={connected.displayNumber}
          onClose={() => setDrawer(null)}
        />
      ) : null}
    </>
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Connected({
  status,
  onChange,
  onDisconnect,
}: {
  status: WhatsAppStatus
  onChange: () => void
  onDisconnect: () => void
}) {
  const line = status.connected!
  const week = status.week
  return (
    <div className="flex flex-col gap-4 text-sm">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <Fact label="Número">{line.displayNumber}</Fact>
        <Fact label="Nombre en WhatsApp">{line.verifiedName ?? "Meta no lo dijo"}</Fact>
        <Fact label="Clave de acceso">Termina en …{line.hint}</Fact>
        <Fact label="Conectado">{when(line.connectedAt)}</Fact>
      </dl>
      {week ? (
        <div className="flex flex-col gap-1.5 rounded-lg border px-4 py-3">
          <b>Últimos 7 días</b>
          <p>
            {week.received === 0
              ? "Todavía no llegó ningún mensaje."
              : `${plural(week.received, "mensaje recibido", "mensajes recibidos")}${week.lastReceivedAt ? `, el último ${when(week.lastReceivedAt)}` : ""}.`}{" "}
            {plural(week.sent, "respuesta enviada", "respuestas enviadas")}.
          </p>
          {week.late > 0 ? (
            <p className="text-warning">
              {plural(week.late, "mensaje no salió", "mensajes no salieron")}: pasaron más de 24
              horas desde lo último que escribió la clienta, y WhatsApp solo deja escribirle con una
              plantilla aprobada. Puedes elegirla en la Bandeja.
            </p>
          ) : null}
          {week.failed > 0 ? (
            <p className="text-destructive">
              {plural(week.failed, "mensaje no lo aceptó", "mensajes no los aceptó")} WhatsApp.
            </p>
          ) : null}
          {week.unsure > 0 ? (
            <p className="text-warning">
              De {plural(week.unsure, "mensaje", "mensajes")} no sabemos si salió: Meta no
              respondió. No se vuelve a enviar, para que a la clienta no le llegue dos veces.
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" variant="outline" onClick={onChange}>
          Cambiar los datos
        </Button>
        <Button className="min-h-11" variant="ghost" onClick={onDisconnect}>
          Desconectar
        </Button>
      </div>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate">{children}</dd>
    </div>
  )
}

const connectShape = z.object({
  phoneNumberId: z.string(),
  wabaId: z.string(),
  accessToken: z.string(),
})

/**
 * Los datos del número, con los nombres que se ven en «WhatsApp › Configuración de la API» de la
 * aplicación en Meta. El servidor los revisa con Meta antes de guardar y la clave no vuelve.
 */
function ConnectDrawer({ storeId, onClose }: { storeId: string; onClose: () => void }) {
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (body: z.infer<typeof connectShape>) =>
      api<{ displayNumber: string }>(`/api/stores/${storeId}/whatsapp`, {
        method: "POST",
        body,
      }),
  })
  const form = useAppForm({
    defaultValues: { phoneNumberId: "", wabaId: "", accessToken: "" },
    validators: { onSubmit: connectShape },
    onSubmit: async ({ value }) => {
      const saved = await save.mutateAsync(value)
      await queryClient.invalidateQueries({ queryKey: KEY(storeId) })
      toast.success(`WhatsApp ${saved.displayNumber} conectado`)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      {...surface}
      open
      title="Conectar tu WhatsApp"
      description="Copia los datos de «WhatsApp › Configuración de la API» en la aplicación gestorIA de Meta."
      onClose={onClose}
      submitLabel={save.isPending ? "Revisando con Meta…" : "Conectar"}
    >
      <FieldGroup className="gap-5">
        <form.AppField name="phoneNumberId">
          {(field) => (
            <field.TextField
              label="Identificador del número"
              inputMode="numeric"
              autoComplete="off"
              description="«Identificador de número de teléfono»: solo números."
            />
          )}
        </form.AppField>
        <form.AppField name="wabaId">
          {(field) => (
            <field.TextField
              label="Identificador de la cuenta de WhatsApp Business"
              inputMode="numeric"
              autoComplete="off"
              description="Está debajo del identificador del número."
            />
          )}
        </form.AppField>
        <form.AppField name="accessToken">
          {(field) => (
            <field.TextField
              label="Clave de acceso"
              autoComplete="off"
              spellCheck={false}
              inputClassName="font-mono text-xs"
              description="La guardamos cifrada y no se vuelve a mostrar. La de prueba de Meta vence en un día: después hay que pegar otra."
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

function DisconnectDrawer({
  storeId,
  number,
  onClose,
}: {
  storeId: string
  number: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () => api(`/api/stores/${storeId}/whatsapp`, { method: "DELETE" }),
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      open
      dock={false}
      title={`Desconectar ${number}`}
      onClose={onClose}
      submitLabel="Desconectar"
      isSubmitting={remove.isPending}
      error={remove.isError ? submitErrorMessage(remove.error) : null}
      onSubmit={(event) => {
        event.preventDefault()
        remove.mutate(undefined, {
          onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey: KEY(storeId) })
            toast.success("WhatsApp desconectado")
            onClose()
          },
        })
      }}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p>
          Lo que te escriban ya no llega a gestorIA y Sofi deja de responder por WhatsApp. Las
          conversaciones que ya llegaron se quedan.
        </p>
        <p className="text-muted-foreground">
          Tu número no cambia en Meta: puedes volver a conectarlo cuando quieras.
        </p>
      </div>
    </FormDrawer>
  )
}
