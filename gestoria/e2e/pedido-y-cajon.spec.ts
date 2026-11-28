import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID, WEB, type Who } from "./entorno"

/**
 * La página del pedido, el cajón «pedido + lo que toca» y la lista de Pedidos (lienzo de Pedidos,
 * tableros 4 y 6), en un navegador contra su servidor y su base de verdad:
 * - Tocar una fila abre la página del pedido; «Ver y confirmar» abre el cajón con la captura y
 *   «¿Cuánto llegó?»: se confirma lo que llegó y Sofi cobra lo que falta (queda en el saldo).
 * - «Te toca · N» abre las tarjetas; una abre el cajón de su pedido y, al cerrarlo, vuelve a «Te
 *   toca». «Empacar» se confirma con «Listo: se lo di a…» y el aviso trae «Deshacer».
 * - La etapa y los filtros quedan en la dirección: al volver a cargar, la lista sigue igual.
 * - Con el teclado, Escape cierra el cajón y el foco vuelve al botón que lo abrió.
 * - A 390 px, con el dedo: tocar el botón de una fila abre el cajón y nunca actúa solo.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1366, height: 860 }
const PHONE = { width: 390, height: 844 }
const BASE = `/tiendas/${STORE_ID}`
const API = `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}`
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4H8bwHwAE/wJ/l6pZhwAAAABJRU5ErkJggg==",
  "base64",
)

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true })
}

async function noSideScroll(page: Page) {
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )
  expect(fits, "la página no se desborda a lo ancho").toBe(true)
}

async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

async function call(method: string, path: string, body?: unknown, form?: FormData) {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      origin: WEB,
      ...(form || body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(form ? { body: form } : body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

/** El día de hoy en Lima, la hora de las tiendas del recorrido. */
function todayInLima() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date())
}

test.describe.configure({ mode: "serial" })
test.use({ locale: "es-PE", timezoneId: "America/Lima" })

const ids = { yape: "", reparto: "", variant: "" }
const orders = { carla: {} as Json, lucero: {} as Json }

test.beforeAll(async () => {
  await as("rosa")
  ids.yape = (
    await call("POST", "/payment-methods", {
      name: "Yape del cajón",
      typeCode: "68",
      collection: "comprobante",
    })
  ).method.id
  ids.reparto = (
    await call("POST", "/delivery-methods", {
      name: "Reparto del cajón",
      type: "DeliveryModeOwnFleet",
      cost: "fijo",
      priceCents: 1200,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await call("POST", "/products", {
      name: "Zapatilla del cajón",
      listPriceCents: 8900,
      options: [{ name: "Talla", values: ["40"] }],
    })
  ).product.id as string
  ids.variant = (await call("GET", `/products/${product}`)).product.variants[0].id
  await call("POST", `/variants/${ids.variant}/movements`, { kind: "entrada", quantity: 6 })
  const order = async (customerName: string) =>
    (
      await call("POST", "/orders", {
        customerName,
        customerPhone: "+51 912 345 507",
        channel: "instagram",
        address: "Jr. Colón 230, Callao",
        lines: [{ variantId: ids.variant, quantity: 1 }],
        deliveryMethodId: ids.reparto,
        paymentMethodId: ids.yape,
        deliverOn: todayInLima(),
      })
    ).order as Json
  const receipt = async (id: string, cents: number) => {
    const form = new FormData()
    form.set("amountCents", String(cents))
    form.set("captura", new File([PNG], "captura.png", { type: "image/png" }))
    return (await call("POST", `/orders/${id}/receipt`, undefined, form)).order as Json
  }
  // Carla mandó la captura de su Yape: espera a una persona (S/ 89 + S/ 12 = S/ 101).
  orders.carla = await order("Carla Cajón")
  await receipt(orders.carla.id, orders.carla.totalCents)
  // Lucero pagó y sale hoy con Kevin: toca empacarlo.
  orders.lucero = await order("Lucero Cajón")
  const paid = await receipt(orders.lucero.id, orders.lucero.totalCents)
  const payment = (paid.payments as Json[]).find((p) => p.status === "por_confirmar")
  await call("POST", `/orders/${orders.lucero.id}/payments/${payment?.id}/review`, {
    decision: "confirmar",
  })
  await call("POST", `/orders/${orders.lucero.id}/courier`, { courier: { name: "Kevin" } })
})

test.afterAll(async () => {
  await as("rosa")
  for (const o of Object.values(orders))
    await fetch(`${API}/orders/${o.id}/cancel`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${((await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }).token}`,
        origin: WEB,
        "content-type": "application/json",
      },
      body: JSON.stringify({ reason: "Fin del recorrido" }),
    })
  await call("PATCH", `/payment-methods/${ids.yape}`, { isActive: false })
  await call("PATCH", `/delivery-methods/${ids.reparto}`, { isActive: false })
})

test("la fila abre la página; «Ver y confirmar» confirma lo que llegó y Sofi cobra lo que falta", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/pedidos`)
  await expect(page.getByRole("heading", { name: "Pedidos", level: 1 })).toBeVisible()
  // Sin tarjetas de cifras arriba: las etapas con su número y «Te toca · N» en el encabezado.
  await expect(page.getByRole("button", { name: /^Te toca · \d+$/ })).toBeVisible()
  await expect(page.getByRole("region", { name: "Las cifras de hoy" })).toHaveCount(0)
  const row = page.getByRole("row").filter({ hasText: `${orders.carla.number} · Carla Cajón` })
  await expect(row.getByText("Pago por confirmar")).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-lista-escritorio")
  await row.getByText(`${orders.carla.number} · Carla Cajón`).click()
  await expect(page).toHaveURL(new RegExp(`/pedidos/${orders.carla.id}$`))
  await expect(
    page.getByRole("heading", { name: `Pedido ${orders.carla.number} · Carla Cajón`, level: 1 }),
  ).toBeVisible()
  // El seguimiento siempre a la vista, con quién hizo cada cosa y lo que falta.
  const followUp = page.getByRole("region", { name: "El seguimiento" })
  await expect(followUp.getByText("Lo que falta")).toBeVisible()
  await expect(followUp.getByText(/sin enviar/).first()).toBeVisible()
  await expect(page.getByRole("list", { name: "Pasos del pedido" })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-pagina-escritorio")

  // Con el teclado: Enter abre el cajón, Escape lo cierra y el foco vuelve al botón.
  const confirm = page.getByRole("button", { name: "Ver y confirmar" })
  await confirm.focus()
  await page.keyboard.press("Enter")
  const drawer = page.getByRole("dialog", { name: `Carla Cajón · ${orders.carla.number}` })
  await expect(drawer.getByText("¿Cuánto llegó?")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await expect(confirm).toBeFocused()

  await confirm.click()
  await expect(drawer.getByRole("img", { name: "Captura del pago" })).toBeVisible()
  await expect(drawer.getByRole("checkbox", { name: "Que Sofi le avise" })).toBeChecked()
  // «Corregir lo anotado» (la captura revisada): lo que se tecleó mal; sigue por confirmar y
  // vuelve a «Ver y confirmar».
  await drawer.getByRole("button", { name: "Corregir lo anotado" }).click()
  await drawer.getByLabel("Número de operación (opcional)").fill("0482114")
  await drawer.getByRole("button", { name: "Guardar" }).click()
  await expect(page.getByText("Corregido: el pago sigue por confirmar")).toBeVisible()
  await expect(drawer.getByText("¿Cuánto llegó?")).toBeVisible()
  await drawer.getByLabel("¿Cuánto llegó?").fill("74")
  await expect(
    drawer.getByText(/Los S\/\s27 que faltan quedan en el saldo y Sofi deja el aviso/),
  ).toBeVisible()
  await expect(drawer.getByText(/Te falta pagar S\/\s27/)).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-cuanto-llego-escritorio")
  await drawer.getByRole("button", { name: "Confirmar S/ 74" }).click()
  await expect(drawer).toHaveCount(0)
  await expect(
    page.getByText(
      /Confirmado\. Los S\/\s27 que faltan quedan en el saldo, con el aviso de Sofi para cobrarlos\./,
    ),
  ).toBeVisible()
  await expect(page.getByText("Falta cobrar S/ 27")).toBeVisible()
  const back = await call("GET", `/orders/${orders.carla.id}`)
  expect(back.order.balance).toMatchObject({ confirmedCents: 7400, dueCents: 2700 })
})

test("«Te toca · N» abre las tarjetas; empacar se confirma en el cajón y se deshace", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/pedidos`)
  await page.getByRole("button", { name: /^Te toca · \d+$/ }).click()
  await expect(page).toHaveURL(/tetoca=si/)
  const list = page.getByRole("dialog", { name: /^Te toca · \d+$/ })
  const card = list.getByRole("listitem").filter({ hasText: "Lucero Cajón" })
  await expect(card.getByText("Empácalo: sale hoy")).toBeVisible()
  await shot(page, "pedido-te-toca-escritorio")
  await card.getByRole("button", { name: "Empacar: Lucero Cajón" }).click()
  const drawer = page.getByRole("dialog", { name: `Lucero Cajón · ${orders.lucero.number}` })
  await expect(drawer.getByText("Va en el paquete")).toBeVisible()
  // Al cerrar el cajón, se vuelve a «Te toca».
  await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await expect(list).toBeVisible()

  await card.getByRole("button", { name: "Empacar: Lucero Cajón" }).click()
  await drawer.getByRole("button", { name: "Listo: se lo di a Kevin" }).click()
  await expect(drawer).toHaveCount(0)
  await expect(page.getByText("Listo: lo tiene Kevin. Sigue solo.")).toBeVisible()
  await expect(list).toBeVisible()
  expect((await call("GET", `/orders/${orders.lucero.id}`)).order.step).toBe("por_salir")
  await shot(page, "pedido-empacado-escritorio")
  await page.locator("[data-sonner-toast]").getByRole("button", { name: "Deshacer" }).click()
  await expect(page.getByText("Deshecho: vuelve a «Preparando»")).toBeVisible()
  await expect
    .poll(async () => (await call("GET", `/orders/${orders.lucero.id}`)).order.step)
    .toBe("preparando")
})

test("la etapa y los filtros quedan en la dirección", async ({ page }) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/pedidos`)
  await page.getByRole("tab", { name: /^Por preparar/ }).click()
  await expect(page).toHaveURL(/vista=por_preparar/)
  await page.getByRole("button", { name: /^Día/ }).click()
  await page.getByRole("option", { name: /^Sale hoy/ }).click()
  await expect(page).toHaveURL(/dia=hoy/)
  await page.keyboard.press("Escape")
  // Carla también sale hoy, pero falta cobrarle: «Cobro: Pagado» la deja fuera.
  await expect(page.getByRole("row").filter({ hasText: "Carla Cajón" })).toBeVisible()
  await page.getByRole("button", { name: /^Cobro/ }).click()
  await page.getByRole("option", { name: /^Pagado/ }).click()
  await expect(page).toHaveURL(/cobro=pagado/)
  await page.keyboard.press("Escape")
  await expect(page.getByRole("row").filter({ hasText: "Lucero Cajón" })).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: "Carla Cajón" })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole("tab", { name: /^Por preparar/ })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(page.getByRole("row").filter({ hasText: "Lucero Cajón" })).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: "Carla Cajón" })).toHaveCount(0)
  await shot(page, "pedido-filtros-escritorio")
})

test("a 390 px con el dedo, el botón de una fila abre el cajón y no actúa solo", async ({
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
  await page.goto(`${WEB}${BASE}/pedidos`)
  await expect(page.getByRole("heading", { name: "Pedidos", level: 1 })).toBeVisible()
  // En el celular, «Te toca · N» va bajo el título, a la vista.
  await expect(page.getByRole("button", { name: /^Te toca · \d+$/ })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-lista-telefono")
  await page
    .getByRole("button", { name: `Empacar: Lucero Cajón, pedido ${orders.lucero.number}` })
    .tap()
  const drawer = page.getByRole("dialog", { name: `Lucero Cajón · ${orders.lucero.number}` })
  await expect(drawer.getByText("Va en el paquete")).toBeVisible()
  // Los botones van fijos abajo; nada se empacó todavía.
  await expect(drawer.getByRole("button", { name: "Listo: se lo di a Kevin" })).toBeVisible()
  expect((await call("GET", `/orders/${orders.lucero.id}`)).order.step).toBe("preparando")
  await noSideScroll(page)
  await shot(page, "pedido-cajon-telefono")
  await drawer.getByRole("button", { name: "Cerrar" }).tap()
  await expect(drawer).toHaveCount(0)
  await page.getByText(`${orders.carla.number} · Carla Cajón`).tap()
  await expect(
    page.getByRole("heading", { name: `Pedido ${orders.carla.number} · Carla Cajón`, level: 1 }),
  ).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-pagina-telefono")
  await context.close()
})
