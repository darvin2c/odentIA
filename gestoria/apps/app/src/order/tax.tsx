import { Badge, Button, Input } from "@odentia/ui"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@odentia/ui/components/dialog"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { api } from "../lib/api"
import type { OrderDetail } from "../lib/orders"
import { money } from "../lib/store"
import { useStoreContext } from "../stores"
import { Block } from "./parts"

type Correction = "void" | "credit_note"
type CorrectionView = {
  kind: Correction
  alreadyPartial: boolean
  lines: Array<{ index: number; label: string; quantity: number }>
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
  const [reason, setReason] = useState("")
  const [saleForm, setSaleForm] = useState(false)
  const [dni, setDni] = useState("")
  const [name, setName] = useState("")
  const [resendId, setResendId] = useState(() => crypto.randomUUID())
  const [partial, setPartial] = useState(false)
  const [quantities, setQuantities] = useState<Record<number, number>>({})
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
  const action = useMutation({
    mutationFn: (kind?: Correction) =>
      api(kind ? `${base}/correction` : base, {
        method: "POST",
        body: kind
          ? {
              kind,
              reason,
              ...(partial || query.data?.correction?.alreadyPartial
                ? {
                    items: Object.entries(quantities)
                      .filter(([, quantity]) => quantity > 0)
                      .map(([index, quantity]) => ({ index: Number(index), quantity })),
                  }
                : {}),
            }
          : {
              ...(!order.paid ? { allowUnpaid: true } : {}),
              ...(dni ? { dni, name } : {}),
              ...(query.data?.documents.at(-1)?.state === "rejected"
                ? { retryRejected: true }
                : {}),
            },
      }),
    onSuccess: async () => {
      setConfirm(false)
      setReason("")
      setPartial(false)
      setQuantities({})
      setSaleForm(false)
      await query.refetch()
    },
  })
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
  const isPartial = partial || Boolean(data.correction?.alreadyPartial)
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
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            action.mutate(undefined)
          }}
        >
          {!order.paid ? (
            <p role="status" className="text-sm">
              Este pedido aún no está pagado.
            </p>
          ) : null}
          {!order.invoice ? (
            <>
              <label className="grid gap-1 text-sm">
                DNI
                <Input
                  value={dni}
                  inputMode="numeric"
                  pattern="[0-9]{8}"
                  maxLength={8}
                  required={order.totalCents > 70_000}
                  onChange={(event) => setDni(event.currentTarget.value)}
                />
              </label>
              {dni ? (
                <label className="grid gap-1 text-sm">
                  Nombre de la clienta
                  <Input
                    value={name}
                    required
                    onChange={(event) => setName(event.currentTarget.value)}
                  />
                </label>
              ) : null}
            </>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setSaleForm(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={action.isPending}>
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
        <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
            <DialogTitle>{correctionLabel}</DialogTitle>
            <DialogDescription>
              {
                data.documents.find((doc) => doc.kind === "receipt" || doc.kind === "invoice")
                  ?.number
              }
              {" · "}
              {money(order.totalCents, order.currency)}
            </DialogDescription>
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                action.mutate(correction)
              }}
            >
              <p className="text-sm">Al confirmar, se enviará la solicitud a SUNAT.</p>
              {correction === "credit_note" && !data.correction?.alreadyPartial ? (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={partial}
                    onChange={(event) => setPartial(event.currentTarget.checked)}
                  />
                  Devolución parcial
                </label>
              ) : null}
              {isPartial
                ? data.correction?.lines.map((line) => (
                    <label
                      key={line.index}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <span>
                        {line.label}{" "}
                        <span className="text-muted-foreground">· quedan {line.quantity}</span>
                      </span>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={line.quantity}
                        className="w-20"
                        value={quantities[line.index] ?? 0}
                        onChange={(event) =>
                          setQuantities({
                            ...quantities,
                            [line.index]: Number(event.currentTarget.value),
                          })
                        }
                      />
                    </label>
                  ))
                : null}
              <label className="grid gap-1 text-sm">
                Motivo
                <Input
                  value={reason}
                  onChange={(event) => setReason(event.currentTarget.value)}
                  minLength={3}
                  maxLength={100}
                  required
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => setConfirm(false)}>
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  disabled={
                    action.isPending ||
                    reason.trim().length < 3 ||
                    (isPartial && !Object.values(quantities).some((quantity) => quantity > 0))
                  }
                >
                  {correctionLabel}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
      {action.error || pdf.error || resend.error || recover.error ? (
        <p role="alert" className="text-sm text-destructive">
          {(action.error ?? pdf.error ?? resend.error ?? recover.error)?.message}
        </p>
      ) : null}
    </Block>
  )
}
