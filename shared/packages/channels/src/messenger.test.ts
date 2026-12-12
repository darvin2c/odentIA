import { createHmac } from "node:crypto"
import { expect, it } from "vitest"
import { type ContractFixtures, runAdapterContract } from "./contract.js"
import { messengerAdapter, verifyMetaChallenge } from "./meta-messaging.js"
import { ProviderRejectedError, ProviderThrottledError } from "./protocol.js"

const config = { pageId: "PAGE1", pageAccessToken: "TOKEN", appSecret: "appsecret123" }

function sig(rawBody: string): string {
  return `sha256=${createHmac("sha256", "appsecret123").update(rawBody, "utf8").digest("hex")}`
}

const textBody = JSON.stringify({
  object: "page",
  entry: [
    {
      id: "PAGE1",
      messaging: [
        {
          sender: { id: "PSID1" },
          recipient: { id: "PAGE1" },
          timestamp: 1727440000000,
          message: { mid: "mid.1", text: "Hola, ¿tienen citas?" },
        },
      ],
    },
  ],
})

const attachDeliverBody = JSON.stringify({
  object: "page",
  entry: [
    {
      id: "PAGE1",
      messaging: [
        {
          sender: { id: "PSID1" },
          recipient: { id: "PAGE1" },
          timestamp: 1727440001000,
          message: {
            mid: "mid.2",
            attachments: [{ type: "image", payload: { url: "https://cdn.example.com/foto.jpg" } }],
          },
        },
        {
          sender: { id: "PSID1" },
          recipient: { id: "PAGE1" },
          timestamp: 1727440002000,
          delivery: { mids: ["mid.out1"] },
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
    { name: "rechaza sin firma", headers: {}, rawBody: textBody, secret: "ignored", expect: false },
  ],
  parse: [
    {
      name: "texto de página",
      rawBody: textBody,
      expected: {
        messages: [
          {
            externalEventId: "mid.1",
            externalMessageId: "mid.1",
            externalThreadId: "msgr:PSID1",
            senderExternalId: "msgr:PSID1",
            content: { type: "text", text: "Hola, ¿tienen citas?" },
            sentAt: new Date(1727440000000).toISOString(),
          },
        ],
        statuses: [],
      },
    },
    {
      name: "adjunto + acuse de entrega",
      rawBody: attachDeliverBody,
      expected: {
        messages: [
          {
            externalEventId: "mid.2",
            externalMessageId: "mid.2",
            externalThreadId: "msgr:PSID1",
            senderExternalId: "msgr:PSID1",
            content: {
              type: "media",
              mediaExternalId: "https://cdn.example.com/foto.jpg",
              mimeType: "image/jpeg",
            },
            sentAt: new Date(1727440001000).toISOString(),
          },
        ],
        statuses: [{ externalMessageId: "mid.out1", status: "delivered" }],
      },
    },
    {
      name: "objeto ajeno se ignora",
      rawBody: JSON.stringify({ object: "instagram", entry: [] }),
      expected: { messages: [], statuses: [] },
    },
  ],
  send: [
    {
      name: "texto construye Send API",
      message: { to: "msgr:PSID1", kind: { type: "text", text: "Hola" } },
      respondWith: { recipient_id: "PSID1", message_id: "mid.out1" },
      expectUrl: "https://graph.facebook.com/v25.0/PAGE1/messages",
      expectBody: {
        recipient: { id: "PSID1" },
        messaging_type: "RESPONSE",
        message: { text: "Hola" },
      },
      expectExternalId: "mid.out1",
    },
    {
      name: "media construye attachment",
      message: {
        to: "PSID1",
        kind: {
          type: "media",
          media: {
            url: "https://files.example.com/rx.png",
            mimeType: "image/png",
            filename: "rx.png",
          },
        },
      },
      respondWith: { recipient_id: "PSID1", message_id: "mid.out2" },
      expectUrl: "https://graph.facebook.com/v25.0/PAGE1/messages",
      expectBody: {
        recipient: { id: "PSID1" },
        message: {
          attachment: { type: "image", payload: { url: "https://files.example.com/rx.png" } },
        },
      },
      expectExternalId: "mid.out2",
    },
  ],
}

it("pasa el contrato del adaptador Messenger", async () => {
  await runAdapterContract(messengerAdapter, fx)
})

it("ignora ecos propios y destinatarios ajenos", () => {
  const echo = JSON.stringify({
    object: "page",
    entry: [
      {
        id: "PAGE1",
        messaging: [
          {
            sender: { id: "PAGE1" },
            recipient: { id: "PSID1" },
            timestamp: 1727440000000,
            message: { mid: "mid.eco", text: "respuesta", is_echo: true },
          },
        ],
      },
    ],
  })
  expect(messengerAdapter.parseWebhook({ headers: {}, rawBody: echo, config })).toEqual({
    messages: [],
    statuses: [],
  })
  const other = JSON.stringify({
    object: "page",
    entry: [
      {
        id: "OTRA",
        messaging: [
          {
            sender: { id: "PSID9" },
            recipient: { id: "OTRA" },
            timestamp: 1727440000000,
            message: { mid: "mid.9", text: "hola" },
          },
        ],
      },
    ],
  })
  expect(messengerAdapter.parseWebhook({ headers: {}, rawBody: other, config })).toEqual({
    messages: [],
    statuses: [],
  })
})

it("rechaza plantillas y exige pageId", async () => {
  await expect(
    messengerAdapter.sendMessage(
      config,
      { to: "msgr:1", kind: { type: "template", name: "x", language: "es", params: [] } },
      { fetch },
    ),
  ).rejects.toThrow("plantillas")
  await expect(
    messengerAdapter.sendMessage(
      {},
      { to: "msgr:1", kind: { type: "text", text: "hola" } },
      { fetch },
    ),
  ).rejects.toThrow("pageId")
})

it("lo que Meta rechaza con su error no salió; un límite de ritmo se puede reintentar; un 5xx sigue siendo ambiguo", async () => {
  const send = (status: number, json: unknown) =>
    messengerAdapter.sendMessage(
      config,
      { to: "msgr:1", kind: { type: "text", text: "hola" } },
      {
        fetch: (async () => new Response(JSON.stringify(json), { status })) as typeof fetch,
      },
    )
  const outside = send(400, {
    error: { message: "(#10) This message is sent outside of allowed window", code: 10 },
  })
  await expect(outside).rejects.toBeInstanceOf(ProviderRejectedError)
  await expect(outside).rejects.not.toBeInstanceOf(ProviderThrottledError)
  await expect(
    send(400, {
      error: { message: "(#613) Calls to this api have exceeded the rate limit", code: 613 },
    }),
  ).rejects.toBeInstanceOf(ProviderThrottledError)
  await expect(
    send(500, { error: { message: "Unknown error", code: 1 } }),
  ).rejects.not.toBeInstanceOf(ProviderRejectedError)
  await expect(
    messengerAdapter.sendMessage(
      config,
      { to: "msgr:1", kind: { type: "template", name: "x", language: "es", params: [] } },
      { fetch },
    ),
  ).rejects.toBeInstanceOf(ProviderRejectedError)
})

it("challenge de verificación exige verify_token igual al secreto", () => {
  expect(
    verifyMetaChallenge({ mode: "subscribe", token: "secreto", challenge: "CH" }, "secreto"),
  ).toBe("CH")
  expect(
    verifyMetaChallenge({ mode: "subscribe", token: "otro", challenge: "CH" }, "secreto"),
  ).toBeNull()
})

it("validateConnection usa id y nombre de la página", async () => {
  const stub = (async () =>
    new Response(JSON.stringify({ id: "PAGE1", name: "Clínica Dental" }), {
      status: 200,
    })) as unknown as typeof fetch
  await expect(messengerAdapter.validateConnection(config, { fetch: stub })).resolves.toEqual({
    externalId: "PAGE1",
    displayName: "Clínica Dental",
  })
  const bad = (async () =>
    new Response(JSON.stringify({ error: { message: "Invalid token", code: 190 } }), {
      status: 401,
    })) as unknown as typeof fetch
  await expect(messengerAdapter.validateConnection(config, { fetch: bad })).rejects.toThrow(
    "validate falló",
  )
})

it("fetchMedia solo baja de los servidores de Meta y sigue hasta 2 redirecciones dentro de ellos", async () => {
  const pdf = new TextEncoder().encode("%PDF-1.4")
  const seen: { url: string; redirect: string | undefined }[] = []
  const stub = (async (url: unknown, init?: RequestInit) => {
    const href = String(url)
    seen.push({ url: href, redirect: init?.redirect })
    if (href === "https://lookaside.fbsbx.com/a")
      return new Response(null, {
        status: 302,
        headers: { location: "https://scontent.xx.fbcdn.net/b.pdf" },
      })
    if (href === "https://lookaside.fbsbx.com/fuera")
      return new Response(null, { status: 302, headers: { location: "https://evil.test/c.pdf" } })
    if (href.startsWith("https://lookaside.fbsbx.com/loop"))
      return new Response(null, {
        status: 302,
        headers: { location: `https://lookaside.fbsbx.com/loop${seen.length}` },
      })
    return new Response(pdf, { status: 200, headers: { "content-type": "application/pdf" } })
  }) as unknown as typeof fetch
  const got = await messengerAdapter.fetchMedia?.(config, "https://lookaside.fbsbx.com/a", {
    fetch: stub,
  })
  expect(got?.bytes).toEqual(pdf)
  expect(got?.filename).toBe("b.pdf")
  expect(seen.every((call) => call.redirect === "manual")).toBe(true)
  for (const url of [
    "https://evil.test/x.pdf",
    "http://scontent.xx.fbcdn.net/x.pdf",
    "https://fbcdn.net.evil.test/x.pdf",
    "https://127.0.0.1/x.pdf",
    "https://lookaside.fbsbx.com/fuera",
    "https://lookaside.fbsbx.com/loop",
  ]) {
    const before = seen.length
    await expect(messengerAdapter.fetchMedia?.(config, url, { fetch: stub })).rejects.toThrow()
    expect(
      seen
        .slice(before)
        .some((call) => call.url.includes("evil.test") || call.url.startsWith("http:")),
    ).toBe(false)
  }
})

it("fetchMedia con tope: corta lo que dice o resulta pesar más, y pasa el tiempo límite", async () => {
  const big = new Uint8Array(40)
  const signals: (AbortSignal | null | undefined)[] = []
  const stub = (async (url: unknown, init?: RequestInit) => {
    signals.push(init?.signal)
    const href = String(url)
    if (href.endsWith("/declarado"))
      return new Response(big, { headers: { "content-length": "999999999" } })
    // Sin content-length: el cuerpo llega a trozos y se corta al pasar el tope.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 10; i++) controller.enqueue(new Uint8Array(8))
        controller.close()
      },
    })
    return new Response(stream)
  }) as unknown as typeof fetch
  const deps = { fetch: stub, media: { maxBytes: 32, timeoutMs: 20_000 } }
  await expect(
    messengerAdapter.fetchMedia?.(config, "https://scontent.xx.fbcdn.net/declarado", deps),
  ).rejects.toThrow(/pesa más/)
  await expect(
    messengerAdapter.fetchMedia?.(config, "https://scontent.xx.fbcdn.net/trozos", deps),
  ).rejects.toThrow(/pesa más/)
  expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true)
  // Sin tope (las clínicas), baja entero.
  const whole = await messengerAdapter.fetchMedia?.(
    config,
    "https://scontent.xx.fbcdn.net/trozos",
    {
      fetch: stub,
    },
  )
  expect(whole?.bytes.byteLength).toBe(80)
})

it("messenger con el botón: lo respondido desde Meta Business Suite entra como respuesta del equipo; lo que salió de odentIA, no", () => {
  const button = { pageId: "PAGE1", pageAccessToken: "TOKEN", appId: "APP1" }
  const echoes = JSON.stringify({
    object: "page",
    entry: [
      {
        id: "PAGE1",
        messaging: [
          // Desde Meta Business Suite: otra app.
          {
            sender: { id: "PAGE1" },
            recipient: { id: "PSID1" },
            timestamp: 1727440000000,
            message: {
              mid: "mid.suite",
              text: "Sí, mañana a las 4",
              is_echo: true,
              app_id: 263902037430900,
            },
          },
          // Desde odentIA: ya está en la Bandeja.
          {
            sender: { id: "PAGE1" },
            recipient: { id: "PSID1" },
            timestamp: 1727440001000,
            message: { mid: "mid.nuestro", text: "Te esperamos", is_echo: true, app_id: "APP1" },
          },
          // Sin decir de qué app salió: podría ser uno nuestro, no entra.
          {
            sender: { id: "PAGE1" },
            recipient: { id: "PSID1" },
            timestamp: 1727440002000,
            message: { mid: "mid.sinapp", text: "Hola", is_echo: true },
          },
        ],
      },
    ],
  })
  const parsed = messengerAdapter.parseWebhook({ headers: {}, rawBody: echoes, config: button })
  expect(parsed.messages).toEqual([
    {
      externalEventId: "mid.suite",
      externalMessageId: "mid.suite",
      externalThreadId: "msgr:PSID1",
      senderExternalId: "msgr:PSID1",
      sentAt: new Date(1727440000000).toISOString(),
      fromBusinessApp: true,
      content: { type: "text", text: "Sí, mañana a las 4" },
    },
  ])
  // Sin el botón no se sabe cuál es la app de odentIA: ningún eco entra.
  expect(messengerAdapter.parseWebhook({ headers: {}, rawBody: echoes, config }).messages).toEqual(
    [],
  )
})

it("Messenger responde citando: `reply_to.mid` junto a `message`, con `messaging_type`", async () => {
  const sent: unknown[] = []
  const stub = (async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ recipient_id: "PSID1", message_id: "mid.r" }), {
      status: 200,
    })
  }) as unknown as typeof fetch
  await messengerAdapter.sendMessage(
    config,
    { to: "msgr:PSID1", kind: { type: "text", text: "Sí, hay citas" }, replyToExternalId: "mid.1" },
    { fetch: stub },
  )
  await messengerAdapter.sendMessage(
    config,
    { to: "msgr:PSID1", kind: { type: "text", text: "Hola" } },
    { fetch: stub },
  )
  // Un botón tocado (postback) no es un mensaje de Meta: el texto sale sin cita.
  await messengerAdapter.sendMessage(
    config,
    {
      to: "msgr:PSID1",
      kind: { type: "text", text: "Listo" },
      replyToExternalId: "AGENDAR:1727440000000",
    },
    { fetch: stub },
  )
  expect(sent).toEqual([
    {
      recipient: { id: "PSID1" },
      messaging_type: "RESPONSE",
      message: { text: "Sí, hay citas" },
      reply_to: { mid: "mid.1" },
    },
    { recipient: { id: "PSID1" }, messaging_type: "RESPONSE", message: { text: "Hola" } },
    { recipient: { id: "PSID1" }, messaging_type: "RESPONSE", message: { text: "Listo" } },
  ])
})

it("Messenger: un mensaje que cita otro trae su `mid` como `replyToExternalId`", () => {
  const raw = JSON.stringify({
    object: "page",
    entry: [
      {
        id: "PAGE1",
        messaging: [
          {
            sender: { id: "PSID1" },
            recipient: { id: "PAGE1" },
            timestamp: 1727440000000,
            message: {
              mid: "mid.2",
              text: "Ese día no puedo",
              reply_to: { mid: "mid.out1", is_self_reply: false },
            },
          },
        ],
      },
    ],
  })
  const parsed = messengerAdapter.parseWebhook({ headers: {}, rawBody: raw, config })
  expect(parsed.messages.map((m) => [m.externalMessageId, m.replyToExternalId])).toEqual([
    ["mid.2", "mid.out1"],
  ])
})
