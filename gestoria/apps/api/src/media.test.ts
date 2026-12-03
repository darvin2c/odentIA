/**
 * Las fotos, los videos y «Cargar muchos» (ADR 0236), contra una base real, un token firmado
 * como el de la cuenta y un almacenamiento en memoria (el de S3 se prueba en `files.test.ts`):
 * dónde queda cada archivo, quién sube y quién ve, lo que ve la vitrina pública, lo que manda
 * Sofi, la foto sin fondo, lo que se borra, las fotos de antes que se mudan y la carga entera
 * hasta «Crear».
 */

import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import {
  BULK_LOAD_STALE_ACTOR,
  bulkLoad,
  bulkLoadPhoto,
  mediaTrash,
  product,
  productColor,
  productPhoto,
  store,
  storeLink,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import sharp from "sharp"
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { discardStaleLoads } from "./bulk-loads.js"
import { memoryBuckets } from "./files.js"
import { emptyMediaTrash, moveStoredPhotos, sofiMediaIn } from "./media.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let jwk: JWK
let app: ReturnType<typeof createApp>
let off: ReturnType<typeof createApp>
let limited: ReturnType<typeof createApp>
const buckets = memoryBuckets()
const storage = buckets.store

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  mario: { id: "u-mario", email: "mario@calzados.test", name: "Mario Huamán" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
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
  who: Who | null,
  method: string,
  path: string,
  body?: unknown,
  raw?: { type?: string; data: Uint8Array | FormData },
  on = app,
) {
  const headers: Record<string, string> = { origin: WEB }
  if (who) headers.authorization = `Bearer ${await tokenFor(who)}`
  if (raw?.type) headers["content-type"] = raw.type
  else if (!raw) headers["content-type"] = "application/json"
  const response = await on.request(`https://servidor.gestoria.test${path}`, {
    method,
    headers,
    ...(raw ? { body: raw.data } : body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  // biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
  let json: Record<string, any> = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {}
  return { status: response.status, json, response }
}

const jpeg = async (r: number, g: number, b: number, size = 1200) =>
  sharp({ create: { width: size, height: size, channels: 3, background: { r, g, b } } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Make: "Celular de Rosa" } } })
    .toBuffer()
const transparent = () =>
  sharp({
    create: { width: 600, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer()
const photo = (data: Buffer) => ({ type: "image/jpeg", data: new Uint8Array(data) })
const read = (path: string) => readFileSync(new URL(path, import.meta.url))

let zapatilla = ""
let black = ""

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
  }
  app = createApp({ ...deps, storage, attachments: buckets.attachments })
  off = createApp(deps)
  limited = createApp({ ...deps, storage, showcaseLimits: { perIp: 2, perStore: 3 } })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-mario", role: "admin", addedBy: "u-rosa" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeLink).values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
  const created = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 12900,
    options: [
      { name: "Color", values: ["blanca", "negra"] },
      { name: "Talla", values: ["38", "39"] },
    ],
  })
  zapatilla = created.json.product.id
  await db.ownerDb
    .update(product)
    .set({ colorOption: 0, webSlug: "zapatilla-urbana" })
    .where(eq(product.id, zapatilla))
  const [row] = await db.ownerDb
    .insert(productColor)
    .values([
      { storeId, productId: zapatilla, value: "blanca" },
      { storeId, productId: zapatilla, value: "negra" },
    ])
    .returning({ id: productColor.id })
    .then((rows) => rows.slice(1))
  black = row!.id
})

afterAll(async () => {
  await db?.stop()
})

describe("las fotos en el almacenamiento", () => {
  let first = ""
  let second = ""
  it("se guardan fuera de la base, con la original y sus copias sin los datos de la cámara", async () => {
    const up = await call(
      "mario",
      "POST",
      `${base}/products/${zapatilla}/photos`,
      undefined,
      photo(await jpeg(240, 240, 240)),
    )
    expect(up.status).toBe(201)
    first = up.json.photo.id
    const [row] = await db.ownerDb.select().from(productPhoto).where(eq(productPhoto.id, first))
    expect(row).toMatchObject({
      content: null,
      width: 1200,
      height: 1200,
      contentType: "image/jpeg",
    })
    expect(row!.objectKey).toBe(`stores/${storeId}/products/${zapatilla}/photos/${first}`)
    for (const copy of ["original", "thumbnail", "storefront", "whatsapp"])
      expect(storage.files.has(`${row!.objectKey}/${copy}`)).toBe(true)
    const whatsapp = storage.files.get(`${row!.objectKey}/whatsapp`)!
    expect(whatsapp.type).toBe("image/jpeg")
    const meta = await sharp(whatsapp.bytes).metadata()
    expect(meta.width).toBe(1200)
    expect(meta.exif).toBeUndefined()
    expect(
      (await sharp(storage.files.get(`${row!.objectKey}/thumbnail`)!.bytes).metadata()).width,
    ).toBe(400)
    // Ya del color negro, al subirla.
    const two = await call(
      "rosa",
      "POST",
      `${base}/products/${zapatilla}/photos?color=${black}`,
      undefined,
      photo(await jpeg(30, 30, 30)),
    )
    expect(two.status).toBe(201)
    second = two.json.photo.id
  })

  it("Ventas las ve con enlaces que vencen; no las sube; otra tienda no las ve", async () => {
    const seen = await call("lucia", "GET", `${base}/products/${zapatilla}/media`)
    expect(seen.status).toBe(200)
    expect(seen.json.photos.map((p: { id: string }) => p.id)).toEqual([first, second])
    expect(seen.json.photos[1]).toMatchObject({ colorId: black, cutout: null, colorMain: false })
    expect(seen.json.photos[0].urls.storefront).toMatch(/\/storefront\?expires=600$/)
    expect(Date.parse(seen.json.expiresAt)).toBeGreaterThan(Date.now())
    const denied = await call(
      "lucia",
      "POST",
      `${base}/products/${zapatilla}/photos`,
      undefined,
      photo(await jpeg(1, 2, 3)),
    )
    expect(denied.status).toBe(403)
    expect((await call("ajena", "GET", `${base}/products/${zapatilla}/media`)).status).toBe(404)
  })

  it("se mira el contenido: un archivo que dice ser foto y no lo es no se guarda", async () => {
    const before = storage.files.size
    const fake = await call("rosa", "POST", `${base}/products/${zapatilla}/photos`, undefined, {
      type: "image/jpeg",
      data: new Uint8Array(Buffer.from("\xff\xd8\xff<svg onload=alert(1)>", "latin1")),
    })
    expect(fake.status).toBe(400)
    expect(storage.files.size).toBe(before)
  })

  it("sin almacenamiento no se suben y lo dice", async () => {
    const up = await call(
      "rosa",
      "POST",
      `${base}/products/${zapatilla}/photos`,
      undefined,
      photo(await jpeg(9, 9, 9)),
      off,
    )
    expect(up.status).toBe(503)
    expect(up.json.error.code).toBe("MEDIA_OFF")
  })

  it("quitar el fondo es una propuesta: la original se guarda siempre", async () => {
    // Una foto sin fondo es transparente: la que no lo es no sirve de propuesta.
    const opaque = await call(
      "rosa",
      "POST",
      `${base}/photos/${first}/remove-background`,
      undefined,
      photo(await jpeg(5, 5, 5)),
    )
    expect(opaque.status).toBe(400)
    const proposed = await call(
      "rosa",
      "POST",
      `${base}/photos/${first}/remove-background`,
      undefined,
      {
        type: "image/png",
        data: new Uint8Array(await transparent()),
      },
    )
    expect(proposed.status).toBe(201)
    let seen = (await call("lucia", "GET", `${base}/products/${zapatilla}/media`)).json.photos[0]
    expect(seen.cutout).toBe("proposed")
    expect(seen.urls.storefront).not.toMatch(/cutouts/)
    expect(seen.urls.cutout.storefront).toMatch(/cutouts\/[0-9a-f-]{36}\/storefront/)
    const [{ cutoutId }] = (await db.ownerDb
      .select({ cutoutId: productPhoto.cutoutId })
      .from(productPhoto)
      .where(eq(productPhoto.id, first))) as [{ cutoutId: string }]
    const cutoutAt = `stores/${storeId}/products/${zapatilla}/photos/${first}/cutouts/${cutoutId}`
    // «Usar esta»: se ve la sin fondo; la original sigue.
    expect(
      (await call("mario", "PATCH", `${base}/photos/${first}/remove-background`, { usar: true }))
        .status,
    ).toBe(200)
    seen = (await call("lucia", "GET", `${base}/products/${zapatilla}/media`)).json.photos[0]
    expect(seen.cutout).toBe("used")
    expect(seen.urls.storefront).toMatch(new RegExp(`${cutoutId}/storefront`))
    expect(seen.urls.original).toMatch(new RegExp(`${first}/original`))
    // El WhatsApp de la sin fondo va sobre blanco, en JPEG.
    const key = `${cutoutAt}/whatsapp`
    const flat = await sharp(storage.files.get(key)!.bytes).metadata()
    expect(flat.format).toBe("jpeg")
    // «Dejar la original»: la propuesta se borra después (la base la anota).
    expect(
      (await call("rosa", "PATCH", `${base}/photos/${first}/remove-background`, { usar: false }))
        .status,
    ).toBe(200)
    const trash = await db.ownerDb.select().from(mediaTrash)
    expect(trash.map((t) => t.objectKey)).toEqual([cutoutAt])
    await emptyMediaTrash(db.ownerDb, buckets)
    expect(storage.files.has(key)).toBe(false)
    expect(
      storage.files.has(`stores/${storeId}/products/${zapatilla}/photos/${first}/original`),
    ).toBe(true)
    expect(await db.ownerDb.select().from(mediaTrash)).toEqual([])
    expect(
      (await call("lucia", "PATCH", `${base}/photos/${first}/remove-background`, { usar: true }))
        .status,
    ).toBe(403)
  })

  it("una persona del equipo cambia el color de la foto que subió otra", async () => {
    const moved = await call("rosa", "PATCH", `${base}/photos/${first}`, {
      colorId: black,
      colorMain: true,
    })
    expect(moved.status).toBe(200)
    expect((await call("mario", "PATCH", `${base}/photos/${first}`, { position: 1 })).status).toBe(
      200,
    )
  })

  it("Sofi manda la primera foto del color pedido, en la copia de WhatsApp", async () => {
    // La que se marcó en el color quedó segunda: manda la primera de ese color (se cambia
    // ordenando; la ★ es solo la portada).
    const media = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      sofiMediaIn(tx, storage, storeId, zapatilla, "Negra"),
    )
    expect(media.photo).toMatchObject({ kind: "photo", id: second, mimeType: "image/jpeg" })
    expect(media.photo!.url).toMatch(/\/whatsapp\?expires=3600$/)
    // Sofi no borra fotos: para ella no hay ninguna que borrar.
    const gone = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      tx.delete(productPhoto).where(eq(productPhoto.id, first)).returning(),
    )
    expect(gone).toEqual([])
    expect(
      await db.ownerDb.select().from(productPhoto).where(eq(productPhoto.id, first)),
    ).toHaveLength(1)
  })

  it("sin foto del color pedido, Sofi no manda la de otro color: la de todos o ninguna", async () => {
    const ask = (color: string | null) =>
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        sofiMediaIn(tx, storage, storeId, zapatilla, color),
      )
    // Las dos fotos son de la negra: la blanca no tiene foto, y no se manda la negra.
    let media = await ask("blanca")
    expect(media.photo).toBeNull()
    // Un color que el producto no tiene tampoco recibe la foto de otro.
    expect((await ask("roja")).photo).toBeNull()
    // Ni aunque la ★ de la blanca apunte a una foto de la negra.
    await db.ownerDb
      .update(productColor)
      .set({ photoId: first })
      .where(eq(productColor.value, "blanca"))
    expect((await ask("blanca")).photo).toBeNull()
    await db.ownerDb
      .update(productColor)
      .set({ photoId: null })
      .where(eq(productColor.value, "blanca"))
    // Con el color, la foto dice de qué color es; así Sofi dice el hecho.
    expect((await ask("Negra")).photo).toMatchObject({ id: second, color: "negra" })
    // Una foto sin color es para todos: esa sí va con la blanca, y dice que es de todos.
    const up = await call(
      "rosa",
      "POST",
      `${base}/products/${zapatilla}/photos`,
      undefined,
      photo(await jpeg(90, 90, 90)),
    )
    expect(up.status).toBe(201)
    media = await ask("blanca")
    expect(media.photo).toMatchObject({ id: up.json.photo.id, color: null })
    expect((await call("rosa", "DELETE", `${base}/photos/${up.json.photo.id}`)).status).toBe(204)
    await emptyMediaTrash(db.ownerDb, buckets)
  })

  it("al quitarla, la base anota su carpeta y el servidor la borra", async () => {
    expect((await call("rosa", "DELETE", `${base}/photos/${second}`)).status).toBe(204)
    const folder = `stores/${storeId}/products/${zapatilla}/photos/${second}`
    expect((await db.ownerDb.select().from(mediaTrash)).map((t) => t.objectKey)).toEqual([folder])
    expect(await emptyMediaTrash(db.ownerDb, buckets)).toEqual({ removed: 1, more: false })
    expect([...storage.files.keys()].some((k) => k.startsWith(folder))).toBe(false)
  })

  it("las fotos de antes, que están en la base, se mudan solas y se siguen viendo", async () => {
    const png = await sharp({
      create: { width: 64, height: 64, channels: 3, background: "#ff0000" },
    })
      .png()
      .toBuffer()
    const [old] = await db.ownerDb
      .insert(productPhoto)
      .values({
        storeId,
        productId: zapatilla,
        position: 5,
        contentType: "image/png",
        content: png,
        createdBy: "u-rosa",
      })
      .returning({ id: productPhoto.id })
    // Antes de mudarse: sin enlaces, se ve por la ruta de siempre.
    const listed = (await call("lucia", "GET", `${base}/products/${zapatilla}/media`)).json.photos
    expect(listed.find((p: { id: string }) => p.id === old!.id).urls).toBeNull()
    expect(
      (await call("lucia", "GET", `${base}/photos/${old!.id}`)).response.headers.get(
        "content-type",
      ),
    ).toBe("image/png")
    expect(await moveStoredPhotos(db.ownerDb, storage)).toMatchObject({ moved: 1, failed: 0 })
    const [row] = await db.ownerDb.select().from(productPhoto).where(eq(productPhoto.id, old!.id))
    expect(row).toMatchObject({ content: null, width: 64, height: 64 })
    expect(storage.files.has(`${row!.objectKey}/original`)).toBe(true)
    // Ya no hay nada que mudar.
    expect(await moveStoredPhotos(db.ownerDb, storage)).toMatchObject({ moved: 0 })
  })
})

describe("el video corto", () => {
  const form = (video: Buffer, extra: Record<string, string> = {}) => {
    const body = new FormData()
    body.set("video", new File([new Uint8Array(video)], "puesta.mp4", { type: "video/mp4" }))
    for (const [k, v] of Object.entries(extra)) body.set(k, v)
    return body
  }
  let videoId = ""

  it("se sube listo para WhatsApp, con su póster; uno por producto y por color", async () => {
    const body = form(read("../seed/footwear-video.mp4"), {
      colorId: black,
      label: "Puesta, caminando",
    })
    body.set("poster", new File([new Uint8Array(await jpeg(20, 20, 20, 480))], "poster.jpg"))
    const up = await call("rosa", "POST", `${base}/products/${zapatilla}/videos`, undefined, {
      data: body,
    })
    expect(up.status).toBe(201)
    videoId = up.json.video.id
    expect(up.json.video.durationMs).toBeGreaterThan(5000)
    const again = form(read("../seed/footwear-video.mp4"), { colorId: black })
    again.set("poster", new File([new Uint8Array(await jpeg(20, 20, 20, 480))], "poster.jpg"))
    const taken = await call("rosa", "POST", `${base}/products/${zapatilla}/videos`, undefined, {
      data: again,
    })
    expect(taken.status).toBe(409)
    const seen = await call("lucia", "GET", `${base}/products/${zapatilla}/media`)
    expect(seen.json.videos).toEqual([
      expect.objectContaining({
        id: videoId,
        colorId: black,
        label: "Puesta, caminando",
        width: 480,
      }),
    ])
    expect(seen.json.videos[0].urls.video).toMatch(/\/original\?expires=600$/)
  })

  it("rechaza el que WhatsApp no muestra en Android y el que no trae póster", async () => {
    const high = form(read("./__fixtures__/video-high.mp4"))
    high.set("poster", new File([new Uint8Array(await jpeg(20, 20, 20, 480))], "poster.jpg"))
    const bad = await call("rosa", "POST", `${base}/products/${zapatilla}/videos`, undefined, {
      data: high,
    })
    expect(bad.status).toBe(400)
    expect(bad.json.error.code).toBe("VIDEO_TYPE")
    const noPoster = await call("rosa", "POST", `${base}/products/${zapatilla}/videos`, undefined, {
      data: form(read("../seed/footwear-video.mp4")),
    })
    expect(noPoster.status).toBe(400)
  })

  it("Sofi manda el video del color, y la vitrina lo muestra", async () => {
    const media = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      sofiMediaIn(tx, storage, storeId, zapatilla, "negra"),
    )
    expect(media.video).toMatchObject({
      kind: "video",
      id: videoId,
      mimeType: "video/mp4",
      label: "Puesta, caminando",
    })
    const shown = await call(null, "GET", `/storefront/calzadosrosa/zapatilla-urbana/media`)
    expect(shown.status).toBe(200)
    expect(shown.response.headers.get("access-control-allow-origin")).toBe("*")
    expect(shown.json.videos).toHaveLength(1)
    expect(shown.json.videos[0]).toMatchObject({ color: "negra", label: "Puesta, caminando" })
    // La vitrina nunca da la original de una foto (el video sí: es el que se ve).
    expect(JSON.stringify(shown.json)).not.toMatch(/photos\/[0-9a-f-]+\/original/)
    expect(shown.json.photos[0].storefront).toMatch(/expires=3600/)
  })

  it("la vitrina tiene un tope por quien pide y por tienda; la visita normal no lo toca", async () => {
    const visit = (ip: string) =>
      limited.request(
        "https://servidor.gestoria.test/storefront/calzadosrosa/zapatilla-urbana/media",
        { headers: { "cf-connecting-ip": ip } },
      )
    expect((await visit("203.0.113.1")).status).toBe(200)
    expect((await visit("203.0.113.1")).status).toBe(200)
    const third = await visit("203.0.113.1")
    expect(third.status).toBe(429)
    expect(third.headers.get("retry-after")).toBe("60")
    expect(third.headers.get("access-control-allow-origin")).toBe("*")
    expect(((await third.json()) as { error: { code: string } }).error.code).toBe("TOO_MANY")
    // Otra clienta entra igual, hasta el tope de la tienda (3 en esta prueba).
    expect((await visit("203.0.113.2")).status).toBe(200)
    expect((await visit("203.0.113.3")).status).toBe(429)
    // Con los topes de siempre, unas cuantas visitas seguidas entran todas.
    for (let i = 0; i < 10; i++)
      expect(
        (await call(null, "GET", "/storefront/calzadosrosa/zapatilla-urbana/media")).status,
      ).toBe(200)
  })

  it("un producto con el slug «promo» conserva su /media, y /promo/<id> sigue siendo la promoción", async () => {
    const [was] = await db.ownerDb
      .select({ slug: product.webSlug })
      .from(product)
      .where(eq(product.id, zapatilla))
    await db.ownerDb.update(product).set({ webSlug: "promo" }).where(eq(product.id, zapatilla))
    try {
      const media = await call(null, "GET", "/storefront/calzadosrosa/promo/media")
      expect(media.status).toBe(200)
      expect(media.json.videos).toHaveLength(1)
      // La página de una promoción es otra cosa: un id que no existe da 404 como siempre.
      expect(
        (await call(null, "GET", `/storefront/calzadosrosa/promo/${randomUUID()}`)).status,
      ).toBe(404)
    } finally {
      await db.ownerDb.update(product).set({ webSlug: was!.slug }).where(eq(product.id, zapatilla))
    }
  })

  it("la vitrina no muestra lo que no está en la web ni lo de un link que no es", async () => {
    await db.ownerDb.update(product).set({ webVisible: false }).where(eq(product.id, zapatilla))
    expect(
      (await call(null, "GET", `/storefront/calzadosrosa/zapatilla-urbana/media`)).status,
    ).toBe(404)
    await db.ownerDb.update(product).set({ webVisible: true }).where(eq(product.id, zapatilla))
    expect((await call(null, "GET", `/storefront/otra-tienda/zapatilla-urbana/media`)).status).toBe(
      404,
    )
    expect((await call(null, "GET", `/storefront/calzadosrosa/..%2F..%2Fetc/media`)).status).toBe(
      404,
    )
  })

  it("si el color se va, el video pasa a ser el del producto", async () => {
    const changed = await call("rosa", "PATCH", `${base}/products/${zapatilla}`, {
      options: [
        { name: "Color", values: ["blanca"] },
        { name: "Talla", values: ["38", "39"] },
      ],
    })
    expect(changed.status).toBe(200)
    const seen = await call("lucia", "GET", `${base}/products/${zapatilla}/media`)
    expect(seen.json.videos[0]).toMatchObject({ id: videoId, colorId: null })
  })

  it("al quitarlo, la base anota su carpeta", async () => {
    expect((await call("lucia", "DELETE", `${base}/videos/${videoId}`)).status).toBe(403)
    expect((await call("rosa", "DELETE", `${base}/videos/${videoId}`)).status).toBe(204)
    expect((await db.ownerDb.select().from(mediaTrash)).map((t) => t.objectKey)).toEqual([
      `stores/${storeId}/products/${zapatilla}/videos/${videoId}`,
    ])
    await emptyMediaTrash(db.ownerDb, buckets)
  })
})

describe("cargar muchos", () => {
  let loadId = ""
  const loadBase = () => `${base}/imports/${loadId}`

  it("cada foto es un producto por revisar; se juntan, se mueven y quedan sueltas", async () => {
    const opened = await call("rosa", "POST", `${base}/imports`)
    expect(opened.status).toBe(201)
    loadId = opened.json.load.id
    expect((await call("lucia", "POST", `${base}/imports`)).status).toBe(403)
    const a = await call(
      "rosa",
      "POST",
      `${loadBase()}/photos?filename=IMG_1.jpg`,
      undefined,
      photo(await jpeg(250, 200, 220, 600)),
    )
    const b = await call(
      "rosa",
      "POST",
      `${loadBase()}/photos?filename=IMG_2.jpg`,
      undefined,
      photo(await jpeg(250, 250, 250, 600)),
    )
    const c = await call(
      "mario",
      "POST",
      `${loadBase()}/photos?filename=caja.jpg&product=loose`,
      undefined,
      photo(await jpeg(200, 180, 150, 600)),
    )
    expect([a.status, b.status, c.status]).toEqual([201, 201, 201])
    expect(c.json.photo.itemId).toBeNull()
    let detail = (await call("rosa", "GET", loadBase())).json
    expect(detail.items).toHaveLength(2)
    expect(detail.loosePhotos).toHaveLength(1)
    // La carga dice quién la abrió, en la lista y en la carga: Mario sabe que es la de Rosa.
    expect(detail.load).toMatchObject({ createdBy: "u-rosa", createdByName: "Rosa Quispe" })
    const listed = (await call("mario", "GET", `${base}/imports`)).json.loads
    expect(listed[0]).toMatchObject({ id: loadId, state: "open", createdByName: "Rosa Quispe" })
    // «Juntar»: las dos fotos son de la misma zapatilla.
    const joined = await call(
      "rosa",
      "POST",
      `${loadBase()}/products/${a.json.photo.itemId}/merge`,
      {
        from: [b.json.photo.itemId],
      },
    )
    expect(joined.status).toBe(200)
    detail = (await call("rosa", "GET", loadBase())).json
    expect(detail.items).toHaveLength(1)
    expect(detail.items[0].photos.map((p: { fileName: string }) => p.fileName)).toEqual([
      "IMG_1.jpg",
      "IMG_2.jpg",
    ])
    expect(detail.items[0].photos[0].urls.thumbnail).toMatch(/thumbnail/)
    // «Mover a…» un producto nuevo y de vuelta: el que quedó vacío se quita solo.
    const moved = await call("rosa", "PATCH", `${loadBase()}/photos/${b.json.photo.id}`, {
      newItem: true,
    })
    expect(moved.status).toBe(200)
    await call("rosa", "PATCH", `${loadBase()}/photos/${b.json.photo.id}`, {
      itemId: a.json.photo.itemId,
    })
    detail = (await call("rosa", "GET", loadBase())).json
    expect(detail.items).toHaveLength(1)
    expect(detail.counts).toEqual({ items: 1, ready: 0, doubts: 0, withoutPrice: 1 })
  })

  it("la hoja con las tallas en columnas suma productos y les pone sus fotos por nombre", async () => {
    const csv =
      "Producto;Categoría;Color;Precio;Foto;36;37;38\n" +
      "Sandalia trenzada;Sandalias;camel;89;caja.jpg;2;;1\n"
    const sheet = await call("rosa", "POST", `${loadBase()}/sheet`, undefined, {
      type: "text/csv",
      data: new TextEncoder().encode(csv),
    })
    expect(sheet.status).toBe(200)
    expect(sheet.json).toEqual({ added: 1, errors: [] })
    const detail = (await call("rosa", "GET", loadBase())).json
    const sandalia = detail.items.find((i: { name: string }) => i.name === "Sandalia trenzada")
    expect(sandalia).toMatchObject({
      state: "ready",
      colors: ["camel"],
      sizes: ["36", "38"],
      listPriceCents: 8900,
    })
    expect(sandalia.variants.map((v: { stock: number }) => v.stock)).toEqual([2, 1])
    expect(sandalia.photos.map((p: { fileName: string }) => p.fileName)).toEqual(["caja.jpg"])
    expect(detail.loosePhotos).toEqual([])
    // Con un error, la hoja no agrega nada.
    const bad = await call("rosa", "POST", `${loadBase()}/sheet`, undefined, {
      type: "text/csv",
      data: new TextEncoder().encode("Producto;Precio;Stock\nZapatilla urbana;1;1\n"),
    })
    expect(bad.status).toBe(200)
    expect(bad.json.errors[0].message).toMatch(/ya está en tu catálogo/)
  })

  it("«Crear» no crea nada si falta algo, y dice qué falta en cada producto", async () => {
    const created = await call("rosa", "POST", `${loadBase()}/create`)
    expect(created.status).toBe(200)
    expect(created.json.created).toBe(0)
    expect(created.json.errors).toEqual([expect.objectContaining({ message: "Ponle nombre" })])
    const names = (
      await db.ownerDb
        .select({ name: product.name })
        .from(product)
        .where(eq(product.storeId, storeId))
    ).map((p) => p.name)
    expect(names).not.toContain("Sandalia trenzada")
  })

  it("«Poner a los 20» y «Crear»: pasa todo al catálogo con su stock y sus fotos, sin copiarlas", async () => {
    let detail = (await call("rosa", "GET", loadBase())).json
    const plataforma = detail.items.find((i: { name: string }) => i.name === "")
    await call("rosa", "PATCH", `${loadBase()}/products/${plataforma.id}`, {
      name: "Zapatilla plataforma",
      colors: ["rosada"],
    })
    const bulk = await call("rosa", "PATCH", `${loadBase()}/products`, {
      ids: [plataforma.id],
      set: { listPriceCents: 12900, sizes: ["35", "36"], stock: 2, state: "ready" },
    })
    expect(bulk.json).toEqual({ updated: 1 })
    detail = (await call("rosa", "GET", loadBase())).json
    expect(detail.counts).toEqual({ items: 2, ready: 2, doubts: 0, withoutPrice: 0 })
    const keys = detail.items.flatMap((i: { photos: { id: string }[] }) =>
      i.photos.map((p) => p.id),
    )
    const folders = (
      await db.ownerDb.select().from(bulkLoadPhoto).where(eq(bulkLoadPhoto.loadId, loadId))
    ).map((p) => p.objectKey)
    expect(keys).toHaveLength(3)

    const created = await call("mario", "POST", `${loadBase()}/create`)
    expect(created.status).toBe(200)
    expect(created.json.created).toBe(2)
    const [made] = await db.ownerDb
      .select()
      .from(product)
      .where(eq(product.name, "Zapatilla plataforma"))
    const detailMade = (await call("lucia", "GET", `${base}/products/${made!.id}`)).json.product
    expect(
      detailMade.variants.map((v: { optionValues: string[]; stock: number }) => [
        ...v.optionValues,
        v.stock,
      ]),
    ).toEqual([
      ["rosada", "35", 2],
      ["rosada", "36", 2],
    ])
    const photos = await db.ownerDb
      .select()
      .from(productPhoto)
      .where(eq(productPhoto.productId, made!.id))
    expect(photos).toHaveLength(2)
    // Su historial empieza como el de cualquier producto: «Creó el producto», a nombre de Mario.
    const history = (await call("rosa", "GET", `${base}/products/${made!.id}/history`)).json
    expect(history.events).toEqual([
      expect.objectContaining({ action: "created", actorName: "Mario Huamán", reason: null }),
    ])
    // La misma carpeta: nada se copió ni se anotó para borrar.
    expect(folders).toEqual(expect.arrayContaining(photos.map((p) => p.objectKey)))
    expect(
      await db.ownerDb.select().from(bulkLoadPhoto).where(eq(bulkLoadPhoto.loadId, loadId)),
    ).toEqual([])
    expect(await db.ownerDb.select().from(mediaTrash)).toEqual([])
    // Ya creada, no cambia; a Rosa le dice que la pasó Mario.
    const again = await call("rosa", "POST", `${loadBase()}/create`)
    expect(again.status).toBe(409)
    expect(again.json.error.message).toBe(
      "Mario Huamán ya pasó esta carga al catálogo: cambia cada producto en su página.",
    )
    expect(
      (
        await call(
          "rosa",
          "POST",
          `${loadBase()}/photos`,
          undefined,
          photo(await jpeg(1, 1, 1, 64)),
        )
      ).status,
    ).toBe(409)
  })

  it("«Descartar» cierra la carga y sus fotos se borran", async () => {
    const opened = await call("rosa", "POST", `${base}/imports`)
    const other = opened.json.load.id
    const up = await call(
      "rosa",
      "POST",
      `${base}/imports/${other}/photos`,
      undefined,
      photo(await jpeg(3, 3, 3, 64)),
    )
    expect(up.status).toBe(201)
    expect((await call("rosa", "DELETE", `${base}/imports/${other}`)).status).toBe(204)
    const late = await call("rosa", "DELETE", `${base}/imports/${other}`)
    expect(late.json.error.message).toBe("Descartaste esta carga. Abre otra para seguir.")
    expect((await db.ownerDb.select().from(mediaTrash)).map((t) => t.objectKey)).toEqual([
      `stores/${storeId}/imports/${other}/photos/${up.json.photo.id}`,
    ])
    await emptyMediaTrash(db.ownerDb, buckets)
    const list = (await call("rosa", "GET", `${base}/imports`)).json.loads
    expect(list.map((l: { state: string }) => l.state).sort()).toEqual(["created", "discarded"])
    // Sofi no ve las cargas.
    const seen = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      tx.select().from(bulkLoadPhoto),
    )
    expect(seen).toEqual([])
  })

  it("la carga es de la tienda: otra persona del catálogo la ve y la sigue, y la lista dice quién y cuándo", async () => {
    const opened = await call("rosa", "POST", `${base}/imports`)
    const shared = opened.json.load.id as string
    onTestFinished(async () => {
      await call("rosa", "DELETE", `${base}/imports/${shared}`)
    })
    const listed = (await call("mario", "GET", `${base}/imports`)).json.loads
    const row = listed.find((l: { id: string }) => l.id === shared)
    expect(row).toMatchObject({
      state: "open",
      createdBy: "u-rosa",
      createdByName: "Rosa Quispe",
    })
    // Se descarta sola a los 30 días de la última vez que alguien la tocó.
    expect(new Date(row.discardsAt).getTime() - new Date(row.touchedAt).getTime()).toBe(
      30 * 24 * 60 * 60 * 1000,
    )
    expect(Date.parse(row.createdAt)).toBeLessThanOrEqual(Date.parse(row.touchedAt))
    // Mario (Administrador) le suma una foto y le pone nombre a la carga que empezó Rosa.
    const up = await call(
      "mario",
      "POST",
      `${base}/imports/${shared}/photos?filename=bota.jpg`,
      undefined,
      photo(await jpeg(90, 60, 30, 64)),
    )
    expect(up.status).toBe(201)
    const named = await call(
      "mario",
      "PATCH",
      `${base}/imports/${shared}/products/${up.json.photo.itemId}`,
      {
        name: "Bota de cuero",
      },
    )
    expect(named.status).toBe(200)
    const seen = (await call("rosa", "GET", `${base}/imports/${shared}`)).json
    expect(seen.items.map((i: { name: string }) => i.name)).toEqual(["Bota de cuero"])
    expect(seen.load).toMatchObject({ createdByName: "Rosa Quispe" })
    expect(seen.load.discardsAt).toBeTruthy()
    // Ventas no cambia el catálogo: no ve ni sigue las cargas.
    expect((await call("lucia", "GET", `${base}/imports`)).status).toBe(403)
    expect((await call("lucia", "GET", `${base}/imports/${shared}`)).status).toBe(403)
    expect(
      (
        await call("lucia", "PATCH", `${base}/imports/${shared}/products/${up.json.photo.itemId}`, {
          name: "Otra",
        })
      ).status,
    ).toBe(403)
  })

  it("una carga que nadie toca en 30 días se descarta sola; sus fotos van a la papelera", async () => {
    await emptyMediaTrash(db.ownerDb, buckets)
    const old = (await call("rosa", "POST", `${base}/imports`)).json.load.id as string
    const fresh = (await call("rosa", "POST", `${base}/imports`)).json.load.id as string
    onTestFinished(async () => {
      await call("rosa", "DELETE", `${base}/imports/${fresh}`)
    })
    const up = await call(
      "rosa",
      "POST",
      `${base}/imports/${old}/photos?filename=sandalia.jpg`,
      undefined,
      photo(await jpeg(10, 120, 200, 64)),
    )
    expect(up.status).toBe(201)
    const touchedOf = async (id: string) =>
      (await db.ownerDb.select().from(bulkLoad).where(eq(bulkLoad.id, id)))[0]!.touchedAt
    const age = (id: string, days: number) =>
      db.ownerDb
        .update(bulkLoad)
        .set({ touchedAt: sql`now() - make_interval(days => ${days})` })
        .where(eq(bulkLoad.id, id))
    // Tocarla la vuelve a contar: Mario le cambia el nombre a un producto a los 31 días.
    await age(old, 31)
    const before = await touchedOf(old)
    expect(
      (
        await call("mario", "PATCH", `${base}/imports/${old}/products/${up.json.photo.itemId}`, {
          name: "Sandalia",
        })
      ).status,
    ).toBe(200)
    expect((await touchedOf(old)).getTime()).toBeGreaterThan(before.getTime())
    expect((await discardStaleLoads(db.ownerDb)).discarded).toBe(0)
    // Mirarla no la toca.
    await age(old, 31)
    await age(fresh, 29)
    await call("mario", "GET", `${base}/imports/${old}`)
    expect((await discardStaleLoads(db.ownerDb)).discarded).toBe(1)
    const [gone] = await db.ownerDb.select().from(bulkLoad).where(eq(bulkLoad.id, old))
    expect(gone).toMatchObject({ state: "discarded", finishedBy: BULK_LOAD_STALE_ACTOR })
    // Las fotos no se borran de golpe: la base anota su carpeta y el servidor la vacía después.
    expect((await db.ownerDb.select().from(mediaTrash)).map((t) => t.objectKey)).toEqual([
      `stores/${storeId}/imports/${old}/photos/${up.json.photo.id}`,
    ])
    expect(
      await db.ownerDb.select().from(bulkLoadPhoto).where(eq(bulkLoadPhoto.loadId, old)),
    ).toEqual([])
    // La de 29 días sigue abierta, y quien vuelve a la vencida sabe qué pasó.
    const [kept] = await db.ownerDb.select().from(bulkLoad).where(eq(bulkLoad.id, fresh))
    expect(kept!.state).toBe("open")
    const late = await call(
      "rosa",
      "POST",
      `${base}/imports/${old}/photos`,
      undefined,
      photo(await jpeg(1, 2, 3, 64)),
    )
    expect(late.status).toBe(409)
    expect(late.json.error.message).toBe(
      "Esta carga se descartó sola: pasaron 30 días sin tocarla. Abre otra para seguir.",
    )
    await emptyMediaTrash(db.ownerDb, buckets)
    expect(await db.ownerDb.select().from(mediaTrash)).toEqual([])
  })
})
