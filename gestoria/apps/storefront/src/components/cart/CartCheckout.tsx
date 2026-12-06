import { money } from "@gestoria/app/money"
import { clockText, type FlashView, useFlashLeft } from "@gestoria/app/storefront/flash"
import { brandStyle, SofiOrb } from "@gestoria/app/storefront/frames"
import { mediaFor, type Showcase, storeFreeFrom } from "@gestoria/app/storefront/lib"
import {
  type FreeNote,
  VpFooter,
  VpFreeBar,
  VpHeader,
  VpSofiBubble,
  VpWhatsAppIcon,
} from "@gestoria/app/storefront/product"
import { CustomerReturns, returnsInBrief } from "@gestoria/app/storefront/returns"
import { ShoppingBag } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  type Cart,
  type CartDelivery,
  type CartLineView,
  type CartPreviewQuote,
  changeVariant,
  countOf,
  type DeliveryOption,
  freeNoteOf,
  holdWords,
  hoursText,
  orderPath,
  type PaymentOption,
  placePriceText,
  setQuantity,
} from "../../lib/cart"
import { homeHref } from "../../lib/catalog"
import {
  type AddDetail,
  type AddedResultDetail,
  type CartDetail,
  type CartLiveDetail,
  EVENTS,
  request,
} from "../../lib/events"
import { type InvoiceDraft, readInvoiceDraft, writeInvoiceDraft } from "../../lib/invoice"
import { openWhatsApp, whatsappMessage } from "../useStorefront"
import {
  type AbandonReason,
  ChangeItemSheet,
  InvoiceSheet,
  OtherPaymentsSheet,
  RescueSheet,
  WhyLeaveSheet,
} from "./CartSheets"
import { PlacePicker } from "./PlacePicker"
import { useCart } from "./useCart"
import "./cart.css"

/** Lo que el servidor cotizó con el lugar ya elegido (o sin lugar que elegir); null si falta. */
function placedQuote(view: Cart | null | undefined): Cart["quote"] {
  if (view?.quote) return view.quote
  const def = view?.defaultQuote
  return def && def.deliveryCents !== null
    ? {
        subtotalCents: def.subtotalCents,
        deliveryCents: def.deliveryCents,
        totalCents: def.totalCents ?? def.subtotalCents,
        freeFromCents: def.freeFromCents,
      }
    : null
}

/**
 * La ficha para «Cambiar» con lo que dijo el servidor de esa línea: la ficha se cargó antes y no
 * sabe que su talla se agotó estando en el carrito, así que no la ofrece como disponible.
 */
function withLineStock(page: Showcase | undefined, line: CartLineView): Showcase | undefined {
  if (!page || line.problem?.code !== "sold_out") return page
  return {
    ...page,
    product: {
      ...page.product,
      variants: page.product.variants.map((v) =>
        v.id === line.variantId ? { ...v, available: false, left: 0 } : v,
      ),
    },
  }
}

/** El envío gratis del carrito: con su lugar, su regla; sin lugar, «gratis desde» sin prometer. */
function viewFreeNote(view: Cart | null | undefined, storeFree: number | null): FreeNote | null {
  if (view?.order) return null
  const quote = placedQuote(view)
  return freeNoteOf(quote, quote !== null, storeFree)
}

/**
 * Lo que ahorra con las promociones de hoy, con su nombre si es una sola: solo lo que es verdad
 * (lista menos el precio que dio el servidor), nunca una urgencia.
 */
function promoSavingOf(lines: CartLineView[]): { name: string | null; cents: number } | null {
  const promoted = lines.filter(
    (l) =>
      l.promotion &&
      !l.problem &&
      l.unitCents !== null &&
      l.listUnitCents !== null &&
      l.listUnitCents > l.unitCents,
  )
  const cents = promoted.reduce(
    (sum, l) => sum + ((l.listUnitCents ?? 0) - (l.unitCents ?? 0)) * l.quantity,
    0,
  )
  if (cents <= 0) return null
  const names = [...new Set(promoted.map((l) => l.promotion?.name ?? null))]
  return { name: names.length === 1 ? (names[0] ?? null) : null, cents }
}

/** El total todavía no lleva el envío: falta elegir el distrito o la zona. */
function deliveryPendingOf(view: Cart | null): boolean {
  return Boolean(view && !view.order && view.lines.length > 0 && !placedQuote(view))
}

/** En el carrito cada línea de relámpago dice su propia hora (D14): el contador es del servidor. */
function LineFlash({ flash }: { flash: FlashView }) {
  const left = useFlashLeft(flash)
  if (left <= 0)
    return <p className="vp-muted">La oferta relámpago terminó: tu total se actualiza al pedir.</p>
  return (
    <p className="vp-muted">
      ⚡ Pide antes de que termine ({flash.endsText.replace("hoy hasta", "hoy a")}) para llevarla a
      este precio. Quedan <time dateTime={flash.endsAt}>{clockText(left)}</time>
    </p>
  )
}

function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ")
}

/** El pago en línea empieza en la página del pedido, con el mismo envío POST de su botón. */
function startPayment(path: string) {
  const form = document.createElement("form")
  form.method = "post"
  form.action = path
  document.body.append(form)
  form.submit()
  form.remove()
}

function untilWords(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "pronto"
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  const isTomorrow = date.toDateString() === tomorrow.toDateString()
  const time = new Intl.DateTimeFormat("es-PE", {
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
  if (sameDay) return `hoy ${time}`
  if (isTomorrow) return `mañana ${time}`
  const day = new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "short" }).format(date)
  return `${day} ${time}`
}

function dayWords(
  isoDate: string | null | undefined,
  days?: { date: string; label: string }[],
): string | null {
  if (!isoDate) return null
  const found = days?.find((d) => d.date === isoDate)
  if (found) return found.label
  const parsed = new Date(`${isoDate}T12:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return isoDate
  const word = new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(parsed)
  return word.charAt(0).toUpperCase() + word.slice(1)
}

function useProducts(ids: string[]) {
  const [pages, setPages] = useState<Record<string, Showcase>>({})
  const wanted = [...new Set(ids)].sort().join(",")
  // biome-ignore lint/correctness/useExhaustiveDependencies: se pide una vez por producto
  useEffect(() => {
    let alive = true
    for (const id of wanted.split(",").filter(Boolean)) {
      if (pages[id]) continue
      fetch(`/api/product/${id}`)
        .then((r) => (r.ok ? (r.json() as Promise<Showcase>) : null))
        .then((page) => {
          if (alive && page) setPages((all) => ({ ...all, [id]: page }))
        })
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [wanted])
  return pages
}

const EMPTY_DELIVERY: CartDelivery = {
  deliveryMethodId: "",
  zone: null,
  district: null,
  address: "",
  agency: "",
  destination: "",
  pickupName: "",
  pickupDocument: "",
  customerName: "",
  customerPhone: "",
  notes: "",
  deliverOn: null,
  slot: null,
}

const draftKey = (link: string) => `gestoria-cart-draft:${link}`

function readDraft(link: string): CartDelivery | null {
  try {
    const saved = sessionStorage.getItem(draftKey(link))
    return saved ? { ...EMPTY_DELIVERY, ...(JSON.parse(saved) as Partial<CartDelivery>) } : null
  } catch {
    return null
  }
}

function keepDraft(link: string, draft: CartDelivery | null) {
  try {
    if (draft) sessionStorage.setItem(draftKey(link), JSON.stringify(draft))
    else sessionStorage.removeItem(draftKey(link))
  } catch {
    // Sin almacenamiento vive en memoria.
  }
}

function payloadOf(form: CartDelivery, method: DeliveryOption): CartDelivery {
  const parcel = method.type === "ParcelService"
  const home = !parcel && method.type !== "OnSitePickup"
  const only = (on: boolean, value: string) => (on ? value.trim() : "")
  return {
    deliveryMethodId: method.id,
    zone: method.zoneBy === "zone" ? form.zone : null,
    district: method.zoneBy === "district" ? form.district : null,
    address: only(home, form.address),
    agency: only(parcel, form.agency),
    destination: only(parcel, form.destination),
    pickupName: only(parcel, form.pickupName),
    pickupDocument: only(parcel, form.pickupDocument),
    customerName: form.customerName.trim(),
    customerPhone: form.customerPhone.trim(),
    notes: form.notes.trim(),
    deliverOn: parcel ? null : (form.deliverOn ?? null),
    slot: parcel ? null : (form.slot ?? null),
  }
}

type MissingFieldKey =
  | "customerName"
  | "customerPhone"
  | "district"
  | "zone"
  | "address"
  | "agency"
  | "destination"
  | "pickupName"
  | "pickupDocument"

const FIELD_DOM_ID: Record<MissingFieldKey, string> = {
  customerName: "d-nombre",
  customerPhone: "d-cel",
  district: "d-distrito",
  zone: "d-zona",
  address: "d-calle",
  agency: "d-agencia",
  destination: "d-destino",
  pickupName: "d-recoge",
  pickupDocument: "d-dni",
}

function firstMissingField(
  form: CartDelivery,
  method: DeliveryOption | undefined,
): MissingFieldKey | null {
  if (!method) return null
  if (form.customerName.trim().length < 2) return "customerName"
  if (form.customerPhone.replace(/\D/g, "").length < 6) return "customerPhone"
  if (method.zoneBy === "district" && !form.district) return "district"
  if (method.zoneBy === "zone" && !form.zone) return "zone"
  if (method.type === "ParcelService") {
    if (!form.agency.trim()) return "agency"
    if (!form.destination.trim()) return "destination"
    if (!form.pickupName.trim()) return "pickupName"
    if (form.pickupDocument.trim().length < 6) return "pickupDocument"
  } else if (method.type !== "OnSitePickup") {
    if (form.address.trim().length < 5) return "address"
  }
  return null
}

/** Tapa la dirección dejando solo el inicio reconocible («Av. Los ••••»). */
export function maskAddress(address: string): string {
  const clean = address.trim()
  if (!clean) return ""
  const keep = clean.length > 8 ? 7 : Math.max(1, Math.floor(clean.length / 2))
  return `${clean.slice(0, keep).trimEnd()} ••••`
}

/** Tapa el celular dejando solo los últimos 3 dígitos («•••• 418»). */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "")
  if (digits.length <= 3) return "••••"
  return `•••• ${digits.slice(-3)}`
}

/**
 * El carrito de la tienda es el checkout (tablero 16 y `vitrina.src.html`): página completa de dos
 * columnas en computadora y una columna con barra fija en celular, con cambio de talla/color,
 * entrega con día y franja, factura, rescate «Ya no lo quiero» y pago.
 */
export function CartCheckout({ store }: { store: Showcase["store"] }) {
  const link = store.link ?? ""
  const cart = useCart(link)
  const [open, setOpen] = useState(false)
  const [released, setReleased] = useState(false)
  const [editingDelivery, setEditingDelivery] = useState(false)
  const [aviso, setAviso] = useState("")
  const [missingField, setMissingField] = useState<MissingFieldKey | null>(null)
  const [changingLine, setChangingLine] = useState<CartLineView | null>(null)
  const [leaveStep, setLeaveStep] = useState<"why" | { rescue: AbandonReason } | null>(null)
  const [invoiceOpen, setInvoiceOpen] = useState(false)
  const [invoiceDraft, setInvoiceDraft] = useState<InvoiceDraft | null>(null)
  const [otherPayOpen, setOtherPayOpen] = useState<{ initialMethodId?: string | null } | null>(null)
  const [search, setSearch] = useState("")
  const [localDone, setLocalDone] = useState<{ code: string; onDelivery: boolean } | null>(null)
  const [form, setForm] = useState<CartDelivery>(EMPTY_DELIVERY)
  const [previewQuote, setPreviewQuote] = useState<CartPreviewQuote | null>(null)

  const { add, clearProblem, quoteDelivery, refresh } = cart
  const data = cart.view?.cart ?? null
  const options = cart.view?.options ?? null

  const productIds = useMemo(
    () => [
      ...(data?.lines.flatMap((l) => (l.productId ? [l.productId] : [])) ?? []),
      ...(data?.order?.lines.flatMap((l) => (l.productId ? [l.productId] : [])) ?? []),
    ],
    [data?.lines, data?.order?.lines],
  )
  const pages = useProducts(productIds)

  // Inicializar ?cart=1 y factura guardada en esta sesión.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.has("cart")) setOpen(true)
    setInvoiceDraft(readInvoiceDraft(link))
    const onPop = () => {
      const p = new URLSearchParams(window.location.search)
      setOpen(p.has("cart"))
    }
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [link])

  // Ocultar la portada/producto de fondo mientras el carrito a pantalla completa está abierto.
  useEffect(() => {
    document.documentElement.classList.toggle("cart-open", open)
    return () => {
      document.documentElement.classList.remove("cart-open")
    }
  }, [open])

  const openCart = useCallback(() => {
    setReleased(false)
    setOpen(true)
    const url = new URL(window.location.href)
    if (!url.searchParams.has("cart")) {
      url.searchParams.set("cart", "1")
      window.history.pushState(null, "", `${url.pathname}?${url.searchParams.toString()}`)
    }
    window.scrollTo(0, 0)
  }, [])

  const closeCart = useCallback(() => {
    setOpen(false)
    setLeaveStep(null)
    setChangingLine(null)
    setOtherPayOpen(null)
    const url = new URL(window.location.href)
    if (url.searchParams.has("cart")) {
      url.searchParams.delete("cart")
      const q = url.searchParams.toString()
      window.history.pushState(null, "", q ? `${url.pathname}?${q}` : url.pathname)
    }
    window.scrollTo(0, 0)
  }, [])

  // Sincronizar formulario de entrega con el borrador o lo que ya guardó el carrito, sin pisar una edición abierta.
  const deliveryKey = JSON.stringify(data?.delivery ?? null)
  const deliveryOptionsKey = options
    ? `${options.deliveries.map((d) => d.id).join(",")}|${options.days?.map((d) => d.date).join(",") ?? ""}`
    : ""
  // biome-ignore lint/correctness/useExhaustiveDependencies: sincroniza solo al cambiar la entrega guardada o las opciones disponibles
  useEffect(() => {
    if (!options || editingDelivery) return
    const orderable = options.deliveries.filter((d) => d.orderable)
    const saved = data?.delivery
    const draft = readDraft(link)
    const base = draft ?? saved ?? EMPTY_DELIVERY
    const chosenMethod = orderable.find((d) => d.id === base.deliveryMethodId) ?? orderable[0]
    // El distrito o la zona los elige ella: sin elegir, no se cotiza ni se promete un envío.
    // Un borrador con un lugar que la tienda ya no tiene se vuelve a elegir.
    const defaultDistrict =
      chosenMethod?.zoneBy === "district" &&
      chosenMethod.zones.some((z) => z.districts.some((d) => d.code === base.district))
        ? base.district
        : null
    const defaultZone =
      chosenMethod?.zoneBy === "zone" && chosenMethod.zones.some((z) => z.name === base.zone)
        ? base.zone
        : null
    const validBaseDay =
      base.deliverOn && options.days?.some((d) => d.date === base.deliverOn) ? base.deliverOn : null
    const defaultDay = validBaseDay ?? options.days?.[0]?.date ?? null
    const defaultSlot =
      base.slot ??
      (options.slots && options.slots.length > 0
        ? {
            start: (options.slots[1] ?? options.slots[0])!.start,
            end: (options.slots[1] ?? options.slots[0])!.end,
          }
        : null)
    setForm((prev) => ({
      ...EMPTY_DELIVERY,
      ...base,
      deliveryMethodId: chosenMethod?.id ?? prev.deliveryMethodId,
      district: defaultDistrict,
      zone: defaultZone,
      deliverOn: defaultDay,
      slot: defaultSlot,
      customerName: prev.customerName || base.customerName,
      customerPhone: prev.customerPhone || base.customerPhone,
      address: prev.address || base.address,
      notes: prev.notes || base.notes,
    }))
  }, [link, deliveryKey, deliveryOptionsKey])

  // Pedir al servidor (`POST /api/cart/quote`) la cotización cuando cambia método, distrito o zona antes de guardar la entrega.
  const selectedMethodForQuote = useMemo(() => {
    const orderable = options?.deliveries.filter((d) => d.orderable) ?? []
    return orderable.find((d) => d.id === form.deliveryMethodId) ?? orderable[0]
  }, [options?.deliveries, form.deliveryMethodId])
  const wantedMethodId = selectedMethodForQuote?.id ?? ""
  const wantedZone = selectedMethodForQuote?.zoneBy === "zone" ? form.zone : null
  const wantedDistrict = selectedMethodForQuote?.zoneBy === "district" ? form.district : null
  const linesSignature = useMemo(
    () => (data?.lines ?? []).map((l) => `${l.variantId}:${l.quantity}`).join(","),
    [data?.lines],
  )
  useEffect(() => {
    if (!open || data?.order || !linesSignature || !wantedMethodId) {
      setPreviewQuote(null)
      return
    }
    if (data?.quote && !editingDelivery) {
      setPreviewQuote(null)
      return
    }
    const def = data?.defaultQuote
    if (
      def &&
      def.deliveryMethodId === wantedMethodId &&
      def.zone === wantedZone &&
      def.district === wantedDistrict
    ) {
      setPreviewQuote(def)
      return
    }
    let alive = true
    void quoteDelivery({
      deliveryMethodId: wantedMethodId,
      zone: wantedZone,
      district: wantedDistrict,
    }).then((q) => {
      if (alive) setPreviewQuote(q)
    })
    return () => {
      alive = false
    }
  }, [
    open,
    data?.order,
    data?.quote,
    data?.defaultQuote,
    editingDelivery,
    linesSignature,
    wantedMethodId,
    wantedZone,
    wantedDistrict,
    quoteDelivery,
  ])

  const storeFree = storeFreeFrom(store)
  const holdHours = options?.holdHours ?? store.holdHours ?? 24

  // Emitir estado enriquecido (`cartLive`) para portada, producto y panel de Sofi.
  const count = countOf(data)
  // El carrito no separa (lo separa el pedido, con su `held_until`): la hora sale solo del pedido.
  const heldUntil = data?.order?.heldUntil ?? null

  // Lo que lleva, con su foto y su talla en palabras: para la portada, la ficha, Sofi y WhatsApp.
  const liveLines = useMemo<CartLiveDetail["lines"]>(
    () =>
      data?.order
        ? data.order.lines.map((l, idx) => {
            const matching = l.variantId
              ? data.lines.find((x) => x.variantId === l.variantId)
              : data.lines.find((x) => x.productName === l.productName)
            const prodId = l.productId ?? matching?.productId ?? null
            const varId = l.variantId ?? matching?.variantId ?? null
            const page = prodId ? pages[prodId] : undefined
            const v = varId ? page?.product.variants.find((item) => item.id === varId) : undefined
            const photo = page
              ? (mediaFor(page, v?.color ?? null).photos[0]?.thumbnail ?? null)
              : null
            return {
              variantId: varId ?? `${idx}`,
              productId: prodId,
              productName: l.productName,
              variantName: l.variantName || null,
              quantity: l.quantity,
              unitCents: l.unitCents,
              photo,
            }
          })
        : (data?.lines ?? []).map((l) => {
            const page = l.productId ? pages[l.productId] : undefined
            const v = page?.product.variants.find((item) => item.id === l.variantId)
            const photo = page
              ? (mediaFor(page, v?.color ?? null).photos[0]?.thumbnail ?? null)
              : null
            const formattedVariant = v
              ? [v.color, v.size ? `${page?.product.columnLabel ?? "Talla"} ${v.size}` : null]
                  .filter(Boolean)
                  .join(" · ") || l.variantName
              : l.variantName
            return {
              variantId: l.variantId,
              productId: l.productId,
              productName: l.productName ?? "Producto",
              variantName: formattedVariant,
              quantity: l.quantity,
              unitCents: l.unitCents,
              photo,
            }
          }),
    [data, pages],
  )

  // Un toque abre WhatsApp con lo que quiere ya escrito (y el código del carrito, si hay).
  const startWhatsApp = useRef((_looking: string | null) => {})
  startWhatsApp.current = (looking) => {
    const message = whatsappMessage(liveLines, data?.currency ?? store.currency, {
      orderCode: data?.order?.code ?? null,
      looking,
    })
    void openWhatsApp(store, message).then((error) => {
      if (error) setAviso(error)
    })
  }

  useEffect(() => {
    if (!cart.loaded) return
    const sub = data?.subtotalCents ?? null
    // Lo que la clienta tiene elegido en pantalla (aunque no lo haya guardado): la misma cotización
    // del servidor que ve el carrito, para que Sofi y la portada digan el mismo total.
    const shown =
      !data?.order && previewQuote && (editingDelivery || !data?.quote) ? previewQuote : null
    const shownPlaced =
      shown && shown.deliveryCents !== null
        ? {
            subtotalCents: shown.subtotalCents,
            deliveryCents: shown.deliveryCents,
            totalCents: shown.totalCents ?? shown.subtotalCents,
            freeFromCents: shown.freeFromCents,
          }
        : null
    const free = shownPlaced
      ? freeNoteOf(shownPlaced, true, storeFree)
      : viewFreeNote(data, storeFree)
    const detail: CartLiveDetail = {
      store: link,
      count,
      totalCents:
        data?.order?.totalCents ??
        shownPlaced?.totalCents ??
        data?.quote?.totalCents ??
        data?.defaultQuote?.totalCents ??
        sub,
      deliveryPending: !shownPlaced && deliveryPendingOf(data ?? null),
      currency: data?.currency ?? store.currency,
      cartOpen: open,
      holdHours,
      heldUntil,
      customerName:
        data?.order?.customerName || data?.delivery?.customerName?.split(/\s+/)[0] || null,
      orderCode: data?.order?.code ?? null,
      orderUrl: data?.order?.url ?? null,
      free,
      lines: liveLines,
    }
    const tell = () =>
      window.dispatchEvent(new CustomEvent<CartLiveDetail>(EVENTS.cartLive, { detail }))
    const onReady = (e: Event) => {
      if ((e as CustomEvent<{ store?: string }>).detail?.store === link) tell()
    }
    window.addEventListener(EVENTS.ready, onReady)
    tell()
    return () => window.removeEventListener(EVENTS.ready, onReady)
  }, [
    cart.loaded,
    count,
    heldUntil,
    data,
    editingDelivery,
    holdHours,
    link,
    liveLines,
    open,
    previewQuote,
    store.currency,
    storeFree,
  ])

  // Escuchar eventos `add`, `cart` y `whatsapp`.
  useEffect(() => {
    const onAdd = (event: Event) => {
      const detail = (event as CustomEvent<AddDetail>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      void (async () => {
        const ok = await add({ variantId: detail.variantId, quantity: detail.quantity })
        const now = cart.latest.current
        const prob = cart.lastProblem.current
        if (!ok && prob?.code === "ORDER_OPEN") {
          openCart()
          return
        }
        if (detail.openCart) {
          openCart()
          return
        }
        const sub = now?.cart.subtotalCents ?? null
        const addedDetail: AddedResultDetail = {
          store: link,
          ok,
          productName: detail.productName,
          size: detail.size,
          totalCents:
            now?.cart.order?.totalCents ??
            now?.cart.quote?.totalCents ??
            now?.cart.defaultQuote?.totalCents ??
            sub,
          holdHours: now?.options.holdHours ?? store.holdHours ?? 24,
          deliveryPending: deliveryPendingOf(now?.cart ?? null),
          free: viewFreeNote(now?.cart ?? null, storeFree),
          problem: ok ? null : (prob?.message ?? "No pudimos agregar ese producto."),
        }
        window.dispatchEvent(
          new CustomEvent<AddedResultDetail>(EVENTS.added, { detail: addedDetail }),
        )
      })()
    }
    const onCart = (event: Event) => {
      const detail = (event as CustomEvent<CartDetail>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      if (detail.close) {
        closeCart()
        return
      }
      clearProblem()
      setAviso("")
      openCart()
      void refresh()
    }
    const onWhatsApp = (event: Event) => {
      const detail = (event as CustomEvent<{ store?: string; looking?: string | null }>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      startWhatsApp.current(detail.looking ?? null)
    }
    const onRefresh = (event: Event) => {
      const detail = (event as CustomEvent<{ store?: string }>).detail
      if (detail?.store !== link) return
      void refresh()
    }
    window.addEventListener(EVENTS.add, onAdd)
    window.addEventListener(EVENTS.cart, onCart)
    window.addEventListener(EVENTS.whatsapp, onWhatsApp)
    window.addEventListener("gestoria:storefront:cart-refresh", onRefresh)
    return () => {
      window.removeEventListener(EVENTS.add, onAdd)
      window.removeEventListener(EVENTS.cart, onCart)
      window.removeEventListener(EVENTS.whatsapp, onWhatsApp)
      window.removeEventListener("gestoria:storefront:cart-refresh", onRefresh)
    }
  }, [
    add,
    cart.lastProblem,
    cart.latest,
    clearProblem,
    closeCart,
    link,
    openCart,
    refresh,
    store.holdHours,
    storeFree,
  ])

  if (!open) return null

  const currency = data?.currency ?? store.currency
  const m = (cents: number) => money(cents, currency)
  const orderableDeliveries = options?.deliveries.filter((d) => d.orderable) ?? []
  const method =
    orderableDeliveries.find((d) => d.id === form.deliveryMethodId) ?? orderableDeliveries[0]
  const districts = method?.zones.flatMap((z) => z.districts.map((d) => ({ ...d, zone: z }))) ?? []

  const pending = data?.order ?? null
  const currentZone = method?.zoneBy === "zone" ? form.zone : null
  const currentDistrict = method?.zoneBy === "district" ? form.district : null
  const matchingPreview =
    previewQuote &&
    method &&
    previewQuote.deliveryMethodId === method.id &&
    previewQuote.zone === currentZone &&
    previewQuote.district === currentDistrict
      ? previewQuote
      : data?.defaultQuote &&
          method &&
          data.defaultQuote.deliveryMethodId === method.id &&
          data.defaultQuote.zone === currentZone &&
          data.defaultQuote.district === currentDistrict
        ? data.defaultQuote
        : null

  const activeQuote = !editingDelivery && data?.quote ? data.quote : matchingPreview

  const subtotalCents = pending
    ? (pending.subtotalCents ?? null)
    : (activeQuote?.subtotalCents ?? data?.subtotalCents ?? null)
  const discountCents = pending?.discountCents ?? 0
  const deliveryCents = pending ? pending.deliveryCents : (activeQuote?.deliveryCents ?? null)
  const totalCents = pending
    ? pending.totalCents
    : (activeQuote?.totalCents ?? data?.subtotalCents ?? null)
  const payNowCents = pending ? pending.advanceCents || pending.totalCents : totalCents
  // Sin el distrito o la zona, el total todavía no lleva el envío: se dice, no se esconde.
  const totalText =
    totalCents === null
      ? "—"
      : `${m(totalCents)}${!pending && deliveryCents === null ? " + envío" : ""}`

  // Con el lugar ya cotizado (o una entrega sin zonas), su regla; sin lugar, «gratis desde».
  const placedPreview =
    activeQuote && activeQuote.deliveryCents !== null
      ? {
          subtotalCents: activeQuote.subtotalCents,
          deliveryCents: activeQuote.deliveryCents,
          totalCents: activeQuote.totalCents ?? activeQuote.subtotalCents,
          freeFromCents: activeQuote.freeFromCents,
        }
      : null
  const freeNote = pending ? null : freeNoteOf(placedPreview, placedPreview !== null, storeFree)

  // Lo que ahorra con las promociones de hoy (precio de lista menos el que da el servidor).
  const promoSaving = pending ? null : promoSavingOf(data?.lines ?? [])

  const placeName = pending
    ? pending.deliveryZone
    : (matchingPreview?.placeLabel ??
      (method?.zoneBy === "district"
        ? (districts.find((d) => d.code === form.district)?.name ?? null)
        : method?.zoneBy === "zone"
          ? form.zone
          : null))
  const shippingLabel = pending
    ? [pending.deliveryName, pending.deliveryZone].filter(Boolean).join(" · ") || "Envío"
    : method?.type === "OnSitePickup"
      ? method.name
      : placeName
        ? `Envío a ${placeName}`
        : (method?.name ?? "Envío")

  const linkMethod = options?.payments.find((p) => p.collection === "link")
  const primaryPayment = linkMethod ?? options?.payments[0]
  const otherMethods =
    options?.payments.filter((p) =>
      linkMethod ? p.collection !== "link" : p.id !== primaryPayment?.id,
    ) ?? []
  const hasOnDelivery = Boolean(options?.payments.some((p) => p.collection === "on_delivery"))
  const onlineNames = linkMethod ? "Tarjeta o billetera" : (primaryPayment?.name ?? "Pago")

  const firstName =
    pending?.customerName ||
    (form.customerName.trim() ? form.customerName.trim().split(/\s+/)[0] : "")

  const busy = cart.busy !== null
  const deliverySaved = Boolean(data?.delivery && !editingDelivery)
  const days = options?.days ?? []
  const slots = options?.slots ?? []

  const updateForm = (patch: Partial<CartDelivery>) => {
    const next: CartDelivery = {
      ...form,
      deliveryMethodId: method?.id ?? form.deliveryMethodId,
      ...patch,
    }
    setForm(next)
    keepDraft(link, next)
    setMissingField(null)
    if (aviso.startsWith("Completa")) setAviso("")
    clearProblem()
  }

  const updateSavedSchedule = async (patch: Partial<CartDelivery>) => {
    if (!method) return
    const next: CartDelivery = { ...form, ...patch }
    setForm(next)
    if (data?.delivery && !firstMissingField(next, method)) {
      const ok = await cart.saveDelivery(payloadOf(next, method))
      if (ok) keepDraft(link, null)
    }
  }

  const openSofi = (prompt?: string) => {
    request("chat", {
      store: link,
      productId: null,
      variantId: null,
      color: null,
      size: null,
      prompt: prompt ?? null,
    })
  }

  const saveInvoiceToOrder = async (
    tokenPath: string,
    draft: InvoiceDraft | null,
  ): Promise<boolean> => {
    if (!draft) return true
    const token = tokenPath.split("/").pop()
    if (!token) return true
    try {
      const res = await fetch(`/api/order/${token}/invoice`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: { message?: string }
        } | null
        setAviso(
          err?.error?.message ??
            "No pudimos guardar los datos de tu factura. Revisa el RUC e inténtalo de nuevo.",
        )
        return false
      }
      writeInvoiceDraft(link, null)
      return true
    } catch {
      setAviso("No pudimos guardar los datos de tu factura. Inténtalo en un momento.")
      return false
    }
  }

  const validateBeforePay = (): boolean => {
    if (pending) return true
    const missing = firstMissingField(form, method)
    if (missing) {
      setOtherPayOpen(null)
      setEditingDelivery(true)
      setMissingField(missing)
      setAviso("Completa lo marcado para enviar tu pedido.")
      requestAnimationFrame(() => {
        const el = document.getElementById(FIELD_DOM_ID[missing])
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" })
          el.focus()
        }
      })
      return false
    }
    return true
  }

  const placeWithPayment = async (payment: PaymentOption, paysWithCents: number | null = null) => {
    if (busy) return
    if (pending) {
      const path = orderPath(pending.url)
      if (!path) {
        setOtherPayOpen(null)
        setAviso("Este pedido lo anotó la tienda en el chat: sigue con Sofi o por WhatsApp.")
        return
      }
      if (!(await saveInvoiceToOrder(path, invoiceDraft))) return
      if (payment.collection === "link" && pending.paysOnline) {
        startPayment(path)
        return
      }
      window.location.assign(
        payment.collection === "proof" ? `${path}?manual=${encodeURIComponent(payment.id)}` : path,
      )
      return
    }
    if (!method) return
    if (!validateBeforePay()) return

    const payload = payloadOf(form, method)
    const savedOk = await cart.saveDelivery(payload)
    if (!savedOk) {
      const fieldKeys = Object.keys(cart.lastProblem.current?.fields ?? {}) as MissingFieldKey[]
      if (fieldKeys[0] && FIELD_DOM_ID[fieldKeys[0]]) setMissingField(fieldKeys[0])
      return
    }
    keepDraft(link, null)
    setEditingDelivery(false)

    const orderedOk = await cart.order(payment.id, paysWithCents)
    if (!orderedOk) return
    setOtherPayOpen(null)

    const now = cart.latest.current
    const createdUrl = now?.cart.order?.url ?? now?.cart.orders[0]?.url ?? null
    const path = orderPath(createdUrl)
    if (path) {
      if (!(await saveInvoiceToOrder(path, invoiceDraft))) return
      if (payment.collection === "link") {
        startPayment(path)
        return
      }
      if (payment.collection === "proof") {
        window.location.assign(`${path}?manual=${encodeURIComponent(payment.id)}`)
        return
      }
      window.location.assign(path)
      return
    }

    const latestOrder = now?.cart.order ?? now?.cart.orders[0]
    if (latestOrder) {
      setLocalDone({
        code: latestOrder.code,
        onDelivery: payment.collection === "on_delivery",
      })
    }
  }

  const handlePayNow = () => {
    if (!primaryPayment) return
    if (!validateBeforePay()) return
    void placeWithPayment(primaryPayment, null)
  }

  const handleOtherMethods = (preselectId?: string | null) => {
    if (!validateBeforePay()) return
    setOtherPayOpen({ initialMethodId: preselectId ?? null })
  }

  const hasItems = Boolean(pending ? pending.lines.length : data?.lines.length)
  const activeHeldUntil = pending ? pending.heldUntil : null
  const expired = Boolean(pending?.heldUntil && Date.parse(pending.heldUntil) <= Date.now())
  const headerSubtitle = released
    ? "Tu carrito"
    : pending
      ? `Pedido ${pending.code} · por pagar`
      : "Tu carrito"

  const summaryRows = (
    <>
      <div className="vp-row">
        <span>Productos</span>
        <span>{subtotalCents !== null ? m(subtotalCents) : "—"}</span>
      </div>
      {discountCents > 0 ? (
        <div className="vp-row oferta">
          <span>Oferta de Sofi</span>
          <span>−{m(discountCents)}</span>
        </div>
      ) : null}
      <div className="vp-row">
        <span>{shippingLabel}</span>
        <span>
          {deliveryCents === null
            ? method?.zoneBy === "district"
              ? "Elige tu distrito"
              : method?.zoneBy === "zone"
                ? "Elige tu zona"
                : "Según tu entrega"
            : deliveryCents === 0
              ? "Gratis"
              : m(deliveryCents)}
        </span>
      </div>
    </>
  )

  return (
    <div
      className={cn("vv vp flow", hasItems && !released && !localDone && "con-barra")}
      style={brandStyle(store.color)}
    >
      <div className="tienda">
        <VpHeader
          store={store}
          subtitle={headerSubtitle}
          categories={store.categories ?? []}
          homeHref="/"
          onGoHome={closeCart}
          categoryHref={(c) => homeHref({ category: c })}
          onSelectCategory={(c) => {
            if (window.location.pathname === "/") {
              closeCart()
              window.location.assign(homeHref({ category: c }))
            } else {
              window.location.assign(homeHref({ category: c }))
            }
          }}
          searchQuery={search}
          onSearch={(q) => {
            setSearch(q)
            if (q.trim().length >= 2) {
              closeCart()
              window.location.assign(homeHref({ q: q.trim() }))
            }
          }}
          sofiContext={released || localDone ? "Pregúntame" : "¿Dudas antes de pagar?"}
          onChat={() => openSofi()}
          cartCount={count}
          cartTotalCents={totalCents}
          onOpenCart={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        />

        {!cart.loaded ? (
          <main className="vp-main">
            <div className="vacio">
              {cart.problem ? (
                <>
                  <p className="mal" role="alert">
                    {cart.problem.message}
                  </p>
                  <button
                    type="button"
                    className="vp-btn"
                    onClick={() => {
                      clearProblem()
                      void refresh()
                    }}
                  >
                    Volver a intentar
                  </button>
                </>
              ) : (
                <p className="vp-muted">Cargando tu carrito…</p>
              )}
            </div>
          </main>
        ) : localDone ? (
          <main className="vp-main co">
            <div className="vp-col">
              <div className="estado">
                <h1>¡Gracias{firstName ? `, ${firstName}` : ""}!</h1>
                <p>
                  Tu pedido {localDone.code} quedó anotado.
                  {localDone.onDelivery ? " Pagas al recibir." : ""}
                </p>
              </div>
              <VpSofiBubble mood="happy">¡Listo! Te avisamos cuando salga tu pedido.</VpSofiBubble>
            </div>
            <div className="vp-col">
              <section className="vp-box">
                <button
                  type="button"
                  className="vp-btn"
                  onClick={() => {
                    setLocalDone(null)
                    closeCart()
                  }}
                >
                  Seguir mirando la tienda
                </button>
                <button type="button" className="vp-btn line" onClick={() => openSofi()}>
                  Escríbele a Sofi
                </button>
              </section>
            </div>
          </main>
        ) : released ? (
          <main className="vp-main co">
            <div className="vp-col">
              <div className="estado wait">
                <h1>Listo, lo liberamos</h1>
                <p>No se cobró nada. Tu carrito queda guardado por si cambias de opinión.</p>
              </div>
              <VpSofiBubble>
                Cuando quieras volver, aquí estoy. Te escribo si llega tu talla o hay una oferta 😉
              </VpSofiBubble>
            </div>
            <div className="vp-col">
              <section className="vp-box">
                <button
                  type="button"
                  className="vp-btn"
                  onClick={() => {
                    setReleased(false)
                    window.scrollTo(0, 0)
                  }}
                >
                  Volver a mi carrito
                </button>
                <button type="button" className="vp-btn line" onClick={closeCart}>
                  Ver otros productos
                </button>
              </section>
            </div>
          </main>
        ) : !hasItems ? (
          <main className="vp-main">
            <div className="vacio">
              <SofiOrb size={84} />
              <h1>Tu carrito está vacío</h1>
              <p className="vp-muted">Mira el estante o pídele a Sofi que te ayude a elegir.</p>
              <button type="button" className="vp-btn" onClick={closeCart}>
                Ver productos
              </button>
              <button type="button" className="vp-btn line" onClick={() => openSofi()}>
                Pregúntale a Sofi
              </button>
            </div>
            {data && data.orders.length > 0 ? (
              <section
                className="vp-box"
                style={{ maxWidth: 520, width: "calc(100% - 24px)", alignSelf: "center" }}
                aria-label="Tus pedidos"
              >
                <h2>Tus pedidos</h2>
                {data.orders.slice(0, 5).map((o) => {
                  const p = orderPath(o.url ?? null)
                  return (
                    <div key={o.id} className="vp-row">
                      <span>
                        <b>Pedido {o.code}</b>
                      </span>
                      {p ? (
                        <a className="vp-link en" href={p}>
                          Ver pedido · {m(o.totalCents)}
                        </a>
                      ) : (
                        <b>{m(o.totalCents)}</b>
                      )}
                    </div>
                  )
                })}
              </section>
            ) : null}
          </main>
        ) : (
          <main className="vp-main co pagando">
            <div className="vp-col">
              <button type="button" className="volver" onClick={closeCart}>
                ‹ Seguir comprando
              </button>

              <div className="pad saludo">
                <h1>{firstName ? `${firstName}, revisa y paga` : "Revisa y paga"}</h1>
              </div>

              {activeHeldUntil ? (
                <p className="reloj">
                  ⏱{" "}
                  {expired
                    ? "El separado venció"
                    : `Te lo separamos hasta ${untilWords(activeHeldUntil)}`}
                </p>
              ) : !pending && hasItems && holdHours > 0 ? (
                // Antes de pedir no hay nada separado: se dice lo que pasará al pedir.
                <p className="reloj">⏱ Al pedir, te lo separamos {holdWords(holdHours)}</p>
              ) : null}

              {aviso ? (
                <p className="aviso" role="status">
                  {aviso}
                </p>
              ) : null}

              {cart.problem && !otherPayOpen ? (
                <p className="aviso warn" role="alert">
                  {cart.problem.message}
                </p>
              ) : null}

              {promoSaving ? (
                <VpSofiBubble mood="happy">
                  {promoSaving.name ? `Con «${promoSaving.name}»` : "Con las ofertas de hoy"} te
                  ahorras <b>{m(promoSaving.cents)}</b>.
                </VpSofiBubble>
              ) : null}

              {freeNote ? <VpFreeBar currency={currency} note={freeNote} /> : null}

              {/* Caja 1: Productos del carrito / pedido */}
              <section className="vp-box">
                <div className="cab">
                  <h2>
                    {(pending ? pending.lines.length : data!.lines.length) === 1
                      ? "Tu pedido"
                      : `Tus ${pending ? pending.lines.length : data!.lines.length} productos`}
                  </h2>
                  {!pending ? (
                    <button type="button" className="edit" onClick={closeCart}>
                      + Agregar
                    </button>
                  ) : null}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {pending
                    ? pending.lines.map((line, idx) => {
                        const matching = line.variantId
                          ? data?.lines.find((x) => x.variantId === line.variantId)
                          : data?.lines.find((x) => x.productName === line.productName)
                        const prodId = line.productId ?? matching?.productId ?? null
                        const varId = line.variantId ?? matching?.variantId ?? null
                        const page = prodId ? pages[prodId] : undefined
                        const v = varId
                          ? page?.product.variants.find((item) => item.id === varId)
                          : undefined
                        const photo = page
                          ? mediaFor(page, v?.color ?? null).photos[0]?.thumbnail
                          : null
                        return (
                          <div
                            key={`${line.productName}-${line.variantName}-${idx}`}
                            className="vp-it"
                          >
                            {photo ? (
                              <img src={photo} alt="" />
                            ) : (
                              <span className="vp-it-ph">
                                <ShoppingBag className="size-6 opacity-30" aria-hidden="true" />
                              </span>
                            )}
                            <div>
                              <b>{line.productName}</b>
                              <p className="vp-muted">
                                {[
                                  line.variantName,
                                  line.quantity === 1 ? "1 unidad" : `${line.quantity} unidades`,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </div>
                            <span className="der">
                              <b>{m(line.unitCents * line.quantity)}</b>
                            </span>
                          </div>
                        )
                      })
                    : data!.lines.map((line) => {
                        const page = line.productId ? pages[line.productId] : undefined
                        const v = page?.product.variants.find((item) => item.id === line.variantId)
                        const photo = page
                          ? mediaFor(page, v?.color ?? null).photos[0]?.thumbnail
                          : null
                        const detailParts = [
                          v?.color ?? null,
                          v?.size
                            ? `${page?.product.columnLabel ?? "Talla"} ${v.size}`
                            : line.variantName,
                          line.quantity === 1 ? "1 par" : `${line.quantity} unidades`,
                        ].filter(Boolean)
                        return (
                          <div key={line.variantId} className="vp-it">
                            {photo ? (
                              <img src={photo} alt="" />
                            ) : (
                              <span className="vp-it-ph">
                                <ShoppingBag className="size-6 opacity-30" aria-hidden="true" />
                              </span>
                            )}
                            <div>
                              <b>{line.productName ?? "Producto ya no disponible"}</b>
                              <p className="vp-muted">{detailParts.join(" · ")}</p>
                              {line.problem ? <p className="mal">{line.problem.message}</p> : null}
                              {line.promotion?.flash ? (
                                <LineFlash flash={line.promotion.flash} />
                              ) : null}
                            </div>
                            <span className="der">
                              {line.unitCents !== null ? (
                                <b>{m(line.unitCents * line.quantity)}</b>
                              ) : null}
                              <button
                                type="button"
                                className="edit"
                                disabled={busy}
                                onClick={() => setChangingLine(line)}
                              >
                                Cambiar
                              </button>
                            </span>
                          </div>
                        )
                      })}
                </div>

                <div className="vp-sum">
                  {summaryRows}
                  <div className="vp-row t">
                    <span>Total</span>
                    <b className="disp">{totalText}</b>
                  </div>
                </div>
                {/* El titular y los otros dos sí o no; la política entera, al tocar (tablero 06, 2). */}
                {store.returns ? (
                  <div className="vp-col" style={{ gap: 4, fontSize: 14 }}>
                    {store.returns.headline ? <b>↺ {store.returns.headline}</b> : null}
                    <span className="vp-muted">{returnsInBrief(store.returns)}</span>
                    <details>
                      <summary style={{ minHeight: 44, cursor: "pointer", alignContent: "center" }}>
                        Ver cambios y devoluciones
                      </summary>
                      <CustomerReturns policy={store.returns} returnsHref="/returns" warrantyHref="/warranty" />
                    </details>
                  </div>
                ) : null}
              </section>

              {/* Caja 2: Entrega o ¿A quién y dónde? */}
              {pending ? (
                <section className="vp-box">
                  <div className="cab">
                    <h2>Entrega</h2>
                    {pending.canAbandon ? (
                      <button
                        type="button"
                        className="edit"
                        disabled={busy}
                        onClick={() => void cart.abandon(pending.id)}
                      >
                        Cambiar
                      </button>
                    ) : null}
                  </div>
                  <p>
                    <b>
                      {[
                        dayWords(pending.deliverOn, days),
                        pending.slot?.label ? `de ${pending.slot.label}` : null,
                      ]
                        .filter(Boolean)
                        .join(", ") ||
                        pending.deliveryName ||
                        "Entrega coordinada"}
                    </b>
                    <br />
                    <span className="vp-muted">
                      {[pending.customerName, pending.deliveryZone].filter(Boolean).join(" · ")}
                    </span>
                  </p>
                </section>
              ) : !method ? (
                <section className="vp-box">
                  <h2>Entrega</h2>
                  <p className="vp-muted">
                    La entrega de esta tienda se coordina por chat: escríbele a Sofi o por WhatsApp.
                  </p>
                </section>
              ) : deliverySaved ? (
                <section className="vp-box">
                  <div className="cab">
                    <h2>Entrega</h2>
                    <button
                      type="button"
                      className="edit"
                      onClick={() => {
                        setEditingDelivery(true)
                        setTimeout(() => document.getElementById("d-calle")?.focus(), 40)
                      }}
                    >
                      Cambiar
                    </button>
                  </div>
                  {days.length > 0 && method.type !== "ParcelService" ? (
                    <>
                      <p className="vp-muted">¿Qué día?</p>
                      <div className="chips2">
                        {days.map((d) => (
                          <button
                            key={d.date}
                            type="button"
                            className={cn(form.deliverOn === d.date && "on")}
                            onClick={() => void updateSavedSchedule({ deliverOn: d.date })}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}
                  {slots.length > 0 && method.type !== "ParcelService" ? (
                    <div className="chips2">
                      {slots.map((s) => {
                        const on = form.slot?.start === s.start && form.slot?.end === s.end
                        return (
                          <button
                            key={`${s.start}-${s.end}`}
                            type="button"
                            className={cn(on && "on")}
                            onClick={() =>
                              void updateSavedSchedule({ slot: { start: s.start, end: s.end } })
                            }
                          >
                            {s.label}
                          </button>
                        )
                      })}
                    </div>
                  ) : null}
                  <p>
                    {form.customerName}
                    <br />
                    <span className="vp-muted">
                      {[
                        method.type === "OnSitePickup"
                          ? method.details || method.name
                          : method.type === "ParcelService"
                            ? `${form.agency} · ${form.destination}`
                            : maskAddress(form.address),
                        placeName,
                        form.customerPhone ? `celular ${maskPhone(form.customerPhone)}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </p>
                </section>
              ) : (
                <section className="vp-box" id="datosBox">
                  <div className="cab">
                    <h2>¿A quién y dónde?</h2>
                    {data?.delivery ? (
                      <button
                        type="button"
                        className="edit"
                        disabled={busy}
                        onClick={async () => {
                          if (!validateBeforePay()) return
                          if (await cart.saveDelivery(payloadOf(form, method))) {
                            keepDraft(link, null)
                            setEditingDelivery(false)
                          }
                        }}
                      >
                        Guardar
                      </button>
                    ) : null}
                  </div>

                  {orderableDeliveries.length > 1 ? (
                    <div className="chips2" role="radiogroup" aria-label="Forma de entrega">
                      {orderableDeliveries.map((d) => {
                        const on = d.id === method.id
                        return (
                          <button
                            key={d.id}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            className={cn(on && "on")}
                            onClick={() =>
                              updateForm({
                                deliveryMethodId: d.id,
                                district: null,
                                zone: null,
                              })
                            }
                          >
                            {d.name}
                          </button>
                        )
                      })}
                    </div>
                  ) : null}

                  {method.type === "OnSitePickup" &&
                  (method.details || method.openingHours.length > 0) ? (
                    <p className="vp-muted">
                      {[method.details, ...method.openingHours.map(hoursText)]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : null}

                  <label className="vp-field" htmlFor="d-nombre">
                    Tu nombre
                    <input
                      id="d-nombre"
                      autoComplete="name"
                      maxLength={120}
                      placeholder="Nombre y apellido"
                      className={cn(missingField === "customerName" && "falta")}
                      value={form.customerName}
                      onChange={(e) => updateForm({ customerName: e.target.value })}
                    />
                  </label>

                  <label className="vp-field" htmlFor="d-cel">
                    Tu WhatsApp
                    <input
                      id="d-cel"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      maxLength={30}
                      placeholder="9 dígitos"
                      className={cn(missingField === "customerPhone" && "falta")}
                      value={form.customerPhone}
                      onChange={(e) => updateForm({ customerPhone: e.target.value })}
                    />
                  </label>

                  {method.zoneBy === "district" ? (
                    <PlacePicker
                      id="d-distrito"
                      label="Distrito"
                      sorted
                      placeholder="Escribe tu distrito"
                      invalid={missingField === "district"}
                      value={form.district}
                      onChange={(district) => updateForm({ district })}
                      options={districts.map((d) => ({
                        value: d.code,
                        name: d.name,
                        price: placePriceText(d.zone, m),
                      }))}
                    />
                  ) : null}

                  {method.zoneBy === "zone" ? (
                    <PlacePicker
                      id="d-zona"
                      label="Distrito / Zona"
                      placeholder="Escribe tu zona"
                      invalid={missingField === "zone"}
                      value={form.zone}
                      onChange={(zone) => updateForm({ zone })}
                      options={method.zones.map((z) => ({
                        value: z.name,
                        name: z.name,
                        price: placePriceText(z, m),
                      }))}
                    />
                  ) : null}

                  {method.type === "ParcelService" ? (
                    <>
                      <label className="vp-field" htmlFor="d-agencia">
                        Agencia
                        {method.agencies.length > 0 ? (
                          <select
                            id="d-agencia"
                            className={cn(missingField === "agency" && "falta")}
                            value={form.agency}
                            onChange={(e) => updateForm({ agency: e.target.value })}
                          >
                            <option value="">Elige la agencia</option>
                            {method.agencies.map((a) => (
                              <option key={a} value={a}>
                                {a}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id="d-agencia"
                            maxLength={60}
                            placeholder="Ej. Shalom"
                            className={cn(missingField === "agency" && "falta")}
                            value={form.agency}
                            onChange={(e) => updateForm({ agency: e.target.value })}
                          />
                        )}
                      </label>
                      <label className="vp-field" htmlFor="d-destino">
                        Ciudad de destino
                        <input
                          id="d-destino"
                          maxLength={80}
                          autoComplete="address-level2"
                          placeholder="Ej. Trujillo"
                          className={cn(missingField === "destination" && "falta")}
                          value={form.destination}
                          onChange={(e) => updateForm({ destination: e.target.value })}
                        />
                      </label>
                      <label className="vp-field" htmlFor="d-recoge">
                        Quién recoge
                        <input
                          id="d-recoge"
                          maxLength={80}
                          placeholder="Nombre completo"
                          className={cn(missingField === "pickupName" && "falta")}
                          value={form.pickupName}
                          onChange={(e) => updateForm({ pickupName: e.target.value })}
                        />
                      </label>
                      <label className="vp-field" htmlFor="d-dni">
                        DNI o carné de extranjería
                        <input
                          id="d-dni"
                          maxLength={20}
                          placeholder="8 números"
                          className={cn(missingField === "pickupDocument" && "falta")}
                          value={form.pickupDocument}
                          onChange={(e) => updateForm({ pickupDocument: e.target.value })}
                        />
                      </label>
                    </>
                  ) : method.type !== "OnSitePickup" ? (
                    <label className="vp-field" htmlFor="d-calle">
                      Dirección
                      <input
                        id="d-calle"
                        autoComplete="street-address"
                        maxLength={240}
                        placeholder="Av., número"
                        className={cn(missingField === "address" && "falta")}
                        value={form.address}
                        onChange={(e) => updateForm({ address: e.target.value })}
                      />
                    </label>
                  ) : null}

                  <label className="vp-field" htmlFor="d-ref">
                    Referencia (opcional)
                    <input
                      id="d-ref"
                      maxLength={500}
                      placeholder="Portón negro, frente al parque"
                      value={form.notes}
                      onChange={(e) => updateForm({ notes: e.target.value })}
                    />
                  </label>

                  {days.length > 0 && method.type !== "ParcelService" ? (
                    <>
                      <p className="vp-muted">¿Qué día?</p>
                      <div className="chips2">
                        {days.map((d) => (
                          <button
                            key={d.date}
                            type="button"
                            className={cn(form.deliverOn === d.date && "on")}
                            onClick={() => updateForm({ deliverOn: d.date })}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}

                  {slots.length > 0 && method.type !== "ParcelService" ? (
                    <div className="chips2">
                      {slots.map((s) => {
                        const on = form.slot?.start === s.start && form.slot?.end === s.end
                        return (
                          <button
                            key={`${s.start}-${s.end}`}
                            type="button"
                            className={cn(on && "on")}
                            onClick={() => updateForm({ slot: { start: s.start, end: s.end } })}
                          >
                            {s.label}
                          </button>
                        )
                      })}
                    </div>
                  ) : null}
                </section>
              )}

              {/* Caja 3: Factura opcional si la tienda da factura */}
              {options?.issuesInvoices ? (
                invoiceDraft ? (
                  <section className="vp-box">
                    <div className="cab">
                      <h2>Factura</h2>
                      <button type="button" className="edit" onClick={() => setInvoiceOpen(true)}>
                        Cambiar
                      </button>
                    </div>
                    <p>
                      <b>{invoiceDraft.legalName}</b>
                      <br />
                      <span className="vp-muted">RUC {invoiceDraft.taxId}</span>
                    </p>
                    <button
                      type="button"
                      className="vp-link"
                      style={{ justifyContent: "flex-start" }}
                      onClick={() => {
                        setInvoiceDraft(null)
                        writeInvoiceDraft(link, null)
                      }}
                    >
                      Prefiero boleta
                    </button>
                  </section>
                ) : (
                  <section className="vp-box">
                    <div className="cab">
                      <div>
                        <h2>¿Necesitas factura?</h2>
                        <p className="vp-muted">Si no, recibes boleta.</p>
                      </div>
                      <button type="button" className="edit" onClick={() => setInvoiceOpen(true)}>
                        Pedir factura
                      </button>
                    </div>
                  </section>
                )
              ) : null}
            </div>

            {/* Columna derecha (sticky en computadora) */}
            <div className="vp-col">
              <section className="vp-box">
                <div className="solo resumen-pago">
                  <h2>Total a pagar</h2>
                  {summaryRows}
                  <div className="vp-row grande">
                    <span>Total</span>
                    <b className="disp">{totalText}</b>
                  </div>
                </div>

                {primaryPayment ? (
                  <button
                    type="button"
                    className="vp-btn solo"
                    disabled={busy || expired}
                    onClick={handlePayNow}
                  >
                    {cart.busy ??
                      `Pagar ahora${payNowCents !== null ? ` · ${m(payNowCents)}` : ""}`}
                  </button>
                ) : null}

                {otherMethods.length > 0 ? (
                  <div className="solo vp-col">
                    <p className="vp-muted" style={{ textAlign: "center" }}>
                      {onlineNames}
                    </p>
                    <button
                      type="button"
                      className="vp-btn line"
                      disabled={busy}
                      onClick={() => handleOtherMethods(null)}
                    >
                      Otras formas de pagar
                    </button>
                  </div>
                ) : null}

                <button type="button" className="vp-link" onClick={() => openSofi()}>
                  ¿Dudas? Pregúntale a Sofi
                </button>

                <button
                  type="button"
                  className="vp-link wa-link"
                  onClick={() => startWhatsApp.current(null)}
                >
                  <VpWhatsAppIcon size={18} />
                  {data?.fromWhatsapp ? "Seguir por WhatsApp" : "Prefiero pedir por WhatsApp"}
                </button>

                {!pending || pending.canAbandon ? (
                  <button
                    type="button"
                    className="vp-link"
                    style={{ color: "var(--ink2)", fontWeight: 600 }}
                    onClick={() => setLeaveStep("why")}
                  >
                    Ya no lo quiero
                  </button>
                ) : null}
              </section>
            </div>
          </main>
        )}

        <VpFooter store={store} onWhatsApp={() => startWhatsApp.current(null)} />
      </div>

      {/* Barra fija inferior en celular cuando hay carrito activo */}
      {hasItems && !released && !localDone ? (
        <div className="vp-bar">
          <button
            type="button"
            className="sofi-tap salta"
            aria-label="Pregúntale a Sofi"
            onClick={() => openSofi()}
          >
            <SofiOrb size={46} />
          </button>
          <span className="tot">
            <small>Total</small>
            <b className="disp">{totalText}</b>
          </span>
          <button
            type="button"
            className="vp-btn"
            disabled={busy || expired || !primaryPayment}
            onClick={handlePayNow}
          >
            {cart.busy ?? "Pagar ahora"}
          </button>
          {otherMethods.length > 0 ? (
            <button
              type="button"
              className="vp-link otras-bar"
              onClick={() => handleOtherMethods(null)}
            >
              {onlineNames} · <u>otras formas de pagar</u>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Hoja «Cambiar» producto */}
      {changingLine ? (
        <ChangeItemSheet
          line={changingLine}
          page={withLineStock(
            changingLine.productId ? pages[changingLine.productId] : undefined,
            changingLine,
          )}
          currency={currency}
          busy={busy}
          onClose={() => setChangingLine(null)}
          onChat={() => openSofi()}
          onSave={async (toVariantId, nextQty) => {
            const fromVariantId = changingLine.variantId
            const ok = await cart.edit((lines) => {
              const moved = changeVariant(lines, fromVariantId, toVariantId)
              return setQuantity(moved, toVariantId, nextQty)
            })
            if (ok) {
              setChangingLine(null)
              const nowTotal =
                cart.latest.current?.cart.quote?.totalCents ??
                cart.latest.current?.cart.subtotalCents ??
                null
              setAviso(
                nowTotal !== null
                  ? `✓ Cambio guardado. Tu total es ${m(nowTotal)}`
                  : "✓ Cambio guardado.",
              )
            }
          }}
          onRemove={async () => {
            const fromVariantId = changingLine.variantId
            const ok = await cart.edit((lines) => setQuantity(lines, fromVariantId, 0))
            if (ok) {
              setChangingLine(null)
              const nextCart = cart.latest.current?.cart ?? null
              const nowTotal = nextCart?.quote?.totalCents ?? nextCart?.subtotalCents ?? null
              setAviso(
                nextCart?.lines.length && nowTotal !== null
                  ? `Quitamos ese producto. Tu total es ${m(nowTotal)}`
                  : "",
              )
            }
          }}
        />
      ) : null}

      {/* Hojas de rescate «Ya no lo quiero» */}
      {leaveStep === "why" ? (
        <WhyLeaveSheet
          onClose={() => setLeaveStep(null)}
          onSelect={(reason) => setLeaveStep({ rescue: reason })}
        />
      ) : leaveStep && "rescue" in leaveStep ? (
        <RescueSheet
          reason={leaveStep.rescue}
          hasOnDelivery={hasOnDelivery}
          untilText={activeHeldUntil ? untilWords(activeHeldUntil) : null}
          returnHeadline={store.returnHeadline}
          busy={busy}
          onClose={() => setLeaveStep(null)}
          onAction={(act) => {
            setLeaveStep(null)
            if (act === "on_delivery") {
              const cod = options?.payments.find((p) => p.collection === "on_delivery")
              handleOtherMethods(cod?.id ?? null)
            } else if (act === "catalog") {
              closeCart()
            } else if (act === "sofi") {
              openSofi("No sé qué talla elegir")
            }
          }}
          onRelease={async () => {
            if (pending) {
              if (!pending.canAbandon) {
                setLeaveStep(null)
                setAviso(
                  "Este pedido tiene un pago en curso o lo anotó la tienda: escríbele a Sofi para cambiarlo.",
                )
                return
              }
              const ok = await cart.abandon(pending.id)
              if (!ok) return
            }
            setLeaveStep(null)
            setReleased(true)
            window.scrollTo(0, 0)
          }}
        />
      ) : null}

      {/* Hoja «Datos para tu factura» */}
      {invoiceOpen ? (
        <InvoiceSheet
          initial={invoiceDraft}
          onClose={() => setInvoiceOpen(false)}
          onSave={(draft) => {
            setInvoiceDraft(draft)
            writeInvoiceDraft(link, draft)
            setInvoiceOpen(false)
          }}
        />
      ) : null}

      {/* Hoja «Otras formas de pagar» */}
      {otherPayOpen && otherMethods.length > 0 ? (
        <OtherPaymentsSheet
          methods={otherMethods}
          initialMethodId={otherPayOpen.initialMethodId}
          deliveryType={method?.type}
          currency={currency}
          busy={busy}
          error={cart.problem?.message ?? null}
          onClose={() => {
            setOtherPayOpen(null)
            clearProblem()
          }}
          onConfirm={(chosen, paysWithCents) => {
            void placeWithPayment(chosen, paysWithCents)
          }}
        />
      ) : null}
    </div>
  )
}
