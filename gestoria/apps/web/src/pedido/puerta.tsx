import { Button, FieldGroup } from "@odentia/ui"
import { RadioChips, useAppForm, useFormSurface } from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { Banknote, Camera, Check, Repeat2, TriangleAlert, Undo2 } from "lucide-react"
import { z } from "zod"
import { MoneyInput } from "../campos"
import { useDeliveryAction } from "../entregas"
import { firstName } from "../lib/inicio"
import {
  isBack,
  lastMissOf,
  type OrderDetail,
  paidBefore,
  tripText,
  waivable,
} from "../lib/pedidos"
import { money, moneyInput, readMoney } from "../lib/tienda"
import { FactList, FactRow } from "../piezas"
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

/**
 * Un recojo (lienzo de Despachos, decisión 17): el viaje de una devolución o de un cambio, con qué
 * se recoge, por qué, lo que hace quien lo lleva en la puerta y, si es un cambio, lo que lleva en el
 * mismo viaje. Nada si el pedido no recoge nada o ya volvió.
 */
export function PickupBlock({ order }: { order: OrderDetail }) {
  if (
    !order.exchangeOf ||
    order.deliveryType !== "DeliveryModeOwnFleet" ||
    order.returns.length === 0 ||
    order.returns.every((r) => r.returnedAt) ||
    order.state === "anulado" ||
    order.state === "entregado" ||
    order.returnStage === "recogido"
  )
    return null
  const withCase = order.cases.length > 0
  const devolution = order.cases[0]?.kind === "devolucion"
  const name = (line: { productName: string; variantName: string; quantity: number }) =>
    `${line.productName}${line.variantName === "Única" ? "" : ` · ${line.variantName}`}${line.quantity > 1 ? ` × ${line.quantity}` : ""}`
  const carries = order.lines.filter((line) => !line.gift)
  const who = order.courierName ?? "Quien lo lleva"
  const reason = order.returns.find((r) => r.reason)?.reason ?? null
  return (
    <section aria-label="El recojo" className="flex flex-col gap-2 rounded-xl border p-3 text-sm">
      <b className="flex items-center gap-2">
        <Repeat2 aria-hidden className="size-4 text-primary" />
        {devolution ? `La devolución: ${who} la recoge` : "El cambio: lleva uno y recoge otro"}
      </b>
      {/* Con su caso, qué vuelve y por qué ya lo dice el caso, arriba. */}
      {withCase && (devolution || carries.length === 0) ? null : (
        <FactList>
          {withCase ? null : (
            <FactRow label="Se recoge">{order.returns.map(name).join(", ")}</FactRow>
          )}
          {!withCase && reason ? <FactRow label="Por qué">«{reason}»</FactRow> : null}
          {!devolution && carries.length ? (
            <FactRow label="Lleva">{carries.map(name).join(", ")}</FactRow>
          ) : null}
        </FactList>
      )}
      <p className="flex items-start gap-2 text-muted-foreground">
        <Camera aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          <b className="text-foreground">En la puerta:</b> revisa cómo está, le toma una foto y lo
          trae a la tienda.
        </span>
      </p>
    </section>
  )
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
  const n = firstName(order.customerName)
  const miss = lastMissOf(order)

  if (isBack(order) && miss) {
    const charge = miss.charge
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
        <FactList>
          <FactRow label="El producto">
            {order.step === "en_tienda"
              ? "Ya está en la tienda"
              : order.courierName
                ? `Vuelve a la tienda con ${order.courierName}`
                : "Vuelve a la tienda"}
          </FactRow>
          <FactRow label="El viaje">
            {charge?.waived
              ? `${m(charge.amountCents)} perdonado`
              : tripText(charge?.amountCents ?? 0, cur)}
          </FactRow>
          <FactRow label="Sofi">
            {miss.notice === "enviado"
              ? "Le preguntó si lo quiere otro día"
              : miss.notice === "escrito"
                ? "Su pregunta quedó escrita, sin enviar"
                : "No se le avisó"}
          </FactRow>
        </FactList>
        <span className="text-xs text-muted-foreground">
          Si {n} lo quiere otro día, «Pasar a…» con su día; si no, se anula.
          {charge && !charge.waived ? " El cargo del viaje está en el saldo, junto al pedido." : ""}
        </span>
      </section>
    )
  }

  if (order.state === "anulado" || order.state === "entregado") return null

  if (paidBefore(order))
    return (
      <p className="flex items-start gap-2 rounded-xl bg-success-soft px-3 py-2.5 text-sm">
        <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        <span>
          <b>Era al recibir y pagó antes con su link.</b> {order.courierName ?? "Quien lo lleva"} ya
          no cobra en la puerta.
        </span>
      </p>
    )

  if (!order.door || order.door.cents <= 0) return null
  // Con adelanto, antes de salir paga lo que adelanta con su link; en la puerta, el resto.
  const advance = order.state === "por_pagar" ? order.advanceCents : 0
  const door = order.door.cents
  const who = order.courierName ?? "Quien lo lleva"
  const canNote = order.door.cash && store.permissions.includes("ventas.atender")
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
      <FactList>
        {advance > 0 ? <FactRow label="Antes de salir, adelanta">{m(advance)}</FactRow> : null}
        <FactRow label={`${who} cobra`} strong>
          {m(door)}
        </FactRow>
        {change ? (
          <FactRow label={`${n} paga con`}>{m(change.paysWithCents)} en efectivo</FactRow>
        ) : null}
        {change?.changeCents ? (
          <FactRow label="Lleva vuelto de" strong tone="warning">
            {m(change.changeCents)}
          </FactRow>
        ) : null}
      </FactList>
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
  const due = order.door?.cents ?? 0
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
        path: "pays-with",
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
                  path: "pays-with",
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
export function WaiveCharge({ order, chargeId }: { order: OrderDetail; chargeId?: string }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const drawer = useInDrawer()
  const open = waivable(order)
  const save = useDeliveryAction(order.id, drawer.done)
  const form = useAppForm({
    // El del renglón que se tocó; si no, el primero que se puede perdonar.
    defaultValues: {
      chargeId: open.find((c) => c.id === chargeId)?.id ?? open[0]?.id ?? "",
      reason: "",
    },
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
        path: `charges/${value.chargeId}/waive`,
        body: { reason: value.reason.trim() },
        done: `Perdonado: el viaje de ${money(charge?.amountCents ?? 0, cur)} ya no se cobra`,
      })
    },
  })
  const surface = useFormSurface(form)
  const picked = useStore(form.store, (s) => s.values.chargeId)
  const chosen = open.find((c) => c.id === picked)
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
