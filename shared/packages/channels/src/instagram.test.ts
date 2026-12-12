import { createHmac } from "node:crypto"
import { expect, it } from "vitest"
import { type ContractFixtures, runAdapterContract } from "./contract.js"
import { configureMetaGraphVersion } from "./meta-graph.js"
import { instagramAdapter, refreshInstagramLoginToken } from "./meta-messaging.js"
import {
  ConnectionRejectedError,
  ProviderRejectedError,
  ProviderThrottledError,
} from "./protocol.js"

// Flujo Instagram API con Instagram Login (docs primarias):
// host graph.instagram.com, token de usuario de Instagram,
// POST /{IG-ID}/messages sin messaging_type.
const config = { instagramId: "IG1", accessToken: "TOKEN", appSecret: "appsecret123" }

function sig(rawBody: string): string {
  return `sha256=${createHmac("sha256", "appsecret123").update(rawBody, "utf8").digest("hex")}`
}

const textBody = JSON.stringify({
  object: "instagram",
  entry: [
    {
      id: "IG1",
      messaging: [
        {
          sender: { id: "IGSID9" },
          recipient: { id: "IG1" },
          timestamp: 1727440000000,
          message: { mid: "mid.ig1", text: "¿Hacen ortodoncia?" },
        },
      ],
    },
  ],
})

const fx: ContractFixtures = {
  config,
  capabilities: {
    templates: false,
    media: true,
    interactive: false,
    readReceipts: true,
    edit: false,
  },
  verify: [
    {
      name: "acepta firma HMAC correcta",
      headers: { "x-hub-signature-256": sig(textBody) },
      rawBody: textBody,
      secret: "ignored",
      expect: true,
    },
    {
      name: "rechaza firma incorrecta",
      headers: { "x-hub-signature-256": "sha256=00firma_invalida" },
      rawBody: textBody,
      secret: "ignored",
      expect: false,
    },
  ],
  parse: [
    {
      name: "texto de instagram",
      rawBody: textBody,
      expected: {
        messages: [
          {
            externalEventId: "mid.ig1",
            externalMessageId: "mid.ig1",
            externalThreadId: "ig:IGSID9",
            senderExternalId: "ig:IGSID9",
            content: { type: "text", text: "¿Hacen ortodoncia?" },
            sentAt: new Date(1727440000000).toISOString(),
          },
        ],
        statuses: [],
      },
    },
    {
      name: "objeto page se ignora",
      rawBody: JSON.stringify({ object: "page", entry: [] }),
      expected: { messages: [], statuses: [] },
    },
  ],
  send: [
    {
      name: "texto va a IG-ID/messages sin messaging_type",
      message: { to: "ig:IGSID9", kind: { type: "text", text: "Hola" } },
      respondWith: { recipient_id: "IGSID9", message_id: "mid.igout1" },
      expectUrl: "https://graph.instagram.com/v25.0/IG1/messages",
      expectBody: {
        recipient: { id: "IGSID9" },
        message: { text: "Hola" },
      },
      expectExternalId: "mid.igout1",
    },
    {
      name: "video construye attachment",
      message: {
        to: "ig:IGSID9",
        kind: {
          type: "media",
          media: {
            url: "https://files.example.com/video.mp4",
            mimeType: "video/mp4",
            filename: "video.mp4",
          },
        },
      },
      respondWith: { recipient_id: "IGSID9", message_id: "mid.igout2" },
      expectUrl: "https://graph.instagram.com/v25.0/IG1/messages",
      expectBody: {
        recipient: { id: "IGSID9" },
        message: {
          attachment: { type: "video", payload: { url: "https://files.example.com/video.mp4" } },
        },
      },
      expectExternalId: "mid.igout2",
    },
    {
      name: "pdf admitido como file",
      message: {
        to: "ig:IGSID9",
        kind: {
          type: "media",
          media: {
            url: "https://f.example.com/a.pdf",
            mimeType: "application/pdf",
            filename: "a.pdf",
          },
        },
      },
      respondWith: { recipient_id: "IGSID9", message_id: "mid.igout3" },
      expectUrl: "https://graph.instagram.com/v25.0/IG1/messages",
      expectBody: {
        recipient: { id: "IGSID9" },
        message: { attachment: { type: "file", payload: { url: "https://f.example.com/a.pdf" } } },
      },
      expectExternalId: "mid.igout3",
    },
  ],
}

it("pasa el contrato del adaptador Instagram", async () => {
  await runAdapterContract(instagramAdapter, fx)
})

it("rechaza texto mayor a 1000 bytes y exige instagramId", async () => {
  await expect(
    instagramAdapter.sendMessage(
      config,
      { to: "ig:1", kind: { type: "text", text: "a".repeat(1001) } },
      { fetch },
    ),
  ).rejects.toBeInstanceOf(ProviderRejectedError)
  await expect(
    instagramAdapter.sendMessage(
      {},
      { to: "ig:1", kind: { type: "text", text: "hola" } },
      { fetch },
    ),
  ).rejects.toThrow("instagramId")
})

it("lo que Instagram rechaza con su error no salió, y su límite de ritmo se puede reintentar", async () => {
  const send = (status: number, json: unknown) =>
    instagramAdapter.sendMessage(
      config,
      { to: "ig:1", kind: { type: "text", text: "hola" } },
      {
        fetch: (async () => new Response(JSON.stringify(json), { status })) as typeof fetch,
      },
    )
  const rejected = send(400, { error: { message: "(#100) No matching user found", code: 100 } })
  await expect(rejected).rejects.toBeInstanceOf(ProviderRejectedError)
  await expect(rejected).rejects.toThrow("No matching user found")
  await expect(
    send(400, { error: { message: "Application request limit reached", code: 4 } }),
  ).rejects.toBeInstanceOf(ProviderThrottledError)
  await expect(send(502, null)).rejects.not.toBeInstanceOf(ProviderRejectedError)
})

it("Instagram usa la misma versión de Meta que WhatsApp y el botón de Facebook", async () => {
  const urls: string[] = []
  const stub = (async (url: string) => {
    urls.push(String(url))
    return new Response(JSON.stringify({ recipient_id: "IGSID9", message_id: "mid.v26" }), {
      status: 200,
    })
  }) as unknown as typeof fetch
  configureMetaGraphVersion("v26.0")
  try {
    await instagramAdapter.sendMessage(
      config,
      { to: "ig:IGSID9", kind: { type: "text", text: "Hola" } },
      { fetch: stub },
    )
  } finally {
    configureMetaGraphVersion(null)
  }
  expect(urls).toEqual(["https://graph.instagram.com/v26.0/IG1/messages"])
})

it("validateConnection usa username de la cuenta", async () => {
  const stub = (async () =>
    new Response(JSON.stringify({ id: "IG1", username: "clinica.dental" }), {
      status: 200,
    })) as unknown as typeof fetch
  await expect(instagramAdapter.validateConnection(config, { fetch: stub })).resolves.toEqual({
    externalId: "IG1",
    displayName: "@clinica.dental",
  })
})

it("instagram a mano: renueva la clave con ella misma; si ya no sirve, lo dice", async () => {
  const calls: string[] = []
  const ok = (async (input: string | URL | Request) => {
    calls.push(String(input))
    return new Response(
      JSON.stringify({ access_token: "NUEVA", token_type: "bearer", expires_in: 5183944 }),
      { status: 200 },
    )
  }) as typeof fetch
  await expect(refreshInstagramLoginToken("VIEJA", { fetch: ok })).resolves.toEqual({
    accessToken: "NUEVA",
    expiresInSeconds: 5183944,
  })
  expect(calls[0]).toBe(
    "https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=VIEJA",
  )
  const dead = (async () =>
    new Response(
      JSON.stringify({ error: { message: "Error validating access token", code: 190 } }),
      { status: 400 },
    )) as unknown as typeof fetch
  await expect(refreshInstagramLoginToken("VIEJA", { fetch: dead })).rejects.toBeInstanceOf(
    ConnectionRejectedError,
  )
})

it("Instagram: cada adjunto es un mensaje (el primero conserva el mid), y read.mid marca leído", () => {
  const raw = JSON.stringify({
    object: "instagram",
    entry: [
      {
        id: "IG1",
        messaging: [
          {
            sender: { id: "IGSID9" },
            recipient: { id: "IG1" },
            timestamp: 1727440000000,
            message: {
              mid: "mid.fotos",
              attachments: [
                { type: "image", payload: { url: "https://scontent.cdninstagram.com/a.jpg" } },
                { type: "image", payload: { url: "https://scontent.cdninstagram.com/b.jpg" } },
                { type: "video", payload: { url: "https://scontent.cdninstagram.com/c.mp4" } },
              ],
            },
          },
          {
            sender: { id: "IGSID9" },
            recipient: { id: "IG1" },
            timestamp: 1727440001000,
            read: { mid: "mid.out1" },
          },
        ],
      },
    ],
  })
  const parsed = instagramAdapter.parseWebhook({ headers: {}, rawBody: raw, config })
  expect(parsed.messages.map((m) => [m.externalMessageId, m.externalEventId])).toEqual([
    ["mid.fotos", "mid.fotos"],
    ["mid.fotos#1", "mid.fotos#1"],
    ["mid.fotos#2", "mid.fotos#2"],
  ])
  expect(
    parsed.messages.map((m) => (m.content.type === "media" ? m.content.mediaExternalId : "")),
  ).toEqual([
    "https://scontent.cdninstagram.com/a.jpg",
    "https://scontent.cdninstagram.com/b.jpg",
    "https://scontent.cdninstagram.com/c.mp4",
  ])
  expect(parsed.statuses).toEqual([{ externalMessageId: "mid.out1", status: "read" }])
})

it("un rechazo de Instagram lleva el código de Meta, y los límites de ritmo de WhatsApp y páginas se reintentan", async () => {
  const send = (code: number) =>
    instagramAdapter.sendMessage(
      config,
      { to: "ig:1", kind: { type: "text", text: "hola" } },
      {
        fetch: (async () =>
          new Response(JSON.stringify({ error: { message: "x", code } }), {
            status: 400,
          })) as typeof fetch,
      },
    )
  await expect(send(100)).rejects.toMatchObject({ name: "ProviderRejectedError", code: 100 })
  for (const code of [4, 17, 32, 613, 80001, 80004, 80006, 80007]) {
    await expect(send(code)).rejects.toMatchObject({ name: "ProviderThrottledError", code })
  }
})

it("Instagram: si Meta no responde a tiempo el envío queda ambiguo, no rechazado", async () => {
  let signal: AbortSignal | null | undefined
  const stub = (async (_url: unknown, init?: RequestInit) => {
    signal = init?.signal
    throw new DOMException("timeout", "TimeoutError")
  }) as unknown as typeof fetch
  const sent = instagramAdapter.sendMessage(
    config,
    { to: "ig:1", kind: { type: "text", text: "hola" } },
    { fetch: stub },
  )
  await expect(sent).rejects.toThrow(/no respondió a tiempo/)
  await expect(sent).rejects.not.toBeInstanceOf(ProviderRejectedError)
  expect(signal).toBeInstanceOf(AbortSignal)
})

it("Instagram con el inicio de sesión unificado: envía y comprueba por graph.facebook.com al IG-ID, con la clave de la integración", async () => {
  const calls: Array<{ url: string; auth: string | null }> = []
  const stub = (async (url: string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      auth: ((init?.headers ?? {}) as Record<string, string>)["Authorization"] ?? null,
    })
    const body = String(url).includes("/messages")
      ? { recipient_id: "IGSID9", message_id: "mid.u" }
      : { id: "IG1", username: "clinica.dental" }
    return new Response(JSON.stringify(body), { status: 200 })
  }) as unknown as typeof fetch
  const unified = { instagramId: "IG1", via: "unified", accessToken: "BISU", appSecret: "" }
  configureMetaGraphVersion("v26.0")
  try {
    await instagramAdapter.sendMessage(
      unified,
      { to: "ig:IGSID9", kind: { type: "text", text: "Hola" } },
      { fetch: stub },
    )
    await expect(instagramAdapter.validateConnection(unified, { fetch: stub })).resolves.toEqual({
      externalId: "IG1",
      displayName: "@clinica.dental",
    })
  } finally {
    configureMetaGraphVersion(null)
  }
  expect(calls[0]!.url).toBe("https://graph.facebook.com/v26.0/IG1/messages")
  expect(calls[1]!.url.startsWith("https://graph.facebook.com/v26.0/IG1?")).toBe(true)
  expect(calls.every((c) => c.auth === "Bearer BISU" || c.url.includes("access_token=BISU"))).toBe(
    true,
  )
})

it("Instagram responde citando: `reply_to.mid` junto a `message`, en las tres formas de conectar", async () => {
  const sent: Array<{ url: string; body: unknown }> = []
  const stub = (async (url: string, init?: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify({ recipient_id: "IGSID9", message_id: "mid.r" }), {
      status: 200,
    })
  }) as unknown as typeof fetch
  const withPage = { instagramId: "IG1", pageId: "PAGE1", pageAccessToken: "PTOKEN", appSecret: "" }
  const unified = { instagramId: "IG1", via: "unified", accessToken: "BISU", appSecret: "" }
  configureMetaGraphVersion("v26.0")
  try {
    for (const cfg of [config, withPage, unified]) {
      await instagramAdapter.sendMessage(
        cfg,
        {
          to: "ig:IGSID9",
          kind: { type: "text", text: "Sí, el jueves" },
          replyToExternalId: "mid.ig1",
        },
        { fetch: stub },
      )
    }
    // Un adjunto que llegó junto a otros se guarda como `mid#n`: Meta solo conoce el `mid`.
    await instagramAdapter.sendMessage(
      config,
      {
        to: "ig:IGSID9",
        kind: { type: "text", text: "Esa foto" },
        replyToExternalId: "mid.fotos#2",
      },
      { fetch: stub },
    )
    await instagramAdapter.sendMessage(
      config,
      { to: "ig:IGSID9", kind: { type: "text", text: "Sin cita" } },
      { fetch: stub },
    )
  } finally {
    configureMetaGraphVersion(null)
  }
  expect(sent.map((s) => s.url)).toEqual([
    "https://graph.instagram.com/v26.0/IG1/messages",
    "https://graph.facebook.com/v26.0/PAGE1/messages",
    "https://graph.facebook.com/v26.0/IG1/messages",
    "https://graph.instagram.com/v26.0/IG1/messages",
    "https://graph.instagram.com/v26.0/IG1/messages",
  ])
  const quoted = {
    recipient: { id: "IGSID9" },
    message: { text: "Sí, el jueves" },
    reply_to: { mid: "mid.ig1" },
  }
  expect(sent.slice(0, 3).map((s) => s.body)).toEqual([quoted, quoted, quoted])
  expect(sent[3]!.body).toEqual({
    recipient: { id: "IGSID9" },
    message: { text: "Esa foto" },
    reply_to: { mid: "mid.fotos" },
  })
  expect(sent[4]!.body).toEqual({ recipient: { id: "IGSID9" }, message: { text: "Sin cita" } })
})

it("Instagram: un mensaje que cita otro trae su `mid` como `replyToExternalId`", () => {
  const raw = JSON.stringify({
    object: "instagram",
    entry: [
      {
        id: "IG1",
        messaging: [
          {
            sender: { id: "IGSID9" },
            recipient: { id: "IG1" },
            timestamp: 1727440000000,
            message: {
              mid: "mid.r2",
              text: "¿Y ese precio?",
              reply_to: { mid: "mid.out7", is_self_reply: false },
            },
          },
        ],
      },
    ],
  })
  const parsed = instagramAdapter.parseWebhook({ headers: {}, rawBody: raw, config })
  expect(parsed.messages).toHaveLength(1)
  expect(parsed.messages[0]!.replyToExternalId).toBe("mid.out7")
  const plain = instagramAdapter.parseWebhook({ headers: {}, rawBody: textBody, config })
  expect(plain.messages[0]!.replyToExternalId).toBeUndefined()
})
