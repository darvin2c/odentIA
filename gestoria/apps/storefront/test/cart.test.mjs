import assert from "node:assert/strict"
import test from "node:test"
import {
  addLine,
  centsOf,
  changeVariant,
  freeDelivery,
  hoursText,
  orderPath,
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
  assert.equal(hoursText({ days: [1, 2, 3, 4, 5], opens: 540, closes: 1080 }), "lun a vie · 9:00 a 18:00")
  const path = "/order/abcdefghijklmnopqrstuv"
  assert.equal(orderPath(`https://rosa.gestoria24.com${path}`), path)
  assert.equal(orderPath("https://otro.ejemplo.com/cobro"), null)
  assert.equal(orderPath(null), null)
})

test("el total sale solo de lo calculado por el servidor", () => {
  assert.equal(totalOf(null), null)
  assert.equal(
    totalOf({ subtotalCents: 15900, quote: null, order: null }),
    15900,
  )
  assert.equal(
    totalOf({
      subtotalCents: 15900,
      quote: { subtotalCents: 15900, deliveryCents: 1200, totalCents: 17100, freeFromCents: 20000 },
      order: null,
    }),
    17100,
  )
})
