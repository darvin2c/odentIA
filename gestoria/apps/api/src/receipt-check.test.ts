import { describe, expect, it } from "vitest"
import {
  checkedOf,
  differencesOf,
  parseRead,
  receiptReaderOf,
  toHolderOf,
} from "./receipt-check.js"
import { scriptedModel } from "./sofi/model.js"

describe("leer la captura a ciegas", () => {
  it("manda solo la imagen y la pregunta, sin lo anotado", async () => {
    const model = scriptedModel([
      () => ({
        content: '{"es_pago": true, "monto": 99, "fecha": "2026-11-23", "destinatario": "Rosa Q."}',
      }),
    ])
    const read = await receiptReaderOf(model).read({
      type: "image/png",
      bytes: new Uint8Array([1, 2, 3]),
    })
    expect(read).toMatchObject({
      isPayment: true,
      amountCents: 9900,
      paidOn: "2026-11-23",
      recipient: "Rosa Q.",
    })
    const request = model.requests[0]!
    expect(request.json).toBe(true)
    const content = request.messages[0]!.content as { type: string; image_url?: { url: string } }[]
    expect(content[1]!.image_url!.url).toBe("data:image/png;base64,AQID")
  })

  it("lo que no tiene la forma esperada queda nulo; lo que no es JSON es un error", () => {
    expect(
      parseRead('{"es_pago": "sí", "monto": "S/ 99", "fecha": "23 nov", "destinatario": ""}'),
    ).toEqual({ isPayment: null, amountCents: null, paidOn: null, recipient: null })
    expect(() => parseRead("Yapeaste S/ 99")).toThrow()
  })
})

describe("al titular del medio", () => {
  it("el nombre cortado de Yape cuenta; otro nombre no; sin datos, no se sabe", () => {
    expect(toHolderOf("Rosa Quispe Mamani", "Rosa Qui*")).toBe(true)
    expect(toHolderOf("Rosa Quispe", "ROSA QUISPE")).toBe(true)
    expect(toHolderOf("Rosa Quispe", "Rosa")).toBe(true)
    expect(toHolderOf("Rosa Quispe", "Juan Pérez")).toBe(false)
    expect(toHolderOf("Rosa Quispe", "Rosa Torres")).toBe(false)
    expect(toHolderOf(null, "Rosa")).toBeNull()
    expect(toHolderOf("Rosa Quispe", null)).toBeNull()
  })
})

describe("lo que se ve distinto", () => {
  const payment = { amountCents: 9900, orderDay: "2026-11-23", notedDay: "2026-11-24" }
  const read = { isPayment: true, amountCents: 9900, paidOn: "2026-11-23", toHolder: true }
  it("nada distinto, o cada cosa por su nombre", () => {
    expect(differencesOf(read, payment)).toEqual([])
    expect(
      differencesOf(
        { isPayment: false, amountCents: 8900, paidOn: "2026-11-25", toHolder: false },
        payment,
      ),
    ).toEqual(["no_es_pago", "monto", "titular", "fecha"])
  })
  it("la fecha: hasta tres días antes del pedido, y nunca después de anotarla", () => {
    expect(differencesOf({ ...read, paidOn: "2026-11-20" }, payment)).toEqual([])
    expect(differencesOf({ ...read, paidOn: "2026-11-19" }, payment)).toEqual(["fecha"])
    expect(differencesOf({ ...read, paidOn: "2026-11-24" }, payment)).toEqual([])
    expect(differencesOf({ ...read, paidOn: "2026-11-25" }, payment)).toEqual(["fecha"])
  })
  it("lo comparado es solo lo que se leyó (y el titular, si el medio lo tiene)", () => {
    expect(checkedOf(read)).toEqual(["monto", "titular", "fecha"])
    expect(checkedOf({ amountCents: 9900, paidOn: null, toHolder: null })).toEqual(["monto"])
    expect(checkedOf({ amountCents: null, paidOn: null, toHolder: null })).toEqual([])
  })
  it("lo que no se lee no avisa", () => {
    expect(
      differencesOf({ isPayment: null, amountCents: null, paidOn: null, toHolder: null }, payment),
    ).toEqual([])
  })
})
