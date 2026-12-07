import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  toast,
} from "@shared/ui"
import {
  ErrorState,
  SubmitButton,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Check,
  Eraser,
  MoreHorizontal,
  Palette,
  Play,
  Sparkles,
  Star,
  Trash2,
  Video,
} from "lucide-react"
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { CATALOG_KEY } from "../catalog"
import { ApiError, api } from "../lib/api"
import {
  CutoutError,
  cutoutEngine,
  type Engine,
  FIRST_DOWNLOAD_MB,
  modelSaved,
  removeBackground,
} from "../lib/background-removal"
import { useLookWait, waitText } from "../lib/look-wait"
import {
  duration,
  isVideoFile,
  MAX_PHOTOS,
  MEDIA_KEY,
  MEDIA_OFF,
  type MediaPhoto,
  type MediaVideo,
  moveItem,
  prepareVideo,
  useProductMedia,
  VideoProblem,
} from "../lib/media"
import { usePhotoQueue } from "../lib/photo-queue"
import type { GridRow, Sheet } from "../lib/product"
import { Photo } from "../parts"
import { useProductSheetAi } from "./ai"
import { useProductSheetContext } from "./context"
import { PRODUCT_KEY } from "./details"
import { Section, Swatch } from "./parts"
import { removeWithUndo, useRemovedSoon } from "./pending-removal"
import { AddTile, PhotoCaption, PhotoFrame, PhotoGrid, PhotoStart } from "./photo-parts"
import { PhotoViewer, type ViewerPhoto } from "./photo-viewer"
import { QueuedPhotoTile } from "./queued-photo"

/**
 * «Fotos y videos» de la ficha (prototipo `product/photos.tsx`; ADR 0236; lienzo «Catálogo, todos
 * saben lo que falta», tablero 05). Una fila de cuadros iguales (`photo-parts.tsx`, la misma que
 * «Producto nuevo»): la primera foto es la portada (★), el color va bajo cada foto y «Agregar» es
 * un cuadro más. Se agregan soltando, pegando (Ctrl+V) o eligiendo; se ordenan arrastrando o con
 * Alt y las flechas. Tocar una foto la abre en grande (`photo-viewer.tsx`), y ahí están «Hacer
 * portada», «Cambiar color» y «Quitar» (que da unos segundos de «Deshacer» antes de borrar:
 * `pending-removal.ts`). Una por color es la que manda Sofi. El video corto va al final.
 * La foto sin fondo es una propuesta: se ve solo si hay una, con «Usar esta» o «Dejar la original».
 * Se pide con «Quitar el fondo», en las acciones de la foto en grande, y se hace en el equipo de la
 * persona (`lib/background-removal.ts`): nunca sola.
 */

/**
 * El color cuya foto manda Sofi: la primera de ese color, en el orden de las fotos. Un color sin
 * fotos suyas manda la que se eligió en el color.
 */
function sofiRowOf(
  rows: GridRow[],
  photos: { id: string; colorId: string | null }[],
  photoId: string,
): GridRow | undefined {
  return rows.find((r) => {
    const own = photos.find((p) => p.colorId === r.id)
    return own ? own.id === photoId : r.photoId === photoId
  })
}

/** El color al que pertenece una foto (o un video): el que le puso la tienda. */
function colorOf(sheet: Sheet, colorId: string | null) {
  return colorId ? sheet.colors.find((c) => c.id === colorId) : undefined
}

/** Lo que pasa al subir: cuántas van y, en un video, cuánto falta para tenerlo listo. */
type Upload = { done: number; total: number; video?: number } | null

const CUTOUT_ENGINE_KEY = ["cutout-engine"]

/** Lo que se dice antes y mientras se quita el fondo: dónde se hace, cuánto tarda y cuánto baja. */
function cutoutNote(engine: Engine, first: boolean) {
  const where =
    engine === "cpu"
      ? "En este equipo se usa el procesador: tarda más, puede tomar un minuto o más. Puedes seguir trabajando sin cerrar ni recargar la pestaña."
      : "Se hace en tu equipo, sin mandar la foto a ningún servicio."
  return first
    ? `${where} La primera vez se baja la herramienta (unos ${FIRST_DOWNLOAD_MB[engine]} MB, mejor con wifi).`
    : where
}

function useMediaActions() {
  const { sheet, store } = useProductSheetContext()
  const queryClient = useQueryClient()
  const [off, setOff] = useState(false)
  const [progress, setProgress] = useState<Upload>(null)
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: PRODUCT_KEY(store.id, sheet.id) }),
      queryClient.invalidateQueries({ queryKey: MEDIA_KEY(store.id, sheet.id) }),
    ])
    await queryClient.invalidateQueries({ queryKey: CATALOG_KEY(store.id), refetchType: "none" })
  }
  const fail = (error: unknown) => {
    if (error instanceof ApiError && error.code === MEDIA_OFF) setOff(true)
    else toast.error(error instanceof Error ? error.message : "No se pudo subir")
  }
  // Las fotos suben de a una por la cola (`lib/photo-queue.ts`); aquí, solo el video.
  const upload = useMutation({
    mutationFn: async (videos: File[]) => {
      if (videos.length > 1) toast.info("Un video por vez: se sube el primero.")
      const [video] = videos
      if (!video) return { silenced: false }
      setProgress({ done: 0, total: 1 })
      const ready = await prepareVideo(video, (part) =>
        setProgress({ done: 0, total: 1, video: part }),
      )
      const form = new FormData()
      form.set("video", ready.video, "video.mp4")
      form.set("poster", ready.poster, "poster.jpg")
      await api(`/api/stores/${store.id}/products/${sheet.id}/videos`, {
        method: "POST",
        form,
      })
      return { silenced: ready.silenced }
    },
    onSuccess: async (result) => {
      setProgress(null)
      setOff(false)
      await refresh()
      toast.success("Agregaste el video")
      if (result.silenced)
        toast.warning("El video quedó sin sonido", {
          description:
            "Este navegador no puede preparar su audio. Para que suene, quítalo y súbelo desde Chrome o Edge al día.",
          duration: 12_000,
        })
    },
    onError: async (error) => {
      setProgress(null)
      await refresh()
      if (error instanceof VideoProblem) toast.error(error.message)
      else fail(error)
    },
  })
  const queue = usePhotoQueue(
    `producto:${store.id}:${sheet.id}`,
    async (blob, colorId, _name, onProgress) => {
      await api(
        `/api/stores/${store.id}/products/${sheet.id}/photos${colorId ? `?color=${encodeURIComponent(colorId)}` : ""}`,
        {
          method: "POST",
          raw: { type: blob.type || "image/jpeg", data: blob },
          onUploadProgress: (sent, total) => onProgress(total ? sent / total : 0),
        },
      )
    },
    { onUploaded: () => void refresh(), onOff: () => setOff(true) },
  )
  const patch = useMutation({
    // `quiet`: quien lo pide dice el error en su campo (el nombre del video), sin aviso suelto.
    mutationFn: (input: { path: string; body: unknown; done: string; quiet?: boolean }) =>
      api(input.path, { method: "PATCH", body: input.body }),
    onSuccess: async (_, input) => {
      await refresh()
      toast.success(input.done)
    },
    onError: async (error, input) => {
      await refresh()
      if (!input.quiet) fail(error)
    },
  })
  const remove = useMutation({
    mutationFn: (input: { path: string; done: string }) => api(input.path, { method: "DELETE" }),
    onSuccess: async (_, input) => {
      await refresh()
      toast.success(input.done)
    },
    onError: (error) => fail(error),
  })
  // Se mira antes de pedirlo, para avisar en el menú si aquí va a tardar. No baja nada.
  const engine = useQuery({
    queryKey: CUTOUT_ENGINE_KEY,
    queryFn: cutoutEngine,
    staleTime: Number.POSITIVE_INFINITY,
    networkMode: "always",
  })
  /**
   * «Quitar el fondo»: en este equipo, sobre la copia de la vitrina; lo que se sube es la propuesta,
   * que la persona usa o deja. Si el equipo no puede, lo dice y no se toca nada en el servidor.
   */
  const cutout = useMutation({
    mutationFn: async (photoId: string) => {
      const first = !(await modelSaved())
      let note = cutoutNote((await cutoutEngine()) ?? "cpu", first)
      const id = toast.loading("Quitando el fondo…", { description: note })
      try {
        const original = await api<Blob>(`/api/stores/${store.id}/photos/${photoId}`, {
          as: "blob",
        })
        const ready = await removeBackground(original, (s) => {
          if (s.step === "slower") note = cutoutNote("cpu", false)
          toast.loading(
            s.step === "downloading"
              ? `Bajando la herramienta… ${Math.round(s.part * 100)} %`
              : s.step === "slower"
                ? "La placa de video no pudo: sigue con el procesador…"
                : "Quitando el fondo…",
            { id, description: note },
          )
        })
        await api(`/api/stores/${store.id}/photos/${photoId}/remove-background`, {
          method: "POST",
          raw: { type: ready.type, data: ready },
        })
      } finally {
        toast.dismiss(id)
      }
    },
    onSuccess: async () => {
      await refresh()
      toast.success("Listo: la foto sin fondo es una propuesta", {
        description: "Toca «Sin fondo» en la foto para usarla o dejar la original.",
      })
    },
    onError: (error) => {
      if (error instanceof CutoutError) toast.error(error.message, { duration: 12_000 })
      else fail(error)
    },
    // Si la placa de video falló, el menú avisa desde ahora que tarda.
    onSettled: () => queryClient.invalidateQueries({ queryKey: CUTOUT_ENGINE_KEY }),
  })
  const slowCutout = engine.data === "cpu"
  return { upload, queue, patch, remove, cutout, slowCutout, off, progress, refresh, fail }
}

/** Pegar una foto con Ctrl+V en la ficha (fuera de un campo de texto). */
function usePaste(enabled: boolean, onFiles: (files: File[]) => void) {
  const handler = useRef(onFiles)
  handler.current = onFiles
  useEffect(() => {
    if (!enabled) return
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest("input,textarea,[contenteditable=true],[role=grid]")) return
      const files = [...(e.clipboardData?.files ?? [])]
      if (!files.length) return
      e.preventDefault()
      handler.current(files)
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [enabled])
}

/**
 * Cuándo estudia la IA las fotos (lienzo «La ficha que vende», tableros 02 y 07): sola, la primera
 * vez, cuando terminan de subir y la ficha todavía no tiene texto; después, a pedido: «Agregaste
 * 1 foto. ¿La IA vuelve a mirarlas?». Mientras estudia, el escáner barre todas las fotos a la vez,
 * porque las mira todas juntas, en una sola consulta.
 */
function useStudy(queue: { busy: boolean; done: number }) {
  const { sheet, draft } = useProductSheetContext()
  const ia = useProductSheetAi()
  const [added, setAdded] = useState(0)
  const [asked, setAsked] = useState(false)
  const was = useRef(queue.busy)
  // Las fotos que ya estaban al empezar la tanda: con las subidas, las que estudia (la última
  // puede no haber vuelto todavía en la ficha).
  const before = useRef(sheet.photos.length)
  // Terminó una tanda y falta decidir (la IA puede no estar lista todavía).
  const waiting = useRef(false)
  const canLook = ia.active && !!ia.cap?.available && !ia.asking
  const study = () => {
    setAdded(0)
    setAsked(true)
    ia.ask()
  }
  // La ficha sin escribir mira sola, pero con una espera tras la última subida (tablero 07): con
  // una foto más antes de que venza, vuelve a empezar y las mira todas juntas. «Mirar ya» la adelanta.
  const { waiting: lookWaiting, wait } = useLookWait(() => {
    if (!draft.description.trim() && !draft.tagline.trim() && ia.proposals.length === 0) study()
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: al terminar de subir una tanda, o cuando la IA ya puede mirar
  useEffect(() => {
    if (queue.busy) wait.cancel()
    if (!was.current && queue.busy) before.current = sheet.photos.length
    if (was.current && !queue.busy && queue.done > 0) waiting.current = true
    was.current = queue.busy
    if (!waiting.current || queue.busy || !canLook) return
    waiting.current = false
    const empty = !draft.description.trim() && !draft.tagline.trim() && ia.proposals.length === 0
    if (empty) wait.arm()
    else setAdded(queue.done)
  }, [queue.busy, canLook])
  return {
    studying: ia.asking,
    waiting: lookWaiting && !ia.asking,
    lookNow: wait.now,
    count: Math.max(sheet.photos.length, before.current + queue.done),
    added: canLook ? added : 0,
    failed: asked && !ia.asking && ia.look?.state === "failed" && !ia.look.stopped,
    study,
    stop: () => {
      setAsked(false)
      ia.stop()
    },
    later: () => setAdded(0),
    dismiss: () => setAsked(false),
  }
}

/** Lo que el escáner pone encima de cada foto mientras la IA las estudia (tablero 02). */
/** El escáner del color del tema sobre una foto que la IA estudia (lienzo «La ficha que vende», D3). */
export function Scanner({ delay }: { delay: number }) {
  const spark = "M12 0l2.4 9.6L24 12l-9.6 2.4L12 24l-2.4-9.6L0 12l9.6-2.4z"
  return (
    <>
      <span aria-hidden className="escaner-velo pointer-events-none absolute inset-0" />
      <span
        aria-hidden
        className="escaner-estela pointer-events-none"
        style={{ animationDelay: `${delay}s` }}
      />
      <span
        aria-hidden
        className="escaner-linea pointer-events-none"
        style={{ animationDelay: `${delay}s` }}
      />
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="escaner-chispa pointer-events-none size-4 fill-white"
        style={{ top: "30%", left: "60%", animationDelay: `${delay}s` }}
      >
        <path d={spark} />
      </svg>
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="escaner-chispa pointer-events-none size-3 fill-primary-soft"
        style={{ top: "68%", left: "24%", animationDelay: `${delay + 0.9}s` }}
      >
        <path d={spark} />
      </svg>
    </>
  )
}

export function PhotosCard() {
  const { sheet, draft, store, edit, change } = useProductSheetContext()
  const media = useProductMedia(store.id, sheet.id)
  const { upload, queue, patch, remove, cutout, slowCutout, off, progress, refresh, fail } =
    useMediaActions()
  const study = useStudy(queue)
  // Las que se quitaron y esperan su «Deshacer»: ya no se ven, y se borran al vencer.
  const removedSoon = useRemovedSoon()
  // La foto que se ve en grande (el visor), o ninguna.
  const [viewId, setViewId] = useState<string | null>(null)
  // Al soltar una foto arrastrada, el clic que sigue no la abre.
  const dropped = useRef(false)
  // Lo que quedó subiendo de otra visita sigue (tablero 03, caso 3).
  // biome-ignore lint/correctness/useExhaustiveDependencies: una vez al abrir
  useEffect(() => void queue.restore(), [])
  // «Todas» muestra el orden; cada color, sus fotos, y desde ahí se agregan a ese color.
  const colors = sheet.colors.filter((c): c is typeof c & { id: string } => Boolean(c.id))
  const [view, setView] = useState<string>("all")
  const viewColor = colors.find((c) => c.id === view) ?? null
  const rows = draft.grid?.rowName ? draft.grid.rows : []
  const input = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [order, setOrder] = useState(() => sheet.photos.map((p) => p.id))
  const [dragId, setDragId] = useState<string | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const nodes = useRef(new Map<string, HTMLElement>())
  const rects = useRef(new Map<string, { x: number; y: number }>())
  const drag = useRef<{
    id: string
    startX: number
    startY: number
    px: number
    py: number
    grabX: number
    grabY: number
    started: boolean
  } | null>(null)

  const add = (files: File[]) => {
    if (!edit) return
    const videos = files.filter(isVideoFile)
    const photos = files.filter((f) => !isVideoFile(f))
    if (!videos.length && !photos.length) return
    if (photos.length) {
      const room = Math.max(0, MAX_PHOTOS - sheet.photos.length - queue.pending)
      if (room === 0) toast(`Ya son ${MAX_PHOTOS} fotos. Quita una para agregar otra.`)
      else {
        if (photos.length > room)
          toast(`Hasta ${MAX_PHOTOS} fotos por producto: se agregan ${room}.`)
        void queue.add(photos.slice(0, room), viewColor?.id ?? null)
      }
    }
    if (videos.length && !upload.isPending) upload.mutate(videos)
  }
  usePaste(edit, add)

  // Lo guardado manda, salvo mientras se arrastra.
  const ids = sheet.photos.map((p) => p.id).join()
  useEffect(() => {
    if (!drag.current?.started) setOrder(ids.split(",").filter(Boolean))
  }, [ids])

  // Cada foto parte de donde estaba y se desliza a su lugar nuevo (FLIP).
  // biome-ignore lint/correctness/useExhaustiveDependencies: se mide al cambiar el orden
  useLayoutEffect(() => {
    const box = grid.current?.getBoundingClientRect()
    if (!box) return
    for (const [id, el] of nodes.current) {
      const r = el.getBoundingClientRect()
      const now = { x: r.left - box.left, y: r.top - box.top }
      const prev = rects.current.get(id)
      rects.current.set(id, now)
      if (id === drag.current?.id) {
        follow(id)
        continue
      }
      if (!prev || window.matchMedia("(prefers-reduced-motion: reduce)").matches) continue
      const dx = prev.x - now.x
      const dy = prev.y - now.y
      if (!dx && !dy) continue
      el.style.transition = "none"
      el.style.transform = `translate(${dx}px, ${dy}px)`
      requestAnimationFrame(() => {
        el.style.transition = "transform 300ms cubic-bezier(.2,.9,.3,1.12)"
        el.style.transform = ""
      })
    }
  }, [order.join(), sheet.photos.length])

  const byId = new Map((media.data?.photos ?? []).map((m) => [m.id, m]))
  const videos = media.data?.videos ?? []
  const photoCount = sheet.photos.length

  /** Guarda el lugar nuevo de una foto: el servidor corre las demás. */
  function commit(id: string, to: number) {
    const from = order.indexOf(id)
    if (from < 0 || from === to) return
    setOrder(moveItem(order, from, to))
    patch.mutate({
      path: `/api/stores/${store.id}/photos/${id}`,
      body: { position: to },
      done: to === 0 ? "Cambiaste la portada" : "Moviste la foto",
    })
  }

  function follow(id: string) {
    const d = drag.current
    const el = nodes.current.get(id)
    const box = grid.current?.getBoundingClientRect()
    if (!d || !el || !box) return
    const tx = d.px - d.grabX - (box.left + el.offsetLeft)
    const ty = d.py - d.grabY - (box.top + el.offsetTop)
    el.style.transition = "none"
    el.style.transform = `translate(${tx}px, ${ty}px) scale(1.04)`
  }
  function onPointerDown(e: ReactPointerEvent, id: string) {
    // Un toque nuevo nunca se pierde: solo se ignora el clic que sigue a soltar un arrastre.
    dropped.current = false
    if (!edit || e.pointerType === "touch" || e.button !== 0) return
    if ((e.target as HTMLElement).closest("[data-no-drag],[role=menuitem]")) return
    const el = nodes.current.get(id)
    const box = grid.current?.getBoundingClientRect()
    if (!el || !box) return
    drag.current = {
      id,
      startX: e.clientX,
      startY: e.clientY,
      px: e.clientX,
      py: e.clientY,
      grabX: e.clientX - (box.left + el.offsetLeft),
      grabY: e.clientY - (box.top + el.offsetTop),
      started: false,
    }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  function onPointerMove(e: ReactPointerEvent) {
    const d = drag.current
    if (!d) return
    d.px = e.clientX
    d.py = e.clientY
    if (!d.started && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return
    if (!d.started) {
      d.started = true
      setDragId(d.id)
    }
    let target = -1
    order.forEach((oid, i) => {
      if (oid === d.id) return
      const r = nodes.current.get(oid)?.getBoundingClientRect()
      if (
        r &&
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top &&
        e.clientY <= r.bottom
      )
        target = i
    })
    const from = order.indexOf(d.id)
    if (target >= 0 && target !== from) setOrder(moveItem(order, from, target))
    follow(d.id)
  }
  function onPointerUp() {
    const d = drag.current
    drag.current = null
    if (!d?.started) return
    dropped.current = true
    setTimeout(() => {
      dropped.current = false
    }, 300)
    const el = nodes.current.get(d.id)
    if (el) {
      el.style.transition = "transform 280ms cubic-bezier(.2,.9,.3,1.12)"
      el.style.transform = ""
    }
    setDragId(null)
    const to = order.indexOf(d.id)
    const from = ids.split(",").indexOf(d.id)
    if (to !== from)
      patch.mutate({
        path: `/api/stores/${store.id}/photos/${d.id}`,
        body: { position: to },
        done: to === 0 ? "Cambiaste la portada" : "Moviste la foto",
      })
  }

  const busy = upload.isPending
  const full = photoCount + queue.pending >= MAX_PHOTOS
  // Lo que se ve: sin las que se quitaron y esperan su «Deshacer».
  const visible = order.filter((id) => !removedSoon.has(id))
  const shown = viewColor
    ? visible.filter((id) => sheet.photos.find((p) => p.id === id)?.colorId === viewColor.id)
    : visible
  const queued = queue.items.filter((q) => (viewColor ? q.group === viewColor.id : true))
  const shownCount = visible.length
  const summary = `${shownCount} ${shownCount === 1 ? "foto" : "fotos"}${videos.length ? ` · ${videos.length} video` : ""}`

  /** Abre la foto en grande (no si se acaba de soltar arrastrada). */
  const openPhoto = (id: string) => {
    // El clic que llega al soltar un arrastre no abre la foto; se gasta ahí mismo.
    if (dropped.current) {
      dropped.current = false
      return
    }
    setViewId(id)
  }
  /** «Quitar»: sale de la vista y se ofrece «Deshacer»; al vencer se borra de verdad. */
  const removePhoto = (id: string) =>
    removeWithUndo({
      id,
      done: "Quitaste la foto",
      commit: async () => {
        await api(`/api/stores/${store.id}/photos/${id}`, { method: "DELETE" })
        await refresh()
      },
      onFail: fail,
    })
  const viewerPhotos: ViewerPhoto[] = shown.map((id) => {
    const m = byId.get(id)
    return {
      id,
      src: m?.urls?.storefront ?? null,
      fallback: (
        <Photo
          storeId={store.id}
          photoId={id}
          alt=""
          className="size-full rounded-none bg-transparent"
        />
      ),
      thumb: m?.urls?.thumbnail ?? null,
      color: colorOf(sheet, sheet.photos.find((p) => p.id === id)?.colorId ?? null)?.value,
      cover: visible[0] === id,
    }
  })
  /** Lo que hoy estaba en el menú «…» de cada foto: ahora abajo de la foto en grande. */
  const viewerActions = (v: ViewerPhoto) => {
    const saved = sheet.photos.find((p) => p.id === v.id)
    if (!edit || !saved) return null
    const m = byId.get(v.id)
    const at = shown.indexOf(v.id)
    const coloured = sheet.colors.filter((c) => c.id)
    return (
      <>
        {!v.cover ? (
          <Button
            type="button"
            variant="secondary"
            className="max-sm:min-h-11"
            onClick={() => commit(v.id, 0)}
          >
            <Star aria-hidden />
            Hacer portada
          </Button>
        ) : null}
        {coloured.length ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button type="button" variant="secondary" className="max-sm:min-h-11" />}
            >
              <Palette aria-hidden />
              Cambiar color
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Es del color</DropdownMenuLabel>
                {coloured.map((c) => (
                  <DropdownMenuItem
                    key={c.id}
                    onClick={() =>
                      patch.mutate({
                        path: `/api/stores/${store.id}/photos/${v.id}`,
                        body: { colorId: saved.colorId === c.id ? null : c.id },
                        done:
                          saved.colorId === c.id
                            ? "La foto vale para todos los colores"
                            : `La foto es de «${c.value}»`,
                      })
                    }
                  >
                    <Swatch hex={c.hex} hex2={c.hex2} />
                    {c.value}
                    {saved.colorId === c.id ? <Check className="ml-auto" aria-hidden /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          className="max-sm:min-h-11 text-destructive"
          onClick={() => removePhoto(v.id)}
        >
          <Trash2 aria-hidden />
          Quitar
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label="Más acciones de la foto"
                className="max-sm:size-11"
              />
            }
          >
            <MoreHorizontal aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="end" className="w-64">
            {at > 0 ? (
              <DropdownMenuItem
                onClick={() => commit(v.id, order.indexOf(shown[at - 1] as string))}
              >
                Mover antes
              </DropdownMenuItem>
            ) : null}
            {at < shown.length - 1 ? (
              <DropdownMenuItem
                onClick={() => commit(v.id, order.indexOf(shown[at + 1] as string))}
              >
                Mover después
              </DropdownMenuItem>
            ) : null}
            {m && !m.cutout ? (
              <DropdownMenuItem disabled={cutout.isPending} onClick={() => cutout.mutate(v.id)}>
                <Eraser aria-hidden />
                <span className="flex flex-col">
                  Quitar el fondo
                  {slowCutout ? (
                    <span className="text-xs font-normal text-muted-foreground">
                      En este equipo puede tardar un minuto o más
                    </span>
                  ) : null}
                </span>
              </DropdownMenuItem>
            ) : null}
            {m?.cutout === "used" ? (
              <DropdownMenuItem
                onClick={() =>
                  patch.mutate({
                    path: `/api/stores/${store.id}/photos/${v.id}/remove-background`,
                    body: { usar: false },
                    done: "Volviste a la foto original",
                  })
                }
              >
                Volver a la original
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </>
    )
  }
  const pick = (
    <input
      ref={input}
      type="file"
      // Quien solo ve (Ventas) no sube: el servidor igual lo rechaza.
      disabled={!edit}
      accept="image/jpeg,image/png,image/webp,image/heic,video/mp4,video/quicktime,video/*"
      multiple
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      onChange={(e) => {
        add([...(e.target.files ?? [])])
        e.target.value = ""
      }}
    />
  )
  const shoot = (
    <input
      ref={camera}
      type="file"
      disabled={!edit}
      accept="image/*"
      capture="environment"
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      onChange={(e) => {
        add([...(e.target.files ?? [])])
        e.target.value = ""
      }}
    />
  )

  const waitCopy = waitText({ count: study.count, first: true }, study.count)

  return (
    <Section id="fotos" title="Fotos y videos" summary={queue.summary || summary}>
      {/* Arriba solo se lee lo pendiente; cuando todas están, no dice nada. */}
      <p role="status" className={cn("text-sm text-muted-foreground", !queue.summary && "sr-only")}>
        {queue.summary}
      </p>
      {study.waiting ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-agent-border bg-agent-soft px-3 py-2.5"
        >
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">{waitCopy.title}</span>{" "}
            <span className="text-muted-foreground">{waitCopy.hint}</span>
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="touch:h-11"
            onClick={study.lookNow}
          >
            Mirar ya
          </Button>
        </div>
      ) : study.studying ? (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-2xl border border-agent-border bg-agent-soft px-3 py-2.5"
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">
              Estudiando tus {study.count} {study.count === 1 ? "foto" : "fotos"}…
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="touch:h-11"
              onClick={study.stop}
            >
              Detener
            </Button>
          </span>
          <span className="text-sm text-muted-foreground">
            Las miro todas juntas: el color, el material y los detalles, para escribirte el texto.
            Tarda unos segundos. Puedes seguir con el precio y las tallas mientras tanto.
          </span>
          <span aria-hidden className="relative h-1 overflow-hidden rounded-full bg-primary/15">
            <span className="escaner-vaiven absolute inset-y-0 w-2/5 rounded-full bg-primary" />
          </span>
        </div>
      ) : study.failed ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-3 py-2.5"
        >
          <span className="min-w-0 flex-1 text-sm font-medium">
            No pude estudiar las fotos. Tus fotos están guardadas.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="touch:h-11"
            onClick={study.study}
          >
            Reintentar
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="touch:h-11"
            onClick={() => {
              study.dismiss()
              document.getElementById("texto")?.scrollIntoView({ block: "start" })
            }}
          >
            Escribir yo
          </Button>
        </div>
      ) : study.added ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-agent-border bg-agent-soft px-3 py-2.5"
        >
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1 text-sm font-medium">
            Agregaste {study.added} {study.added === 1 ? "foto" : "fotos"}. ¿La IA vuelve a
            mirarlas?
          </span>
          <Button type="button" size="sm" className="touch:h-11" onClick={study.study}>
            Sí, mirar
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="touch:h-11"
            onClick={study.later}
          >
            Ahora no
          </Button>
        </div>
      ) : null}
      {colors.length ? (
        <div role="tablist" aria-label="Fotos por color" className="flex flex-wrap gap-1.5">
          {[
            { id: "all", value: "Todas", hex: null as string | null, hex2: null as string | null },
            ...colors,
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={view === c.id}
              onClick={() => setView(c.id)}
              className={cn(
                "flex h-8 touch:h-11 items-center gap-1.5 rounded-full border px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                view === c.id
                  ? "border-primary bg-primary-soft font-medium text-primary-soft-foreground"
                  : "hover:bg-muted",
              )}
            >
              {c.hex ? <Swatch hex={c.hex} hex2={c.hex2} /> : null}
              {c.value}
              {c.id !== "all" && !sheet.photos.some((p) => p.colorId === c.id) ? (
                <span className="font-normal text-muted-foreground">· sin foto</span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      {off ? (
        <ErrorState
          title="Ahora no se pueden subir fotos ni videos"
          message="Lo demás de la ficha sigue funcionando. Avísale a soporte de gestorIA desde la Ayuda."
          className="mb-3"
        />
      ) : null}
      {progress ? (
        <div className="mb-3 flex flex-col gap-1.5" role="status">
          <span className="text-sm text-muted-foreground">
            {progress.video !== undefined
              ? `Preparando el video para WhatsApp… ${Math.round(progress.video * 100)} %`
              : "Subiendo el video…"}
          </span>
          <span className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <span
              className="block h-full rounded-full bg-primary transition-[width] duration-300"
              style={{
                width: `${progress.video !== undefined ? progress.video * 100 : 100}%`,
              }}
            />
          </span>
        </div>
      ) : null}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: soltar archivos; «Agregar», «Tomar foto» y «Galería» son la alternativa */}
      <div
        className="relative"
        onDragOver={(e) => {
          if (!edit || !e.dataTransfer.types.includes("Files")) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
        }}
        onDrop={(e) => {
          if (!edit) return
          e.preventDefault()
          setOver(false)
          add([...e.dataTransfer.files])
        }}
      >
        {shownCount === 0 && videos.length === 0 && !queue.items.length ? (
          edit ? (
            <PhotoStart
              disabled={busy}
              onCamera={() => camera.current?.click()}
              onGallery={() => input.current?.click()}
            />
          ) : (
            <p className="rounded-xl border-2 border-dashed border-input-border px-4 py-8 text-center text-sm text-muted-foreground">
              Sin fotos todavía
            </p>
          )
        ) : (
          // biome-ignore lint/a11y/useSemanticElements: una cuadrícula que se reordena arrastrando
          <PhotoGrid
            ref={grid}
            role="list"
            aria-label="Fotos y videos, la primera es la portada"
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          >
            {edit ? (
              <AddTile
                label={viewColor ? `Agregar a ${viewColor.value}` : "Agregar"}
                disabled={busy && full}
                onClick={() =>
                  full
                    ? toast(`Ya son ${MAX_PHOTOS} fotos. Quita una para agregar otra.`)
                    : input.current?.click()
                }
              />
            ) : null}
            {shown.map((id, at) => {
              const i = visible.indexOf(id)
              const saved = sheet.photos.find((p) => p.id === id)
              if (!saved) return null
              const m = byId.get(id)
              const color = colorOf(sheet, saved.colorId)
              const sofi = sofiRowOf(
                rows,
                visible.flatMap((o) => sheet.photos.filter((p) => p.id === o)),
                id,
              )
              const cover = i === 0
              const label = `Foto ${i + 1}${cover ? ", portada" : ""}${color ? `, color ${color.value}` : ""}${sofi ? `, la que manda Sofi de ${sofi.value}` : ""}${study.studying ? ", la IA la está estudiando" : ""}`
              return (
                // biome-ignore lint/a11y/useSemanticElements: se arrastra con el puntero y se mueve con el teclado
                <div
                  key={id}
                  role="listitem"
                  ref={(el) => {
                    if (el) nodes.current.set(id, el)
                    else nodes.current.delete(id)
                  }}
                  tabIndex={-1}
                  aria-label={edit ? `${label}. Alt y las flechas para moverla.` : label}
                  onPointerDown={(e) => (viewColor ? undefined : onPointerDown(e, id))}
                  // El clic llega aquí aunque el puntero esté capturado por el arrastre.
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("[data-no-drag]")) return
                    openPhoto(id)
                  }}
                  onKeyDown={(e) => {
                    if (!edit || !e.altKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return
                    e.preventDefault()
                    const next = shown[at + (e.key === "ArrowLeft" ? -1 : 1)]
                    if (next) commit(id, order.indexOf(next))
                  }}
                  className={cn(
                    "group flex touch-pan-y flex-col gap-1 outline-none",
                    edit && "cursor-grab active:cursor-grabbing",
                    dragId === id && "z-10",
                  )}
                >
                  <PhotoFrame
                    cover={cover}
                    studying={study.studying}
                    className={dragId === id ? "shadow-xl ring-2 ring-primary" : undefined}
                  >
                    <button
                      type="button"
                      aria-label={`Ver la foto ${i + 1} en grande`}
                      className="absolute inset-0 size-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
                    >
                      <Tile storeId={store.id} photo={m} photoId={id} />
                    </button>
                    {study.studying ? <Scanner delay={(at % 3) * 0.35} /> : null}
                    {m?.cutout === "proposed" && edit ? (
                      <span data-no-drag className="absolute top-1.5 right-1.5">
                        <CutoutProposal photo={m} storeId={store.id} patch={patch} />
                      </span>
                    ) : null}
                  </PhotoFrame>
                  <PhotoCaption color={color}>
                    {sofi ? <span className="truncate">{sofi.value}</span> : null}
                  </PhotoCaption>
                </div>
              )
            })}
            {queued.map((q) => (
              <QueuedPhotoTile
                key={q.key}
                item={q}
                className="mb-6"
                onRetry={() => queue.retry(q.key)}
                onRemove={() => queue.remove(q.key)}
                onReplace={() => {
                  queue.remove(q.key)
                  input.current?.click()
                }}
              />
            ))}
            {(viewColor ? videos.filter((v) => v.colorId === viewColor.id) : videos).map((v) => (
              <VideoTile key={v.id} video={v} sheet={sheet} patch={patch} remove={remove} />
            ))}
          </PhotoGrid>
        )}
        {over ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-primary-soft/80 text-sm font-semibold text-primary-soft-foreground backdrop-blur-[2px]">
            Suelta para agregar
          </div>
        ) : null}
        {pick}
        {shoot}
      </div>
      {shownCount ? (
        <p className="text-sm text-muted-foreground">
          ★ es la portada. Toca una foto para verla en grande
          {edit ? <span className="max-md:hidden">; arrástrala para cambiar el orden</span> : null}.
          {colors.length
            ? viewColor
              ? ` La primera es la que manda Sofi cuando preguntan por «${viewColor.value}».`
              : " La primera de cada color es la que manda Sofi cuando preguntan por ese color."
            : ""}
        </p>
      ) : null}
      <PhotoViewer
        photos={viewerPhotos}
        openId={viewId}
        onSelect={setViewId}
        onClose={() => setViewId(null)}
        actions={viewerActions}
      />
    </Section>
  )
}

type Patch = ReturnType<typeof useMediaActions>["patch"]
type Remove = ReturnType<typeof useMediaActions>["remove"]

/** La foto de una casilla: el enlace firmado si ya está en el almacenamiento; si no, la de antes. */
function Tile({
  storeId,
  photo,
  photoId,
}: {
  storeId: string
  photo: MediaPhoto | undefined
  photoId: string
}) {
  if (photo?.urls)
    return (
      <img
        src={photo.urls.thumbnail}
        alt=""
        draggable={false}
        className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
      />
    )
  return <Photo storeId={storeId} photoId={photoId} alt="" className="size-full rounded-none" />
}

/**
 * La propuesta sin fondo (decisión 9): solo si hay una. Se ven la original y la propuesta, y la
 * persona elige; la original se guarda siempre.
 */
function CutoutProposal({
  photo,
  storeId,
  patch,
}: {
  photo: MediaPhoto
  storeId: string
  patch: Patch
}) {
  const [open, setOpen] = useState(false)
  const choose = (usar: boolean) => {
    setOpen(false)
    patch.mutate({
      path: `/api/stores/${storeId}/photos/${photo.id}/remove-background`,
      body: { usar },
      done: usar ? "Usas la foto sin fondo" : "Dejaste la original",
    })
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="ml-auto flex h-6 items-center gap-1 rounded-full border border-dashed border-agent/70 bg-agent-soft px-2 text-xs font-medium text-agent backdrop-blur"
          />
        }
      >
        <Sparkles className="size-3" aria-hidden />
        Sin fondo
      </PopoverTrigger>
      <PopoverContent className="w-80">
        <p className="mb-2 text-sm font-medium">La foto sin fondo, para que elijas</p>
        <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
          <figure className="flex flex-col gap-1">
            <img
              src={photo.urls?.thumbnail}
              alt="La original"
              className="aspect-square rounded-lg object-cover"
            />
            <figcaption>La original</figcaption>
          </figure>
          <figure className="flex flex-col gap-1">
            <img
              src={photo.urls?.cutout?.thumbnail}
              alt="La propuesta sin fondo"
              className="aspect-square rounded-lg bg-[repeating-conic-gradient(var(--muted)_0_25%,transparent_0_50%)] bg-[length:16px_16px] object-contain"
            />
            <figcaption>Propuesta</figcaption>
          </figure>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">La original se guarda siempre.</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={() => choose(false)}>
            Dejar la original
          </Button>
          <Button size="sm" onClick={() => choose(true)}>
            Usar esta
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * «Qué muestra el video»: se cierra solo cuando se guardó; si el servidor lo rechaza, se dice aquí
 * y lo escrito se conserva.
 */
function VideoLabelForm({
  video,
  path,
  patch,
  onSaved,
}: {
  video: MediaVideo
  path: string
  patch: Patch
  onSaved: () => void
}) {
  const form = useAppForm({
    defaultValues: { label: video.label ?? "" },
    onSubmit: async ({ value }) => {
      await patch.mutateAsync({
        path,
        body: { label: value.label },
        done: "Guardaste qué muestra el video",
        quiet: true,
      })
      onSaved()
    },
  })
  const submit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  return (
    <form noValidate className="flex flex-col gap-2" onSubmit={submit}>
      <form.AppField name="label">
        {(field) => (
          <field.TextField
            id={`video-${video.id}`}
            label="Qué muestra el video"
            maxLength={60}
            placeholder="Puesta, caminando"
            description="Sofi lo dice al mandarlo: «Te mando cómo se ve puesta»."
          />
        )}
      </form.AppField>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(submitting) => (
          <SubmitButton type="submit" size="sm" className="self-end" pending={submitting}>
            Guardar
          </SubmitButton>
        )}
      </form.Subscribe>
    </form>
  )
}

/** El video corto: su póster, su duración y lo que muestra («Puesta, caminando»). */
function VideoTile({
  video,
  sheet,
  patch,
  remove,
}: {
  video: MediaVideo
  sheet: Sheet
  patch: Patch
  remove: Remove
}) {
  const { store, edit } = useProductSheetContext()
  const [playing, setPlaying] = useState(false)
  const [naming, setNaming] = useState(false)
  const color = colorOf(sheet, video.colorId)
  const path = `/api/stores/${store.id}/videos/${video.id}`
  return (
    // biome-ignore lint/a11y/useSemanticElements: el video va en la misma cuadrícula que las fotos
    <div
      role="listitem"
      aria-label={`Video de ${duration(video.durationMs)}${video.label ? `, ${video.label}` : ""}${color ? `, color ${color.value}` : ""}`}
      className="group relative mb-6 aspect-square overflow-hidden rounded-xl bg-muted"
    >
      {playing ? (
        // biome-ignore lint/a11y/useMediaCaption: el video del producto no tiene diálogo
        <video
          src={video.urls.video}
          poster={video.urls.poster}
          controls
          autoPlay
          playsInline
          className="size-full bg-black object-contain"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          aria-label="Ver el video"
          className="relative block size-full"
        >
          <img src={video.urls.poster} alt="" className="size-full object-cover" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/15">
            <span className="flex size-10 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur">
              <Play className="size-4 fill-current" aria-hidden />
            </span>
          </span>
        </button>
      )}
      <span className="pointer-events-none absolute right-2 bottom-2 left-2 flex items-center gap-1.5">
        {color ? (
          <span className="flex h-6 min-w-0 items-center gap-1.5 rounded-full bg-background/90 pr-2 pl-1 text-xs font-medium backdrop-blur">
            <Swatch hex={color.hex} hex2={color.hex2} />
            <span className="truncate">{color.value}</span>
          </span>
        ) : null}
        <span className="ml-auto flex h-6 items-center gap-1 rounded-full bg-background/90 px-2 text-xs font-medium tabular-nums backdrop-blur">
          {duration(video.durationMs)}
          <Check className="size-3 text-success" aria-label="Listo para WhatsApp" />
        </span>
      </span>
      {video.label ? (
        <span className="pointer-events-none absolute top-2 left-2 max-w-[calc(100%-3rem)] truncate rounded-full max-sm:hidden bg-background/90 px-2 py-0.5 text-xs font-medium backdrop-blur">
          {video.label}
        </span>
      ) : null}
      {edit ? (
        <Popover open={naming} onOpenChange={setNaming}>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="secondary"
                  aria-label="Opciones del video"
                  className="absolute top-2 right-2 bg-background/90 opacity-0 shadow-sm backdrop-blur transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 aria-expanded:opacity-100 max-md:opacity-100"
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem onClick={() => setNaming(true)}>
                <Video aria-hidden />
                Qué muestra
              </DropdownMenuItem>
              {sheet.colors.some((c) => c.id) ? (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Es del color</DropdownMenuLabel>
                  {sheet.colors.map((c) =>
                    c.id ? (
                      <DropdownMenuItem
                        key={c.id}
                        onClick={() =>
                          patch.mutate({
                            path,
                            body: { colorId: video.colorId === c.id ? null : c.id },
                            done:
                              video.colorId === c.id
                                ? "El video es del producto"
                                : `El video es de «${c.value}»`,
                          })
                        }
                      >
                        <Swatch hex={c.hex} hex2={c.hex2} />
                        {c.value}
                        {video.colorId === c.id ? <Check className="ml-auto" aria-hidden /> : null}
                      </DropdownMenuItem>
                    ) : null,
                  )}
                </DropdownMenuGroup>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => remove.mutate({ path, done: "Quitaste el video" })}
              >
                <Trash2 aria-hidden />
                Quitar el video
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <PopoverTrigger render={<span className="absolute top-2 right-2 size-0" />} />
          <PopoverContent align="end" className="w-72">
            <VideoLabelForm
              video={video}
              path={path}
              patch={patch}
              onSaved={() => setNaming(false)}
            />
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}

/** En el celular, arriba de todo: las fotos y el video para pasar con el dedo. */
export function PhotoCarousel() {
  const { sheet, draft, store } = useProductSheetContext()
  const media = useProductMedia(store.id, sheet.id)
  const [index, setIndex] = useState(0)
  const byId = new Map((media.data?.photos ?? []).map((m) => [m.id, m]))
  const videos = media.data?.videos ?? []
  const count = sheet.photos.length + videos.length
  return (
    <div className="-mx-4 flex flex-col gap-2">
      <div
        className="flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 [scrollbar-width:none]"
        onScroll={(e) => {
          const el = e.currentTarget
          setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth - 24)))
        }}
      >
        {count === 0 ? (
          <div className="flex aspect-[6/5] w-full shrink-0 items-center justify-center rounded-2xl bg-muted text-sm text-muted-foreground">
            Sin fotos todavía
          </div>
        ) : (
          <>
            {sheet.photos.map((photo, j) => {
              const m = byId.get(photo.id)
              const color = colorOf(sheet, photo.colorId)
              return (
                <div
                  key={photo.id}
                  className="relative aspect-[6/5] w-[calc(100%-1.5rem)] shrink-0 snap-center overflow-hidden rounded-2xl bg-muted first:w-full"
                >
                  {m?.urls ? (
                    <img
                      src={m.urls.storefront}
                      alt={j === 0 ? `${draft.name}, portada` : ""}
                      className="size-full object-cover"
                    />
                  ) : (
                    <Photo
                      storeId={store.id}
                      photoId={photo.id}
                      alt={j === 0 ? `${draft.name}, portada` : ""}
                      className="size-full rounded-none"
                    />
                  )}
                  {color ? (
                    <span className="absolute bottom-2.5 left-2.5 flex h-6 items-center gap-1.5 rounded-full bg-background/90 pr-2 pl-1 text-xs font-medium backdrop-blur">
                      <Swatch hex={color.hex} hex2={color.hex2} />
                      {color.value}
                    </span>
                  ) : null}
                </div>
              )
            })}
            {videos.map((v) => (
              <div
                key={v.id}
                className="relative aspect-[6/5] w-[calc(100%-1.5rem)] shrink-0 snap-center overflow-hidden rounded-2xl bg-black"
              >
                {/* biome-ignore lint/a11y/useMediaCaption: el video del producto no tiene diálogo */}
                <video
                  src={v.urls.video}
                  poster={v.urls.poster}
                  controls
                  playsInline
                  preload="none"
                  className="size-full object-contain"
                />
                <span className="pointer-events-none absolute top-2.5 left-2.5 flex h-6 items-center rounded-full bg-background/90 px-2 text-xs font-medium tabular-nums">
                  {duration(v.durationMs)}
                  {v.label ? ` · ${v.label}` : ""}
                </span>
              </div>
            ))}
          </>
        )}
      </div>
      {count > 1 ? (
        <div className="flex justify-center gap-1.5" aria-hidden>
          {Array.from({ length: count }, (_, j) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: son puntos, uno por lugar
              key={j}
              className={cn(
                "h-1.5 rounded-full bg-foreground/20 transition-all duration-300",
                j === index ? "w-4 bg-foreground/70" : "w-1.5",
              )}
            />
          ))}
        </div>
      ) : null}
    </div>
  )
}
