import { Badge, Button, FieldGroup, toast } from "@odentia/ui"
import { type FieldControl, useAppForm, useFormSurface } from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Copy, FileText } from "lucide-react"
import { useRef } from "react"
import { z } from "zod"
import { cleanRuc, rucProblem } from "../../../api/src/store-rules"
import { refreshOrderViews, useDeliveryAction } from "../deliveries"
import { api } from "../lib/api"
import type { OrderDetail } from "../lib/orders"
import { money, moneyInput } from "../lib/store"
import { useStoreContext } from "../stores"
import { ActionForm, ORDER_KEY, useInDrawer } from "./drawer"
import { NOTICE_HELP, NOTICE_LABEL } from "./notice"
import { Block, stamp } from "./parts"

/**
 * La factura de la clienta (lienzo de pasarelas, tablero 14): por defecto es boleta y no se llena
 * nada. Si la clienta la pide (o el equipo la anota), el pedido pagado queda «Falta facturar»: se
 * copian sus datos, se factura en el sistema de la tienda y se sube el PDF (o se dice que ya se
 * facturó, sin PDF). Los datos, el estado y el total los da el servidor (`invoiceViewIn`); aquí solo
 * se muestran y se copian.
 */

/** Copia un dato al portapapeles y lo dice. */
async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copiado`)
  } catch {
    toast.error("No se pudo copiar: selecciona el dato y cópialo.")
  }
}

/** Abre el PDF de la factura en otra pestaña (la ventana se abre al tocar, para que no la frenen). */
export function useInvoicePdf(order: Pick<OrderDetail, "id">) {
  const { store } = useStoreContext()
  return useMutation({
    mutationFn: async () => {
      const tab = window.open("", "_blank")
      try {
        const blob = await api<Blob>(`/api/stores/${store.id}/orders/${order.id}/invoice/pdf`, {
          as: "blob",
        })
        const url = URL.createObjectURL(blob)
        if (tab) tab.location.href = url
        else window.open(url, "_blank")
        // La pestaña ya lo leyó: se suelta un rato después.
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
      } catch (error) {
        tab?.close()
        throw error
      }
    },
    onError: () => toast.error("No se pudo abrir el PDF de la factura."),
  })
}

/** «Ver el PDF» de una factura que ya se subió. */
function PdfButton({ order }: { order: OrderDetail }) {
  const pdf = useInvoicePdf(order)
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="min-h-11 self-start sm:min-h-8"
      disabled={pdf.isPending}
      onClick={() => pdf.mutate()}
    >
      <FileText aria-hidden />
      Ver el PDF
    </Button>
  )
}

/**
 * El bloque «Factura» de la página y del cajón del pedido: sus datos con «Copiar» (para llenar el
 * sistema de la tienda), el total y, según esté, «Subir la factura» o quién la emitió y cuándo.
 */
export function InvoiceBlock({
  order,
  onIssue,
}: {
  order: OrderDetail
  /** «Subir la factura»: abre la acción en el cajón. */
  onIssue: () => void
}) {
  const { store } = useStoreContext()
  const invoice = order.invoice
  const canHandle = store.permissions.includes("sales.handle")
  if (!invoice || order.state === "cancelled") return null
  const rows: [string, string, string][] = [
    ["RUC", invoice.taxId, "El RUC"],
    ["Razón social", invoice.legalName, "La razón social"],
    ["Dirección fiscal", invoice.taxAddress, "La dirección"],
    ["Correo", invoice.email, "El correo"],
    ["Total", money(order.totalCents, order.currency), "El total"],
  ]
  return (
    <Block
      title="Factura"
      actions={
        invoice.status === "issued" ? (
          <Badge variant="success">Facturado</Badge>
        ) : (
          <Badge variant="warning">Falta facturar</Badge>
        )
      }
    >
      <dl className="flex flex-col divide-y rounded-xl border text-sm">
        {rows.map(([label, value, what]) => (
          <div key={label} className="flex items-center gap-2 px-3 py-1.5">
            <div className="min-w-0 flex-1">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-medium [overflow-wrap:anywhere]">{value}</dd>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 shrink-0 sm:min-h-8"
              aria-label={`Copiar ${label.toLowerCase()}`}
              onClick={() =>
                void copy(
                  label === "Total" ? moneyInput(order.totalCents, order.currency) : value,
                  what,
                )
              }
            >
              <Copy aria-hidden />
              Copiar
            </Button>
          </div>
        ))}
      </dl>
      {invoice.status === "issued" ? (
        <>
          <p className="text-sm text-muted-foreground">
            Facturado por {invoice.issuedByName ?? "alguien del equipo"}
            {invoice.issuedAt ? ` · ${stamp(invoice.issuedAt, store.timeZone)}` : ""}
            {invoice.hasPdf ? "" : " · sin PDF"}
          </p>
          {invoice.hasPdf ? <PdfButton order={order} /> : null}
        </>
      ) : canHandle && order.balance.paid ? (
        <Button type="button" className="min-h-11 self-start sm:min-h-9" onClick={onIssue}>
          Subir la factura
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          {order.balance.paid
            ? "La emite quien atiende el pedido."
            : "Se factura cuando el pedido está pagado."}
        </p>
      )}
    </Block>
  )
}

/** El PDF de la factura: un botón que lo elige y su nombre; el control del campo lo da quien lo usa. */
function PdfFileField({
  control,
  value,
  onChange,
}: {
  control: FieldControl
  value: File | null
  onChange: (file: File | null) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="application/pdf"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {value ? (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <FileText aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{value.name}</span>
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button
          {...control.props}
          variant="outline"
          type="button"
          className="min-h-11 sm:min-h-9"
          onClick={() => input.current?.click()}
        >
          {value ? "Elegir otro" : "Elegir el PDF"}
        </Button>
        {value ? (
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              onChange(null)
              if (input.current) input.current.value = ""
            }}
          >
            Quitar
          </Button>
        ) : null}
      </div>
    </>
  )
}

/**
 * «Facturar» (lo que toca con «Falta facturar»): sube el PDF de la factura, o dice que ya facturó
 * sin PDF. «Que Sofi le avise» viene marcada; sin marcar, a la clienta no le llega nada.
 */
export function Invoice({ order }: { order: OrderDetail }) {
  const drawer = useInDrawer()
  const invoice = order.invoice
  const issue = useDeliveryAction(order.id, drawer.done)
  const form = useAppForm({
    defaultValues: { file: null as File | null, notify: true },
    validators: {
      onSubmit: z
        .object({ file: z.custom<File | null>(), notify: z.boolean() })
        .superRefine((value, ctx) => {
          if (!value.file)
            ctx.addIssue({
              code: "custom",
              path: ["file"],
              message: "Elige el PDF de la factura, o toca «Ya facturé, sin PDF»",
            })
          else if (value.file.type !== "application/pdf")
            ctx.addIssue({ code: "custom", path: ["file"], message: "Sube la factura en PDF" })
        }),
    },
    onSubmit: async ({ value }) => {
      const data = new FormData()
      if (value.file) data.set("pdf", value.file, value.file.name)
      data.set("notify", String(value.notify))
      await issue.mutateAsync({ path: "invoice/issue", form: data, done: "Factura anotada" })
    },
  })
  const surface = useFormSurface(form, { fieldMap: { pdf: "file" } })
  const notify = useStore(form.store, (s) => s.values.notify)
  if (!invoice)
    return (
      <p className="text-sm text-muted-foreground">
        Este pedido no pidió factura. Cierra y vuelve a abrir el pedido.
      </p>
    )
  if (invoice.status === "issued")
    return (
      <p className="text-sm text-muted-foreground">
        La factura ya está anotada. Cierra y vuelve a abrir el pedido para verla.
      </p>
    )
  const unpaid = !order.balance.paid
  const withoutPdf = async () => {
    const data = new FormData()
    data.set("notify", String(notify))
    try {
      await issue.mutateAsync({ path: "invoice/issue", form: data, done: "Factura anotada" })
    } catch {
      // El mensaje del servidor queda en `issue.error`.
    }
  }
  return (
    <ActionForm
      {...surface}
      error={surface.error ?? (issue.isError ? issue.error.message : null)}
      title={`Facturar el pedido ${order.number}`}
      description={
        unpaid
          ? "Se factura cuando el pedido está pagado."
          : "Copia sus datos de «Factura», emite la factura en tu sistema y sube aquí el PDF."
      }
      submitLabel="Subir factura (PDF)"
      submitDisabled={unpaid}
      secondaryAction={{
        label: "Ya facturé, sin PDF",
        onClick: () => void withoutPdf(),
        disabled: unpaid || issue.isPending,
      }}
    >
      <FieldGroup>
        <form.AppField name="file">
          {(field) => (
            <field.Control
              label="La factura en PDF"
              description="Queda guardada con el pedido. Hasta 2 MB."
            >
              {(control) => (
                <PdfFileField
                  control={control}
                  value={field.state.value}
                  onChange={field.handleChange}
                />
              )}
            </field.Control>
          )}
        </form.AppField>
        <form.AppField name="notify">
          {(field) => <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />}
        </form.AppField>
      </FieldGroup>
    </ActionForm>
  )
}

/** Lo que hace «Pide factura», «Corregir la factura» y «Volver a boleta»: el pedido que queda. */
function useInvoiceCall(order: OrderDetail, done: string) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (
      body: { taxId: string; legalName: string; taxAddress: string; email: string } | null,
    ) =>
      api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${order.id}/invoice`, {
        method: body ? "PUT" : "DELETE",
        ...(body ? { body } : {}),
      }),
    onSuccess: async (data) => {
      queryClient.setQueryData(ORDER_KEY(store.id, order.id), data.order)
      await refreshOrderViews(queryClient, store.id, [order.id])
      toast.success(done)
      drawer.done()
    },
  })
}

/**
 * «Pide factura» y «Corregir la factura»: RUC, razón social, dirección fiscal y correo. El RUC se
 * revisa al escribir con la misma regla del servidor (`rucProblem`); lo que se deja vacío al
 * corregir se conserva.
 */
export function InvoiceRequest({ order }: { order: OrderDetail }) {
  const current = order.invoice
  const save = useInvoiceCall(order, current ? "Factura corregida" : "Factura anotada")
  const form = useAppForm({
    defaultValues: {
      taxId: current?.taxId ?? "",
      legalName: current?.legalName ?? "",
      taxAddress: current?.taxAddress ?? "",
      email: current?.email ?? "",
    },
    validators: {
      onSubmit: z
        .object({
          taxId: z.string(),
          legalName: z.string().trim().min(1, "Escribe la razón social"),
          taxAddress: z.string().trim().min(1, "Escribe la dirección fiscal"),
          email: z
            .string()
            .trim()
            .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, "Ese correo no parece completo"),
        })
        .superRefine((value, ctx) => {
          const ruc = cleanRuc(value.taxId)
          const problem = ruc ? rucProblem(ruc) : "Escribe el RUC"
          if (problem) ctx.addIssue({ code: "custom", path: ["taxId"], message: problem })
        }),
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        taxId: cleanRuc(value.taxId),
        legalName: value.legalName.trim(),
        taxAddress: value.taxAddress.trim(),
        email: value.email.trim(),
      })
    },
  })
  const surface = useFormSurface(form)
  // Con las 11 cifras se dice enseguida si el RUC está mal, sin esperar a guardar.
  const typed = useStore(form.store, (s) => s.values.taxId)
  const now = cleanRuc(typed).length >= 11 ? rucProblem(typed) : undefined
  return (
    <ActionForm
      {...surface}
      title={current ? "Corregir la factura" : `Pide factura · ${order.number}`}
      description="Los datos con que se emite. El RUC se revisa mientras escribes."
      submitLabel={current ? "Guardar los datos" : "Anotar la factura"}
    >
      <FieldGroup>
        <form.AppField name="taxId">
          {(field) => (
            <field.TextField
              label="RUC"
              inputMode="numeric"
              autoComplete="off"
              maxLength={14}
              placeholder="11 cifras"
              description={
                now ? (
                  <span role="alert" className="text-danger">
                    {now}
                  </span>
                ) : undefined
              }
            />
          )}
        </form.AppField>
        <form.AppField name="legalName">
          {(field) => <field.TextField label="Razón social" maxLength={160} />}
        </form.AppField>
        <form.AppField name="taxAddress">
          {(field) => <field.TextField label="Dirección fiscal" maxLength={250} />}
        </form.AppField>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              label="Correo donde le llega"
              type="email"
              inputMode="email"
              autoComplete="off"
              maxLength={254}
            />
          )}
        </form.AppField>
      </FieldGroup>
    </ActionForm>
  )
}

/** «Volver a boleta»: la clienta ya no quiere factura; se quita lo anotado. */
export function InvoiceDrop({ order }: { order: OrderDetail }) {
  const drop = useInvoiceCall(order, "Vuelve a boleta")
  const form = useAppForm({
    defaultValues: {},
    onSubmit: async () => {
      await drop.mutateAsync(null)
    },
  })
  const surface = useFormSurface(form)
  return (
    <ActionForm
      {...surface}
      title="Volver a boleta"
      description="Se quita la factura anotada: el pedido sigue como boleta y deja de aparecer en «Falta facturar»."
      submitLabel="Volver a boleta"
    />
  )
}
