/**
 * Los archivos en dos buckets (ADR 0246), con la demo de Calzados Rosa contra una base real: lo de
 * la tienda va al de la tienda y lo de las clientas al suyo, en la carpeta de cada clienta; la
 * vitrina pública firma solo del de la tienda; lo de las clientas lo sirve el servidor a quien
 * tiene permiso sobre esa conversación o ese pedido (nunca un enlace firmado); lo que estaba en la
 * base se muda solo, sin perder la huella de la captura; y lo que se borra, se borra del bucket.
 */
import {
  conversation,
  conversationMessage,
  conversationPhoto,
  enterStore,
  mediaTrash,
  orderPayment,
  saleOrder,
  storeImage,
  storePaymentQr,
  withPerson,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, isNotNull } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { paymentOwnerOf } from "./attachments.js"
import { moveStoredFiles } from "./bucket-move.js"
import { memoryBuckets, sha256Of } from "./files.js"
import { customerFolder, paymentReceiptKey } from "./keys.js"
import { emptyMediaTrash } from "./media.js"
import { DEMO_STORE_ID, seedDemoStore } from "./seed.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const base = `/api/stores/${DEMO_STORE_ID}`

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
let off: ReturnType<typeof createApp>
const buckets = memoryBuckets()
/** Cada vez que alguien pide un enlace firmado del bucket de las clientas. */
const attachmentSigns: string[] = []
const sign = buckets.attachments.signedUrl
buckets.attachments.signedUrl = async (key, ttl) => {
  attachmentSigns.push(key)
  return sign(key, ttl)
}

// Las personas de la demo: Rosa (Dueño), Lucía (Ventas) y alguien que no es de la tienda.
const people = {
  rosa: { id: "semilla-rosa", email: "rosa@calzadosrosa.demo", name: "Rosa Quispe" },
  lucia: { id: "semilla-lucia", email: "lucia@calzadosrosa.demo", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
}
type Who = keyof typeof people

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
  who: Who | null,
  path: string,
  init: {
    method?: string
    body?: Uint8Array
    type?: string
    to?: ReturnType<typeof createApp>
  } = {},
) {
  const headers: Record<string, string> = { origin: WEB }
  if (who) headers.authorization = `Bearer ${await tokenFor(who)}`
  if (init.type) headers["content-type"] = init.type
  const response = await (init.to ?? app).request(`https://servidor.gestoria.test${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.body ? { body: init.body } : {}),
  })
  return response
}

/** Todos los enlaces que trae una respuesta, en cualquier parte del JSON. */
const linksIn = (value: unknown): string[] =>
  JSON.stringify(value).match(/memoria:\/\/[^"]+/g) ?? []

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const deps = {
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
  }
  app = createApp({ ...deps, storage: buckets.store, attachments: buckets.attachments })
  off = createApp(deps)
  await seedDemoStore(db.ownerDb, undefined, buckets)
  for (const who of Object.keys(people) as Who[]) await call(who, "/api/me")
})

afterAll(async () => {
  await db?.stop()
})

/** La conversación de Valeria, su pedido y la foto que mandó con la captura de Yape. */
async function valeria() {
  const [conv] = await db.ownerDb
    .select({ id: conversation.id })
    .from(conversation)
    .where(
      and(eq(conversation.storeId, DEMO_STORE_ID), eq(conversation.customerName, "Valeria Soto")),
    )
  const [order] = await db.ownerDb
    .select()
    .from(saleOrder)
    .where(eq(saleOrder.conversationId, conv!.id))
  const [photo] = await db.ownerDb
    .select()
    .from(conversationPhoto)
    .innerJoin(conversationMessage, eq(conversationMessage.id, conversationPhoto.messageId))
    .where(eq(conversationMessage.conversationId, conv!.id))
  const [payment] = await db.ownerDb
    .select()
    .from(orderPayment)
    .where(and(eq(orderPayment.orderId, order!.id), isNotNull(orderPayment.photoType)))
  return {
    conversationId: conv!.id,
    order: order!,
    photo: photo!.conversation_photo,
    messageId: photo!.conversation_message.id,
    payment: payment!,
  }
}

describe("lo de las clientas, en su bucket y en su carpeta", () => {
  it("la foto de Valeria y la captura de su pago van a la carpeta de su ficha, con su huella", async () => {
    const v = await valeria()
    expect(v.order.customerId).toBeTruthy()
    const folder = customerFolder(DEMO_STORE_ID, v.order.customerId!)
    expect(v.photo.data).toBeNull()
    expect(v.photo.objectKey).toBe(`${folder}/messages/${v.messageId}/${v.photo.id}`)
    expect(v.payment.photo).toBeNull()
    expect(v.payment.photoKey!.startsWith(`${folder}/payments/${v.payment.id}/receipt/`)).toBe(true)
    // La misma imagen, la misma huella: la captura ya anotada no se vuelve a anotar.
    expect(v.payment.photoSha256).toEqual(v.photo.sha256)
    expect(v.payment.photoSha256!.length).toBe(32)
    expect(buckets.attachments.files.has(v.photo.objectKey!)).toBe(true)
    expect(buckets.attachments.files.has(v.payment.photoKey!)).toBe(true)
    // Nada de las clientas en el bucket de la tienda.
    expect([...buckets.store.files.keys()].some((k) => k.includes("/customers/"))).toBe(false)
  })

  it("lo sirve el servidor a quien atiende; nadie más lo ve, y nunca con un enlace firmado", async () => {
    const v = await valeria()
    const photoPath = `${base}/conversations/${v.conversationId}/photos/${v.messageId}`
    const receiptPath = `${base}/orders/${v.order.id}/payments/${v.payment.id}/image`
    for (const path of [photoPath, receiptPath]) {
      const seen = await call("lucia", path)
      expect(seen.status).toBe(200)
      expect(seen.headers.get("content-type")).toBe("image/jpeg")
      expect(sha256Of(new Uint8Array(await seen.arrayBuffer()))).toEqual(v.photo.sha256)
      expect((await call("ajena", path)).status).toBeGreaterThanOrEqual(403)
      expect((await call(null, path)).status).toBe(401)
    }
    expect(attachmentSigns).toEqual([])
  })
})

describe("la vitrina pública firma solo del bucket de la tienda", () => {
  it("las fotos de la web salen del bucket de la tienda; el de las clientas nunca se firma", async () => {
    // Las fotos de la demo estaban en la base: se mudan primero, como al arrancar.
    await moveStoredFiles(db.ownerDb, buckets)
    const links: string[] = []
    for (const path of [
      "/storefront/calzadosrosa/zapatilla-urbana",
      "/storefront/calzadosrosa/zapatilla-urbana/media",
    ]) {
      const response = await call(null, path)
      expect(response.status).toBe(200)
      links.push(...linksIn(await response.json()))
    }
    expect(links.length).toBeGreaterThan(0)
    // Las fotos de los productos y, desde la web de la tienda, su logo y su portada.
    for (const link of links)
      expect(
        [`products/`, `brand/`].some((part) =>
          link.startsWith(`memoria://gestoria/stores/${DEMO_STORE_ID}/${part}`),
        ),
      ).toBe(true)
    expect(links.some((l) => l.includes(`/stores/${DEMO_STORE_ID}/products/`))).toBe(true)
    // Ni la original ni nada de una clienta.
    expect(links.some((l) => l.includes("/original?"))).toBe(false)
    expect(attachmentSigns).toEqual([])
  })

  it("el bucket de la tienda no acepta ni firma una clave de una clienta", async () => {
    const v = await valeria()
    await expect(buckets.store.signedUrl(v.photo.objectKey!, 60)).rejects.toThrow()
    await expect(buckets.store.get(v.payment.photoKey!)).rejects.toThrow()
  })
})

describe("la mudanza de lo que estaba en la base", () => {
  it("el logo, la portada, el QR, una captura y una foto de antes pasan a su bucket, una vez", async () => {
    const v = await valeria()
    // Lo de antes: bytes en la base, como lo dejó el servidor anterior (con el dueño de la base).
    const old = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
    await db.ownerDb
      .update(storeImage)
      .set({ content: Buffer.from(old), objectKey: null })
      .where(and(eq(storeImage.storeId, DEMO_STORE_ID), eq(storeImage.kind, "logo")))
    const [legacyPayment] = await db.ownerDb
      .insert(orderPayment)
      .values({
        storeId: DEMO_STORE_ID,
        orderId: v.order.id,
        kind: "proof",
        status: "to_confirm",
        amountCents: 100,
        methodName: "Yape",
        methodType: "68",
        photoType: "image/png",
        photo: Buffer.from(old),
        photoSha256: sha256Of(old),
        createdBy: "semilla-lucia",
      })
      .returning()
    const [legacyMessage] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId: DEMO_STORE_ID,
        conversationId: v.conversationId,
        author: "customer",
        text: "(Mandó una foto)",
        actorUserId: "canal:whatsapp",
      })
      .returning({ id: conversationMessage.id })
    const [legacyPhoto] = await db.ownerDb
      .insert(conversationPhoto)
      .values({
        storeId: DEMO_STORE_ID,
        messageId: legacyMessage!.id,
        contentType: "image/png",
        data: Buffer.from(old),
        sha256: sha256Of(old),
      })
      .returning()
    // Antes de mudarse se sigue viendo, desde la base.
    const before = await call("lucia", `${base}/brand/logo`)
    expect(new Uint8Array(await before.arrayBuffer())).toEqual(old)

    const run = await moveStoredFiles(db.ownerDb, buckets)
    expect(run.failed).toBe(0)
    expect(run.moved).toBeGreaterThanOrEqual(3)
    // Lo ya mudado no se vuelve a tomar.
    expect(await moveStoredFiles(db.ownerDb, buckets)).toMatchObject({ moved: 0, failed: 0 })

    const [logo] = await db.ownerDb
      .select()
      .from(storeImage)
      .where(and(eq(storeImage.storeId, DEMO_STORE_ID), eq(storeImage.kind, "logo")))
    expect(logo!.content).toBeNull()
    expect(logo!.objectKey).toMatch(
      new RegExp(`^stores/${DEMO_STORE_ID}/brand/logo/[0-9a-f-]{36}$`),
    )
    expect(buckets.store.files.get(logo!.objectKey!)?.bytes).toEqual(old)
    const after = await call("lucia", `${base}/brand/logo`)
    expect(new Uint8Array(await after.arrayBuffer())).toEqual(old)

    const qrs = await db.ownerDb.select().from(storePaymentQr)
    expect(qrs.length).toBeGreaterThan(0)
    for (const qr of qrs) {
      expect(qr.content).toBeNull()
      expect(
        qr.objectKey!.startsWith(`stores/${DEMO_STORE_ID}/payment-methods/${qr.methodId}/qr/`),
      ).toBe(true)
    }

    const [payment] = await db.ownerDb
      .select()
      .from(orderPayment)
      .where(eq(orderPayment.id, legacyPayment!.id))
    expect(payment!.photo).toBeNull()
    expect(payment!.photoSha256).toEqual(sha256Of(old))
    expect(
      payment!.photoKey!.startsWith(
        paymentReceiptKey(DEMO_STORE_ID, paymentOwnerOf(v.order), payment!.id, "").slice(0, -1),
      ),
    ).toBe(true)
    expect(buckets.attachments.files.get(payment!.photoKey!)?.bytes).toEqual(old)

    const [photo] = await db.ownerDb
      .select()
      .from(conversationPhoto)
      .where(eq(conversationPhoto.id, legacyPhoto!.id))
    expect(photo!.data).toBeNull()
    expect(photo!.objectKey).toBe(
      `${customerFolder(DEMO_STORE_ID, v.order.customerId!)}/messages/${legacyMessage!.id}/${legacyPhoto!.id}`,
    )
  })

  it("la aplicación no escribe bytes ni cambia la clave de una captura: eso es del servidor", async () => {
    const v = await valeria()
    const rosa = { userId: "semilla-rosa", email: "rosa@calzadosrosa.demo" }
    const inStoreAsRosa = <T>(fn: (tx: typeof db.appDb) => Promise<T>) =>
      withPerson(db.appDb, rosa, async (tx) => {
        await enterStore(tx, DEMO_STORE_ID)
        return fn(tx)
      })
    await expect(
      inStoreAsRosa((tx) =>
        tx
          .update(orderPayment)
          .set({ photoKey: `stores/${DEMO_STORE_ID}/orders/x/payments/y/receipt/z` })
          .where(eq(orderPayment.id, v.payment.id)),
      ),
    ).rejects.toThrow()
    const bytes = new Uint8Array([1, 2, 3])
    await expect(
      inStoreAsRosa((tx) =>
        tx.insert(orderPayment).values({
          storeId: DEMO_STORE_ID,
          orderId: v.order.id,
          kind: "proof",
          status: "to_confirm",
          amountCents: 100,
          methodName: "Yape",
          methodType: "68",
          photoType: "image/png",
          photo: Buffer.from(bytes),
          photoSha256: sha256Of(bytes),
          createdBy: rosa.userId,
        }),
      ),
    ).rejects.toThrow()
  })
})

describe("lo que se borra, se borra del bucket", () => {
  it("al borrar el mensaje, su foto queda anotada y se borra del bucket de las clientas", async () => {
    const v = await valeria()
    const key = v.photo.objectKey!
    expect(buckets.attachments.files.has(key)).toBe(true)
    await db.ownerDb.delete(conversationMessage).where(eq(conversationMessage.id, v.messageId))
    const trash = await db.ownerDb.select().from(mediaTrash).where(eq(mediaTrash.objectKey, key))
    expect(trash).toHaveLength(1)
    for (;;) if (!(await emptyMediaTrash(db.ownerDb, buckets)).more) break
    expect(buckets.attachments.files.has(key)).toBe(false)
  })
})

describe("sin buckets", () => {
  it("no se sube un QR, un logo ni una captura (503) y la app lo dice", async () => {
    const [qr] = await db.ownerDb.select().from(storePaymentQr).limit(1)
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
    const response = await call("rosa", `${base}/payment-methods/${qr!.methodId}/qr`, {
      method: "POST",
      body: png,
      type: "image/png",
      to: off,
    })
    expect(response.status).toBe(503)
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("MEDIA_OFF")
  })
})
