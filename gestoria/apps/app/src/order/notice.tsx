import type { CheckboxFieldProps } from "@odentia/ui-patterns"
import { keepPreviousData, type UseQueryResult, useQuery } from "@tanstack/react-query"
import { MessageCircle } from "lucide-react"
import type { ReactNode } from "react"
import { api } from "../lib/api"
import type { MissedMotive } from "../lib/orders"
import { useStoreContext } from "../stores"

/**
 * «Que Sofi le avise» (lienzo de Pedidos, decisión 31): viene marcada y el texto se ve antes de
 * confirmar; sin marcar, a la clienta no le llega nada. El texto lo arma el servidor con la misma
 * función que lo escribe (`noticeText` de `apps/api/src/pedidos.ts`): la pantalla no lo redacta.
 * Mientras WhatsApp no esté conectado, el aviso queda escrito en el pedido, sin enviar.
 */

export type NoticeAsk =
  | { type: "confirm"; paymentId: string; receivedCents?: number | null }
  | { type: "mismatch"; paymentId: string }
  | { type: "reschedule"; deliverOn: string; slot?: { start: number; end: number } | null }
  | {
      type: "not_delivered"
      motive: MissedMotive
      deliverOn?: string
    }

export interface NoticePreview {
  text: string | null
  /** Lo que faltaría cobrar tras confirmar y cómo: Sofi con su link, por el mismo medio, o en el saldo. */
  rest: { cents: number; via: "link" | "method" | "on_delivery" | "balance"; method: string } | null
  /** Al confirmar, queda pagado (nada falta y nada espera a una persona). */
  paid: boolean
  /** Lo que seguiría esperando a una persona (otra captura). */
  pendingCents: number
  /** «No se entregó»: el cargo del viaje que dejaría (dinero), según la regla de la tienda. */
  tripCents?: number
  /** Y por qué: la regla de la tienda y si es la primera vez que este pedido no se entrega. */
  tripNote?: string
}

/** Lo que se va a hacer con un cambio o una devolución, para el texto de su aviso. */
export interface CaseNoticeAsk {
  action: "approve" | "decide" | "received" | "review" | "refund"
  pickupOn?: string | null
  decision?: "yes" | "no"
  note?: string
  via?: "original_method" | "gateway"
  /** Al revisar con «ella elige»: lo que eligió. */
  wants?: "store_credit" | "original_method"
  /** «Ya lo devolví»: el medio con que se devolvió, para decirlo en el aviso. */
  methodId?: string | null
}

/**
 * El texto del aviso para lo elegido, sin guardar nada: el de un pedido
 * (`…/orders/:id/notice-preview`) o el de un paso de su cambio o devolución
 * (`…/returns/:id/notice-preview`). Lo arma el servidor con la misma función que lo escribe.
 */
export function useNoticePreview(
  of: { order: string },
  ask: NoticeAsk | null,
): UseQueryResult<NoticePreview>
export function useNoticePreview(
  of: { caseId: string },
  ask: CaseNoticeAsk | null,
): UseQueryResult<{ text: string | null }>
export function useNoticePreview(
  of: { order: string } | { caseId: string },
  ask: NoticeAsk | CaseNoticeAsk | null,
) {
  const { store } = useStoreContext()
  const url =
    "order" in of
      ? `/api/stores/${store.id}/orders/${of.order}/notice-preview`
      : `/api/stores/${store.id}/returns/${of.caseId}/notice-preview`
  return useQuery({
    queryKey: ["aviso", store.id, url, ask],
    queryFn: () =>
      api<NoticePreview | { text: string | null }>(url, {
        method: "POST",
        body: ask,
      }),
    enabled: ask !== null,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
}

/**
 * «Que Sofi le avise» entero, dentro de `form.AppField name="notify"`: la casilla común marcada y,
 * debajo, el texto del aviso cuando llega el de lo último elegido (mientras, «Armando el aviso…»).
 * Lee la casilla de su campo: quien la usa no se suscribe a todo el formulario.
 */
export function NoticeField({
  field,
  preview,
}: {
  field: {
    state: { value: boolean }
    CheckboxField: (props: CheckboxFieldProps) => ReactNode
  }
  preview: Pick<UseQueryResult<{ text: string | null }>, "data" | "isPlaceholderData" | "isError">
}) {
  const ready = preview.data && !preview.isPlaceholderData ? preview.data : undefined
  return (
    <div className="flex flex-col gap-2 rounded-xl border p-3">
      <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />
      <NoticeText
        on={field.state.value}
        text={ready?.text}
        loading={!ready && !preview.isError}
        failed={preview.isError}
      />
    </div>
  )
}

/**
 * La casilla con el texto a la vista. Va dentro de `form.AppField name="notify"` con el campo común
 * (`field.CheckboxField`); esto es lo que se ve debajo cuando está marcada.
 */
export function NoticeText({
  on,
  text,
  loading,
  failed,
}: {
  on: boolean
  text: string | null | undefined
  loading?: boolean
  /** No se pudo pedir el texto: no se dice que no hay aviso. */
  failed?: boolean
}) {
  if (!on) return null
  if (!text)
    return (
      <p className="ml-7 text-sm text-muted-foreground">
        {failed
          ? "Ahora no se pudo mostrar el aviso. Si lo dejas marcado, queda escrito en el pedido, sin enviar."
          : loading
            ? "Armando el aviso…"
            : "Con esto no hay aviso para la clienta."}
      </p>
    )
  return (
    <p className="ml-7 flex items-start gap-1.5 rounded-lg bg-muted px-3 py-2 text-sm">
      <MessageCircle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="sr-only">Lo que dirá el aviso: </span>«{text}»
      </span>
    </p>
  )
}

export const NOTICE_LABEL = "Que Sofi le avise"
export const NOTICE_HELP =
  "Si no lo marcas, no le llega nada. Mientras WhatsApp no esté conectado, el aviso queda escrito en el pedido, sin enviar."
