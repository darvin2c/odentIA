import { Badge, Button, FieldGroup, toast } from "@odentia/ui"
import {
  EmptyState,
  ErrorState,
  FormDrawer,
  RadioChips,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { Banknote, ChevronLeft, ChevronRight } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { z } from "zod"
import { MoneyInput } from "./fields"
import { api } from "./lib/api"
import { CASH_KEY, type CashBox, fromWhom } from "./lib/cash"
import { DISPATCH_KEY } from "./lib/dispatch"
import { firstName, HOME_KEY } from "./lib/home"
import { dayName, nextDay, storeToday, when } from "./lib/orders"
import { money, moneyInput, readMoney } from "./lib/store"
import { FactList, FactRow } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Caja (entrega 3 del lienzo «gestorIA como odentIA», tableros 4, 6 y 23): solo la caja del día,
 * sin turnos ni cierres. Lo cobrado por medio, lo que falta cobrar en las entregas del día y el
 * efectivo que trae cada repartidor, que se recibe con «Recibí». Las cifras son las mismas de
 * Reportes y de Despachos: las calcula el servidor en un solo lugar.
 */

function previousDay(day: string): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

/** Caja la ven el Dueño y el Administrador: a Ventas se le dice que no le toca, no es un error. */
export function CashPage() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  if (!store.permissions.includes("cash"))
    return (
      <>
        <StoreHeader title="Caja" />
        <EmptyState
          icon={Banknote}
          title="Caja la ven el Dueño y el Administrador"
          description="Lo que tú atiendes está en Pedidos y en Despachos."
          actionLabel="Ir a Pedidos"
          onAction={() => void navigate({ to: "/s/$id/orders", params: { id: store.id } })}
        />
      </>
    )
  return <CashView />
}

function CashView() {
  const { store } = useStoreContext()
  const [day, setDay] = useState<string | null>(null)
  const box = useQuery({
    queryKey: [...CASH_KEY(store.id), day ?? "hoy"],
    queryFn: () => api<CashBox>(`/api/stores/${store.id}/cash${day ? `?day=${day}` : ""}`),
    refetchInterval: 60_000,
  })
  const today = box.data?.today ?? storeToday(store.timeZone)
  const chosen = box.data?.day ?? day ?? today
  const data = box.data
  const cur = store.currency
  return (
    <>
      <StoreHeader title="Caja" subtitle="Lo cobrado del día y el efectivo de cada repartidor." />
      <nav aria-label="Día de la caja" className="flex items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label="Día anterior"
          onClick={() => setDay(previousDay(chosen))}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <span className="min-w-24 text-center text-sm font-semibold">{dayName(chosen, today)}</span>
        <Button
          variant="outline"
          size="icon"
          aria-label="Día siguiente"
          disabled={chosen >= today}
          onClick={() => setDay(nextDay(chosen) === today ? null : nextDay(chosen))}
        >
          <ChevronRight aria-hidden />
        </Button>
        {chosen !== today ? (
          <Button variant="ghost" onClick={() => setDay(null)}>
            Volver a hoy
          </Button>
        ) : null}
      </nav>
      {box.isPending ? <p className="text-sm text-muted-foreground">Cargando la caja…</p> : null}
      {box.isError ? <ErrorState error={box.error} onRetry={() => void box.refetch()} /> : null}
      {data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Card title={chosen === today ? "Cobrado hoy" : "Cobrado ese día"}>
              <p className="text-2xl font-semibold tabular-nums">
                {money(data.collected.cents, cur)}
              </p>
              {data.collected.byMethod.length ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {data.collected.byMethod.map((m) => (
                    <li key={`${m.name}-${m.typeCode}`} className="flex justify-between gap-2">
                      <span>{m.name}</span>
                      <span className="tabular-nums">{money(m.cents, cur)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Todavía no se confirmó ningún pago.</p>
              )}
            </Card>
            <Card title="Falta cobrar en las entregas del día">
              <p className="text-2xl font-semibold tabular-nums">{money(data.due.cents, cur)}</p>
              <p className="text-sm text-muted-foreground">
                {data.due.orders === 0
                  ? "Nada: lo que sale está pagado."
                  : data.due.orders === 1
                    ? "En 1 entrega, la misma cifra que dice «Cobrar» en Despachos."
                    : `En ${data.due.orders} entregas, la misma cifra que dice «Cobrar» en Despachos.`}
              </p>
            </Card>
          </div>

          {data.missingVouchers && data.missingVouchers.length > 0 ? (
            <section className="flex flex-col gap-2" aria-labelledby="sin-foto-voucher">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="sin-foto-voucher" className="text-sm font-semibold">
                  POS para revisar
                </h2>
                <Badge variant="warning">Sin foto del voucher</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                Quien entregó no pudo tomar la foto del voucher: revísalos con el cierre de tu POS.
              </p>
              <ul className="elevated flex flex-col divide-y rounded-xl border bg-card">
                {data.missingVouchers.map((item) => (
                  <li key={item.id}>
                    <Link
                      to="/s/$storeId/orders/$orderId"
                      params={{ storeId: store.id, orderId: item.orderId }}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm transition-colors hover:bg-muted/50"
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-2 font-medium">
                          <span>
                            {item.number} · {item.customerName}
                          </span>
                          <Badge variant="warning">Sin foto del voucher</Badge>
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {fromWhom(item.courierName)} · {when(item.at)}
                        </span>
                      </span>
                      <span className="font-semibold tabular-nums">
                        {money(item.amountCents, cur)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="flex flex-col gap-2" aria-labelledby="por-recibir">
            <h2 id="por-recibir" className="text-sm font-semibold">
              Efectivo por recibir
            </h2>
            {data.toReceive.length === 0 ? (
              <EmptyState
                icon={Banknote}
                title="Nada por recibir"
                description="El efectivo que se cobra en la puerta aparece aquí, a nombre de quien llevó el pedido, hasta que alguien lo recibe."
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {data.toReceive.map((group) => (
                  <CashGroup key={group.courierId ?? "tienda"} group={group} day={chosen} />
                ))}
              </ul>
            )}
          </section>

          {data.received.length ? (
            <section className="flex flex-col gap-2" aria-labelledby="recibido">
              <h2 id="recibido" className="text-sm font-semibold">
                Recibido
              </h2>
              <ul className="elevated flex flex-col divide-y rounded-xl border bg-card">
                {data.received.map((r) => (
                  <li key={r.id} className="flex flex-col gap-0.5 px-4 py-3 text-sm">
                    <span className="flex justify-between gap-2">
                      <span className="font-medium">{fromWhom(r.courierName)}</span>
                      <span className="tabular-nums">{money(r.receivedCents, cur)}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {r.differenceCents === 0
                        ? "Cuadró"
                        : r.differenceCents < 0
                          ? `Faltó ${money(-r.differenceCents, cur)} de ${money(r.expectedCents, cur)}`
                          : `Sobró ${money(r.differenceCents, cur)} de ${money(r.expectedCents, cur)}`}
                      {r.note ? ` · «${r.note}»` : ""} · recibió{" "}
                      {r.receivedByName ?? "alguien del equipo"} · {when(r.receivedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="elevated flex flex-col gap-2 rounded-xl border bg-card p-4"
    >
      <h2 id={id} className="text-sm font-semibold text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  )
}

/** El efectivo de un repartidor (o el de la tienda), con «Recibí». */
function CashGroup({ group, day }: { group: CashBox["toReceive"][number]; day: string }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const [receiving, setReceiving] = useState(false)
  return (
    <li className="elevated flex flex-col gap-2 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">
          {fromWhom(group.name)} · te entrega {money(group.cents, cur)}
          {group.returning.length
            ? ` y trae de vuelta ${group.returning.length === 1 ? "1 pedido" : `${group.returning.length} pedidos`}`
            : ""}
        </span>
        <Button onClick={() => setReceiving(true)}>
          {group.payments.length ? `Recibir ${money(group.cents, cur)}` : "Recibir lo que trae"}
        </Button>
      </div>
      <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
        {group.payments.map((p) => (
          <li key={p.id} className="flex justify-between gap-2">
            <span className="min-w-0 truncate">
              {p.number} · {p.customerName} · {when(p.at)}
            </span>
            <span className="tabular-nums">{money(p.amountCents, cur)}</span>
          </li>
        ))}
        {group.returning.map((r) => (
          <li key={r.orderId} className="min-w-0 truncate">
            Trae de vuelta: {r.number} · {r.customerName} ({r.reason.toLowerCase()})
          </li>
        ))}
      </ul>
      {receiving ? (
        <ReceiveCashDrawer group={group} day={day} onClose={() => setReceiving(false)} />
      ) : null}
    </li>
  )
}

/** Por qué falta (como el prototipo) y por qué sobra; otro se escribe. Nadie elige por la persona. */
const SHORT_MOTIVES = [
  "Dio vuelto de más",
  "Pagó con otro medio",
  "Un billete falso o roto",
  "Aún no se sabe",
]
const OVER_MOTIVES = ["Pagó con otro medio", "Aún no se sabe"]
const OTHER = "otro"

/**
 * «Recibí S/ … de Jhon» (lienzo de Pedidos, decisión 9; dinero): el cierre de quien lleva los
 * pedidos. Lo que cobró en efectivo, con POS y con Yape o Plin (esos dos van a la cuenta: no los
 * entrega), lo que tendría que entregar, lo que le queda por entregar y lo que trae de vuelta. Lo
 * contado se escribe; si no cuadra, la diferencia (falta o sobra) va con su motivo. Queda a nombre de
 * quien recibe, con la hora; lo que trae de vuelta queda «De vuelta en la tienda». Va siempre en un
 * cajón aparte (`dock={false}`): lo recibido solo se agrega, no se deshace.
 *
 * Queda lista para que Despachos la abra desde «Por repartidor», con el grupo de Caja.
 */
export function ReceiveCashDrawer({
  group,
  day,
  onClose,
}: {
  group: CashBox["toReceive"][number]
  /** El día de la caja que se mira (su POS y su Yape o Plin). */
  day: string
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const cur = store.currency
  const m = (cents: number) => money(cents, cur)
  const queryClient = useQueryClient()
  const who = fromWhom(group.name)
  // Solo trae de vuelta lo que no se entregó: no hay plata que contar.
  const onlyBack = group.payments.length === 0
  const save = useMutation({
    mutationFn: (body: { receivedCents: number; note: string }) =>
      api(`/api/stores/${store.id}/cash/received`, {
        method: "POST",
        body: {
          courierId: group.courierId,
          paymentIds: group.payments.map((p) => p.id),
          // Lo que trae de vuelta, el que se vio: queda «De vuelta en la tienda».
          returnIds: group.returning.map((r) => r.orderId),
          // Lo que cobró con POS y con Yape o Plin es el del día que se mira.
          day,
          ...body,
        },
      }),
  })
  const noteOf = (value: { motive: string; other: string }) =>
    value.motive === OTHER ? value.other.trim() : value.motive
  const form = useAppForm({
    defaultValues: {
      amount: moneyInput(group.cents, cur),
      motive: "",
      other: "",
    },
    validators: {
      onSubmit: z
        .object({ amount: z.string(), motive: z.string(), other: z.string() })
        .superRefine((value, ctx) => {
          const cents = readMoney(value.amount, cur)
          if (cents === null)
            ctx.addIssue({
              code: "custom",
              path: ["amount"],
              message: "Escribe cuánto contaste, como 169 o 169.50",
            })
          else if (
            cents !== group.cents &&
            value.motive !== OTHER &&
            !(cents < group.cents ? SHORT_MOTIVES : OVER_MOTIVES).includes(value.motive)
          )
            ctx.addIssue({
              code: "custom",
              path: ["motive"],
              message: "Elige por qué no cuadra",
            })
          else if (cents !== group.cents && noteOf(value).length < 3)
            ctx.addIssue({
              code: "custom",
              path: ["other"],
              message: "Escribe por qué no cuadra",
            })
        }),
    },
    onSubmit: async ({ value }) => {
      const cents = onlyBack ? 0 : (readMoney(value.amount, cur) ?? 0)
      const difference = cents - group.cents
      await save.mutateAsync({ receivedCents: cents, note: difference ? noteOf(value) : "" })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CASH_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: DISPATCH_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: ["pedidos", store.id] }),
        queryClient.invalidateQueries({ queryKey: ["pedido", store.id] }),
      ])
      toast.success(
        onlyBack
          ? `Listo: lo que trajo ${who} ya está en la tienda.`
          : `Quedó en Caja: ${m(cents)} de ${who}.`,
        difference
          ? {
              description: `${difference < 0 ? "Faltan" : "Sobran"} ${m(Math.abs(difference))}: ${noteOf(value)}. Queda anotado en Caja.`,
            }
          : undefined,
      )
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: { receivedCents: "amount", note: "other" },
  })
  const values = useStore(form.store, (s) => s.values)
  const counted = readMoney(values.amount, cur)
  const difference = onlyBack || counted === null ? 0 : counted - group.cents
  return (
    <FormDrawer
      {...surface}
      open
      dock={false}
      title={group.courierId ? `Recibir la plata de ${who}` : "Recibir lo cobrado en la tienda"}
      description={
        group.courierId
          ? "Lo que cobró hoy en la puerta. El efectivo queda en Caja a su nombre."
          : "Lo que se cobró en la tienda sin repartidor. Queda en Caja a tu nombre."
      }
      submitLabel={
        onlyBack
          ? "Recibí lo que trae de vuelta"
          : counted === null
            ? "Recibí"
            : `Recibí ${m(counted)}${difference ? ` · ${difference < 0 ? "faltan" : "sobran"} ${m(Math.abs(difference))}` : ""}`
      }
      cancelLabel="Volver"
      onClose={onClose}
    >
      <FieldGroup className="gap-4">
        <FactList className="rounded-xl">
          <FactRow label="Cobró en efectivo">{m(group.cents)}</FactRow>
          <FactRow label="Con POS (va a la cuenta)">
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{m(group.posCents)}</span>
              {group.posMissingVoucherCount && group.posMissingVoucherCount > 0 ? (
                <Badge variant="warning">
                  {group.posMissingVoucherCount === 1
                    ? "Sin foto del voucher"
                    : `${group.posMissingVoucherCount} sin foto del voucher`}
                </Badge>
              ) : null}
            </span>
          </FactRow>
          <FactRow label="Con billetera a la tienda">{m(group.walletCents)}</FactRow>
          <FactRow label="Tendría que entregar a Caja" strong>
            {m(group.cents)}
          </FactRow>
          {group.courierId ? (
            <FactRow label="Le quedan">
              {group.left ? `${group.left} por entregar` : "Nada: cerró su día"}
            </FactRow>
          ) : null}
          {group.returning.length ? (
            <FactRow label="Trae de vuelta">
              {group.returning
                .map(
                  (r) => `${r.number} · ${firstName(r.customerName)} (${r.reason.toLowerCase()})`,
                )
                .join(", ")}
            </FactRow>
          ) : null}
        </FactList>
        {onlyBack ? (
          <p className="text-sm text-muted-foreground">
            No trae plata: lo que vuelve queda «De vuelta en la tienda».
          </p>
        ) : (
          <>
            <form.AppField name="amount">
              {(field) => (
                <field.Control label="Contaste" className="max-w-52">
                  {(control) => (
                    <MoneyInput
                      control={control}
                      currency={cur}
                      value={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
            {difference ? (
              <div
                role="status"
                className="flex flex-col gap-2 rounded-xl border border-warning/50 bg-warning-soft/60 p-3 text-sm"
              >
                <b>
                  {difference < 0 ? "Faltan" : "Sobran"} {m(Math.abs(difference))} frente a lo que
                  cobró en efectivo.
                </b>
                <form.AppField name="motive">
                  {(field) => (
                    <field.Group legend="El motivo">
                      {(control) => (
                        <RadioChips
                          aria-label="El motivo"
                          aria-describedby={control.describedBy}
                          invalid={control.invalid}
                          onBlur={control.onBlur}
                          value={field.state.value}
                          onChange={(motive) => field.handleChange(motive)}
                          options={[
                            ...(difference < 0 ? SHORT_MOTIVES : OVER_MOTIVES).map((motive) => ({
                              value: motive,
                              label: motive,
                            })),
                            { value: OTHER, label: "Otro motivo" },
                          ]}
                        />
                      )}
                    </field.Group>
                  )}
                </form.AppField>
                {values.motive === OTHER ? (
                  <form.AppField name="other">
                    {(field) => (
                      <field.TextField label="Escribe el motivo" maxLength={300} autoFocus />
                    )}
                  </form.AppField>
                ) : null}
                <span className="text-xs text-muted-foreground">
                  Queda anotado en Caja{group.courierId ? ` con el nombre de ${who}` : ""}.
                </span>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Cuadra con lo que cobró. Cuéntalo antes de confirmar.
              </p>
            )}
          </>
        )}
      </FieldGroup>
    </FormDrawer>
  )
}
