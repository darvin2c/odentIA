import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { type Browser, expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, REPARTO, STORE_ID, surface, WEB, type Who } from "./entorno"

/**
 * gestorIA Reparto en un navegador de celular (tablero 23 del lienzo principal; lienzo de Pedidos,
 * tablero 08; ADR 0260), contra su servidor y su base de verdad:
 * - Rosa suma a Kevin en Equipo y repartidores y el cajón le arma el link de un solo uso.
 * - Kevin abre el link en su celular (390 px, táctil), «Aceptar», su perfil la primera vez.
 * - «Hoy»: su pedido empacado, «Salí con el pedido» en su pantalla completa.
 * - «Cobrar y entregar» con el POS: el botón de abajo apagado («Elige cómo pagó», «Toma la foto del
 *   voucher aprobado») hasta que está todo; con la foto, se entrega, y la tienda lo ve cobrado a su
 *   nombre.
 * Cada pantalla a 390 px, sin desborde. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const API = `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}`
const PHONE = { width: 390, height: 844 }

/** Una foto de verdad para la cámara: un PNG chico. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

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

/** El token de quien está en la cuenta de mentira ahora. */
async function tokenNow(): Promise<string> {
  return ((await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }).token
}

async function send(method: string, path: string, body?: unknown, token?: string): Promise<Json> {
  token ??= await tokenNow()
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      origin: WEB,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

/** Un celular: 390 px, táctil. */
async function phone(browser: Browser) {
  const context = await browser.newContext({
    viewport: PHONE,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
    reducedMotion: "reduce",
  })
  return context.newPage()
}

test.describe.configure({ mode: "serial" })

const setup = { link: "", courier: "", order: "", number: "", pos: "" }

test.beforeAll(async () => {
  await as("rosa")
  const pos = await send("POST", "/payment-methods", { kind: "pos" })
  setup.pos = pos.method.id
  const efectivo = (await send("POST", "/payment-methods", { kind: "efectivo" })).method.id
  const reparto = (
    await send("POST", "/delivery-methods", {
      name: "Reparto con la app",
      type: "DeliveryModeOwnFleet",
      cost: "fijo",
      priceCents: 1000,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await send("POST", "/products", {
      name: "Zapatilla de lona",
      listPriceCents: 12900,
      options: [{ name: "Talla", values: ["38"] }],
    })
  ).product.id as string
  const variant = (await send("GET", `/products/${product}`)).product.variants[0].id
  await send("POST", `/variants/${variant}/movements`, { kind: "entrada", quantity: 5 })
  const today = (await send("GET", "/dispatch")).today
  // Zapatilla S/ 129 + envío S/ 10 = S/ 139, al recibir.
  const order = (
    await send("POST", "/orders", {
      customerName: "Rocío Paredes",
      customerPhone: "+51 987 654 321",
      channel: "whatsapp",
      address: "Av. Los Ruiseñores 312, Santa Anita",
      lines: [{ variantId: variant, quantity: 1 }],
      deliveryMethodId: reparto,
      paymentMethodId: efectivo,
      deliverOn: today,
    })
  ).order as Json
  setup.order = order.id
  setup.number = order.number
})

test("Rosa suma a Kevin y el cajón le arma el link de gestorIA Reparto", async ({ page }) => {
  await as("rosa")
  await page.setViewportSize({ width: 1366, height: 860 })
  await page.goto(`/tiendas/${STORE_ID}/configuracion/equipo`)
  const couriers = page.getByRole("region", { name: "Repartidores" })
  await couriers.getByRole("button", { name: "Agregar repartidor" }).first().click()
  const form = surface(page, "Agregar repartidor")
  await form.getByLabel("Nombre").fill("Kevin Rojas")
  await form.getByLabel("Celular").fill("955101202")
  await form.getByRole("button", { name: "Agregar repartidor" }).click()
  const done = surface(page, "Kevin Rojas ya reparte para tu tienda")
  const message = done.getByText(/te invita a repartir con gestorIA/)
  await expect(message).toBeVisible()
  await expect(done.getByRole("link", { name: "Enviar por WhatsApp" })).toBeVisible()
  const text = (await message.textContent()) ?? ""
  const link = new RegExp(`${REPARTO}/i/[A-Za-z0-9_-]{22}`).exec(text)?.[0]
  expect(link, text).toBeTruthy()
  setup.link = link!
  await done.getByRole("button", { name: "Listo" }).click()
  await expect(couriers.getByRole("listitem").filter({ hasText: "Kevin Rojas" })).toContainText(
    "Invitado a gestorIA Reparto",
  )
  setup.courier = (await send("GET", "/couriers")).couriers.find(
    (c: Json) => c.name === "Kevin Rojas",
  ).id
  // La tienda le asigna el pedido de Rocío y lo empaca: «Se lo di a Kevin».
  await send("POST", `/orders/${setup.order}/courier`, {
    courier: { courierId: setup.courier },
  })
  await send("POST", `/orders/${setup.order}/packed`)
})

test("Kevin entra por la invitación, sale, y cobra con el POS: «Entregado» se activa con todo", async ({
  browser,
}) => {
  // Lo que mira la tienda, con el token de Rosa: la cuenta de mentira queda con Kevin.
  await as("rosa")
  const rosa = await tokenNow()
  const stateNow = async () => (await send("GET", `/orders/${setup.order}`, undefined, rosa)).order
  await as("kevin")
  const page = await phone(browser)
  await page.goto(setup.link)
  await expect(
    page.getByRole("heading", { name: "Calzados Rosa te invita a repartir" }),
  ).toBeVisible()
  await noSideScroll(page)
  await shot(page, "reparto-invitacion-390")
  await page.getByRole("button", { name: "Aceptar" }).tap()

  // La primera vez: su perfil, una vez para todas sus tiendas.
  await expect(page.getByRole("heading", { name: "Bienvenido a gestorIA Reparto" })).toBeVisible()
  await page.getByLabel("Con qué repartes").fill("Moto Honda roja")
  await page.getByLabel("Placa").fill("1234-5a")
  await shot(page, "reparto-perfil-390")
  await page.getByRole("button", { name: "Guardar y ver mis entregas" }).tap()

  // «Hoy»: su pedido empacado, por salir.
  const store = page.getByRole("region", { name: "Calzados Rosa" })
  await expect(store.getByText("Por salir: 1")).toBeVisible()
  await noSideScroll(page)
  await shot(page, "reparto-hoy-390")
  await store.getByRole("button", { name: "Salí con el pedido" }).tap()
  const leave = page.getByRole("dialog", { name: "Salir · Calzados Rosa" })
  await expect(leave.getByText(`${setup.number} · Rocío P.`)).toBeVisible()
  await shot(page, "reparto-salir-390")
  await leave.getByRole("button", { name: "Salí con este pedido" }).tap()
  await expect(
    page.getByRole("status").filter({ hasText: "Listo: saliste con 1 pedido." }),
  ).toBeVisible()
  // Pasada la espera de «Deshacer», se envía: la tienda lo ve en camino.
  await expect.poll(async () => (await stateNow()).state, { timeout: 20_000 }).toBe("en_camino")

  // «Cobrar y entregar», en su pantalla completa.
  const card = page.getByRole("listitem").filter({ hasText: `${setup.number} · Rocío P.` })
  await card.getByRole("button", { name: "Cobrar y entregar" }).tap()
  const screen = page.getByRole("dialog", {
    name: new RegExp(`Cobrar y entregar · ${setup.number}`),
  })
  await expect(screen.getByText(/^S\/\s139$/)).toBeVisible()
  await expect(screen.getByRole("link", { name: "Llamar a Rocío" })).toBeVisible()
  await expect(screen.getByRole("link", { name: "Abrir el mapa" })).toBeVisible()
  const confirm = screen.getByRole("button", { name: "Entregado" })
  await expect(confirm).toBeDisabled()
  await expect(screen.getByText("Elige cómo pagó.")).toBeVisible()
  await shot(page, "reparto-cobrar-390")
  await screen.getByText("Tarjeta, con el POS").tap()
  await expect(screen.getByRole("radio", { name: /Tarjeta, con el POS/ })).toBeChecked()
  const voucher = screen.getByRole("button", { name: "Voucher aprobado · Entregado" })
  await expect(voucher).toBeDisabled()
  await expect(screen.getByText("Toma la foto del voucher aprobado.")).toBeVisible()
  await shot(page, "reparto-pos-sin-foto-390")
  await screen.locator('input[type="file"]').setInputFiles({
    name: "voucher.png",
    mimeType: "image/png",
    buffer: PNG,
  })
  await expect(voucher).toBeEnabled()
  await noSideScroll(page)
  await shot(page, "reparto-pos-con-foto-390")
  await voucher.tap()
  await expect(
    page.getByRole("status").filter({ hasText: /Listo: entregaste el pedido de Rocío/ }),
  ).toBeVisible()
  await shot(page, "reparto-entregado-390")

  // La tienda lo ve entregado, cobrado con el POS a nombre de Kevin.
  await expect.poll(async () => (await stateNow()).state, { timeout: 20_000 }).toBe("entregado")
  const order = await stateNow()
  expect(order.payments).toHaveLength(1)
  expect(order.payments[0]).toMatchObject({
    kind: "al_recibir",
    status: "confirmado",
    hasPhoto: true,
  })
  await page.context().close()
})
