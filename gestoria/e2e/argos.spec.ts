import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, STORE_ID, surface, WEB, type Who } from "./environment"

/**
 * La pantalla de Argos en un navegador (ADR 0240), contra su servidor y su base de verdad:
 * - El Dueño la abre desde «Tus agentes», ve sus cuatro pestañas («Lo que hizo», «Lo que hará»,
 *   «Campañas» y «Reglas») y cambia el modo de una campaña con el formulario de las reglas: queda
 *   «En pausa».
 * - Ventas no tiene Argos en el menú y, si abre la dirección, la pantalla se lo dice sin mostrarla.
 * En escritorio y a 390 px, sin desborde. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const ARGOS = `${WEB}/s/${STORE_ID}/argos`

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

test("el Dueño ve las cuatro pestañas de Argos y pausa una campaña", async ({ page }) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${WEB}/s/${STORE_ID}/reports`)
  await page.getByRole("link", { name: "Argos", exact: true }).click()
  await expect(page).toHaveURL(ARGOS)
  await expect(page.getByRole("heading", { name: "Argos", level: 1 })).toBeVisible()
  const tabs = page.getByRole("tablist", { name: "Qué ver de Argos" })
  for (const name of ["Lo que hizo", "Lo que hará", "Campañas", "Reglas"])
    await expect(tabs.getByRole("tab", { name: new RegExp(`^${name}`) })).toBeVisible()
  await expect(page.getByText("Vendió con sus campañas")).toBeVisible()
  await noSideScroll(page)
  await shot(page, "argos-lo-que-hizo")

  await tabs.getByRole("tab", { name: /^Lo que hará/ }).click()
  await expect(page).toHaveURL(`${ARGOS}?view=planned`)
  await expect(page.getByText("Venta estimada", { exact: true })).toBeVisible()
  await shot(page, "argos-lo-que-hara")

  await tabs.getByRole("tab", { name: "Campañas" }).click()
  await expect(page.getByRole("columnheader", { name: "Conversaron con Sofi" })).toBeVisible()
  await page.getByRole("row", { name: /Cumpleaños/ }).click()
  const campaign = surface(page, "Campaña «Cumpleaños»")
  await expect(campaign).toBeVisible()
  await campaign.getByRole("button", { name: "Listo" }).click()
  await shot(page, "argos-campanas")

  await tabs.getByRole("tab", { name: "Reglas" }).click()
  await expect(page.getByRole("heading", { name: "Cuántos mensajes por clienta" })).toBeVisible()
  await expect(page.getByText(/presupuesto de Meta/i)).toHaveCount(0)
  await page.getByRole("button", { name: "Cambiar las reglas" }).click()
  const form = surface(page, "Cambiar las reglas")
  await form
    .getByRole("radiogroup", { name: "Cumpleaños" })
    .getByRole("radio", { name: "Pausar" })
    .click()
  await form.getByRole("button", { name: "Guardar" }).click()
  await expect(form).toBeHidden()
  const modes = page.getByRole("region", { name: "Cómo sale cada campaña" })
  await expect(modes.getByRole("listitem").filter({ hasText: "Cumpleaños" })).toContainText(
    "En pausa",
  )
  await shot(page, "argos-reglas")

  await page.setViewportSize(PHONE)
  for (const view of ["", "?view=planned", "?view=campaigns", "?view=rules"]) {
    await page.goto(`${ARGOS}${view}`)
    await expect(page.getByRole("tablist", { name: "Qué ver de Argos" })).toBeVisible()
    await noSideScroll(page)
  }
  await shot(page, "argos-reglas-telefono")
})

test("Ventas no ve Argos: ni en el menú ni abriendo su dirección", async ({ page }) => {
  await as("lucia")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${WEB}/s/${STORE_ID}/customers`)
  await expect(page.getByRole("heading", { name: "Clientes", level: 1 })).toBeVisible()
  await expect(page.getByRole("link", { name: "Argos", exact: true })).toHaveCount(0)
  await page.goto(ARGOS)
  await expect(page.getByText("Argos lo ven el Dueño y el Administrador")).toBeVisible()
  await expect(page.getByRole("tablist", { name: "Qué ver de Argos" })).toHaveCount(0)
  await expect(page.getByText("Vendió con sus campañas")).toHaveCount(0)
  await shot(page, "argos-ventas")
})
