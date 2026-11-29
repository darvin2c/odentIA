import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import sharp from "sharp"
import { ACCOUNT, API_PORT, WEB } from "./environment"

/**
 * Las capturas de los archivos en sus dos buckets (ADR 0246) con la demo de Calzados Rosa: las fotos
 * del producto, el logo y la portada, el QR (bucket de la tienda), la foto que manda la clienta en
 * la conversación y la captura del pago de Valeria (bucket de las clientas), a 1440 y 390. No es un
 * recorrido: corre solo con `E2E_DEMO=1` (el servidor siembra la demo en el RustFS propio) y deja
 * las imágenes en `CAPTURAS_DIR` o `gestoria/e2e/capturas/`. Cada pantalla espera a que su imagen
 * se haya abierto: una imagen rota no pasa.
 */

const DEMO = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2401"
const SHOTS = resolve(process.env.CAPTURAS_DIR ?? "capturas")
const API = `http://127.0.0.1:${API_PORT}`

test.skip(process.env.E2E_DEMO !== "1", "Solo con la demo sembrada")
test.describe.configure({ mode: "serial" })
test.setTimeout(240_000)

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(600)
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`) })
}

async function headers() {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const h = { origin: WEB, authorization: `Bearer ${token}` }
  await fetch(`${API}/api/me`, { headers: h })
  return h
}

async function get<T>(path: string): Promise<T> {
  return (await (await fetch(`${API}${path}`, { headers: await headers() })).json()) as T
}

/** Espera a que al menos `n` imágenes que cumplen `selector` se hayan abierto de verdad. */
async function loaded(page: Page, selector: string, n = 1) {
  await expect
    .poll(
      () =>
        page.$$eval(
          selector,
          (imgs) =>
            (imgs as HTMLImageElement[]).filter((img) => img.complete && img.naturalWidth > 0)
              .length,
        ),
      { timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(n)
}

const SIZES = [
  [1440, 900],
  [390, 844],
] as const

for (const [width, height] of SIZES) {
  test(`las fotos del producto, ${width}`, async ({ page }) => {
    await headers()
    const catalog = await get<{ products: { id: string; name: string }[] }>(
      `/api/stores/${DEMO}/catalog`,
    )
    const id = catalog.products.find((p) => p.name === "Zapatilla urbana")!.id
    await page.setViewportSize({ width, height })
    await page.goto(`/s/${DEMO}/catalog/${id}`)
    await loaded(page, `img[src*="/stores/${DEMO}/products/"]`, 2)
    await shot(page, `fotos-del-producto-${width}`)
  })

  test(`el logo y la portada, ${width}`, async ({ page }) => {
    await headers()
    await page.setViewportSize({ width, height })
    await page.goto(`/s/${DEMO}/settings/brand`)
    await loaded(page, 'img[src^="blob:"]', 2)
    await shot(page, `logo-y-portada-${width}`)
  })

  test(`el QR de Yape, ${width}`, async ({ page }) => {
    await headers()
    await page.setViewportSize({ width, height })
    await page.goto(`/s/${DEMO}/settings/payment-methods`)
    await page.getByRole("button", { name: /Yape/ }).first().click()
    await loaded(page, 'img[src^="blob:"]')
    await shot(page, `qr-${width}`)
  })

  test(`la captura del pago de Valeria, ${width}`, async ({ page }) => {
    await headers()
    const list = await get<{ orders: { id: string; customerName: string }[] }>(
      `/api/stores/${DEMO}/orders`,
    )
    const valeria = list.orders.find((o) => o.customerName === "Valeria Soto")!
    await page.setViewportSize({ width, height })
    await page.goto(`/s/${DEMO}/orders?order=${valeria.id}`)
    await loaded(page, 'img[src^="blob:"]')
    await shot(page, `captura-del-pago-${width}`)
  })

  test(`la foto de la clienta en la conversación, ${width}`, async ({ page }) => {
    await headers()
    const catalog = await get<{ products: { id: string; name: string }[] }>(
      `/api/stores/${DEMO}/catalog`,
    )
    const id = catalog.products.find((p) => p.name === "Zapatilla urbana")!.id
    await page.setViewportSize({ width, height })
    await page.goto(`/s/${DEMO}/catalog/${id}`)
    await page.getByRole("button", { name: "Probar como clienta" }).first().click()
    const photo = await sharp({
      create: { width: 900, height: 900, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .composite([
        {
          input: Buffer.from(
            `<svg width="900" height="900"><rect x="150" y="380" width="600" height="220" rx="90" fill="#111827"/><rect x="190" y="560" width="520" height="60" rx="20" fill="#f9fafb"/></svg>`,
          ),
        },
      ])
      .jpeg({ quality: 85 })
      .toBuffer()
    await page
      .locator('input[type="file"][accept="image/jpeg,image/png,image/webp"]')
      .last()
      .setInputFiles({ name: "zapatilla.jpg", mimeType: "image/jpeg", buffer: photo })
    await loaded(page, 'img[src^="blob:"]')
    await shot(page, `foto-de-la-clienta-${width}`)
  })
}
