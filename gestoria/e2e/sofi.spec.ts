import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID, surface, WEB, type Who } from "./environment"

/**
 * Sofi en Configuración (tablero 8 de «gestorIA · Configuración, de nuevo»; ADR 0234), contra su
 * servidor y su base de verdad, con el modelo de desarrollo (responde por reglas, sin la red):
 * - Cómo habla se elige con un ejemplo de cada tono, y la prueba dice «Por qué» con lo elegido.
 *   La prueba es la de la clienta (el chat, la vitrina y el pago de prueba), con un producto que se
 *   elige: la misma pieza de «Probar como clienta» de la ficha, nunca un chat suelto.
 * - Lo que Sofi no supo en un chat de verdad está en «Lo que aprendió»; respondido, pasa a «Lo
 *   que sabe» y deja de proponerse. En el teléfono, lo pendiente se ve sin deslizar las pestañas.
 * - El horario de atención se pone en Datos de la tienda, y Sofi lo dice como lo dirá en el chat.
 * - «Probar a Sofi» es un botón arriba que abre la prueba en un panel (lienzo «gestorIA · Sofi, solo
 *   lo suyo»): al lado en la pantalla ancha y a pantalla completa en el teléfono; la conversación
 *   sigue al cerrarlo y abrirlo.
 * En escritorio y a 390 px, sin desborde. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const BASE = `/s/${STORE_ID}`

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true })
}

/** La prueba: al lado en la pantalla ancha (una región) o encima, a pantalla completa (un cuadro). */
const testPanel = (page: Page) =>
  page
    .getByRole("region", { name: "Probar a Sofi" })
    .or(page.getByRole("dialog", { name: "Probar a Sofi" }))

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

/** Lo que pide la prueba de la clienta: un producto que se venda (si la tienda aún no tiene). */
async function aProduct() {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const call = (method: string, path: string, body?: unknown) =>
    fetch(`http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}${path}`, {
      method,
      headers: {
        origin: WEB,
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const { products } = (await (await call("GET", "/catalog")).json()) as { products: unknown[] }
  if (products.length > 0) return
  const created = await call("POST", "/products", {
    name: "Zapatilla urbana",
    category: "Zapatillas",
    listPriceCents: 12900,
    options: [{ name: "Talla", values: ["38", "39"] }],
  })
  expect(created.ok).toBe(true)
}

test.describe.configure({ mode: "serial" })

test("Sofi se elige con ejemplos y la prueba dice por qué respondió así", async ({ page }) => {
  await as("rosa")
  await aProduct()
  // El ancho de la laptop de la tienda.
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${BASE}/sofi`)
  await expect(page.getByRole("heading", { name: "Sofi", level: 1 })).toBeVisible()
  await expect(page.getByText("Su tono: Cercana")).toBeVisible()
  const chat = testPanel(page)
  // La prueba no ocupa la página: se abre con su botón.
  await expect(chat).toHaveCount(0)

  // Apagada: guardar cómo habla no la vuelve a encender.
  const status = page.getByRole("region", { name: "Si Sofi atiende" })
  await expect(status.getByText("Apagada")).toBeVisible()

  await page
    .getByRole("region", { name: "Cómo habla" })
    .getByRole("button", { name: "Cambiar" })
    .click()
  const talk = surface(page, "Cambiar cómo habla")
  await talk.getByRole("radio", { name: /^Directa/ }).check()
  await talk.getByRole("radio", { name: "Usted" }).click()
  await talk.getByRole("button", { name: "Guardar" }).click()
  await expect(talk).toBeHidden()
  await expect(page.getByText("Su tono: Directa")).toBeVisible()
  await expect(page.getByText("Usted", { exact: true })).toBeVisible()
  await expect(status.getByText("Apagada")).toBeVisible()
  // Encender y pausar van aparte, y se dicen en el momento.
  await status.getByRole("button", { name: "Encender" }).click()
  await expect(status.getByText("Encendida")).toBeVisible()
  await status.getByRole("button", { name: "Pausar" }).click()
  await expect(status.getByText("Apagada")).toBeVisible()

  // Es la prueba de la clienta, en su panel: se elige el producto y están el chat y la vitrina.
  await page.getByRole("button", { name: "Probar a Sofi" }).click()
  await expect(chat).toBeInViewport()
  await expect(chat.getByRole("combobox")).toBeVisible()
  await expect(chat.getByRole("log", { name: "El chat de la prueba" })).toBeVisible()
  await expect(
    chat.getByRole("radio", { name: "Vitrina" }).or(chat.getByRole("button", { name: "Vitrina" })),
  ).toHaveCount(1)
  await chat
    .getByRole("textbox", { name: "Mensaje de la clienta (prueba)" })
    .fill("hola, ¿tienen zapatillas?")
  await chat.getByRole("button", { name: "Enviar" }).click()
  // «Por qué» de su última respuesta, en «Qué usó Sofi».
  await expect(chat.getByText("Por qué:")).toBeVisible({ timeout: 20_000 })
  await expect(
    chat.getByText("Habló directa, de usted, con pocos emojis, como elegiste."),
  ).toBeVisible()
  await shot(page, "sofi-como-habla")
  // Cerrar y abrir el panel no pierde la conversación.
  await page.keyboard.press("Escape")
  await expect(chat).toHaveCount(0)
  await page.getByRole("button", { name: "Probar a Sofi" }).click()
  await expect(
    chat.getByRole("log", { name: "El chat de la prueba" }).getByText("hola, ¿tienen zapatillas?"),
  ).toBeVisible()
})

test("lo que no supo se responde una vez y pasa a «Lo que sabe»", async ({ page }) => {
  await as("rosa")
  // En el teléfono las pestañas se deslizan y «Lo que aprendió» queda al final: lo pendiente se
  // ve igual, con su botón, sin deslizar.
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/sofi`)
  const pending = page.getByRole("button", { name: /^1 pregunta que Sofi no supo responder/ })
  await expect(pending).toBeInViewport()
  await shot(page, "sofi-pendiente-telefono")
  await pending.click()
  await expect(page.getByText("«¿Tienen sandalias talla 38?»")).toBeVisible()
  await expect(pending).toBeHidden()
  await noSideScroll(page)

  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/sofi`)
  // En la pantalla ancha caben las pestañas: el número va en la suya y la línea no se repite.
  await expect(pending).toBeHidden()
  await page.getByRole("tab", { name: "Lo que aprendió · 1" }).click()
  await expect(page.getByText("«¿Tienen sandalias talla 38?»")).toBeVisible()
  await shot(page, "sofi-lo-que-aprendio")
  await page.getByRole("button", { name: "Responder" }).click()
  const form = surface(page, "Responder")
  await form
    .getByRole("textbox", { name: "Respuesta" })
    .fill("Por ahora no: solo zapatillas, botines y mocasines.")
  await form.getByRole("button", { name: "Guardar" }).click()
  await expect(form).toBeHidden()
  await expect(page.getByText("Nada por revisar")).toBeVisible()
  await expect(page.getByRole("tab", { name: "Lo que aprendió" })).toBeVisible()
  await page.getByRole("tab", { name: "Lo que sabe" }).click()
  await expect(page.getByText("¿Tienen sandalias talla 38?")).toBeVisible()
  await expect(page.getByText("Por ahora no: solo zapatillas, botines y mocasines.")).toBeVisible()
})

test("el horario de atención se pone en Datos de la tienda, y en el teléfono la prueba es un panel", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  // El horario es de la tienda: se pone en Datos de la tienda (decisión 10).
  await page.goto(`${BASE}/settings/details`)
  await page.getByRole("switch", { name: "Horario de atención" }).click()
  await expect(page.getByRole("button", { name: "Domingo" })).toHaveAttribute(
    "aria-pressed",
    "false",
  )
  const bar = page.getByRole("region", { name: "Cambios sin guardar" })
  await bar.getByRole("button", { name: "Guardar" }).click()
  await expect(bar).toBeHidden()
  await page.goto(`${BASE}/sofi`)
  await page.getByRole("tab", { name: "Cuándo te deja un mensaje" }).click()
  await expect(page.getByText("Lunes a sábado, de 9 a. m. a 7 p. m.")).toBeVisible()
  // Sofi nunca se calla: te deja el mensaje marcado y sigue contestando lo demás.
  await expect(page.getByText("Te deja el mensaje marcado cuando…")).toBeVisible()
  await shot(page, "sofi-cuando-te-pasa")
  await page.setViewportSize(PHONE)
  await page.reload()
  await expect(page.getByRole("heading", { name: "Sofi", level: 1 })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "sofi-telefono")
  // En el teléfono, «Probar a Sofi» abre la prueba a pantalla completa.
  const chat = testPanel(page)
  await page.getByRole("button", { name: "Probar a Sofi" }).click()
  await expect(chat).toBeInViewport()
  await expect(chat.getByRole("textbox", { name: "Mensaje de la clienta (prueba)" })).toBeVisible()
  await shot(page, "sofi-prueba-telefono")
})

test("«Lo que sabe» muestra lo que Sofi lee de cada página, y «Después de la venta» está en Argos", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/sofi`)
  await page.getByRole("tab", { name: "Lo que sabe" }).click()
  for (const group of [
    "Cómo entregas",
    "Cómo cobras",
    "Cambios, devoluciones y garantía",
    "Tu tienda y cómo te contactan",
    "Tus productos",
    "Promociones",
    "De cada clienta",
    "Lo que tú le enseñaste",
  ])
    await expect(page.getByRole("region", { name: group })).toBeVisible()
  await expect(page.getByRole("link", { name: /Cambiar en Cobros/ })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "sofi-lo-que-sabe")
  // «Después de la venta» ya no está en Sofi: está en Argos › Reglas, con su «Cambiar».
  await page.getByRole("tab", { name: "Qué ofrece" }).click()
  await expect(page.getByText("Después de la venta", { exact: true })).toHaveCount(0)
  await page.getByRole("link", { name: "Argos › Reglas" }).click()
  const tasks = page.getByRole("region", { name: "Qué le encarga a Sofi después de una venta" })
  await expect(tasks).toBeVisible()
  await expect(tasks.getByText("Recordar el pago a quien no pagó")).toBeVisible()
  await tasks.getByRole("button", { name: "Cambiar" }).click()
  const form = surface(page, "Qué le encarga a Sofi")
  await expect(
    form.getByRole("switch", { name: "Agradecer y preguntar si llegó bien" }),
  ).toBeVisible()
  await form.getByRole("button", { name: "Cancelar" }).click()
  await page.setViewportSize(PHONE)
  await noSideScroll(page)
})
