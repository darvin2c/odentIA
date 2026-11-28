import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { MessageCircle } from "lucide-react"
import { api } from "../lib/api"
import { useStoreContext } from "../tiendas"

/**
 * «Que Sofi le avise» (lienzo de Pedidos, decisión 31): viene marcada y el texto se ve antes de
 * confirmar; sin marcar, a la clienta no le llega nada. El texto lo arma el servidor con la misma
 * función que lo escribe (`noticeText` de `apps/api/src/pedidos.ts`): la pantalla no lo redacta.
 * Mientras WhatsApp no esté conectado, el aviso queda escrito en el pedido, sin enviar.
 */

export type NoticeAsk =
  | { tipo: "confirmar"; paymentId: string; receivedCents?: number | null }
  | { tipo: "no_coincide"; paymentId: string }
  | { tipo: "pasar"; deliverOn: string; slot?: { start: number; end: number } | null }

export interface NoticePreview {
  text: string | null
  /** Lo que faltaría cobrar tras confirmar y cómo: Sofi con su link, por el mismo medio, o en el saldo. */
  rest: { cents: number; via: "link" | "medio" | "al_recibir" | "saldo"; method: string } | null
  /** Al confirmar, queda pagado (nada falta y nada espera a una persona). */
  paid: boolean
  /** Lo que seguiría esperando a una persona (otra captura). */
  pendingCents: number
}

/** El texto del aviso para lo elegido, sin guardar nada. */
export function useNoticePreview(orderId: string, ask: NoticeAsk | null) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ["aviso", store.id, orderId, ask],
    queryFn: () =>
      api<NoticePreview>(`/api/tiendas/${store.id}/pedidos/${orderId}/aviso`, {
        method: "POST",
        body: ask,
      }),
    enabled: ask !== null,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
}

/** Lo que se va a hacer con un cambio o una devolución, para el texto de su aviso. */
export interface CaseNoticeAsk {
  action: "aprobar" | "decidir" | "recibido" | "revision" | "devolver"
  pickupOn?: string | null
  decision?: "si" | "no"
  note?: string
  via?: "medio" | "pasarela"
  /** «Ya lo devolví»: el medio con que se devolvió, para decirlo en el aviso. */
  methodId?: string | null
}

/**
 * El texto del aviso de un paso del cambio o la devolución, sin guardar nada: lo arma el servidor
 * con la misma función que lo escribe (`POST …/vueltas/:caseId/aviso`).
 */
export function useCaseNoticePreview(caseId: string, ask: CaseNoticeAsk | null) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ["aviso-vuelta", store.id, caseId, ask],
    queryFn: () =>
      api<{ text: string | null }>(`/api/tiendas/${store.id}/vueltas/${caseId}/aviso`, {
        method: "POST",
        body: ask,
      }),
    enabled: ask !== null,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  })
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
