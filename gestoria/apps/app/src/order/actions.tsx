import { Button, FieldGroup, Input, toast } from "@odentia/ui"
import { LoadingState, RadioChips, useAppForm, useFormSurface } from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Copy } from "lucide-react"
import { z } from "zod"
import {
  DeliveryStepForm,
  refreshOrderViews,
  useDeliveryAction,
  usePaymentMethodsFor,
} from "../deliveries"
import { MoneyInput } from "../fields"
import { api } from "../lib/api"
import type { OrderAction } from "../lib/my-turn"
import type { OrderDetail } from "../lib/orders"
import { money, moneyInput, readMoney } from "../lib/store"
import { NewOrderSheet } from "../orders"
import { ImageFileField, Photo, ReceiptImage, shrinkPhoto } from "../parts"
import { useStoreContext } from "../stores"
import { ConfirmPayment } from "./confirm"
import { PaysWith, WaiveCharge } from "./door"
import { ActionButtons, ActionForm, type Destination, useInDrawer } from "./drawer"
import { Invoice, InvoiceDrop, InvoiceRequest } from "./invoice"
import { NOTICE_HELP, NOTICE_LABEL, NoticeField } from "./notice"
import { CaseAction, RequestCase } from "./return-case"
import { TopicPanel } from "./topic"

/**
 * Lo que toca, a la derecha del cajón (lienzo de Pedidos, decisiones 13, 30 y 31): cada acción con
 * su imagen grande y sus botones, y la operación de siempre del pedido en el servidor. Lo de la
 * entrega (salió, entregado, no se entregó, pasar a otro día, repartidor, agencia, avisar) es el
 * mismo formulario de Despachos (`entregas.tsx`).
 */
export function ActionPanel({
  order,
  action,
  paymentId,
  destination,
  caseId,
  topicId,
  chargeId,
}: {
  order: OrderDetail
  action: OrderAction
  paymentId?: string
  /** Soltada en Despachos: «Pasar a…» ya lleno con adónde se soltó. */
  destination?: Destination
  /** El cambio o la devolución de la acción (`?case=`). */
  caseId?: string
  /** El reclamo (`?topic=`). */
  topicId?: string
  /** El cargo del viaje que se perdona (`?charge=`). */
  chargeId?: string
}) {
  const drawer = useInDrawer()
  switch (action) {
    case "confirm":
      return <ConfirmPayment order={order} paymentId={paymentId} />
    case "pack":
      return <Pack order={order} />
    case "courier":
      return (
        <DeliveryStepForm
          target={order}
          step={order.toDo?.kind === "courier" ? "elegir" : "courier"}
          onClose={drawer.done}
        />
      )
    case "reschedule":
      return (
        <DeliveryStepForm
          target={order}
          step="reschedule"
          onClose={drawer.done}
          destination={destination}
          // Quedó en un feriado: el primer día que reparte, ya propuesto (del servidor).
          proposedDay={order.toDo?.kind === "holiday" ? order.toDo.openDay : undefined}
        />
      )
    case "shipped":
    case "shipping":
    case "delivered":
    case "not_delivered":
    case "notify":
      return <DeliveryStepForm target={order} step={action} onClose={drawer.done} />
    case "change":
      return <Change order={order} />
    case "cancel":
      return <Cancel order={order} />
    case "undo":
      return <Undo order={order} paymentId={paymentId} />
    case "proof":
      return <Receipt order={order} />
    case "link":
      return <PaymentLink order={order} />
    case "pays_with":
      return <PaysWith order={order} />
    case "waive":
      return <WaiveCharge order={order} chargeId={chargeId} />
    case "request_return":
      return <RequestCase order={order} />
    case "approve":
    case "decide":
    case "receive":
    case "review":
    case "refund":
      return caseId ? (
        <CaseAction order={order} caseId={caseId} action={action} />
      ) : (
        <Gone text="Ese cambio o devolución ya no está. Cierra y vuelve a abrir el pedido." />
      )
    case "money_refund":
      return <RefundOrder order={order} />
    case "settle_card":
      return <SettleCard order={order} />
    case "invoice":
      return <Invoice order={order} />
    case "invoice_request":
      return <InvoiceRequest order={order} />
    case "invoice_drop":
      return <InvoiceDrop order={order} />
    case "topic":
      return topicId ? (
        <TopicPanel topicId={topicId} />
      ) : (
        <Gone text="Ese reclamo ya no está. Cierra y vuelve a abrir el pedido." />
      )
  }
}

/** Lo que se abrió ya no está (otro lo resolvió, o la dirección quedó vieja). */
function Gone({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>
}

/* ------------------------------------------------------------------------------ empacar */

/** Con quién sale, para «Listo: se lo di a…». */
function handedTo(order: OrderDetail): string {
  if (order.deliveryType === "OnSitePickup") return "Listo: lo dejé para que lo recoja"
  if (order.deliveryType === "ParcelService") return `Listo para ${order.agency ?? "la agencia"}`
  return order.courierName
    ? `Listo: se lo di a ${order.courierName}`
    : "Listo: se lo di al repartidor"
}

/**
 * «Empacar» (decisión 30): lo que va en el paquete, con la foto de cada producto, y «Listo: se lo di
 * a Kevin». El aviso trae «Deshacer», por si se confirmó antes de tiempo.
 */
function Pack({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  const undo = useDeliveryAction(order.id)
  const pack = useDeliveryAction(order.id, () => {
    toast.success(
      order.deliveryType === "DeliveryModeOwnFleet" && order.courierName
        ? `Listo: lo tiene ${order.courierName}. Sigue solo.`
        : `Pedido ${order.number} empacado.`,
      {
        action: {
          label: "Deshacer",
          onClick: () =>
            undo.mutate({ path: "packed/undo", done: "Deshecho: vuelve a «Preparando»" }),
        },
      },
    )
    drawer.done()
  })
  const lines = order.lines.filter((line) => !line.gift || order.lines.length === 1)
  const units = order.lines.reduce((n, line) => n + line.quantity, 0)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-heading text-base font-semibold">Va en el paquete</h3>
        <p className="text-sm text-muted-foreground">
          {units} {units === 1 ? "producto" : "productos"}. Míralos antes de cerrar la caja.
        </p>
      </div>
      <ul className={lines.length > 1 ? "grid grid-cols-2 gap-3" : "grid grid-cols-1 gap-3"}>
        {order.lines.map((line) => (
          <li key={line.id} className="flex flex-col gap-1.5">
            <Photo
              storeId={store.id}
              photoId={line.photoId}
              alt={`${line.productName} · ${line.variantName}`}
              className={
                lines.length > 1
                  ? "aspect-square w-full rounded-xl"
                  : "aspect-[4/3] w-full rounded-xl"
              }
            />
            <span className="text-sm">
              <b className="block font-medium">{line.productName}</b>
              <span className="text-muted-foreground">
                {line.variantName === "Única" ? "" : `${line.variantName} · `}× {line.quantity}
                {line.gift ? " · regalo" : ""}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {order.balance.dueCents > 0 && order.paymentCollection === "on_delivery" ? (
        <p className="text-sm text-muted-foreground">
          {order.courierName ?? "Quien lo lleva"} cobra{" "}
          {money(order.balance.dueCents, order.currency)} en la puerta.
        </p>
      ) : null}
      {pack.isError ? (
        <p role="alert" className="text-sm text-danger">
          {pack.error.message}
        </p>
      ) : null}
      <ActionButtons>
        {drawer.back ? (
          <Button type="button" variant="outline" onClick={drawer.back}>
            Volver
          </Button>
        ) : null}
        <Button
          type="button"
          className="basis-40 grow-[2]"
          disabled={pack.isPending}
          aria-busy={pack.isPending}
          onClick={() => pack.mutate({ path: "packed" })}
        >
          {handedTo(order)}
        </Button>
      </ActionButtons>
    </div>
  )
}

/* ---------------------------------------------------------------- cambiar el pedido */

/**
 * «Cambiar el pedido»: el formulario de siempre (productos, entrega, día), que se abre encima del
 * cajón. Al cerrarlo, el cajón vuelve a lo que toca.
 */
function Change({ order }: { order: OrderDetail }) {
  const drawer = useInDrawer()
  const close = () => (drawer.back ? drawer.back() : drawer.done())
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Cambia los productos, la entrega o el día del pedido {order.number}: es el mismo pedido, con
        su número y sus pagos.
      </p>
      <NewOrderSheet editing={order} onClose={close} onCreated={drawer.done} />
    </>
  )
}

/* ------------------------------------------------------------------------- un motivo */

const reasonSchema = z.object({
  reason: z.string().trim().min(3, "Escribe el motivo, con al menos 3 letras"),
})

/** Lo que dice `POST …/cancel/preview`: lo pagado, lo que se queda la tienda y lo que se devuelve. */
interface CancelPreview {
  paidCents: number
  keptCents: number
  ruleKeptCents: number
  refundCents: number
  rule: string | null
  refundingCents: number
  /** Lo que diría el aviso a la clienta. */
  notice: string
}

/**
 * «Anular…» con su motivo escrito. Con dinero pagado, dice lo que pasaría con él antes de confirmar
 * (la vista previa del servidor, `…/cancel/preview`): lo que la tienda se queda por su regla del
 * adelanto, lo que falta devolver y el aviso a la clienta. La pantalla no calcula nada.
 */
function Cancel({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = order.currency
  const drawer = useInDrawer()
  const action = useDeliveryAction(order.id, drawer.done)
  // El medio con que se devuelve, el mismo que elige «Anotar la devolución».
  const { methods, proposed, isPending: methodsPending } = usePaymentMethodsFor(order, "refund")
  const form = useAppForm({
    defaultValues: {
      reason: "",
      refundAll: false,
      how: "later" as "done" | "later",
      methodId: "",
      notify: true,
    },
    validators: {
      onSubmit: reasonSchema.extend({
        refundAll: z.boolean(),
        how: z.enum(["done", "later"]),
        methodId: z.string(),
        notify: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      const plan = preview.data && !preview.isPlaceholderData ? preview.data : null
      const paid = Boolean(plan && plan.paidCents > 0)
      // Lo que la pasarela está devolviendo no se anota también a mano.
      const owes = Boolean(plan && plan.refundCents > 0 && plan.refundingCents === 0)
      await action.mutateAsync({
        path: "cancel",
        body: {
          reason: value.reason.trim(),
          ...(paid
            ? {
                refundAll: value.refundAll,
                refund:
                  owes && value.how === "done"
                    ? { methodId: value.methodId || proposed?.id || null }
                    : null,
                notify: value.notify,
              }
            : {}),
        },
        done: `Pedido ${order.number} anulado`,
      })
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const chosen = methods.find((x) => x.id === (values.methodId || proposed?.id))
  const preview = useQuery({
    queryKey: ["anular-vista", store.id, order.id, values.refundAll, values.how, chosen?.name],
    queryFn: () =>
      api<CancelPreview>(`/api/stores/${store.id}/orders/${order.id}/cancel/preview`, {
        method: "POST",
        body: {
          refundAll: values.refundAll,
          methodName: values.how === "done" ? (chosen?.name ?? null) : null,
        },
      }),
    enabled: order.moneyIn,
    placeholderData: keepPreviousData,
  })
  const plan = preview.data
  const settled = Boolean(plan) && !preview.isPlaceholderData
  const m = (cents: number) => money(cents, cur)
  return (
    <ActionForm
      {...surface}
      isLoading={order.moneyIn && preview.isPending}
      submitDisabled={order.moneyIn && !settled}
      title={`Anular el pedido ${order.number}`}
      description={
        order.moneyIn
          ? "Ya pagó: el stock vuelve y lo separado se libera. gestorIA no mueve el dinero: lo devuelves tú desde tu app y aquí lo anotas."
          : "Lo que salió del stock vuelve con su movimiento, y lo separado se libera."
      }
      submitLabel="Anular el pedido"
    >
      <FieldGroup>
        <form.AppField name="reason">
          {(field) => (
            <field.TextareaField
              label="Motivo"
              maxLength={300}
              rows={3}
              placeholder="Por ejemplo: se arrepintió, no había su talla"
              description="Queda escrito en el pedido, con tu nombre."
            />
          )}
        </form.AppField>
        {preview.isError ? (
          <p role="alert" className="text-sm text-danger">
            No se pudo ver qué pasa con el dinero que pagó. Cierra y vuelve a abrir el pedido.
          </p>
        ) : null}
        {plan && plan.paidCents > 0 ? (
          <>
            <dl className="flex flex-col divide-y rounded-xl border text-sm">
              <div className="flex justify-between gap-4 px-3 py-2">
                <dt className="text-muted-foreground">Pagó</dt>
                <dd className="font-semibold tabular-nums">{m(plan.paidCents)}</dd>
              </div>
              {plan.keptCents > 0 ? (
                <div className="flex justify-between gap-4 px-3 py-2">
                  <dt className="text-muted-foreground">Por tu regla del adelanto te quedas</dt>
                  <dd className="font-semibold tabular-nums">{m(plan.keptCents)}</dd>
                </div>
              ) : null}
              {plan.refundCents > 0 ? (
                <div className="flex justify-between gap-4 px-3 py-2">
                  <dt className="text-muted-foreground">
                    {values.how === "done" && plan.refundingCents === 0
                      ? "Le devolviste"
                      : "Falta devolver"}
                  </dt>
                  <dd className="font-semibold tabular-nums text-warning">{m(plan.refundCents)}</dd>
                </div>
              ) : null}
            </dl>
            {plan.ruleKeptCents > 0 ? (
              <form.AppField name="refundAll">
                {(field) => (
                  <field.CheckboxField
                    label="Devolverle todo esta vez"
                    description={`Esta vez no te quedas los ${m(plan.ruleKeptCents)} de tu regla del adelanto.`}
                  />
                )}
              </form.AppField>
            ) : null}
            {plan.refundCents > 0 && plan.refundingCents > 0 ? (
              <p className="text-sm text-muted-foreground">
                La pasarela está devolviendo {m(plan.refundingCents)}: no hace falta anotarlo a
                mano.
              </p>
            ) : null}
            {plan.refundCents > 0 && plan.refundingCents === 0 ? (
              <>
                <form.AppField name="how">
                  {(field) => (
                    <field.Group legend="El dinero de la clienta">
                      {(control) => (
                        <RadioChips
                          aria-describedby={control.describedBy}
                          invalid={control.invalid}
                          onBlur={control.onBlur}
                          value={field.state.value}
                          onChange={(next) => field.handleChange(next as "done" | "later")}
                          options={[
                            { value: "done", label: "Ya se lo devolví" },
                            { value: "later", label: "Se lo devuelvo después" },
                          ]}
                        />
                      )}
                    </field.Group>
                  )}
                </form.AppField>
                {values.how === "done" ? (
                  methods.length > 1 ? (
                    <form.AppField name="methodId">
                      {(field) => (
                        <field.SelectField
                          label="Con qué lo devolviste"
                          placeholder={proposed?.name}
                          disabled={methodsPending}
                          options={methods.map((x) => ({ value: x.id, label: x.name }))}
                        />
                      )}
                    </form.AppField>
                  ) : null
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Queda en «Te toca» como «Anotar la devolución», hasta que lo devuelvas.
                  </p>
                )}
              </>
            ) : null}
            <form.AppField name="notify">
              {(field) => (
                <NoticeField
                  field={field}
                  preview={{
                    data: settled ? { text: plan.notice } : undefined,
                    isPlaceholderData: preview.isPlaceholderData,
                    isError: preview.isError,
                  }}
                />
              )}
            </form.AppField>
          </>
        ) : null}
      </FieldGroup>
    </ActionForm>
  )
}

/**
 * «Deshacer» la confirmación de una captura, con su imagen grande y su motivo: el pago vuelve a
 * «Por confirmar».
 */
function Undo({ order, paymentId }: { order: OrderDetail; paymentId?: string }) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  const payment = order.payments.find((p) => p.id === paymentId)
  const action = useDeliveryAction(order.id, drawer.done)
  const form = useAppForm({
    defaultValues: { reason: "" },
    validators: { onSubmit: reasonSchema },
    onSubmit: async ({ value }) => {
      await action.mutateAsync({
        path: `payments/${paymentId}/undo`,
        body: { reason: value.reason.trim() },
        done: "Confirmación deshecha: el pago queda por confirmar",
      })
    },
  })
  const surface = useFormSurface(form)
  if (!payment)
    return (
      <p className="text-sm text-muted-foreground">
        Ese pago ya no está. Cierra y vuelve a abrir el pedido.
      </p>
    )
  const only =
    order.payments.filter((p) => p.status === "confirmed").length === 1 &&
    order.paymentCollection !== "on_delivery"
  return (
    <ActionForm
      {...surface}
      title="Deshacer la confirmación"
      description={`${payment.methodName} · ${money(payment.amountCents, order.currency)}. ${
        only
          ? "El pago vuelve a «Por confirmar» y el pedido espera su payment: lo que salió del stock vuelve hasta que se confirme otra vez."
          : "El pago vuelve a «Por confirmar» para revisarlo otra vez."
      }`}
      submitLabel="Deshacer la confirmación"
    >
      {payment.hasPhoto ? (
        <ReceiptImage storeId={store.id} orderId={order.id} paymentId={payment.id} size="large" />
      ) : null}
      <form.AppField name="reason">
        {(field) => (
          <field.TextareaField
            label="Motivo"
            maxLength={300}
            rows={3}
            placeholder="Por ejemplo: lo confirmé en el pedido equivocado"
            description="Queda escrito en el pedido, con tu nombre."
          />
        )}
      </form.AppField>
    </ActionForm>
  )
}

/* --------------------------------------------------------------------- anotar un pago */

/** «Anotar una captura»: lo que se ve en ella. Queda por confirmar hasta que alguien la revise. */
function Receipt({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = order.currency
  const drawer = useInDrawer()
  const queryClient = useQueryClient()
  const due = order.balance.dueCents
  const { methods, isPending } = usePaymentMethodsFor(order, "proof")
  const save = useDeliveryAction(order.id)
  const form = useAppForm({
    defaultValues: {
      methodId: "",
      amount: moneyInput(due || order.totalCents, cur),
      operation: "",
      file: null as File | null,
    },
    validators: {
      onSubmit: z.object({
        methodId: z.string(),
        amount: z
          .string()
          .refine(
            (text) => Boolean(readMoney(text, cur)),
            "Escribe el monto que se ve en la captura",
          ),
        operation: z.string(),
        file: z.custom<File | null>(),
      }),
    },
    onSubmit: async ({ value }) => {
      const data = new FormData()
      data.set("amountCents", String(readMoney(value.amount, cur) ?? 0))
      data.set("operation", value.operation.trim())
      const methodId = value.methodId || methods[0]?.id || ""
      if (methodId) data.set("methodId", methodId)
      // Una imagen se achica; un PDF va tal cual.
      if (value.file)
        data.set(
          "proof",
          value.file.type === "application/pdf" ? value.file : await shrinkPhoto(value.file),
          "proof",
        )
      const saved = await save.mutateAsync({
        path: "receipt",
        form: data,
        done: "Captura anotada: queda por confirmar",
      })
      await queryClient.invalidateQueries({ queryKey: ["pedido", store.id, order.id] })
      // Anotada, lo que toca es confirmarla: quien puede, sigue en «Ver y confirmar» con esa.
      const noted = saved.order.payments
        .filter((p) => p.status === "to_confirm")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      if (store.permissions.includes("payments.confirm") && noted)
        drawer.go("confirm", { payment: noted.id })
      else drawer.done()
    },
  })
  const surface = useFormSurface(form, { fieldMap: { amountCents: "amount", captura: "file" } })
  return (
    <ActionForm
      {...surface}
      isLoading={isPending}
      title={order.payments.length > 0 ? "Anotar otro pago" : "Anotar una captura"}
      description="Lo que se ve en la captura. Alguien que puede confirmar pagos revisa la cuenta de la tienda y lo confirma."
      submitLabel="Anotar la captura"
    >
      <FieldGroup>
        {methods.length > 1 ? (
          <form.AppField name="methodId">
            {(field) => (
              <field.SelectField
                label="Medio"
                options={methods.map((m) => ({ value: m.id, label: m.name }))}
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="amount">
          {(field) => (
            <field.Control
              label="Monto"
              description={
                due < order.totalCents
                  ? `Falta cobrar ${money(due, cur)} de ${money(order.totalCents, cur)}.`
                  : `El total del pedido es ${money(order.totalCents, cur)}. Si paga una parte, anota lo que pagó.`
              }
            >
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
        <form.AppField name="operation">
          {(field) => <field.TextField label="Número de operación (opcional)" maxLength={60} />}
        </form.AppField>
        <form.AppField name="file">
          {(field) => (
            <field.Control
              label="Imagen o PDF de la captura (opcional)"
              description="Queda guardada con el pedido para revisarla después."
            >
              {(control) => (
                <ImageFileField
                  pdf
                  control={control}
                  value={field.state.value}
                  onChange={field.handleChange}
                  alt="La captura elegida"
                />
              )}
            </field.Control>
          )}
        </form.AppField>
      </FieldGroup>
    </ActionForm>
  )
}

/* ---------------------------------------------------------------------- el link de pago */

/** «Copiar enlace del pedido»: se crea al confirmar y se copia para pegarlo en la conversación. */
function PaymentLink({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  const queryClient = useQueryClient()
  const link = useMutation({
    mutationFn: (rotate: boolean) =>
      api<{ url: string }>(
        `/api/stores/${store.id}/orders/${order.id}/link${rotate ? "?rotate=1" : ""}`,
        { method: "POST" },
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["pedido", store.id, order.id] })
    },
  })
  const url = link.data?.url ?? order.linkUrl
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success("Enlace copiado. Pégalo en la conversación con la clienta.")
    } catch {
      toast.error("No se pudo copiar: selecciona el enlace y cópialo.")
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5">
        <h3 className="font-heading text-base font-semibold">Pago en línea</h3>
        <p className="text-sm text-muted-foreground">
          Por {money(order.totalCents, order.currency)}. Es la página de su pedido: cuando pague en
          línea, el pedido pasa a pagado solo.
        </p>
      </div>
      {url ? (
        <Input
          readOnly
          value={url}
          aria-label="Enlace del pedido"
          onFocus={(e) => e.target.select()}
        />
      ) : null}
      {link.isError ? (
        <p role="alert" className="text-sm text-danger">
          {link.error.message}
        </p>
      ) : null}
      {link.isPending ? <LoadingState message="Preparando el enlace…" /> : null}
      <ActionButtons>
        {drawer.back ? (
          <Button type="button" variant="outline" onClick={drawer.back}>
            Volver
          </Button>
        ) : null}
        {url ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={link.isPending}
              onClick={() => link.mutate(true)}
            >
              Cambiar el enlace
            </Button>
            <Button type="button" className="basis-40 grow-[2]" onClick={() => void copy(url)}>
              <Copy aria-hidden />
              Copiar el enlace
            </Button>
          </>
        ) : (
          <Button
            type="button"
            className="basis-40 grow-[2]"
            disabled={link.isPending || order.priceExpired}
            onClick={() => link.mutate(false)}
          >
            Copiar enlace del pedido
          </Button>
        )}
      </ActionButtons>
    </div>
  )
}

/* --------------------------------------------------------------- anotar la devolución */

/** Lo que el servidor señala en `amountCents` es del campo «Devolver». */
const REFUND_FIELDS = { amountCents: "amount" }

/**
 * «Anotar la devolución»: lo que sobra de un pedido sin cambio ni devolución con la política (un
 * pago doble, un cambio de antes) se devuelve fuera de gestorIA, desde la app del medio, y aquí se
 * anota cuánto y con qué. Queda con el nombre de quien lo anota. Lo de un caso se devuelve en su
 * caso («Ya lo devolví» o por la pasarela).
 */
function RefundOrder({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = order.currency
  const drawer = useInDrawer()
  const over = order.balance.overCents
  const cancelled = order.state === "cancelled"
  // Sin elegir, el del pedido o el primero: el mismo que se anota.
  const { methods, proposed: own, isPending } = usePaymentMethodsFor(order, "refund")
  const proposed = own?.id ?? ""
  const action = useDeliveryAction(order.id, drawer.done)
  const form = useAppForm({
    defaultValues: { amount: moneyInput(over, cur), methodId: "", notify: true },
    validators: {
      onSubmit: z.object({
        amount: z
          .string()
          .refine((text) => Boolean(readMoney(text, cur)), "Escribe cuánto devolviste"),
        methodId: z.string(),
        notify: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      await action.mutateAsync({
        path: "return",
        body: {
          amountCents: readMoney(value.amount, cur),
          methodId: value.methodId || proposed || null,
          notify: value.notify,
        },
        done: "Devolución anotada",
      })
    },
  })
  const surface = useFormSurface(form, { fieldMap: REFUND_FIELDS })
  const chosen = useStore(form.store, (s) => s.values.methodId) || proposed
  const chosenName = methods.find((m) => m.id === chosen)?.name
  return (
    <ActionForm
      {...surface}
      isLoading={isPending}
      title="Anotar la devolución"
      description={`gestorIA no mueve el dinero: anota lo que devolviste${chosenName ? ` desde tu app de ${chosenName}` : ""}. Queda con tu nombre.`}
      submitLabel="Anotar la devolución"
    >
      <FieldGroup>
        <form.AppField name="amount">
          {(field) => (
            <field.Control
              label="Devolver"
              description={
                cancelled ? `Falta devolver ${money(over, cur)}.` : `Sobran ${money(over, cur)}.`
              }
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
        {methods.length > 1 ? (
          <form.AppField name="methodId">
            {(field) => (
              <field.SelectField
                label="Con qué lo devolviste"
                placeholder={methods.find((m) => m.id === proposed)?.name}
                options={methods.map((m) => ({ value: m.id, label: m.name }))}
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="notify">
          {(field) => <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />}
        </form.AppField>
      </FieldGroup>
    </ActionForm>
  )
}

/* ------------------------------------------------------------- el pago con tarjeta en duda */

const CHARGE_REF = /^chr_(test|live)_[A-Za-z0-9]+$/
/** El número de una transacción de Niubiz: solo letras, números y guiones. */
const NIUBIZ_REF = /^[A-Za-z0-9-]+$/
const NIUBIZ_PORTAL = "https://comercio.niubiz.com.pe/"

const settleSchema = z
  .object({
    provider: z.enum(["culqi", "niubiz"]),
    outcome: z.enum(["not_charged", "charged"]),
    chargeRef: z.string().trim(),
    reason: z.string().trim().min(3, "Escribe lo que viste, con al menos 3 letras"),
  })
  .superRefine((value, ctx) => {
    if (value.outcome !== "charged") return
    if (value.provider === "niubiz") {
      if (!NIUBIZ_REF.test(value.chargeRef))
        ctx.addIssue({
          code: "custom",
          path: ["chargeRef"],
          message: "Escribe el número de la transacción que ves en el portal de Niubiz",
        })
    } else if (!CHARGE_REF.test(value.chargeRef))
      ctx.addIssue({
        code: "custom",
        path: ["chargeRef"],
        message: "Escribe el número del cargo que ves en CulqiPanel (empieza con chr_)",
      })
  })

/**
 * «Revisé el pago con tarjeta»: la pasarela no respondió si un cobro entró. La persona lo busca en
 * su panel (CulqiPanel o el portal de Niubiz) y dice lo que vio: «No entró» deja pagar otra vez;
 * «Sí entró» lo anota con el número del cargo o de la transacción. Siempre con su motivo escrito, a
 * su nombre.
 */
function SettleCard({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  const queryClient = useQueryClient()
  const doubt = order.cardInDoubt
  const save = useMutation({
    mutationFn: (body: { outcome: string; chargeRef?: string; reason: string }) =>
      api<{ outcome: string }>(
        `/api/stores/${store.id}/orders/${order.id}/payment-attempts/${doubt?.attemptId}/settle`,
        { method: "POST", body },
      ),
  })
  const form = useAppForm({
    defaultValues: {
      provider: (doubt?.provider ?? "culqi") as "culqi" | "niubiz",
      outcome: "not_charged",
      chargeRef: "",
      reason: "",
    },
    validators: { onSubmit: settleSchema },
    onSubmit: async ({ value }) => {
      const charged = value.outcome === "charged"
      await save.mutateAsync({
        outcome: value.outcome,
        ...(charged ? { chargeRef: value.chargeRef.trim() } : {}),
        reason: value.reason.trim(),
      })
      await refreshOrderViews(queryClient, store.id, [order.id])
      toast.success(
        charged ? "Listo: el pago quedó anotado" : "Listo: el pedido se puede pagar otra vez",
      )
      drawer.done()
    },
  })
  const surface = useFormSurface(form)
  const charged = useStore(form.store, (s) => s.values.outcome) === "charged"
  const niubiz = doubt?.provider === "niubiz"
  if (!doubt) return <Gone text="Ese pago ya no está en duda. Cierra y vuelve a abrir el pedido." />
  return (
    <ActionForm
      {...surface}
      title="Revisé el pago con tarjeta"
      description={
        niubiz
          ? `Niubiz no respondió si este pago de ${money(doubt.amountCents, order.currency)} entró. Entra al portal de Niubiz y búscalo por ${doubt.purchaseNumber ? `el número de compra ${doubt.purchaseNumber} (o por la hora y el monto)` : "la hora y el monto"}.`
          : `Culqi no respondió si este pago de ${money(doubt.amountCents, order.currency)} entró. Entra a CulqiPanel › Transacciones y búscalo por la hora y el monto.`
      }
      submitLabel="Guardar lo que vi"
    >
      <FieldGroup>
        <a
          href={niubiz ? NIUBIZ_PORTAL : "https://culqipanel.culqi.com/login"}
          target="_blank"
          rel="noopener noreferrer"
          className="self-start text-sm font-medium text-primary underline underline-offset-2"
        >
          {niubiz ? "Abrir el portal de Niubiz" : "Abrir CulqiPanel"}
        </a>
        <form.AppField name="outcome">
          {(field) => (
            <field.Group legend="¿Qué viste?">
              {(control) => (
                <RadioChips
                  aria-label="¿Qué viste?"
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
                  value={field.state.value}
                  onChange={(outcome) => field.handleChange(outcome)}
                  options={[
                    { value: "not_charged", label: "No entró" },
                    { value: "charged", label: "Sí entró" },
                  ]}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        {charged ? (
          <form.AppField name="chargeRef">
            {(field) => (
              <field.TextField
                label={niubiz ? "Número de la transacción" : "Número del cargo"}
                placeholder={niubiz ? "" : "chr_live_…"}
                maxLength={100}
                description={
                  niubiz
                    ? "Lo ves en el portal de Niubiz, en el detalle de la venta."
                    : "Lo ves en CulqiPanel, en el detalle del cargo."
                }
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="reason">
          {(field) => (
            <field.TextareaField
              label="Motivo"
              maxLength={300}
              rows={3}
              placeholder={niubiz ? "Lo vi en el portal de Niubiz" : "Lo vi en CulqiPanel"}
              description="Queda escrito en el pedido, con tu nombre."
            />
          )}
        </form.AppField>
      </FieldGroup>
    </ActionForm>
  )
}
