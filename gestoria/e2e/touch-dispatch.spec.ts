import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { type CDPSession, expect, type Locator, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID, surface, WEB, type Who } from "./environment"

/**
 * Despachos con el dedo, el mouse y el teclado (lienzo de Despachos, tableros 04, 05, 06 y 08),
 * contra su servidor y su base de verdad:
 * - A 390 px con `hasTouch` e `isMobile` y toques de verdad (`Input.dispatchTouchEvent`):
 *   deslizar la semana y el día, mantener ~550 ms una entrega y soltarla en otra franja (abre el
 *   cajón con «Pasar a…» ya lleno y no mueve nada), tocar cada botón de tarjeta (abre el cajón y
 *   nunca actúa) y que lo que se toca mida 44 px.
 * - A 1440 px con el mouse y el teclado: el cajón al lado en «El día», encima en «La semana»;
 *   arrastrar con el mouse y Alt+Intro, flechas e Intro con el teclado abren el mismo cajón.
 * Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
// Alto de sobra: otros recorridos dejan entregas en la tienda y la fila a arrastrar no debe quedar fuera de la pantalla.
const WIDE = { width: 1440, height: 2000 }
const PHONE = { width: 390, height: 844 }
const BASE = `/s/${STORE_ID}`
const API = `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}`

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`) })
}

async function noSideScroll(page: Page) {
  // Si se desborda, dice qué: lo que pasa del borde derecho y no está dentro de algo que se desliza
  // de lado (la tira de etapas, los días), con su posición (lo absoluto se escapa de su caja).
  const wide = await page.evaluate(() => {
    const doc = document.documentElement
    if (doc.scrollWidth <= doc.clientWidth) return []
    const scrolls = (el: Element | null): boolean => {
      for (let at = el; at && at !== doc; at = at.parentElement)
        if (["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(at).overflowX))
          return true
      return false
    }
    return [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => el.getBoundingClientRect().right > doc.clientWidth)
      .filter((el) => getComputedStyle(el).position !== "static" || !scrolls(el.parentElement))
      .slice(0, 5)
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}[${getComputedStyle(el).position}].${String(el.className).slice(0, 50)} → ${Math.round(el.getBoundingClientRect().right)}`,
      )
  })
  expect(wide, "la página no se desborda a lo ancho").toEqual([])
}

async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

async function send(method: string, path: string, body?: unknown): Promise<Json> {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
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

const MORNING = { start: 9 * 60, end: 13 * 60 }
const AFTERNOON = { start: 14 * 60, end: 18 * 60 }

test.describe.configure({ mode: "serial" })

const setup = { efectivo: "", reparto: "", variant: "", today: "" }
const orders = {
  lorena: { id: "", number: "" },
  monica: { id: "", number: "" },
  brenda: { id: "", number: "" },
}

test.beforeAll(async () => {
  await as("rosa")
  await send("PATCH", "/time-slots", { slots: [MORNING, AFTERNOON] })
  setup.efectivo = (
    await send("POST", "/payment-methods", {
      name: "Efectivo táctil",
      typeCode: "10",
      collection: "on_delivery",
    })
  ).method.id
  setup.reparto = (
    await send("POST", "/delivery-methods", {
      name: "Reparto táctil",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await send("POST", "/products", {
      name: "Sandalia táctil",
      listPriceCents: 9100,
      options: [{ name: "Talla", values: ["38"] }],
    })
  ).product.id as string
  setup.variant = (await send("GET", `/products/${product}`)).product.variants[0].id
  await send("POST", `/variants/${setup.variant}/movements`, { kind: "entry", quantity: 9 })
  setup.today = (await send("GET", "/dispatch")).today
  const make = async (customerName: string, slot: typeof MORNING, courier: string) => {
    const order = (
      await send("POST", "/orders", {
        customerName,
        customerPhone: "+51 987 111 222",
        channel: "whatsapp",
        address: "Av. Nicolás Ayllón 4120, Ate",
        lines: [{ variantId: setup.variant, quantity: 1 }],
        deliveryMethodId: setup.reparto,
        paymentMethodId: setup.efectivo,
        deliverOn: setup.today,
      })
    ).order as Json
    await send("POST", `/orders/${order.id}/reschedule`, {
      deliverOn: setup.today,
      slot,
      courier: { name: courier },
    })
    return { id: order.id as string, number: order.number as string }
  }
  orders.lorena = await make("Lorena Táctil", AFTERNOON, "Kevin")
  orders.monica = await make("Mónica Táctil", MORNING, "Jhon")
  orders.brenda = await make("Brenda Táctil", AFTERNOON, "Jhon")
})

test.afterAll(async () => {
  await as("rosa")
  for (const order of Object.values(orders))
    if (order.id) await send("POST", `/orders/${order.id}/cancel`, { reason: "Fin del recorrido" })
  await send("PATCH", "/time-slots", { slots: [] })
  await send("PATCH", `/payment-methods/${setup.efectivo}`, { isActive: false })
  await send("PATCH", `/delivery-methods/${setup.reparto}`, { isActive: false })
})

/** Lo que se mira: el día de antes y el de después se dibujan para deslizar, pero no cuentan. */
const shown = (page: Page): Locator =>
  page.locator(':not([data-pane="-1"] *):not([data-pane="1"] *)')

/** La tarjeta de un pedido en su franja (la última: «Te toca» la repite arriba). */
const cardOf = (page: Page, number: string): Locator =>
  page.locator("[data-task-card]").and(shown(page)).filter({ hasText: number }).last()

/** El centro de un elemento, en la ventana. */
async function center(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error("No se ve")
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** Un dedo que baja, se mueve en pasos y se levanta, como el de verdad. */
async function swipe(
  cdp: CDPSession,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] })
  for (let i = 1; i <= 18; i++)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: from.x + ((to.x - from.x) * i) / 18, y: from.y + ((to.y - from.y) * i) / 18 },
      ],
    })
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
}

/**
 * Mantener una tarjeta y llevarla a un lugar que está más arriba, fuera de la pantalla: el dedo
 * sube al borde, la página se desplaza sola (como en el celular) hasta que el lugar se ve, y ahí se
 * suelta.
 */
async function holdAndDropAbove(
  page: Page,
  cdp: CDPSession,
  from: { x: number; y: number },
  onto: Locator,
) {
  const touch = (point: { x: number; y: number }) =>
    cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] })
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] })
  await page.waitForTimeout(550)
  // Lo que está bajo un punto, sin contar lo que se arrastra.
  const over = (point: { x: number; y: number }) =>
    onto.evaluate((target, p) => {
      const hit = document.elementFromPoint(p.x, p.y)
      return Boolean(hit && target.contains(hit))
    }, point)
  for (let i = 0; i < 120; i++) {
    const box = await onto.boundingBox()
    const point = box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null
    if (point && point.y > 0 && point.y < PHONE.height && (await over(point))) {
      for (let j = 1; j <= 6; j++) await touch(point)
      await page.waitForTimeout(150)
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
      return
    }
    await touch({ x: from.x, y: 20 + (i % 2) })
    await page.waitForTimeout(16)
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  throw new Error("No se llegó a ver el lugar donde soltar")
}

test("con el dedo, a 390 px: deslizar, mantener y soltar, y cada botón abre el cajón", async ({
  browser,
}) => {
  await as("rosa")
  const context = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    hasTouch: true,
    locale: "es-PE",
    timezoneId: "America/Lima",
    reducedMotion: "reduce",
  })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await page.goto(`${WEB}${BASE}/dispatch`)
  await expect(page.getByRole("heading", { name: "Despachos", level: 1 })).toBeVisible()
  const title = page.getByRole("heading", { level: 2 }).first()
  await expect(title).toContainText("· hoy")
  await noSideScroll(page)
  await shot(page, "tactil-dia-390")

  // Deslizar la semana: pasa a la siguiente, el mismo día de la semana. «Hoy» la trae de vuelta.
  const week = page.getByRole("group", { name: /^Semanas: desliza/ })
  const box = await week.boundingBox()
  if (!box) throw new Error("No se ve la semana")
  await swipe(
    cdp,
    { x: box.x + box.width * 0.85, y: box.y + box.height / 2 },
    { x: box.x + box.width * 0.1, y: box.y + box.height / 2 },
  )
  // Chromium encaja el deslizar simulado con el toque siguiente: se toca el título.
  await page.getByRole("heading", { name: "Despachos", level: 1 }).tap()
  await expect(title).not.toContainText("· hoy")
  await shot(page, "tactil-semana-siguiente-390")
  await page.getByRole("button", { name: "Volver a hoy" }).first().tap()
  await expect(title).toContainText("· hoy")

  // Deslizar el día: pasa a mañana.
  const days = page.getByRole("group", { name: /^Días: desliza/ })
  const dayBox = await days.boundingBox()
  if (!dayBox) throw new Error("No se ve el día")
  const y = Math.min(dayBox.y + 60, PHONE.height - 40)
  await swipe(cdp, { x: dayBox.x + 340, y }, { x: dayBox.x + 30, y })
  await page.getByRole("heading", { name: "Despachos", level: 1 }).tap()
  await expect(title).toContainText("mañana")
  await page.getByRole("button", { name: "Volver a hoy" }).first().tap()
  await expect(title).toContainText("· hoy")

  // Mantener a Lorena (tarde) y soltarla en la mañana: se abre su cajón con «Pasar a…» ya lleno.
  const lorena = cardOf(page, orders.lorena.number)
  await lorena.scrollIntoViewIfNeeded()
  const morning = page.getByRole("region", { name: /^9–13 h, / }).and(shown(page))
  const from = await center(lorena.getByRole("button", { name: /^Abrir: Lorena Táctil/ }))
  await holdAndDropAbove(page, cdp, from, morning.getByRole("heading", { level: 3 }))
  const drawer = page.getByRole("dialog", { name: new RegExp(`· ${orders.lorena.number}$`) })
  await expect(drawer.getByRole("heading", { name: /^Pasar a… · / })).toBeVisible()
  await expect(drawer).toContainText("Pasar esta entrega a donde la soltaste")
  // Ya lleno, en una línea: «Cambiar…» abre los campos.
  await expect(drawer.getByText(/^Pasa a .* · 9–13 h · Kevin$/)).toBeVisible()
  await expect(drawer.getByRole("checkbox", { name: "Que Sofi le avise" })).toBeChecked()
  await shot(page, "tactil-soltar-cajon-390")
  // Soltar no movió nada.
  expect((await send("GET", `/orders/${orders.lorena.id}`)).order.slotStart).toBe(AFTERNOON.start)
  await drawer.getByRole("button", { name: "Cerrar" }).tap()
  await expect(drawer).toHaveCount(0)

  // Cada botón de tarjeta abre el cajón de su pedido y no hace nada solo.
  for (const order of Object.values(orders)) {
    const card = cardOf(page, order.number)
    const button = card.locator("button:not([data-task-card-open])")
    await button.scrollIntoViewIfNeeded()
    await button.tap()
    const opened = page.getByRole("dialog", { name: new RegExp(`· ${order.number}$`) })
    await expect(opened).toBeVisible()
    const after = (await send("GET", `/orders/${order.id}`)).order as Json
    expect(after.packedAt, `${order.number}: nada se empacó solo`).toBeNull()
    expect(after.state).toBe("to_ship")
    await opened.getByRole("button", { name: "Cerrar" }).tap()
    await expect(opened).toHaveCount(0)
  }

  // Lo que se toca mide 44 px: los días, las flechas, «Hoy», las pestañas, la tira y los botones.
  await page.evaluate(() => window.scrollTo(0, 0))
  const small = await page.evaluate(() => {
    const picks = [
      ...document.querySelectorAll<HTMLElement>(
        '[aria-label="Días de la semana"] button, [data-filter-strip] button, [role="tab"], [data-task-card] button:not([data-task-card-open])',
      ),
      ...[...document.querySelectorAll<HTMLElement>("button")].filter((b) =>
        ["Semana anterior", "Semana siguiente", "Volver a hoy"].includes(
          b.getAttribute("aria-label") ?? "",
        ),
      ),
    ]
    return picks
      .filter((el) => el.getClientRects().length > 0 && !el.closest("[inert]"))
      .map((el) => ({
        name: el.getAttribute("aria-label") ?? el.textContent ?? "",
        h: el.getBoundingClientRect().height,
      }))
      .filter((el) => el.h < 43.5)
  })
  expect(small, JSON.stringify(small)).toEqual([])
  await noSideScroll(page)
  await context.close()
})

test("con el mouse y el teclado, a 1440 px: el cajón al lado en «El día» y encima en la semana", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(WIDE)
  await page.goto(`${BASE}/dispatch?view=day`)
  await expect(page.getByRole("heading", { name: "Despachos", level: 1 })).toBeVisible()
  // Tocar una tarjeta: el cajón va en la columna lateral y el día sigue a la vista.
  await cardOf(page, orders.brenda.number)
    .getByRole("button", { name: /^Abrir: Brenda Táctil/ })
    .click()
  const beside = page.getByRole("region", { name: new RegExp(`· ${orders.brenda.number}$`) })
  await expect(beside).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(cardOf(page, orders.lorena.number)).toBeVisible()
  await shot(page, "tactil-dia-cajon-al-lado-1440")
  await beside.getByRole("button", { name: "Cerrar" }).click()
  await expect(beside).toHaveCount(0)

  // Con el mouse: arrastrar a Lorena a la mañana abre su cajón con la mañana puesta.
  const lorena = cardOf(page, orders.lorena.number).getByRole("button", {
    name: /^Abrir: Lorena Táctil/,
  })
  const from = await center(lorena)
  const morning = page.getByRole("region", { name: /^9–13 h, / }).and(shown(page))
  const to = await center(morning.getByRole("heading", { level: 3 }))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
  await page.mouse.up()
  const moved = surface(page, new RegExp(`· ${orders.lorena.number}$`))
  await expect(moved.getByRole("heading", { name: /^Pasar a… · / })).toBeVisible()
  await expect(moved.getByText(/^Pasa a .* · 9–13 h · Kevin$/)).toBeVisible()
  await shot(page, "tactil-mouse-soltar-1440")
  await moved.getByRole("button", { name: "Cerrar" }).click()
  await expect(moved).toHaveCount(0)

  // Con el teclado: Alt+Intro la levanta, las flechas eligen dónde (los siete días y después cada
  // franja: la octava es la mañana) e Intro la suelta.
  await lorena.focus()
  await page.keyboard.press("Alt+Enter")
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  const keyed = surface(page, new RegExp(`· ${orders.lorena.number}$`))
  await expect(keyed.getByRole("heading", { name: /^Pasar a… · / })).toBeVisible()
  await expect(keyed.getByText(/^Pasa a .* · 9–13 h · Kevin$/)).toBeVisible()
  await shot(page, "tactil-teclado-1440")
  await keyed.getByRole("button", { name: "Cerrar" }).click()
  expect((await send("GET", `/orders/${orders.lorena.id}`)).order.slotStart).toBe(AFTERNOON.start)

  // La semana: la grilla por franja y, al tocar una entrega, el cajón encima.
  await page.goto(`${BASE}/dispatch`)
  const grid = page.getByRole("region", { name: "La semana por franja" }).and(shown(page))
  await expect(grid).toBeVisible()
  await grid
    .getByRole("button", { name: new RegExp(`^Mónica Táctil, pedido ${orders.monica.number}`) })
    .click()
  await expect(
    page.getByRole("dialog", { name: new RegExp(`· ${orders.monica.number}$`) }),
  ).toBeVisible()
  await shot(page, "tactil-semana-cajon-1440")
  await noSideScroll(page)
})
