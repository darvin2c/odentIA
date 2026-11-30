import { expect, it } from "vitest"
import { versionLabel } from "./version"

it("dice el número del APK y, si llegó una por aire, de cuándo es", () => {
  const embedded = { isEmbeddedLaunch: true, createdAt: null, updateId: null }
  expect(versionLabel("2", embedded)).toBe("Versión 2")
  const label = versionLabel("2", {
    isEmbeddedLaunch: false,
    createdAt: new Date("2026-11-29T21:00:00Z"),
    updateId: "a1b2c3d4-0000-4000-8000-000000000000",
  })
  expect(label).toMatch(/^Versión 2 · actualizada el 29 .+ · a1b2c3$/)
})
