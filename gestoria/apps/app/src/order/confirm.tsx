import { Button, cn, FieldGroup, toast } from "@shared/ui"
import { RadioChips, submitForm, useAppForm, useFormSurface } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { CircleAlert, PencilLine } from "lucide-react"
import { useId, useRef, useState } from "react"
import { z } from "zod"
import { useDeliveryAction } from "../deliveries"
import { MoneyInput } from "../fields"
import { ApiError, api } from "../lib/api"
import type { OrderDetail } from "../lib/orders"
import { money, moneyInput, readMoney } from "../lib/store"
import { ReceiptCheckNote, ReceiptImage } from "../parts"
import { useStoreContext } from "../stores"
import { ActionForm, ORDER_KEY, useInDrawer } from "./drawer"
import { NoticeField, type NoticePreview, useNoticePreview } from "./notice"

/**
 * «Ver y confirmar» un Yape o Plin (lienzo de Pedidos, tableros 6 y 9, decisiones 25 y 31): la
 * captura grande al lado de lo que pide el pedido, con lo que dijo su lectura (la captura
 * revisada), y se confirma lo que llegó. Si no alcanza, lo que falta queda en el saldo y Sofi deja
 * el aviso para cobrárselo a la clienta (con su link o por el mismo medio); en un pedido que se paga
 * al recibir, se cobra al entregar. «No coincide» pide su motivo; «Corregir lo anotado» arregla el
 * monto o la operación que se tecleó mal, sin revisarlo. Es la misma revisión del pedido de siempre
 * (`…/payments/:id/review`), y lo que dice antes de confirmar sale de esa misma revisión, corrida
 * sin guardar (`…/notice-preview`): la pantalla no calcula el saldo.
 */

const REASONS = ["No llegó a mi cuenta", "Es de otro pedido", "La captura no se lee"] as const
const OTHER = "otro"
/** El monto que el servidor rechaza se dice en «¿Cuánto llegó?». */
const SERVER_FIELDS = { fieldMap: { receivedCents: "received" } }

type Payment = OrderDetail["payments"][number]

export function ConfirmPayment({ order, paymentId }: { order: OrderDetail; paymentId?: string }) {
  const { store } = useStoreContext()
  const can = store.permissions.includes("payments.confirm")
  const payment =
    order.payments.find((p) => p.id === paymentId && p.status === "to_confirm") ??
    order.payments.find((p) => p.status === "to_confirm")
  const [mode, setMode] = useState<"confirm" | "mismatch" | "corregir">("confirm")
  // Al pasar de «Confirmar» a «No coincide» o «Corregir» (o volver), el foco va al título de lo nuevo.
  const [toggled, setToggled] = useState(false)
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
  const swap = (next: typeof mode) => {
    setToggled(true)
    setMode(next)
  }
  const back = () => swap("confirm")
  return mode === "mismatch" ? (
    <Mismatch order={order} payment={payment} focusTitle={toggled} onBack={back} />
  ) : mode === "corregir" ? (
    <Correct order={order} payment={payment} onBack={back} />
  ) : (
    <Confirm
      order={order}
      payment={payment}
      focusTitle={toggled}
      onMismatch={() => swap("mismatch")}
      onCorrect={() => swap("corregir")}
    />
  )
}

/**
 * Lo que se mira antes de decidir: la captura grande y, al lado, lo que dice, lo que pide el pedido
 * y, con lo que se escribió en «¿Cuánto llegó?», lo que faltaría (del servidor).
 */
function Evidence({
  order,
  payment,
  after,
  checkId,
  onCorrect,
}: {
  order: OrderDetail
  payment: Payment
  /** Cómo quedaría al confirmar (la vista previa); null en «No coincide»; undefined mientras llega. */
  after: NoticePreview | null | undefined
  /** El id de lo que dijo la lectura de la captura, para el botón que confirma. */
  checkId?: string
  /** «Corregir lo anotado» (solo una captura): el monto o la operación que se tecleó mal. */
  onCorrect?: () => void
}) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, order.currency)
  const first = order.customerName.trim().split(/\s+/)[0] ?? order.customerName
  const byLink = payment.kind === "link"
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] items-start gap-3">
        {payment.hasPhoto ? (
          <ReceiptImage storeId={store.id} orderId={order.id} paymentId={payment.id} size="large" />
        ) : (
          <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
            {byLink
              ? "Llegó por el pago en línea: lo que dice es lo que mandó la pasarela."
              : "Llegó sin la imagen de la captura: mira el monto en tu app."}
          </p>
        )}
        <fieldset className="flex min-w-0 flex-col gap-2 text-sm">
          <legend className="sr-only">La comparación</legend>
          <span className="text-xs font-medium text-muted-foreground">
            {payment.methodName} ·{" "}
            {byLink ? "en línea" : `lo anotó ${payment.createdByName ?? "alguien del equipo"}`}
          </span>
          {payment.holder && !byLink ? (
            <span className="text-xs text-muted-foreground">
              A nombre de <span className="font-medium text-foreground">{payment.holder}</span>
            </span>
          ) : null}
          <dl className="flex flex-col divide-y rounded-xl border">
            <div className="flex flex-col px-3 py-2">
              <dt className="text-xs text-muted-foreground">
                {byLink ? "El link dice" : "La captura dice"}
              </dt>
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
            {after === null ? null : (
              <div className="flex flex-col px-3 py-2">
                <dt className="text-xs text-muted-foreground">
                  {after?.rest ? "Faltarían" : after?.paid ? "Coincide" : "Al confirmar"}
                </dt>
                <dd
                  className={cn(
                    "font-semibold tabular-nums",
                    after?.rest ? "text-warning" : after?.paid ? "text-success" : "",
                  )}
                >
                  {after === undefined
                    ? "Calculando…"
                    : after.rest
                      ? m(after.rest.cents)
                      : after.paid
                        ? "Paga todo"
                        : after.pendingCents > 0
                          ? `Queda otra por confirmar: ${m(after.pendingCents)}`
                          : "Nada por cobrar"}
                </dd>
              </div>
            )}
          </dl>
          {after?.rest ? (
            <p className="flex items-start gap-1.5 text-muted-foreground">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                Es una parte del total: después de confirmarlo, faltan {m(after.rest.cents)}.
              </span>
            </p>
          ) : null}
          {onCorrect && payment.kind === "proof" ? (
            <Button variant="ghost" size="sm" className="self-start" onClick={onCorrect}>
              <PencilLine aria-hidden />
              Corregir lo anotado
            </Button>
          ) : null}
        </fieldset>
      </div>
      {checkId ? (
        <ReceiptCheckNote id={checkId} payment={payment} currency={order.currency} />
      ) : null}
      <p className="text-sm">
        {byLink ? (
          <>
            Mira en la pasarela que entraron <b>{m(payment.amountCents)}</b> de <b>{first}</b>.
          </>
        ) : (
          <>
            Abre tu app de {payment.methodName} y mira que entraron <b>{m(payment.amountCents)}</b>{" "}
            de <b>{first}</b>. Solo tú lo puedes ver: {payment.methodName} no le avisa a nadie.
          </>
        )}
      </p>
      {payment.overIfConfirmedCents > 0 ? (
        <p className="text-sm text-warning">
          Con este pago se cobra {m(payment.overIfConfirmedCents)} más que el total: si lo
          confirmas, queda como pago doble para revisar.
        </p>
      ) : null}
      {order.state === "cancelled" ? (
        <p className="text-sm text-warning">
          El pedido está anulado: si lo confirmas, queda anotado para ver si hay que devolverlo.
        </p>
      ) : null}
    </>
  )
}

function Confirm({
  order,
  payment,
  focusTitle,
  onMismatch,
  onCorrect,
}: {
  order: OrderDetail
  payment: Payment
  focusTitle: boolean
  onMismatch: () => void
  onCorrect: () => void
}) {
  const checkId = useId()
  const { store } = useStoreContext()
  const cur = order.currency
  const m = (cents: number) => money(cents, cur)
  const drawer = useInDrawer()
  const first = order.customerName.trim().split(/\s+/)[0] ?? order.customerName
  // Lo que llegó por el link lo dice el link: se confirma o no coincide, sin «¿Cuánto llegó?».
  const byLink = payment.kind === "link"
  const action = useDeliveryAction(order.id)
  // La captura ya se usó en otro pedido: el servidor lo dice y pide un segundo sí (`confirmRepeated`).
  const [repeated, setRepeated] = useState<string | null>(null)
  const askedAgain = useRef(false)
  // D15: un pago que llegó a un pedido de relámpago vencido se acepta a ese precio o se devuelve.
  const expired = order.flashExpired
  const giveBack = useRef(false)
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
      const returning = giveBack.current
      giveBack.current = false
      let saved: Awaited<ReturnType<typeof action.mutateAsync>>
      try {
        saved = await action.mutateAsync({
          path: `payments/${payment.id}/review`,
          body: {
            decision: "confirm",
            ...(received < payment.amountCents ? { receivedCents: received } : {}),
            notify: value.notify,
            ...(askedAgain.current ? { confirmRepeated: true } : {}),
            ...(expired && !returning ? { acceptExpired: true } : {}),
          },
        })
      } catch (error) {
        if (error instanceof ApiError && error.code === "REPEATED_RECEIPT") {
          askedAgain.current = true
          setRepeated(error.message)
          return
        }
        throw error
      }
      // Lo que se dice al terminar sale de lo que guardó el servidor, no de la vista previa.
      const { balance, events } = saved.order
      const asked = events.some(
        (e) =>
          e.action === "payment_confirmed" &&
          e.detail.paymentId === payment.id &&
          e.detail.collectRest,
      )
      toast.success(
        balance.dueCents > 0
          ? asked
            ? `Confirmado. Los ${m(balance.dueCents)} que faltan quedan en el saldo, con el aviso de Sofi para cobrarlos.`
            : order.paymentCollection === "on_delivery"
              ? `Confirmado. Faltan ${m(balance.dueCents)}: se cobran al entregar.`
              : `Confirmado. Faltan ${m(balance.dueCents)}: quedan en el saldo.`
          : balance.paid
            ? "Pago confirmado. El pedido sigue solo."
            : "Pago confirmado.",
      )
      drawer.done()
    },
  })
  const surface = useFormSurface(form, SERVER_FIELDS)
  const values = useStore(form.store, (s) => s.values)
  const typed = readMoney(values.received, cur)
  const received = typed && typed <= payment.amountCents ? typed : payment.amountCents
  const preview = useNoticePreview(
    { order: order.id },
    {
      type: "confirm",
      paymentId: payment.id,
      receivedCents: received,
    },
  )
  // Mientras llega la respuesta de lo último escrito, no se dice nada de lo que pasaría.
  const after = preview.data && !preview.isPlaceholderData ? preview.data : undefined
  const rest = after?.rest
  const restText = !after
    ? "Se confirma lo que llegó."
    : !rest
      ? after.paid
        ? "Con esto el pedido queda pagado y sigue solo."
        : "Se confirma lo que llegó."
      : !values.notify
        ? `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan quedan en el saldo. A ${first} no le llega nada.`
        : rest.via === "link"
          ? `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan quedan en el saldo y Sofi deja el aviso para cobrárselos en línea.`
          : rest.via === "method"
            ? `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan quedan en el saldo y Sofi deja el aviso para pedírselos por ${rest.method}.`
            : rest.via === "on_delivery"
              ? `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan se cobran al entregar.`
              : `Se confirma lo que llegó. Los ${m(rest.cents)} que faltan quedan en el saldo.`
  return (
    <ActionForm
      {...surface}
      title="Ver y confirmar el pago"
      description={`Pedido ${order.number} · ${order.customerName}`}
      submitLabel={
        repeated
          ? "Sí llegó, confirmar de nuevo"
          : expired
            ? `Aceptarlo a ese precio · ${m(received)}`
            : `Confirmar ${m(received)}`
      }
      error={repeated ?? surface.error}
      secondaryAction={
        expired
          ? {
              label: "Devolver",
              onClick: () => {
                giveBack.current = true
                // Con `submitForm` lo que rechaza el servidor llega a su campo o junto a los botones.
                // Si no llegó a enviarse (un monto que falta), el siguiente envío no es una devolución.
                void submitForm(form, SERVER_FIELDS).finally(() => {
                  giveBack.current = false
                })
              },
            }
          : { label: "No coincide", onClick: onMismatch }
      }
      focusTitle={focusTitle}
    >
      {expired ? (
        <p className="text-sm text-warning">
          {first} pagó cuando el pedido ya había vencido. «Aceptarlo a ese precio» lo revive si hay
          stock; «Devolver» deja el dinero anotado para devolverlo. No se cobra la diferencia ni se
          acepta solo.
          {order.flashOver
            ? ` De «${order.flashOver.name}» ${
                order.flashOver.left === 0
                  ? "ya no queda ninguna"
                  : order.flashOver.left === 1
                    ? "queda 1"
                    : `quedan ${order.flashOver.left}`
              } y este pedido lleva ${order.flashOver.units}: aceptarlo pasa del tope. Lo decides tú.`
            : ""}
        </p>
      ) : null}
      <Evidence
        order={order}
        payment={payment}
        after={after}
        checkId={checkId}
        onCorrect={onCorrect}
      />
      <FieldGroup>
        {byLink ? null : (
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
        )}
        <form.AppField name="notify">
          {(field) => <NoticeField field={field} preview={preview} />}
        </form.AppField>
      </FieldGroup>
    </ActionForm>
  )
}

/** «No coincide»: con su motivo, y el aviso a la clienta si se marca. */
function Mismatch({
  order,
  payment,
  focusTitle,
  onBack,
}: {
  order: OrderDetail
  payment: Payment
  focusTitle: boolean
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
        path: `payments/${payment.id}/review`,
        body: { decision: "mismatch", reason: reasonOf(value), notify: value.notify },
        done: "Quedó como «no coincide», con tu motivo.",
      })
    },
  })
  const surface = useFormSurface(form, { fieldMap: { reason: "other" } })
  const values = useStore(form.store, (s) => s.values)
  const preview = useNoticePreview({ order: order.id }, { type: "mismatch", paymentId: payment.id })
  return (
    <ActionForm
      {...surface}
      title="No coincide"
      description="La captura queda guardada con tu motivo. Si el pedido esperaba este pago, vuelve a «Por pagar» y lo separado sigue separado un día más."
      submitLabel="Guardar: no coincide"
      secondaryAction={{ label: "Volver a confirmar", onClick: onBack }}
      focusTitle={focusTitle}
    >
      <Evidence order={order} payment={payment} after={null} />
      <FieldGroup>
        <form.AppField name="choice">
          {(field) => (
            <field.Group legend="¿Por qué no coincide?">
              {(control) => (
                <RadioChips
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
        <form.AppField name="notify">
          {(field) => <NoticeField field={field} preview={preview} />}
        </form.AppField>
      </FieldGroup>
    </ActionForm>
  )
}

/**
 * «Corregir lo anotado» (la captura revisada): el monto o el número de operación que se tecleó mal.
 * El pago sigue por confirmar, sin «No coincide» y sin avisarle a la clienta; queda en la historia
 * con lo de antes. Guardado, vuelve a «Ver y confirmar» con lo corregido.
 */
function Correct({
  order,
  payment,
  onBack,
}: {
  order: OrderDetail
  payment: Payment
  onBack: () => void
}) {
  const { store } = useStoreContext()
  const cur = order.currency
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (sent: { amountCents: number; operation: string }) =>
      api<{ order: OrderDetail }>(
        `/api/stores/${store.id}/orders/${order.id}/payments/${payment.id}/correct`,
        { method: "POST", body: sent },
      ),
    onSuccess: async (data) => {
      queryClient.setQueryData(ORDER_KEY(store.id, order.id), data.order)
      await queryClient.invalidateQueries({ queryKey: ["pedidos", store.id] })
      toast.success("Corregido: el pago sigue por confirmar")
      onBack()
    },
  })
  const form = useAppForm({
    defaultValues: {
      amount: moneyInput(payment.amountCents, cur),
      operation: payment.operation ?? "",
    },
    validators: {
      onSubmit: z.object({
        amount: z
          .string()
          .refine(
            (text) => Boolean(readMoney(text, cur)),
            "Escribe el monto que se ve en la captura",
          ),
        operation: z.string(),
      }),
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        amountCents: readMoney(value.amount, cur) ?? 0,
        operation: value.operation.trim(),
      })
    },
  })
  const surface = useFormSurface(form, { fieldMap: { amountCents: "amount" } })
  return (
    <ActionForm
      {...surface}
      title="Corregir lo anotado"
      description="Arregla lo que se tecleó mal. El pago sigue por confirmar y a la clienta no le llega ningún aviso."
      submitLabel="Guardar"
      secondaryAction={{ label: "Volver a confirmar", onClick: onBack }}
      focusTitle
    >
      <FieldGroup>
        {payment.hasPhoto ? (
          <ReceiptImage storeId={store.id} orderId={order.id} paymentId={payment.id} size="large" />
        ) : null}
        <form.AppField name="amount">
          {(field) => (
            <field.Control
              label="Monto"
              description={`Anotado: ${money(payment.amountCents, cur)}. Escribe el que se ve en la captura.`}
            >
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
        <form.AppField name="operation">
          {(field) => <field.TextField label="Número de operación (opcional)" maxLength={60} />}
        </form.AppField>
      </FieldGroup>
    </ActionForm>
  )
}
