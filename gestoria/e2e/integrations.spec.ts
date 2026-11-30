import { expect, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID } from "./environment"

const BASE = `/s/${STORE_ID}/settings`
const MP = `${BASE}/integrations/mercado-pago`
const CULQI = `${BASE}/integrations/culqi`
test.describe.configure({ mode: "serial" })
test("lista por grupos, estados reales, «Usar esta» y Cobros que lleva aquí", async ({ page }) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  const mp = (over: Record<string, unknown> = {}) => ({
    provider: "mercadopago",
    state: "conectada",
    mode: "test",
    account: "Cuenta QA",
    hint: "4512",
    inUse: true,
    trialPaid: true,
    ...over,
  })
  // Lo que responde el servidor de las pasarelas de la tienda (cada estado, sin tocar la base).
  let current: { inUse: string | null; gateways: Record<string, unknown>[] } = {
    inUse: null,
    gateways: [],
  }
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways$/, (route) =>
    route.fulfill({ json: current }),
  )
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways\/culqi$/, (route) =>
    route.fulfill({ json: { available: true, connection: null, trial: null } }),
  )
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways\/izipay$/, (route) =>
    route.fulfill({ json: { available: true, connection: null, trial: null } }),
  )
  await page.route(/\/api\/stores\/[^/]+\/payment-link$/, (route) =>
    route.fulfill({
      json: {
        available: true,
        accountDoor: true,
        connection: null,
        openLinks: 0,
        trial: null,
        method: null,
      },
    }),
  )
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [gateway, group, label, action] of [
      [null, "Otras pasarelas", "Sin conectar", "Conectar"],
      [mp({ trialPaid: false }), "Cobras en línea con", "Falta un paso", "Terminar"],
      [mp(), "Cobras en línea con", "Modo prueba", "Ver"],
      [mp({ mode: "live" }), "Cobras en línea con", "Conectado", "Ver"],
      [mp({ state: "vencida", mode: "live" }), "Cobras en línea con", "Se cayó", "Reconectar"],
    ] as const) {
      current = gateway
        ? { inUse: "mercadopago", gateways: [gateway] }
        : { inUse: null, gateways: [] }
      await page.goto(`${BASE}/integrations`)
      const chats = page.getByRole("region", { name: "Chats", exact: true })
      await expect(chats.getByRole("heading", { name: "WhatsApp", exact: true })).toBeVisible()
      for (const name of ["Instagram", "Messenger"]) {
        const row = chats
          .getByRole("listitem")
          .filter({ has: page.getByRole("heading", { name, exact: true }) })
        await expect(row.getByText("Sin conectar", { exact: true })).toBeVisible()
        await expect(row.getByRole("button", { name: "Conectar", exact: true })).toBeEnabled()
      }
      const others = page.getByRole("region", { name: "Otras pasarelas", exact: true })
      // Culqi se conecta; Izipay y Niubiz dicen «Pronto» con su motivo y sin botón.
      await expect(others.getByRole("link", { name: "Conectar Culqi" })).toHaveAttribute(
        "href",
        CULQI,
      )
      // Izipay se conecta como Culqi; Niubiz dice «Pronto» con su motivo y sin botón.
      await expect(others.getByRole("link", { name: "Conectar Izipay" })).toHaveAttribute(
        "href",
        `${BASE}/integrations/izipay`,
      )
      for (const name of ["Niubiz"]) {
        const row = others
          .getByRole("listitem")
          .filter({ has: page.getByRole("heading", { name, exact: true }) })
        await expect(row.getByText("Pronto")).toBeVisible()
        await expect(row.getByText(/Falta probarla/)).toBeVisible()
        await expect(row.getByRole("link")).toHaveCount(0)
        await expect(row.getByRole("button")).toHaveCount(0)
      }
      // Cada pasarela una sola vez, en su grupo.
      await expect(page.getByRole("heading", { name: "Mercado Pago", exact: true })).toHaveCount(1)
      const payments = page
        .getByRole("region", { name: group, exact: true })
        .getByRole("listitem")
        .filter({ has: page.getByRole("heading", { name: "Mercado Pago", exact: true }) })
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
    // Dos conectadas de verdad: la otra trae «Usar esta», que pide confirmar.
    current = {
      inUse: "mercadopago",
      gateways: [
        mp({ mode: "live" }),
        mp({ provider: "culqi", mode: "live", account: null, inUse: false }),
      ],
    }
    await page.goto(`${BASE}/integrations`)
    const others = page.getByRole("region", { name: "Otras pasarelas", exact: true })
    await others.getByRole("button", { name: "Usar Culqi para cobrar el link" }).click()
    await expect(page.getByText("¿Cobrar con Culqi?")).toBeVisible()
    await page.getByRole("button", { name: "Cancelar" }).click()
    await expect(
      page
        .getByRole("region", { name: "Cobras en línea con", exact: true })
        .getByRole("button", { name: /Usar/ }),
    ).toHaveCount(0)
    await page.goto(`${BASE}/payment-methods`)
    await expect(
      page.getByRole("link", { name: "Cambiar de pasarela en Integraciones" }),
    ).toHaveAttribute("href", `${BASE}/integrations`)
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
    ["payment-gateways/culqi/keys", "POST"],
    ["payment-gateways/culqi", "DELETE"],
    ["payment-gateways/in-use", "PUT"],
    ["whatsapp", "GET"],
  ] as const) {
    const response = await fetch(
      `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}/${resource}`,
      {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(method === "POST" || method === "PUT"
          ? {
              body: JSON.stringify({
                mode: "test",
                provider: "culqi",
                publicKey: "pk_test_abcdefgh",
                secretKey: "sk_test_abcdefgh",
              }),
            }
          : {}),
      },
    )
    expect(response.status).toBe(403)
  }
  for (const path of [
    "integrations",
    "integrations/whatsapp",
    "integrations/mercado-pago",
    "integrations/culqi",
  ]) {
    await page.goto(`${BASE}/${path}`)
    await expect(page.getByText("Esto lo cambian el Dueño y el Administrador")).toBeVisible()
    await expect(page.getByRole("button", { name: /Conectar|Desconectar/ })).toHaveCount(0)
  }
})

test("un error de consulta permite reintentar sin inventar una caída", async ({ page }) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways$/, (route) =>
    route.fulfill({ status: 503, json: { error: "No se pudo consultar las pasarelas" } }),
  )
  await page.goto(`${BASE}/integrations`)
  const payments = page.getByRole("region", { name: "Cobras en línea con", exact: true })
  await expect(payments.getByRole("button", { name: /Reintentar/ })).toBeVisible({ timeout: 20000 })
  await expect(payments.getByText("Se cayó", { exact: true })).toHaveCount(0)
  await expect(payments.getByText("Conectado", { exact: true })).toHaveCount(0)
})
