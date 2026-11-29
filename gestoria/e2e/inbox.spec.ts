import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, test } from "@playwright/test"
import { ACCOUNT, STORE_ID, surface } from "./environment"

test("Ventas abre el chat, revisa el pedido en el celular y devuelve la atención a Sofi", async ({
  page,
}) => {
  await fetch(`${ACCOUNT}/__como/lucia`, { method: "POST" })
  const setup = await fetch(`${ACCOUNT}/__clienta`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Elena de la Bandeja", text: "¿Hay sandalias en mi talla?" }),
  })
  expect(setup.ok).toBe(true)
  const shots = resolve("capturas", "inbox")
  mkdirSync(shots, { recursive: true })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/s/${STORE_ID}/inbox`)
  await page
    .getByRole("button", { name: /Elena de la Bandeja.*WhatsApp/ })
    .first()
    .click()
  await expect(page.getByRole("region", { name: "Mensajes" })).toContainText("sandalias")
  await page.screenshot({ path: resolve(shots, "desktop-chat.png") })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole("button", { name: "Clienta y pedido" }).click()
  await expect(surface(page, "Clienta y pedido")).toContainText("Elena de la Bandeja")
  await page.screenshot({ path: resolve(shots, "mobile-customer.png") })
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Devolver a Sofi" }).click()
  await page.getByRole("button", { name: "Atender yo" }).click()
  await expect(page.getByRole("button", { name: "Devolver a Sofi" })).toBeEnabled()
  await page.screenshot({ path: resolve(shots, "mobile-chat.png") })
  await page.getByRole("button", { name: "Volver a la lista" }).click()
  await expect(page.getByRole("button", { name: "Te esperan", exact: true })).toBeVisible()
  await page.screenshot({ path: resolve(shots, "mobile-list.png") })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
