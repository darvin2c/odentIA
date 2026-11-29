/**
 * Lo escrito en la atención que no salió: si cae el internet y el wifi sigue, el navegador no manda
 * «online», así que se reintenta solo; y una respuesta perdida no se toma por otra pestaña.
 */
import { tenant } from "./env"
import { call, expect, test } from "./fixtures"
import { gotoHydrated } from "./hydration"
import { buildClinicalBase, patientApiPath } from "./patients-fixture"

test("la atención reintenta sola sin el evento «online» y una respuesta perdida no avisa de otra pestaña", async ({ owner }) => {
  const { page } = owner
  const slug = owner.org.slug
  const ids = await buildClinicalBase(owner)
  const encounter = await call<{ id: string }>(page, "POST", `${patientApiPath(ids.patientId)}/encounters`, slug, { reason: "Control" }, 201)
  await gotoHydrated(page, tenant(slug, `/patients/${ids.patientId}/encounters/${encounter.id}`))
  const evolution = page.getByLabel("Evolución", { exact: true })
  const offline = page.getByText("lo escrito se queda en la pantalla y se guarda al volver", { exact: false })
  const saved = page.getByText(/^Guardado \d/).first()

  // El PATCH no llega; la red del navegador sigue «en línea».
  const patches = "**/api/patients/*/encounters/*"
  await page.route(patches, (route) => (route.request().method() === "PATCH" ? route.abort("failed") : route.continue()))
  await evolution.fill("Primera nota")
  await expect(offline).toBeVisible()
  await page.unroute(patches)
  await expect(saved).toBeVisible({ timeout: 20_000 })
  await expect(offline).toHaveCount(0)

  // El servidor guarda, pero la respuesta se pierde, y se sigue escribiendo.
  await page.evaluate(() => {
    const real = window.fetch
    let lost = true
    window.fetch = async (input, init) => {
      const response = await real(input, init)
      const url = input instanceof Request ? input.url : String(input)
      const method = init?.method ?? (input instanceof Request ? input.method : "GET")
      if (lost && method === "PATCH" && url.includes("/encounters/")) {
        lost = false
        throw new TypeError("Failed to fetch")
      }
      return response
    }
  })
  await evolution.fill("Segunda nota")
  await expect(offline).toBeVisible()
  await evolution.fill("Segunda nota, con más")
  await expect(saved).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText("Otra pestaña", { exact: false })).toHaveCount(0)
  const stored = await call<{ encounter: { evolution: string } }>(page, "GET", `${patientApiPath(ids.patientId)}/encounters/${encounter.id}`, slug)
  expect(stored.encounter.evolution).toBe("Segunda nota, con más")
})
