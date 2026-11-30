import { money } from "@gestoria/app/money"
import { ClockBoxes, clockText, remainingText, useFlashLeft } from "@gestoria/app/storefront/flash"
import { brandStyle, Logo, SofiMini } from "@gestoria/app/storefront/frames"
import { swatch } from "@gestoria/app/storefront/lib"
import { Contact } from "@gestoria/app/storefront/product"
import { Search, ShoppingBag } from "lucide-react"
import { type MouseEvent, type ReactNode, useEffect, useState } from "react"
import {
  type Catalog,
  type CatalogProduct,
  categoriesOf,
  type Filters,
  filterProducts,
  filtersOf,
  GROUPS,
  homeHref,
  NO_FILTERS,
  type PromotionInfo,
  sizesOf,
} from "../lib/catalog"
import { choiceQuery } from "../lib/choice"
import { Notice, useStorefront } from "./useStorefront"

/** Un filtro es un enlace: sin JavaScript carga la página filtrada; con él, cambia ahí mismo. */
function FilterLink({
  to,
  on,
  className,
  onGo,
  children,
  label,
}: {
  to: Filters
  on: boolean
  className: string
  onGo: (next: Filters) => void
  children: ReactNode
  label?: string
}) {
  const go = (event: MouseEvent) => {
    // Abrir en otra pestaña sigue siendo del navegador.
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onGo(to)
  }
  return (
    <a
      href={homeHref(to)}
      className={on ? `${className} on` : className}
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

function Card({
  product,
  currency,
  size,
  eager,
}: {
  product: CatalogProduct
  currency: string
  size: string
  eager: boolean
}) {
  const chosen = product.sizes.find(
    (s) => s.localeCompare(size, "es", { sensitivity: "base" }) === 0,
  )
  return (
    <li>
      <a
        className="sf-card"
        href={`/${product.slug}${choiceQuery({ color: null, size: chosen ?? null })}`}
      >
        <span className="sf-photo">
          {product.photo ? (
            <img
              src={product.photo.storefront}
              alt=""
              width={600}
              height={600}
              loading={eager ? "eager" : "lazy"}
            />
          ) : (
            <ShoppingBag className="size-12 opacity-30" aria-hidden />
          )}
          {product.sale && product.available ? (
            <span className="gal-chip sale" data-flash={product.sale.flash ? "" : undefined}>
              {product.sale.flash
                ? "⚡ Relámpago"
                : product.sale.percentOff
                  ? `${product.sale.all ? "" : "Hasta "}−${product.sale.percentOff} %`
                  : product.sale.name}
            </span>
          ) : null}
        </span>
        <span className="sf-name">{product.name}</span>
        <span className="price">
          <b>
            {product.from ? <small>Desde </small> : null}
            {money(product.priceCents, currency)}
          </b>
          {product.priceCents < product.listCents ? (
            <s>{money(product.listCents, currency)}</s>
          ) : null}
        </span>
        {product.available && product.sale?.flash ? (
          <>
            <CardClock flash={product.sale.flash} />
            <span className="sold">
              {remainingText(product.sale.flash) ?? product.sale.flash.endsText}
            </span>
          </>
        ) : null}
        {!product.available ? (
          <span className="sf-out">Agotado</span>
        ) : product.stateText ? (
          <span className="sold">{product.stateText}</span>
        ) : null}
        {product.colors.length > 1 ? (
          <span
            className="sf-tones"
            role="img"
            aria-label={`Colores: ${product.colors.map((c) => c.value).join(", ")}`}
          >
            {product.colors.slice(0, 6).map((c) => (
              <i key={c.value} style={{ background: swatch(c.hex, c.hex2) }} />
            ))}
            {product.colors.length > 6 ? <small>+{product.colors.length - 6}</small> : null}
          </span>
        ) : null}
        {product.sizes.length ? (
          <span className="fine">
            {product.sizes.length === 1 ? "Talla" : "Tallas"} {product.sizes.join(" · ")}
          </span>
        ) : null}
      </a>
    </li>
  )
}

/** La portada de la tienda: su catálogo, con buscador, grupos, categorías y tallas. */
export function CatalogView({
  catalog,
  initial,
  promotion,
}: {
  catalog: Catalog
  initial: Filters
  /** Es la página de una promoción: sus productos, sin buscador ni filtros. */
  promotion?: PromotionInfo
}) {
  const { store, products } = catalog
  const link = store.link ?? ""
  const [filters, setFilters] = useState(initial)
  const { cart, notice, ask, dismiss } = useStorefront(link)
  // «Atrás» y «Adelante» del navegador vuelven a lo que se estaba mirando.
  useEffect(() => {
    const back = () => setFilters(filtersOf(new URLSearchParams(window.location.search)))
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [])
  // Cada filtro es un paso de la historia; escribir en el buscador reemplaza el de ahora.
  const go = (next: Filters, mode: "push" | "replace" = "push") => {
    setFilters(next)
    window.history[mode === "push" ? "pushState" : "replaceState"](null, "", homeHref(next))
  }
  const found = filterProducts(products, filters)
  const categories = categoriesOf(products)
  const sizes = sizesOf(products)
  const groups = GROUPS.map((g) => ({ ...g, items: products.filter(g.has) })).filter(
    (g) => g.items.length,
  )
  const filtering = Object.values(filters).some(Boolean)
  const toggle = (key: "category" | "size" | "group", value: string): Filters => ({
    ...filters,
    [key]: filters[key] === value ? "" : value,
  })
  const openCart = () =>
    ask("El carrito todavía no está disponible en esta página.", "cart", { store: link })
  const chat = () =>
    ask("El chat todavía no está disponible en esta página.", "chat", {
      store: link,
      productId: null,
      variantId: null,
      color: null,
      size: null,
    })
  return (
    <div className="vv sf-home" style={brandStyle(store.color)}>
      <header className="hd gut">
        <Logo name={store.name} src={store.logo} />
        <div className="grow" style={{ minWidth: 0 }}>
          <h1 className="hd-name">
            <FilterLink to={NO_FILTERS} on={false} className="" onGo={go}>
              {store.name}
            </FilterLink>
          </h1>
          {store.payments.length ? (
            <p className="hd-sub">Pagas con {store.payments.slice(0, 3).join(", ")}</p>
          ) : null}
        </div>
        <button type="button" className="sf-sofi-head sofi-hop" onClick={chat}>
          <SofiMini size={36} />
          <span>
            <b>Sofi</b>
            <small>Pregúntale lo que quieras</small>
          </span>
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={`Tu carrito, ${cart.count} ${cart.count === 1 ? "producto" : "productos"}`}
          onClick={openCart}
        >
          <ShoppingBag className="size-5" aria-hidden />
          {cart.count ? <span className="badge">{cart.count}</span> : null}
        </button>
      </header>

      <main className="sf-main gut">
        {store.cover ? <img className="sf-cover" src={store.cover} alt="" /> : null}
        {promotion ? (
          <PromoBanner promotion={promotion} />
        ) : (
          <FlashBand products={products} go={go} />
        )}

        {products.length && !promotion ? (
          <>
            <search>
              <form
                className="sf-search"
                action="/"
                method="get"
                onSubmit={(e) => e.preventDefault()}
              >
                <Search className="size-5" aria-hidden />
                <input
                  type="search"
                  name="q"
                  value={filters.q}
                  maxLength={80}
                  placeholder="Buscar en la tienda"
                  aria-label="Buscar en la tienda"
                  onChange={(e) => go({ ...filters, q: e.target.value }, "replace")}
                />
                {(["category", "size", "group"] as const).map((key) =>
                  filters[key] ? (
                    <input key={key} type="hidden" name={key} value={filters[key]} />
                  ) : null,
                )}
              </form>
            </search>

            {groups.length ? (
              <nav className="cols" aria-label="Grupos">
                {groups.map((g) => {
                  const photo = g.items.find((p) => p.photo)?.photo
                  return (
                    <FilterLink
                      key={g.id}
                      to={toggle("group", g.id)}
                      on={filters.group === g.id}
                      className={photo ? "col" : "col bare"}
                      onGo={go}
                    >
                      {photo ? <img src={photo.thumbnail} alt="" width={36} height={36} /> : null}
                      {g.label}
                    </FilterLink>
                  )
                })}
              </nav>
            ) : null}

            {categories.length ? (
              <nav className="sf-chips" aria-label="Categorías">
                <FilterLink
                  to={{ ...filters, category: "" }}
                  on={!filters.category}
                  className="qchip"
                  onGo={go}
                >
                  Todo
                </FilterLink>
                {categories.map((c) => (
                  <FilterLink
                    key={c}
                    to={toggle("category", c)}
                    on={filters.category === c}
                    className="qchip"
                    onGo={go}
                  >
                    {c}
                  </FilterLink>
                ))}
              </nav>
            ) : null}

            {sizes.length ? (
              <nav className="sf-sizes" aria-label="Tallas">
                <span className="opt-l">Tu talla</span>
                {sizes.map((s) => (
                  <FilterLink
                    key={s}
                    to={toggle("size", s)}
                    on={filters.size === s}
                    className="sz"
                    label={filters.size === s ? `Talla ${s}, quitar` : `Talla ${s}`}
                    onGo={go}
                  >
                    {s}
                  </FilterLink>
                ))}
              </nav>
            ) : null}

            <div className="sf-count">
              <p className="muted" role="status">
                {found.length} {found.length === 1 ? "producto" : "productos"}
              </p>
              {filtering ? (
                <FilterLink to={NO_FILTERS} on={false} className="sf-clear" onGo={go}>
                  Quitar filtros
                </FilterLink>
              ) : null}
            </div>
          </>
        ) : null}

        {found.length ? (
          <ul className="sf-grid">
            {found.map((p, i) => (
              <Card
                key={p.id}
                product={p}
                currency={store.currency}
                size={filters.size}
                eager={i < 4}
              />
            ))}
          </ul>
        ) : (
          <div className="box sf-empty">
            <h2>
              {products.length
                ? "No hay productos con lo que buscas"
                : promotion
                  ? "Los productos de esta promoción no están en la web"
                  : "Todavía no hay productos publicados"}
            </h2>
            <p className="muted">
              {products.length
                ? "Prueba con otra palabra o quita los filtros."
                : `Vuelve pronto o escríbele a ${store.name}.`}
            </p>
          </div>
        )}

        <footer className="sf-foot">
          {store.contact.length ? (
            <section>
              <h2>Contacto</h2>
              <Contact store={store} />
            </section>
          ) : null}
          <p className="fine">
            Hecho con <b>gestorIA</b>
          </p>
        </footer>
      </main>

      <div className="bar">
        <div className="bar-main gut">
          {cart.count ? (
            <>
              <button type="button" className="bar-mid" onClick={openCart}>
                <small>Tu carrito ({cart.count})</small>
                {cart.totalCents !== null ? <b>{money(cart.totalCents, store.currency)}</b> : null}
              </button>
              <button type="button" className="btn" onClick={openCart}>
                Ver carrito
              </button>
            </>
          ) : (
            <button type="button" className="bar-mid sf-ask sofi-hop" onClick={chat}>
              <SofiMini size={44} />
              <span className="flex flex-col">
                <strong>¿Dudas? Pregúntale a Sofi</strong>
                <small>Responde con lo que dice {store.name}</small>
              </span>
            </button>
          )}
        </div>
      </div>
      <Notice text={notice} store={store} onClose={dismiss} />
    </div>
  )
}
