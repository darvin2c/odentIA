import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, choose, surface, WEB } from "./entorno"

/**
 * Configuración › Datos de la tienda en un navegador (lienzo aprobado el 28 nov), contra su
 * servidor y su base de verdad, en una tienda nueva: Nora abre Brillo Natural y desde el celular
 * dice que no tiene RUC, después lo pone (con su error en la última cifra), elige su régimen, pone
 * las letras y su contacto y cambia la moneda mientras no vende. Con su primera venta, en la
 * computadora, la moneda queda fija, el pedido separa el IGV y lleva sus letras, y Reportes lo
 * dice. A 390 px nada se sale a lo ancho ni mide menos de 44 px, y la consola no da errores. Las
 * capturas van a `CAPTURAS_DIR` (o `capturas/`).
 */

const SHOTS = resolve(process.env.CAPTURAS_DIR ?? "capturas")
const API = `http://127.0.0.1:${API_PORT}`
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

test.describe.configure({ mode: "serial" })

let storeId = ""
let headers: Record<string, string> = {}
const errors: string[] = []

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  expect(response.ok, `${method} ${path}: ${response.status} ${text}`).toBe(true)
  return (text ? JSON.parse(text) : {}) as T
}

async function shot(page: Page, name: string, fullPage = true) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage })
}

/** Nada se sale a lo ancho y, en el teléfono, nada de lo que se toca mide menos de 44 px. */
async function fits(page: Page, touch: boolean) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )
  expect(wide, "la página no se desborda a lo ancho").toBe(true)
  if (!touch) return
  const small = await page.evaluate(() => {
    const form = document.querySelector('form[aria-label="Datos de la tienda"]')
    const targets = form?.querySelectorAll<HTMLElement>(
      'input:not([type="radio"]):not([type="hidden"]), button:not([role="radio"]), a, label:has([role="radio"])',
    )
    return (
      [...(targets ?? [])]
        .map((el) => ({ el, box: el.getBoundingClientRect() }))
        // Los controles escondidos a la vista (el nativo de un `radio` o de un `select`) miden 1 px.
        .filter(({ box }) => box.width > 2 && box.height > 2 && box.height < 43.5)
        .map(
          ({ el, box }) => `${el.tagName} «${el.textContent?.trim().slice(0, 40)}» ${box.height}`,
        )
    )
  })
  expect(small, "nada mide menos de 44 px").toEqual([])
}

const form = (page: Page) => page.getByRole("form", { name: "Datos de la tienda" })
const bar = (page: Page) => page.getByRole("region", { name: "Cambios sin guardar" })

async function save(page: Page) {
  await bar(page).getByRole("button", { name: "Guardar" }).click()
  await expect(page.getByText("Datos de la tienda guardados").first()).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
}

async function openData(page: Page) {
  await page.goto(`/tiendas/${storeId}/configuracion/datos`)
  await expect(form(page)).toBeVisible()
}

test.beforeAll(async () => {
  await fetch(`${ACCOUNT}/__como/nora`, { method: "POST" })
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  headers = { origin: WEB, authorization: `Bearer ${token}` }
  await api("GET", "/api/me")
  const created = await api<{ store: { id: string } }>("POST", "/api/stores", {
    name: "Brillo Natural",
    currency: "PEN",
    country: "PE",
  })
  storeId = created.store.id
})

test.beforeEach(async ({ page }) => {
  await fetch(`${ACCOUNT}/__como/nora`, { method: "POST" })
  page.on("console", (message) => {
    // Un 4xx que el recorrido provoca a propósito lo registra el navegador: no es un error de la app.
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource"))
      errors.push(message.text())
  })
  page.on("pageerror", (error) => errors.push(error.message))
})

test("en el celular: sin RUC no se separa nada y se guarda una sola vez", async ({ page }) => {
  await page.setViewportSize(PHONE)
  await page.goto(`/tiendas/${storeId}/configuracion`)
  // No cuenta como falta: va en «Para vender más».
  await expect(page.getByText("Pon tu RUC o di que aún no lo tienes")).toBeVisible()
  await expect(page.getByRole("link", { name: /^Datos de la tienda/ })).toContainText(
    "Brillo Natural · Soles",
  )
  await shot(page, "390-lo-que-falta")
  await openData(page)
  await expect(page.getByText("Elige una opción y te muestro")).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await fits(page, true)
  await shot(page, "390-datos-nueva")
  await page.getByRole("radio", { name: "Todavía no tengo RUC" }).click()
  await expect(page.getByText("Tu precio final.")).toBeVisible()
  await expect(page.getByText("Siempre con IGV")).toHaveCount(0)
  await expect(page.getByText("Sin separar impuestos.")).toBeVisible()
  await expect(bar(page)).toBeVisible()
  await shot(page, "390-sin-ruc")
  await save(page)
  await page.reload()
  await expect(page.getByRole("radio", { name: "Todavía no tengo RUC" })).toBeChecked()
})

test("en el celular: el RUC se revisa, la empresa no ve Nuevo RUS y el ejemplo separa el IGV", async ({
  page,
}) => {
  await page.setViewportSize(PHONE)
  await openData(page)
  await page.getByRole("radio", { name: "Sí, tengo RUC" }).click()
  const ruc = page.getByRole("textbox", { name: "Tu RUC" })
  await ruc.fill("2010004721")
  await expect(page.getByText(/Un RUC tiene 11 cifras/)).toHaveCount(0)
  await ruc.fill("20100047219")
  await expect(page.getByText(/Ese RUC no existe/)).toBeVisible()
  await shot(page, "390-ruc-mal")
  // Con la última cifra mala no guarda, y lo dice en su campo.
  await bar(page).getByRole("button", { name: "Guardar" }).click()
  await expect(ruc).toBeFocused()
  await expect(page.getByText("Datos de la tienda guardados")).toHaveCount(0)
  await ruc.fill("20100047218")
  await expect(page.getByText("Empresa (RUC 20)")).toBeVisible()
  await expect(page.getByRole("radio", { name: "Nuevo RUS" })).toHaveCount(0)
  // Sin régimen no guarda.
  await bar(page).getByRole("button", { name: "Guardar" }).click()
  await expect(page.getByText(/Elige tu régimen/)).toBeVisible()
  await page.getByRole("button", { name: "¿No sabes cuál es el tuyo?" }).click()
  const help = surface(page, "¿Cuál es mi régimen?")
  await expect(help.getByText("Régimen General")).toBeVisible()
  await shot(page, "390-regimenes", false)
  await help.getByRole("button", { name: "Cerrar" }).first().click()
  await page.getByRole("radio", { name: "MYPE Tributario" }).click()
  const legal = page.getByRole("textbox", { name: /^Razón social/ })
  await legal.fill("Brillo Natural S.A.C.")
  // Un espacio en el RUC no es otro RUC: lo escrito se queda.
  await ruc.fill("20 100047218")
  await expect(legal).toHaveValue("Brillo Natural S.A.C.")
  await ruc.fill("20100047218")
  await expect(page.getByText("Con el IGV incluido.")).toBeVisible()
  await expect(page.getByText("IGV (18 %)").first()).toBeVisible()
  await fits(page, true)
  await shot(page, "390-con-ruc")
  await save(page)
})

test("en el celular: letras, contacto y moneda mientras no vende", async ({ page }) => {
  await page.setViewportSize(PHONE)
  await openData(page)
  await page.getByRole("button", { name: /^Usar «BN»/ }).click()
  await expect(page.getByText("BN-0001").last()).toBeVisible()
  await page.getByRole("textbox", { name: "WhatsApp de ventas" }).fill("999 000 123")
  await page.getByRole("textbox", { name: "Instagram" }).fill("brillo natural")
  await bar(page).getByRole("button", { name: "Guardar" }).click()
  await expect(page.getByText("Escribe solo tu usuario, como @tutienda.")).toBeVisible()
  await page.getByRole("textbox", { name: "Instagram" }).fill("@brillonatural")
  await save(page)
  await choose(page.getByRole("combobox", { name: "Moneda de tu tienda" }), /^Dólares/)
  await expect(page.getByText("no se convierten solos")).toBeVisible()
  await shot(page, "390-moneda-aviso")
  await bar(page).getByRole("button", { name: "Guardar" }).click()
  const confirm = page.getByRole("alertdialog")
  await expect(confirm).toContainText("¿Cambiar la moneda a")
  await shot(page, "390-moneda-confirma", false)
  await confirm.getByRole("button", { name: "Mejor no" }).click()
  await expect(bar(page)).toBeVisible()
  await bar(page).getByRole("button", { name: "Guardar" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Cambiar moneda" }).click()
  await expect(page.getByText(/La moneda ahora es/)).toBeVisible()
  await expect(page.getByRole("link", { name: "Revisar mis precios" })).toBeVisible()
  await shot(page, "390-moneda-hecha")
  // Vuelve a soles: sigue sin ventas.
  await choose(page.getByRole("combobox", { name: "Moneda de tu tienda" }), /^Soles/)
  await bar(page).getByRole("button", { name: "Guardar" }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Cambiar moneda" }).click()
  await expect(bar(page)).toHaveCount(0)
})

test("salir sin guardar pregunta", async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  await openData(page)
  await page.getByRole("textbox", { name: "Correo de la tienda" }).fill("ventas@brillo.test")
  await page.getByRole("link", { name: "Tu marca", exact: true }).first().click()
  const ask = page.getByRole("alertdialog")
  await expect(ask).toBeVisible()
  await ask.getByRole("button", { name: /Seguir|Quedarme|Cancelar/ }).click()
  await expect(page).toHaveURL(/\/configuracion\/datos$/)
  await bar(page).getByRole("button", { name: "Descartar" }).click()
  await expect(bar(page)).toHaveCount(0)
})

test("con la primera venta: moneda fija, IGV y letras en el pedido, y Reportes", async ({
  page,
}) => {
  const base = `/api/stores/${storeId}`
  const yape = await api<{ method: { id: string } }>("POST", `${base}/payment-methods`, {
    name: "Efectivo",
    typeCode: "10",
    collection: "al_recibir",
  })
  const pickup = await api<{ method: { id: string } }>("POST", `${base}/delivery-methods`, {
    name: "Recojo en la tienda",
    type: "OnSitePickup",
    cost: "gratis",
    details: "Jr. Carabaya 540, Lima",
    acceptsPayOnDelivery: true,
  })
  const product = await api<{ product: { id: string } }>("POST", `${base}/products`, {
    name: "Labial rojo mate",
    listPriceCents: 4500,
  })
  const detail = await api<{ product: { variants: { id: string }[] } }>(
    "GET",
    `${base}/products/${product.product.id}`,
  )
  const variantId = detail.product.variants[0]!.id
  await api("POST", `${base}/variants/${variantId}/movements`, { kind: "entrada", quantity: 5 })
  const { order } = await api<{ order: { id: string; number: string } }>("POST", `${base}/orders`, {
    customerName: "Mariela Ríos",
    channel: "whatsapp",
    lines: [{ variantId, quantity: 1 }],
    deliveryMethodId: pickup.method.id,
    paymentMethodId: yape.method.id,
  })
  expect(order.number).toBe("BN-0001")

  await page.setViewportSize(DESKTOP)
  await openData(page)
  await expect(page.getByText(/Está fija porque ya tienes 1 pedido de una clienta/)).toBeVisible()
  await expect(page.getByRole("combobox", { name: "Moneda de tu tienda" })).toHaveCount(0)
  await expect(page.getByText("Jr. Carabaya 540, Lima")).toBeVisible()
  await fits(page, false)
  await shot(page, "1440-datos-empresa")

  await page.goto(`/tiendas/${storeId}/pedidos?pedido=${order.id}`)
  const sheet = surface(page, /Pedido BN-0001/)
  await expect(sheet.getByText("Sin IGV")).toBeVisible()
  await expect(sheet.getByText("IGV (18 %)")).toBeVisible()
  await shot(page, "1440-pedido-con-igv", false)
  await page.setViewportSize(PHONE)
  await expect(surface(page, /Pedido BN-0001/).getByText("IGV (18 %)")).toBeVisible()
  await shot(page, "390-pedido-con-igv", false)

  // Entregarlo lo cobra: entra en Reportes con su IGV.
  await api("POST", `${base}/orders/${order.id}/delivered`, {
    payments: [{ methodId: yape.method.id, amountCents: 4500 }],
  })
  await page.setViewportSize(DESKTOP)
  await page.goto(`/tiendas/${storeId}/reportes`)
  const taxes = page.getByRole("region", { name: "IGV de lo vendido y cobrado" })
  await expect(taxes).toContainText("38.14")
  await expect(taxes).toContainText("6.86")
  await shot(page, "1440-reportes-con-igv")
  await page.setViewportSize(PHONE)
  await expect(taxes).toBeVisible()
  await fits(page, false)
  await shot(page, "390-reportes-con-igv")
})

test("el buscador lleva a Datos de la tienda y la consola no dio errores", async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  await page.goto(`/tiendas/${storeId}/configuracion`)
  const search = page.getByRole("combobox", { name: "Buscar en Configuración" }).first()
  await search.fill("ruc")
  await expect(
    page.getByRole("option", { name: /RUC, razón social y dirección fiscal/ }),
  ).toBeVisible()
  await search.press("ArrowDown")
  await search.press("Enter")
  await expect(page).toHaveURL(/\/configuracion\/datos$/)
  expect(errors).toEqual([])
})
