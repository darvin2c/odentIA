import { Button, toast } from "@odentia/ui"
import {
  ErrorState,
  FormDrawer,
  formatDayShort,
  LoadingState,
  useAppForm,
  useFormSurface,
  useListSearch,
} from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { refreshDeliveries } from "../entregas"
import { api } from "../lib/api"
import { dayName, storeToday } from "../lib/pedidos"
import { Photo } from "../piezas"
import { useStoreContext } from "../tiendas"
import { NOTICE_HELP, NOTICE_LABEL, NoticeText } from "./aviso"

/**
 * «Kevin no viene hoy» (lienzo de Despachos, decisión 20; tablero 09): gestorIA reparte sus
 * entregas de hoy (a otro que tiene lugar lo que cabe, lo demás al día siguiente que reparte, en
 * la misma franja) y lo muestra; nada se mueve hasta que una persona confirma «Hacerlo así». Lo
 * abren el ⋯ de «Por repartidor» y el ⋯ del cajón de una de sus entregas, con `?noviene=<id>`.
 * Cada entrega se mueve con «Pasar a…», la misma operación del pedido, y «Que Sofi le avise» viene
 * marcada para las que cambian de día, con su texto a la vista.
 */

interface Plan {
  courier: { id: string; name: string }
  absent: boolean
  day: string
  nextDay: string
  notice: string | null
  moves: {
    orderId: string
    number: string
    customerName: string
    zone: string | null
    slot: { start: number; end: number; label: string } | null
    photoId: string | null
    to: { day: string; courierId: string | null; courierName: string | null }
  }[]
}

/** Lo monta la tienda una vez: se abre con la dirección, desde Despachos o desde el cajón. */
export function NoShowHost() {
  const list = useListSearch()
  const courierId = list.get("noviene")
  if (!courierId) return null
  return (
    <NoShowDrawer
      key={courierId}
      courierId={courierId}
      onClose={() => list.setParam("noviene", undefined, { replace: true })}
    />
  )
}

function useRefresh() {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return () => refreshDeliveries(queryClient, store.id)
}

function NoShowDrawer({ courierId, onClose }: { courierId: string; onClose: () => void }) {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const refresh = useRefresh()
  const plan = useQuery({
    queryKey: ["no-viene", store.id, courierId],
    queryFn: () => api<Plan>(`/api/tiendas/${store.id}/despachos/no-viene/${courierId}`),
    // Lo que se ve es lo que se confirma: no cambia solo mientras se mira.
    refetchOnWindowFocus: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  })
  const data = plan.data
  const name = data?.courier.name ?? "El repartidor"
  // «pasan a mañana», «pasan al lun. 1 dic.».
  const toDay = (day: string) => {
    const said = dayName(day, today)
    return said === "mañana" ? "a mañana" : `al ${said}`
  }
  const apply = useMutation({
    mutationFn: (body: unknown) =>
      api<{ moved: number; otherDay: number }>(`/api/tiendas/${store.id}/despachos/no-viene`, {
        method: "POST",
        body,
      }),
  })
  const undo = useMutation({
    mutationFn: () =>
      api(`/api/tiendas/${store.id}/despachos/no-viene/${courierId}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh()
      toast.success(`Listo: ${name} reparte hoy otra vez`, {
        description: "Lo que ya se repartió sigue donde está; se cambia con «Pasar a…».",
      })
      onClose()
    },
  })
  const form = useAppForm({
    defaultValues: { notify: true },
    validators: { onSubmit: z.object({ notify: z.boolean() }) },
    onSubmit: async ({ value }) => {
      if (!data) return
      const done = await apply.mutateAsync({
        courierId,
        notify: value.notify,
        moves: data.moves.map((m) => ({
          orderId: m.orderId,
          deliverOn: m.to.day,
          courierId: m.to.courierId,
        })),
      })
      await refresh()
      toast.success(
        done.moved
          ? `Listo: ${done.moved === 1 ? "la entrega" : `las ${done.moved} entregas`} de ${name} ${done.moved === 1 ? "quedó repartida" : "quedaron repartidas"}.`
          : `Listo: ${name} no viene hoy.`,
        {
          description: done.otherDay
            ? `${done.otherDay} ${done.otherDay === 1 ? "pasa" : "pasan"} ${toDay(data.nextDay)}${value.notify ? ", con el aviso de Sofi" : ""}.`
            : undefined,
        },
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const notify = useStore(form.store, (s) => s.values.notify)
  const otherDay = (data?.moves ?? []).filter((m) => m.to.day !== data?.day)
  const when = (day: string) => {
    const said = dayName(day, today)
    return said === "hoy"
      ? "Hoy"
      : said === "mañana"
        ? `Mañana, ${formatDayShort(day)}`
        : formatDayShort(day)
  }
  return (
    <FormDrawer
      {...surface}
      open
      // Reasigna entregas: se decide antes de seguir, encima de la pantalla.
      dock={false}
      onClose={onClose}
      title={`${name} no viene hoy`}
      description={
        data?.absent
          ? `Ya está anotado que ${name} no viene hoy.`
          : data
            ? data.moves.length
              ? `gestorIA repartió sus ${data.moves.length === 1 ? "entrega" : `${data.moves.length} entregas`} de hoy. Revísalo y confírmalo: nada se mueve antes.`
              : "Hoy ya no le queda nada por llevar. Si no viene, gestorIA no le da nada más hoy."
            : undefined
      }
      isLoading={plan.isPending}
      submitLabel="Hacerlo así"
      hideSubmit={!data || data.absent}
      secondaryAction={
        data?.absent
          ? { label: "Sí vino", onClick: () => undo.mutate(), disabled: undo.isPending }
          : undefined
      }
    >
      {plan.isError ? <ErrorState error={plan.error} onRetry={() => void plan.refetch()} /> : null}
      {plan.isPending ? <LoadingState message="gestorIA está repartiendo…" /> : null}
      {data && !data.absent && data.moves.length ? (
        <ul className="flex flex-col divide-y rounded-xl border">
          {data.moves.map((m) => {
            const later = m.to.day !== data.day
            return (
              <li key={m.orderId} className="flex items-center gap-3 p-3">
                <Photo storeId={store.id} photoId={m.photoId} alt="" className="size-10" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{m.customerName}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[m.number, m.zone, m.slot?.label].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm">
                  <span className={later ? "font-medium text-warning" : undefined}>
                    {when(m.to.day)}
                  </span>
                  <br />
                  <span className="text-xs text-muted-foreground">
                    {m.to.courierName ?? "sin repartidor"}
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
      ) : null}
      {data && !data.absent && otherDay.length ? (
        <p className="text-sm text-muted-foreground">
          Las que no caben hoy pasan {toDay(data.nextDay)}, en la misma franja. Puedes
          cambiar cualquiera después con «Pasar a…».
        </p>
      ) : null}
      {data && !data.absent && otherDay.length ? (
        <div className="flex flex-col gap-2 rounded-xl border p-3">
          <form.AppField name="notify">
            {(field) => <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />}
          </form.AppField>
          <NoticeText on={notify} text={data.notice} />
        </div>
      ) : null}
      {data?.absent ? (
        <p className="text-sm text-muted-foreground">
          Sus entregas de hoy ya se repartieron. Si al final vino, «Sí vino» deja que gestorIA le
          vuelva a dar entregas hoy; lo que ya se movió se cambia con «Pasar a…».
        </p>
      ) : null}
      {undo.isError ? (
        <p role="alert" className="text-sm text-danger">
          {undo.error.message}
        </p>
      ) : null}
      {apply.isError ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => void plan.refetch()}
        >
          Ver cómo queda ahora
        </Button>
      ) : null}
    </FormDrawer>
  )
}
