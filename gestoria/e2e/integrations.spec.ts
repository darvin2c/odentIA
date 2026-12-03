import { expect, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID } from "./environment"

const BASE = `/s/${STORE_ID}/settings`
const MP = `${BASE}/integrations/mercado-pago`
const CULQI = `${BASE}/integrations/culqi`
test.describe.configure({ mode: "serial" })
test("lo conectado arriba, «Agregar conexión» con lo demás, «Cambiar a esta» y Cobros que lleva aquí", async ({
  page,
}) => {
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
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways\/niubiz$/, (route) =>
    route.fulfill({ json: { available: true, methods: [], connection: null, trial: null } }),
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
  // Instagram y Messenger de la tienda: Messenger se cayó porque cambió la contraseña de Facebook.
  const permissions = {
    facebookPublish: false,
    instagramPublish: false,
    facebookInsights: false,
    instagramInsights: false,
    ads: false,
    adAccountId: null,
  }
  await page.route(/\/api\/stores\/[^/]+\/social-channels$/, (route) =>
    route.fulfill({
      json: {
        buttons: { instagram: true, messenger: true, messengerPublish: false },
        lines: [
          {
            channel: "messenger",
            name: "Calzados Rosa",
            accountId: "100200300",
            via: "facebook",
            connectedWith: "button",
            connectedAt: "2026-11-20T15:00:00.000Z",
            connectedByName: "Rosa",
            verified: false,
            lost: { at: "2026-12-01T16:21:00.000Z", reason: "password_changed" },
            permissions,
          },
        ],
      },
    }),
  )
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    // Lienzo «Cobros sin país», tablero 05: arriba solo lo conectado; lo demás, en «Agregar conexión».
    for (const [gateway, label, action] of [
      [null, null, null],
      [mp({ trialPaid: false }), "Falta un paso", "Terminar"],
      [mp(), "Modo prueba", "Ver"],
      [mp({ mode: "live" }), "Conectado", "Ver"],
      [mp({ state: "vencida", mode: "live" }), "Se cayó", "Reconectar"],
    ] as const) {
      current = gateway
        ? { inUse: "mercadopago", gateways: [gateway] }
        : { inUse: null, gateways: [] }
      await page.goto(`${BASE}/integrations`)
      await expect(page.getByRole("heading", { name: "Integraciones", level: 1 })).toBeVisible()
      // Sin cuadros vacíos ni dos listas de pasarelas.
      await expect(page.getByText("Cobras en línea con")).toHaveCount(0)
      await expect(page.getByText("Otras pasarelas")).toHaveCount(0)
      await expect(page.getByText("Conectado · 0")).toHaveCount(0)
      // Lienzo «Conectar WhatsApp, Instagram y Messenger», tablero 03: las tres filas siempre.
      const chats = page.getByRole("region", { name: "Tus chats con clientas" })
      for (const channel of ["WhatsApp", "Instagram", "Messenger"])
        await expect(chats.getByRole("heading", { name: channel, exact: true })).toBeVisible()
      await expect(chats.getByText("Se cayó", { exact: true })).toBeVisible()
      await expect(
        chats.getByRole("link", { name: "Volver a conectar Messenger" }),
      ).toHaveAttribute("href", `${BASE}/integrations/messenger`)
      if (gateway && label && action) {
        const connected = page.getByRole("region", { name: "Para cobrar en línea" })
        const row = connected
          .getByRole("listitem")
          .filter({ has: page.getByRole("heading", { name: "Mercado Pago", exact: true }) })
        await expect(row.getByText(label, { exact: true })).toBeVisible()
        const link = row.getByRole("link", { name: `${action} Mercado Pago` })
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
      // «Agregar conexión» trae las pasarelas que faltan, cada una con dónde cobra.
      await page.goto(`${BASE}/integrations?connect=gateway`)
      // Desde Cobros se abren solo las pasarelas, con su título.
      const add = page.getByRole("dialog", {
        name: gateway ? "Cambiar de pasarela" : "Elige tu pasarela",
      })
      await expect(add.getByText("Para conversar con tus clientas")).toHaveCount(0)
      const gateways = add.getByRole("region", { name: "Para cobrar en línea" })
      const verb = gateway ? "Cambiar a esta" : "Conectar"
      await expect(gateways.getByRole("link", { name: `${verb} Culqi` })).toHaveAttribute(
        "href",
        CULQI,
      )
      await expect(gateways.getByRole("link", { name: `${verb} Izipay` })).toHaveAttribute(
        "href",
        `${BASE}/integrations/izipay`,
      )
      await expect(gateways.getByRole("link", { name: `${verb} Niubiz` })).toHaveAttribute(
        "href",
        `${BASE}/integrations/niubiz`,
      )
      await expect(gateways.getByText("Cobra en Perú.").first()).toBeVisible()
      if (gateway) {
        await expect(gateways.getByText(/Ya cobras con Mercado Pago/)).toBeVisible()
        await expect(gateways.getByText("Mercado Pago", { exact: true })).toHaveCount(0)
      } else
        await expect(gateways.getByRole("link", { name: "Conectar Mercado Pago" })).toHaveAttribute(
          "href",
          MP,
        )
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
    }
    // Dos conectadas de verdad: se ve la que cobra; la otra, en «Agregar conexión», con
    // «Cambiar a esta», que pide confirmar.
    current = {
      inUse: "mercadopago",
      gateways: [
        mp({ mode: "live" }),
        mp({ provider: "culqi", mode: "live", account: null, inUse: false }),
      ],
    }
    await page.goto(`${BASE}/integrations`)
    await expect(
      page
        .getByRole("region", { name: "Para cobrar en línea" })
        .getByRole("heading", { name: "Culqi", exact: true }),
    ).toHaveCount(0)
    await page.goto(`${BASE}/integrations?connect=gateway`)
    await page
      .getByRole("dialog", { name: "Cambiar de pasarela" })
      .getByRole("button", { name: "Cambiar a esta Culqi" })
      .click()
    await expect(page.getByText("¿Cobrar con Culqi?")).toBeVisible()
    await expect(page.getByText(/Dejas de cobrar con Mercado Pago y pasas a Culqi/)).toBeVisible()
    await page.getByRole("button", { name: "Cancelar" }).click()
    await page.goto(`${BASE}/payment-methods`)
    await expect(page.getByRole("link", { name: "Cambiar de pasarela" })).toHaveAttribute(
      "href",
      `${BASE}/integrations?connect=gateway`,
    )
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
    ["social-channels", "GET"],
    ["meta-app", "GET"],
    ["social-channels/instagram/login", "POST"],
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
    "integrations/instagram",
    "integrations/messenger",
    "integrations/instagram/own-app",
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
  await expect(page.getByRole("button", { name: /Reintentar/ }).first()).toBeVisible({
    timeout: 20000,
  })
  await expect(page.getByText("Se cayó", { exact: true })).toHaveCount(0)
})
