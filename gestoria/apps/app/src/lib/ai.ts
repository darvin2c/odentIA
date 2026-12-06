import { toast } from "@odentia/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef } from "react"
import { ApiError, api } from "./api"
import type { Sheet } from "./product"

/**
 * La IA de fotos en la pantalla (lienzo «La ficha del producto», decisiones 3, 7, 9 y 10): mira
 * las fotos y propone; nada se guarda hasta que una persona lo usa (✦ Usar, Cambiar, Descartar,
 * «Aplicar todos»). La pantalla no decide nada: muestra lo que dice el servidor (`proposals.ts`)
 * y le pide usar o descartar.
 */

export type ProposalKind =
  | "name"
  | "category"
  | "industry"
  | "description"
  | "tagline"
  | "occasions"
  | "new_type"
  | "keywords"
  | "color"
  | "group"
  | "field"
  | "question"

export interface ColorValue {
  name: string
  hex: string
  hex2: string | null
  photos: string[]
}

/** Un tipo nuevo que propone la IA (D8): su nombre y los nombres de sus preguntas. */
export interface NewTypeValue {
  name: string
  questions: { label: string; type: "text" | "option"; options?: string[] }[]
}

export interface Proposal {
  id: string
  /** `nombre`, `field:material`, `question:horma`… */
  field: string
  kind: ProposalKind
  value: unknown
  reason: string
  /** `note`: sale de lo que la tienda le contó a la IA («Lo dijiste tú»); nulo: de las fotos. */
  source?: "note" | null
  state: "proposed" | "used" | "changed" | "discarded"
  productId: string | null
  itemId: string | null
  loadId: string | null
  /** En un producto de una carga: se usa en la ficha, al crear el producto. */
  waitsForProduct: boolean
  createdBy: string | null
  createdAt: string
}

export type CapReason = "sin_ia" | "tope" | "saldo" | "sin_acceso"

/** Si la IA puede mirar ahora y, si no, qué decirle a la persona (sigue a mano). */
export interface Cap {
  available: boolean
  reason: CapReason | null
  used: number
  cap: number
  left: number
  message: string | null
}

export interface LastLook {
  id: string
  state: "looking" | "done" | "failed"
  failure: string | null
  /** La persona la detuvo: no se avisa como error. */
  stopped?: boolean
  notice: string | null
  photos: number
  requestedAt: string
}

export interface ProductProposals {
  proposals: Proposal[]
  decided: Proposal[]
  look: LastLook | null
  cap: Cap
  canDecide: boolean
}

export interface LoadProposals {
  proposals: Proposal[]
  look: LastLook | null
  cap: Cap
}

export const PROPOSALS_KEY = (storeId: string, productId: string) => [
  "propuestas",
  storeId,
  productId,
]
export const LOAD_PROPOSALS_KEY = (storeId: string, loadId: string) => [
  "propuestas-carga",
  storeId,
  loadId,
]

/** La clave del dato de `field:material` o `question:material`. */
export const keyOf = (field: string) => field.slice(field.indexOf(":") + 1)

export function useProductProposals(storeId: string, productId: string) {
  return useQuery({
    queryKey: PROPOSALS_KEY(storeId, productId),
    queryFn: () => api<ProductProposals>(`/api/stores/${storeId}/products/${productId}/ai`),
    // Mientras la IA mira (en otra pestaña, o una que no se alcanzó a detener), lo que proponga
    // aparece solo.
    refetchInterval: (query) => (query.state.data?.look?.state === "looking" ? 3000 : false),
  })
}

export function useLoadProposals(storeId: string, loadId: string | null) {
  return useQuery({
    queryKey: LOAD_PROPOSALS_KEY(storeId, loadId ?? ""),
    queryFn: () => api<LoadProposals>(`/api/stores/${storeId}/imports/${loadId}/ai`),
    enabled: !!loadId,
  })
}

export function useCap(storeId: string) {
  return useQuery({
    queryKey: ["ia-tope", storeId],
    queryFn: () => api<{ cap: Cap }>(`/api/stores/${storeId}/ai`).then((r) => r.cap),
  })
}

/** Usar (o cambiar, con `value`) una propuesta: devuelve la ficha o el producto de la carga. */
export function applyProposal(storeId: string, id: string, value?: unknown) {
  return api<{ result: unknown }>(`/api/stores/${storeId}/ai/proposals/${id}/use`, {
    method: "POST",
    body: value === undefined ? {} : { value },
  }).then((r) => r.result)
}

export function discardProposal(storeId: string, id: string) {
  return api(`/api/stores/${storeId}/ai/proposals/${id}/discard`, { method: "POST" })
}

/** De dónde sale el texto: el servidor lee su ficha. Sin ninguno (la política de cambios), sin ficha. */
export interface ImproveFrom {
  productId?: string
  draftId?: string
}

export interface ImproveOutcome {
  text: string | null
  unchanged: boolean
  why: string | null
  /** Los datos de la ficha que usó: «cuero», «calza normal», «tallas 38 a 42». */
  used: string[]
}

export function improveText(
  storeId: string,
  text: string,
  max?: number,
  from?: ImproveFrom,
  signal?: AbortSignal,
) {
  return api<ImproveOutcome>(`/api/stores/${storeId}/ai/improve-text`, {
    method: "POST",
    body: { text, ...(max ? { max } : {}), ...from },
    ...(signal ? { signal } : {}),
  })
}

/** «Usé lo de tu ficha: cuero, calza normal, tallas 38 a 42» (nada si no usó nada). */
export function usedLine(used: string[]): string | null {
  return used.length ? `Usé lo de tu ficha: ${used.join(", ")}` : null
}

/**
 * Lo que le falta a un producto y la tienda puede contarle a la IA con un toque («+ Material»): los
 * datos del rubro, «Ideal para» y cómo la buscan. Nunca el precio, las tallas ni el stock.
 */
export function noteHints(sheet: Pick<Sheet, "readiness">): string[] {
  return sheet.readiness.items
    .filter(
      (i) => !i.ok && (i.id.startsWith("dato:") || i.id === "occasions" || i.id === "palabras"),
    )
    .map((i) => i.label)
}

/** Suma «<dato>: » a lo que la tienda ya escribió en la caja, en su propio renglón. */
export function addHint(note: string, label: string): string {
  const line = `${label}: `
  const text = note.trimEnd()
  const has = text
    .split("\n")
    .some((l) => l.trim().toLocaleLowerCase("es").startsWith(line.trim().toLocaleLowerCase("es")))
  if (has) return note
  return text ? `${text}\n${line}` : line
}

/**
 * Lo de la ficha: mirar las fotos, usar, descartar y «Aplicar todos». Cada uso devuelve la ficha
 * como quedó, que reemplaza la de la pantalla (y su borrador, que ya se guardó antes).
 */
export function useProductSheetProposals(
  storeId: string,
  productId: string,
  options: { beforeUse: () => Promise<void>; onSheet: (sheet: Sheet) => void },
) {
  const queryClient = useQueryClient()
  const key = PROPOSALS_KEY(storeId, productId)
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: key })
    void queryClient.invalidateQueries({ queryKey: ["ia-tope", storeId] })
    void queryClient.invalidateQueries({ queryKey: ["historial", storeId, productId] })
  }
  // «Detener» le pide al servidor que corte la consulta al modelo y deja de esperar la respuesta.
  const cut = useRef<AbortController | null>(null)
  const stopping = useRef<Promise<{ stopped: number } | null> | null>(null)
  const look = useMutation({
    // `note`: lo que la tienda le cuenta a la IA; sin él (pantalla sin caja), queda la guardada.
    // Sin nada, la IA mira solo las fotos nuevas (la mirada sola); un botón tocado pide todas.
    mutationFn: (ask?: { note?: string; all?: boolean }) => {
      const controller = new AbortController()
      cut.current = controller
      const body =
        ask?.note !== undefined ? { note: ask.note } : ask?.all ? { all: true } : undefined
      return api<ProductProposals>(`/api/stores/${storeId}/products/${productId}/ai`, {
        method: "POST",
        ...(body ? { body } : {}),
        signal: controller.signal,
      })
    },
    onSuccess: (data) => {
      queryClient.setQueryData(key, data)
      void queryClient.invalidateQueries({ queryKey: ["ia-tope", storeId] })
      const n = data.proposals.length
      toast.success(
        n ? `La IA propone ${n} ${n === 1 ? "cosa" : "cosas"}` : "La IA no tiene nada que proponer",
      )
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === "NO_NEW_PHOTOS") {
        toast.info("La IA ya miró todas tus fotos.")
        return
      }
      if (!(error instanceof ApiError && error.code === "STOPPED")) {
        refresh()
        toast.error(error.message)
        return
      }
      // Si la IA alcanzó a terminar justo al detener, lo propuesto ya está guardado y se ve.
      const stop = await stopping.current
      const after = await api<ProductProposals>(
        `/api/stores/${storeId}/products/${productId}/ai`,
      ).catch(() => null)
      if (after) queryClient.setQueryData(key, after)
      refresh()
      toast.info(
        after?.look?.state === "done"
          ? FINISHED_TEXT
          : stop?.stopped || after?.look?.state !== "looking"
            ? STOPPED_TEXT
            : NOT_STOPPED_TEXT,
      )
    },
    onSettled: () => {
      cut.current = null
    },
  })
  const use = useMutation({
    mutationFn: async ({ id, value }: { id: string; value?: unknown }) => {
      await options.beforeUse()
      return api<{ result: Sheet }>(`/api/stores/${storeId}/ai/proposals/${id}/use`, {
        method: "POST",
        body: value === undefined ? {} : { value },
      })
    },
    onSuccess: ({ result }) => {
      options.onSheet(result)
      refresh()
    },
    onError: (error) => {
      refresh()
      toast.error(error.message)
    },
  })
  const discard = useMutation({
    mutationFn: (id: string) => discardProposal(storeId, id),
    onSuccess: refresh,
    onError: (error) => {
      refresh()
      toast.error(error.message)
    },
  })
  const all = useMutation({
    // `ids`: solo las propuestas que la pantalla muestra; sin ellos, las que el servidor decide.
    mutationFn: async (ids?: string[]) => {
      await options.beforeUse()
      return api<{
        applied: number
        skipped: { id: string; field: string; message: string }[]
        product: Sheet
      }>(`/api/stores/${storeId}/products/${productId}/ai/apply-all`, {
        method: "POST",
        ...(ids ? { body: { ids } } : {}),
      })
    },
    onSuccess: (data) => {
      options.onSheet(data.product)
      refresh()
      if (data.skipped.length)
        toast.warning(
          `Usé ${data.applied}. ${data.skipped.length === 1 ? "Una no se pudo" : `${data.skipped.length} no se pudieron`}: ${data.skipped[0]!.message}`,
        )
      else toast.success(data.applied === 1 ? "Usé 1 propuesta" : `Usé ${data.applied} propuestas`)
    },
    onError: (error) => {
      refresh()
      toast.error(error.message)
    },
  })
  const stop = () => {
    if (!cut.current) return
    stopping.current = api<{ stopped: number }>(
      `/api/stores/${storeId}/products/${productId}/ai/stop`,
      { method: "POST" },
    ).catch(() => null)
    cut.current.abort()
  }
  return { look, use, discard, all, stop }
}

/** Lo que se dice al tocar «Detener»: no propone nada y se puede pedir otra vez. */
export const STOPPED_TEXT = "Detuviste a la IA. Puedes pedirle que mire otra vez cuando quieras."
/** Si al tocar «Detener» la IA ya había terminado: lo propuesto se muestra igual. */
export const FINISHED_TEXT = "La IA alcanzó a terminar antes de detenerla: revisa lo que propone."
/** Si no se pudo cortar (el servidor no la encontró mirando): lo que proponga aparecerá solo. */
export const NOT_STOPPED_TEXT =
  "No alcancé a detener a la IA. Si propone algo, aparece aquí; nada se usa sin que lo elijas."
