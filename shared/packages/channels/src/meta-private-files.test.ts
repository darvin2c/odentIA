import { expect, it } from "vitest"
import { instagramAdapter, messengerAdapter } from "./meta-messaging.js"
import { ProviderRejectedError } from "./protocol.js"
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
