import { describe, expect, it } from "vitest"
import { argosTabOf, daysText, MODE_LABELS, RESULT_LABELS, scheduleText } from "./argos"

describe("las palabras de la pantalla", () => {
  it("los modos son los del servidor y de la Ayuda", () => {
    expect(MODE_LABELS).toEqual({
      auto: "Sale solo",
      permission: "Pedirme permiso",
      paused: "Pausar",
    })
  })

  it("nada dice «enviado»: lo escrito sin canal queda en cola", () => {
    for (const { label } of Object.values(RESULT_LABELS)) expect(label).not.toMatch(/enviad/i)
    expect(RESULT_LABELS.queued.label).toContain("en cola")
  })

  it("el horario con sus días, del lunes al domingo", () => {
    expect(daysText([1, 2, 3, 4, 5, 6])).toBe("de lunes a sábado")
    expect(daysText([1, 3, 5])).toBe("lunes, miércoles y viernes")
    expect(daysText([7])).toBe("domingo")
    expect(daysText([1, 2, 3, 4, 5, 6, 7])).toBe("todos los días")
    expect(scheduleText({ fromHour: 9, untilHour: 19, days: [1, 2, 3, 4, 5, 6] })).toBe(
      "De lunes a sábado, de 09:00 a 19:00",
    )
  })

  it("una pestaña que no existe abre «Lo que hizo»", () => {
    expect(argosTabOf("reglas")).toBe("reglas")
    expect(argosTabOf("otra")).toBe("hizo")
    expect(argosTabOf(undefined)).toBe("hizo")
  })
})
