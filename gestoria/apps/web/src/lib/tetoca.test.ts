import { describe, expect, it } from "vitest"
import type { OrderToDo, TopicToDo } from "./inicio"
import { caseNextText, followText, ORDER_ACTIONS, taskOf } from "./tetoca"

/** Lo que dice cada línea de «Te toca» y qué abre su botón: nunca actúa, abre el cajón. */
const money = (cents: number) => `S/ ${cents / 100}`
const today = "2026-11-28"

describe("«Te toca» de un pedido", () => {
  it("un Yape por confirmar dice lo que dice la captura y lo que pide el pedido", () => {
    const pago: OrderToDo = {
      kind: "pago",
      when: "ahora",
      orderId: "o-1",
      number: "0164",
      customer: "Carla Mendoza",
      amountCents: 7400,
      method: "Yape",
      byLink: false,
      at: "2026-11-28T15:00:00Z",
      totalCents: 10100,
      confirmedCents: 0,
      paymentId: "p-1",
    }
    expect(taskOf(pago, money, today)).toEqual({
      text: "Confirma el Yape de Carla: la captura dice S/ 74 y el pedido es S/ 101.",
      button: "Ver y confirmar",
      action: "confirmar",
    })
    // Con una parte ya pagada, dice lo que ya pagó.
    expect(taskOf({ ...pago, amountCents: 2000, confirmedCents: 8000 }, money, today).text).toBe(
      "Confirma el Yape de Carla: la captura dice S/ 20 y el pedido es S/ 101; ya pagó S/ 80.",
    )
  })

  it("si la captura dice justo lo que falta, no repite las cifras", () => {
    const pago: OrderToDo = {
      kind: "pago",
      when: "ahora",
      orderId: "o-1",
      number: "0164",
      customer: "Carla Mendoza",
      amountCents: 10100,
      method: "Yape",
      byLink: false,
      at: "2026-11-28T15:00:00Z",
      totalCents: 10100,
      confirmedCents: 0,
      paymentId: "p-1",
    }
    expect(taskOf(pago, money, today).text).toBe(
      "Confirma el Yape de Carla: mira tu app y confirma lo que llegó.",
    )
    expect(taskOf({ ...pago, amountCents: 2100, confirmedCents: 8000 }, money, today).text).toBe(
      "Confirma el Yape de Carla por lo que faltaba: mira tu app y confirma lo que llegó.",
    )
  })

  it("empacar dice con quién sale; por agencia, después, su número de envío", () => {
    const pack: OrderToDo = {
      kind: "empacar",
      when: "hoy",
      orderId: "o-2",
      number: "0166",
      customer: "Carmen Rojas",
      deliveryType: "DeliveryModeOwnFleet",
      courier: "Kevin",
      agency: null,
      slot: "2 a 6 p. m.",
      deliverOn: today,
    }
    expect(taskOf(pack, money, today)).toEqual({
      text: "Empácalo: sale hoy de 2 a 6 p. m. con Kevin.",
      button: "Empacar",
      action: "empacar",
    })
    expect(
      taskOf(
        {
          kind: "envio",
          when: "hoy",
          orderId: "o-3",
          number: "0170",
          customer: "Sofía Medina",
          agency: "Olva Courier",
          deliverOn: today,
        },
        money,
        today,
      ),
    ).toMatchObject({ button: "Anotar el N.º de Olva", action: "salio" })
  })

  it("sin repartidor libre, «Elegir cómo sale»; lo que no se entregó, «Pasar a…»", () => {
    expect(
      taskOf(
        {
          kind: "repartidor",
          when: "hoy",
          orderId: "o-4",
          number: "0161",
          customer: "Fiorella Quispe",
          zone: "Los Olivos",
          slot: null,
          deliverOn: today,
        },
        money,
        today,
      ),
    ).toMatchObject({ button: "Elegir cómo sale", action: "repartidor" })
    expect(
      taskOf(
        {
          kind: "no_entregado",
          when: "ahora",
          orderId: "o-5",
          number: "0160",
          customer: "Jorge Salas",
          reason: "No estaba",
          missedAt: "2026-11-27T20:00:00Z",
          deliverOn: "2026-11-29",
        },
        money,
        today,
      ),
    ).toMatchObject({ button: "Pasar a…", action: "pasar" })
  })
})

describe("«Te toca» de un cambio, una devolución o un reclamo", () => {
  it("la línea del caso es la del servidor, y su botón abre el paso en el cajón", () => {
    const vuelta: OrderToDo = {
      kind: "vuelta",
      when: "ahora",
      caseId: "c-1",
      orderId: "o-7",
      exchangeId: null,
      number: "0147",
      customer: "Andrea Castillo",
      step: "aprobar",
      label: "Aprobar",
      title: "Cambio",
      text: "Cambio de Andrea: 37 → 38, mismo precio, lo recoge el repartidor. Dentro de tu política.",
      photoId: null,
      at: "2026-11-27T14:38:00Z",
    }
    expect(taskOf(vuelta, money, today)).toEqual({
      text: vuelta.text,
      button: "Aprobar",
      action: "aprobar",
    })
    // Cada paso del caso es una acción del cajón, con el mismo nombre.
    for (const step of ["aprobar", "decidir", "recibir", "revisar", "devolver"] as const) {
      const task = taskOf({ ...vuelta, step, label: "Botón" }, money, today)
      expect(task.action).toBe(step)
      expect(ORDER_ACTIONS).toContain(task.action)
    }
    expect(
      taskOf({ ...vuelta, step: "devolver", label: "Ya lo devolví" }, money, today).button,
    ).toBe("Ya lo devolví")
  })

  it("un reclamo dice de quién, de qué pedido y lo que dijo; sin pedido, también se abre", () => {
    const tema: TopicToDo = {
      kind: "tema",
      when: "hoy",
      topicId: "t-1",
      orderId: "o-9",
      number: "0152",
      customer: "Lorena Díaz",
      reason: "La caja llegó aplastada.",
      said: "la caja vino toda chancada",
      photoId: null,
      at: "2026-11-28T10:00:00Z",
    }
    expect(taskOf(tema, money, today)).toEqual({
      text: "Reclamo de Lorena (pedido 0152): La caja llegó aplastada. «la caja vino toda chancada» Míralo y ciérralo con lo que se resolvió.",
      button: "Ver el reclamo",
      action: "tema",
    })
    expect(
      taskOf({ ...tema, orderId: null, number: null, customer: null, said: null }, money, today)
        .text,
    ).toBe("Reclamo: La caja llegó aplastada. Míralo y ciérralo con lo que se resolvió.")
  })
})

describe("lo que pasa cuando no le toca a quien mira", () => {
  it("«Sigue solo» si lo mueve gestorIA o Sofi; «Falta» si es otra persona del equipo", () => {
    const next = { name: "Sofi", when: "Hoy", at: null, step: null }
    expect(
      followText({
        step: "por_pagar",
        cancelReason: null,
        missing: [{ ...next, actor: "sofi", text: "Le recuerda el link." }],
      }),
    ).toEqual({ label: "Sigue solo", text: "Sofi le recuerda el link." })
    expect(
      followText({
        step: "por_confirmar",
        cancelReason: null,
        missing: [{ ...next, actor: "persona", name: "Una persona", text: "Mira su app." }],
      }),
    ).toEqual({ label: "Falta", text: "Una persona: Mira su app." })
    expect(followText({ step: "anulado", cancelReason: "Se arrepintió", missing: [] }).text).toBe(
      "Anulado: Se arrepintió",
    )
  })

  it("un entregado con su cambio o devolución dice cómo va", () => {
    const delivered = { step: "entregado" as const, cancelReason: null, missing: [] }
    const kase = { id: "c-1", kind: "devolucion" as const, stage: "Devolución por revisar" }
    expect(followText({ ...delivered, cases: [{ ...kase, state: "recibido" }] })).toEqual({
      label: "Falta",
      text: "Devolución por revisar.",
    })
    expect(
      followText({ ...delivered, cases: [{ ...kase, state: "aprobado", stage: "Por recoger" }] }),
    ).toEqual({ label: "Sigue solo", text: "Por recoger." })
    expect(followText({ ...delivered, cases: [{ ...kase, state: "cerrado" }] }).text).toBe(
      "la devolución terminó.",
    )
    expect(followText({ ...delivered, cases: [] }).text).toBe("Entregado.")
  })

  it("con el caso leído, dice su paso siguiente con quién y cuándo", () => {
    const path = [
      {
        step: "solicitado" as const,
        label: "Solicitado",
        status: "hecho" as const,
        done: null,
        next: null,
      },
      {
        step: "vuelve" as const,
        label: "Por recoger",
        status: "ahora" as const,
        done: null,
        next: { name: "Kevin", when: "dom 29 nov" },
      },
    ]
    const kase = {
      id: "c-1",
      state: "aprobado" as const,
      way: "recojo" as const,
      path,
      agency: null,
      customer: { id: null, name: "Andrea Castillo" },
    }
    expect(caseNextText(kase)).toBe(
      "Kevin lo recoge el dom 29 nov; al llegar, pasa a «Te toca» para revisarlo.",
    )
    expect(caseNextText({ ...kase, way: "tienda" })).toBe(
      "Andrea lo trae a la tienda; al llegar, se anota con «Ya llegó».",
    )
    expect(
      followText(
        {
          step: "entregado",
          cancelReason: null,
          missing: [],
          cases: [{ id: "c-1", kind: "cambio", state: "aprobado", stage: "Por recoger" }],
        },
        kase,
      ),
    ).toEqual({
      label: "Sigue solo",
      text: "Kevin lo recoge el dom 29 nov; al llegar, pasa a «Te toca» para revisarlo.",
    })
  })
})
