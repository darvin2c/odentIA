import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Locator, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID, surface, WEB, type Who, withoutWebGL2 } from "./environment"

/**
 * Despachos y Caja en un navegador (lienzo de Despachos; antes, «gestorIA como odentIA», tableros
 * 6, 17, 23 y 24), contra su servidor y su base de verdad:
 * - El día por franja: primero lo que no se entregó (Jorge, con su motivo y su cobro), después cada
 *   franja (Valeria, de 14 a 18 h) y la agencia o sin franja (Ana, con su pago por confirmar). La
 *   tira de etapas y el filtro por repartidor, con «La ruta de Kevin»; «Por repartidor».
 * - «Pasar a…» con el teclado y a 390 px, desde el ⋯ del cajón: Valeria pasa a mañana.
 * - «Salió» y «Cobrar y entregar» desde el cajón: lo cobrado en efectivo queda a nombre de Kevin y
 *   en Caja se recibe con «Recibí», con la diferencia escrita.
 * - El Yape de Ana se confirma en el mismo paso de entregar: sin pago confirmado no se entrega.
 * - «Avisar» abre el WhatsApp con el mensaje y queda «enviado por usted».
 * Cada pantalla en escritorio y a 390 px, sin desborde. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1366, height: 860 }
const PHONE = { width: 390, height: 844 }
const BASE = `/s/${STORE_ID}`
const API = `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}`

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  // Lo que se ve, sin `fullPage`: estirar la página para la foto mueve el deslizador de días.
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

/** Quién entra con la cuenta de mentira. */
async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

async function send(method: string, path: string, body?: unknown | FormData): Promise<Json> {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const form = body instanceof FormData
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      origin: WEB,
      ...(body === undefined || form ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
  })
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

const MORNING = { start: 9 * 60, end: 13 * 60 }
const AFTERNOON = { start: 14 * 60, end: 18 * 60 }

test.describe.configure({ mode: "serial" })

const setup = { efectivo: "", yape: "", reparto: "", variant: "", today: "" }
const orders = {
  jorge: { id: "", number: "" },
  valeria: { id: "", number: "" },
  ana: { id: "", number: "" },
  fatima: { id: "", number: "" },
}

/** Lo que se mira: el día de antes y el de después se dibujan para deslizar, pero no cuentan. */
const shown = (page: Page): Locator =>
  page.locator(':not([data-pane="-1"] *):not([data-pane="1"] *)')

/**
 * La tarjeta de un pedido en Despachos: la de su franja o su repartidor («Te toca» la repite
 * arriba).
 */
const cardOf = (page: Page, number: string): Locator =>
  page.locator("[data-task-card]").and(shown(page)).filter({ hasText: number }).last()

/** El cajón del pedido, abierto encima o al lado. */
const drawerOf = (page: Page, number: string): Locator => surface(page, new RegExp(`· ${number}$`))

/** Abre el ⋯ del cajón y elige una corrección. */
async function fromMenu(page: Page, number: string, item: string) {
  await drawerOf(page, number)
    .getByRole("button", { name: `Más: corregir el pedido ${number}` })
    .click()
  await page.getByRole("menuitem", { name: item, exact: true }).click()
}

test.beforeAll(async () => {
  await as("rosa")
  await send("PATCH", "/time-slots", { slots: [MORNING, AFTERNOON] })
  setup.efectivo = (
    await send("POST", "/payment-methods", {
      name: "Efectivo en la puerta",
      typeCode: "10",
      collection: "on_delivery",
    })
  ).method.id
  setup.yape = (
    await send("POST", "/payment-methods", {
      name: "Yape a la tienda",
      typeCode: "68",
      collection: "proof",
    })
  ).method.id
  setup.reparto = (
    await send("POST", "/delivery-methods", {
      name: "Reparto propio",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await send("POST", "/products", {
      name: "Botín de cuero",
      listPriceCents: 15900,
      options: [{ name: "Talla", values: ["40"] }],
    })
  ).product.id as string
  setup.variant = (await send("GET", `/products/${product}`)).product.variants[0].id
  await send("POST", `/variants/${setup.variant}/movements`, { kind: "entry", quantity: 5 })
  // Otros recorridos (Entregas) cambian quién paga el viaje fallido: aquí, la primera vez, la tienda.
  await send("PATCH", "/delivery/rules", { failedTrip: "first_store" })
  setup.today = (await send("GET", "/dispatch")).today
  // Botín S/ 159 + envío S/ 10 = S/ 169, en efectivo al recibir.
  const make = async (customerName: string) => {
    const order = (
      await send("POST", "/orders", {
        customerName,
        customerPhone: "+51 987 654 321",
        channel: "whatsapp",
        address: "Av. Sáenz Peña 820, Callao",
        lines: [{ variantId: setup.variant, quantity: 1 }],
        deliveryMethodId: setup.reparto,
        paymentMethodId: setup.efectivo,
        deliverOn: setup.today,
      })
    ).order as Json
    return { id: order.id as string, number: order.number as string }
  }
  orders.jorge = await make("Jorge Salinas")
  orders.valeria = await make("Valeria Soto")
  orders.ana = await make("Ana Torres")
  await send("POST", `/orders/${orders.jorge.id}/reschedule`, {
    deliverOn: setup.today,
    slot: MORNING,
    courier: { name: "Kevin" },
  })
  await send("POST", `/orders/${orders.jorge.id}/shipped`, {})
  await send("POST", `/orders/${orders.jorge.id}/not-delivered`, {
    reason: "No contestó",
    deliverOn: setup.today,
  })
  await send("POST", `/orders/${orders.valeria.id}/reschedule`, {
    deliverOn: setup.today,
    slot: AFTERNOON,
    courier: { name: "Kevin" },
  })
  // Fátima eligió Yape y todavía no paga: sale hoy con su etapa, «Por pagar», para verla venir.
  orders.fatima = {
    ...(await (async () => {
      const order = (
        await send("POST", "/orders", {
          customerName: "Fátima Rojas",
          customerPhone: "+51 987 654 322",
          channel: "whatsapp",
          address: "Av. Angamos 1550, Surquillo",
          lines: [{ variantId: setup.variant, quantity: 1 }],
          deliveryMethodId: setup.reparto,
          paymentMethodId: setup.yape,
          deliverOn: setup.today,
        })
      ).order as Json
      return { id: order.id as string, number: order.number as string }
    })()),
  }
  // Ana mandó su Yape al número de la tienda: espera a una persona.
  const receipt = new FormData()
  receipt.set("amountCents", "16900")
  receipt.set("methodId", setup.yape)
  await send("POST", `/orders/${orders.ana.id}/receipt`, receipt)
})

test.afterAll(async () => {
  await as("rosa")
  await send("POST", `/orders/${orders.jorge.id}/cancel`, { reason: "Fin del recorrido" })
  await send("POST", `/orders/${orders.fatima.id}/cancel`, { reason: "Fin del recorrido" })
  // Las franjas, los medios y el reparto se quitan: los demás recorridos arman los suyos.
  await send("PATCH", "/time-slots", { slots: [] })
  for (const id of [setup.efectivo, setup.yape])
    await send("PATCH", `/payment-methods/${id}`, { isActive: false })
  await send("PATCH", `/delivery-methods/${setup.reparto}`, { isActive: false })
})

test("el día: lo que no se entregó primero, cada franja, la tira de etapas y la ruta de Kevin", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/dispatch?view=day`)
  await expect(page.getByRole("heading", { name: "Despachos", level: 1 })).toBeVisible()
  // Hoy, en la tira de días, dice cuántas tiene y que algo no se entregó.
  const today = page
    .getByRole("navigation", { name: "Días de la semana" })
    .locator('[aria-current="date"]')
  await expect(today).toHaveAttribute("aria-label", /hoy, .*algo no se entregó/)

  const missed = page.getByRole("region", { name: /^No se entregó, / }).and(shown(page))
  const jorge = missed.locator("[data-task-card]").filter({ hasText: orders.jorge.number })
  await expect(jorge).toContainText("No contestó")
  await expect(jorge).toContainText("Kevin")
  await expect(jorge.getByText("Al recibir S/ 169")).toBeVisible()
  // Su nuevo día es hoy: lo que toca es empacarlo otra vez; «Pasar a…» sigue en su ⋯.
  await expect(jorge.getByRole("button", { name: "Empacar: Jorge Salinas" })).toBeVisible()
  const afternoon = page.getByRole("region", { name: /^14–18 h, / }).and(shown(page))
  await expect(
    afternoon.locator("[data-task-card]").filter({ hasText: "Valeria Soto" }),
  ).toContainText("Preparando")
  const ana = page
    .getByRole("region", { name: /^Por agencia o sin franja, / })
    .and(shown(page))
    .locator("[data-task-card]")
    .filter({ hasText: orders.ana.number })
  await expect(ana.getByText("Por confirmar S/ 169")).toBeVisible()
  await expect(ana.getByRole("button", { name: "Ver y confirmar: Ana Torres" })).toBeVisible()
  // Primero «No se entregó», después las franjas en su orden y al final la agencia o sin franja.
  const titles = await page.getByRole("heading", { level: 3 }).and(shown(page)).allTextContents()
  const at = (start: string) => titles.findIndex((t) => t.startsWith(start))
  expect(at("No se entregó")).toBeGreaterThanOrEqual(0)
  expect(at("14–18 h")).toBeGreaterThan(at("No se entregó"))
  expect(at("Por agencia o sin franja")).toBeGreaterThan(at("14–18 h"))
  await shot(page, "despachos-dia-escritorio")

  // La tira de etapas filtra el día; tocarla otra vez lo quita.
  const strip = page.locator('[data-filter-strip="step"]')
  await strip.getByRole("button", { name: /^Por pagar/ }).click()
  await expect(cardOf(page, orders.fatima.number)).toBeVisible()
  await expect(
    page.locator("[data-task-card]").and(shown(page)).filter({ hasText: orders.valeria.number }),
  ).toHaveCount(0)
  await strip.getByRole("button", { name: /^Por pagar/ }).click()
  await expect(cardOf(page, orders.valeria.number)).toBeVisible()

  // El filtro Repartidor: lo de Kevin y su ruta, con lo que cobra en la puerta.
  await page.getByRole("button", { name: "Repartidor", exact: true }).click()
  await page.getByRole("option", { name: /^Kevin [0-9]+$/ }).click()
  const route = page.getByRole("region", { name: /^La ruta de Kevin/ }).and(shown(page))
  await expect(route).toContainText("2 paradas")
  await expect(route).toContainText("Cobra en la puerta")
  await expect(
    page.locator("[data-task-card]").and(shown(page)).filter({ hasText: orders.ana.number }),
  ).toHaveCount(0)
  await page.getByRole("button", { name: "Limpiar", exact: true }).click()
  await expect(cardOf(page, orders.ana.number)).toBeVisible()

  // «Por repartidor»: Kevin con sus paradas.
  await page.getByRole("tab", { name: "Por repartidor" }).click()
  const kevin = page.getByRole("region", { name: /^Kevin, / }).and(shown(page))
  await expect(kevin.locator("[data-task-card]")).toHaveCount(2)
  await expect(
    page.getByRole("region", { name: /^Sin repartidor, / }).and(shown(page)),
  ).toContainText("Ana Torres")

  await page.setViewportSize(PHONE)
  await page.getByRole("tab", { name: "Por franja" }).click()
  await expect(jorge).toBeVisible()
  await noSideScroll(page)
  await shot(page, "despachos-dia-telefono")

  // Ventas entrega pero no ve Caja.
  await as("lucia")
  await page.setViewportSize(DESKTOP)
  await page.reload()
  await expect(page.getByRole("heading", { name: "Despachos", level: 1 })).toBeVisible()
  await expect(page.getByRole("link", { name: "Caja" })).toHaveCount(0)
})

test("«Pasar a…» con el teclado, a 390 px: Valeria pasa a mañana, de 9 a 13 h", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/dispatch`)
  const valeria = cardOf(page, orders.valeria.number)
  await valeria.getByRole("button", { name: /^Abrir: Valeria Soto/ }).focus()
  await page.keyboard.press("Enter")
  // Tocar la tarjeta abre su cajón con lo que toca (empacar); «Pasar a…» está en su ⋯.
  const drawer = drawerOf(page, orders.valeria.number)
  await expect(drawer.getByRole("heading", { name: "Va en el paquete" })).toBeVisible()
  const more = drawer.getByRole("button", {
    name: `Más: corregir el pedido ${orders.valeria.number}`,
  })
  await more.focus()
  await page.keyboard.press("Enter")
  const item = page.getByRole("menuitem", { name: "Pasar a…", exact: true })
  await expect(item).toBeVisible()
  await item.press("Enter")
  await expect(drawer.getByRole("heading", { name: /^Pasar a… · / })).toBeVisible()
  await drawer.getByRole("button", { name: "Mañana", exact: true }).press("Enter")
  await expect(drawer.getByRole("button", { name: "Mañana", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await drawer.getByRole("radio", { name: "9–13 h", exact: true }).press("Space")
  await expect(drawer.getByRole("radio", { name: "9–13 h", exact: true })).toBeChecked()
  // «Que Sofi le avise» viene marcada, con el texto a la vista.
  await expect(drawer.getByRole("checkbox", { name: "Que Sofi le avise" })).toBeChecked()
  await noSideScroll(page)
  await shot(page, "despachos-pasar-a-telefono")
  await drawer.getByRole("button", { name: "Pasar a mañana, 9–13 h" }).press("Enter")
  await expect(drawer).toHaveCount(0)
  await expect(
    page.locator("[data-task-card]").and(shown(page)).filter({ hasText: orders.valeria.number }),
  ).toHaveCount(0)
  await page.goto(`${BASE}/dispatch?day=${addDays(setup.today, 1)}`)
  await expect(
    page
      .getByRole("region", { name: /^9–13 h, / })
      .and(shown(page))
      .locator("[data-task-card]")
      .filter({ hasText: orders.valeria.number }),
  ).toBeVisible()
  await noSideScroll(page)
  await shot(page, "despachos-manana-telefono")
})

test("«Salió», «Cobrar y entregar» y «Recibí» en Caja, con la diferencia escrita", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/dispatch?view=day&day=${addDays(setup.today, 1)}`)
  const valeria = cardOf(page, orders.valeria.number)
  await valeria.getByRole("button", { name: /^Abrir: Valeria Soto/ }).click()
  await fromMenu(page, orders.valeria.number, "Salió")
  const ship = drawerOf(page, orders.valeria.number)
  await expect(ship).toContainText(`El pedido ${orders.valeria.number} salió`)
  await ship.getByRole("button", { name: "Salió", exact: true }).click()
  await expect(ship).toHaveCount(0)
  await expect(valeria.getByText("En camino")).toBeVisible()
  await valeria.getByRole("button", { name: /^Abrir: Valeria Soto/ }).click()
  await fromMenu(page, orders.valeria.number, "Cobrar y entregar")
  const deliver = drawerOf(page, orders.valeria.number)
  await expect(deliver.getByRole("heading", { name: "Cobrar S/ 169 y entregar" })).toBeVisible()
  await expect(deliver.getByLabel("Cobraste")).toHaveValue("169")
  await expect(deliver.getByText("Suma S/ 169: es lo que falta.")).toBeVisible()
  // Menos de lo que falta no se entrega.
  await deliver.getByLabel("Cobraste").fill("150")
  await expect(deliver.getByText("Faltan S/ 19: sin todo el pago no se entrega.")).toBeVisible()
  await deliver.getByRole("button", { name: "Cobré S/ 150 y entregué" }).click()
  await expect(deliver.getByText("Lo cobrado tiene que sumar S/ 169.")).toBeVisible()
  await deliver.getByLabel("Cobraste").fill("169")
  await shot(page, "despachos-cobrar-escritorio")
  await deliver.getByRole("button", { name: "Cobré S/ 169 y entregué" }).click()
  await expect(deliver).toHaveCount(0)

  await page.goto(`${BASE}/cash`)
  await expect(page.getByRole("heading", { name: "Caja", level: 1 })).toBeVisible()
  const kevin = page.getByRole("listitem").filter({ hasText: "Kevin · te entrega S/ 169" })
  await expect(kevin).toContainText(`${orders.valeria.number} · Valeria Soto`)
  await shot(page, "caja-por-recibir-escritorio")
  await page.setViewportSize(PHONE)
  await noSideScroll(page)
  await shot(page, "caja-por-recibir-telefono")
  await kevin.getByRole("button", { name: "Recibir S/ 169" }).click()
  // Lo recibido no se deshace: siempre en un cajón aparte, nunca en la columna.
  const receive = page.getByRole("dialog", { name: "Recibir la plata de Kevin" })
  await expect(receive.getByLabel("Contaste")).toHaveValue("169")
  await receive.getByLabel("Contaste").fill("160")
  await expect(receive.getByText(/Faltan S\/\s9 frente a lo que cobró en efectivo\./)).toBeVisible()
  // Sin motivo no se recibe: nadie lo elige por la persona.
  await receive.getByRole("button", { name: "Recibí S/ 160 · faltan S/ 9" }).click()
  await expect(receive.getByText("Elige por qué no cuadra")).toBeVisible()
  await receive.getByRole("radio", { name: "Otro motivo" }).click()
  await receive.getByLabel("Escribe el motivo").fill("Faltó el vuelto")
  await noSideScroll(page)
  await shot(page, "caja-recibi-telefono")
  await receive.getByRole("button", { name: "Recibí S/ 160 · faltan S/ 9" }).click()
  await expect(receive).toHaveCount(0)
  await expect(page.getByText("Kevin · te entrega")).toHaveCount(0)
  const received = page.getByRole("region", { name: "Recibido" })
  await expect(received).toContainText("Faltó S/ 9 de S/ 169")
  await expect(received).toContainText("«Faltó el vuelto»")
  await page.setViewportSize(DESKTOP)
  await noSideScroll(page)
  await shot(page, "caja-recibido-escritorio")
})

test("el Yape de Ana se confirma en el mismo paso de entregar", async ({ page }) => {
  await as("rosa")
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/dispatch`)
  const ana = cardOf(page, orders.ana.number)
  await ana.getByRole("button", { name: /^Abrir: Ana Torres/ }).click()
  await fromMenu(page, orders.ana.number, "Marcar entregado")
  const deliver = drawerOf(page, orders.ana.number)
  await expect(deliver).toContainText(`Antes de entregar · ${orders.ana.number}`)
  await expect(deliver).toContainText("Yape a la tienda · S/ 169")
  await expect(deliver.getByRole("button", { name: "Entregado" })).toBeDisabled()
  await noSideScroll(page)
  await shot(page, "despachos-confirmar-pago-telefono")
  // Se confirma con «Ver y confirmar», en el mismo cajón: la captura y lo que llegó. Confirmado,
  // el cajón vuelve a «Entregado».
  await deliver.getByRole("button", { name: "Ver y confirmar" }).click()
  await deliver.getByRole("button", { name: "Confirmar S/ 169" }).click()
  await expect(deliver).toContainText(`El pedido ${orders.ana.number} llegó`)
  await deliver.getByRole("button", { name: "Entregado" }).click()
  await expect(deliver).toHaveCount(0)
  await expect(ana.getByText("Entregado", { exact: true })).toBeVisible()
  await expect(ana.getByText("Pagado")).toBeVisible()
})

test("«Avisar» abre el WhatsApp con el mensaje y queda «enviado por usted»", async ({
  page,
  context,
}) => {
  await as("rosa")
  // El WhatsApp no se abre de verdad: se contesta aquí.
  await context.route("https://wa.me/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "WhatsApp" }),
  )
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/dispatch`)
  await cardOf(page, orders.jorge.number)
    .getByRole("button", { name: /^Abrir: Jorge Salinas/ })
    .click()
  await fromMenu(page, orders.jorge.number, "Avisarle desde tu WhatsApp")
  const notice = drawerOf(page, orders.jorge.number)
  await expect(notice.getByRole("heading", { name: "Avisar a Jorge Salinas" })).toBeVisible()
  const text = notice.getByLabel("El mensaje")
  await expect(text).toHaveValue(
    // El monto lleva el espacio que no se corta de Intl, entre «S/» y la cifra.
    new RegExp(
      String.raw`^Hola Jorge, tu pedido ${orders.jorge.number} sale hoy entre 9 y 13 h\. Te lo lleva Kevin\. Al recibir pagas S/\s169\.$`,
    ),
  )
  await noSideScroll(page)
  await shot(page, "despachos-avisar-telefono")
  const opened = context.waitForEvent("page")
  await notice.getByRole("button", { name: "Abrir WhatsApp con el aviso" }).click()
  const whatsapp = await opened
  await expect.poll(() => whatsapp.url()).toContain("https://wa.me/51987654321?text=")
  await whatsapp.close()
  await expect(notice).toHaveCount(0)

  await cardOf(page, orders.jorge.number)
    .getByRole("button", { name: /^Abrir: Jorge Salinas/ })
    .click()
  await fromMenu(page, orders.jorge.number, "Ver la página del pedido")
  // La página del pedido: el aviso dice que lo envió la persona, nunca que llegó.
  await expect(
    page.getByRole("heading", { name: `Pedido ${orders.jorge.number} · Jorge Salinas`, level: 1 }),
  ).toBeVisible()
  const sheet = page.getByRole("region", { name: "El seguimiento" })
  await expect(sheet).toContainText("enviado por usted desde su WhatsApp")
  await noSideScroll(page)
  await shot(page, "despachos-avisado-telefono")
})

/** El día `days` después de `day` (ISO 8601). */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
test("En la calle permite ver las paradas de la tienda y volver al día", async ({ page }) => {
  await as("rosa")
  await withoutWebGL2(page)
  // Punto controlado para recorrer el mapa sin depender de un teléfono ni de la hora de la prueba.
  await page.route("**/dispatch/couriers-live", (route) =>
    route.fulfill({
      json: [
        {
          id: "kevin",
          name: "Kevin",
          phone: null,
          lat: -12.1,
          lng: -77.02,
          recordedAt: new Date().toISOString(),
          pausedAt: null,
          reason: null,
          accuracy: 120,
          mocked: false,
          batteryLow: true,
          stops: [
            {
              code: "0052",
              name: "Rocío",
              zone: "Surco",
              currency: "PEN",
              charge: "paid",
              due: 0,
              point: [-77.02, -12.1],
            },
          ],
        },
      ],
    }),
  )
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 850 })
    await page.goto(`${BASE}/dispatch?view=day`)
    const street = page.getByRole("tab", { name: "En la calle" })
    await street.click()
    expect((await street.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    const courier = page.getByRole("heading", { name: "Kevin" }).getByRole("button")
    await expect(courier).toBeVisible()
    await page.getByLabel("Mapa de repartidores").getByRole("button", { name: "Kevin" }).click()
    await expect(page.getByText("0052 · Rocío · Pagado")).toBeVisible()
    await expect(page.getByText("Batería baja")).toBeVisible()
    await expect(page.getByRole("link", { name: "Abrir en Google Maps" })).toHaveAttribute(
      "href",
      /query=-12.1,-77.02/,
    )
    await noSideScroll(page)
    await page.getByRole("tab", { name: "El día" }).click()
    await expect(street).toHaveAttribute("aria-selected", "false")
  }
})
