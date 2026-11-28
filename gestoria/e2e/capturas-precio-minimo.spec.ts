import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, WEB } from "./entorno"

/**
 * Las capturas del aviso del precio bajo el mínimo o el costo (ADR 0207, decisión del 28 nov) con
 * la demo de Calzados Rosa, a 1440 y 390: la Zapatilla urbana tiene la negra a S/ 89 y el por
 * mayor bajo el mínimo, la promoción de la talla 35 que deja la negra bajo el costo y la blanca 41
 * de remate a S/ 65. Rosa (Dueña) ve el aviso por costo; Lucía (Ventas), solo el del mínimo. No es
 * un recorrido: corre solo con `E2E_DEMO=1` y deja las imágenes en `CAPTURAS_DIR`.
 */

const DEMO = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2401"
const SHOTS = resolve(process.env.CAPTURAS_DIR ?? "capturas")
const API = `http://127.0.0.1:${API_PORT}`

test.skip(process.env.E2E_DEMO !== "1", "Solo con la demo sembrada")
test.describe.configure({ mode: "serial" })
test.setTimeout(180_000)

async function zapatilla(who: "rosa" | "lucia") {
  await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const headers = { origin: WEB, authorization: `Bearer ${token}` }
  await fetch(`${API}/api/yo`, { headers })
  const catalog = (await (
    await fetch(`${API}/api/tiendas/${DEMO}/catalogo`, { headers })
  ).json()) as { products: { id: string; name: string }[] }
  return catalog.products.find((p) => p.name === "Zapatilla urbana")!.id
}

/**
 * Abre una parte de la ficha como lo hace la ficha misma (`ficha:abrir`). Dos veces: en el
 * celular la sección se monta al abrirse, y recién entonces lo de adentro escucha.
 */
async function open(page: Page, part: string) {
  for (let i = 0; i < 2; i++) {
    await page.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent("ficha:abrir", { detail }))
    }, part)
    await page.waitForTimeout(400)
  }
}

async function shot(page: Page, selector: string, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(600)
  await page.locator(selector).screenshot({ path: resolve(SHOTS, `${name}.png`) })
}

for (const who of ["rosa", "lucia"] as const)
  for (const width of [1440, 390] as const)
    test(`el aviso del precio, ${who === "rosa" ? "Dueña" : "Ventas"}, ${width}`, async ({
      page,
    }) => {
      const id = await zapatilla(who)
      const tag = `${who === "rosa" ? "duena" : "ventas"}-${width}`
      await page.emulateMedia({ reducedMotion: "reduce" })
      await page.setViewportSize({ width, height: width > 600 ? 900 : 844 })
      await page.goto(`/tiendas/${DEMO}/catalogo/${id}`)
      await expect(page.locator("#precio")).toBeVisible()

      await open(page, "promos")
      await expect(page.getByText(/bajo el mínimo/).first()).toBeVisible()
      if (who === "rosa") await expect(page.getByText(/bajo el costo/).first()).toBeVisible()
      else await expect(page.getByText(/bajo el costo/)).toHaveCount(0)
      await shot(page, "#precio", `precio-${tag}`)

      await open(page, "variantes")
      await page.locator("#variantes").getByRole("tab", { name: "Precio" }).click()
      await expect(page.locator("#variantes").getByText(/Blanca 41 queda/)).toBeVisible()
      await shot(page, "#variantes", `variantes-${tag}`)
    })
