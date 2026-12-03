import assert from "node:assert/strict"
import test from "node:test"
import { storeOf } from "../src/lib/store.ts"

test("el dominio identifica una sola tienda", () => {
  assert.equal(storeOf("calzados-rosa.gestoria24.com"), "calzados-rosa")
  for (const host of ["gestoria24.com", "rosa.gestoria24.com.ejemplo.com", "otra.rosa.gestoria24.com", "-rosa.gestoria24.com", "rosa--uno.gestoria24.com", "rosa.localhost"]) {
    assert.equal(storeOf(host), null)
  }
  assert.equal(storeOf("rosa.localhost", true), "rosa")
})

test("admin.gestoria24.com lleva a la administración del grupo con el pase; ninguna tienda se toca", async () => {
  const { adminDoorOf } = await import("../src/lib/store.ts")
  const door = new URL(adminDoorOf("admin.gestoria24.com") ?? "")
  assert.equal(`${door.origin}${door.pathname}`, "https://api.odentia32.com/api/auth/pase/ir")
  assert.equal(door.searchParams.get("desde"), "gestoria24.com")
  assert.equal(door.searchParams.get("next"), "https://admin.odentia32.com/")
  for (const host of ["calzados-rosa.gestoria24.com", "app.gestoria24.com", "admin.localhost", "admin.gestoria24.com.ejemplo.com"]) {
    assert.equal(adminDoorOf(host), null)
  }
})
