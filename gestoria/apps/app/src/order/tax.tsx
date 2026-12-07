import { Badge, Button, Input } from "@shared/ui"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@shared/ui/components/dialog"
import { useAppForm, useFormSubmit, useFormSubmitError } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery } from "@tanstack/react-query"
import { type FormEvent, useRef, useState } from "react"
import { api } from "../lib/api"
import type { OrderDetail } from "../lib/orders"
import { money } from "../lib/store"
import { useStoreContext } from "../stores"
import { Block } from "./parts"

type Correction = "void" | "credit_note"
type CorrectionView = {
  kind: Correction
  alreadyPartial: boolean
  lines: Array<{ index: number; label: string; quantity: number; unitCents: number }>
}
type Document = {
  id: string
  kind: "receipt" | "invoice" | Correction
  state: keyof typeof statuses
  live: boolean
  number: string | null
  problem: string | null
  canRetry: boolean
  hasPdf: boolean
  canRecover: boolean
}
type ReasonChoice = "06" | "07" | "01"
type ActionInput =
  | { kind?: undefined; dni: string; name: string }
  | {
      kind: Correction
      partial: boolean
      reason: string
      reasonCode: "06" | "01"
      quantities: number[]
    }
/** Un envío que ya salió no se repite: el segundo toque no emite otro comprobante. */
const once =
  (form: { state: { isSubmitting: boolean } }, submit: (event?: FormEvent) => void) =>
  (event: FormEvent) => {
    if (!form.state.isSubmitting) return submit(event)
    event.preventDefault()
  }
const labels = {
  receipt: "Boleta",
  invoice: "Factura",
  void: "Baja",
  credit_note: "Nota de crédito",
}
const statuses = {
  queued: "En cola",
  sending: "Enviando",
  pending: "Esperando a SUNAT",
  accepted: "Aceptado",
  observed: "Aceptado con observaciones",
  rejected: "Rechazado",
  blocked: "Por revisar",
  voided: "Sin efecto",
}

export function TaxOrder({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const [confirm, setConfirm] = useState(false)
  const [saleForm, setSaleForm] = useState(false)
  const [resendId, setResendId] = useState(() => crypto.randomUUID())
  const base = `/api/stores/${store.id}/orders/${order.id}/tax-documents`
  const query = useQuery({
    queryKey: ["tax-documents", store.id, order.id],
    enabled: store.country === "PE" && store.permissions.includes("sales.handle") && !order.test,
    queryFn: () =>
      api<{
        documents: Document[]
        enabledSince: string | null
        correction: CorrectionView | null
      }>(base),
    refetchInterval: 15_000,
  })
  // Lo que la lista responde ahora, para que los validadores lo lean sin quedarse con uno viejo.
  const latestData = useRef(query.data)
  latestData.current = query.data
  const action = useMutation({
    mutationFn: (input: ActionInput) => {
      if (input.kind === undefined)
        return api(base, {
          method: "POST",
          body: {
            ...(!order.paid ? { allowUnpaid: true } : {}),
            ...(input.dni ? { dni: input.dni, name: input.name } : {}),
            ...(query.data?.documents.at(-1)?.state === "rejected" ? { retryRejected: true } : {}),
          },
        })
      const partial = input.partial || query.data?.correction?.alreadyPartial
      return api(`${base}/correction`, {
        method: "POST",
        body: {
          kind: input.kind,
          reason: partial ? "Devolución parcial" : input.reason,
          ...(input.kind === "credit_note" ? { reasonCode: input.reasonCode } : {}),
          ...(partial
            ? {
                items: input.quantities.flatMap((quantity, index) =>
                  quantity > 0 ? [{ index, quantity }] : [],
                ),
              }
            : {}),
        },
      })
    },
    onSuccess: async () => {
      setConfirm(false)
      setSaleForm(false)
      await query.refetch()
    },
  })
  // «Emitir boleta o factura»: el DNI y el nombre quedan escritos aunque se cancele o salga bien.
  const issueForm = useAppForm({
    defaultValues: { dni: "", name: "" },
    validators: {
      onSubmit: ({ value }) => {
        if (order.invoice) return undefined
        const fields: Record<string, string> = {}
        if (!value.dni) {
          if (order.totalCents > 70_000) fields.dni = "Escribe el DNI de la clienta: son 8 dígitos."
        } else if (!/^[0-9]{8}$/.test(value.dni)) fields.dni = "El DNI tiene 8 dígitos."
        else if (!value.name.trim()) fields.name = "Escribe el nombre de la clienta."
        return Object.keys(fields).length > 0 ? { fields } : undefined
      },
    },
    onSubmit: async ({ value }) => {
      await action.mutateAsync({ dni: value.dni, name: value.name })
    },
  })
  const issueSubmit = useFormSubmit(issueForm)
  const issueError = useFormSubmitError(issueForm)
  const issuing = useStore(issueForm.store, (state) => state.isSubmitting)
  // La nota de crédito o la baja: el motivo y lo marcado viven aquí, no en el diálogo, para que
  // «Ahora no» no los pierda.
  const correctionForm = useAppForm({
    defaultValues: {
      choice: "06" as ReasonChoice,
      /** El último código que no es «parcial»: lo que viaja aunque se elija «parcial». */
      reasonCode: "06" as "06" | "01",
      reason: "",
      quantities: [] as number[],
    },
    validators: {
      onSubmit: ({ value }) => {
        const view = latestData.current?.correction
        const fields: Record<string, string> = {}
        if (value.choice !== "07" && !view?.alreadyPartial) {
          if (value.reason.trim().length < 3) fields.reason = "Escribe el motivo, de 3 a 100 letras."
        } else {
          let marked = false
          for (const line of view?.lines ?? []) {
            const quantity = value.quantities[line.index] ?? 0
            if (!Number.isInteger(quantity) || quantity < 0 || quantity > line.quantity)
              fields[`quantities[${line.index}]`] = `Escribe una cantidad de 0 a ${line.quantity}.`
            else if (quantity > 0) marked = true
          }
          if (!marked && Object.keys(fields).length === 0)
            fields.quantities = "Marca lo que devolvió."
        }
        return Object.keys(fields).length > 0 ? { fields } : undefined
      },
    },
    onSubmit: async ({ value, formApi }) => {
      const kind = latestData.current?.correction?.kind
      if (!kind) return
      await action.mutateAsync({
        kind,
        partial: value.choice === "07",
        reason: value.reason,
        reasonCode: value.reasonCode,
        quantities: value.quantities,
      })
      formApi.reset()
    },
  })
  const correctionSubmit = useFormSubmit(correctionForm)
  const correctionError = useFormSubmitError(correctionForm)
  const correcting = useStore(correctionForm.store, (state) => state.isSubmitting)
  const choice = useStore(correctionForm.store, (state) => state.values.choice)
  const quantities = useStore(correctionForm.store, (state) => state.values.quantities)
  const dni = useStore(issueForm.store, (state) => state.values.dni)
  /** «Ahora no» y cerrar: se guarda lo escrito y «parcial» vuelve a la opción de antes. */
  function closeCorrection() {
    if (correctionForm.getFieldValue("choice") === "07")
      correctionForm.setFieldValue("choice", correctionForm.getFieldValue("reasonCode"))
    setConfirm(false)
  }
  const pdf = useMutation({
    mutationFn: async (id: string) => {
      const tab = window.open("", "_blank")
      try {
        const file = await api<Blob>(`${base}/${id}/pdf`, { as: "blob" })
        const url = URL.createObjectURL(file)
        if (tab) tab.location.href = url
        else window.open(url, "_blank")
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
      } catch (error) {
        tab?.close()
        throw error
      }
    },
  })
  const resend = useMutation({
    mutationFn: () => api(`${base}/resend`, { method: "POST", body: { requestId: resendId } }),
    onSuccess: () => setResendId(crypto.randomUUID()),
  })
  const recover = useMutation({
    mutationFn: (id: string) => api(`${base}/${id}/recover`, { method: "POST" }),
    onSuccess: () => query.refetch(),
  })
  const data = query.data
  if (
    !data ||
    (!data.documents.length && (!data.enabledSince || order.createdAt < data.enabledSince))
  )
    return null
  const correction = data.correction?.kind
  const isPartial = choice === "07" || Boolean(data.correction?.alreadyPartial)
  const latest = data.documents.at(-1)
  const canResend =
    store.link &&
    data.documents.some(
      (doc) =>
        doc.live &&
        doc.hasPdf &&
        (doc.kind === "receipt" || doc.kind === "invoice") &&
        (doc.state === "accepted" || doc.state === "observed"),
    )
  const mayReissue = store.permissions.includes("settings") && latest?.state === "rejected"
  const canIssue =
    Boolean(data.enabledSince && order.createdAt >= data.enabledSince) &&
    (order.paid || order.paymentCollection === "on_delivery") &&
    order.state !== "cancelled" &&
    order.invoice?.status !== "issued" &&
    (!latest || latest.canRetry || mayReissue)
  const issueLabel = mayReissue
    ? "Emitir de nuevo"
    : latest?.canRetry
      ? "Revisar y emitir"
      : order.invoice
        ? "Emitir factura"
        : "Emitir boleta"
  const correctionLabel = correction === "void" ? "Dar de baja" : "Emitir nota de crédito"
  const source = data.documents.find((doc) => doc.kind === "receipt" || doc.kind === "invoice")
  const documentType = source?.kind === "invoice" ? "factura" : "boleta"
  const customerFirstName = order.customerName.trim().split(/\s+/)[0] || "la clienta"
  const fiscalMoney = (cents: number) =>
    `${order.currency === "PEN" ? "S/" : order.currency} ${(cents / 100).toFixed(2)}`
  const selectedTotal =
    data.correction?.lines.reduce(
      (sum, line) => sum + (Number(quantities[line.index]) || 0) * line.unitCents,
      0,
    ) ?? 0
  return (
    <Block title="Comprobantes">
      {data.documents.map((doc) => (
        <div key={doc.id} className="grid gap-1 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <strong>
              {labels[doc.kind]} {doc.number}
            </strong>
            <Badge variant="secondary">{statuses[doc.state]}</Badge>
            {!doc.live ? <Badge variant="outline">Prueba</Badge> : null}
          </div>
          {doc.problem ? <p className="text-sm text-muted-foreground">{doc.problem}</p> : null}
          {doc.hasPdf ? (
            <Button
              type="button"
              variant="outline"
              disabled={pdf.isPending}
              onClick={() => pdf.mutate(doc.id)}
            >
              Ver PDF
            </Button>
          ) : null}
          {doc.canRecover ? (
            <Button
              variant="outline"
              disabled={recover.isPending}
              onClick={() => recover.mutate(doc.id)}
            >
              Volver a consultar
            </Button>
          ) : null}
        </div>
      ))}
      {canResend ? (
        <Button
          type="button"
          variant="outline"
          disabled={resend.isPending}
          onClick={() => resend.mutate()}
        >
          Reenviar
        </Button>
      ) : null}
      {resend.isSuccess ? (
        <p role="status" className="text-sm">
          Aviso en cola.
        </p>
      ) : null}
      {canIssue && !saleForm ? (
        <Button
          type="button"
          variant="outline"
          disabled={action.isPending}
          onClick={() => setSaleForm(true)}
        >
          {issueLabel}
        </Button>
      ) : null}
      {canIssue && saleForm ? (
        <form
          noValidate
          className="grid gap-2"
          onSubmit={once(issueForm, issueSubmit)}
        >
          {!order.paid ? (
            <p role="status" className="text-sm">
              Este pedido aún no está pagado.
            </p>
          ) : null}
          {!order.invoice ? (
            <>
              <issueForm.AppField name="dni">
                {(field) => (
                  <field.TextField label="DNI" inputMode="numeric" maxLength={8} />
                )}
              </issueForm.AppField>
              {dni ? (
                <issueForm.AppField name="name">
                  {(field) => <field.TextField label="Nombre de la clienta" />}
                </issueForm.AppField>
              ) : null}
            </>
          ) : null}
          {issueError ? (
            <p role="alert" className="text-sm text-destructive">
              {issueError}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setSaleForm(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={action.isPending || issuing}>
              {issueLabel}
            </Button>
          </div>
        </form>
      ) : null}
      {correction && !confirm ? (
        <Button type="button" variant="outline" onClick={() => setConfirm(true)}>
          {correctionLabel}
        </Button>
      ) : null}
      {correction && confirm ? (
        <Dialog
          open={confirm}
          onOpenChange={(open) => {
            if (open) setConfirm(true)
            else closeCorrection()
          }}
        >
          <DialogContent
            showCloseButton={false}
            className="max-h-[90dvh] gap-0 overflow-y-auto rounded-xl p-0 sm:max-w-md"
          >
            <DialogTitle className="px-5 pt-5 text-base font-bold">{correctionLabel}</DialogTitle>
            <DialogDescription className="px-5 pt-3 text-sm text-foreground">
              {correction === "credit_note" && !isPartial ? (
                <>
                  Deja sin efecto la {documentType} <strong>{source?.number}</strong> de{" "}
                  {order.customerName} por <strong>{fiscalMoney(order.totalCents)}</strong>.
                </>
              ) : isPartial ? (
                <>
                  De la {documentType} <strong>{source?.number}</strong> por{" "}
                  {fiscalMoney(order.totalCents)}, ¿qué devolvió?
                </>
              ) : (
                <>
                  {source?.number} · {money(order.totalCents, order.currency)}
                </>
              )}
            </DialogDescription>
            <form
              noValidate
              className="grid gap-3 px-5 pt-3"
              onSubmit={once(correctionForm, correctionSubmit)}
            >
              {correction === "credit_note" && !isPartial ? (
                <correctionForm.AppField
                  name="choice"
                  listeners={{
                    onChange: ({ value }) => {
                      if (value === "06" || value === "01")
                        correctionForm.setFieldValue("reasonCode", value)
                    },
                  }}
                >
                  {(field) => (
                    <field.SelectField
                      label="Motivo"
                      options={[
                        { value: "06", label: "Devolución total" },
                        { value: "07", label: "Devolución parcial" },
                        { value: "01", label: "Anulación de la operación" },
                      ]}
                    />
                  )}
                </correctionForm.AppField>
              ) : null}
              {isPartial ? (
                <correctionForm.AppField name="quantities" mode="array">
                  {(list) => (
                    <list.Group legend={<span className="sr-only">Lo que devolvió</span>}>
                      {() =>
                        data.correction?.lines.map((line) => {
                          const text = `${line.quantity} ${line.label} ${fiscalMoney(line.quantity * line.unitCents)}`
                          return (
                            <correctionForm.AppField
                              key={line.index}
                              name={`quantities[${line.index}]`}
                            >
                              {(field) => (
                                <field.Control label={text} hideLabel>
                                  {(control) => {
                                    const marked = (Number(field.state.value) || 0) > 0
                                    const toggle = (on: boolean) => {
                                      field.handleChange(on ? line.quantity : 0)
                                      field.handleBlur()
                                    }
                                    return (
                                      <div
                                        className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-sm ${marked ? "border-primary bg-primary/5" : ""}`}
                                      >
                                        <input
                                          type="checkbox"
                                          id={control.id}
                                          name={control.name}
                                          aria-invalid={control.invalid || undefined}
                                          aria-describedby={control.describedBy}
                                          className="size-4 shrink-0 appearance-none rounded-full border-2 border-muted-foreground checked:border-[5px] checked:border-primary focus-visible:outline-2 focus-visible:outline-ring"
                                          checked={marked}
                                          onChange={(event) => toggle(event.currentTarget.checked)}
                                        />
                                        <span
                                          aria-hidden="true"
                                          className="cursor-pointer"
                                          onClick={() => toggle(!marked)}
                                        >
                                          {line.quantity} {line.label}{" "}
                                          <strong>
                                            {fiscalMoney(line.quantity * line.unitCents)}
                                          </strong>
                                        </span>
                                        {line.quantity > 1 && (
                                          <Input
                                            aria-label={`Cantidad de ${line.label}`}
                                            aria-invalid={control.invalid || undefined}
                                            aria-describedby={control.describedBy}
                                            type="number"
                                            inputMode="numeric"
                                            min={0}
                                            max={line.quantity}
                                            className="w-20"
                                            value={field.state.value ?? 0}
                                            onBlur={control.onBlur}
                                            onChange={(event) =>
                                              field.handleChange(Number(event.currentTarget.value))
                                            }
                                          />
                                        )}
                                      </div>
                                    )
                                  }}
                                </field.Control>
                              )}
                            </correctionForm.AppField>
                          )
                        })
                      }
                    </list.Group>
                  )}
                </correctionForm.AppField>
              ) : null}
              {isPartial && (
                <p className="text-xs text-muted-foreground">
                  La nota sale solo por lo marcado: {fiscalMoney(selectedTotal)}.
                </p>
              )}
              {!isPartial && (
                <correctionForm.AppField name="reason">
                  {(field) => (
                    <field.TextField
                      label={correction === "credit_note" ? "Detalle (sale impreso)" : "Motivo"}
                      maxLength={100}
                      inputClassName="rounded-lg bg-background font-normal"
                    />
                  )}
                </correctionForm.AppField>
              )}
              {correction === "credit_note" && !isPartial && (
                <p className="text-xs text-muted-foreground">
                  Se envía a SUNAT y le llega a {customerFirstName}. La devolución del dinero se
                  anota aparte, en Pagos.
                </p>
              )}
              {correctionError ? (
                <p role="alert" className="text-sm text-destructive">
                  {correctionError}
                </p>
              ) : null}
              <div className="-mx-5 mt-1 flex flex-wrap justify-end gap-2 border-t px-5 py-3">
                {!isPartial && (
                  <Button
                    type="button"
                    variant="outline"
                    className="rounded-lg border-border bg-background"
                    onClick={closeCorrection}
                  >
                    Ahora no
                  </Button>
                )}
                <Button
                  type="submit"
                  className="rounded-lg"
                  disabled={action.isPending || correcting}
                >
                  {isPartial ? `Emitir por ${fiscalMoney(selectedTotal)}` : correctionLabel}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
      {pdf.error || resend.error || recover.error ? (
        <p role="alert" className="text-sm text-destructive">
          {(pdf.error ?? resend.error ?? recover.error)?.message}
        </p>
      ) : null}
    </Block>
  )
}
