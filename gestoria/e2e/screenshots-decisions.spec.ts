import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, WEB } from "./environment"

/**
 * Las capturas de las decisiones del dueño del 28 nov sobre la ficha, con la demo de Calzados Rosa,
 * a 1440 y 390: «Quitar el fondo» en el menú de la foto y su propuesta («Usar esta» / «Dejar la
 * original»), «Cargas abiertas» con quién empezó cada una y el aviso de los 30 días, y Lucía
 * (Ventas) sin «Probar como clienta». No es un recorrido: corre solo con `E2E_DEMO=1` y deja las
 * imágenes en `CAPTURAS_DIR`.
 *
 * El recorte usa el modelo real. A 390 px se quita WebGPU para recorrer el procesador.
 */

const DEMO = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2401"
const SHOTS = resolve(process.env.CAPTURAS_DIR ?? "capturas")
const API = `http://127.0.0.1:${API_PORT}`

test.skip(process.env.E2E_DEMO !== "1", "Solo con la demo sembrada")
test.describe.configure({ mode: "serial" })
test.setTimeout(400_000)
// El Chromium completo (no el «headless shell»), que trae WebGPU con la placa del equipo.
test.use({
  channel: "chromium",
  launchOptions: { args: ["--enable-unsafe-webgpu", "--enable-features=Vulkan"] },
})

async function as(who: "rosa" | "lucia") {
  await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const headers = { origin: WEB, authorization: `Bearer ${token}` }
  await fetch(`${API}/api/me`, { headers })
  return headers
}

async function productId(headers: Record<string, string>, name: string) {
  const catalog = (await (
    await fetch(`${API}/api/stores/${DEMO}/catalog`, { headers })
  ).json()) as { products: { id: string; name: string }[] }
  return catalog.products.find((p) => p.name === name)!.id
}

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(700)
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`) })
}

async function openPhotos(page: Page) {
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("ficha:abrir", { detail: "fotos" }))
    })
    await page.waitForTimeout(400)
  }
  await page.locator("#fotos").scrollIntoViewIfNeeded()
}

for (const width of [1440, 390] as const)
  test(`«Quitar el fondo» y su propuesta, ${width}`, async ({ page }) => {
    page.on("console", (m) => {
      if (m.text().includes("sin-fondo")) console.log(`navegador: ${m.text().slice(0, 300)}`)
    })
    const headers = await as("rosa")
    if (width === 390)
      await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined }))
    const id = await productId(headers, width > 600 ? "Mocasín azul" : "Sandalia")
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 })
    await page.goto(`/s/${DEMO}/catalog/${id}`)
    await openPhotos(page)
    // Las acciones de la foto están abajo de la foto en grande.
    await page.getByRole("button", { name: "Ver la foto 1 en grande" }).click()
    await page.getByRole("button", { name: "Más acciones de la foto" }).click()
    await expect(page.getByRole("menuitem", { name: "Quitar el fondo" })).toBeVisible()
    await shot(page, `fondo-menu-${width}`)
    const started = Date.now()
    await page.getByRole("menuitem", { name: "Quitar el fondo" }).click()
    await page.keyboard.press("Escape")
    await page.waitForTimeout(1500)
    await shot(page, `fondo-quitando-${width}`)
    const done = page.getByText("Listo: la foto sin fondo es una propuesta")
    await expect(done).toBeVisible({ timeout: 300_000 })
    await shot(page, `fondo-hecho-${width}`)
    console.log(`Recorte real a ${width} px en ${Math.round((Date.now() - started) / 1000)} s`)
    await page.getByRole("button", { name: "Sin fondo" }).first().click()
    await expect(page.getByRole("button", { name: "Usar esta" })).toBeVisible()
    await shot(page, `fondo-propuesta-${width}`)
  })

for (const width of [1440, 390] as const)
  test(`«Cargas abiertas» con quién la empezó y el aviso de 30 días, ${width}`, async ({
    page,
  }) => {
    await as("rosa")
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 })
    await page.goto(`/s/${DEMO}/catalog/import`)
    await expect(page.getByRole("heading", { name: /Cargas abiertas/ })).toBeVisible()
    await expect(page.getByText(/Se descarta sola el/).first()).toBeVisible()
    await page.getByRole("heading", { name: /Cargas abiertas/ }).scrollIntoViewIfNeeded()
    await page.evaluate(() => window.scrollTo(0, 0))
    await shot(page, `cargas-abiertas-${width}`)
    await page.getByRole("button", { name: /Mario Huamán/ }).click()
    await expect(page.getByText(/Carga abierta por Mario Huamán/)).toBeVisible()
    await shot(page, `carga-por-vencer-${width}`)
    // «Empezar otra carga» en el menú ⋯ de la cabecera.
    await page
      .getByRole("button", { name: /Más acciones|Más opciones|Opciones/ })
      .first()
      .click()
    await expect(page.getByRole("menuitem", { name: "Empezar otra carga" })).toBeVisible()
    await shot(page, `carga-menu-${width}`)
  })

for (const width of [1440, 390] as const)
  test(`Ventas no ve «Probar como clienta», ${width}`, async ({ page }) => {
    const headers = await as("lucia")
    const id = await productId(headers, "Zapatilla urbana")
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 })
    await page.goto(`/s/${DEMO}/catalog/${id}`)
    await expect(page.getByRole("heading", { name: "Zapatilla urbana" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Probar como clienta" })).toHaveCount(0)
    await shot(page, `ventas-sin-probar-${width}`)
    // El servidor tampoco: Ventas recibe 403 al abrir una prueba.
    const tried = await fetch(`${API}/api/stores/${DEMO}/sofi/tests`, {
      method: "POST",
      headers,
    })
    expect(tried.status).toBe(403)
  })
