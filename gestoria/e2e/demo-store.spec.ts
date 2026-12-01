import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, type Who } from "./environment"

/**
 * La tienda de demo que pide la administración (ADR 0254), en un navegador y contra su servidor y
 * su base de verdad: llega el pedido `demo.build` firmado (quien presenta es Nora), una vuelta del
 * trabajo la arma, Nora entra a la tienda y ve arriba la franja «Tienda de demo», un catálogo de
 * belleza con «Labial líquido mate» y pedidos en la lista. Al final se borra con `demo.delete` y
 * ya no está. Inicio con la franja en escritorio y a 390 px, sin desborde. Las capturas van a
 * `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }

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

/** Lo que el servidor del recorrido sabe hacer por la administración (`server.ts`, `/__demo/*`). */
async function demo(action: "pedir" | "armar" | "borrar", body: object = {}) {
  const response = await fetch(`${ACCOUNT}/__demo/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  expect(response.ok, await response.clone().text()).toBe(true)
  return (await response.json()) as Record<string, unknown>
}

test("la administración pide una tienda de belleza, se arma y quien la presenta la recorre", async ({
  page,
}) => {
  test.setTimeout(240_000)
  // El pedido firmado de la administración: quien presenta es Nora.
  const { storeId } = (await demo("pedir", {
    kind: "beauty",
    name: "Brillo de demo",
    presenter: "nora",
  })) as { storeId: string }
  const BASE = `/s/${storeId}`

  // Una vuelta del trabajo la arma entera (el servidor del recorrido no corre las vueltas solo).
  const run = await demo("armar")
  expect(run).toMatchObject({ built: 1 })

  await as("nora")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}`)
  // Arriba, siempre: lo que se ve es de ejemplo.
  await expect(page.getByText(/Tienda de demo: sus clientas, pedidos y conversaciones/)).toBeVisible()
  await expect(page.getByText("Brillo de demo").first()).toBeVisible()
  await noSideScroll(page)
  await shot(page, "tienda-demo-inicio-escritorio")

  // El catálogo de belleza.
  await page.goto(`${BASE}/catalog`)
  await expect(page.getByRole("heading", { name: "Catálogo", level: 1 })).toBeVisible()
  await expect(page.getByRole("row", { name: /Labial líquido mate/ })).toBeVisible()

  // Los pedidos de ejemplo, en la lista.
  await page.goto(`${BASE}/orders`)
  await expect(page.getByRole("heading", { name: "Pedidos", level: 1 })).toBeVisible()
  await expect(page.getByRole("row").nth(3)).toBeVisible()
  expect(await page.getByRole("row").count()).toBeGreaterThan(3)

  // El teléfono: la franja sigue arriba y nada se desborda.
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}`)
  // En el teléfono la franja se acorta a «Tienda de demo».
  await expect(page.getByRole("region", { name: "Tienda de demo" })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "tienda-demo-inicio-telefono")

  // Se borra por el acuerdo: la tienda ya no está.
  await demo("borrar", { storeId })
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/catalog`)
  await expect(page.getByRole("row", { name: /Labial líquido mate/ })).toHaveCount(0)
})
