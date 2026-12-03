import { expect, it } from "vitest"
import { instagramAdapter, messengerAdapter } from "./meta-messaging.js"
import { ProviderRejectedError, ProviderThrottledError } from "./protocol.js"
import { whatsappCloudApiAdapter } from "./whatsapp-cloud-api.js"

const file = new File(["%PDF-1.4"], "pedido.pdf", { type: "application/pdf" })
const config = {
  phoneNumberId: "101",
  wabaId: "102",
  accessToken: "simulado",
  pageId: "101",
  pageAccessToken: "simulado",
  instagramId: "103",
  templates: [],
}
it.each([
  [whatsappCloudApiAdapter, "wa:500", "media"],
  [instagramAdapter, "ig:500", "message_attachments"],
  [messengerAdapter, "msgr:500", "message_attachments"],
] as const)(
  "sube sin URL privada y envía el identificador por $0.provider",
  async (adapter, to, endpoint) => {
    const calls: string[] = []
    const result = await adapter.sendFile!(config, to, file, {
      fetch: async (url, init) => {
        calls.push(new URL(String(url)).pathname)
        if (init?.body instanceof FormData) {
          expect(
            await (init.body.get(endpoint === "media" ? "file" : "filedata") as File).text(),
          ).toBe("%PDF-1.4")
          return Response.json({ id: "17", attachment_id: "17" })
        }
        const body = JSON.parse(String(init?.body))
        expect(
          endpoint === "media" ? body.document.id : body.message.attachment.payload.attachment_id,
        ).toBe("17")
        expect(String(init?.body)).not.toContain("https://")
        return Response.json({ messages: [{ id: "18" }], message_id: "18" })
      },
    })
    expect(result.externalId).toBe("18")
    expect(calls.map((path) => path.split("/").pop())).toEqual([endpoint, "messages"])
  },
)
it("distingue una subida rechazada de un envío que perdió su confirmación", async () => {
  const send = (failUpload: boolean) =>
    whatsappCloudApiAdapter.sendFile!(config, "wa:500", file, {
      fetch: async (_, init) => {
        if (!failUpload && init?.body instanceof FormData) return Response.json({ id: "17" })
        throw new Error("Conexión cortada")
      },
    })
  await expect(send(true)).rejects.toBeInstanceOf(ProviderRejectedError)
  await expect(send(false)).rejects.not.toBeInstanceOf(ProviderRejectedError)
})

it("a quien oculta su número se le envía el archivo por su BSUID, no por `to`", async () => {
  const bodies: Record<string, unknown>[] = []
  await whatsappCloudApiAdapter.sendFile!(config, "wa:PE.1349", file, {
    fetch: async (_, init) => {
      if (init?.body instanceof FormData) return Response.json({ id: "17" })
      bodies.push(JSON.parse(String(init?.body)))
      return Response.json({ messages: [{ id: "18" }] })
    },
  })
  expect(bodies[0]).toMatchObject({ recipient: "PE.1349" })
  expect(bodies[0]).not.toHaveProperty("to")
})

it("en WhatsApp solo jpeg y png salen como imagen y mp4 como video; lo demás, como documento", async () => {
  const typeOf = async (mime: string) => {
    let type = ""
    await whatsappCloudApiAdapter.sendFile!(config, "wa:500", new File(["x"], "a.bin", { type: mime }), {
      fetch: async (_, init) => {
        if (init?.body instanceof FormData) return Response.json({ id: "17" })
        type = JSON.parse(String(init?.body)).type
        return Response.json({ messages: [{ id: "18" }] })
      },
    })
    return type
  }
  expect(await typeOf("image/jpeg")).toBe("image")
  expect(await typeOf("image/webp")).toBe("document")
  expect(await typeOf("image/gif")).toBe("document")
  expect(await typeOf("video/mp4")).toBe("video")
  expect(await typeOf("video/webm")).toBe("document")
})

it("un límite de ritmo al enviar el archivo se puede reintentar; otro rechazo no", async () => {
  const send = (code: number) =>
    whatsappCloudApiAdapter.sendFile!(config, "wa:500", file, {
      fetch: async (_, init) =>
        init?.body instanceof FormData
          ? Response.json({ id: "17" })
          : Response.json({ error: { code, message: "x" } }, { status: 400 }),
    })
  await expect(send(130429)).rejects.toBeInstanceOf(ProviderThrottledError)
  await expect(send(80007)).rejects.toBeInstanceOf(ProviderThrottledError)
  const rejected = send(100)
  await expect(rejected).rejects.toBeInstanceOf(ProviderRejectedError)
  await expect(rejected).rejects.not.toBeInstanceOf(ProviderThrottledError)
})
