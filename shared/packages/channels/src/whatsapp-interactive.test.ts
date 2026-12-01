import { describe, expect, it } from "vitest"
import { ProviderRejectedError } from "./protocol.js"
import { splitWhatsAppWebhook } from "./whatsapp-cloud-api.js"
import {
  interactiveBody,
  markWhatsAppRead,
  sendWhatsAppInteractive,
  setWhatsAppIceBreakers,
  updateWhatsAppProfile,
} from "./whatsapp-interactive.js"

const config = {
  phoneNumberId: "1111",
  wabaId: "2222",
  accessToken: "clave-de-prueba",
  templates: [],
}

/** Un fetch que guarda lo que se le pidió y responde lo dado. */
function fakeFetch(status: number, json: unknown) {
  const calls: { url: string; body: unknown }[] = []
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
    return new Response(JSON.stringify(json), {
      status,
      headers: { "content-type": "application/json" },
    })
  }) as unknown as typeof globalThis.fetch
  return { fetch, calls }
}

describe("interactiveBody", () => {
  it("arma el botón que abre una dirección y corta el título a 20", () => {
    const body = interactiveBody("wa:51987111222", {
      type: "link",
      body: "Tu pedido está listo",
      button: {
        title: "Ver mi pedido ahora mismo, Carla",
        url: "https://tienda.example/order/abc",
      },
    })
    expect(body).toMatchObject({
      to: "51987111222",
      type: "interactive",
      interactive: {
        type: "cta_url",
        action: { name: "cta_url", parameters: { url: "https://tienda.example/order/abc" } },
      },
    })
    const title = (body as { interactive: { action: { parameters: { display_text: string } } } })
      .interactive.action.parameters.display_text
    expect(title.length).toBeLessThanOrEqual(20)
  })

  it("no arma un botón a una dirección que no es https", () => {
    expect(() =>
      interactiveBody("51987", {
        type: "link",
        body: "x",
        button: { title: "Ver", url: "http://inseguro.example" },
      }),
    ).toThrow()
  })

  it("la lista lleva como mucho 10 opciones", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: `Talla ${30 + i}` }))
    const body = interactiveBody("51987", {
      type: "list",
      body: "¿Qué talla?",
      button: "Ver tallas",
      rows,
    }) as {
      interactive: { action: { sections: { rows: unknown[] }[] } }
    }
    expect(body.interactive.action.sections[0]?.rows).toHaveLength(10)
  })

  it("pide la ubicación con el botón de WhatsApp", () => {
    expect(
      interactiveBody("51987", { type: "location_request", body: "Mándame tu ubicación" }),
    ).toMatchObject({
      interactive: { type: "location_request_message", action: { name: "send_location" } },
    })
  })

  it("el carrusel lleva el mismo botón de respuesta en cada tarjeta, y pide al menos 2", () => {
    const card = (id: string) => ({
      imageUrl: `https://cdn.example/${id}.jpg`,
      body: `${id} · S/ 189`,
      reply: { id: `want:${id}`, title: "Lo quiero" },
    })
    const body = interactiveBody("51987", {
      type: "carousel",
      body: "Mira estos",
      cards: [card("a"), card("b")],
    }) as {
      interactive: {
        type: string
        action: { cards: { card_index: number; action: { buttons: unknown[] } }[] }
      }
    }
    expect(body.interactive.type).toBe("carousel")
    expect(body.interactive.action.cards.map((c) => c.card_index)).toEqual([0, 1])
    expect(body.interactive.action.cards[1]?.action.buttons).toEqual([
      { type: "quick_reply", quick_reply: { id: "want:b", title: "Lo quiero" } },
    ])
    expect(() =>
      interactiveBody("51987", { type: "carousel", body: "x", cards: [card("a")] }),
    ).toThrow()
  })

  it("a quien oculta su número le escribe por su BSUID", () => {
    expect(interactiveBody("wa:PE.1349abc", { type: "location_request", body: "x" })).toMatchObject(
      {
        recipient: "PE.1349abc",
      },
    )
  })
})

describe("envíos", () => {
  it("envía y devuelve el id de Meta", async () => {
    const { fetch, calls } = fakeFetch(200, { messages: [{ id: "wamid.1" }] })
    const sent = await sendWhatsAppInteractive(
      config,
      "51987",
      { type: "location_request", body: "x" },
      { fetch },
    )
    expect(sent.externalId).toBe("wamid.1")
    expect(calls[0]?.url).toContain("/1111/messages")
  })

  it("si Meta lo rechaza, no salió", async () => {
    const { fetch } = fakeFetch(400, { error: { code: 131009, message: "bad" } })
    await expect(
      sendWhatsAppInteractive(config, "51987", { type: "location_request", body: "x" }, { fetch }),
    ).rejects.toBeInstanceOf(ProviderRejectedError)
  })

  it("marca leído con «escribiendo…» y no lanza si Meta falla", async () => {
    const ok = fakeFetch(200, { success: true })
    expect(await markWhatsAppRead(config, "wamid.in", true, { fetch: ok.fetch })).toBe(true)
    expect(ok.calls[0]?.body).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: "wamid.in",
      typing_indicator: { type: "text" },
    })
    const bad = fakeFetch(400, { error: { code: 131009 } })
    expect(await markWhatsAppRead(config, "wamid.in", false, { fetch: bad.fetch })).toBe(false)
  })

  it("el perfil y las frases dicen el motivo de Meta en vez de lanzar", async () => {
    const bad = fakeFetch(400, {
      error: { code: 100, message: "No se puede", error_user_msg: "Usa tu app" },
    })
    expect(
      await updateWhatsAppProfile(config, { description: "Zapatos" }, { fetch: bad.fetch }),
    ).toEqual({
      ok: false,
      reason: "Usa tu app",
    })
    const ok = fakeFetch(200, { success: true })
    expect(
      await setWhatsAppIceBreakers(config, ["a", "b", "c", "d", "e"], { fetch: ok.fetch }),
    ).toEqual({ ok: true })
    expect((ok.calls[0]?.body as { prompts: string[] } | undefined)?.prompts).toHaveLength(4)
  })
})

describe("el carrito de WhatsApp", () => {
  const metadata = { phone_number_id: "1111", display_phone_number: "51900" }
  const order = (items: unknown[]) =>
    JSON.stringify({
      entry: [
        {
          id: "2222",
          changes: [
            {
              field: "messages",
              value: {
                metadata,
                contacts: [{ wa_id: "51987111222", profile: { name: "Carla" } }],
                messages: [
                  {
                    id: "wamid.order",
                    from: "51987111222",
                    timestamp: "1764600000",
                    type: "order",
                    order: { catalog_id: "CAT", text: "¿Llega el sábado?", product_items: items },
                  },
                ],
              },
            },
          ],
        },
      ],
    })

  it("llega aparte de los mensajes, con sus productos", () => {
    const [delivery] = splitWhatsAppWebhook(
      order([
        { product_retailer_id: "BOT-LIMA-37", quantity: 1, item_price: 189, currency: "PEN" },
        { product_retailer_id: "BOT-PUNO-38", quantity: "2", item_price: "179", currency: "PEN" },
      ]),
    )
    expect(delivery?.kind).toBe("number")
    if (delivery?.kind !== "number") return
    expect(delivery.messages).toEqual([])
    expect(delivery.orders).toEqual([
      {
        externalMessageId: "wamid.order",
        externalThreadId: "wa:51987111222",
        senderDisplayName: "Carla",
        sentAt: new Date(1764600000 * 1000).toISOString(),
        catalogId: "CAT",
        text: "¿Llega el sábado?",
        items: [
          { retailerId: "BOT-LIMA-37", quantity: 1, itemPrice: 189, currency: "PEN" },
          { retailerId: "BOT-PUNO-38", quantity: 2, itemPrice: 179, currency: "PEN" },
        ],
      },
    ])
  })

  it("un carrito sin productos que sirvan no llega", () => {
    expect(splitWhatsAppWebhook(order([{ product_retailer_id: "X", quantity: 0 }]))).toEqual([])
  })
})
