import { describe, expect, it } from "vitest"
import { HOLD_HOURS_PROBLEM } from "../../../api/src/store-rules"
import { type DataValues, isChanged, payloadOf, problemsOf } from "./store-details"

const saved: DataValues = {
  name: "Calzados Rosa",
  country: "PE",
  timeZone: "America/Lima",
  currency: "PEN",
  hasRuc: "yes",
  taxId: "10456789124",
  legalName: "Rosa Quispe",
  fiscalAddress: "",
  regime: "rus",
  issuesInvoices: false,
  whatsapp: null,
  email: "",
  instagram: "",
  tiktok: "",
  facebook: "",
  prefix: "",
  holdHours: "24",
  hoursOn: false,
  days: [1, 2, 3, 4, 5, 6],
  from: "09:00",
  to: "19:00",
}

describe("lo que se manda al guardar Datos de la tienda", () => {
  it("sin cambios no hay nada que mandar", () => {
    expect(isChanged(saved, saved)).toBe(false)
  })

  it("el horario de atención viaja entero solo si cambia, y se revisa (decisión 10)", () => {
    const on = { ...saved, hoursOn: true }
    expect(payloadOf(on, saved)).toEqual({
      teamHours: { days: [1, 2, 3, 4, 5, 6], from: "09:00", to: "19:00" },
    })
    // Apagarlo manda null; cambiar las horas con el horario apagado no es un cambio.
    expect(payloadOf(saved, on)).toEqual({ teamHours: null })
    expect(isChanged({ ...saved, from: "10:00" }, saved)).toBe(false)
    expect(problemsOf({ ...on, days: [] }).days).toBe("Elige al menos un día")
    expect(problemsOf({ ...on, from: "19:00", to: "09:00" }).to).toBe(
      "La hora de cierre va después de la de apertura",
    )
  })

  it("las horas de separado viajan como número, solo si cambian, y se revisan", () => {
    expect(payloadOf({ ...saved, holdHours: "48" }, saved)).toEqual({ holdHours: 48 })
    expect(problemsOf(saved).holdHours).toBeUndefined()
    for (const holdHours of ["", "0", "73", "1.5", "dos"])
      expect(problemsOf({ ...saved, holdHours }).holdHours, holdHours).toBe(HOLD_HOURS_PROBLEM)
  })

  it("de los impuestos solo lo tocado: no pisa el régimen que otra pestaña cambió", () => {
    expect(payloadOf({ ...saved, fiscalAddress: "Jr. Puno 100" }, saved)).toEqual({
      fiscalAddress: "Jr. Puno 100",
    })
    expect(payloadOf({ ...saved, regime: "rmt" }, saved)).toEqual({ taxRegime: "rmt" })
  })

  it("con un RUC nuevo van su razón social y su dirección, aunque digan lo mismo", () => {
    expect(payloadOf({ ...saved, taxId: "20100047218", regime: "rmt" }, saved)).toEqual({
      taxId: "20100047218",
      taxRegime: "rmt",
      legalName: "Rosa Quispe",
      fiscalAddress: null,
    })
  })

  it("sin RUC se quitan el RUC y sus datos", () => {
    expect(payloadOf({ ...saved, hasRuc: "no" }, saved)).toEqual({
      taxRegime: "no_ruc",
      taxId: null,
      legalName: null,
    })
  })

  it("fuera de Perú no viajan impuestos", () => {
    expect(payloadOf({ ...saved, country: "CL", regime: "rmt" }, saved)).toEqual({ country: "CL" })
  })
})
