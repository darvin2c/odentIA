/** Las reglas de la web que no necesitan base: por dónde se responde y qué se acepta. */
import { describe, expect, it } from "vitest"
import { WEB_CHANNEL_ACTOR } from "./agent.js"
import { answersOnWeb } from "./sofi/sofi.js"
import { webMessageInput } from "./storefront-messages.js"

const web = { actorUserId: WEB_CHANNEL_ACTOR }
const whatsapp = { actorUserId: "canal:whatsapp" }

describe("por dónde responde Sofi", () => {
  it("la conversación web, siempre en la web", () => {
    expect(answersOnWeb("web", [])).toBe(true)
  })

  it("en otro canal, en la web solo si todo lo que responde se escribió ahí", () => {
    expect(answersOnWeb("whatsapp", [web, web])).toBe(true)
    expect(answersOnWeb("whatsapp", [whatsapp])).toBe(false)
    // Llegó algo por WhatsApp sin responder: la respuesta sale por WhatsApp.
    expect(answersOnWeb("whatsapp", [whatsapp, web])).toBe(false)
    // Un aviso de la tienda no responde a nada: va por su canal.
    expect(answersOnWeb("whatsapp", [])).toBe(false)
  })
})

describe("lo que se acepta de la web", () => {
  const id = "3f1b2c44-9a1e-4c3b-8d2a-6f7e8a9b0c1d"

  it("pide un id y un texto de hasta 1000 caracteres", () => {
    expect(webMessageInput.parse({ id, text: "  hola " }).text).toBe("hola")
    expect(webMessageInput.safeParse({ text: "hola" }).success).toBe(false)
    expect(webMessageInput.safeParse({ id, text: "   " }).success).toBe(false)
    expect(webMessageInput.safeParse({ id, text: "a".repeat(1_001) }).success).toBe(false)
  })
})
