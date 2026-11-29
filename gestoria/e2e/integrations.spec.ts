import { expect, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID } from "./environment"

const BASE = `/s/${STORE_ID}/settings`
const MP = `${BASE}/integrations/mercado-pago`
test.describe.configure({ mode: "serial" })
test("lista por grupos, estados reales y la misma conexión desde Cobros", async ({ page }) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  const connection = {
    provider: "mercadopago",
    via: "keys",
    state: "conectada",
    mode: "test",
    account: "Cuenta QA",
    connectedAt: new Date().toISOString(),
    connectedByName: null,
    expiresAt: null,
  }
  let current: typeof connection | null = null
  await page.route(/\/api\/stores\/[^/]+\/payment-link$/, (route) =>
    route.fulfill({
      json: {
        available: true,
        accountDoor: true,
        connection: current,
        openLinks: 0,
        trial: null,
        method: null,
      },
    }),
  )
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [state, mode, label, action] of [
      [null, "test", "Sin conectar", "Conectar"],
      ["conectada", "test", "Modo prueba", "Ver"],
      ["conectada", "live", "Conectado", "Ver"],
      ["vencida", "live", "Se cayó", "Reconectar"],
      ["sin_permiso", "test", "Se cayó", "Reconectar"],
    ] as const) {
      current = state ? { ...connection, state, mode } : null
      await page.goto(`${BASE}/integrations`)
      const chats = page.getByRole("region", { name: "Chats", exact: true })
      const payments = page.getByRole("region", { name: "Cobros con link", exact: true })
      await expect(chats.getByRole("heading", { name: "WhatsApp", exact: true })).toBeVisible()
      for (const name of ["Instagram", "Messenger"]) {
        const row = chats
          .getByRole("listitem")
          .filter({ has: page.getByRole("heading", { name, exact: true }) })
        await expect(row.getByText("Sin conectar", { exact: true })).toBeVisible()
        await expect(row.getByRole("button", { name: "Conectar", exact: true })).toBeEnabled()
      }
      for (const name of ["Culqi", "Izipay", "Niubiz"]) {
        const row = page
          .getByRole("listitem")
          .filter({ has: page.getByRole("heading", { name, exact: true }) })
        await expect(row.getByText("Pronto")).toBeVisible()
        await expect(row.getByRole("link")).toHaveCount(0)
        await expect(row.getByRole("button")).toHaveCount(0)
      }
      await expect(payments.getByText(label, { exact: true })).toBeVisible()
      const link = payments.getByRole("link", { name: `${action} Mercado Pago` })
      await expect(link).toHaveAttribute("href", MP)
      const size = await link.boundingBox()
      expect(size?.height).toBeGreaterThanOrEqual(44)
      await link.click()
      await expect(
        page.getByRole("heading", { name: "Mercado Pago", exact: true, level: 1 }),
      ).toBeVisible()
      await page
        .getByRole("navigation", { name: "Ubicación" })
        .getByRole("link", { name: "Integraciones", exact: true })
        .click()
      await expect(page).toHaveURL(new RegExp(`${BASE}/integrations$`))
    }
    await page.goto(`${BASE}/payment-methods`)
    await expect(page.getByRole("link", { name: "Ver Mercado Pago" })).toHaveAttribute("href", MP)
    await expect(page.getByRole("button", { name: /Conectar|Desconectar/ })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})
test("Ventas no abre la lista ni las páginas de conexión", async ({ page }) => {
  await fetch(`${ACCOUNT}/__como/lucia`, { method: "POST" })
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  // El estado del link también lo usan los pedidos de Ventas; conectar y desconectar exigen configuración.
  for (const [resource, method] of [
    ["payment-link/connect", "POST"],
    ["payment-link", "DELETE"],
    ["whatsapp", "GET"],
  ] as const) {
    const response = await fetch(
      `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}/${resource}`,
      {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(method === "POST" ? { body: JSON.stringify({ mode: "test" }) } : {}),
      },
    )
    expect(response.status).toBe(403)
  }
  for (const path of ["integrations", "integrations/whatsapp", "integrations/mercado-pago"]) {
    await page.goto(`${BASE}/${path}`)
    await expect(page.getByText("Esto lo cambian el Dueño y el Administrador")).toBeVisible()
    await expect(page.getByRole("button", { name: /Conectar|Desconectar/ })).toHaveCount(0)
  }
})

test("un error de consulta permite reintentar sin inventar una caída", async ({ page }) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  await page.route(/\/api\/stores\/[^/]+\/payment-link$/, (route) =>
    route.fulfill({ status: 503, json: { error: "No se pudo consultar Mercado Pago" } }),
  )
  await page.goto(`${BASE}/integrations`)
  const payments = page.getByRole("region", { name: "Cobros con link", exact: true })
  await expect(payments.getByRole("button", { name: /Reintentar/ })).toBeVisible({ timeout: 20000 })
  await expect(payments.getByText("Se cayó", { exact: true })).toHaveCount(0)
  await expect(payments.getByText("Conectado", { exact: true })).toHaveCount(0)
})
