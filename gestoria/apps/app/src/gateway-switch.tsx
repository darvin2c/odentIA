import { Button, toast } from "@odentia/ui"
import { FormDrawer, submitErrorMessage } from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { api } from "./lib/api"
import {
  GATEWAY_NAMES,
  GATEWAY_RELATED_KEYS,
  GATEWAYS_KEY,
  type GatewayProvider,
  type GatewaysStatus,
  gatewaySwitchOf,
} from "./lib/integrations"

/** «Cambiar a esta»: confirma con qué pasarela se cobra en línea y deja deshacerlo. */
export function UseGatewayDrawer({
  storeId,
  provider,
  current,
  onClose,
}: {
  storeId: string
  provider: GatewayProvider
  /** La que cobra hoy; null si ninguna. */
  current: GatewayProvider | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const name = GATEWAY_NAMES[provider]
  const refresh = () =>
    Promise.all(
      GATEWAY_RELATED_KEYS(storeId).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    )
  const choose = useMutation({
    mutationFn: (next: GatewayProvider) =>
      api<{ inUse: GatewayProvider | null; before: GatewayProvider | null }>(
        `/api/stores/${storeId}/payment-gateways/in-use`,
        { method: "PUT", body: { provider: next } },
      ),
  })
  return (
    <FormDrawer
      className="[&_input]:min-h-11 [&_button]:min-h-11 [&_button]:min-w-11"
      open
      dock={false}
      title={`¿Cobrar con ${name}?`}
      onClose={onClose}
      submitLabel={`Cobrar con ${name}`}
      isSubmitting={choose.isPending}
      error={choose.isError ? submitErrorMessage(choose.error) : null}
      onSubmit={(event) => {
        event.preventDefault()
        choose.mutate(provider, {
          onSuccess: async ({ before }) => {
            await refresh()
            toast.success(`Ahora cobras con ${name}`, {
              action: before
                ? {
                    label: "Deshacer",
                    onClick: () =>
                      choose.mutate(before, {
                        onSuccess: () => void refresh(),
                        onError: (error) => toast.error(submitErrorMessage(error)),
                      }),
                  }
                : undefined,
            })
            onClose()
          },
        })
      }}
    >
      <p className="text-sm">
        {current ? `Dejas de cobrar con ${GATEWAY_NAMES[current]} y pasas a ${name}. ` : ""}
        Desde ahora, «Pagar ahora» de tus pedidos abre {name}, también en los pedidos que ya
        enviaste: el enlace del pedido no cambia. Un pago que una clienta ya empezó con la otra se
        sigue revisando.
      </p>
    </FormDrawer>
  )
}

/**
 * Aviso arriba de la página de una pasarela cuando hay otra en uso (lienzo «Cobros sin país»): si
 * esta ya cobra de verdad, ofrece «Cambiar a esta»; si sigue en prueba, dice qué falta. Solo quien
 * tiene `settings` ve el botón.
 */
export function GatewaySwitchNotice({
  storeId,
  provider,
  canEdit,
}: {
  storeId: string
  provider: GatewayProvider
  canEdit: boolean
}) {
  const gateways = useQuery({
    queryKey: GATEWAYS_KEY(storeId),
    queryFn: () => api<GatewaysStatus>(`/api/stores/${storeId}/payment-gateways`),
  })
  const [open, setOpen] = useState(false)
  const notice = gateways.data ? gatewaySwitchOf(gateways.data, provider) : null
  if (!notice) return null
  const current = GATEWAY_NAMES[notice.current]
  return (
    <>
      <div
        role="status"
        className="flex flex-col gap-3 rounded-xl border bg-card p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
      >
        <p>
          {notice.kind === "ready"
            ? `Está conectada, pero cobras con ${current}. Se cobra con una sola.`
            : `Cuando cobre de verdad, toca «Cambiar a esta» para cobrar con ella. Mientras tanto sigues cobrando con ${current}.`}
        </p>
        {notice.kind === "ready" && canEdit ? (
          <Button className="min-h-11 w-full sm:w-auto" onClick={() => setOpen(true)}>
            Cambiar a esta
          </Button>
        ) : null}
      </div>
      {open ? (
        <UseGatewayDrawer
          storeId={storeId}
          provider={provider}
          current={notice.current}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}
