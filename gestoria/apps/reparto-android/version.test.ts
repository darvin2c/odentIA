import { expect, it } from "vitest"
import { APP_VERSION, updateStatus, versionLabel, versionOf } from "./version"

const when = new Date("2026-12-01T17:00:00Z")

it("la versión se escribe mayor.menor.fix", () => {
  expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
})

it("dice el número y, si llegó por aire, el día", () => {
  expect(versionLabel({ isEmbeddedLaunch: true, createdAt: null }, "2.1.0")).toBe("Versión 2.1.0")
  expect(versionLabel({ isEmbeddedLaunch: false, createdAt: when }, "2.1.1")).toMatch(
    /^Versión 2\.1\.1 · 1 .+$/,
  )
})

it("lee el número publicado del manifiesto", () => {
  expect(versionOf({ extra: { courierVersion: "2.1.1" } })).toBe("2.1.1")
  expect(versionOf({ extra: {} })).toBeNull()
  expect(versionOf(undefined)).toBeNull()
})

it("dice en qué va la última actualización", () => {
  const idle = {
    checking: false,
    downloading: false,
    ready: null,
    available: null,
    checked: false,
    failed: false,
  }
  const found = { version: "2.1.1", createdAt: when }
  expect(updateStatus({ ...idle, checked: true }).step).toBe("current")
  expect(updateStatus(idle).step).toBe("unknown")
  expect(updateStatus({ ...idle, checked: true, failed: true }).step).toBe("unknown")
  expect(updateStatus({ ...idle, checking: true }).step).toBe("checking")
  expect(updateStatus({ ...idle, downloading: true, available: found }).latest).toContain("2.1.1")
  const ready = updateStatus({ ...idle, ready: found, checking: true })
  expect(ready.step).toBe("ready")
  expect(ready.latest).toContain("2.1.1")
})
