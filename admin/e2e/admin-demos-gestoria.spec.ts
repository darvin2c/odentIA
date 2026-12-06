import { randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { saasAccount } from "@odentia/db/schema/admin-accounts"
import { adminSessionVerification, adminStaff, twoFactor } from "@odentia/db/schema/admin-core"
import { saasDemo } from "@odentia/db/schema/admin-demos"
import { session } from "@odentia/db/schema/auth"
import type { Page } from "@playwright/test"
import { desc, eq } from "drizzle-orm"
import { signMessage } from "../../shared/packages/contract/src/signing"
import { hostUrl } from "../../clinics/e2e/env"
import { expect, test } from "../../clinics/e2e/fixtures"
import { gotoHydrated } from "../../clinics/e2e/hydration"

/**
 * La demo de una tienda de gestorIA, desde la administración (ADR 0254), en un navegador: en
 * Demos se elige gestorIA y «Ropa» (sin tamaño ni historia), se crea y el cajón sigue el avance
 * que gestorIA avisa. gestorIA es el de mentira del arnés (`clinics/e2e/gestoria-stub.ts`: responde
 * «hecho» a `demo.build` y `demo.delete`); sus avisos `demo.progress` los manda este recorrido
 * firmados con el secreto del par, como los mandaría la app. Al final se borra con el nombre
 * escrito. Capturas en escritorio y a 390 px, en `clinics/e2e/capturas/admin/`.
 */

const SHOTS = resolve("capturas", "admin")

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`) })
}

/** Sin desplazamiento de lado: lo que se ve cabe en el ancho de la pantalla. */
async function noSideScroll(page: Page) {
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )
  expect(fits, "la página no se desborda a lo ancho").toBe(true)
}

const DESKTOP = { width: 1366, height: 860 }
const PHONE = { width: 390, height: 844 }

/** El aviso `demo.progress` de gestorIA, firmado (Standard Webhooks) con el secreto del par. */
async function progress(
  page: Page,
  account: string,
  data: { status: "building" | "ready"; step: string | null; done: number; total: number },
) {
  const body = JSON.stringify({
    type: "demo.progress",
    timestamp: new Date().toISOString(),
    data: { account, message: null, ...data },
  })
  const headers = signMessage({
    secret: process.env.E2E_GESTORIA_SECRET ?? "",
    id: `msg_${randomUUID()}`,
    body,
  })
  // Desde el navegador: Node no resuelve los subdominios de `.localhost` del arnés, Chrome sí. La
  // página es del mismo origen que la cuenta en el dominio de gestorIA, así que no hay CORS de por medio.
  const origin = `https://account.${process.env.E2E_GESTORIA_DOMAIN}:${process.env.E2E_PORT}`
  const sender = await page.context().newPage()
  try {
    await sender.goto(`${origin}/`)
    const result = await sender.evaluate(
      async ({ url, headers, payload }) => {
        const response = await fetch(url, { method: "POST", headers, body: payload })
        return { status: response.status, text: await response.text() }
      },
      {
        url: `${origin}/api/contract/events`,
        headers: { ...headers, "content-type": "application/json" },
        payload: body,
      },
    )
    expect(result.status, result.text).toBe(200)
  } finally {
    await sender.close()
  }
}

test("la administración crea la demo de una tienda de gestorIA, ve su avance y la borra", async ({
  owner,
  fixtureDb,
}) => {
  test.skip(
    !process.env.E2E_GESTORIA_URL || !process.env.E2E_GESTORIA_DOMAIN,
    "Sin el gestorIA de mentira ni su dominio en el arnés",
  )
  const { page, user } = owner

  // La persona es personal de odentIA con su segundo factor verificado en esta sesión.
  const [current] = await fixtureDb
    .select({ id: session.id })
    .from(session)
    .where(eq(session.userId, user.id))
    .orderBy(desc(session.createdAt))
    .limit(1)
  const factorId = randomUUID()
  await fixtureDb.insert(adminStaff).values({ userId: user.id, role: "admin" })
  await fixtureDb
    .insert(twoFactor)
    .values({ id: factorId, userId: user.id, secret: "e2e", backupCodes: "[]", verified: true })
  await fixtureDb.insert(adminSessionVerification).values({
    userId: user.id,
    sessionId: current!.id,
    factorId,
    method: "totp",
    expiresAt: new Date(Date.now() + 86_400_000),
  })

  // --- Crear demo: gestorIA y «Ropa», sin tamaño ni historia ---------------------------------
  await page.setViewportSize(DESKTOP)
  await gotoHydrated(page, hostUrl("admin", "/demos"))
  await page.getByRole("button", { name: "Crear demo" }).first().click()
  await expect(page.getByRole("heading", { name: "Crear demo" })).toBeVisible()
  await page
    .getByRole("radiogroup", { name: "Producto" })
    .getByRole("radio", { name: /gestorIA/ })
    .check()
  const kinds = page.getByRole("radiogroup", { name: "Tipo de tienda" })
  await expect(kinds.getByRole("radio")).toHaveCount(3)
  await kinds.getByRole("radio", { name: /Ropa/ }).check()
  // Una tienda no tiene tamaño ni historia.
  await expect(page.getByRole("radiogroup", { name: "Tamaño" })).toHaveCount(0)
  await expect(page.getByText("Tamaño", { exact: true })).toHaveCount(0)
  await expect(page.getByText("Historia", { exact: true })).toHaveCount(0)
  const name = await page.getByLabel("Nombre", { exact: true }).inputValue()
  expect(name.length).toBeGreaterThanOrEqual(3)
  await expect(page.getByLabel("La presenta")).toContainText("(tú)")
  await noSideScroll(page)
  await shot(page, "demo-tienda-crear-escritorio")

  await page.setViewportSize(PHONE)
  await expect(page.getByRole("heading", { name: "Crear demo" })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "demo-tienda-crear-telefono")
  await page.setViewportSize(DESKTOP)

  await page.getByRole("button", { name: "Crear demo" }).last().click()

  // --- El avance: el cajón aparece con los pasos de una tienda -----------------------------
  await expect(page.getByText("Puedes cerrar esto y seguir.")).toBeVisible()
  await expect(page.getByRole("heading", { name: `Creando ${name}` })).toBeVisible()
  await expect(page.getByText("El catálogo", { exact: true })).toBeVisible()
  await expect(page.getByText("Clientas y pedidos", { exact: true })).toBeVisible()

  // La cuenta de la demo: su `external_ref` es lo que gestorIA llama «account» en sus avisos.
  const [demo] = await fixtureDb
    .select({ ref: saasAccount.externalRef })
    .from(saasDemo)
    .innerJoin(saasAccount, eq(saasAccount.id, saasDemo.accountId))
    .where(eq(saasDemo.name, name))
  expect(demo?.ref, "la demo tiene su cuenta").toBeTruthy()
  const account = demo!.ref!

  // gestorIA avisa que va por el catálogo: el cajón lo refleja (la lista se pone al día cada 3 s).
  await progress(page, account, { status: "building", step: "catalog", done: 1, total: 6 })
  await expect(page.getByText("Paso 2 de 6")).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole("progressbar", { name: "Avance" })).toHaveAttribute(
    "aria-valuenow",
    "17",
  )
  await shot(page, "demo-tienda-avance-escritorio")

  // Y que terminó: el cajón da paso a la demo misma, con su receta y «Abrir la demo».
  await progress(page, account, { status: "ready", step: null, done: 6, total: 6 })
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText("Ropa · Perú").first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Abrir la demo" }).first()).toBeEnabled()
  // A 390 px se recarga la página (la demo sigue abierta por su dirección): como la abriría quien
  // entra desde el teléfono, no una ventana que se encoge con el menú abierto.
  await page.setViewportSize(PHONE)
  await page.reload()
  await expect(page.getByText("Demo de Ropa · Perú")).toBeVisible()
  await noSideScroll(page)
  await shot(page, "demo-tienda-lista-telefono")
  await page.setViewportSize(DESKTOP)

  // En la lista dice con qué se armó y que está al día.
  await page.getByRole("button", { name: "Cerrar" }).last().click()
  const row = page.getByRole("listitem").filter({ hasText: name })
  await expect(row).toContainText("Ropa · Perú · al día")
  await expect(row.getByRole("button", { name: "Abrir la demo" })).toBeVisible()

  // --- Borrar la demo, con el nombre escrito ------------------------------------------------
  await row.getByRole("button", { name: "Ver", exact: true }).click()
  await page.getByRole("button", { name: "Borrar demo" }).click()
  await page.getByLabel("Escribe el nombre para confirmar").fill(name)
  await page.getByRole("button", { name: "Borrar demo" }).last().click()
  // La API se lo entrega a gestorIA al momento (o el trabajador, después): la lista se vuelve a
  // leer hasta que ya no está.
  await expect(async () => {
    await page.reload()
    await expect(page.getByRole("heading", { level: 1, name: "Demos" })).toBeVisible()
    await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveCount(0, {
      timeout: 3_000,
    })
  }).toPass({ timeout: 45_000 })

  // Lo que recibió gestorIA: armar y borrar.
  const received = (await (await fetch(`${process.env.E2E_GESTORIA_URL}/__pedidos`)).json()) as {
    type: string
  }[]
  expect(received.map((one) => one.type)).toEqual(
    expect.arrayContaining(["demo.build", "demo.delete"]),
  )
})
