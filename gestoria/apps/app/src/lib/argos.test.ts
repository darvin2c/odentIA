import { describe, expect, it } from "vitest"
import {
  type ArgosView,
  argosTabOf,
  budgetShortMinor,
  daysText,
  MODE_LABELS,
  microsToMinor,
  moneyMicros,
  RESULT_LABELS,
  returnText,
  scheduleText,
  waitingText,
} from "./argos"

const rules = (over: Partial<ArgosView["rules"]["budget"]> = {}): ArgosView["rules"] => ({
  modes: {} as ArgosView["rules"]["modes"],
  weekCap: 1,
  monthCap: 4,
  budget: {
    month: "2026-11-01",
    baseCents: 3000,
    extraCents: 0,
    totalCents: 3000,
    usedMicros: 0,
    spentMicros: 0,
    reservedMicros: 0,
    unknownCost: 0,
    plannedMicros: 0,
    ...over,
  },
  hours: { fromHour: 10, untilHour: 19, days: [1, 2, 3, 4, 5, 6] },
  rateMicros: 233_900,
  saved: false,
})

describe("el dinero de Meta", () => {
  it("llega en millonésimas y se dice en la moneda de la tienda", () => {
    expect(microsToMinor(1_000_000, "PEN")).toBe(100)
    expect(microsToMinor(1_000_000, "CLP")).toBe(1)
    expect(moneyMicros(233_900, "PEN")).toContain("0.23")
    expect(moneyMicros(1_400_000, "PEN")).toContain("1.40")
  })

  it("lo que cuesta menos de un céntimo no se dice gratis", () => {
    expect(moneyMicros(1_000, "PEN")).toMatch(/^menos de /)
    expect(moneyMicros(0, "PEN")).not.toMatch(/menos/)
  })

  it("el retorno, sin costo, lo dice", () => {
    expect(returnText(null)).toBe("Sin costo")
    expect(returnText(175)).toBe("175 a 1")
    expect(returnText(2.5)).toBe("2.5 a 1")
  })
})

describe("lo que espera el sí", () => {
  it("lo que falta del presupuesto: lo usado, lo que sale y lo que espera, menos el total", () => {
    const view = {
      currency: "PEN",
      rules: rules({ usedMicros: 28_400_000, plannedMicros: 1_400_000 }),
      waiting: [
        {
          briefId: "a",
          action: "vip" as const,
          title: "Adelanto para VIP",
          customerId: "c",
          customerName: "Mariela Ríos",
          reason: "",
          state: "waiting_budget" as const,
          costMicros: 233_900,
        },
        {
          briefId: "b",
          action: "vip" as const,
          title: "Adelanto para VIP",
          customerId: "d",
          customerName: "Rosa",
          reason: "",
          state: "waiting_permission" as const,
          costMicros: 233_900,
        },
      ],
    }
    // 28,40 + 1,40 + 0,2339 = 30,0339: faltan 3,39 céntimos, que se redondean hacia arriba.
    expect(budgetShortMinor(view)).toBe(4)
    expect(budgetShortMinor({ ...view, waiting: [] })).toBe(0)
  })

  it("dice qué espera cada cosa, sin prometer que salió", () => {
    expect(
      waitingText([
        {
          briefId: "a",
          action: "vip",
          title: "",
          customerId: "c",
          customerName: "",
          reason: "",
          state: "waiting_budget",
          costMicros: 1,
        },
      ]),
    ).toBe(
      "1 encargo pasa el presupuesto de Meta del mes. Argos no los encarga sin tu sí; lo demás sale solo.",
    )
  })
})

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
    expect(RESULT_LABELS.en_cola.label).toContain("en cola")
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
