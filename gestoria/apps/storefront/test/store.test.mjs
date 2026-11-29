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
