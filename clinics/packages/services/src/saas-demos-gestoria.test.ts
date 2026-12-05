import { adminRequest } from "@odentia/contract"
import { appContractRequest, saasAccount } from "@odentia/db/schema/admin-accounts"
import { adminStaff } from "@odentia/db/schema/admin-core"
import { saasDemo } from "@odentia/db/schema/admin-demos"
import { appPlace, appPlaceMember, user } from "@odentia/db/schema/auth"
import { saasAction, saasSubscription } from "@odentia/db/schema/saas-billing"
import { and, eq } from "drizzle-orm"
import { beforeAll, describe, expect, it } from "vitest"
import { answerAppState, listAppAccounts, receiveAppEvent } from "./app-contract.js"
import {
  type AppContractSender,
  deliverAppContractRequests,
  listAppContractRequests,
} from "./app-contract-requests.js"
import {
  claimPendingDemo,
  deleteDemo,
  demosToAdvance,
  expireGestoriaDemo,
  expiredDemos,
  failSilentGestoriaDemos,
  failStaleDemos,
  getDemoById,
  getDemoOptions,
  listDemos,
  requestDemo,
  resetDemo,
} from "./saas-demos.js"
import { ownerDb, setupTestDb } from "./test-setup.js"

/**
 * Las demos de tiendas de gestorIA (ADR 0096 y 0211): la administración las pide por el acuerdo y
 * la app las arma y las borra; aquí se anota el pedido, se lee el avance y no se cobra nada.
 */
setupTestDb()

const admin = { userId: "tiendas-admin", role: "admin" as const }
const support = { userId: "tiendas-support", role: "support" as const }
const SECRET = `whsec_${Buffer.alloc(32, 9).toString("base64")}`
const SENDER: AppContractSender = { app: "gestoria", url: "https://servidor.gestoria.test", secret: SECRET }
const NOW = new Date("2026-12-01T15:00:00Z")
const MINUTE = 60_000

const zapateria = {
  product: "gestoria" as const,
  kind: "footwear",
  countryCode: "PE",
  name: "Calzados Rosa",
  presenterUserId: admin.userId,
}

beforeAll(async () => {
  await ownerDb.insert(user).values([
    { id: admin.userId, name: "Ana Administración", email: "ana@tiendas.test" },
    { id: support.userId, name: "Sol Soporte", email: "sol@tiendas.test" },
  ])
  await ownerDb.insert(adminStaff).values([
    { userId: admin.userId, role: "admin" },
    { userId: support.userId, role: "support" },
  ])
})

/** Pide una demo y devuelve su fila, su cuenta y la tienda. */
async function ask(name: string, extra: Partial<typeof zapateria> = {}) {
  const created = await ownerDb.transaction((tx) =>
    requestDemo(tx, admin, { ...zapateria, name, ...extra }, [SENDER], NOW),
  )
  const [demo] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, created.id))
  const [account] = await ownerDb.select().from(saasAccount).where(eq(saasAccount.id, demo!.accountId!))
  return { demo: demo!, account: account!, store: account!.externalRef! }
}

const progress = (
  store: string,
  at: Date,
  data: { status: "building" | "ready" | "failed"; step?: string | null; done?: number; message?: string | null },
) => ({
  type: "demo.progress" as const,
  timestamp: at.toISOString(),
  data: {
    account: store,
    status: data.status,
    step: data.step ?? null,
    done: data.done ?? 0,
    total: 6,
    message: data.message ?? null,
  },
})

const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE)
/** La hora de un envío: la base anota cuándo toca cada intento con su propio reloj. */
const soon = (minutes: number) => new Date(Date.now() + minutes * MINUTE)

async function requestsOf(accountId: string) {
  return ownerDb.select().from(appContractRequest).where(eq(appContractRequest.accountId, accountId))
}

describe("pedir la demo de una tienda de gestorIA", () => {
  it("anota la cuenta sin plan, la receta y el pedido demo.build con lo pedido", async () => {
    const { demo, account, store } = await ask("Calzados Rosa")
    expect(demo).toMatchObject({
      product: "gestoria",
      kind: "footwear",
      size: null,
      months: null,
      countryCode: "PE",
      status: "pendiente",
      presenterUserId: admin.userId,
      createdBy: admin.userId,
    })
    expect(account).toMatchObject({ app: "gestoria", country: "PE", ownerUserId: admin.userId, organizationId: null })
    // Una demo nunca se cobra: sin suscripción.
    expect(await ownerDb.select().from(saasSubscription).where(eq(saasSubscription.organizationId, account.id))).toEqual([])
    const [request] = await requestsOf(account.id)
    expect(request).toMatchObject({ app: "gestoria", type: "demo.build", status: "pending", requestedBy: admin.userId })
    expect(adminRequest.parse(request!.payload)).toEqual({
      type: "demo.build",
      timestamp: NOW.toISOString(),
      data: {
        account: store,
        name: "Calzados Rosa",
        kind: "footwear",
        currency: "PEN",
        country: "PE",
        presenter: { userId: admin.userId, name: "Ana Administración", email: "ana@tiendas.test" },
      },
    })
  })

  it("sin la conexión con gestorIA responde 409 y no deja nada", async () => {
    await expect(
      ownerDb.transaction((tx) => requestDemo(tx, admin, { ...zapateria, name: "Sin conexión" }, [], NOW)),
    ).rejects.toMatchObject({ code: "NOT_CONNECTED", status: 409 })
    expect(await ownerDb.select().from(saasDemo).where(eq(saasDemo.name, "Sin conexión"))).toEqual([])
    expect(await ownerDb.select().from(saasAccount).where(eq(saasAccount.name, "Sin conexión"))).toEqual([])
  })

  it("solo la administración; solo Perú y un tipo de tienda del acuerdo", async () => {
    await expect(requestDemo(ownerDb, support, zapateria, [SENDER], NOW)).rejects.toMatchObject({ code: "FORBIDDEN" })
    await expect(
      requestDemo(ownerDb, admin, { ...zapateria, countryCode: "CO" }, [SENDER], NOW),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      requestDemo(ownerDb, admin, { ...zapateria, kind: "pediatria" }, [SENDER], NOW),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      requestDemo(ownerDb, admin, { ...zapateria, presenterUserId: "nadie" }, [SENDER], NOW),
    ).rejects.toMatchObject({ status: 400 })
  })

  it("las opciones suman gestorIA solo para Perú, sin tamaño ni meses", async () => {
    const options = await getDemoOptions(ownerDb)
    const store = options.products.find((item) => item.product === "gestoria")
    expect(store).toMatchObject({ onlyCountries: ["PE"] })
    expect(store?.kinds.map((kind) => kind.key)).toEqual(["footwear", "clothing", "beauty"])
    expect(store?.kinds[0]).toMatchObject({
      name: "Zapatería",
      names: { PE: ["Calzados Rosa", "Zapatería Andina", "Pisa Bonito"] },
    })
    // Lo de las clínicas sigue igual: todos los países.
    expect(options.products.find((item) => item.product === "dental")?.onlyCountries).toBeNull()
  })

  it("la lista y el detalle la traen con el id de la tienda, sin tamaño ni historia; no es un cliente", async () => {
    const { demo, store } = await ask("Moda Valeria", { kind: "clothing" })
    const listed = (await listDemos(ownerDb)).find((item) => item.id === demo.id)
    expect(listed).toMatchObject({
      product: "gestoria",
      kindName: "Ropa",
      size: null,
      sizeName: null,
      months: null,
      organizationId: null,
      storeId: store,
      countryName: "Perú",
    })
    expect(await getDemoById(ownerDb, demo.id)).toMatchObject({ id: demo.id, storeId: store })
    expect((await listAppAccounts(ownerDb)).some((row) => row.externalRef === store)).toBe(false)
  })
})

describe("el avance que avisa gestorIA", () => {
  it("lleva la demo de creando a lista, y uno más viejo no pisa", async () => {
    const { demo, store } = await ask("Zapatería Andina")
    await receiveAppEvent(ownerDb, "gestoria", "p1", progress(store, at(1), { status: "building", step: "store", done: 1 }), at(1))
    let [row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row).toMatchObject({ status: "creando", progress: { step: "store", done: 1, total: 6 }, error: null })
    await receiveAppEvent(ownerDb, "gestoria", "p3", progress(store, at(3), { status: "building", step: "orders", done: 3 }), at(3))
    // Llega tarde un aviso de antes: no pisa.
    await receiveAppEvent(ownerDb, "gestoria", "p2", progress(store, at(2), { status: "building", step: "catalog", done: 2 }), at(4))
    ;[row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row?.progress).toEqual({ step: "orders", done: 3, total: 6 })
    await receiveAppEvent(ownerDb, "gestoria", "p4", progress(store, at(5), { status: "ready", step: "photos", done: 6 }), at(5))
    ;[row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row).toMatchObject({ status: "lista", progress: { done: 6, total: 6 } })
    expect(row?.readyAt).toEqual(at(5))
    // Repetido con la misma clave: se reconoce.
    expect(await receiveAppEvent(ownerDb, "gestoria", "p4", progress(store, at(5), { status: "ready", done: 6 }), at(6))).toEqual({
      repeated: true,
    })
  })

  it("failed la deja fallida con el motivo, y «Intentar de nuevo» pide otro demo.build", async () => {
    const { demo, store, account } = await ask("Pisa Bonito")
    await receiveAppEvent(ownerDb, "gestoria", "f1", progress(store, at(1), { status: "failed", step: "catalog", done: 1, message: "Sin espacio" }), at(1))
    const [row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row).toMatchObject({ status: "fallida", error: "Sin espacio" })
    await ownerDb.transaction((tx) => resetDemo(tx, admin, demo.id, [SENDER], at(10)))
    const [again] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(again).toMatchObject({ status: "pendiente", error: null })
    const builds = (await requestsOf(account.id)).filter((request) => request.type === "demo.build")
    expect(builds).toHaveLength(2)
    expect(builds[0]!.payload.data).toEqual(builds[1]!.payload.data)
    // El aviso viejo del primer intento ya no la pisa.
    await receiveAppEvent(ownerDb, "gestoria", "f0", progress(store, at(0), { status: "failed", message: "viejo" }), at(11))
    const [still] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(still?.status).toBe("pendiente")
  })

  it("una demo lista no se vuelve a armar; sin demo pedida (ya borrada) el aviso se recibe sin efecto", async () => {
    const { demo, store } = await ask("Estilo Lima", { kind: "clothing" })
    await receiveAppEvent(ownerDb, "gestoria", "l1", progress(store, at(1), { status: "ready", done: 6 }), at(1))
    await expect(resetDemo(ownerDb, admin, demo.id, [SENDER])).rejects.toMatchObject({
      status: 409,
      message: "Las demos de gestorIA no se vuelven a armar: bórrala y crea otra.",
    })
    // Así la app no lo reintenta para siempre.
    await expect(
      receiveAppEvent(ownerDb, "gestoria", "x1", progress("00000000-0000-4000-8000-000000000000", at(1), { status: "building" }), at(1)),
    ).resolves.toEqual({ repeated: false })
  })
})

describe("lo que la administración responde de una demo", () => {
  it("su estado puede operar, sin plan, cargos, pagos ni avisos", async () => {
    const { store } = await ask("Boutique Camila", { kind: "clothing" })
    const state = await answerAppState(ownerDb, "gestoria", store, NOW)
    expect(state).toMatchObject({
      found: true,
      access: { allowed: true, status: "active", reason: null, readOnlyAt: null, trialEndsAt: null },
      agents: { trialExhausted: false, capReached: false },
      budget: null,
      plan: null,
      charges: [],
      payments: [],
      notices: [],
    })
  })

  it("el uso se recibe sin error y no se cuenta ni se cobra", async () => {
    const { store, account } = await ask("Glow Perú", { kind: "beauty" })
    const usage = (kind: string, id: string) => ({
      type: "usage.counted" as const,
      timestamp: NOW.toISOString(),
      data: {
        account: store,
        kind,
        conversation: id,
        outcome: "order",
        channel: "whatsapp",
        occurredAt: NOW.toISOString(),
      },
    })
    await expect(
      receiveAppEvent(ownerDb, "gestoria", "u1", usage("conversation", "c1") as never, NOW),
    ).resolves.toEqual({ repeated: false })
    expect(await ownerDb.select().from(saasAction).where(eq(saasAction.organizationId, account.id))).toEqual([])
  })
})

describe("borrar la demo de una tienda", () => {
  it("pide el nombre escrito, queda «borrando» y encola demo.delete; al responder «hecho» no queda nada", async () => {
    const { demo, store, account } = await ask("Belleza Andina", { kind: "beauty" })
    await receiveAppEvent(ownerDb, "gestoria", "b1", progress(store, at(1), { status: "ready", done: 6 }), at(1))
    // Lo que la app avisó del equipo de la tienda también se va.
    await receiveAppEvent(
      ownerDb,
      "gestoria",
      "b2",
      {
        type: "team.changed",
        timestamp: at(1).toISOString(),
        data: { account: store, name: "Belleza Andina", members: [{ userId: admin.userId, role: "owner" }] },
      } as never,
      at(1),
    )
    expect(await ownerDb.select().from(appPlace).where(eq(appPlace.ref, store))).toHaveLength(1)
    await expect(
      ownerDb.transaction((tx) => deleteDemo(tx, support, demo.id, "Belleza Andina", [SENDER])),
    ).rejects.toMatchObject({ code: "FORBIDDEN" })
    await expect(
      ownerDb.transaction((tx) => deleteDemo(tx, admin, demo.id, "otro nombre", [SENDER])),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      ownerDb.transaction((tx) => deleteDemo(tx, admin, demo.id, "Belleza Andina", [])),
    ).rejects.toMatchObject({ code: "NOT_CONNECTED" })
    await ownerDb.transaction((tx) => deleteDemo(tx, admin, demo.id, "Belleza Andina", [SENDER], at(2)))
    const [row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row?.status).toBe("borrando")
    // Ni abrir de nuevo ni borrar otra vez ni un aviso tardío la mueven.
    await expect(
      ownerDb.transaction((tx) => deleteDemo(tx, admin, demo.id, "Belleza Andina", [SENDER])),
    ).rejects.toMatchObject({ status: 409 })
    await receiveAppEvent(ownerDb, "gestoria", "b3", progress(store, at(3), { status: "building", done: 1 }), at(3))
    expect((await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id)))[0]?.status).toBe("borrando")
    const pending = (await listAppContractRequests(ownerDb, account.id)).find((request) => request.type === "demo.delete")
    expect(pending).toMatchObject({ status: "pending" })

    const bodies: unknown[] = []
    const fetch = (async (_url: URL | string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)))
      return Response.json({ status: "done", message: null })
    }) as typeof globalThis.fetch
    // Primero sale demo.build (en orden por cuenta), después demo.delete.
    for (let round = 0; round < 3; round += 1)
      await deliverAppContractRequests(ownerDb, [SENDER], { fetch, now: soon(1 + round * 180) })
    // Solo lo de esta tienda (las demás demos de esta prueba también tienen pedidos).
    expect(bodies.filter((body) => (body as { data: { account: string } }).data.account === store)).toEqual([
      expect.objectContaining({ type: "demo.build" }),
      { type: "demo.delete", timestamp: at(2).toISOString(), data: { account: store } },
    ])
    expect(await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))).toEqual([])
    expect(await ownerDb.select().from(saasAccount).where(eq(saasAccount.id, account.id))).toEqual([])
    expect(await requestsOf(account.id)).toEqual([])
    expect(await ownerDb.select().from(appPlace).where(eq(appPlace.ref, store))).toEqual([])
    expect(await ownerDb.select().from(appPlaceMember).where(eq(appPlaceMember.ref, store))).toEqual([])
    expect(await answerAppState(ownerDb, "gestoria", store, at(200))).toMatchObject({ found: false })
  })

  it("si gestorIA responde «failed» (no es demo), vuelve a «lista» con el motivo", async () => {
    const { demo, store, account } = await ask("Bella Piel", { kind: "beauty" })
    await receiveAppEvent(ownerDb, "gestoria", "d1", progress(store, at(1), { status: "ready", done: 6 }), at(1))
    // El pedido de armar ya fue respondido.
    await ownerDb
      .update(appContractRequest)
      .set({ status: "done", doneAt: at(1) })
      .where(and(eq(appContractRequest.accountId, account.id), eq(appContractRequest.type, "demo.build")))
    await ownerDb.transaction((tx) => deleteDemo(tx, admin, demo.id, "Bella Piel", [SENDER], at(2)))
    const fetch = (async () => Response.json({ status: "failed", message: "No es una demo" })) as typeof globalThis.fetch
    await deliverAppContractRequests(ownerDb, [SENDER], { fetch, now: soon(1) })
    const [row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row).toMatchObject({ status: "lista", error: "No es una demo" })
  })

  it("si no se pudo borrar una que no terminó de armarse, vuelve a «fallida», no a «lista»", async () => {
    const { demo, store, account } = await ask("Pisa Bonito", { kind: "footwear" })
    await receiveAppEvent(ownerDb, "gestoria", "pb1", progress(store, at(1), { status: "failed", message: "Se cortó" }), at(1))
    await ownerDb
      .update(appContractRequest)
      .set({ status: "done", doneAt: at(1) })
      .where(and(eq(appContractRequest.accountId, account.id), eq(appContractRequest.type, "demo.build")))
    await ownerDb.transaction((tx) => deleteDemo(tx, admin, demo.id, "Pisa Bonito", [SENDER], at(2)))
    const fetch = (async () =>
      Response.json({ status: "failed", message: "Se está armando: bórrala cuando termine." })) as typeof globalThis.fetch
    await deliverAppContractRequests(ownerDb, [SENDER], { fetch, now: soon(1) })
    const [row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row?.status).toBe("fallida")
  })
})

describe("el trabajador y las demos de gestorIA", () => {
  it("no las toma, no las da por cortadas ni las pone al día; las silenciosas fallan a los 30 minutos", async () => {
    const { demo, store } = await ask("Sin avisos")
    // El worker de clínicas no toma ninguna pendiente de gestorIA.
    expect(await ownerDb.transaction((tx) => claimPendingDemo(tx))).toBeNull()
    expect(await ownerDb.transaction((tx) => failStaleDemos(tx, 0))).toBe(0)
    expect(await demosToAdvance(ownerDb, 50)).toEqual([])
    const statusOf = async () =>
      (await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id)))[0]?.status
    // Con un aviso de por medio, el silencio cuenta desde él: a los 29 minutos sigue armándose.
    await receiveAppEvent(ownerDb, "gestoria", "s1", progress(store, at(1), { status: "building", step: "store", done: 1 }), new Date())
    await ownerDb.transaction((tx) => failSilentGestoriaDemos(tx, 30 * MINUTE, new Date(Date.now() + 29 * MINUTE)))
    expect(await statusOf()).toBe("creando")
    expect(await ownerDb.transaction((tx) => failSilentGestoriaDemos(tx, 30 * MINUTE, new Date(Date.now() + 31 * MINUTE)))).toBeGreaterThanOrEqual(1)
    const [row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row).toMatchObject({ status: "fallida", error: "gestorIA no avisó cómo va: intenta de nuevo" })
  })

  it("la que vence por no abrirse pide demo.delete en vez de purgarse", async () => {
    const { demo, store, account } = await ask("Vence sola")
    await receiveAppEvent(ownerDb, "gestoria", "e1", progress(store, at(1), { status: "ready", done: 6 }), at(1))
    const old = new Date(Date.now() - 61 * 86_400_000)
    await ownerDb.update(saasDemo).set({ createdAt: old, readyAt: old, openedAt: null }).where(eq(saasDemo.id, demo.id))
    const expired = await ownerDb.transaction((tx) => expiredDemos(tx))
    expect(expired.map((view) => view.id)).toContain(demo.id)
    await ownerDb.transaction((tx) => expireGestoriaDemo(tx, demo.id, [SENDER]))
    const [row] = await ownerDb.select().from(saasDemo).where(eq(saasDemo.id, demo.id))
    expect(row?.status).toBe("borrando")
    expect((await requestsOf(account.id)).some((request) => request.type === "demo.delete")).toBe(true)
  })
})
