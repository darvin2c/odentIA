import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID, surface, WEB, type Who } from "./environment"

/**
 * Inicio y los primeros pasos en un navegador (lienzo «gestorIA como odentIA», tableros 5 y 16),
 * contra su servidor y su base de verdad:
 * - Carmen crea su tienda en 3 pasos (lienzo «Crear tu tienda») y abre en Inicio; «Lo que falta»
 *   vive en el menú en computadora (se comprime y se recuerda) y en Inicio en el celular, y cada
 *   paso se marca con lo guardado.
 * - En Calzados Rosa, «Te toca»: el pago de Camila se confirma con «Ver y confirmar», que abre el
 *   cajón del pedido con su captura; lo que no se entregó lleva «Pasar a…». Ventas ve lo suyo, sin los
 *   totales de dinero.
 * Cada pantalla en escritorio y a 390 px, sin desborde. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1366, height: 860 }
const PHONE = { width: 390, height: 844 }
/** Un PNG de 1 × 1: la captura del Yape de Camila. */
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

/** Quién entra con la cuenta de mentira. */
async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

/** Lo que el recorrido arma por la API, como quien entró. */
async function call(
  storeId: string,
  method: string,
  path: string,
  body?: unknown,
  form?: FormData,
) {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const response = await fetch(`http://127.0.0.1:${API_PORT}/api/stores/${storeId}${path}`, {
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
// El país de la tienda nueva sale de la región del navegador, como en el teléfono.
test.use({ locale: "es-PE", timezoneId: "America/Lima" })

test("una tienda nueva se crea en 3 pasos y «Lo que falta» vive en el menú", async ({ page }) => {
  await as("carmen")
  await page.setViewportSize(DESKTOP)
  await page.goto("/s/new")
  // Paso 1: el nombre propone la dirección web.
  await expect(page.getByRole("paragraph").filter({ hasText: "Paso 1 de 3" })).toBeVisible()
  await page.getByLabel("Nombre de tu tienda").fill("Tortas Carmen Huanca")
  await page.getByRole("button", { name: "Continuar" }).click()
  // Paso 2: la dirección, comprobada en vivo.
  await expect(page.getByRole("paragraph").filter({ hasText: "Paso 2 de 3" })).toBeVisible()
  await expect(page.getByLabel("Dirección web de tu tienda")).toHaveValue("tortascarmenhuanca")
  await expect(page.getByLabel("Dirección web de tu tienda")).toBeFocused()
  await page.getByRole("button", { name: "Continuar" }).click()
  // Paso 3: Perú y soles por defecto.
  await expect(page.getByRole("paragraph").filter({ hasText: "Paso 3 de 3" })).toBeVisible()
  await page.getByRole("button", { name: "Crear mi tienda" }).click()
  await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/?(\?created=1)?$/)
  const storeId = new URL(page.url()).pathname.split("/")[2] ?? ""
  await expect(
    page.getByRole("heading", { name: /^Hola, Carmen\. Tu tienda ya está creada/ }),
  ).toBeVisible()

  // En computadora, en el menú y no en Inicio: crear la tienda ya cuenta; sin WhatsApp listo, 4.
  const menu = page.getByRole("region", { name: "Lo que falta", exact: true })
  await expect(menu).toBeVisible()
  await expect(menu.getByText("1 de 4", { exact: true })).toBeVisible()
  await expect(page.getByRole("region", { name: "Lo que falta para vender" })).toBeHidden()
  await noSideScroll(page)
  await shot(page, "lo-que-falta-menu-escritorio")

  // Se marca solo con lo guardado.
  await call(storeId, "POST", "/payment-methods", {
    name: "Yape",
    typeCode: "68",
    collection: "proof",
  })
  await call(storeId, "POST", "/delivery-methods", {
    name: "Recojo en el taller",
    type: "OnSitePickup",
    cost: "free",
  })
  await page.reload()
  await expect(menu.getByText("2 de 4", { exact: true })).toBeVisible()

  // Se comprime a una línea y se recuerda al volver.
  await page.getByRole("button", { name: "Comprimir lo que falta" }).click()
  await expect(page.getByRole("button", { name: "Abrir lo que falta" })).toBeVisible()
  await page.reload()
  await expect(page.getByRole("button", { name: "Abrir lo que falta" })).toBeVisible()
  await page.getByRole("button", { name: "Abrir lo que falta" }).click()
  await expect(menu).toBeVisible()

  // En el celular va arriba en Inicio.
  await page.setViewportSize(PHONE)
  await page.reload()
  const card = page.getByRole("region", { name: "Lo que falta para vender" })
  await expect(card).toBeVisible()
  await expect(card.getByText("2 de 4", { exact: true })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "lo-que-falta-inicio-telefono")
})

test.describe("«Te toca» en Calzados Rosa", () => {
  const ids = { yape: "", efectivo: "", reparto: "", variant: "" }
  /** Los pedidos de este recorrido: se anulan al final, para no sumar a lo que miran los demás. */
  const made: string[] = []
  const store = (method: string, path: string, body?: unknown, form?: FormData) =>
    call(STORE_ID, method, path, body, form)

  test.beforeAll(async () => {
    await as("rosa")
    ids.yape = (
      await store("POST", "/payment-methods", {
        name: "Yape de la tienda",
        typeCode: "68",
        collection: "proof",
      })
    ).method.id
    ids.efectivo = (
      await store("POST", "/payment-methods", {
        name: "Efectivo al recibir",
        typeCode: "10",
        collection: "on_delivery",
      })
    ).method.id
    ids.reparto = (
      await store("POST", "/delivery-methods", {
        name: "Reparto en Lima",
        type: "DeliveryModeOwnFleet",
        cost: "fixed",
        priceCents: 1000,
        acceptsPayOnDelivery: true,
      })
    ).method.id
    const product = (
      await store("POST", "/products", {
        name: "Botín marrón",
        listPriceCents: 13900,
        options: [{ name: "Talla", values: ["41"] }],
      })
    ).product.id as string
    ids.variant = (await store("GET", `/products/${product}`)).product.variants[0].id
    await store("POST", `/variants/${ids.variant}/movements`, { kind: "entry", quantity: 5 })
    const order = (customerName: string, customerPhone: string, paymentMethodId: string) =>
      store("POST", "/orders", {
        customerName,
        customerPhone,
        channel: "whatsapp",
        address: "Av. Arequipa 1450, Lince",
        lines: [{ variantId: ids.variant, quantity: 1 }],
        deliveryMethodId: ids.reparto,
        paymentMethodId,
        deliverOn: todayInLima(),
      })
    // Camila envió su Yape: espera que alguien mire la captura.
    const camila = (await order("Camila Ríos", "+51 945 118 204", ids.yape)).order
    made.push(camila.id)
    const form = new FormData()
    form.set("amountCents", String(camila.totalCents))
    form.set("captura", new File([PNG, crypto.randomUUID()], "captura.png", { type: "image/png" }))
    await store("POST", `/orders/${camila.id}/receipt`, undefined, form)
    // Martín no contestó: volvió sin entregar y sale otra vez hoy.
    const martin = (await order("Martín Vega", "+51 987 300 451", ids.efectivo)).order
    made.push(martin.id)
    await store("POST", `/orders/${martin.id}/shipped`, {})
    await store("POST", `/orders/${martin.id}/not-delivered`, {
      reason: "No contestó",
      deliverOn: todayInLima(),
    })
  })

  test.afterAll(async () => {
    await as("rosa")
    for (const id of made)
      await store("POST", `/orders/${id}/cancel`, { reason: "Fin del recorrido" })
    for (const id of [ids.yape, ids.efectivo])
      await store("PATCH", `/payment-methods/${id}`, { isActive: false })
    await store("PATCH", `/delivery-methods/${ids.reparto}`, { isActive: false })
  })

  test("el Dueño confirma el pago viendo la captura, y lo que no se entregó lleva «Pasar a…»", async ({
    page,
  }) => {
    await as("rosa")
    await page.setViewportSize(DESKTOP)
    await page.goto(`/s/${STORE_ID}`)
    const figures = page.getByRole("region", { name: "Las cifras de hoy" })
    for (const title of ["Cobrado hoy", "Por confirmar", "Falta cobrar", "Sale hoy"])
      await expect(figures.getByText(title, { exact: true })).toBeVisible()
    await expect(figures.getByText(/y 1 que no se entregó/)).toBeVisible()
    const toDo = page.getByRole("region", { name: "Te toca" })
    const camila = toDo.getByRole("listitem").filter({ hasText: "Camila Ríos" })
    const martin = toDo.getByRole("listitem").filter({ hasText: "Martín Vega" })
    await expect(camila).toContainText("Confirma el Yape de la tienda de Camila")
    await expect(martin).toContainText("No contestó")
    await expect(martin.getByRole("button", { name: "Pasar a…" })).toBeVisible()
    await noSideScroll(page)
    await shot(page, "inicio-te-toca-escritorio")

    // «Ver y confirmar» abre el cajón del pedido con su captura: nunca se confirma a ciegas.
    await camila.getByRole("button", { name: "Ver y confirmar" }).click()
    const sheet = surface(page, /^Camila Ríos · \d+$/)
    await expect(sheet.getByRole("img", { name: "Captura del pago" })).toBeVisible()
    await shot(page, "inicio-ver-y-confirmar-escritorio")
    await sheet.getByRole("button", { name: /^Confirmar S\// }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByText("Pago confirmado. El pedido sigue solo.")).toBeVisible()
    await expect(camila).toHaveCount(0)

    // «Pasar a…» desde Inicio: el mismo formulario de Despachos y Pedidos, en el cajón del pedido.
    await martin.getByRole("button", { name: "Pasar a…" }).click()
    await expect(page.getByRole("heading", { name: /^Pasar a… · \d+ Martín Vega/ })).toBeVisible()
    await page.keyboard.press("Escape")

    await page.setViewportSize(PHONE)
    await page.reload()
    await expect(martin.getByRole("button", { name: "Pasar a…" })).toBeVisible()
    await noSideScroll(page)
    await shot(page, "inicio-te-toca-telefono")
  })

  test("Ventas ve lo que le toca, sin los totales de dinero ni los primeros pasos", async ({
    page,
  }) => {
    await as("lucia")
    await page.setViewportSize(DESKTOP)
    await page.goto(`/s/${STORE_ID}`)
    const figures = page.getByRole("region", { name: "Las cifras de hoy" })
    await expect(figures.getByText("Por confirmar", { exact: true })).toBeVisible()
    await expect(figures.getByText("Sale hoy", { exact: true })).toBeVisible()
    await expect(figures.getByText("Cobrado hoy", { exact: true })).toHaveCount(0)
    await expect(figures.getByText("Falta cobrar", { exact: true })).toHaveCount(0)
    // Ventas no ve los pasos de configuración.
    await expect(page.getByRole("region", { name: /^Lo que falta/ })).toHaveCount(0)
    const toDo = page.getByRole("region", { name: "Te toca" })
    await expect(
      toDo.getByRole("listitem").filter({ hasText: "Martín Vega" }).getByRole("button", {
        name: "Pasar a…",
      }),
    ).toBeVisible()
    await noSideScroll(page)
    await shot(page, "inicio-ventas-escritorio")
    await page.setViewportSize(PHONE)
    await page.reload()
    await expect(toDo).toBeVisible()
    await noSideScroll(page)
    await shot(page, "inicio-ventas-telefono")
    // «Sale hoy» abre Despachos, que cuenta lo mismo.
    await figures.getByRole("link", { name: /Sale hoy/ }).click()
    await expect(page).toHaveURL(new RegExp(`/s/${STORE_ID}/dispatch$`))
  })
})
