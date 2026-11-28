import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID, WEB, type Who } from "./entorno"

/**
 * El pago contra entrega (lienzo de Pedidos, tablero 12), en un navegador contra su servidor y su
 * base de verdad, con la regla de la tienda de que el viaje que no se entregó lo paga la clienta:
 * - Lorena paga al recibir: «Anotar con cuánto paga» (S/ 300) deja el vuelto en «En la puerta» y
 *   «Entregado» trae «Recibí» lleno con eso, con su vuelto de S/ 71.
 * - Melissa no quiso recibirlo: «No se entregó · No quiso recibirlo» dice antes de confirmar lo que
 *   pasa y el cargo del viaje (S/ 10); queda en su saldo y «Perdonar el cargo», con su motivo, lo
 *   deja de cobrar sin borrarlo.
 * - Jhon cierra su día en Caja con S/ 10 menos: «Recibir la plata de Jhon» pide el motivo de la
 *   diferencia y lo que trajo de vuelta queda en la tienda.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1366, height: 860 }
const PHONE = { width: 390, height: 844 }
const BASE = `/tiendas/${STORE_ID}`
const API = `http://127.0.0.1:${API_PORT}/api/tiendas/${STORE_ID}`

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

async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

async function call(method: string, path: string, body?: unknown) {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      origin: WEB,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

/** El día de hoy en Lima, la hora de las tiendas del recorrido. */
function todayInLima() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date())
}

/** La regla de la tienda: acepta pago al recibir y el viaje que no se entregó lo paga la clienta. */
const POLICY = {
  enabled: true,
  maxCents: null,
  advance: "nada",
  onlyReturning: false,
  places: [],
}

test.describe.configure({ mode: "serial" })
test.use({ locale: "es-PE", timezoneId: "America/Lima" })

const ids = { efectivo: "", reparto: "", variant: "" }
const orders = { lorena: {} as Json, melissa: {} as Json, yesenia: {} as Json }

test.beforeAll(async () => {
  await as("rosa")
  ids.efectivo = (
    await call("POST", "/medios-de-pago", {
      name: "Efectivo en la puerta",
      typeCode: "10",
      collection: "al_recibir",
    })
  ).method.id
  ids.reparto = (
    await call("POST", "/formas-de-entrega", {
      name: "Reparto de la puerta",
      type: "DeliveryModeOwnFleet",
      cost: "fijo",
      priceCents: 1000,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await call("POST", "/productos", {
      name: "Botín de la puerta",
      listPriceCents: 21900,
      options: [{ name: "Talla", values: ["37"] }],
    })
  ).product.id as string
  ids.variant = (await call("GET", `/productos/${product}`)).product.variants[0].id
  await call("POST", `/variantes/${ids.variant}/movimientos`, { kind: "entrada", quantity: 6 })
  await call("PUT", "/cobros/al-recibir", { ...POLICY, failedTrip: "clienta" })
  const order = async (customerName: string, courier: string) => {
    const made = (
      await call("POST", "/pedidos", {
        customerName,
        customerPhone: "+51 912 345 155",
        channel: "whatsapp",
        address: "Av. Primavera 490, Ate",
        lines: [{ variantId: ids.variant, quantity: 1 }],
        deliveryMethodId: ids.reparto,
        paymentMethodId: ids.efectivo,
        deliverOn: todayInLima(),
      })
    ).order as Json
    await call("POST", `/pedidos/${made.id}/repartidor`, { courier: { name: courier } })
    return made
  }
  // S/ 219 + S/ 10 de envío = S/ 229, en efectivo en la puerta.
  orders.lorena = await order("Lorena Puerta", "Kevin")
  orders.melissa = await order("Melissa Puerta", "Jhon")
  await call("POST", `/pedidos/${orders.melissa.id}/salio`, {})
  // Yesenia le pagó a Jhon S/ 229 en efectivo: es lo que Jhon entrega en Caja.
  orders.yesenia = await order("Yesenia Puerta", "Jhon")
  await call("POST", `/pedidos/${orders.yesenia.id}/salio`, {})
  await call("POST", `/pedidos/${orders.yesenia.id}/entregado`, {
    collectedCents: 22900,
    methodId: ids.efectivo,
  })
})

test.afterAll(async () => {
  await as("rosa")
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  for (const o of [orders.lorena, orders.melissa])
    await fetch(`${API}/pedidos/${o.id}/anular`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        origin: WEB,
        "content-type": "application/json",
      },
      body: JSON.stringify({ reason: "Fin del recorrido" }),
    })
  await call("PUT", "/cobros/al-recibir", { ...POLICY, failedTrip: "primera_tienda" })
  await call("PATCH", `/medios-de-pago/${ids.efectivo}`, { isActive: false })
  await call("PATCH", `/formas-de-entrega/${ids.reparto}`, { isActive: false })
})

test("Lorena: con cuánto paga deja el vuelto y «Entregado» trae «Recibí» lleno con eso", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/pedidos?pedido=${orders.lorena.id}`)
  const drawer = page.getByRole("dialog", { name: `Lorena Puerta · ${orders.lorena.number}` })
  const door = drawer.getByRole("region", { name: "En la puerta" })
  await expect(door.getByText("Kevin cobra")).toBeVisible()
  await expect(door.getByText("S/ 229")).toBeVisible()
  await door.getByRole("button", { name: "Anotar con cuánto paga" }).click()
  await drawer.getByLabel("Lorena paga con").fill("300")
  await expect(drawer.getByText(/Lleva vuelto de S\/\s71/)).toBeVisible()
  await drawer.getByRole("button", { name: "Guardar" }).click()
  await expect(page.getByText(/Anotado: lleva vuelto de S\/\s71/)).toBeVisible()
  expect((await call("GET", `/pedidos/${orders.lorena.id}`)).order.change).toMatchObject({
    paysWithCents: 30000,
    changeCents: 7100,
  })

  // Sale con Kevin; en la puerta, «Recibí» viene con los S/ 300 que dijo y su vuelto.
  await call("POST", `/pedidos/${orders.lorena.id}/salio`, {})
  await page.goto(`${BASE}/pedidos?pedido=${orders.lorena.id}`)
  await expect(
    drawer.getByRole("region", { name: "En la puerta" }).getByText("Lleva vuelto de"),
  ).toBeVisible()
  await noSideScroll(page)
  await shot(page, "puerta-lorena-vuelto-escritorio")
  await page.goto(`${BASE}/pedidos?pedido=${orders.lorena.id}&hacer=entregado`)
  await expect(drawer.getByLabel("Recibí (opcional)")).toHaveValue("300")
  await expect(drawer.getByText(/Su vuelto: S\/\s71/)).toBeVisible()
  await shot(page, "puerta-lorena-entregado-escritorio")
  await drawer.getByRole("button", { name: "Cobré S/ 229 y entregué" }).click()
  await expect(drawer).toHaveCount(0)
  const done = (await call("GET", `/pedidos/${orders.lorena.id}`)).order
  expect(done.state).toBe("entregado")
  expect((done.events as Json[]).findLast((e) => e.action === "entregado")?.detail).toMatchObject({
    pagoCon: 30000,
    vuelto: 7100,
  })
})

test("Melissa no quiso recibirlo: el viaje va a su saldo y «Perdonar el cargo» lo deja de cobrar", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/pedidos?pedido=${orders.melissa.id}&hacer=no_entregado`)
  const drawer = page.getByRole("dialog", { name: `Melissa Puerta · ${orders.melissa.number}` })
  await drawer.getByRole("radio", { name: "No quiso recibirlo" }).click()
  // Antes de confirmar: dónde queda el producto, el viaje y lo que dirá Sofi.
  await expect(drawer.getByText("Vuelve a la tienda con Jhon")).toBeVisible()
  await expect(drawer.getByText(/S\/\s10 a su saldo/)).toBeVisible()
  await drawer.getByLabel("Lo que dijo Melissa (opcional)").fill("Ya no lo necesito")
  await expect(drawer.getByRole("checkbox", { name: "Que Sofi le avise" })).toBeChecked()
  await expect(drawer.getByText(/Melissa, Jhon no pudo dejarte tu pedido/)).toBeVisible()
  await noSideScroll(page)
  await shot(page, "puerta-melissa-no-quiso-escritorio")
  await drawer.getByRole("button", { name: "Vuelve a la tienda", exact: true }).click()
  await expect(page.getByText("No se entregó: vuelve a la tienda")).toBeVisible()
  const back = (await call("GET", `/pedidos/${orders.melissa.id}`)).order
  expect(back.step).toBe("vuelve")
  expect(back.balance).toMatchObject({ chargesCents: 1000, dueCents: 23900 })

  // En el cajón: qué pasó, lo que dijo, el viaje; y en el saldo, «Perdonar el cargo».
  await page.goto(`${BASE}/pedidos?pedido=${orders.melissa.id}`)
  const missed = drawer.getByRole("region", { name: "No se entregó" })
  await expect(missed.getByText("No se entregó: no quiso recibirlo")).toBeVisible()
  await expect(missed.getByText("Melissa dijo: «Ya no lo necesito»")).toBeVisible()
  await expect(missed.getByText(/S\/\s10 a su saldo/)).toBeVisible()
  await shot(page, "puerta-melissa-cajon-escritorio")
  await drawer.getByRole("button", { name: "Perdonar el cargo" }).click()
  await drawer.getByRole("button", { name: "Perdonar S/ 10" }).click()
  await expect(drawer.getByText("Escribe por qué lo perdonas: queda en su historia")).toBeVisible()
  await drawer.getByLabel("¿Por qué lo perdonas?").fill("La dirección la anotamos mal")
  await drawer.getByRole("button", { name: "Perdonar S/ 10" }).click()
  await expect(page.getByText(/Perdonado: el viaje de S\/\s10 ya no se cobra/)).toBeVisible()
  const waived = (await call("GET", `/pedidos/${orders.melissa.id}`)).order
  expect(waived.balance).toMatchObject({ chargesCents: 0, dueCents: 22900 })
  expect(waived.charges[0].waived).toMatchObject({ reason: "La dirección la anotamos mal" })
  await page.goto(`${BASE}/pedidos?pedido=${orders.melissa.id}`)
  await expect(drawer.getByText("Perdonado", { exact: true })).toBeVisible()
  await expect(drawer.getByText(/«La dirección la anotamos mal»/)).toBeVisible()
})

test("Jhon cierra su día con S/ 10 menos: Caja pide el motivo y lo que trae de vuelta queda en la tienda", async ({
  browser,
}) => {
  await as("rosa")
  const context = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    hasTouch: true,
    locale: "es-PE",
    timezoneId: "America/Lima",
    reducedMotion: "reduce",
  })
  const page = await context.newPage()
  await page.goto(`${WEB}${BASE}/caja`)
  const jhon = page.getByRole("listitem").filter({ hasText: /^Jhon · te entrega/ })
  await jhon.getByRole("button", { name: /^Recibir S\// }).tap()
  const drawer = page.getByRole("dialog", { name: "Recibir la plata de Jhon" })
  await expect(drawer.getByText("Tendría que entregar a Caja")).toBeVisible()
  await expect(drawer.getByText(/Melissa \(no quiso recibirlo\)/)).toBeVisible()
  const expected = (await call("GET", "/caja")).toReceive.find((g: Json) => g.name === "Jhon")
    .cents as number
  await drawer.getByLabel("Contaste").fill(String((expected - 1000) / 100))
  await expect(drawer.getByText(/Faltan S\/\s10 frente a lo que cobró en efectivo\./)).toBeVisible()
  await drawer.getByRole("radio", { name: "Dio vuelto de más" }).click()
  await noSideScroll(page)
  await shot(page, "puerta-caja-jhon-diferencia-telefono")
  await drawer.getByRole("button", { name: /^Recibí S\/.* · faltan S\/\s10$/ }).tap()
  await expect(page.getByText(/^Quedó en Caja: S\/.* de Jhon\.$/)).toBeVisible()
  // A su nombre, con su motivo, y con lo que trajo de vuelta (otros recorridos también usan a Jhon).
  const received = (await call("GET", "/caja")).received as Json[]
  expect(
    received.some(
      (r) =>
        r.courierName === "Jhon" &&
        r.differenceCents === -1000 &&
        r.note === "Dio vuelto de más" &&
        (r.returned as Json[]).some((x) => x.customerName === "Melissa Puerta"),
    ),
  ).toBe(true)
  expect((await call("GET", `/pedidos/${orders.melissa.id}`)).order.step).toBe("en_tienda")
  await context.close()
})
