import { randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID, surface, WEB, type Who } from "./environment"

/**
 * El repartidor visto desde la tienda (ADR 0249), contra su servidor y su base de verdad:
 * - Rosa, en su celular (390 px), agrega a Kevin en Equipo y repartidores con el código de «Mi QR»;
 *   sin permiso de cámara, la pantalla lo dice y deja escribirlo.
 * - Le asigna un pedido; él lo marca y la tienda lo ve entregado a su nombre.
 * - Lo saca, y él deja de ver todo.
 * La app del repartidor es de Android: aquí lo suyo va por la API, con su cuenta; sus pantallas las
 * recorre `android/journey.py`. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const SERVER = `http://127.0.0.1:${API_PORT}`
const STORE = `/api/stores/${STORE_ID}`
const COURIER = `/api/courier/stores/${STORE_ID}`
const PHONE = { width: 390, height: 844 }

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`) })
}

async function noSideScroll(page: Page) {
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )
  expect(fits, "la pantalla no se desborda a lo ancho").toBe(true)
}

async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

/** El token de una persona; la cuenta de mentira queda con ella. */
async function tokenOf(who: Who): Promise<string> {
  await as(who)
  return ((await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }).token
}

const tokens = { rosa: "", kevin: "" }

async function send(
  who: keyof typeof tokens,
  method: string,
  path: string,
  body?: unknown,
): Promise<Json> {
  const response = await fetch(`${SERVER}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${tokens[who]}`,
      // La app de la tienda llama desde su origen; la del repartidor, de Android, sin uno.
      ...(who === "rosa" ? { origin: WEB } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

test.describe.configure({ mode: "serial" })

const setup = { delivery: "", cash: "", order: "", number: "", totalCents: 0, courier: "" }

test.beforeAll(async () => {
  tokens.rosa = await tokenOf("rosa")
  tokens.kevin = await tokenOf("kevin")
  setup.cash = (await send("rosa", "POST", `${STORE}/payment-methods`, { kind: "cash" })).method.id
  setup.delivery = (
    await send("rosa", "POST", `${STORE}/delivery-methods`, {
      name: "Reparto con la app",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await send("rosa", "POST", `${STORE}/products`, {
      name: "Zapatilla del reparto",
      listPriceCents: 12900,
      options: [{ name: "Talla", values: ["38"] }],
    })
  ).product.id as string
  const variant = (await send("rosa", "GET", `${STORE}/products/${product}`)).product.variants[0].id
  await send("rosa", "POST", `${STORE}/variants/${variant}/movements`, {
    kind: "entry",
    quantity: 5,
  })
  const order = (
    await send("rosa", "POST", `${STORE}/orders`, {
      customerName: "Rocío Paredes",
      customerPhone: "+51 987 654 321",
      channel: "whatsapp",
      address: "Av. Los Ruiseñores 312, Santa Anita",
      lines: [{ variantId: variant, quantity: 1 }],
      deliveryMethodId: setup.delivery,
      paymentMethodId: setup.cash,
      deliverOn: (await send("rosa", "GET", `${STORE}/dispatch`)).today,
    })
  ).order as Json
  Object.assign(setup, { order: order.id, number: order.number, totalCents: order.totalCents })
  // «Mi QR» pide su perfil guardado: con él la tienda sabe a quién agrega.
  await send("kevin", "PATCH", "/api/courier/profile", {
    name: "Kevin Rojas",
    vehicle: "Moto Honda roja",
    plate: "1234-5a",
  })
})

test.afterAll(async () => {
  if (setup.delivery)
    await send("rosa", "PATCH", `${STORE}/delivery-methods/${setup.delivery}`, { isActive: false })
})

test("Rosa agrega a Kevin desde su tienda con el código de «Mi QR»", async ({ page }) => {
  const { code } = await send("kevin", "POST", "/api/courier/pairing")
  await as("rosa")
  // Sin permiso de cámara, siempre igual en cualquier navegador.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Sin permiso", "NotAllowedError")
    }
  })
  await page.setViewportSize(PHONE)
  await page.goto(`/s/${STORE_ID}/settings/team`)
  const couriers = page.getByRole("region", { name: "Repartidores" })
  await couriers.getByRole("button", { name: "Agregar repartidor" }).first().click()
  const form = surface(page, "Agregar repartidor")
  await form.getByRole("button", { name: "Escanear con la cámara" }).click()
  await expect(form.getByRole("alert")).toContainText("Dale permiso o escribe el código.")
  // Como lo escribe una persona: en minúsculas y con un guion en medio.
  await form.getByLabel("Código").fill(`${code.slice(0, 4)}-${code.slice(4)}`.toLowerCase())
  await noSideScroll(page)
  await shot(page, "reparto-agregar-codigo-390")
  await form.getByRole("button", { name: "Ver quién es" }).click()
  await expect(form.getByText("Kevin Rojas", { exact: true })).toBeVisible()
  await expect(form.getByText("Moto Honda roja · 1234-5A")).toBeVisible()
  await noSideScroll(page)
  await shot(page, "reparto-agregar-quien-es-390")
  await form.getByRole("button", { name: "Agregar", exact: true }).click()
  await expect(
    page.getByText("Agregaste a Kevin Rojas. Ya lo puedes elegir en Despachos."),
  ).toBeVisible()
  await expect(couriers.getByRole("listitem").filter({ hasText: "Kevin Rojas" })).toContainText(
    "Usa gestorIA Reparto · Moto Honda roja · 1234-5A",
  )
  await noSideScroll(page)
  await shot(page, "reparto-agregado-390")
  // Sin un segundo paso: ya reparte para la tienda.
  const me = await send("kevin", "GET", "/api/courier/me")
  expect(me.stores.map((one: Json) => one.name)).toEqual(["Calzados Rosa"])
  setup.courier = (await send("rosa", "GET", `${STORE}/couriers`)).couriers.find(
    (one: Json) => one.name === "Kevin Rojas",
  ).id
})

test("lo que la tienda le asigna le llega, y lo que él marca se ve en el pedido", async ({
  page,
}) => {
  await send("rosa", "POST", `${STORE}/orders/${setup.order}/courier`, {
    courier: { courierId: setup.courier },
  })
  await send("rosa", "POST", `${STORE}/orders/${setup.order}/packed`)
  const [day] = (await send("kevin", "GET", "/api/courier/today")).days
  expect(day.orders.map((one: Json) => one.id)).toEqual([setup.order])
  await send("kevin", "POST", `${COURIER}/orders/${setup.order}/shipped`, { key: randomUUID() })
  await send("kevin", "POST", `${COURIER}/orders/${setup.order}/delivered`, {
    key: randomUUID(),
    payments: [{ methodId: setup.cash, amountCents: setup.totalCents }],
  })
  const { order } = await send("rosa", "GET", `${STORE}/orders/${setup.order}`)
  expect(order.state).toBe("delivered")
  expect(order.payments).toHaveLength(1)
  expect(order.payments[0]).toMatchObject({ kind: "on_delivery", status: "confirmed" })

  await as("rosa")
  await page.goto(`/s/${STORE_ID}/orders/${setup.order}`)
  await expect(
    page.getByRole("heading", { name: `Pedido ${setup.number} · Rocío Paredes`, level: 1 }),
  ).toBeVisible()
  await expect(
    page
      .getByRole("region", { name: "El seguimiento" })
      .getByText(/Kevin Rojas/)
      .first(),
  ).toBeVisible()
  await shot(page, "reparto-pedido-entregado")
})

test("al sacarlo, Kevin deja de ver lo de la tienda", async ({ page }) => {
  await as("rosa")
  await page.goto(`/s/${STORE_ID}/settings/team`)
  const couriers = page.getByRole("region", { name: "Repartidores" })
  await couriers.getByRole("button", { name: "Cambiar a Kevin Rojas" }).click()
  await surface(page, "Kevin Rojas").getByRole("button", { name: "Sacar" }).click()
  const removed = page.waitForResponse(
    (res) =>
      res.url().endsWith(`${STORE}/couriers/${setup.courier}`) &&
      res.request().method() === "DELETE",
  )
  await page.getByRole("alertdialog").getByRole("button", { name: "Sacar" }).click()
  expect((await removed).status()).toBe(200)
  await expect(couriers.getByRole("listitem").filter({ hasText: "Kevin Rojas" })).toHaveCount(0)
  expect((await send("kevin", "GET", "/api/courier/me")).stores).toEqual([])
  expect((await send("kevin", "GET", "/api/courier/today")).days).toEqual([])
})
