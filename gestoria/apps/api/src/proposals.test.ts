/**
 * La IA de fotos contra una base real, un token firmado como el de la cuenta, un almacenamiento en
 * memoria y un modelo controlado (nunca la red): qué ve el modelo, qué propuestas quedan y cuáles
 * se descartan, quién puede pedirlas y usarlas, que usar pasa por la operación de siempre con su
 * historial, el tope del día, lo que pasa si la IA falla, la carga (juntar fotos y «Crear») y las
 * reglas de la base.
 */

import { randomUUID } from "node:crypto"
import {
  aiLook,
  aiProposal,
  contractOutbox,
  productColor,
  productEvent,
  productPhoto,
  store,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import sharp from "sharp"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { memoryStorage } from "./files.js"
import { type ChatRequest, ModelError, type ModelReply, scriptedModel } from "./sofi/model.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let jwk: JWK
let app: ReturnType<typeof createApp>
let tight: ReturnType<typeof createApp>
const storage = memoryStorage()
const steps: ((request: ChatRequest) => Partial<ModelReply> | Promise<Partial<ModelReply>>)[] = []
const model = scriptedModel(steps, "gpt-6-luna")

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`

async function tokenFor(who: Who) {
  const p = people[who]
  const iat = Math.floor(Date.now() / 1000)
  return new SignJWT({ email: p.email, emailVerified: true, name: p.name, image: null })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject(p.id)
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(privateKey)
}

async function call(
  who: Who,
  method: string,
  path: string,
  body?: unknown,
  raw?: { type: string; data: Uint8Array },
  on = app,
  signal?: AbortSignal,
) {
  const headers: Record<string, string> = {
    origin: WEB,
    authorization: `Bearer ${await tokenFor(who)}`,
    "content-type": raw?.type ?? "application/json",
  }
  const response = await on.request(`https://servidor.gestoria.test${path}`, {
    method,
    headers,
    ...(raw ? { body: raw.data } : body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(signal ? { signal } : {}),
  })
  const text = await response.text()
  // biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
  let json: Record<string, any> = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {}
  return { status: response.status, json }
}

const jpeg = async (r: number, g: number, b: number) =>
  new Uint8Array(
    await sharp({ create: { width: 600, height: 600, channels: 3, background: { r, g, b } } })
      .jpeg()
      .toBuffer(),
  )

/** Lo que respondería el modelo al mirar un producto, con lo que cada prueba cambia. */
function lookReply(over: Record<string, unknown> = {}) {
  return {
    content: JSON.stringify({
      mismo_producto: true,
      aviso: null,
      leido: [],
      nombre: { valor: "Zapatilla de lona", porque: "Se ve en la foto 1" },
      categoria: { valor: "Zapatillas", porque: "Por la forma" },
      rubro: null,
      colores: [{ nombre: "Negra", hex: "#1F1F1F", hex2: null, fotos: [1, 2], porque: "Foto 1" }],
      datos: [
        { clave: "material", valor: "lona", de: "foto", porque: "Se ve la trama" },
        // Cómo calza no se ve en una foto: se descarta y se pregunta.
        { clave: "horma", valor: "Normal", de: "foto", porque: "Parece" },
        { clave: "talla", valor: "38", de: "foto", porque: "?" },
      ],
      palabras: ["zapatilla", "lona", "negra", "cómoda"],
      tipo_nuevo: null,
      frase: null,
      ocasiones: [],
      descripcion: { parrafo: "Zapatilla negra de lona, con pasadores blancos.", puntos: [] },
      ...over,
    }),
    usage: { input: 2000, cached: 0, output: 300 },
  }
}

let zapatilla = ""
let fotos: string[] = []

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const deps = {
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    storage,
    photosModel: model,
  }
  app = createApp({ ...deps, photosCapPerDay: 50 })
  tight = createApp({ ...deps, photosCapPerDay: 2 })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  const created = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla",
    listPriceCents: 12900,
    options: [{ name: "Talla", values: ["38", "39"] }],
  })
  zapatilla = created.json.product.id
  await call("rosa", "PATCH", `${base}/products/${zapatilla}`, { industry: "footwear" })
  fotos = []
  for (const color of [[30, 30, 30] as const, [40, 40, 40] as const]) {
    const up = await call("rosa", "POST", `${base}/products/${zapatilla}/photos`, undefined, {
      type: "image/jpeg",
      data: await jpeg(color[0], color[1], color[2]),
    })
    fotos.push(up.json.photo.id)
  }
})

afterAll(async () => {
  await db?.stop()
})

describe("la IA mira las fotos de un producto y propone", () => {
  it("quien vende ve, pero no pide ni usa; quien cambia el catálogo pide", async () => {
    expect((await call("lucia", "POST", `${base}/products/${zapatilla}/ai`)).status).toBe(403)
    const seen = await call("lucia", "GET", `${base}/products/${zapatilla}/ai`)
    expect(seen.status).toBe(200)
    expect(seen.json).toMatchObject({ proposals: [], canDecide: false })
    expect(seen.json.cap).toMatchObject({ available: true, used: 0, cap: 50, left: 50 })
  })

  it("propone solo lo que pasa la revisión y pregunta lo que no se ve; nunca el precio", async () => {
    steps.push(() => lookReply())
    const asked = await call("rosa", "POST", `${base}/products/${zapatilla}/ai`)
    expect(asked.status).toBe(200)
    // Lo que vio el modelo: las reglas como mensaje de sistema y las fotos, sin la tienda.
    const request = model.requests.at(-1)!
    expect(request.messages[0]).toMatchObject({ role: "system" })
    expect(String(request.messages[0]!.content)).toContain("Nunca propones el precio")
    const parts = request.messages[1]!.content as { type: string }[]
    expect(parts.filter((p) => p.type === "image_url")).toHaveLength(2)
    expect(request.responseFormat?.json_schema.strict).toBe(true)
    expect(JSON.stringify(request.messages)).not.toContain("12900")

    const byField = Object.fromEntries(
      asked.json.proposals.map((p: { field: string; value: unknown }) => [p.field, p.value]),
    )
    expect(byField).toMatchObject({
      name: "Zapatilla de lona",
      category: "Zapatillas",
      "field:material": "Lona",
      color: { name: "negra", hex: "#1f1f1f", hex2: null, photos: fotos },
      keywords: ["zapatilla", "lona", "negra"],
      description: "Zapatilla negra de lona, con pasadores blancos.",
      "question:horma": null,
    })
    // Lo que no se ve no se propone: ni cómo calza, ni un dato que no está en la plantilla.
    expect(byField).not.toHaveProperty("field:horma")
    expect(byField).not.toHaveProperty("field:talla")
    expect(byField).not.toHaveProperty("precio")
    const question = asked.json.proposals.find(
      (p: { field: string }) => p.field === "question:horma",
    )
    expect(question.reason).toBe("¿Cómo calza? No se ve en las fotos.")
    // El costo y lo que miró quedan anotados.
    const [look] = await db.ownerDb.select().from(aiLook).where(eq(aiLook.productId, zapatilla))
    expect(look).toMatchObject({
      state: "done",
      photos: 2,
      model: "gpt-6-luna",
      inputTokens: 2000,
      outputTokens: 300,
      costMicros: 350,
      requestedBy: "u-rosa",
    })
    // Sale del saldo del plan: un aviso a la administración, con la mirada como clave.
    const [usage] = await db.ownerDb
      .select()
      .from(contractOutbox)
      .where(eq(contractOutbox.id, look!.id))
    expect(usage).toMatchObject({
      storeId,
      type: "usage.counted",
      dedupe: `photo_ai:${look!.id}`,
      payload: {
        type: "usage.counted",
        data: { account: storeId, kind: "photo_ai", look: look!.id, photos: 2, costMicros: 350 },
      },
    })
    // Nada cambió en la ficha.
    const detail = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    expect(detail).toMatchObject({ name: "Zapatilla", industryData: {}, keywords: [] })
  })

  const lastEvent = async () =>
    (
      await db.ownerDb
        .select()
        .from(productEvent)
        .where(eq(productEvent.productId, zapatilla))
        .orderBy(desc(productEvent.createdAt), desc(productEvent.id))
        .limit(1)
    )[0]

  const proposalOf = async (field: string) =>
    (await call("rosa", "GET", `${base}/products/${zapatilla}/ai`)).json.proposals.find(
      (p: { field: string }) => p.field === field,
    ) as { id: string; value: unknown }

  it("usar pasa por la ficha, queda en su historial y a nombre de quien la usó", async () => {
    const name = await proposalOf("name")
    expect((await call("lucia", "POST", `${base}/ai/proposals/${name.id}/use`, {})).status).toBe(
      403,
    )
    const used = await call("rosa", "POST", `${base}/ai/proposals/${name.id}/use`, {})
    expect(used.status).toBe(200)
    expect(used.json.result.name).toBe("Zapatilla de lona")
    const [row] = await db.ownerDb.select().from(aiProposal).where(eq(aiProposal.id, name.id))
    expect(row).toMatchObject({ state: "used", decidedBy: "u-rosa", appliedValue: null })
    const events = await db.ownerDb
      .select()
      .from(productEvent)
      .where(eq(productEvent.productId, zapatilla))
    expect(events.at(-1)).toMatchObject({
      action: "changed",
      reason: "Propuesta de la IA",
      changes: [{ field: "name", from: "Zapatilla", to: "Zapatilla de lona" }],
    })
    // Una ya decidida no se vuelve a usar.
    const again = await call("rosa", "POST", `${base}/ai/proposals/${name.id}/use`, {})
    expect(again.status).toBe(409)
  })

  it("«Cambiar» guarda lo que eligió la persona, con la regla de la plantilla", async () => {
    const material = await proposalOf("field:material")
    const bad = await call("rosa", "POST", `${base}/ai/proposals/${material.id}/use`, {
      value: "Plástico",
    })
    expect(bad.status).toBe(400)
    const changed = await call("rosa", "POST", `${base}/ai/proposals/${material.id}/use`, {
      value: "Sintético",
    })
    expect(changed.status).toBe(200)
    expect(changed.json.result.industryData).toMatchObject({ material: "Sintético" })
    const [row] = await db.ownerDb.select().from(aiProposal).where(eq(aiProposal.id, material.id))
    expect(row).toMatchObject({ state: "changed", appliedValue: "Sintético" })
    // Lo que eligió ella es suyo: el historial no lo anota como «Propuesta de la IA».
    expect(await lastEvent()).toMatchObject({ action: "changed", reason: null })
  })

  it("el color se usa con «Tallas y stock»: su hex, su foto y las fotos de ese color", async () => {
    const color = await proposalOf("color")
    const used = await call("rosa", "POST", `${base}/ai/proposals/${color.id}/use`, {})
    expect(used.status).toBe(200)
    expect(used.json.result.options).toEqual([
      { name: "Color", values: ["negra"] },
      { name: "Talla", values: ["38", "39"] },
    ])
    const [look] = await db.ownerDb
      .select()
      .from(productColor)
      .where(eq(productColor.productId, zapatilla))
    expect(look).toMatchObject({ value: "negra", hex: "#1f1f1f", photoId: fotos[0] })
    const photos = await db.ownerDb
      .select({ colorId: productPhoto.colorId })
      .from(productPhoto)
      .where(eq(productPhoto.productId, zapatilla))
    expect(photos.every((p) => p.colorId === look!.id)).toBe(true)
  })

  it("una pregunta se responde al usarla; descartar no cambia nada", async () => {
    const pregunta = await proposalOf("question:horma")
    expect((await call("rosa", "POST", `${base}/ai/proposals/${pregunta.id}/use`, {})).status).toBe(
      400,
    )
    expect(
      (await call("rosa", "POST", `${base}/ai/proposals/${pregunta.id}/use`, { value: "  " }))
        .status,
    ).toBe(400)
    const answered = await call("rosa", "POST", `${base}/ai/proposals/${pregunta.id}/use`, {
      value: "Chico",
    })
    expect(answered.json.result.industryData).toMatchObject({ horma: "Chico" })
    // La respuesta es de quien respondió: no queda como «Propuesta de la IA».
    expect(await lastEvent()).toMatchObject({
      action: "changed",
      actorUserId: "u-rosa",
      reason: null,
    })
    const words = await proposalOf("keywords")
    const dropped = await call("rosa", "POST", `${base}/ai/proposals/${words.id}/discard`)
    expect(dropped.json).toEqual({ id: words.id, state: "discarded" })
    const detail = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    expect(detail.keywords).toEqual([])
  })

  it("«Aplicar todos» usa lo que espera y deja las preguntas", async () => {
    const all = await call("rosa", "POST", `${base}/products/${zapatilla}/ai/apply-all`)
    expect(all.status).toBe(200)
    expect(all.json).toMatchObject({ applied: 2, skipped: [] })
    expect(all.json.product).toMatchObject({
      category: "Zapatillas",
      description: "Zapatilla negra de lona, con pasadores blancos.",
    })
    const left = (await call("rosa", "GET", `${base}/products/${zapatilla}/ai`)).json.proposals
    expect(left.every((p: { kind: string }) => p.kind === "question")).toBe(true)
    // La pregunta por el material ya no está: el dato ya tiene valor.
    expect(left.map((p: { field: string }) => p.field)).not.toContain("question:material")
  })

  it("descarta lo inventado: cifras que no se leen, cualidades, precio y materiales que se preguntan", async () => {
    steps.push(() =>
      lookReply({
        nombre: { valor: "Zapatilla 2750 a S/ 129", porque: "?" },
        datos: [],
        palabras: ["original"],
        descripcion: { parrafo: "Zapatilla de cuero, muy cómoda.", puntos: [] },
        colores: [{ nombre: "roja", hex: "rojo", hex2: null, fotos: [9], porque: "?" }],
      }),
    )
    const asked = await call("rosa", "POST", `${base}/products/${zapatilla}/ai`, { all: true })
    expect(asked.status).toBe(200)
    const fields = asked.json.proposals.map((p: { field: string }) => p.field)
    expect(fields).not.toContain("name")
    expect(fields).not.toContain("description")
    expect(fields).not.toContain("keywords")
    expect(fields).not.toContain("color")
  })

  it("si la IA falla se dice, y no cuenta para el tope", async () => {
    const before = (await call("rosa", "GET", `${base}/ai`)).json.cap.used
    steps.push(() => {
      throw new ModelError("El proveedor respondió 500", 500)
    })
    const failed = await call("rosa", "POST", `${base}/products/${zapatilla}/ai`, { all: true })
    expect(failed.status).toBe(502)
    expect(failed.json.error.message).toMatch(/La IA no respondió/)
    expect((await call("rosa", "GET", `${base}/ai`)).json.cap.used).toBe(before)
  })

  it("cualquier error al mirar cierra lo que miraba; una respuesta ilegible se paga y cuenta", async () => {
    const before = (await call("rosa", "GET", `${base}/ai`)).json.cap.used
    steps.push(() => {
      throw new TypeError("fetch failed")
    })
    const down = await call("rosa", "POST", `${base}/products/${zapatilla}/ai`, { all: true })
    expect(down.status).toBe(502)
    steps.push(() => ({ content: "{ no es json", usage: { input: 1500, cached: 0, output: 20 } }))
    const garbled = await call("rosa", "POST", `${base}/products/${zapatilla}/ai`, { all: true })
    expect(garbled.status).toBe(502)
    expect(garbled.json.error.message).toBe("La IA respondió algo que no se pudo leer")
    const looks = await db.ownerDb
      .select()
      .from(aiLook)
      .where(and(eq(aiLook.productId, zapatilla), eq(aiLook.state, "failed")))
    expect(looks.some((l) => l.outputTokens === 20 && l.costMicros === 160)).toBe(true)
    expect(looks.every((l) => l.finishedAt)).toBe(true)
    // Lo que se pagó se avisa; lo que no respondió, no.
    const charged = await db.ownerDb
      .select({ id: contractOutbox.id })
      .from(contractOutbox)
      .where(eq(contractOutbox.type, "usage.counted"))
    const ids = new Set(charged.map((c) => c.id))
    expect(looks.filter((l) => ids.has(l.id)).map((l) => l.outputTokens)).toEqual([20])
    expect((await call("rosa", "GET", `${base}/ai`)).json.cap.used).toBe(before + 2)
  })

  it("«Detener» corta la consulta: no propone nada ni sale del saldo; lo ya respondido se guarda", async () => {
    const lastLook = async () =>
      (
        await db.ownerDb
          .select()
          .from(aiLook)
          .where(eq(aiLook.productId, zapatilla))
          .orderBy(desc(aiLook.requestedAt))
          .limit(1)
      )[0]!
    const waiting = async () =>
      (
        await db.ownerDb
          .select({ id: aiProposal.id })
          .from(aiProposal)
          .where(and(eq(aiProposal.productId, zapatilla), eq(aiProposal.state, "proposed")))
      ).length
    const charged = async (lookId: string) =>
      (
        await db.ownerDb
          .select({ id: contractOutbox.id })
          .from(contractOutbox)
          .where(and(eq(contractOutbox.type, "usage.counted"), eq(contractOutbox.id, lookId)))
      ).length
    const before = (await call("rosa", "GET", `${base}/ai`)).json.cap.used
    const proposed = await waiting()

    // La persona toca «Detener» mientras la IA mira: la consulta al modelo recibe el corte.
    const cut = new AbortController()
    steps.push((request) => {
      cut.abort()
      expect(request.signal?.aborted).toBe(true)
      throw new DOMException("This operation was aborted", "AbortError")
    })
    await call(
      "rosa",
      "POST",
      `${base}/products/${zapatilla}/ai`,
      { all: true },
      undefined,
      app,
      cut.signal,
    )
    const stopped = await lastLook()
    expect(stopped).toMatchObject({
      state: "failed",
      failure: "Se cortó antes de que terminara",
      outputTokens: null,
    })
    expect(await waiting()).toBe(proposed)
    // Cortar antes de que responda no sale del saldo ni cuenta en las fotos del día.
    expect(await charged(stopped.id)).toBe(0)
    expect((await call("rosa", "GET", `${base}/ai`)).json.cap.used).toBe(before)
    const seen = await call("rosa", "GET", `${base}/products/${zapatilla}/ai`)
    expect(seen.json.look).toMatchObject({ state: "failed", stopped: true })

    // Si el modelo ya había respondido (se cerró la pestaña al final), lo propuesto se guarda:
    // ya se pagó y se ve al volver a la ficha.
    const late = new AbortController()
    steps.push(() => {
      late.abort()
      return lookReply()
    })
    await call(
      "rosa",
      "POST",
      `${base}/products/${zapatilla}/ai`,
      { all: true },
      undefined,
      app,
      late.signal,
    )
    const answered = await lastLook()
    expect(answered.state).toBe("done")
    expect(await charged(answered.id)).toBe(1)
    expect(await waiting()).toBeGreaterThan(0)
  })

  it("«Detener» corta aunque el corte del pedido no llegue (un proxy): solo quien cambia el catálogo", async () => {
    const before = (await call("rosa", "GET", `${base}/ai`)).json.cap.used
    // Mientras la IA mira, Lucía (Ventas) no puede detenerla; Rosa sí, y el modelo recibe el corte.
    let refused = 0
    let stopped = -1
    steps.push(async (request) => {
      refused = (await call("lucia", "POST", `${base}/products/${zapatilla}/ai/stop`)).status
      stopped = (await call("rosa", "POST", `${base}/products/${zapatilla}/ai/stop`)).json.stopped
      expect(request.signal?.aborted).toBe(true)
      throw new DOMException("This operation was aborted", "AbortError")
    })
    const asked = await call("rosa", "POST", `${base}/products/${zapatilla}/ai`, { all: true })
    expect(refused).toBe(403)
    expect(stopped).toBe(1)
    expect(asked.status).toBe(502)
    const [look] = await db.ownerDb
      .select()
      .from(aiLook)
      .where(eq(aiLook.productId, zapatilla))
      .orderBy(desc(aiLook.requestedAt))
      .limit(1)
    expect(look).toMatchObject({ state: "failed", failure: "Se cortó antes de que terminara" })
    expect((await call("rosa", "GET", `${base}/ai`)).json.cap.used).toBe(before)
    // Si ya terminó, no hay nada que cortar: lo dice y lo propuesto queda.
    expect((await call("rosa", "POST", `${base}/products/${zapatilla}/ai/stop`)).json).toEqual({
      stopped: 0,
    })
  })

  it("«Aplicar todos» no pisa un dato que la persona ya llenó", async () => {
    steps.push(() =>
      lookReply({
        nombre: null,
        categoria: null,
        colores: [],
        palabras: [],
        descripcion: null,
        datos: [{ clave: "material", valor: "Lona", de: "foto", porque: "Se ve la trama" }],
      }),
    )
    await call("rosa", "POST", `${base}/products/${zapatilla}/ai`, { all: true })
    const all = await call("rosa", "POST", `${base}/products/${zapatilla}/ai/apply-all`)
    expect(all.json).toMatchObject({
      applied: 0,
      skipped: [{ field: "field:material", message: expect.stringMatching(/ya tiene un valor/) }],
    })
    expect(all.json.product.industryData).toMatchObject({ material: "Sintético" })
  })

  it("al llegar al tope del día la persona lo sabe y sigue a mano", async () => {
    const cap = (await call("rosa", "GET", `${base}/ai`, undefined, undefined, tight)).json.cap
    expect(cap).toMatchObject({ available: false, reason: "tope", left: 0 })
    expect(cap.message).toMatch(/Sigue cargando a mano/)
    const stopped = await call(
      "rosa",
      "POST",
      `${base}/products/${zapatilla}/ai`,
      { all: true },
      undefined,
      tight,
    )
    expect(stopped.status).toBe(409)
    expect(stopped.json.error.code).toBe("AI_UNAVAILABLE")
    // Cargar a mano sigue igual.
    const manual = await call(
      "rosa",
      "PATCH",
      `${base}/products/${zapatilla}`,
      { name: "Zapatilla negra" },
      undefined,
      tight,
    )
    expect(manual.status).toBe(200)
  })

  it("mejorar un texto no suma datos", async () => {
    steps.push(() => ({ content: JSON.stringify({ texto: "Zapatilla negra de cuero, cómoda." }) }))
    const added = await call("rosa", "POST", `${base}/ai/improve-text`, {
      text: "zapatilla negra bonita",
    })
    expect(added.json).toMatchObject({ text: null, unchanged: true })
    steps.push(() => ({ content: JSON.stringify({ texto: "Una zapatilla negra muy bonita." }) }))
    const better = await call("rosa", "POST", `${base}/ai/improve-text`, {
      text: "zapatilla negra bonita",
    })
    expect(better.json).toMatchObject({ text: "Una zapatilla negra muy bonita.", unchanged: false })
  })

  it("mejorar con la ficha puede usar sus datos y dice cuáles usó", async () => {
    const made = await call("rosa", "POST", `${base}/products`, {
      name: "Mocasín",
      listPriceCents: 9900,
      options: [],
    })
    const id = made.json.product.id as string
    const set = await call("rosa", "PATCH", `${base}/products/${id}`, {
      industry: "footwear",
      industryData: { material: "Cuero" },
    })
    expect(set.status).toBe(200)
    // Sin la ficha, «de cuero» es un dato que se suma.
    steps.push(() => ({ content: JSON.stringify({ texto: "Mocasín negro de cuero." }) }))
    const sin = await call("rosa", "POST", `${base}/ai/improve-text`, { text: "mocasín negro" })
    expect(sin.json).toMatchObject({ text: null, unchanged: true })
    // Con la ficha del producto, el material pasa a estar permitido.
    steps.push(() => ({ content: JSON.stringify({ texto: "Mocasín negro de cuero." }) }))
    const con = await call("rosa", "POST", `${base}/ai/improve-text`, {
      text: "mocasín negro",
      productId: id,
    })
    expect(con.json).toMatchObject({ text: "Mocasín negro de cuero.", used: ["cuero"] })
    // Un producto que no es de la tienda no se lee.
    const ajeno = await call("rosa", "POST", `${base}/ai/improve-text`, {
      text: "mocasín negro",
      productId: "00000000-0000-4000-8000-000000000000",
    })
    expect(ajeno.status).toBe(404)
  })

  it("mirar otra vez con fotos nuevas no descarta lo que esperaba de antes", async () => {
    const made = await call("rosa", "POST", `${base}/products`, {
      name: "Bota",
      listPriceCents: 15900,
      options: [],
    })
    const id = made.json.product.id as string
    const photo = async () =>
      call("rosa", "POST", `${base}/products/${id}/photos`, undefined, {
        type: "image/jpeg",
        data: await jpeg(120, 110, 100),
      })
    await photo()
    steps.push(() => lookReply({ nombre: { valor: "Bota de caña alta", porque: "Se ve" } }))
    const first = await call("rosa", "POST", `${base}/products/${id}/ai`)
    expect(first.json.proposals.map((p: { field: string }) => p.field)).toContain("name")
    // Una foto nueva: la IA mira solo esa y propone solo un color; lo del nombre sigue esperando.
    await photo()
    steps.push(() =>
      lookReply({
        colores: [{ nombre: "marrón", hex: "#5b3a29", hex2: null, fotos: [1], porque: "Se ve" }],
      }),
    )
    const second = await call("rosa", "POST", `${base}/products/${id}/ai`)
    const fields = second.json.proposals.map((p: { field: string }) => p.field)
    expect(fields).toContain("name")
    expect(fields).toContain("color")
  })
})

describe("la ficha que vende (lienzo «La ficha que vende», D1, D8 y D9)", () => {
  it("la frase, «Ideal para» y los puntos se usan; el tipo nuevo se crea con sus preguntas", async () => {
    const made = await call("rosa", "POST", `${base}/products`, {
      name: "Vela",
      listPriceCents: 3500,
      options: [],
    })
    const vela = made.json.product.id as string
    await call("rosa", "POST", `${base}/products/${vela}/photos`, undefined, {
      type: "image/jpeg",
      data: await jpeg(200, 190, 170),
    })
    steps.push(() =>
      lookReply({
        nombre: null,
        categoria: null,
        colores: [],
        datos: [],
        palabras: [],
        tipo_nuevo: {
          nombre: "Velas",
          preguntas: [
            { nombre: "Aroma", tipo: "texto", opciones: [] },
            { nombre: "Duración", tipo: "opcion", opciones: ["20 horas", "40 horas"] },
          ],
          porque: "Ningún tipo de la tienda es de velas",
        },
        frase: { valor: "Una vela en vaso para decorar tu mesa.", porque: "Se ve en la foto" },
        descripcion: {
          parrafo: "Vela en vaso transparente, con tapa.",
          puntos: ["Vaso transparente", "Tapa a juego"],
        },
        ocasiones: ["Regalo", "Decorar la sala"],
      }),
    )
    const asked = await call("rosa", "POST", `${base}/products/${vela}/ai`)
    expect(asked.status).toBe(200)
    // Mirar otra vez sin fotos nuevas no manda ni cuenta nada; «Escribir de nuevo» (con su nota) sí.
    const again = await call("rosa", "POST", `${base}/products/${vela}/ai`)
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe("NO_NEW_PHOTOS")
    const of = (field: string) =>
      asked.json.proposals.find((p: { field: string }) => p.field === field) as {
        id: string
        value: unknown
      }
    expect(of("description").value).toBe(
      "Vela en vaso transparente, con tapa.\n\n- Vaso transparente\n- Tapa a juego",
    )
    // «Aplicar todos» no crea un tipo: eso lo decide la persona (D8).
    const all = await call("rosa", "POST", `${base}/products/${vela}/ai/apply-all`)
    expect(all.json.product).toMatchObject({
      tagline: "Una vela en vaso para decorar tu mesa.",
      occasions: ["Regalo", "Decorar la sala"],
      industry: null,
    })
    const created = await call("rosa", "POST", `${base}/ai/proposals/${of("new_type").id}/use`, {})
    expect(created.status).toBe(200)
    const industry = created.json.result.industry as string
    expect(industry).toMatch(/^own_/)
    const templates = await call("rosa", "GET", `${base}/templates`)
    const type = templates.json.industries.find((t: { id: string }) => t.id === industry)
    expect(type.label).toBe("Velas")
    expect(type.fields.map((f: { label: string }) => f.label)).toEqual(
      expect.arrayContaining(["Aroma", "Duración"]),
    )
  })
})

describe("«Cargar muchos» con la IA", () => {
  let loadId = ""
  const photo = async (r: number, g: number, b: number) => {
    const up = await call("rosa", "POST", `${base}/imports/${loadId}/photos`, undefined, {
      type: "image/jpeg",
      data: await jpeg(r, g, b),
    })
    return up.json.photo as { id: string; itemId: string }
  }

  it("propone juntar fotos sueltas y Rosa confirma", async () => {
    loadId = (await call("rosa", "POST", `${base}/imports`)).json.load.id
    const a = await photo(10, 10, 10)
    const b = await photo(12, 12, 12)
    const c = await photo(200, 100, 100)
    steps.push((request) => {
      expect(
        (request.messages[1]!.content as { type: string }[]).filter((p) => p.type === "image_url"),
      ).toHaveLength(3)
      return {
        content: JSON.stringify({
          grupos: [
            { fotos: [1, 2], porque: "La misma zapatilla, de frente y de lado" },
            { fotos: [3], porque: "Sola" },
          ],
        }),
      }
    })
    const asked = await call("rosa", "POST", `${base}/imports/${loadId}/ai/merge`)
    expect(asked.status).toBe(200)
    expect(asked.json.proposals).toHaveLength(1)
    const merge = asked.json.proposals[0]
    expect(merge).toMatchObject({ field: "group", value: { photos: [a.id, b.id] } })
    const used = await call("rosa", "POST", `${base}/ai/proposals/${merge.id}/use`, {})
    expect(used.status).toBe(200)
    const detail = (await call("rosa", "GET", `${base}/imports/${loadId}`)).json
    expect(detail.items).toHaveLength(2)
    const joined = detail.items.find((i: { id: string }) => i.id === a.itemId)
    expect(joined.photos.map((p: { id: string }) => p.id)).toEqual([a.id, b.id])
    expect(c.itemId).not.toBe(a.itemId)
  })

  it("lo de la ficha espera a «Crear» y pasa al producto, con el color y sus fotos", async () => {
    const detail = (await call("rosa", "GET", `${base}/imports/${loadId}`)).json
    const item = detail.items.find((i: { photos: unknown[] }) => i.photos.length === 2)
    const other = detail.items.find((i: { photos: unknown[] }) => i.photos.length === 1)
    await call("rosa", "PATCH", `${base}/imports/${loadId}/products/${other.id}`, {
      state: "removed",
    })
    steps.push(() =>
      lookReply({
        nombre: { valor: "Zapatilla urbana", porque: "Foto 1" },
        rubro: { valor: "footwear", porque: "Es un zapato" },
      }),
    )
    const asked = await call("rosa", "POST", `${base}/imports/${loadId}/products/${item.id}/ai`)
    expect(asked.status).toBe(200)
    const mine = asked.json.proposals.filter((p: { itemId: string }) => p.itemId === item.id)
    const of = (field: string) => mine.find((p: { field: string }) => p.field === field)
    expect(of("industry")).toMatchObject({ value: "footwear", waitsForProduct: true })
    expect(of("name")).toMatchObject({ waitsForProduct: false })
    // Lo que es de la ficha no se usa en la carga.
    const early = await call("rosa", "POST", `${base}/ai/proposals/${of("industry").id}/use`, {})
    expect(early.status).toBe(409)
    const all = await call(
      "rosa",
      "POST",
      `${base}/imports/${loadId}/products/${item.id}/ai/apply-all`,
    )
    expect(all.json.applied).toBe(4)
    const after = (await call("rosa", "GET", `${base}/imports/${loadId}`)).json.items.find(
      (i: { id: string }) => i.id === item.id,
    )
    expect(after).toMatchObject({ name: "Zapatilla urbana", colors: ["negra"] })
    // Pedir otra vez y usar el mismo color no lo repite al crear.
    steps.push(() => lookReply({ rubro: { valor: "footwear", porque: "Es un zapato" } }))
    // Sin fotos nuevas, solo un pedido explícito vuelve a mirar todas.
    const again = await call("rosa", "POST", `${base}/imports/${loadId}/products/${item.id}/ai`, {
      all: true,
    })
    const color = again.json.proposals.find(
      (p: { field: string; itemId: string }) => p.field === "color" && p.itemId === item.id,
    )
    expect((await call("rosa", "POST", `${base}/ai/proposals/${color.id}/use`, {})).status).toBe(
      200,
    )

    await call("rosa", "PATCH", `${base}/imports/${loadId}/products/${item.id}`, {
      listPriceCents: 9900,
    })
    const created = await call("rosa", "POST", `${base}/imports/${loadId}/create`)
    expect(created.status).toBe(200)
    const productId = created.json.productIds[0]
    const carried = (await call("rosa", "GET", `${base}/products/${productId}/ai`)).json
    const fields = carried.proposals.map((p: { field: string }) => p.field).sort()
    expect(fields).toEqual(
      expect.arrayContaining(["field:material", "keywords", "question:horma", "industry"]),
    )
    // El rubro y su dato se usan juntos.
    const material = carried.proposals.find((p: { field: string }) => p.field === "field:material")
    const used = await call("rosa", "POST", `${base}/ai/proposals/${material.id}/use`, {})
    expect(used.json.result).toMatchObject({
      industry: "footwear",
      industryData: { material: "Lona" },
    })
    const [look] = await db.ownerDb
      .select()
      .from(productColor)
      .where(eq(productColor.productId, productId))
    expect(look).toMatchObject({ value: "negra", hex: "#1f1f1f" })
    const photos = await db.ownerDb
      .select({ id: productPhoto.id, colorId: productPhoto.colorId })
      .from(productPhoto)
      .where(eq(productPhoto.productId, productId))
    expect(photos).toHaveLength(2)
    expect(photos.every((p) => p.colorId === look!.id)).toBe(true)
    expect(photos.map((p) => p.id)).toContain(look!.photoId)
  })
})

describe("las reglas de la base", () => {
  it("Sofi no ve ni escribe propuestas", async () => {
    const seen = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      tx.select().from(aiProposal),
    )
    expect(seen).toEqual([])
    const [look] = await db.ownerDb.select().from(aiLook).limit(1)
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.insert(aiProposal).values({
          storeId,
          lookId: look!.id,
          productId: zapatilla,
          field: "name",
          value: "Otro",
          reason: "x",
          createdBy: SOFI_ACTOR,
          createdAt: sql`now()`,
        }),
      ),
    ).rejects.toThrow()
  })

  it("una persona anota el uso solo de su mirada, con sus fotos; nunca el de una conversación", async () => {
    const { withPerson } = await import("@gestoria/db")
    // Una mirada que falló sin respuesta: no se avisó, así su clave está libre.
    const [look] = await db.ownerDb
      .select()
      .from(aiLook)
      .where(
        and(
          eq(aiLook.productId, zapatilla),
          eq(aiLook.state, "failed"),
          isNull(aiLook.outputTokens),
        ),
      )
      .limit(1)
    const usage = (who: "u-rosa" | "u-lucia", data: Record<string, unknown>) =>
      withPerson(db.appDb, { userId: who, email: "", storeId }, (tx) =>
        tx.insert(contractOutbox).values({
          id: look!.id,
          storeId,
          type: "usage.counted",
          payload: { type: "usage.counted", data: { account: storeId, ...data } },
        }),
      )
    const photos = { kind: "photo_ai", look: look!.id, photos: look!.photos }
    await expect(usage("u-lucia", photos)).rejects.toThrow()
    await expect(usage("u-rosa", { ...photos, photos: 99 })).rejects.toThrow()
    await expect(
      usage("u-rosa", { kind: "conversation", conversation: "x", outcome: "order" }),
    ).rejects.toThrow()
    // Con lo suyo, sí: la regla es esa y no otra.
    await expect(usage("u-rosa", photos)).resolves.toBeDefined()
  })

  it("una propuesta decidida no cambia más, ni se decide a nombre de otro", async () => {
    const [decided] = await db.ownerDb
      .select()
      .from(aiProposal)
      .where(and(eq(aiProposal.productId, zapatilla), eq(aiProposal.state, "used")))
      .limit(1)
    const { withPerson } = await import("@gestoria/db")
    const person = { userId: "u-rosa", email: "rosa@calzados.test", storeId }
    const changed = await withPerson(db.appDb, person, (tx) =>
      tx
        .update(aiProposal)
        .set({ state: "discarded" })
        .where(eq(aiProposal.id, decided!.id))
        .returning({ id: aiProposal.id }),
    )
    expect(changed).toEqual([])
    const [open] = await db.ownerDb
      .select()
      .from(aiProposal)
      .where(and(eq(aiProposal.productId, zapatilla), eq(aiProposal.state, "proposed")))
      .limit(1)
    await expect(
      withPerson(db.appDb, person, (tx) =>
        tx
          .update(aiProposal)
          .set({ state: "used", decidedBy: "u-lucia", decidedAt: sql`now()` })
          .where(eq(aiProposal.id, open!.id)),
      ),
    ).rejects.toThrow()
  })
})
