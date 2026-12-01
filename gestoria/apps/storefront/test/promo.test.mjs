import assert from "node:assert/strict"
import test from "node:test"
import { isId, seenOf, sourceOf, withPost, withSeen } from "../src/lib/promo.ts"

const ID = "6f1c2f6e-8a56-4d0e-9d54-1b6b0a1a2c3d"
const OTHER = "0b9c7d4a-3f27-4c11-8f6e-2a5d7e9b1c40"

test("el origen sale de la página que enlazó, sin guardar nada más", () => {
  assert.equal(sourceOf("https://l.facebook.com/l.php?u=x"), "facebook")
  assert.equal(sourceOf("https://m.facebook.com/"), "facebook")
  assert.equal(sourceOf("https://l.instagram.com/?u=x"), "instagram")
  assert.equal(sourceOf("https://facebook.com.ejemplo.com/"), "other")
  assert.equal(sourceOf("https://www.google.com/"), "other")
  assert.equal(sourceOf(null), "other")
  assert.equal(sourceOf("no es una dirección"), "other")
})

test("una entrada por sesión: la promoción contada se recuerda sin repetirse", () => {
  const seen = withSeen(seenOf(withSeen([], ID)), OTHER)
  assert.deepEqual(seenOf(seen), [ID, OTHER])
  assert.deepEqual(seenOf(withSeen(seenOf(seen), ID)), [OTHER, ID])
  assert.deepEqual(seenOf("basura,otra"), [])
  assert.equal(seenOf(undefined).length, 0)
})

test("la publicación de la sesión se suma al carrito sin pisar la que ya trae", () => {
  assert.equal(isId(ID), true)
  assert.equal(isId("x"), false)
  assert.deepEqual(JSON.parse(withPost('{"lines":[]}', ID)), { lines: [], promotionPostId: ID })
  assert.deepEqual(JSON.parse(withPost(`{"promotionPostId":"${OTHER}"}`, ID)), {
    promotionPostId: OTHER,
  })
  assert.equal(withPost('{"lines":[]}', "no-es-un-id"), '{"lines":[]}')
  assert.equal(withPost("no es json", ID), "no es json")
  assert.equal(withPost("[1]", ID), "[1]")
})
