import { describe, expect, it } from "vitest"
import { customName, describeTemplate } from "./whatsapp-notices.js"

describe("describeTemplate: qué es cada dato de un mensaje aprobado", () => {
  it("el aviso sugerido nombra sus datos en el orden del texto", () => {
    const { title, fields } = describeTemplate({ name: "gestoria_recordar_pago", variables: 4 }, [])
    expect(title).toBe("Recordar pago")
    expect(fields.map((f) => f.key)).toEqual(["name", "order", "store", "amount"])
    expect(fields.map((f) => f.label)).toEqual([
      "Nombre de la clienta",
      "Número de pedido",
      "Tu tienda",
      "Monto",
    ])
  })

  it("el texto de la tienda usa el orden de sus datos", () => {
    const name = customName("confirmed", 2)
    const { fields } = describeTemplate({ name, variables: 2 }, [
      { notice: "confirmed", version: 2, customBody: "Hola. {pedido} de {nombre}, gracias." },
    ])
    expect(fields.map((f) => f.key)).toEqual(["order", "name"])
  })

  it("un mensaje ajeno queda como «Dato n» y con nombre legible", () => {
    const { title, fields } = describeTemplate({ name: "promo_verano_2026", variables: 2 }, [])
    expect(title).toBe("Promo verano 2026")
    expect(fields).toEqual([
      { key: null, label: "Dato 1" },
      { key: null, label: "Dato 2" },
    ])
  })

  it("si la cantidad no coincide no adivina", () => {
    const { fields } = describeTemplate({ name: "gestoria_pedido_entregado", variables: 5 }, [])
    expect(fields.every((f) => f.key === null)).toBe(true)
  })
})
