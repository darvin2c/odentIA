import { Button, cn, FieldGroup } from "@odentia/ui"
import { RadioChips, useAppForm, useFormSurface } from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { Banknote, Check, TriangleAlert, Undo2 } from "lucide-react"
import type { ReactNode } from "react"
import { z } from "zod"
import { MoneyInput } from "../campos"
import { useDeliveryAction, useDeliveryOptions } from "../entregas"
import { firstName } from "../lib/inicio"
import {
  isBack,
  lastMissOf,
  type OrderCharge,
  type OrderDetail,
  paidBefore,
  waivable,
} from "../lib/pedidos"
import { cashOnDoor, money, moneyInput, readMoney } from "../lib/tienda"
import { useStoreContext } from "../tiendas"
import { ActionForm, useInDrawer } from "./cajon"
import { stamp } from "./partes"

/**
 * El pago contra entrega en el cajón del pedido (lienzo de Pedidos, tablero 12; decisiones 5 a 9):
 * lo que pasa en la puerta y lo que se corrige a mano. Las cifras (lo que cobra, el vuelto, el cargo
 * del viaje) las dice el servidor con el saldo único; aquí solo se muestran y se confirma.
 *
 * - «En la puerta»: lo que cobra quien lo lleva, con cuánto paga la clienta y el vuelto que lleva, y
 *   «Anotar con cuánto paga».
 * - «Era al recibir y pagó antes»: ya no se cobra en la puerta.
 * - «No se entregó»: qué pasó, lo que dijo la clienta, dónde está el producto y el viaje.
 * - «Perdonar el cargo» (dinero): con su motivo escrito, por quien confirma pagos.
 */

/** Un renglón de «En la puerta» y de «No se entregó»: lo que es, a la izquierda; su cifra, a la derecha. */
function Line({
  label,
  children,
  strong,
  tone,
}: {
  label: string
  children: ReactNode
  strong?: boolean
  tone?: "warning"
}) {
  return (
    <div
      className={cn(
        "flex justify-between gap-3 px-3 py-2",
        tone === "warning" ? "bg-warning-soft" : undefined,
      )}
    >
      <dt className={tone === "warning" ? "font-medium" : "text-muted-foreground"}>{label}</dt>
      <dd
        className={cn(
          "text-right tabular-nums",
          strong ? "font-heading text-lg font-bold" : "font-medium",
        )}
      >
        {children}
      </dd>
    </div>
  )
}

/** El cargo del viaje en palabras: «S/ 10 a su saldo», «Perdonado», «Lo paga la tienda». */
function tripWords(charge: OrderCharge | undefined, currency: string): string {
  if (!charge) return "Lo paga la tienda"
  if (charge.waived) return `${money(charge.amountCents, currency)} perdonado`
  return `${money(charge.amountCents, currency)} a su saldo`
}

/**
 * Lo de la puerta, bajo lo que toca en el cajón (como `PuertaB` del prototipo): «En la puerta»,
 * «Era al recibir y pagó antes» o «No se entregó». Nada si el pedido no se paga al recibir ni
 * volvió sin entregarse.
 */
export function DoorBlock({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const m = (cents: number) => money(cents, cur)
  const drawer = useInDrawer()
  const { payments } = useDeliveryOptions()
  const n = firstName(order.customerName)
  const miss = lastMissOf(order)

  if (isBack(order) && miss) {
    const charge = order.charges.at(-1)
    // Sofi le preguntó si lo quiere otro día: su aviso de «No se entregó», después de anotarlo.
    const asked = order.events.some(
      (e) => e.action === "aviso" && e.detail.tipo === "no_entregado" && e.createdAt >= miss.at,
    )
    return (
      <section
        aria-label="No se entregó"
        className="flex flex-col gap-2 rounded-xl border border-destructive/40 p-3 text-sm"
      >
        <b className="flex items-center gap-2">
          <Undo2 aria-hidden className="size-4 text-destructive" />
          No se entregó: {miss.reason.toLowerCase()}
        </b>
        {miss.said ? (
          <span className="text-muted-foreground">
            {n} dijo: «{miss.said}»
          </span>
        ) : null}
        <dl className="flex flex-col divide-y rounded-lg border">
          <Line label="El producto">
            {order.step === "en_tienda"
              ? "Ya está en la tienda"
              : order.courierName
                ? `Vuelve a la tienda con ${order.courierName}`
                : "Vuelve a la tienda"}
          </Line>
          <Line label="El viaje">{tripWords(charge, cur)}</Line>
          <Line label="Sofi">{asked ? "Le pregunta si lo quiere otro día" : "No se le avisó"}</Line>
        </dl>
        <span className="text-xs text-muted-foreground">
          Si {n} lo quiere otro día, «Pasar a…» con su día; si no, se anula.
          {charge && !charge.waived ? " El cargo del viaje está en el saldo, junto al pedido." : ""}
        </span>
      </section>
    )
  }

  if (order.state === "anulado" || order.state === "entregado") return null

  if (paidBefore(order) && order.balance.dueCents === 0)
    return (
      <p className="flex items-start gap-2 rounded-xl bg-success-soft px-3 py-2.5 text-sm">
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        <span>
          <b>Era al recibir y pagó antes con su link.</b> {order.courierName ?? "Quien lo lleva"} ya
          no cobra en la puerta.
        </span>
      </p>
    )

  if (order.paymentCollection !== "al_recibir" || order.balance.dueCents <= 0) return null
  // Con adelanto, antes de salir paga lo que adelanta con su link; en la puerta, el resto.
  const advance = order.state === "por_pagar" ? order.advanceCents : 0
  const door = Math.max(0, order.balance.dueCents - advance)
  const who = order.courierName ?? "Quien lo lleva"
  const method = payments.find((p) => p.id === order.paymentMethodId)
  const canNote = cashOnDoor(method) && store.permissions.includes("ventas.atender")
  const change = order.change
  return (
    <section
      aria-label="En la puerta"
      className="flex flex-col gap-2 rounded-xl border p-3 text-sm"
    >
      <b className="flex items-center gap-2">
        <Banknote aria-hidden className="size-4 text-primary" />
        En la puerta
      </b>
      <dl className="flex flex-col divide-y rounded-lg border">
        {advance > 0 ? <Line label="Antes de salir, adelanta">{m(advance)}</Line> : null}
        <Line label={`${who} cobra`} strong>
          {m(door)}
        </Line>
        {change ? <Line label={`${n} paga con`}>{m(change.paysWithCents)} en efectivo</Line> : null}
        {change?.changeCents ? (
          <Line label="Lleva vuelto de" strong tone="warning">
            {m(change.changeCents)}
          </Line>
        ) : null}
      </dl>
      {change && change.changeCents === null ? (
        <p className="text-sm text-warning">
          Con {m(change.paysWithCents)} no alcanza: falta cobrar {m(door)}.
        </p>
      ) : null}
      <span className="text-xs text-muted-foreground">
        El día de la entrega, Sofi le recuerda el monto
        {order.linkConnected ? " y le ofrece pagar ya con su link, para no esperar el vuelto" : ""}.
      </span>
      {canNote ? (
        <Button
          variant="outline"
          className="min-h-11 self-start sm:min-h-10"
          onClick={() => drawer.go("paga_con")}
        >
          {order.paysWithCents ? "Cambiar con cuánto paga" : "Anotar con cuánto paga"}
        </Button>
      ) : null}
    </section>
  )
}

/* -------------------------------------------------------------------- con cuánto paga */

/**
 * «Anotar con cuánto paga» (decisión 5): lo dice la clienta después de armar el pedido. Sirve para
 * el vuelto que lleva quien entrega; el servidor lo comprueba con lo que falta cobrar.
 */
export function PaysWith({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const drawer = useInDrawer()
  const due = order.balance.dueCents - (order.state === "por_pagar" ? order.advanceCents : 0)
  const n = firstName(order.customerName)
  const save = useDeliveryAction(order.id, drawer.done)
  const form = useAppForm({
    defaultValues: { amount: order.paysWithCents ? moneyInput(order.paysWithCents, cur) : "" },
    validators: {
      onSubmit: z.object({ amount: z.string() }).superRefine((value, ctx) => {
        const cents = readMoney(value.amount, cur)
        if (!cents)
          ctx.addIssue({
            code: "custom",
            path: ["amount"],
            message: "Escribe con cuánto paga, como 300",
          })
        else if (cents < due)
          ctx.addIssue({
            code: "custom",
            path: ["amount"],
            message: `Tiene que ser al menos ${money(due, cur)}`,
          })
      }),
    },
    onSubmit: async ({ value }) => {
      const cents = readMoney(value.amount, cur) ?? 0
      await save.mutateAsync({
        path: "paga-con",
        body: { paysWithCents: cents },
        done:
          cents > due
            ? `Anotado: lleva vuelto de ${money(cents - due, cur)}`
            : "Anotado: paga justo",
      })
    },
  })
  const surface = useFormSurface(form, { fieldMap: { paysWithCents: "amount" } })
  const amount = readMoney(
    useStore(form.store, (s) => s.values.amount),
    cur,
  )
  return (
    <ActionForm
      {...surface}
      title="¿Con cuánto paga?"
      description={`En efectivo, para el vuelto que lleva ${order.courierName ?? "quien lo entrega"}. En la puerta cobra ${money(due, cur)}.`}
      submitLabel="Guardar"
      secondaryAction={
        order.paysWithCents
          ? {
              label: "Ya no lo dijo",
              disabled: save.isPending,
              onClick: () =>
                save.mutate({
                  path: "paga-con",
                  body: { paysWithCents: null },
                  done: "Quitado: no lleva vuelto",
                }),
            }
          : undefined
      }
    >
      <FieldGroup>
        <form.AppField name="amount">
          {(field) => (
            <field.Control label={`${n} paga con`} className="max-w-52">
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
        {amount && amount > due ? (
          <p className="text-sm" role="status">
            Lleva vuelto de <b className="tabular-nums">{money(amount - due, cur)}</b>.
          </p>
        ) : null}
      </FieldGroup>
    </ActionForm>
  )
}

/* ---------------------------------------------------------------- perdonar el cargo */

/**
 * «Perdonar el cargo» del viaje (dinero): deja de cobrarse, con su motivo escrito, siempre. Lo hace
 * quien confirma pagos (el servidor lo comprueba). No se borra nada: el cargo queda en el pedido con
 * quién lo perdonó, cuándo y por qué.
 */
export function WaiveCharge({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const drawer = useInDrawer()
  const open = waivable(order)
  const save = useDeliveryAction(order.id, drawer.done)
  const form = useAppForm({
    defaultValues: { chargeId: open[0]?.id ?? "", reason: "" },
    validators: {
      onSubmit: z.object({
        chargeId: z.string().min(1, "Elige el cargo"),
        reason: z
          .string()
          .trim()
          .min(3, "Escribe por qué lo perdonas: queda en su historia")
          .max(300, "Máximo 300 caracteres"),
      }),
    },
    onSubmit: async ({ value }) => {
      const charge = open.find((c) => c.id === value.chargeId)
      await save.mutateAsync({
        path: `cargos/${value.chargeId}/perdonar`,
        body: { reason: value.reason.trim() },
        done: `Perdonado: el viaje de ${money(charge?.amountCents ?? 0, cur)} ya no se cobra`,
      })
    },
  })
  const surface = useFormSurface(form)
  const chargeId = useStore(form.store, (s) => s.values.chargeId)
  const chosen = open.find((c) => c.id === chargeId)
  // Si lo que falta cobrar ya no alcanza el cargo, es que ya lo pagó: queda a su favor.
  const paid = chosen ? order.balance.dueCents < chosen.amountCents : false
  return (
    <ActionForm
      {...surface}
      title="Perdonar el cargo del viaje"
      description="Deja de cobrarse. El cargo queda en el pedido, con tu nombre, la hora y tu motivo."
      submitLabel={chosen ? `Perdonar ${money(chosen.amountCents, cur)}` : "Perdonar"}
      submitDisabled={open.length === 0}
    >
      <FieldGroup>
        {open.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay un cargo por perdonar.</p>
        ) : open.length > 1 ? (
          <form.AppField name="chargeId">
            {(field) => (
              <field.Group legend="¿Cuál?">
                {(control) => (
                  <RadioChips
                    aria-label="¿Cuál?"
                    aria-describedby={control.describedBy}
                    invalid={control.invalid}
                    onBlur={control.onBlur}
                    value={field.state.value}
                    onChange={(value) => field.handleChange(value)}
                    options={open.map((c) => ({
                      value: c.id,
                      label: `${money(c.amountCents, cur)} · ${stamp(c.createdAt, store.timeZone)}`,
                    }))}
                  />
                )}
              </field.Group>
            )}
          </form.AppField>
        ) : (
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm">
            El viaje que no se entregó ·{" "}
            <b className="tabular-nums">{money(open[0]!.amountCents, cur)}</b>
            <span className="block text-xs text-muted-foreground">
              Lo dejó {open[0]!.createdByName ?? "alguien del equipo"} ·{" "}
              {stamp(open[0]!.createdAt, store.timeZone)}
            </span>
          </p>
        )}
        {open.length > 0 ? (
          <form.AppField name="reason">
            {(field) => (
              <field.TextField
                label="¿Por qué lo perdonas?"
                description="Queda escrito en su historia. Por ejemplo: «La dirección la anotamos mal»."
                maxLength={300}
                autoFocus
              />
            )}
          </form.AppField>
        ) : null}
        {paid ? (
          <p className="text-sm text-warning" role="status">
            Ya lo pagó: lo pagado de más queda a su favor y se ve en el saldo para devolverlo.
          </p>
        ) : null}
      </FieldGroup>
    </ActionForm>
  )
}

/**
 * La regla de la tienda que no se cumple al anotar o cambiar un pedido que se paga al recibir: avisa
 * y la persona decide (por agencia ni se ofrece).
 */
export function OnDeliveryWarning({ rule }: { rule: string }) {
  return (
    <p
      role="status"
      className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm"
    >
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      <span>
        <b>La regla de la tienda:</b> {rule} Puedes seguir igual: queda en su historia.
      </span>
    </p>
  )
}
