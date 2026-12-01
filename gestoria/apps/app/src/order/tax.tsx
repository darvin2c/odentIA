import { Badge, Button, Input } from "@odentia/ui"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { api } from "../lib/api"
import type { OrderDetail } from "../lib/orders"
import { useStoreContext } from "../stores"
import { Block } from "./parts"

type Correction = "void" | "credit_note"
type Document = {
  id: string
  kind: "receipt" | "invoice" | Correction
  state: keyof typeof statuses
  live: boolean
  number: string | null
  problem: string | null
  canRetry: boolean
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
  const base = `/api/stores/${store.id}/orders/${order.id}/tax-documents`
  const query = useQuery({
    queryKey: ["tax-documents", store.id, order.id],
    enabled: store.country === "PE" && store.permissions.includes("sales.handle") && !order.test,
    queryFn: () =>
      api<{ documents: Document[]; enabledSince: string | null; correction: Correction | null }>(
        base,
      ),
    refetchInterval: 15_000,
  })
  const action = useMutation({
    mutationFn: (kind?: Correction) =>
      api(kind ? `${base}/correction` : base, {
        method: "POST",
        body: kind
          ? { kind, reason }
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
      setSaleForm(false)
      await query.refetch()
    },
  })
  const data = query.data
  if (!data?.enabledSince || order.createdAt < data.enabledSince) return null
  const correction = data.correction
  const latest = data.documents.at(-1)
  const mayReissue = store.permissions.includes("settings") && latest?.state === "rejected"
  const canIssue =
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
        </div>
      ))}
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
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            action.mutate(correction)
          }}
        >
          <p className="text-sm">Al confirmar, se enviará la solicitud a SUNAT.</p>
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
            <Button type="submit" disabled={action.isPending}>
              {correctionLabel}
            </Button>
          </div>
        </form>
      ) : null}
      {action.error ? (
        <p role="alert" className="text-sm text-destructive">
          {action.error.message}
        </p>
      ) : null}
    </Block>
  )
}
