import { cn, FieldGroup } from "@odentia/ui"
import { RadioChips, useAppForm, useFormSurface } from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { CircleAlert } from "lucide-react"
import { type ReactNode, useState } from "react"
import { z } from "zod"
import { MoneyInput } from "../campos"
import { useDeliveryAction } from "../entregas"
import type { OrderDetail } from "../lib/pedidos"
import { money, moneyInput, readMoney } from "../lib/tienda"
import { ReceiptImage } from "../piezas"
import { useStoreContext } from "../tiendas"
import { NOTICE_HELP, NOTICE_LABEL, NoticeText, useNoticePreview } from "./aviso"
import { ActionForm, useInDrawer } from "./cajon"

/**
 * «Ver y confirmar» un Yape o Plin (lienzo de Pedidos, tableros 6 y 9, decisiones 25 y 31): la
 * captura grande al lado de lo que pide el pedido, y se confirma lo que llegó. Si llegó menos, lo
 * que falta queda en el saldo y Sofi se lo cobra a la clienta (con su link o por el mismo medio,
 * como lo diga el servidor). «No coincide» pide su motivo. Es la misma revisión del pedido de
 * siempre (`…/pagos/:id/revision`): la pantalla no calcula el saldo.
 */

const REASONS = ["No llegó a mi cuenta", "Es de otro pedido", "La captura no se lee"] as const
const OTHER = "otro"

export function ConfirmPayment({ order, paymentId }: { order: OrderDetail; paymentId?: string }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const m = (cents: number) => money(cents, cur)
  const drawer = useInDrawer()
  const can = store.permissions.includes("pagos.confirmar")
  const payment =
    order.payments.find((p) => p.id === paymentId && p.status === "por_confirmar") ??
    order.payments.find((p) => p.status === "por_confirmar")
  const [mismatch, setMismatch] = useState(false)
  const first = order.customerName.trim().split(/\s+/)[0] ?? order.customerName
  if (!payment)
    return (
      <p className="text-sm text-muted-foreground">
        No hay pagos por confirmar en este pedido. Lo que ya se revisó está en «El saldo y los
        pagos».
      </p>
    )
  if (!can)
    return (
      <p className="text-sm text-muted-foreground">
        Lo confirma alguien del equipo que puede confirmar pagos, mirando la cuenta de la tienda.
      </p>
    )
  const owed = order.totalCents - order.balance.confirmedCents
  const short = owed - payment.amountCents
  // Lo que se mira antes de decidir: la captura grande junto a lo que pide el pedido.
  const evidence = (
    <>
      <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-start gap-3">
        {payment.hasPhoto ? (
          <ReceiptImage storeId={store.id} orderId={order.id} paymentId={payment.id} size="large" />
        ) : (
          <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
            Llegó sin la imagen de la captura: mira el monto en tu app.
          </p>
        )}
        <fieldset className="flex min-w-0 flex-col gap-2 text-sm">
          <legend className="sr-only">La comparación</legend>
          <span className="text-xs font-medium text-muted-foreground">
            {payment.methodName} · lo anotó {payment.createdByName ?? "alguien del equipo"}
          </span>
          <dl className="flex flex-col divide-y rounded-xl border">
            <div className="flex flex-col px-3 py-2">
              <dt className="text-xs text-muted-foreground">La captura dice</dt>
              <dd className="font-heading text-xl font-bold tabular-nums">
                {m(payment.amountCents)}
              </dd>
            </div>
            <div className="flex flex-col px-3 py-2">
              <dt className="text-xs text-muted-foreground">
                {order.balance.confirmedCents > 0
                  ? `El pedido es ${m(order.totalCents)}; ya pagó`
                  : "El pedido es"}
              </dt>
              <dd className="font-semibold tabular-nums">
                {m(
                  order.balance.confirmedCents > 0
                    ? order.balance.confirmedCents
                    : order.totalCents,
                )}
              </dd>
            </div>
            <div className="flex flex-col px-3 py-2">
              <dt className="text-xs text-muted-foreground">
                {short > 0 ? "Faltarían" : "Coincide"}
              </dt>
              <dd
                className={cn(
                  "font-semibold tabular-nums",
                  short > 0 ? "text-warning" : "text-success",
                )}
              >
                {short > 0 ? m(short) : "Paga todo"}
              </dd>
            </div>
          </dl>
          {short > 0 ? (
            <p className="flex items-start gap-1.5 text-muted-foreground">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                Es una parte del total: después de confirmarlo, faltan {m(short)}.
              </span>
            </p>
          ) : null}
        </fieldset>
      </div>
      <p className="text-sm">
        Abre tu app de {payment.methodName} y mira que entraron <b>{m(payment.amountCents)}</b> de{" "}
        <b>{first}</b>. Solo tú lo puedes ver: {payment.methodName} no le avisa a nadie.
      </p>
      {payment.overIfConfirmedCents > 0 ? (
        <p className="text-sm text-warning">
          Con este pago se cobra {m(payment.overIfConfirmedCents)} más que el total: si lo
          confirmas, queda como pago doble para revisar.
        </p>
      ) : null}
      {order.state === "anulado" ? (
        <p className="text-sm text-warning">
          El pedido está anulado: si lo confirmas, queda anotado para ver si hay que devolverlo.
        </p>
      ) : null}
    </>
  )
  return mismatch ? (
    <Mismatch
      order={order}
      paymentId={payment.id}
      evidence={evidence}
      onBack={() => setMismatch(false)}
    />
  ) : (
    <Confirm
      order={order}
      payment={payment}
      evidence={evidence}
      onMismatch={() => setMismatch(true)}
      onDone={drawer.done}
    />
  )
}

function Confirm({
  order,
  payment,
  evidence,
  onMismatch,
  onDone,
}: {
  order: OrderDetail
  payment: OrderDetail["payments"][number]
  evidence: ReactNode
  onMismatch: () => void
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const cur = store.currency
  const m = (cents: number) => money(cents, cur)
  const first = order.customerName.trim().split(/\s+/)[0] ?? order.customerName
  const action = useDeliveryAction(order.id, onDone)
  const form = useAppForm({
    defaultValues: { received: moneyInput(payment.amountCents, cur), notify: true },
    validators: {
      onSubmit: z
        .object({ received: z.string(), notify: z.boolean() })
        .superRefine((value, ctx) => {
          const cents = readMoney(value.received, cur)
          if (!cents)
            ctx.addIssue({ code: "custom", path: ["received"], message: "Escribe cuánto llegó" })
          else if (cents > payment.amountCents)
            ctx.addIssue({
              code: "custom",
              path: ["received"],
              message: `No puede ser más de lo anotado (${m(payment.amountCents)}): si llegó más, anota otra captura.`,
            })
        }),
    },
    onSubmit: async ({ value }) => {
      const received = readMoney(value.received, cur) ?? payment.amountCents
      const rest = preview.data?.rest
      await action.mutateAsync({
        path: `pagos/${payment.id}/revision`,
        body: {
          decision: "confirmar",
          ...(received < payment.amountCents ? { receivedCents: received } : {}),
          notify: value.notify,
        },
        done:
          rest && value.notify && rest.via !== "saldo"
            ? `Confirmado. Sofi le cobra los ${m(rest.cents)} que faltan.`
            : rest
              ? `Confirmado. Faltan ${m(rest.cents)}: quedan en el saldo.`
              : "Pago confirmado. El pedido sigue solo.",
      })
    },
  })
  const surface = useFormSurface(form, { fieldMap: { receivedCents: "received" } })
  const values = useStore(form.store, (s) => s.values)
  const typed = readMoney(values.received, cur)
  const received = typed && typed <= payment.amountCents ? typed : payment.amountCents
  const preview = useNoticePreview(order.id, {
    tipo: "confirmar",
    paymentId: payment.id,
    receivedCents: received,
  })
  const rest = preview.data?.rest
  const restText = !rest
    ? "Con esto el pedido queda pagado y sigue solo."
    : !values.notify
      ? `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan quedan en el saldo. A ${first} no le llega nada.`
      : rest.via === "link"
        ? `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan quedan en el saldo y Sofi se los cobra con su link.`
        : rest.via === "medio"
          ? `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan quedan en el saldo y Sofi se los pide por ${rest.method}.`
          : `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan quedan en el saldo.`
  return (
    <ActionForm
      {...surface}
      title="Ver y confirmar el pago"
      description={`Pedido ${order.number} · ${order.customerName}`}
      submitLabel={`Confirmar ${m(received)}`}
      secondaryAction={{ label: "No coincide", onClick: onMismatch }}
    >
      {evidence}
      <FieldGroup>
        <form.AppField name="received">
          {(field) => (
            <field.Control label="¿Cuánto llegó?" description={restText}>
              {(control) => (
                <MoneyInput
                  control={control}
                  currency={cur}
                  value={field.state.value}
                  onChange={field.handleChange}
                  className="max-w-44"
                />
              )}
            </field.Control>
          )}
        </form.AppField>
        <div className="flex flex-col gap-2 rounded-xl border p-3">
          <form.AppField name="notify">
            {(field) => <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />}
          </form.AppField>
          <NoticeText on={values.notify} text={preview.data?.text} loading={preview.isFetching} />
        </div>
      </FieldGroup>
    </ActionForm>
  )
}

/** «No coincide»: con su motivo, y el aviso a la clienta si se marca. */
function Mismatch({
  order,
  paymentId,
  evidence,
  onBack,
}: {
  order: OrderDetail
  paymentId: string
  evidence: ReactNode
  onBack: () => void
}) {
  const drawer = useInDrawer()
  const action = useDeliveryAction(order.id, drawer.done)
  const reasonOf = (value: { choice: string; other: string }) =>
    value.choice === OTHER ? value.other.trim() : value.choice
  const form = useAppForm({
    defaultValues: { choice: "", other: "", notify: true },
    validators: {
      onSubmit: z
        .object({ choice: z.string(), other: z.string(), notify: z.boolean() })
        .superRefine((value, ctx) => {
          if (!value.choice)
            ctx.addIssue({ code: "custom", path: ["choice"], message: "Elige por qué no coincide" })
          else if (reasonOf(value).length < 3)
            ctx.addIssue({
              code: "custom",
              path: ["other"],
              message: "Escribe el motivo, con al menos 3 letras",
            })
        }),
    },
    onSubmit: async ({ value }) => {
      await action.mutateAsync({
        path: `pagos/${paymentId}/revision`,
        body: { decision: "no_coincide", reason: reasonOf(value), notify: value.notify },
        done: "Quedó como «no coincide», con tu motivo.",
      })
    },
  })
  const surface = useFormSurface(form, { fieldMap: { reason: "other" } })
  const values = useStore(form.store, (s) => s.values)
  const preview = useNoticePreview(order.id, { tipo: "no_coincide", paymentId })
  return (
    <ActionForm
      {...surface}
      title="No coincide"
      description="La captura queda guardada con tu motivo. Si el pedido esperaba este pago, vuelve a «Por pagar» y lo separado sigue separado un día más."
      submitLabel="Guardar: no coincide"
      secondaryAction={{ label: "Volver a confirmar", onClick: onBack }}
    >
      {evidence}
      <FieldGroup>
        <form.AppField name="choice">
          {(field) => (
            <field.Group legend="¿Por qué no coincide?">
              {(control) => (
                <RadioChips
                  aria-label="¿Por qué no coincide?"
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
                  value={field.state.value || null}
                  onChange={(choice) => field.handleChange(choice)}
                  options={[
                    ...REASONS.map((reason) => ({ value: reason, label: reason })),
                    { value: OTHER, label: "Otro motivo" },
                  ]}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        {values.choice === OTHER ? (
          <form.AppField name="other">
            {(field) => <field.TextField label="Escribe el motivo" maxLength={300} autoFocus />}
          </form.AppField>
        ) : null}
        <div className="flex flex-col gap-2 rounded-xl border p-3">
          <form.AppField name="notify">
            {(field) => <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />}
          </form.AppField>
          <NoticeText on={values.notify} text={preview.data?.text} loading={preview.isFetching} />
        </div>
      </FieldGroup>
    </ActionForm>
  )
}
