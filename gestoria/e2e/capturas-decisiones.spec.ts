import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import sharp from "sharp"
import { ACCOUNT, API_PORT, WEB } from "./entorno"

/**
 * Las capturas de las decisiones del dueño del 28 nov sobre la ficha, con la demo de Calzados Rosa,
 * a 1440 y 390: «Quitar el fondo» en el menú de la foto y su propuesta («Usar esta» / «Dejar la
 * original»), «Cargas abiertas» con quién empezó cada una y el aviso de los 30 días, y Lucía
 * (Ventas) sin «Probar como clienta». No es un recorrido: corre solo con `E2E_DEMO=1` y deja las
 * imágenes en `CAPTURAS_DIR`.
 *
 * Quitar el fondo se intenta de verdad en este navegador (WebGPU); si no puede, se captura el
 * aviso, y la propuesta se sube como la subiría la pantalla, armada aquí con la foto de la vitrina
 * y su fondo claro hecho transparente (solo para ver la pantalla, no es el modelo).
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
  await fetch(`${API}/api/yo`, { headers })
  return headers
}

async function productId(headers: Record<string, string>, name: string) {
  const catalog = (await (
    await fetch(`${API}/api/tiendas/${DEMO}/catalogo`, { headers })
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

/** La propuesta como la sube la pantalla: la vitrina con su fondo claro transparente. */
async function uploadProposal(headers: Record<string, string>, photoId: string) {
  const original = await fetch(`${API}/api/tiendas/${DEMO}/fotos/${photoId}`, { headers })
  const { data, info } = await sharp(Buffer.from(await original.arrayBuffer()))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  for (let i = 0; i < data.length; i += 4) {
    const light = Math.min(data[i]!, data[i + 1]!, data[i + 2]!)
    if (light > 200) data[i + 3] = 0
  }
  const png = await sharp(data, { raw: info }).png().toBuffer()
  const sent = await fetch(`${API}/api/tiendas/${DEMO}/fotos/${photoId}/sin-fondo`, {
    method: "POST",
    headers: { ...headers, "content-type": "image/png" },
    body: new Uint8Array(png),
  })
  expect(sent.status).toBe(201)
}

for (const width of [1440, 390] as const)
  test(`«Quitar el fondo» y su propuesta, ${width}`, async ({ page }) => {
    page.on("console", (m) => {
      if (m.text().includes("sin-fondo")) console.log(`navegador: ${m.text().slice(0, 300)}`)
    })
    const headers = await as("rosa")
    const id = await productId(headers, width > 600 ? "Mocasín azul" : "Sandalia")
    await page.setViewportSize({ width, height: width > 600 ? 900 : 844 })
    await page.goto(`/tiendas/${DEMO}/catalogo/${id}`)
    await openPhotos(page)
    const menu = page.getByRole("button", { name: "Opciones de la foto 1" })
    await menu.click()
    await expect(page.getByRole("menuitem", { name: "Quitar el fondo" })).toBeVisible()
    await shot(page, `fondo-menu-${width}`)
    const started = Date.now()
    await page.getByRole("menuitem", { name: "Quitar el fondo" }).click()
    await page.waitForTimeout(1500)
    await shot(page, `fondo-quitando-${width}`)
    const done = page.getByText("Listo: la foto sin fondo es una propuesta")
    const cannot = page.getByText(/Este equipo no puede quitar el fondo/)
    await expect(done.or(cannot)).toBeVisible({ timeout: 300_000 })
    const real = await done.isVisible()
    await shot(page, real ? `fondo-hecho-${width}` : `fondo-no-puede-${width}`)
    console.log(
      `capturas: quitar el fondo a ${width}: ${real ? "hecho en el navegador" : "sin WebGPU"} en ${Math.round((Date.now() - started) / 1000)} s`,
    )
    if (!real) {
      const media = (await (
        await fetch(`${API}/api/tiendas/${DEMO}/productos/${id}/medios`, { headers })
      ).json()) as { photos: { id: string }[] }
      await uploadProposal(headers, media.photos[0]!.id)
      await page.reload()
      await openPhotos(page)
    }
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
    await page.goto(`/tiendas/${DEMO}/catalogo/cargar`)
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
    await page.goto(`/tiendas/${DEMO}/catalogo/${id}`)
    await expect(page.getByRole("heading", { name: "Zapatilla urbana" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Probar como clienta" })).toHaveCount(0)
    await shot(page, `ventas-sin-probar-${width}`)
    // El servidor tampoco: Ventas recibe 403 al abrir una prueba.
    const tried = await fetch(`${API}/api/tiendas/${DEMO}/sofi/pruebas`, {
      method: "POST",
      headers,
    })
    expect(tried.status).toBe(403)
  })
