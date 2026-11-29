import assert from "node:assert/strict"
import test from "node:test"
import { load, movedTo } from "../src/lib/api.ts"
import {
  categoriesOf,
  filterProducts,
  filtersOf,
  homeHref,
  NO_FILTERS,
  sizesOf,
} from "../src/lib/catalog.ts"
import { ambiguousVariant, choiceOf, choiceQuery } from "../src/lib/choice.ts"
import { cartStateOf, EVENTS, request } from "../src/lib/events.ts"
import { decimalPrice, productJsonLd, scriptJson, summary } from "../src/lib/seo.ts"

const product = (over) => ({
  name: "Botín Chelsea",
  category: "Botines",
  keywords: [],
  colors: [{ value: "negro" }],
  sizes: ["38"],
  state: "in_stock",
  sale: null,
  ...over,
})
const products = [
  product(),
  product({
    name: "Zapatilla de lona",
    category: "Zapatillas",
    keywords: ["tenis"],
    sizes: ["35", "40"],
    sale: { percentOff: 10, all: true },
  }),
  product({ name: "Polo", category: "zapatillas", sizes: ["M", "S"], state: "presale" }),
]
const names = (filters) =>
  filterProducts(products, { ...NO_FILTERS, ...filters }).map((p) => p.name)

test("el buscador ignora tildes y lee el nombre, la categoría, las palabras y el color", () => {
  assert.deepEqual(names({ q: "botin NEGRO" }), ["Botín Chelsea"])
  assert.deepEqual(names({ q: "tenis" }), ["Zapatilla de lona"])
  assert.deepEqual(names({ q: "botin lona" }), [])
})

test("la categoría, la talla y el grupo se cruzan", () => {
  assert.deepEqual(names({ category: "Zapatillas" }), ["Zapatilla de lona", "Polo"])
  assert.deepEqual(names({ category: "Zapatillas", size: "m" }), ["Polo"])
  assert.deepEqual(names({ group: "sale" }), ["Zapatilla de lona"])
  assert.deepEqual(names({ group: "presale", size: "35" }), [])
  // Un grupo que no existe no esconde nada.
  assert.equal(names({ group: "otro" }).length, 3)
})

test("las categorías salen una vez y las tallas en orden", () => {
  assert.deepEqual(categoriesOf(products), ["Botines", "Zapatillas"])
  assert.deepEqual(sizesOf(products), ["35", "38", "40", "S", "M"])
})

test("los filtros van y vuelven por la dirección", () => {
  assert.equal(homeHref(), "/")
  const filters = { q: "botín", category: "Niñas & niños", size: "38", group: "sale" }
  const url = new URL(homeHref(filters), "https://rosa.gestoria24.com")
  assert.deepEqual(filtersOf(url.searchParams), filters)
})

const page = {
  store: { name: "Calzados Rosa", currency: "PEN" },
  product: {
    id: "p1",
    name: "Zapatilla",
    category: "Zapatillas",
    description: "",
    state: "in_stock",
    columnLabel: "Talla",
    facts: [],
    colors: [{ value: "negra" }, { value: "blanca" }],
    sizes: ["38", "39"],
    variants: [
      { id: "a", color: "negra", size: "38", priceCents: 12900, available: true },
      { id: "b", color: "blanca", size: "39", priceCents: 13900, available: false },
    ],
  },
}

test("lo elegido se comparte en la dirección y lo que no existe se ignora", () => {
  const first = { color: "negra", size: null }
  assert.deepEqual(choiceOf(page, new URLSearchParams("color=Blanca&size=39"), first), {
    color: "blanca",
    size: "39",
  })
  assert.deepEqual(choiceOf(page, new URLSearchParams("color=roja&size=50"), first), first)
  assert.equal(choiceQuery({ color: "negra", size: "38" }), "?color=negra&size=38")
  assert.equal(choiceQuery({ color: null, size: null }), "")
})

test("con una opción que la página no elige, no se adivina la variante", () => {
  assert.equal(ambiguousVariant(page, "a"), false)
  const more = {
    product: { variants: [...page.product.variants, { id: "c", color: "negra", size: "38" }] },
  }
  assert.equal(ambiguousVariant(more, "a"), true)
  assert.equal(ambiguousVariant(page, "no-esta"), true)
})

test("un pedido sin nadie que lo atienda no se da por hecho", () => {
  const target = new EventTarget()
  const detail = { store: "rosa" }
  assert.equal(request("cart", detail, target), false)
  // Escuchar no basta: hay que encargarse.
  target.addEventListener(EVENTS.cart, () => {}, { once: true })
  assert.equal(request("cart", detail, target), false)
  let seen
  target.addEventListener(EVENTS.cart, (event) => {
    seen = event.detail
    event.preventDefault()
  })
  assert.equal(request("cart", detail, target), true)
  assert.deepEqual(seen, detail)
})

test("el estado del carrito es de su tienda y con números enteros", () => {
  assert.deepEqual(cartStateOf({ store: "rosa", count: 2, totalCents: 100 }, "rosa"), {
    store: "rosa",
    count: 2,
    totalCents: 100,
  })
  assert.equal(cartStateOf({ store: "otra", count: 2 }, "rosa"), null)
  assert.equal(cartStateOf({ store: "rosa", count: -1 }, "rosa"), null)
  assert.equal(cartStateOf(null, "rosa"), null)
})

test("los datos estructurados dicen el precio y la disponibilidad de cada variante", () => {
  const data = productJsonLd(page, "https://rosa.gestoria24.com/zapatilla", null)
  assert.equal(data["@type"], "ProductGroup")
  assert.deepEqual(
    data.hasVariant.map((v) => [v.offers.price, v.offers.availability.split("/").at(-1)]),
    [
      ["129.00", "InStock"],
      ["139.00", "OutOfStock"],
    ],
  )
  assert.equal(decimalPrice(1500, "CLP"), "1500")
  assert.ok(!scriptJson({ name: "</script><script>" }).includes("<"))
  assert.ok(summary("palabra ".repeat(60)).length <= 160)
})

test("la API se lee por la tienda y distingue «no está» de «no responde»", async () => {
  const answer = (status) => async (url) => {
    assert.equal(url.href, "https://servidor.test/storefront/rosa")
    return new Response("{}", { status })
  }
  const ask = (status) => load("https://servidor.test", "/storefront/rosa", answer(status))
  assert.equal((await ask(200)).status, "ok")
  assert.equal((await ask(404)).status, "missing")
  assert.equal((await ask(429)).status, "unavailable")
  const down = async () => {
    throw new Error("sin red")
  }
  assert.equal((await load("https://servidor.test", "/x", down)).status, "unavailable")
})

test("el nombre de antes lleva a la misma página en el de ahora", () => {
  const url = new URL("https://rosa.gestoria24.com/zapatilla?size=38")
  assert.equal(
    movedTo(url, "rosa", "calzados-rosa"),
    "https://calzados-rosa.gestoria24.com/zapatilla?size=38",
  )
  assert.equal(movedTo(url, "rosa", "rosa"), null)
  assert.equal(movedTo(url, "rosa", null), null)
})
