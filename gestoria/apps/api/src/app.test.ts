/**
 * El armazón de gestorIA (paso B1 del lienzo B), contra una base real y un token firmado como
 * el de la cuenta: entrar, crear la tienda, invitar y los permisos de cada rol; la copia de las
 * cuentas con los avisos firmados y la revisión diaria.
 */
import {
  accountCopy,
  customer,
  orderBalance,
  orderEvent,
  returnCase,
  saleOrder,
  store,
  storeEvent,
  storeLink,
  storeLinkCooldown,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, inArray, isNotNull, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type AccountConfig, reviewAccountCopies } from "./account.js"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import { DEMO_STORE_ID, seedDemoStore } from "./seed.js"
import { seedDemoCampaigns } from "./seed-campaigns.js"
import { seedDemoSegments } from "./seed-groups.js"
import { signMessage } from "./signature.js"
import { addDays } from "./time.js"

/** Los dos buckets en memoria (ADR 0246): el de la tienda y el de las clientas. */
const testBuckets = memoryBuckets()

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SECRET = `whsec_${Buffer.alloc(32, 4).toString("base64")}`

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let jwk: JWK
let app: ReturnType<typeof createApp>
let asked: string[][] = []
let accountAnswer: (ids: string[]) => unknown = (ids) => ({
  accounts: ids.map((userId) => ({ userId, found: false })),
})
let accountDown = false

const fakeAccount = (async (_url: URL, init: RequestInit) => {
  if (accountDown) return new Response(null, { status: 502 })
  const ids = (JSON.parse(String(init.body)) as { userIds: string[] }).userIds
  asked.push(ids)
  return Response.json(accountAnswer(ids))
}) as unknown as typeof fetch

function config(): AccountConfig {
  return {
    url: ACCOUNT,
    eventsSecret: SECRET,
    keys: createLocalJWKSet({ keys: [jwk] }),
    fetch: fakeAccount,
  }
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: config(),
    webURL: WEB,
    storage: testBuckets.store,
    attachments: testBuckets.attachments,
  })
})

afterAll(async () => {
  await db?.stop()
})

/** Un token como el de la cuenta en la entrada de gestorIA. */
async function tokenFor(
  userId: string,
  email: string,
  name: string,
  extra: { audience?: string; issuer?: string; iat?: number; emailVerified?: boolean } = {},
) {
  const iat = extra.iat ?? Math.floor(Date.now() / 1000)
  return new SignJWT({ email, emailVerified: extra.emailVerified ?? true, name, image: null })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject(userId)
    .setIssuer(extra.issuer ?? ACCOUNT)
    .setAudience(extra.audience ?? "gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(privateKey)
}

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  mario: { id: "u-mario", email: "mario@calzados.test", name: "Mario Huamán" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
  dueno: { id: "u-dueno", email: "dueno@polos.test", name: "Dueño Único" },
  admin: { id: "u-admin", email: "admin@polos.test", name: "Admin Polos" },
  nueva: { id: "u-nueva", email: "nueva@polos.test", name: "Nueva" },
  carmen: { id: "u-carmen", email: "carmen@tortas.test", name: "Carmen Huanca" },
  pedro: { id: "u-pedro", email: "pedro@panes.test", name: "Pedro Ríos" },
}
type Who = keyof typeof people

async function call(who: Who | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json", origin: WEB }
  if (who) {
    const p = people[who]
    headers.authorization = `Bearer ${await tokenFor(p.id, p.email, p.name)}`
  }
  const response = await app.request(`https://servidor.gestoria.test${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  // biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
  return { status: response.status, json: text ? (JSON.parse(text) as Record<string, any>) : {} }
}

let storeId = ""

describe("entrar con la cuenta", () => {
  it("sin token, con un token de otra app o vencido, no entra; con el de la cuenta, sí y queda su copia", async () => {
    expect((await call(null, "GET", "/api/me")).status).toBe(401)
    for (const extra of [
      { audience: "odentia" },
      { issuer: "https://api.odentia.test" },
      { iat: Math.floor(Date.now() / 1000) - 3600 },
      { emailVerified: false },
    ]) {
      const token = await tokenFor("u-rosa", "rosa@calzados.test", "Rosa", extra)
      const response = await app.request("https://servidor.gestoria.test/api/me", {
        headers: { authorization: `Bearer ${token}` },
      })
      expect(response.status, JSON.stringify(extra)).toBe(401)
    }
    const me = await call("rosa", "GET", "/api/me")
    expect(me.status).toBe(200)
    expect(me.json).toMatchObject({
      person: { userId: "u-rosa", email: "rosa@calzados.test" },
      stores: [],
      invitations: [],
    })
    const [copy] = await db.ownerDb
      .select()
      .from(accountCopy)
      .where(eq(accountCopy.userId, "u-rosa"))
    expect(copy).toMatchObject({
      name: "Rosa Quispe",
      email: "rosa@calzados.test",
      state: "active",
    })
  })

  it("acepta el emisor nuevo (account.) y el de antes (api.) del mismo dominio, y ningún otro (ADR 0257)", async () => {
    for (const [issuer, status] of [
      ["https://account.gestoria.test", 200],
      ["https://api.gestoria.test", 200],
      ["https://account.otro.test", 401],
      ["https://admin.gestoria.test", 401],
    ] as const) {
      const token = await tokenFor("u-rosa", "rosa@calzados.test", "Rosa Quispe", { issuer })
      const response = await app.request("https://api.gestoria.test/api/me", {
        headers: { authorization: `Bearer ${token}` },
      })
      expect(response.status, issuer).toBe(status)
    }
  })

  it("una copia vista hace rato, con la hora de la base en microsegundos, se pone al día sin colgarse", async () => {
    await db.ownerDb.execute(
      sql`insert into account_copy (user_id, name, email, state_changed_at, seen_at)
          values ('u-vieja', 'Vieja', 'vieja@calzados.test', now() - interval '1 day 0.000123 seconds', now() - interval '1 day')`,
    )
    const token = await tokenFor("u-vieja", "vieja@calzados.test", "Vieja")
    const response = await app.request("https://servidor.gestoria.test/api/me", {
      headers: { authorization: `Bearer ${token}` },
    })
    expect(response.status).toBe(200)
    // No se queda: la revisión diaria de más abajo cuenta las copias.
    await db.ownerDb.execute(sql`delete from account_copy where user_id = 'u-vieja'`)
  })

  it("CORS solo deja llamar a la app de gestorIA", async () => {
    const preflight = (origin: string) =>
      app.request("https://servidor.gestoria.test/api/me", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "GET",
          "access-control-request-headers": "authorization",
        },
      })
    expect((await preflight(WEB)).headers.get("access-control-allow-origin")).toBe(WEB)
    // La app guarda con todos los métodos que usa: sin PUT, «Guardar reglas» no salía del navegador.
    expect((await preflight(WEB)).headers.get("access-control-allow-methods")).toContain("PUT")
    expect(
      (await preflight("https://app.odentia.test")).headers.get("access-control-allow-origin"),
    ).toBeNull()
  })
})

describe("crear la tienda e invitar al equipo", () => {
  it("quien crea la tienda es su Dueño y la elige al entrar", async () => {
    expect(
      (
        await call("rosa", "POST", "/api/stores", {
          name: " ",
          link: "calzados-rosa",
          currency: "PEN",
        })
      ).json.error.fields,
    ).toHaveProperty("name")
    expect(
      (
        await call("rosa", "POST", "/api/stores", {
          name: "Calzados",
          link: "calzados-rosa",
          currency: "XYZ",
        })
      ).status,
    ).toBe(400)
    const created = await call("rosa", "POST", "/api/stores", {
      name: "Calzados Rosa",
      link: "calzados-rosa",
      currency: "pen",
    })
    expect(created.status).toBe(201)
    expect(created.json.store).toMatchObject({
      name: "Calzados Rosa",
      link: "calzados-rosa",
      currency: "PEN",
      role: "owner",
    })
    storeId = created.json.store.id
    const me = await call("rosa", "GET", "/api/me")
    expect(me.json.stores).toEqual([
      expect.objectContaining({
        id: storeId,
        role: "owner",
        permissions: expect.arrayContaining(["plan"]),
      }),
    ])
  })

  it("invita por correo; solo la cuenta de ese correo acepta", async () => {
    const invited = await call("rosa", "POST", `/api/stores/${storeId}/invitations`, {
      email: "Mario@Calzados.test",
      role: "admin",
    })
    expect(invited.status).toBe(201)
    expect(invited.json.invitation.link).toBe(`${WEB}/invitation/${invited.json.invitation.id}`)
    // Mario la ve al entrar, con el nombre de la tienda y de quien lo invitó.
    const forMario = await call("mario", "GET", "/api/me")
    expect(forMario.json.invitations).toEqual([
      expect.objectContaining({
        id: invited.json.invitation.id,
        storeName: "Calzados Rosa",
        invitedBy: "Rosa Quispe",
        role: "admin",
      }),
    ])
    // Con otra cuenta, el enlace no sirve.
    expect(
      (await call("ajena", "POST", `/api/invitations/${invited.json.invitation.id}/accept`)).status,
    ).toBe(404)
    expect(
      (await call("mario", "POST", `/api/invitations/${invited.json.invitation.id}/accept`)).json,
    ).toEqual({ storeId })
    // Ya usada, no vuelve a servir.
    expect(
      (await call("mario", "POST", `/api/invitations/${invited.json.invitation.id}/accept`)).status,
    ).toBe(404)
    const team = await call("rosa", "GET", `/api/stores/${storeId}/team`)
    expect(team.json.members).toEqual([
      expect.objectContaining({ userId: "u-mario", role: "admin", name: "Mario Huamán" }),
      expect.objectContaining({ userId: "u-rosa", role: "owner" }),
    ])
    const [added] = await db.ownerDb
      .select()
      .from(storeMember)
      .where(eq(storeMember.userId, "u-mario"))
    expect(added?.addedBy).toBe("u-rosa")
  })

  it("invitar otra vez al mismo correo renueva la invitación; a alguien del equipo, no", async () => {
    const first = await call("mario", "POST", `/api/stores/${storeId}/invitations`, {
      email: "lucia@calzados.test",
      role: "sales",
    })
    const again = await call("mario", "POST", `/api/stores/${storeId}/invitations`, {
      email: "lucia@calzados.test",
      role: "sales",
    })
    expect(again.status).toBe(201)
    expect(again.json.invitation.id).not.toBe(first.json.invitation.id)
    const team = await call("mario", "GET", `/api/stores/${storeId}/team`)
    expect(team.json.invitations).toEqual([
      expect.objectContaining({ id: again.json.invitation.id, email: "lucia@calzados.test" }),
    ])
    expect(
      (
        await call("mario", "POST", `/api/stores/${storeId}/invitations`, {
          email: "rosa@calzados.test",
          role: "sales",
        })
      ).status,
    ).toBe(409)
    expect(
      (await call("lucia", "POST", `/api/invitations/${first.json.invitation.id}/accept`)).status,
    ).toBe(404)
    expect(
      (await call("lucia", "POST", `/api/invitations/${again.json.invitation.id}/accept`)).status,
    ).toBe(200)
  })
})

describe("los permisos de cada rol (decisión 7)", () => {
  it("Ventas atiende pero no toca el equipo; el Administrador no toca al Dueño", async () => {
    const lucia = await call("lucia", "GET", `/api/stores/${storeId}`)
    expect(lucia.json.store.permissions).toEqual([
      "store.view",
      "team.view",
      "payments.view",
      "catalog.view",
      "sales.handle",
      "payments.confirm",
      "deliveries",
      "help.request",
      "notices.receive",
    ])
    expect((await call("lucia", "GET", `/api/stores/${storeId}/team`)).status).toBe(200)
    expect(
      (
        await call("lucia", "POST", `/api/stores/${storeId}/invitations`, {
          email: "x@calzados.test",
          role: "sales",
        })
      ).status,
    ).toBe(403)
    expect((await call("lucia", "DELETE", `/api/stores/${storeId}/team/u-mario`)).status).toBe(403)

    const mario = await call("mario", "GET", `/api/stores/${storeId}`)
    expect(mario.json.store.permissions).not.toContain("plan")
    expect(
      (
        await call("mario", "POST", `/api/stores/${storeId}/invitations`, {
          email: "x@calzados.test",
          role: "owner",
        })
      ).status,
    ).toBe(403)
    expect(
      (await call("mario", "PATCH", `/api/stores/${storeId}/team/u-rosa`, { role: "sales" }))
        .status,
    ).toBe(403)
    expect((await call("mario", "DELETE", `/api/stores/${storeId}/team/u-rosa`)).status).toBe(403)
    expect(
      (await call("mario", "PATCH", `/api/stores/${storeId}/team/u-lucia`, { role: "owner" }))
        .status,
    ).toBe(403)
    expect(
      (await call("mario", "PATCH", `/api/stores/${storeId}/team/u-lucia`, { role: "admin" }))
        .status,
    ).toBe(204)
    expect(
      (await call("mario", "PATCH", `/api/stores/${storeId}/team/u-lucia`, { role: "sales" }))
        .status,
    ).toBe(204)
  })

  it("la tienda nunca se queda sin dueño", async () => {
    const lastOwner = await call("rosa", "PATCH", `/api/stores/${storeId}/team/u-rosa`, {
      role: "admin",
    })
    expect(lastOwner.status).toBe(409)
    expect(lastOwner.json.error.code).toBe("LAST_OWNER")
    expect((await call("rosa", "DELETE", `/api/stores/${storeId}/team/u-rosa`)).status).toBe(409)
    // Antes de cerrar su cuenta, la pantalla sabe que Rosa es la única con el rol de Dueño.
    expect((await call("rosa", "GET", "/api/me")).json.stores).toEqual([
      expect.objectContaining({ id: storeId, role: "owner", onlyOwner: true }),
    ])
    expect((await call("mario", "GET", "/api/me")).json.stores).toEqual([
      expect.objectContaining({ id: storeId, onlyOwner: false }),
    ])
  })

  it("quien no es del equipo no sabe si la tienda existe", async () => {
    expect((await call("ajena", "GET", `/api/stores/${storeId}`)).status).toBe(404)
    expect((await call("ajena", "GET", `/api/stores/${storeId}/team`)).status).toBe(404)
    expect((await call("ajena", "GET", "/api/stores/no-es-un-id")).status).toBe(404)
  })

  it("cada cambio del equipo queda anotado con quién lo hizo", async () => {
    const events = await db.ownerDb.select().from(storeEvent).where(eq(storeEvent.storeId, storeId))
    expect(events.map((e) => `${e.action}:${e.actorUserId}`)).toEqual(
      expect.arrayContaining([
        "store.created:u-rosa",
        "invitation.created:u-rosa",
        "invitation.accepted:u-mario",
        "team.role:u-mario",
      ]),
    )
  })
})

describe("Inicio y los primeros pasos (tableros 5 y 16)", () => {
  const steps = (json: Record<string, unknown>) =>
    Object.fromEntries(
      ((json.setup as { steps: { step: string; state: string }[] }).steps ?? []).map((s) => [
        s.step,
        s.state,
      ]),
    )

  it("el Dueño ve las cifras del día y su tienda casi lista; Ventas, lo suyo sin totales", async () => {
    const rosa = await call("rosa", "GET", `/api/stores/${storeId}/home`)
    expect(rosa.status).toBe(200)
    expect(rosa.json.figures).toEqual({
      collected: { cents: 0, payments: 0 },
      toConfirm: { payments: 0, cents: 0 },
      due: { orders: 0, cents: 0 },
      leaves: { orders: 0, missed: 0 },
    })
    expect(rosa.json.toDo).toEqual([])
    // Argos no espera nada de ella todavía.
    expect(rosa.json.waiting).toEqual({ chats: [], argos: null })
    // Sin país, sin catálogo, sin medios ni entregas; el equipo ya está (Mario y Lucía).
    expect(steps(rosa.json)).toEqual({
      details: "falta",
      catalog: "falta",
      payments: "falta",
      deliveries: "falta",
      chats: "pronto",
      sofi: "falta",
      team: "hecho",
    })

    const lucia = await call("lucia", "GET", `/api/stores/${storeId}/home`)
    expect(lucia.status).toBe(200)
    expect(lucia.json.figures).toMatchObject({
      collected: null,
      toConfirm: { payments: 0, cents: null },
      due: null,
    })
    expect(lucia.json.setup).toBeNull()
    expect((await call("ajena", "GET", `/api/stores/${storeId}/home`)).status).toBe(404)
  })

  it("se salta solo lo que no aplica, y lo salta quien configura", async () => {
    const skip = (who: Who, step: string) =>
      call(who, "POST", `/api/stores/${storeId}/onboarding/skip`, { step })
    expect((await skip("lucia", "sofi")).status).toBe(403)
    expect((await skip("rosa", "payments")).status).toBe(400)
    expect((await skip("rosa", "otro")).status).toBe(400)
    expect((await skip("mario", "sofi")).status).toBe(200)
    expect((await skip("rosa", "sofi")).status).toBe(200)
    const home = await call("rosa", "GET", `/api/stores/${storeId}/home`)
    expect(steps(home.json)).toMatchObject({ sofi: "saltado", payments: "falta" })
    const [saved] = await db.ownerDb.execute<{ skipped: string[]; updated_by: string }>(
      sql`select skipped, updated_by from store_setup where store_id = ${storeId}`,
    )
    expect(saved).toEqual({ skipped: ["sofi"], updated_by: "u-rosa" })
  })
})

describe("Configuración: lo que falta para vender", () => {
  it("quien configura ve cómo está cada parte con lo guardado; Ventas no, y nunca las llaves", async () => {
    const rosa = await call("rosa", "GET", `/api/stores/${storeId}/settings/summary`)
    expect(rosa.status).toBe(200)
    // Lo mismo que los primeros pasos de Inicio, con «No lo necesito» aplicado.
    const steps = Object.fromEntries(
      (rosa.json.steps as { step: string; state: string }[]).map((s) => [s.step, s.state]),
    )
    expect(steps).toMatchObject({ catalog: "falta", sofi: "saltado", chats: "pronto" })
    expect(rosa.json).toMatchObject({
      paymentLink: null,
      payments: [],
      deliveries: [],
      catalog: { withStock: 0 },
      team: { members: 3, supportAsks: 0 },
      sofi: { enabled: false, tried: false, toAnswer: 0 },
    })
    // El plan es del Dueño: al Administrador no le llega.
    const mario = await call("mario", "GET", `/api/stores/${storeId}/settings/summary`)
    expect(mario.status).toBe(200)
    expect(mario.json.plan).toBeNull()
    expect((await call("lucia", "GET", `/api/stores/${storeId}/settings/summary`)).status).toBe(403)
    expect((await call("ajena", "GET", `/api/stores/${storeId}/settings/summary`)).status).toBe(404)
    expect(JSON.stringify(rosa.json)).not.toMatch(/token|secret|Enc"/i)
  })

  it("un link de pago sin pasarela no cobra: no cuenta como forma de pago, ni aquí ni en Inicio", async () => {
    const base = `/api/stores/${storeId}`
    const link = await call("rosa", "POST", `${base}/payment-methods`, {
      name: "Pago en línea",
      typeCode: "68",
      collection: "link",
    })
    expect(link.status).toBe(201)
    const payments = (list: { step: string; state: string }[]) =>
      list.find((s) => s.step === "payments")?.state
    expect(payments((await call("rosa", "GET", `${base}/settings/summary`)).json.steps)).toBe(
      "falta",
    )
    expect(payments((await call("rosa", "GET", `${base}/home`)).json.setup.steps)).toBe("falta")
    expect(
      (await call("rosa", "DELETE", `${base}/payment-methods/${link.json.method.id}`)).status,
    ).toBe(204)
  })
})

describe("Configuración: Datos de la tienda y Tu marca (tablero 10)", () => {
  /** Un PNG de 1 × 1 rosado: lo que se mira es su contenido, no su nombre. */
  const PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4H8bwHwAE/wJ/l6pZhwAAAABJRU5ErkJggg==",
    "base64",
  )
  /** «Guardar» de Tu marca: los campos y, si cambian, el logo y la portada, en un formulario. */
  async function saveBrand(
    who: Who,
    fields: { publicName?: string; brandColor?: string; link?: string | null },
    images: { logo?: Uint8Array; cover?: Uint8Array; quitar?: string[] } = {},
  ) {
    const p = people[who]
    const form = new FormData()
    form.set("publicName", fields.publicName ?? "")
    form.set("brandColor", fields.brandColor ?? "")
    if (fields.link) form.set("link", fields.link)
    for (const kind of ["logo", "cover"] as const) {
      const bytes = images[kind]
      if (bytes) form.set(kind, new Blob([bytes]), kind)
    }
    for (const kind of images.quitar ?? []) form.append("quitar", kind)
    const response = await app.request(
      `https://servidor.gestoria.test/api/stores/${storeId}/brand`,
      {
        method: "POST",
        headers: {
          origin: WEB,
          authorization: `Bearer ${await tokenFor(p.id, p.email, p.name)}`,
        },
        body: form,
      },
    )
    return {
      status: response.status,
      json: (await response.json()) as Record<string, any>,
    }
  }
  async function checkLink(name: string) {
    return call("rosa", "GET", `/api/stores/${storeId}/brand/link?name=${encodeURIComponent(name)}`)
  }

  it("Ventas ve la marca y no la cambia; el Dueño cambia los datos y queda anotado", async () => {
    expect((await call("lucia", "GET", `/api/stores/${storeId}/brand`)).status).toBe(200)
    const data = { name: "Calzados Rosa", country: "PE", timeZone: "America/Lima" }
    expect((await call("lucia", "PATCH", `/api/stores/${storeId}/details`, data)).status).toBe(403)
    expect((await saveBrand("lucia", {}, { logo: PNG })).status).toBe(403)
    const bad = await call("rosa", "PATCH", `/api/stores/${storeId}/details`, {
      ...data,
      timeZone: "America/Narnia",
    })
    expect(bad.json.error.fields).toHaveProperty("timeZone")
    const saved = await call("rosa", "PATCH", `/api/stores/${storeId}/details`, data)
    expect(saved.json.store).toMatchObject({ country: "PE", timeZone: "America/Lima" })
    const events = await db.ownerDb.select().from(storeEvent).where(eq(storeEvent.storeId, storeId))
    expect(events.map((e) => e.action)).toContain("settings.store")
  })

  it("el color se guarda como se escribe en la base y el nombre del link rechaza los reservados", async () => {
    const brand = (body: { publicName: string; brandColor: string; link: string }) =>
      saveBrand("rosa", body)
    const reserved = await brand({ publicName: "", brandColor: "", link: "4dm1n" })
    expect(reserved.status).toBe(400)
    expect(reserved.json.error.fields).toHaveProperty("link")
    const ok = await brand({ publicName: " Rosa ", brandColor: "BE185D", link: "Calzados-Rosa" })
    expect(ok.json.brand).toMatchObject({
      publicName: "Rosa",
      brandColor: "#be185d",
      link: "calzados-rosa",
    })
    // El color pinta la app de todo el equipo: llega con la tienda.
    expect((await call("lucia", "GET", "/api/me")).json.stores).toEqual([
      expect.objectContaining({ id: storeId, brandColor: "#be185d" }),
    ])
  })

  it("un nombre del link es de una sola tienda; el de antes se queda con ella", async () => {
    const [other] = await db.ownerDb
      .insert(store)
      .values({ name: "Otra", currency: "PEN", createdBy: "u-ajena" })
      .returning({ id: store.id })
    await db.ownerDb
      .insert(storeLink)
      .values({ name: "zapatos-ana", storeId: other!.id, createdBy: "u-ajena" })
    const brand = (link: string, images = {}) =>
      saveBrand("rosa", { publicName: "", brandColor: "", link }, images)
    // La pantalla lo dice al escribirlo, con uno libre parecido; de la otra tienda no sabe nada más.
    expect((await checkLink("zapatos-ana")).json.check).toEqual({
      name: "zapatos-ana",
      state: "taken",
      message: "Ya la usa otra tienda.",
      suggestion: "zapatos-ana-lima",
    })
    expect((await checkLink("zapatos-rosa")).json.check.state).toBe("available")
    expect((await checkLink("pago")).json.check.state).toBe("invalid")
    expect(
      (await call("lucia", "GET", `/api/stores/${storeId}/brand/link?name=zapatos-ana`)).status,
    ).toBe(403)
    // Si el link no se puede, no se guarda nada: tampoco el logo que iba con él.
    const taken = await brand("zapatos-ana", { logo: PNG })
    expect(taken.status).toBe(409)
    expect(taken.json.error.fields).toHaveProperty("link")
    expect((await call("rosa", "GET", `/api/stores/${storeId}/brand`)).json.brand.logo).toBeNull()
    expect((await brand("calzadosrosa")).json.brand.link).toBe("calzadosrosa")
    expect((await checkLink("calzadosrosa")).json.check.state).toBe("current")
    // Volver al de antes lo vuelve a usar, sin chocar consigo mismo.
    expect((await brand("calzados-rosa")).json.brand).toMatchObject({
      link: "calzados-rosa",
      publicName: null,
      brandColor: null,
    })
    expect((await checkLink("calzadosrosa")).json.check.state).toBe("owned")
    const links = await db.ownerDb.select().from(storeLink).where(eq(storeLink.storeId, storeId))
    expect(links.filter((l) => l.current).map((l) => l.name)).toEqual(["calzados-rosa"])
    expect(links.map((l) => l.name).sort()).toEqual(["calzados-rosa", "calzadosrosa"])
  })

  it("el logo y la portada se guardan con lo demás, se miran por su contenido y se quitan", async () => {
    const svg = await saveBrand("rosa", {}, { logo: Buffer.from("<svg></svg>") })
    expect(svg.status).toBe(400)
    expect(svg.json.error.fields).toHaveProperty("logo")
    const put = await saveBrand("rosa", { brandColor: "#be185d" }, { logo: PNG, cover: PNG })
    expect(put.status).toBe(200)
    expect(put.json.brand.logo?.version).toBeGreaterThan(0)
    expect(put.json.brand.cover?.version).toBeGreaterThan(0)
    expect(put.json.brand.brandColor).toBe("#be185d")
    const p = people.lucia
    const seen = await app.request(
      `https://servidor.gestoria.test/api/stores/${storeId}/brand/logo`,
      {
        headers: { origin: WEB, authorization: `Bearer ${await tokenFor(p.id, p.email, p.name)}` },
      },
    )
    expect(seen.headers.get("content-type")).toBe("image/png")
    // Lo que no se manda no cambia: quitar el logo deja la portada.
    const removed = await saveBrand("rosa", { brandColor: "#be185d" }, { quitar: ["logo"] })
    expect(removed.json.brand.logo).toBeNull()
    expect(removed.json.brand.cover).not.toBeNull()
    const events = await db.ownerDb.select().from(storeEvent).where(eq(storeEvent.storeId, storeId))
    expect(events.filter((e) => e.action === "settings.brand").map((e) => e.detail)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ logo: "changed", cover: "changed" }),
        { logo: "removed" },
      ]),
    )
  })
})

describe("la copia de las cuentas", () => {
  const notice = (id: string, type: string, userId: string, secret = SECRET) => {
    const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data: { userId } })
    return app.request("https://servidor.gestoria.test/webhooks/account", {
      method: "POST",
      headers: { "content-type": "application/json", ...signMessage({ secret, id, body }) },
      body,
    })
  }

  it("firma como la especificación de Standard Webhooks", () => {
    const spec = signMessage({
      secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
      body: '{"test": 2432232314}',
      timestamp: 1614265330,
    })
    expect(spec["webhook-signature"]).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=")
  })

  it("al cerrarse una cuenta, sale de sus equipos y no entra; un aviso repetido no se aplica dos veces", async () => {
    expect(
      (
        await notice(
          "evt-falso",
          "cuenta.cerrada",
          "u-lucia",
          `whsec_${Buffer.alloc(32, 9).toString("base64")}`,
        )
      ).status,
    ).toBe(401)
    expect((await notice("evt-1", "cuenta.cerrada", "u-lucia")).status).toBe(200)
    expect((await notice("evt-1", "cuenta.cerrada", "u-lucia")).status).toBe(200)
    const [copy] = await db.ownerDb
      .select()
      .from(accountCopy)
      .where(eq(accountCopy.userId, "u-lucia"))
    expect(copy?.state).toBe("closed")
    const team = await call("rosa", "GET", `/api/stores/${storeId}/team`)
    expect(team.json.members.map((m: { userId: string }) => m.userId)).not.toContain("u-lucia")
    const closures = await db.ownerDb
      .select()
      .from(storeEvent)
      .where(eq(storeEvent.action, "account.closed"))
    expect(closures).toHaveLength(1)
    // Con un token de antes del cierre, no entra.
    const before = await tokenFor("u-lucia", "lucia@calzados.test", "Lucía", {
      iat: Math.floor(Date.now() / 1000) - 60,
    })
    const response = await app.request("https://servidor.gestoria.test/api/me", {
      headers: { authorization: `Bearer ${before}` },
    })
    expect(response.status).toBe(403)
    // Un aviso de alguien que nunca usó gestorIA se recibe y no hace nada.
    expect((await notice("evt-2", "cuenta.cerrada", "u-desconocida")).status).toBe(200)
  })

  it("un token emitido después del cierre prueba que la cuenta volvió a abrirse", async () => {
    const later = await tokenFor("u-lucia", "lucia@calzados.test", "Lucía", {
      iat: Math.floor(Date.now() / 1000) + 2,
    })
    const response = await app.request("https://servidor.gestoria.test/api/me", {
      headers: { authorization: `Bearer ${later}` },
    })
    expect(response.status).toBe(200)
    // Volvió sin tiendas: su lugar en el equipo se perdió con el cierre.
    expect(((await response.json()) as { stores: unknown[] }).stores).toEqual([])
  })

  it("otro aviso de la cuenta se resuelve preguntándole lo vigente de esa persona", async () => {
    asked = []
    accountAnswer = (ids) => ({
      accounts: ids.map((userId) => ({
        userId,
        found: true,
        blocked: true,
        name: "Mario H.",
        email: "mario@calzados.test",
        emailVerified: true,
        image: null,
      })),
    })
    expect((await notice("evt-3", "cuenta.bloqueada", "u-mario")).status).toBe(200)
    expect(asked).toEqual([["u-mario"]])
    const [copy] = await db.ownerDb
      .select()
      .from(accountCopy)
      .where(eq(accountCopy.userId, "u-mario"))
    expect(copy).toMatchObject({ state: "blocked", name: "Mario H." })
    // Bloqueado no se le saca del equipo, pero no entra.
    expect(
      await db.ownerDb.select().from(storeMember).where(eq(storeMember.userId, "u-mario")),
    ).toHaveLength(1)
    const before = await tokenFor("u-mario", "mario@calzados.test", "Mario", {
      iat: Math.floor(Date.now() / 1000) - 60,
    })
    expect(
      (
        await app.request("https://servidor.gestoria.test/api/me", {
          headers: { authorization: `Bearer ${before}` },
        })
      ).status,
    ).toBe(403)
    // Si la cuenta no responde, el aviso falla y la cuenta lo reintenta.
    accountDown = true
    expect((await notice("evt-4", "cuenta.reabierta", "u-mario")).status).toBe(503)
    accountDown = false
  })

  it("la revisión diaria pone al día cada copia una vez al día, y no toca la que la cuenta no conoce", async () => {
    asked = []
    accountAnswer = (ids) => ({
      accounts: ids.map((userId) =>
        userId === "u-rosa"
          ? {
              userId,
              found: true,
              blocked: false,
              name: "Rosa Q. de Torres",
              email: "rosa@calzados.test",
              emailVerified: true,
              image: null,
            }
          : userId === "u-mario"
            ? {
                userId,
                found: true,
                blocked: false,
                name: "Mario Huamán",
                email: "mario@calzados.test",
                emailVerified: true,
                image: null,
              }
            : {
                userId,
                found: false,
                blocked: false,
                name: null,
                email: null,
                emailVerified: false,
                image: null,
              },
      ),
    })
    const run = await reviewAccountCopies(db.ownerDb, config())
    expect(run.failed).toBe(false)
    // Mario se revisó hoy con su aviso: no se pregunta otra vez. La cerrada tampoco.
    expect(asked.flat().sort()).toEqual(["u-ajena", "u-lucia", "u-rosa"])
    const copies = await db.ownerDb.select().from(accountCopy)
    const byId = Object.fromEntries(copies.map((c) => [c.userId, c]))
    expect(byId["u-rosa"]?.name).toBe("Rosa Q. de Torres")
    expect(byId["u-mario"]?.state).toBe("blocked")
    expect(byId["u-ajena"]?.state).toBe("active")
    // En el mismo día no vuelve a preguntar.
    asked = []
    expect((await reviewAccountCopies(db.ownerDb, config())).reviewed).toBe(0)
    expect(asked).toEqual([])
  })
})

describe("cuando quien manda deja de poder", () => {
  it("al cerrar su cuenta el único Dueño, el Administrador más antiguo pasa a Dueño y sus invitaciones se anulan", async () => {
    const created = await call("dueno", "POST", "/api/stores", {
      name: "Polos",
      link: "polos-lima",
      currency: "PEN",
    })
    const polos = created.json.store.id as string
    const toAdmin = await call("dueno", "POST", `/api/stores/${polos}/invitations`, {
      email: "admin@polos.test",
      role: "admin",
    })
    expect(
      (await call("admin", "POST", `/api/invitations/${toAdmin.json.invitation.id}/accept`)).status,
    ).toBe(200)
    const toNew = await call("dueno", "POST", `/api/stores/${polos}/invitations`, {
      email: "nueva@polos.test",
      role: "owner",
    })
    const body = JSON.stringify({
      type: "cuenta.cerrada",
      timestamp: new Date().toISOString(),
      data: { userId: "u-dueno" },
    })
    const closed = await app.request("https://servidor.gestoria.test/webhooks/account", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...signMessage({ secret: SECRET, id: "evt-dueno", body }),
      },
      body,
    })
    expect(closed.status).toBe(200)
    const team = await call("admin", "GET", `/api/stores/${polos}/team`)
    expect(team.json.members).toEqual([
      expect.objectContaining({ userId: "u-admin", role: "owner" }),
    ])
    expect(team.json.invitations).toEqual([])
    expect(
      (await call("nueva", "POST", `/api/invitations/${toNew.json.invitation.id}/accept`)).status,
    ).toBe(404)
  })

  it("si quien invitó ya no puede dar ese rol, su invitación no vale", async () => {
    const created = await call("admin", "GET", "/api/me")
    const polos = (created.json.stores as { id: string; name: string }[]).find(
      (s) => s.name === "Polos",
    )!.id
    // Un Administrador invita como Ventas y después lo quitan del equipo.
    const first = await call("admin", "POST", `/api/stores/${polos}/invitations`, {
      email: "nueva@polos.test",
      role: "admin",
    })
    expect(
      (await call("nueva", "POST", `/api/invitations/${first.json.invitation.id}/accept`)).status,
    ).toBe(200)
    const byNew = await call("nueva", "POST", `/api/stores/${polos}/invitations`, {
      email: "ajena@otra.test",
      role: "sales",
    })
    expect((await call("admin", "DELETE", `/api/stores/${polos}/team/u-nueva`)).status).toBe(204)
    expect(
      (await call("ajena", "POST", `/api/invitations/${byNew.json.invitation.id}/accept`)).status,
    ).toBe(404)
  })
})

describe("la tienda de ejemplo", () => {
  it("Calzados Rosa se siembra con su equipo y una invitación para quien la va a usar", async () => {
    await seedDemoStore(db.ownerDb, "Yo@Ejemplo.test")
    await seedDemoStore(db.ownerDb, "yo@ejemplo.test")
    const token = await tokenFor("u-yo", "yo@ejemplo.test", "Yo")
    const me = await app.request("https://servidor.gestoria.test/api/me", {
      headers: { authorization: `Bearer ${token}` },
    })
    const body = (await me.json()) as {
      invitations: { id: string; storeName: string; role: string }[]
    }
    // Y Tortas Carmen, que recién empieza: para ver sus primeros pasos (tablero 16).
    expect(body.invitations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ storeName: "Calzados Rosa", role: "owner" }),
        expect.objectContaining({ storeName: "Tortas Carmen", role: "owner" }),
      ]),
    )
    expect(body.invitations).toHaveLength(2)
    const rosaInvitation = body.invitations.find((i) => i.storeName === "Calzados Rosa")
    // Clientes (entrega 4): dos Mariela Ríos por mirar, y Andrea Castillo ya unida por una persona.
    const records = await db.ownerDb
      .select({ name: customer.name, mergedInto: customer.mergedInto })
      .from(customer)
      .where(inArray(customer.name, ["Mariela Ríos", "Andrea Castillo"]))
    expect(records.filter((f) => f.name === "Mariela Ríos").map((f) => f.mergedInto)).toEqual([
      null,
      null,
    ])
    expect(
      records
        .filter((f) => f.name === "Andrea Castillo")
        .map((f) => Boolean(f.mergedInto))
        .sort(),
    ).toEqual([false, true])

    // Corregir sin anular: Gabriela cambió su pedido pagado y Jorge volvió sin entregar.
    const corrected = await db.ownerDb
      .select({ name: saleOrder.customerName, state: saleOrder.state, action: orderEvent.action })
      .from(saleOrder)
      .innerJoin(orderEvent, eq(orderEvent.orderId, saleOrder.id))
      .where(sql`${saleOrder.customerName} in ('Gabriela Rojas', 'Jorge Paredes')
        and ${orderEvent.action} in ('changed', 'not_delivered')`)
    expect(corrected).toEqual(
      expect.arrayContaining([
        { name: "Gabriela Rojas", state: "to_ship", action: "changed" },
        { name: "Jorge Paredes", state: "to_ship", action: "not_delivered" },
      ]),
    )

    // Cambios y devoluciones: la devolución de Mariela (de antes de la política) ya volvió y quedó
    // anotado lo que se le devolvió.
    const exchanges = await db.ownerDb
      .select({
        name: saleOrder.customerName,
        state: saleOrder.state,
        total: saleOrder.totalCents,
        refunded: orderBalance.refundedCents,
        over: orderBalance.overCents,
      })
      .from(saleOrder)
      .innerJoin(orderBalance, eq(orderBalance.orderId, saleOrder.id))
      .where(isNotNull(saleOrder.exchangeOfId))
    expect(exchanges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Mariela Ríos", state: "delivered", over: 0 }),
      ]),
    )
    expect(exchanges.find((e) => e.name === "Mariela Ríos")!.refunded).toBeGreaterThan(0)
    // Con la política de la tienda (lienzo de Pedidos, tablero 10): los casos del prototipo, cada uno
    // en su paso, una sola vez aunque se siembre otra vez.
    const cases = await db.ownerDb
      .select({
        name: saleOrder.customerName,
        state: returnCase.state,
        insists: returnCase.insists,
      })
      .from(returnCase)
      .innerJoin(saleOrder, eq(saleOrder.id, returnCase.orderId))
    expect(cases.map((c) => [c.name, c.state, c.insists]).sort()).toEqual(
      [
        ["Andrea Castillo", "requested", false],
        ["Carolina Díaz", "closed", false],
        ["Daniela Ríos", "reviewed", false],
        ["Fernanda Campos", "closed", false],
        ["Gabriela Ruiz", "received", false],
        ["Jimena Prado", "requested", true],
        ["Kiara Soto", "approved", false],
        ["Melissa Vargas", "closed", false],
        ["Milagros Rojas", "closed", false],
        ["Patricia Gómez", "requested", false],
        ["Renata Flores", "reviewed", false],
        ["Sandra Paz", "requested", false],
      ].sort(),
    )

    // Ya en el equipo, sembrar otra vez no le deja otra invitación y le suma su pregunta en la
    // Ayuda, que muestra a cada persona solo las suyas.
    const asYo = (method: string, path: string) =>
      app.request(`https://servidor.gestoria.test${path}`, {
        method,
        headers: { authorization: `Bearer ${token}` },
      })
    expect((await asYo("POST", `/api/invitations/${rosaInvitation?.id}/accept`)).status).toBe(200)
    await seedDemoStore(db.ownerDb, "yo@ejemplo.test")
    const again = (await (await asYo("GET", "/api/me")).json()) as {
      invitations: { storeName: string }[]
    }
    expect(again.invitations.map((i) => i.storeName)).toEqual(["Tortas Carmen"])
    // Inicio (tablero 5): Jorge volvió sin entregar y su nuevo día es hoy (toca empacarlo otra vez,
    // una sola línea), y dos Mariela Ríos esperan que alguien compare.
    // Calzados Rosa ya tiene todo lo de una tienda que vende: no ve los primeros pasos.
    const home = (await (await asYo("GET", `/api/stores/${DEMO_STORE_ID}/home`)).json()) as {
      toDo: { kind: string; customer?: string }[]
      setup: unknown
    }
    expect(home.toDo).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "pack", customer: "Jorge Paredes" }),
        expect.objectContaining({ kind: "same" }),
      ]),
    )
    expect(home.setup).toBeNull()
    // Despachos hoy (lienzo de Despachos, decisiones 3 a 5, 17 y 22): Kiara es una parada «Por
    // recoger» de Kevin, Lorena lleva vuelto de S/ 81, Melissa vuelve a la tienda con el viaje a su
    // saldo y, para quien ve Caja, el cierre de Jhon.
    const board = (await (await asYo("GET", `/api/stores/${DEMO_STORE_ID}/dispatch`)).json()) as {
      deliveries: {
        id: string
        customerName: string
        step: string
        change: { changeCents: number | null } | null
        tripCents: number
        pickup: { kind: string; back: string } | null
        photoId: string | null
      }[]
      today: string
      toReceive: { name: string | null; cents: number }[] | null
    }
    const shown = (name: string) => board.deliveries.find((d) => d.customerName === name)
    expect(shown("Kiara Soto")).toMatchObject({
      step: "to_pick_up",
      pickup: { kind: "return", back: expect.stringContaining("Zapatilla urbana") },
      photoId: expect.any(String),
    })
    expect(shown("Lorena Díaz")?.change).toMatchObject({ changeCents: 8100 })
    expect(shown("Melissa Ruiz")).toMatchObject({ step: "returning", tripCents: 1000 })
    expect(board.toReceive?.some((g) => g.name?.startsWith("Jhon") && g.cents > 0)).toBe(true)
    // «Pasar a…» del recojo mueve también el día del caso, no la entrega que ya se hizo.
    const trip = shown("Kiara Soto")
    const tomorrow = addDays(board.today, 1)
    const moved = await app.request(
      `https://servidor.gestoria.test/api/stores/${DEMO_STORE_ID}/orders/${trip?.id}/reschedule`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ deliverOn: tomorrow, notify: false }),
      },
    )
    expect(moved.status, await moved.clone().text()).toBe(200)
    const [kiaraCase] = await db.ownerDb
      .select({ pickupOn: returnCase.pickupOn })
      .from(returnCase)
      .where(eq(returnCase.exchangeOrderId, trip?.id ?? ""))
    expect(kiaraCase?.pickupOn).toBe(tomorrow)
    // «Lo que falta» (Configuración): Calzados Rosa vende, pero le falta la pasarela y probar a
    // Sofi, y soporte pide mirar la tienda (se responde en Equipo y repartidores).
    const overview = (await (
      await asYo("GET", `/api/stores/${DEMO_STORE_ID}/settings/summary`)
    ).json()) as {
      paymentLink: unknown
      plan: { name: string; status: string; toPay: boolean } | null
      sofi: { enabled: boolean; tried: boolean; toAnswer: number; toReview: number }
      team: { supportAsks: number }
      catalog: { withStock: number }
    }
    expect(overview.paymentLink).toBeNull()
    // El cobro de la semilla espera su pago: el plan lleva su punto.
    expect(overview.plan).toMatchObject({ name: "Tienda", status: "active", toPay: true })
    // Y tres preguntas que Sofi no supo, por responder en «Lo que aprendió», y lo que propone
    // gestorIA del mocasín azul, que vuelve porque queda chico («Lo que aprende gestorIA»).
    expect(overview.sofi).toEqual({ enabled: true, tried: true, toAnswer: 3, toReview: 1 })
    const knows = (await (
      await asYo("GET", `/api/stores/${DEMO_STORE_ID}/sofi/knowledge`)
    ).json()) as {
      fits: { name: string; motive: string; returned: number }[]
    }
    expect(knows.fits).toEqual([
      expect.objectContaining({ name: "Mocasín azul", motive: "too_small", returned: 3 }),
    ])
    expect(overview.team.supportAsks).toBe(1)
    expect(overview.catalog.withStock).toBeGreaterThan(0)
    const help = (await (await asYo("GET", `/api/stores/${DEMO_STORE_ID}/help/cases`)).json()) as {
      questions: { question: string; replies: unknown[] }[]
    }
    expect(help.questions).toEqual([
      expect.objectContaining({
        question: "¿Dónde le digo a Sofi el horario de la tienda?",
        replies: [
          expect.objectContaining({ body: expect.stringContaining("«Cuándo te deja un mensaje»") }),
        ],
      }),
    ])
  })

  it("la demo entera se siembra: los grupos y las campañas caben con lo que separan los pedidos por pagar", async () => {
    // Los pedidos por pagar de la demo separan lo suyo (ADR 0241): lo que se anota después en los
    // grupos y las campañas no puede quedarse sin el par que necesita.
    await seedDemoStore(db.ownerDb, "yo@ejemplo.test")
    await seedDemoSegments(db.ownerDb, DEMO_STORE_ID)
    await seedDemoCampaigns(db.ownerDb, DEMO_STORE_ID)
    const [jimena] = await db.ownerDb
      .select({ state: saleOrder.state })
      .from(saleOrder)
      .where(eq(saleOrder.customerName, "Jimena Paredes"))
    expect(jimena).toEqual({ state: "to_pay" })
  })
})

describe("antes de cerrar la cuenta", () => {
  it("con dos Dueños, ninguno es el único; con uno solo, sí", async () => {
    const created = await call("ajena", "POST", "/api/stores", {
      name: "Dos Dueños",
      link: "dos-duenos",
      currency: "PEN",
    })
    const id = created.json.store.id as string
    const onlyOwner = async (who: Who) =>
      (
        (await call(who, "GET", "/api/me")).json.stores as { id: string; onlyOwner: boolean }[]
      ).find((s) => s.id === id)?.onlyOwner
    expect(await onlyOwner("ajena")).toBe(true)
    const invited = await call("ajena", "POST", `/api/stores/${id}/invitations`, {
      email: "nueva@polos.test",
      role: "owner",
    })
    expect(
      (await call("nueva", "POST", `/api/invitations/${invited.json.invitation.id}/accept`)).status,
    ).toBe(200)
    expect(await onlyOwner("ajena")).toBe(false)
    expect(await onlyOwner("nueva")).toBe(false)
  })
})

describe("crear tu tienda con su dirección web (lienzo «Crear tu tienda»)", () => {
  const check = (who: Who, name: string) =>
    call(who, "GET", `/api/stores/link-check?name=${encodeURIComponent(name)}`)

  it("antes de tener tienda se comprueba la dirección sin saber nada de la otra tienda", async () => {
    expect((await call(null, "GET", "/api/stores/link-check?name=tortas")).status).toBe(401)
    expect((await check("carmen", "pago")).json.check.state).toBe("invalid")
    expect((await check("carmen", "tortas-carmen")).json.check).toEqual({
      name: "tortas-carmen",
      state: "available",
    })
    const created = await call("carmen", "POST", "/api/stores", {
      name: "Tortas Carmen",
      link: "tortas-carmen",
      currency: "PEN",
      country: "PE",
    })
    expect(created.status).toBe(201)
    // Para otra persona ya está en uso: solo eso y una sugerencia, nunca de qué tienda es.
    const taken = (await check("pedro", "tortas-carmen")).json.check
    expect(taken).toEqual({
      name: "tortas-carmen",
      state: "taken",
      message: "Ya la usa otra tienda.",
      suggestion: expect.any(String),
    })
    expect(JSON.stringify(taken)).not.toContain(created.json.store.id)
    // Sin dirección no se crea; con una ocupada no se crea nada.
    expect(
      (await call("pedro", "POST", "/api/stores", { name: "Panes", currency: "PEN" })).json.error
        .fields,
    ).toHaveProperty("link")
    const clash = await call("pedro", "POST", "/api/stores", {
      name: "Panes Pedro",
      link: "tortas-carmen",
      currency: "PEN",
    })
    expect(clash.status).toBe(409)
    expect(clash.json.error.fields).toHaveProperty("link")
    expect((await call("pedro", "GET", "/api/me")).json.stores).toEqual([])
    const me = await call("carmen", "GET", "/api/me")
    expect(me.json.stores).toEqual([
      expect.objectContaining({ name: "Tortas Carmen", link: "tortas-carmen", canLeave: false }),
    ])
  })

  it("guarda 3 direcciones anteriores; la cuarta suelta la más antigua y queda bloqueada 90 días", async () => {
    const carmenStore = (await call("carmen", "GET", "/api/me")).json.stores[0].id as string
    const p = people.carmen
    const save = async (link: string) => {
      const form = new FormData()
      form.set("publicName", "")
      form.set("brandColor", "")
      form.set("link", link)
      const response = await app.request(
        `https://servidor.gestoria.test/api/stores/${carmenStore}/brand`,
        {
          method: "POST",
          headers: {
            origin: WEB,
            authorization: `Bearer ${await tokenFor(p.id, p.email, p.name)}`,
          },
          body: form,
        },
      )
      return { status: response.status, json: (await response.json()) as Record<string, any> }
    }
    for (const link of ["tortas-carmen-2", "tortas-carmen-3", "tortas-carmen-4"])
      expect((await save(link)).status).toBe(200)
    const third = (await call("carmen", "GET", `/api/stores/${carmenStore}/brand`)).json.brand
    expect(third.link).toBe("tortas-carmen-4")
    expect(third.previousLinks).toEqual(["tortas-carmen", "tortas-carmen-2", "tortas-carmen-3"])
    // La cuarta vez se suelta la más antigua, y queda anotado cuál.
    const fourth = await save("tortas-carmen-5")
    expect(fourth.json.brand.previousLinks).toEqual([
      "tortas-carmen-2",
      "tortas-carmen-3",
      "tortas-carmen-4",
    ])
    const [blocked] = await db.ownerDb
      .select()
      .from(storeLinkCooldown)
      .where(eq(storeLinkCooldown.name, "tortas-carmen"))
    expect(blocked?.storeId).toBe(carmenStore)
    const days = (blocked!.blockedUntil.getTime() - blocked!.releasedAt.getTime()) / 86_400_000
    expect(Math.round(days)).toBe(90)
    // Otra tienda no la toma en esos 90 días, y la respuesta es la misma que «en uso».
    expect((await check("pedro", "tortas-carmen")).json.check.state).toBe("taken")
    const early = await call("pedro", "POST", "/api/stores", {
      name: "Panes Pedro",
      link: "tortas-carmen",
      currency: "PEN",
    })
    expect(early.status).toBe(409)
    expect(early.json.error.fields).toHaveProperty("link")
    // La app no ve ni toca la tabla del bloqueo.
    await expect(db.appDb.execute(sql`select count(*) from store_link_cooldown`)).rejects.toThrow()
    // Pasados los 90 días, sí.
    await db.ownerDb
      .update(storeLinkCooldown)
      .set({
        releasedAt: new Date(Date.now() - 91 * 86_400_000),
        blockedUntil: new Date(Date.now() - 86_400_000),
      })
      .where(eq(storeLinkCooldown.name, "tortas-carmen"))
    expect((await check("pedro", "tortas-carmen")).json.check.state).toBe("available")
    const later = await call("pedro", "POST", "/api/stores", {
      name: "Panes Pedro",
      link: "tortas-carmen",
      currency: "PEN",
    })
    expect(later.status).toBe(201)
    expect(
      await db.ownerDb
        .select()
        .from(storeLinkCooldown)
        .where(eq(storeLinkCooldown.name, "tortas-carmen")),
    ).toEqual([])
  })

  it("una invitación se rechaza y quien no es Dueño sale de la tienda desde Elige tu tienda", async () => {
    const carmenStore = (await call("carmen", "GET", "/api/me")).json.stores.find(
      (s: { name: string }) => s.name === "Tortas Carmen",
    ).id as string
    const invite = async () =>
      (
        await call("carmen", "POST", `/api/stores/${carmenStore}/invitations`, {
          email: people.pedro.email,
          role: "sales",
        })
      ).json.invitation.id as string
    const first = await invite()
    expect((await call("rosa", "POST", `/api/invitations/${first}/reject`)).status).toBe(404)
    expect((await call("pedro", "POST", `/api/invitations/${first}/reject`)).status).toBe(204)
    expect((await call("pedro", "GET", "/api/me")).json.invitations).toEqual([])
    expect((await call("pedro", "POST", `/api/invitations/${first}/accept`)).status).toBe(404)
    const second = await invite()
    expect((await call("pedro", "POST", `/api/invitations/${second}/accept`)).status).toBe(200)
    const mine = (await call("pedro", "GET", "/api/me")).json.stores
    expect(mine).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: carmenStore, role: "sales", canLeave: true }),
      ]),
    )
    expect((await call("carmen", "POST", `/api/stores/${carmenStore}/leave`)).status).toBe(403)
    expect((await call("pedro", "POST", `/api/stores/${carmenStore}/leave`)).status).toBe(204)
    expect(
      (await call("pedro", "GET", "/api/me")).json.stores.map((s: { id: string }) => s.id),
    ).not.toContain(carmenStore)
  })
})
