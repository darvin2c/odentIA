import { describe, expect, it } from "vitest"
import {
  birthdayParts,
  birthdayProblem,
  birthdayValue,
  type CampaignItem,
  campaignMessageId,
  campaignMessageNote,
  campaignsSplit,
  channelsWhere,
  consentBadge,
  consentNoteText,
  consentOrigin,
  costTodayText,
  currentState,
  factOrigin,
  respondsText,
  resultBadge,
  shortDate,
  stepText,
  threadOf,
  weekText,
} from "./profile"
import { money } from "./store"

const LIMA = "America/Lima"
const TODAY = "2026-11-27"

describe("de dónde salió cada dato", () => {
  it("lo que anotó Argos dice de dónde, con el día de la tienda", () => {
    const base = { quote: null, byName: null, at: "2026-09-26T15:00:00Z" }
    expect(factOrigin({ ...base, source: "order" }, LIMA, TODAY)).toEqual({
      byStore: false,
      text: "Argos lo anotó de sus pedidos · 26 set",
    })
    expect(
      factOrigin(
        { ...base, source: "chat", quote: "calzo 37", at: "2026-11-20T18:00:00Z" },
        LIMA,
        TODAY,
      ).text,
    ).toBe("Argos lo anotó del chat del 20 nov: «calzo 37»")
    expect(factOrigin({ ...base, source: "reply" }, LIMA, TODAY).text).toBe(
      "Argos lo anotó de cómo responde · 26 set",
    )
  })

  it("lo que corrigió una persona queda suyo", () => {
    expect(
      factOrigin(
        { source: "store", quote: null, byName: "Lucía Torres", at: "2026-11-22T15:00:00Z" },
        LIMA,
        TODAY,
      ),
    ).toEqual({ byStore: true, text: "Lucía lo corrigió el 22 nov. Argos no lo vuelve a pisar." })
  })

  it("el día es el de la tienda, y lleva el año si no es este", () => {
    // 04:00 UTC del 1 de diciembre es todavía 30 de noviembre en Lima.
    expect(shortDate("2026-12-01T04:00:00Z", LIMA, TODAY)).toBe("30 nov")
    expect(shortDate("2025-08-12T15:00:00Z", LIMA, TODAY)).toBe("12 ago 2025")
  })

  it("cada paso del historial dice cuándo, quién y de dónde", () => {
    expect(
      stepText(
        {
          value: "37",
          source: "order",
          quote: null,
          orderNumber: "0147",
          byName: null,
          at: "2026-09-26T15:00:00Z",
        },
        LIMA,
        TODAY,
      ),
    ).toBe("26 set · Argos · del pedido 0147")
    expect(
      stepText(
        {
          value: "38",
          source: "store",
          quote: null,
          orderNumber: null,
          byName: "Lucía Torres",
          at: "2026-11-22T15:00:00Z",
        },
        LIMA,
        TODAY,
      ),
    ).toBe("22 nov · Lucía Torres · lo corrigió a mano")
  })
})

describe("el cumpleaños, sin año", () => {
  it("se lee y se envía como --MM-DD", () => {
    expect(birthdayParts("--03-14")).toEqual({ day: "14", month: "3" })
    expect(birthdayParts("")).toEqual({ day: "", month: "" })
    expect(birthdayValue("4", "3")).toBe("--03-04")
  })

  it("pide un día que exista, con el 29 de febrero", () => {
    expect(birthdayProblem("", "3")).toBe("Elige el día y el mes.")
    expect(birthdayProblem("31", "4")).toBe("abril tiene 30 días.")
    expect(birthdayProblem("29", "2")).toBeNull()
  })
})

describe("cuándo se le puede escribir", () => {
  it("la insignia de cada permiso", () => {
    expect(consentBadge("yes")).toEqual({ label: "Acepta", variant: "success" })
    expect(consentBadge("unsubscribed").label).toBe("Pidió que no le escriban")
    expect(consentBadge("not_asked").label).toBe("Sin permiso todavía")
    expect(consentBadge("no").label).toBe("Dijo que no")
  })

  it("el permiso sale de lo que dijo ella", () => {
    expect(
      consentOrigin(
        { state: "yes", quote: "sí, avísame", at: "2026-08-12T15:00:00Z", channel: "whatsapp" },
        LIMA,
        TODAY,
      ),
    ).toBe("Aceptó en el chat del 12 ago: «sí, avísame»")
    expect(
      consentOrigin({ state: "not_asked", quote: null, at: null, channel: null }, LIMA),
    ).toBeNull()
  })

  it("por dónde: solo WhatsApp deja escribir primero", () => {
    expect(channelsWhere(["instagram", "whatsapp"])).toBe("WhatsApp")
    expect(channelsWhere(["instagram"])).toBe("Solo Instagram: ahí no se le puede escribir primero")
    expect(channelsWhere([])).toBeNull()
  })
})

describe("la nota de la baja en el chat", () => {
  it("dice la hora de la tienda", () => {
    expect(
      consentNoteText(
        { id: "n1", state: "unsubscribed", createdAt: "2026-11-27T14:48:00Z" },
        LIMA,
        TODAY,
      ),
    ).toBe("Sofi le confirmó y anotó la baja en su ficha. Desde hoy, 09:48, no recibe promociones.")
  })

  it("va después de lo que Sofi le respondió a su mensaje", () => {
    const m = (id: string, author: string, at: string) => ({
      id,
      author,
      createdAt: `2026-11-27T14:${at}:00Z`,
    })
    const messages = [m("a", "sofi", "00"), m("b", "customer", "48"), m("c", "sofi", "49")]
    const thread = threadOf(messages, [
      { id: "n1", state: "unsubscribed", createdAt: "2026-11-27T14:48:30Z", messageId: "b" },
    ])
    expect(thread.map((t) => (t.kind === "nota" ? t.note.id : t.message.id))).toEqual([
      "a",
      "b",
      "c",
      "n1",
    ])
  })
})

describe("sus campañas", () => {
  const item = (result: CampaignItem["result"], extra: Partial<CampaignItem> = {}) =>
    ({
      briefId: `b-${result}`,
      action: "win_back",
      title: "Recuperar en riesgo",
      reason: "compró zapatillas blancas hace 62 días",
      offer: "",
      at: "2026-11-23T21:00:00Z",
      sendState: null,
      result,
      orderNumber: null,
      ...extra,
    }) satisfies CampaignItem

  it("lo abierto va como encargo; lo escrito y cerrado, con su resultado; lo quitado no se ve", () => {
    const split = campaignsSplit([
      item("planeado"),
      item("espera"),
      item("en_cola"),
      item("compro"),
      item("sin_enviar"),
      item("descartado"),
    ])
    expect(split.current.map((i) => i.result)).toEqual(["planeado", "espera", "en_cola"])
    expect(split.done.map((i) => i.result)).toEqual(["compro", "sin_enviar"])
  })

  it("nunca dice «enviado» sin canal, y el sí lo pide a quien decide", () => {
    expect(currentState(item("en_cola", { sendState: "queued" }), true).label).toBe(
      "Escrito: sale cuando se conecte WhatsApp",
    )
    expect(currentState(item("espera"), true).label).toBe("Espera tu sí")
    expect(currentState(item("espera"), false).label).toBe("Espera el sí del dueño")
    for (const result of ["planeado", "espera", "en_cola"] as const)
      expect(currentState(item(result), false).label).not.toMatch(/enviad/i)
  })

  it("cómo terminó: lo que compró, si respondió o pidió que no le escriban", () => {
    expect(resultBadge(item("compro", { saleCents: 12900 }), "PEN").label).toBe(
      `Compró ${money(12900, "PEN")}`,
    )
    expect(resultBadge(item("compro"), "PEN").label).toBe("Compró")
    expect(resultBadge(item("baja"), "PEN")).toEqual({
      label: "Pidió que no le escriban",
      variant: "destructive",
    })
    expect(resultBadge(item("sin_respuesta"), "PEN").label).toBe("Sin respuesta")
  })

  it("esta semana frente al tope de la tienda", () => {
    expect(weekText({ written: 1, cap: 1 })).toBe("1 de 1 mensaje (el tope de la tienda)")
    expect(weekText({ written: 0, cap: 2 })).toBe("0 de 2 mensajes (el tope de la tienda)")
  })

  it("lo que cobraría Meta: nada dentro de las 24 horas, la tarifa con plantilla fuera", () => {
    expect(costTodayText({ costMicros: 230_000, withinDay: false }, "PEN", true)).toBe(
      `${money(23, "PEN")}, con plantilla`,
    )
    expect(costTodayText({ costMicros: 0, withinDay: true }, "PEN", true)).toBe(
      "Nada: escribió hace menos de 24 horas",
    )
    expect(costTodayText({ costMicros: null, withinDay: false }, "PEN", true)).toMatch(/tarifa/)
    expect(costTodayText({ costMicros: 230_000, withinDay: false }, "PEN", false)).toBe(
      "No se le escribe",
    )
  })

  it("cómo responde a Sofi cuenta solo lo que le llegó", () => {
    expect(respondsText([])).toBeNull()
    expect(respondsText([item("en_cola")])).toEqual({
      value: "Aún no le escribió",
      hint: "ninguna campaña le llegó todavía",
    })
    expect(respondsText([item("compro"), item("respondio"), item("sin_respuesta")])).toEqual({
      value: "Respondió 2 de 3",
      hint: "compró 1 vez",
    })
  })

  it("el primer mensaje de la campaña es el último que Sofi escribió por ella", () => {
    const messages = [
      { id: "1", author: "sofi", followUp: "win_back" },
      { id: "2", author: "customer", followUp: null },
      { id: "3", author: "sofi", followUp: null },
    ]
    expect(campaignMessageId(messages, { action: "win_back" })).toBe("1")
    expect(campaignMessageId(messages, { action: "vip" })).toBeNull()
    expect(campaignMessageId(messages, null)).toBeNull()
    expect(campaignMessageNote({ delivery: "unsent", needsTemplate: true })).toBe(
      "Escrito: sale con plantilla cuando se conecte WhatsApp",
    )
    expect(campaignMessageNote({ delivery: "test", needsTemplate: false })).toBeNull()
  })
})
