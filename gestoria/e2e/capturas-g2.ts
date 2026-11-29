/**
 * Capturas de gestorIA Reparto (PR G, fase 2) sobre `demo-reparto.ts`: Hoy, Cobrar con vuelto, No se
 * entregó, Recoger, Mi plata hoy y el perfil, a 390 (táctil), Hoy a 1440 y Despachos con la parada de
 * Kevin. Solo local: no se sube. Uso: `npx tsx capturas-g2.ts`.
 */
import { mkdirSync } from "node:fs"
import { type Browser, chromium, type Page } from "@playwright/test"

const BASE = Number(process.env.GESTORIA_E2E_PUERTO || 4760)
const ACCOUNT = `http://127.0.0.1:${BASE + 1}`
const WEB = `http://127.0.0.1:${BASE + 2}`
const REPARTO = `http://127.0.0.1:${BASE + 4}`
const STORE = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2401"
const OUT = "C:/projects/odentIA/.claude/capturas/pedidos-despachos-g"
const problems: string[] = []
mkdirSync(OUT, { recursive: true })

async function as(who: string) {
  await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
}
async function shot(page: Page, name: string, full = false) {
  await page.waitForTimeout(500)
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )
  if (!fits) problems.push(`${name}: se desborda a lo ancho`)
  // Lo táctil que mide menos de 44 px de alto (botones, enlaces, interruptores y filas que se tocan).
  const small = await page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        "button, a[href], [role=switch], [role=radio], input:not([type=hidden]), label",
      ),
    ]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.height < 44 &&
          getComputedStyle(el).visibility !== "hidden"
        )
      })
      .map(
        (el) =>
          `${el.tagName.toLowerCase()} «${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}» ${Math.round(el.getBoundingClientRect().height)}px`,
      ),
  )
  if (small.length) problems.push(`${name}: menos de 44 px → ${small.join("; ")}`)
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full })
  console.log(`captura ${name}`)
}
async function open(browser: Browser, wide: boolean) {
  const context = await browser.newContext(
    wide
      ? { viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" }
      : {
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
          deviceScaleFactor: 2,
          reducedMotion: "reduce",
        },
  )
  return context.newPage()
}
const card = (page: Page, text: string) => page.getByRole("listitem").filter({ hasText: text })

const browser = await chromium.launch()
try {
  await as("kevin")
  const wide = await open(browser, true)
  await wide.goto(`${REPARTO}/`)
  await wide.getByText("Calzados Rosa").first().waitFor()
  await shot(wide, "2x-hoy-kevin-1440")
  await wide.context().close()

  const page = await open(browser, false)
  await page.goto(`${REPARTO}/`)
  await page.getByText("Calzados Rosa").first().waitFor()
  await page
    .getByRole("button", { name: /^Calzados Rosa ·/ })
    .click()
    .catch(() => undefined)
  await shot(page, "2x-hoy-kevin-390", true)

  // Cobrar con vuelto.
  await card(page, "Ana T.").getByRole("button", { name: "Cobrar y entregar" }).click()
  await page.getByText("Efectivo", { exact: true }).click()
  await page.getByLabel("¿Cuánto te dio?").fill("200")
  await shot(page, "2x-cobrar-vuelto-kevin-390", true)

  // No se entregó.
  await page.getByRole("button", { name: "No se entregó", exact: true }).click()
  await shot(page, "2x-no-se-entrego-kevin-390", true)
  await page.goto(`${REPARTO}/`)
  await page.getByText("Calzados Rosa").first().waitFor()

  // Recoger.
  await card(page, "Kiara S.").getByRole("button", { name: "Recoger" }).click()
  await shot(page, "2x-recoger-kevin-390", true)
  await page.goto(`${REPARTO}/`)
  await page.getByText("Calzados Rosa").first().waitFor()

  // Mi plata hoy.
  await page.getByRole("button", { name: /Mi plata hoy/ }).click()
  await shot(page, "2x-mi-plata-kevin-390", true)

  // El demo no trae claves VAPID: la clave y el push del navegador son de mentira (como en
  // `avisos-al-celular.spec.ts`), para ver la tarjeta.
  await page
    .context()
    .route("**/api/courier/push/key", (route) =>
      route.fulfill({ json: { publicKey: `B${"A".repeat(86)}` } }),
    )
  await page.context().addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "default" })
    const proto = PushManager.prototype as unknown as Record<string, unknown>
    proto.getSubscription = async () => null
  })
  await page.goto(`${REPARTO}/perfil`)
  await page.getByText("Avisos en este celular").waitFor()
  await shot(page, "2x-perfil-avisos-kevin-390", true)
  await page.context().close()

  // La tienda: Despachos con la parada de Kevin.
  await as("rosa")
  const rosa = await open(browser, true)
  await rosa.goto(`${WEB}/s/${STORE}/dispatch`)
  await rosa.getByText("Kevin").first().waitFor({ timeout: 20_000 })
  await shot(rosa, "2x-despachos-kevin-1440")
  await rosa.context().close()
} finally {
  await browser.close()
}
console.log(problems.length ? `Problemas:\n- ${problems.join("\n- ")}` : "Sin problemas")
