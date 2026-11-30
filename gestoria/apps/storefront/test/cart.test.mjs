import assert from "node:assert/strict"
import test from "node:test"
import {
  addLine,
  centsOf,
  changeVariant,
  freeDelivery,
  freeNoteOf,
  hoursText,
  orderPath,
  placePriceText,
  setQuantity,
  totalOf,
} from "../src/lib/cart.ts"

const lines = [
  { variantId: "a", quantity: 1 },
  { variantId: "b", quantity: 19 },
]

test("una variante no se repite y no pasa de 20", () => {
  assert.deepEqual(addLine(lines, { variantId: "b", quantity: 5 })[1], {
    variantId: "b",
    quantity: 20,
  })
  assert.equal(addLine(lines, { variantId: "c", quantity: 1 }).length, 3)
  assert.deepEqual(setQuantity(lines, "a", 0), [lines[1]])
})

test("cambiar a una variante que ya estaba junta las dos", () => {
  assert.deepEqual(changeVariant(lines, "a", "b"), [{ variantId: "b", quantity: 20 }])
  assert.deepEqual(changeVariant(lines, "a", "c")[0], { variantId: "c", quantity: 1 })
})

test("la barra del envío gratis sale de la cotización", () => {
  const quote = { subtotalCents: 7500, deliveryCents: 1000, totalCents: 8500, freeFromCents: 10000 }
  assert.deepEqual(freeDelivery(quote), { missingCents: 2500, ratio: 0.75 })
  assert.deepEqual(freeDelivery({ ...quote, deliveryCents: 0 }), { missingCents: 0, ratio: 1 })
  assert.equal(freeDelivery({ ...quote, freeFromCents: null }), null)
  assert.equal(freeDelivery(null), null)
})

test("montos, horarios y dirección del pedido", () => {
  assert.equal(centsOf("300,5", "PEN"), 30050)
  assert.equal(centsOf("0", "PEN"), null)
  assert.equal(centsOf("S/ 3", "PEN"), null)
  assert.equal(
    hoursText({ days: [1, 2, 3, 4, 5], opens: 540, closes: 1080 }),
    "lun a vie · 9:00 a 18:00",
  )
  const path = "/order/abcdefghijklmnopqrstuv"
  assert.equal(orderPath(`https://rosa.gestoria24.com${path}`), path)
  assert.equal(orderPath("https://otro.ejemplo.com/cobro"), null)
  assert.equal(orderPath(null), null)
})

test("el total sale solo de lo calculado por el servidor", () => {
  assert.equal(totalOf(null), null)
  assert.equal(totalOf({ subtotalCents: 15900, quote: null, order: null }), 15900)
  assert.equal(
    totalOf({
      subtotalCents: 15900,
      quote: { subtotalCents: 15900, deliveryCents: 1200, totalCents: 17100, freeFromCents: 20000 },
      order: null,
    }),
    17100,
  )
})

test("el envío gratis no se promete antes de elegir el lugar ni donde no cuenta", () => {
  const quote = (deliveryCents, freeFromCents, subtotalCents = 21900) => ({
    subtotalCents,
    deliveryCents,
    totalCents: subtotalCents + deliveryCents,
    freeFromCents,
  })
  // Sin lugar elegido: «gratis desde», sin decir que ya es gratis.
  assert.deepEqual(freeNoteOf(null, false, 15000), { kind: "from", fromCents: 15000 })
  // Elegido y cuenta: gratis.
  assert.deepEqual(freeNoteOf(quote(0, 15000), true, 15000), {
    kind: "missing",
    missingCents: 0,
    ratio: 1,
  })
  // Elegido y no cuenta (la zona no tiene envío gratis): nada, aunque la tienda lo dé en otras.
  assert.equal(freeNoteOf(quote(1000, null), true, 15000), null)
  // Elegido y falta: cuánto.
  assert.equal(freeNoteOf(quote(1000, 30000), true, 15000).missingCents, 8100)
})

test("cada distrito dice lo que pagaría con este carrito", () => {
  const m = (c) => `S/ ${c / 100}`
  assert.equal(placePriceText({ priceCents: 1000, cents: 0 }, m), "Gratis")
  assert.equal(placePriceText({ priceCents: 1000, cents: 1000 }, m), "S/ 10")
  assert.equal(
    placePriceText({ priceCents: 1000, cents: 1000, freeNotHere: true }, m),
    "S/ 10 · aquí no hay envío gratis",
  )
})
