import { money } from "@gestoria/app/money"
import { ClockBoxes, clockText, remainingText, useFlashLeft } from "@gestoria/app/storefront/flash"
import { brandStyle, SofiOrb } from "@gestoria/app/storefront/frames"
import {
  type Choice,
  firstChoice,
  mediaFor,
  needsSize,
  type Showcase,
  shownPrice,
  soldOutOf,
  storeBenefits,
  storeFreeFrom,
  variantOf,
} from "@gestoria/app/storefront/lib"
import {
  type FreeNote,
  VpFooter,
  VpFreeBar,
  VpHeader,
  VpProductOptions,
  VpSheet,
  VpSofiBubble,
} from "@gestoria/app/storefront/product"
import { ShoppingBag } from "lucide-react"
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react"
import {
  type Catalog,
  type CatalogProduct,
  cardBadgeOf,
  categoriesOf,
  type Filters,
  filterProducts,
  filtersOf,
  GROUPS,
  hasSize,
  homeHref,
  NO_FILTERS,
  type PromotionInfo,
  sizesOf,
  storyTagOf,
} from "../lib/catalog"
import { ambiguousVariant, choiceQuery } from "../lib/choice"
import { AddedSheet, Notice, useStorefront, whatsapp } from "./useStorefront"

function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ")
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

/** Un filtro es un enlace: sin JavaScript carga la página filtrada; con él, cambia ahí mismo. */
function FilterLink({
  to,
  on,
  className = "",
  onGo,
  children,
  label,
}: {
  to: Filters
  on: boolean
  className?: string
  onGo: (next: Filters) => void
  children: ReactNode
  label?: string
}) {
  const go = (event: MouseEvent) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onGo(to)
  }
  return (
    <a
      href={homeHref(to)}
      className={cn(className, on && "on")}
      aria-current={on ? "true" : undefined}
      aria-label={label}
      onClick={go}
    >
      {children}
    </a>
  )
}

/**
 * La franja de arriba cuando hay relámpago: cuántas ofertas hay y cuánto falta para que termine la
 * primera (la hora la dice el servidor). Al tocarla, la vitrina muestra solo las ofertas.
 */
function FlashBand({ products, go }: { products: CatalogProduct[]; go: (next: Filters) => void }) {
  const flashes = products.flatMap((p) => (p.available && p.sale?.flash ? [p.sale.flash] : []))
  const first = flashes.sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt))[0]
  if (!first) return null
  return <FlashBandBody count={flashes.length} first={first} go={go} />
}

function FlashBandBody({
  count,
  first,
  go,
}: {
  count: number
  first: NonNullable<NonNullable<CatalogProduct["sale"]>["flash"]>
  go: (next: Filters) => void
}) {
  const left = useFlashLeft(first)
  if (left <= 0) return null
  return (
    <FilterLink
      to={{ ...NO_FILTERS, group: "sale" }}
      on={false}
      className="sf-flash-band"
      onGo={go}
    >
      <span className="sf-band-text">
        ⚡ {count === 1 ? "Oferta relámpago ahora" : `${count} ofertas relámpago ahora`} ·{" "}
        {count === 1 ? "termina en" : "la primera termina en"}
      </span>
      <ClockBoxes endsAt={first.endsAt} left={left} />
    </FilterLink>
  )
}

/**
 * La cabecera de la página de una promoción (el link de Meta): su nombre y hasta cuándo, con el
 * contador a la hora del servidor. Si terminó lo dice y los precios que se ven son los de hoy (D18).
 */
function PromoBanner({ promotion }: { promotion: PromotionInfo }) {
  const left = useFlashLeft(promotion)
  const over = promotion.state === "ended" || (promotion.state === "active" && left <= 0)
  const countdown = promotion.state === "active" && promotion.flash && !over
  return (
    <section className="sf-flash-band sf-promo" data-state={over ? "ended" : promotion.state}>
      <h2>{promotion.name}</h2>
      {over ? (
        <p>Esta promoción terminó el {promotion.endsOn}. Los precios que ves son los de hoy.</p>
      ) : promotion.state === "scheduled" ? (
        <p>Empieza el {promotion.startsOn}.</p>
      ) : (
        <p>
          {countdown ? (
            <>
              ⚡ Termina en <time dateTime={promotion.endsAt}>{clockText(left)}</time> ·{" "}
            </>
          ) : null}
          {promotion.endsText.charAt(0).toUpperCase() + promotion.endsText.slice(1)}
        </p>
      )}
      <a href="/" className="sf-promo-all">
        Ver toda la tienda
      </a>
    </section>
  )
}

/** El contador propio de cada producto en relámpago, a la hora del servidor. */
function CardClock({
  flash,
}: {
  flash: NonNullable<NonNullable<CatalogProduct["sale"]>["flash"]>
}) {
  const left = useFlashLeft(flash)
  if (left <= 0) return null
  return <ClockBoxes endsAt={flash.endsAt} left={left} />
}

/** Hoja «Elige color y talla» al tocar «Lo quiero» en la historia de la portada. */
function QuickBuySheet({
  product,
  preferredSize,
  currency,
  onClose,
  onAdd,
  onChat,
}: {
  product: CatalogProduct
  preferredSize: string
  currency: string
  onClose: () => void
  onAdd: (page: Showcase, variantId: string, quantity: number) => void
  onChat: (productId: string, prompt?: string) => void
}) {
  const [page, setPage] = useState<Showcase | null>(null)
  const [failed, setFailed] = useState(false)
  const [choice, setChoice] = useState<Choice>({ color: null, size: null })
  const [quantity, setQuantity] = useState(1)
  const sizesRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    setPage(null)
    setFailed(false)
    setQuantity(1)
    fetch(`/api/product/${product.id}`)
      .then((r) => (r.ok ? (r.json() as Promise<Showcase>) : null))
      .then((loaded) => {
        if (!alive) return
        if (!loaded) {
          setFailed(true)
          return
        }
        const first = firstChoice(loaded)
        const matchingSize = preferredSize
          ? loaded.product.sizes.find(
              (s) =>
                s.localeCompare(preferredSize, "es", { sensitivity: "base" }) === 0 &&
                variantOf(loaded, { color: first.color, size: s })?.available,
            )
          : null
        setChoice({
          color: first.color,
          size: matchingSize ?? (loaded.product.sizes.length <= 1 ? first.size : null),
        })
        setPage(loaded)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [product.id, preferredSize])

  const picked = page ? variantOf(page, choice) : undefined
  const shown = page ? shownPrice(page, choice) : null
  const ready = Boolean(picked?.available)
  const photo = page ? mediaFor(page, choice.color).photos[0]?.thumbnail : product.photo?.thumbnail
  const unitCents = shown?.priceCents ?? product.priceCents
  const colLabel = (page?.product.columnLabel ?? "talla").toLowerCase()
  const soldOut = page ? soldOutOf(page, choice) : null
  // Sin tallas nunca se pide talla; con tallas y ninguna elegida, sí.
  const pending = page && needsSize(page) && !choice.size ? `Elige tu ${colLabel}` : null
  const idleLabel = soldOut ? "Avísame cuando vuelva" : (pending ?? "No disponible por ahora")

  return (
    <VpSheet title="Elige color y talla" onClose={onClose}>
      <div className="mini">
        {photo ? (
          <img src={photo} alt="" />
        ) : (
          <span className="mini-ph">
            <ShoppingBag className="size-8 opacity-30" aria-hidden="true" />
          </span>
        )}
        <div>
          <h1>{product.name}</h1>
          <span className="vp-price">{money(unitCents, currency)}</span>
        </div>
      </div>

      {failed ? (
        <>
          <p className="vp-muted">Abre el detalle del producto para ver todas sus opciones.</p>
          <a className="vp-btn" href={`/${product.slug}`}>
            Ver detalle
          </a>
        </>
      ) : !page ? (
        <p className="vp-muted">Cargando opciones…</p>
      ) : (
        <>
          <VpProductOptions
            page={page}
            choice={choice}
            quantity={quantity}
            onChoose={setChoice}
            onQuantity={setQuantity}
            onChat={() => {
              onClose()
              onChat(product.id)
            }}
            sizesRef={sizesRef}
          />
          <div className="pie">
            <button
              type="button"
              className={cn("vp-btn", soldOut ? "line" : !ready && "floja")}
              onClick={() => {
                if (soldOut) {
                  onClose()
                  onChat(product.id, soldOut.prompt)
                  return
                }
                if (!picked || !picked.available) {
                  const box = sizesRef.current
                  if (box) {
                    box.scrollIntoView({ behavior: "smooth", block: "center" })
                    box.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus()
                  }
                  return
                }
                onAdd(page, picked.id, quantity)
              }}
            >
              {ready
                ? `Agregar al carrito · ${money(unitCents * quantity, currency)}`
                : idleLabel}
            </button>
          </div>
        </>
      )}
    </VpSheet>
  )
}

function ShelfCard({
  product,
  currency,
  selectedSize,
  eager,
}: {
  product: CatalogProduct
  currency: string
  selectedSize: string
  eager: boolean
}) {
  const sizeOk = hasSize(product, selectedSize)
  const chosenSize = selectedSize && sizeOk ? selectedSize : null
  const badge = cardBadgeOf(product)
  return (
    <a
      className={cn("card2", (!sizeOk || !product.available) && "dim")}
      href={`/${product.slug}${choiceQuery({ color: null, size: chosenSize })}`}
    >
      <span className="ph">
        {product.photo ? (
          <img
            src={product.photo.storefront}
            alt=""
            width={600}
            height={750}
            loading={eager ? "eager" : "lazy"}
          />
        ) : (
          <ShoppingBag className="size-12 opacity-30" aria-hidden="true" />
        )}
        {badge ? <span className="badge2">{badge}</span> : null}
      </span>
      <b className="card2-name">{product.name}</b>
      <span className="pr">
        {product.from ? (
          <small style={{ fontFamily: "inherit", fontSize: "0.72em", fontWeight: 600 }}>
            Desde{" "}
          </small>
        ) : null}
        {money(product.priceCents, currency)}
        {product.priceCents < product.listCents ? (
          <s>{money(product.listCents, currency)}</s>
        ) : null}
      </span>
      {product.available && product.sale?.flash ? (
        <>
          <CardClock flash={product.sale.flash} />
          <span className="vp-muted">
            {remainingText(product.sale.flash) ?? product.sale.flash.endsText}
          </span>
        </>
      ) : null}
      {selectedSize && !sizeOk ? <span className="vp-muted">Sin talla {selectedSize}</span> : null}
    </a>
  )
}

/** La portada de la tienda: historia destacada, beneficios, grupos, talla, categorías y estante. */
export function CatalogView({
  catalog,
  initial,
  promotion,
}: {
  catalog: Catalog
  initial: Filters
  /** Es la página de una promoción: su cabecera y sus productos, sin la historia ni los filtros. */
  promotion?: PromotionInfo
}) {
  const { store, products } = catalog
  const link = store.link ?? ""
  const [filters, setFilters] = useState(initial)
  const [storyIndex, setStoryIndex] = useState(0)
  const [quickProduct, setQuickProduct] = useState<CatalogProduct | null>(null)
  const { cart, live, added, clearAdded, notice, ask, dismiss } = useStorefront(link)

  useEffect(() => {
    const back = () => {
      const params = new URLSearchParams(window.location.search)
      if (!params.has("cart")) setFilters(filtersOf(params))
    }
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [])

  const go = (next: Filters, mode: "push" | "replace" = "push") => {
    setFilters(next)
    window.history[mode === "push" ? "pushState" : "replaceState"](null, "", homeHref(next))
  }

  const categories = store.categories?.length ? store.categories : categoriesOf(products)
  const sizes = sizesOf(products)
  const groups = GROUPS.map((g) => ({ ...g, items: products.filter(g.has) })).filter(
    (g) => g.items.length > 0,
  )
  // En el estante del prototipo, elegir «¿Qué talla eres?» atenúa lo que no tiene esa talla (`dim` + «Sin talla X»).
  const shelf = filterProducts(products, { ...filters, size: "" })
  // El destacado no luce un agotado si hay otros que sí se pueden pedir.
  const onSale = products.filter((p) => p.available)
  const storyItems = (onSale.length ? onSale : products).slice(0, 6)
  const hero = storyItems[storyIndex % Math.max(1, storyItems.length)] ?? null
  const heroSizes = hero ? (hero.allSizes?.length ? hero.allSizes : hero.sizes) : []
  const benefits = storeBenefits(store, (c) => money(c, store.currency))

  const toggle = (key: "category" | "size" | "group", value: string): Filters => ({
    ...filters,
    [key]: filters[key].localeCompare(value, "es", { sensitivity: "base" }) === 0 ? "" : value,
  })

  const openCart = () =>
    ask("El carrito todavía no está disponible en esta página.", "cart", { store: link })
  const chat = (productId: string | null = null, prompt: string | null = null) =>
    ask("El chat todavía no está disponible en esta página.", "chat", {
      store: link,
      productId,
      variantId: null,
      color: null,
      size: filters.size || null,
      prompt,
    })

  // Feliz cuando ya agregó algo (como en el prototipo); si no, atenta.
  const sofiMood = cart.count > 0 ? "happy" : "attentive"
  const freeFrom = storeFreeFrom(store)
  const freeNote: FreeNote | null = live
    ? live.free
    : freeFrom
      ? { kind: "from", fromCents: freeFrom }
      : null

  return (
    <div className="sf-page">
      <div className="vv vp flow con-barra" style={brandStyle(store.color)}>
        <div className="tienda">
          <VpHeader
            store={store}
            longSubtitle
            categories={categories}
            activeCategory={filters.category || null}
            homeActive={!filters.category && !filters.group}
            homeHref="/"
            onGoHome={() => go(NO_FILTERS)}
            categoryHref={(c) => homeHref({ ...filters, category: c, group: "" })}
            onSelectCategory={(c) =>
              go({
                ...filters,
                category:
                  filters.category.localeCompare(c, "es", { sensitivity: "base" }) === 0 ? "" : c,
                group: "",
              })
            }
            searchQuery={filters.q}
            onSearch={(q) => go({ ...filters, q }, "replace")}
            sofiContext="Te ayudo a elegir"
            sofiMood={sofiMood}
            onChat={() => chat(null)}
            cartCount={cart.count}
            cartTotalCents={cart.totalCents}
            onOpenCart={openCart}
          />

          <main className="vp-main">
            <div className="vit">
              {promotion ? (
                <PromoBanner promotion={promotion} />
              ) : (
                <FlashBand products={products} go={go} />
              )}

              {live?.heldUntil && cart.count > 0 ? (
                <VpSofiBubble>
                  {live.customerName
                    ? `${live.customerName}, tu pedido sigue separado`
                    : "Tu pedido sigue separado"}{" "}
                  hasta {untilWords(live.heldUntil)}.{" "}
                  <button type="button" className="vp-link en" onClick={openCart}>
                    Ver mi carrito
                  </button>
                </VpSofiBubble>
              ) : null}

              {cart.count > 0 && freeNote ? (
                <VpFreeBar currency={store.currency} note={freeNote} />
              ) : null}

              {hero && !promotion ? (
                <section className="stage" aria-label="Destacados">
                  <div className="media">
                    {hero.photo ? (
                      <img src={hero.photo.storefront} alt={hero.name} />
                    ) : store.cover ? (
                      <img src={store.cover} alt={store.name} />
                    ) : (
                      <ShoppingBag className="size-16 opacity-30" aria-hidden="true" />
                    )}
                    {storyItems.length > 1 ? (
                      <span className="barras" aria-hidden="true">
                        {storyItems.map((item, idx) => (
                          <i key={item.id} className={idx <= storyIndex ? "on" : undefined} />
                        ))}
                      </span>
                    ) : null}
                    {hero.sale || hero.state === "clearance" ? (
                      // Con una oferta de verdad, Sofi la anuncia junto a la etiqueta.
                      <span className="tag con-sofi" key={hero.id}>
                        <SofiOrb size={22} mood="happy" />
                        {storyTagOf(hero)}
                      </span>
                    ) : (
                      <span className="tag">{storyTagOf(hero)}</span>
                    )}
                    {storyItems.length > 1 ? (
                      <span className="pasos">
                        <button
                          type="button"
                          aria-label="Historia anterior"
                          onClick={() =>
                            setStoryIndex((storyIndex - 1 + storyItems.length) % storyItems.length)
                          }
                        >
                          ‹
                        </button>
                        {storyIndex + 1} de {storyItems.length}
                        <button
                          type="button"
                          aria-label="Historia siguiente"
                          onClick={() => setStoryIndex((storyIndex + 1) % storyItems.length)}
                        >
                          ›
                        </button>
                      </span>
                    ) : null}
                  </div>
                  <div className="info">
                    <span className="ceja">
                      {storyTagOf(hero)} en {store.name}
                    </span>
                    <div className="vp-row">
                      <h1>{hero.name}</h1>
                      <span className="vp-price">
                        {hero.from ? (
                          <small style={{ fontSize: "0.55em", fontWeight: 600 }}>Desde </small>
                        ) : null}
                        {money(hero.priceCents, store.currency)}
                        {hero.priceCents < hero.listCents ? (
                          <s>{money(hero.listCents, store.currency)}</s>
                        ) : null}
                      </span>
                    </div>
                    {hero.colors[0]?.value || hero.stateText || hero.description ? (
                      <p className="vp-muted">
                        {[hero.colors[0]?.value, hero.stateText ?? hero.description]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}
                    {heroSizes.length > 0 ? (
                      <div className="sz-row" role="group" aria-label="Tallas del destacado">
                        {heroSizes.map((s) => {
                          const soldOut = !hasSize(hero, s)
                          const on =
                            filters.size.localeCompare(s, "es", { sensitivity: "base" }) === 0
                          return (
                            <button
                              key={s}
                              type="button"
                              disabled={soldOut}
                              className={on ? "on" : undefined}
                              aria-pressed={on}
                              onClick={() => go(toggle("size", s))}
                            >
                              {s}
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                    <div className="dos">
                      <button
                        type="button"
                        className={cn("vp-btn", !hero.available && "line")}
                        disabled={!hero.available}
                        onClick={() => setQuickProduct(hero)}
                      >
                        {hero.available ? "Lo quiero" : "Agotado"}
                      </button>
                      <a
                        className="vp-btn line"
                        href={`/${hero.slug}${choiceQuery({
                          color: null,
                          size: filters.size && hasSize(hero, filters.size) ? filters.size : null,
                        })}`}
                      >
                        Ver detalle
                      </a>
                    </div>
                  </div>
                </section>
              ) : store.cover && !promotion ? (
                <section className="stage">
                  <div className="media">
                    <img src={store.cover} alt={store.name} />
                  </div>
                  <div className="info">
                    <h1>{store.name}</h1>
                  </div>
                </section>
              ) : null}

              {benefits.length > 0 && !promotion ? (
                <div className="benef" aria-label="Ventajas de la tienda">
                  {benefits.map((b) => (
                    <div key={b.title}>
                      <b>{b.title}</b>
                      <span>{b.sub}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {products.length > 0 ? (
                <>
                  <div className="filtros" hidden={Boolean(promotion)}>
                    {groups.length > 0 ? (
                      <nav className="grupos" aria-label="Grupos">
                        {groups.map((g) => {
                          const photo = g.items.find((p) => p.photo)?.photo
                          return (
                            <FilterLink
                              key={g.id}
                              to={toggle("group", g.id)}
                              on={filters.group === g.id}
                              className={photo ? "" : "bare"}
                              onGo={go}
                            >
                              {photo ? (
                                <img src={photo.thumbnail} alt="" width={38} height={38} />
                              ) : null}
                              {g.label}
                            </FilterLink>
                          )
                        })}
                      </nav>
                    ) : null}

                    {sizes.length > 0 ? (
                      <div className="talla-q" role="region" aria-label="¿Qué talla eres?">
                        <b>¿Qué talla eres?</b>
                        <div className="sz-row">
                          {sizes.map((s) => {
                            const on =
                              filters.size.localeCompare(s, "es", { sensitivity: "base" }) === 0
                            return (
                              <FilterLink
                                key={s}
                                to={toggle("size", s)}
                                on={on}
                                label={on ? `Talla ${s}, quitar` : `Talla ${s}`}
                                onGo={go}
                              >
                                {s}
                              </FilterLink>
                            )
                          })}
                        </div>
                      </div>
                    ) : null}

                    {categories.length > 0 ? (
                      <nav className="cats" aria-label="Categorías">
                        <FilterLink
                          to={{ ...filters, category: "", group: "" }}
                          on={!filters.category}
                          onGo={go}
                        >
                          Todo
                        </FilterLink>
                        {categories.map((c) => (
                          <FilterLink
                            key={c}
                            to={{
                              ...filters,
                              category:
                                filters.category.localeCompare(c, "es", {
                                  sensitivity: "base",
                                }) === 0
                                  ? ""
                                  : c,
                              group: "",
                            }}
                            on={
                              filters.category.localeCompare(c, "es", {
                                sensitivity: "base",
                              }) === 0
                            }
                            onGo={go}
                          >
                            {c}
                          </FilterLink>
                        ))}
                      </nav>
                    ) : null}
                  </div>

                  <div className="cat" aria-label="Productos">
                    {shelf.length > 0 ? (
                      shelf.map((product, index) => (
                        <ShelfCard
                          key={product.id}
                          product={product}
                          currency={store.currency}
                          selectedSize={filters.size}
                          eager={index < 4}
                        />
                      ))
                    ) : (
                      <div className="nada" role="status">
                        <b>
                          No encontramos{" "}
                          {filters.q.trim() ? `«${filters.q.trim()}»` : "productos con ese filtro"}.
                        </b>
                        <span className="vp-muted">
                          Sofi puede buscarlo por ti o avisarte cuando llegue.
                        </span>
                        <button
                          type="button"
                          className="vp-btn line"
                          style={{ width: "auto" }}
                          onClick={() => chat(null)}
                        >
                          Pregúntale a Sofi
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="cat">
                  <div className="nada" role="status">
                    <b>
                      {promotion
                        ? "Los productos de esta promoción no están en la web."
                        : "Pronto habrá productos aquí."}
                    </b>
                    <span className="vp-muted">
                      Pregúntale a Sofi por lo que buscas o escríbele a {store.name}.
                    </span>
                    <button
                      type="button"
                      className="vp-btn line"
                      style={{ width: "auto" }}
                      onClick={() => chat(null)}
                    >
                      Pregúntale a Sofi
                    </button>
                  </div>
                </div>
              )}
            </div>
          </main>

          <VpFooter store={store} onWhatsApp={() => whatsapp(store, link)} />
        </div>

        <div className="vp-bar">
          {live?.heldUntil && cart.count > 0 ? (
            <div className="bar-up2">⏱ Te lo separamos hasta {untilWords(live.heldUntil)}</div>
          ) : null}
          {cart.count > 0 ? (
            <>
              <button
                type="button"
                className="sofi-tap salta"
                aria-label="Pregúntale a Sofi"
                onClick={() => chat(null)}
              >
                <SofiOrb size={46} mood={sofiMood} />
              </button>
              <button type="button" className="sofi-tap ancho" onClick={openCart}>
                <span>
                  <small>
                    Tu carrito ({cart.count}){live?.deliveryPending ? " · sin envío" : ""}
                  </small>
                  <b className="disp" style={{ fontSize: 19 }}>
                    {cart.totalCents !== null
                      ? money(cart.totalCents, store.currency)
                      : "Ver carrito"}
                  </b>
                </span>
              </button>
              <button
                type="button"
                className="vp-btn"
                style={{ flex: "none", width: "auto" }}
                onClick={openCart}
              >
                Pagar ahora
              </button>
            </>
          ) : (
            <button type="button" className="sofi-tap ancho salta" onClick={() => chat(null)}>
              <SofiOrb size={48} />
              <span>
                <b>¿Dudas? Pregúntale a Sofi</b>
                <small>Responde con lo que dice {store.name}</small>
              </span>
            </button>
          )}
        </div>

        {quickProduct ? (
          <QuickBuySheet
            product={quickProduct}
            preferredSize={filters.size}
            currency={store.currency}
            onClose={() => setQuickProduct(null)}
            onChat={(productId, prompt) => chat(productId, prompt ?? null)}
            onAdd={(page, variantId, quantity) => {
              const variant = page.product.variants.find((v) => v.id === variantId)
              setQuickProduct(null)
              if (!variant || ambiguousVariant(page, variantId)) {
                chat(page.product.id)
                return
              }
              ask("El carrito todavía no está disponible en esta página.", "add", {
                store: link,
                productId: page.product.id,
                productSlug: page.product.slug ?? page.product.id,
                productName: page.product.name,
                variantId,
                color: variant.color,
                size: variant.size,
                quantity,
                unitCents: variant.priceCents,
                currency: store.currency,
              })
            }}
          />
        ) : null}

        <AddedSheet
          added={added}
          currency={store.currency}
          onClose={clearAdded}
          onOpenCart={openCart}
        />

        <Notice text={notice} store={store} onClose={dismiss} />
      </div>
    </div>
  )
}
