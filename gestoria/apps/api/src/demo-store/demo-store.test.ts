/**
 * Las tiendas de demo que pide la administración (ADR 0254): cada receta cuadra con su catálogo, y
 * contra una base real el pedido firmado deja la tienda vacía, el trabajo la arma entera y avisa
 * su avance, un armado que falla no deja nada a medias, y borrar se lleva todo lo de la demo y
 * nunca toca una tienda de verdad.
 */
import { existsSync } from "node:fs"
import { randomUUID } from "node:crypto"
import {
  accountCopy,
  contractOutbox,
  contractRequestReceipt,
  conversation,
  type Db,
  product,
  saleOrder,
  store,
  storeDemoBuild,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { type AdminRequest, DEMO_STORE_KINDS } from "@shared/contract"
import { signMessage } from "@shared/contract/signing"
import { asc, eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { receiveAdminRequest } from "../contract-orders.js"
import { combinations } from "../catalog.js"
import { DEMO_STEPS, demoLinkName } from "./build.js"
import { runDemoBuilds } from "./jobs.js"
import type { DemoRecipe, Pick } from "./recipe.js"
import { DEMO_RECIPES } from "./recipes.js"

const SECRET = `whsec_${Buffer.alloc(32, 3).toString("base64")}`
const presenter = { userId: "p-ana", name: "Ana de Ventas", email: "ana@sallca.test" }

/** Todas las variantes que nombra una receta, con dónde las nombra. */
function picksOf(recipe: DemoRecipe): Array<[string, Pick]> {
  const { orders, customers, sofi } = recipe
  return [
    ["delivered", orders.delivered],
    ["canceled", orders.canceled],
    ["paid", orders.paid],
    ["paidToo", orders.paidToo],
    ["onTheWay", orders.onTheWay],
    ["toProvince", orders.toProvince],
    ["pickupTwo", orders.pickupTwo],
    ["toConfirm", orders.toConfirm.pick],
    ["partPayment", orders.partPayment.pick],
    ["corrected.from", orders.corrected.from],
    ["corrected.to", orders.corrected.to],
    ["missed", orders.missed],
    ["customers.first", customers.first],
    ["customers.second", customers.second],
    ["customers.mergedA", customers.mergedA],
    ["customers.mergedB", customers.mergedB],
    ["sofi.negotiated", sofi.negotiated.pick],
    ["sofi.unpaid", sofi.unpaid.pick],
    ["sofi.soldOut", sofi.soldOut.pick],
    ["sofi.complaint", sofi.complaint.pick],
    // El pedido pagado del chat de Carmen, por salir sin repartidor, lleva lo mismo que «paidToo».
    ["sofi.toShip", orders.paidToo],
  ]
}

describe("las recetas de las tiendas de demo", () => {
  it("hay una por cada tipo del acuerdo", () => {
    expect(Object.keys(DEMO_RECIPES).sort()).toEqual([...DEMO_STORE_KINDS].sort())
  })

  for (const kind of DEMO_STORE_KINDS) {
    const recipe = DEMO_RECIPES[kind]
    it(`${kind}: lo que nombra está en su catálogo, con stock donde se vende y sin él donde se agotó`, () => {
      const names = new Set(recipe.catalog.map((item) => item.name))
      for (const name of [
        recipe.quantityPrice.product,
        recipe.promotion.product,
        ...recipe.links.flatMap(([a, b]) => [a, b]),
      ])
        expect(names.has(name), name).toBe(true)
      // Cada variante nombrada existe, y lo que se pide no pasa del stock que entró.
      const used = new Map<string, number>()
      for (const [where, [name, values]] of picksOf(recipe)) {
        const item = recipe.catalog.find((one) => one.name === name)
        expect(item, `${where}: ${name}`).toBeDefined()
        const exists = combinations(item!.options).some(
          (combo) => combo.join(" ") === values.join(" "),
        )
        expect(exists, `${where}: ${name} ${values.join(" ")}`).toBe(true)
        if (where === "sofi.soldOut") {
          expect(item!.stock([...values]), `${where} está agotada`).toBe(0)
          continue
        }
        const key = `${name}|${values.join(" ")}`
        used.set(key, (used.get(key) ?? 0) + (where === "pickupTwo" ? 2 : 1))
        expect(used.get(key)!, `${where}: ${key} no alcanza`).toBeLessThanOrEqual(
          item!.stock([...values]),
        )
      }
      // Lo que dice Sofi del precio negociado es lo que se cobra.
      const soles = `S/ ${recipe.sofi.negotiated.unitCents / 100}`
      expect(recipe.sofi.negotiated.lines.some(([, text]) => text.includes(soles))).toBe(true)
      expect(recipe.brand.color).toMatch(/^#[0-9a-f]{6}$/)
    })

    it(`${kind}: sus fotos están en seed-photos con su crédito`, async () => {
      const { readFileSync } = await import("node:fs")
      const credits = readFileSync(new URL("../seed-photos/CREDITS.txt", import.meta.url), "utf8")
      for (const name of recipe.catalog.flatMap((item) => item.photos ?? [])) {
        expect(existsSync(new URL(`../seed-photos/${name}.jpg`, import.meta.url)), name).toBe(true)
        expect(credits.includes(`${name}.jpg`), `${name} en CREDITS.txt`).toBe(true)
      }
    })
  }

  it("el link de la demo sale del nombre, sin tildes, y dice que es demo", () => {
    expect(demoLinkName("Moda Valeria", "7d0f1f6e-1d7b-4c43-9a3b-5f3e1d7b4c43")).toBe(
      "modavaleria-demo-7d0f1f",
    )
    expect(demoLinkName("Glow Perú ✨", "abcdef12-0000-0000-0000-000000000000")).toBe(
      "glowperu-demo-abcdef",
    )
  })
})

describe("armar y borrar una tienda de demo", () => {
  let db: TestDb
  let seq = 0

  beforeAll(async () => {
    db = await startTestDb()
  })
  afterAll(async () => {
    await db?.stop()
  })

  /** Un pedido firmado de la administración, como llega por el acuerdo. */
  const request = (body: AdminRequest) => {
    const text = JSON.stringify(body)
    const id = `msg_demo_${++seq}`
    return receiveAdminRequest(
      db.ownerDb,
      { secret: SECRET },
      {
        headers: new Headers(signMessage({ secret: SECRET, id, body: text })),
        body: text,
      },
    )
  }
  const build = (account: string, kind: (typeof DEMO_STORE_KINDS)[number], name = "Tienda demo") =>
    request({
      type: "demo.build",
      timestamp: new Date().toISOString(),
      data: { account, name, kind, currency: "PEN", country: "PE", presenter },
    })
  const progress = async (account: string) =>
    (
      await db.ownerDb
        .select({ payload: contractOutbox.payload })
        .from(contractOutbox)
        .where(eq(contractOutbox.storeId, account))
        .orderBy(asc(contractOutbox.createdAt))
    )
      .map((row) => row.payload as { type: string; data: { status: string; step: string | null } })
      .filter((event) => event.type === "demo.progress")
      .map((event) => event.data)
  const leftovers = async (account: string) => {
    const tables = (await db.ownerDb.execute(sql`
      select c.table_name as name from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = current_schema() and c.column_name = 'store_id' and t.table_type = 'BASE TABLE'`)) as unknown as Array<{
      name: string
    }>
    const found: string[] = []
    for (const { name } of tables) {
      const [row] = (await db.ownerDb.execute(
        sql`select count(*)::int as n from ${sql.identifier(name)} where store_id = ${account}`,
      )) as unknown as Array<{ n: number }>
      // Lo que pidió la administración queda anotado (su respuesta, si lo repite).
      if (row && row.n > 0 && name !== "contract_request_receipt") found.push(name)
    }
    return found
  }

  for (const kind of DEMO_STORE_KINDS) {
    it(`${kind}: el pedido deja la tienda vacía y el trabajo la arma entera, con su avance`, async () => {
      const account = randomUUID()
      expect((await build(account, kind)).body).toMatchObject({ status: "done" })
      // Repetido con otra clave mientras espera: no arma otra.
      expect((await build(account, kind)).body).toMatchObject({
        status: "done",
        message: "Ya se está armando.",
      })
      const [empty] = await db.ownerDb.select().from(store).where(eq(store.id, account))
      expect(empty?.demoKind).toBe(kind)
      expect(
        await db.ownerDb.select().from(storeMember).where(eq(storeMember.storeId, account)),
      ).toEqual([])

      const run = await runDemoBuilds(db.ownerDb as unknown as Db, { files: null })
      expect(run).toEqual({ built: 1, failed: 0 })
      const [job] = await db.ownerDb
        .select()
        .from(storeDemoBuild)
        .where(eq(storeDemoBuild.storeId, account))
      expect(job).toMatchObject({ state: "ready", done: DEMO_STEPS.length, error: null })
      const members = await db.ownerDb
        .select({ userId: storeMember.userId, role: storeMember.role })
        .from(storeMember)
        .where(eq(storeMember.storeId, account))
      expect(members).toContainEqual({ userId: presenter.userId, role: "owner" })
      const products = await db.ownerDb.select().from(product).where(eq(product.storeId, account))
      expect(products.map((one) => one.name).sort()).toEqual(
        DEMO_RECIPES[kind].catalog.map((one) => one.name).sort(),
      )
      const orders = await db.ownerDb
        .select({ state: saleOrder.state, phone: saleOrder.customerPhone })
        .from(saleOrder)
        .where(eq(saleOrder.storeId, account))
      expect(orders.length).toBeGreaterThanOrEqual(15)
      expect(new Set(orders.map((one) => one.state)).size).toBeGreaterThanOrEqual(4)
      // Ningún teléfono es de una persona real: todos del rango de ficción.
      for (const { phone } of orders)
        if (phone) expect(phone.replace(/\D/g, "")).toMatch(/^447700900\d{3}$/)
      expect(
        (await db.ownerDb.select().from(conversation).where(eq(conversation.storeId, account)))
          .length,
      ).toBeGreaterThanOrEqual(10)
      const steps = await progress(account)
      expect(steps[0]).toMatchObject({ status: "building", step: null })
      expect(steps.map((one) => one.step).filter(Boolean)).toEqual([...DEMO_STEPS])
      expect(steps.at(-1)).toMatchObject({ status: "ready" })
      // Nada que vender de verdad: sin pasarela ni canal conectado.
      const [links] = (await db.ownerDb.execute(
        sql`select count(*)::int as n from store_payment_link where store_id = ${account}`,
      )) as unknown as Array<{ n: number }>
      expect(links?.n).toBe(0)

      // Borrarla se lleva todo lo suyo; lo que pidió la administración queda anotado.
      expect(
        (
          await request({
            type: "demo.delete",
            timestamp: new Date().toISOString(),
            data: { account },
          })
        ).body,
      ).toMatchObject({ status: "done" })
      expect(await db.ownerDb.select().from(store).where(eq(store.id, account))).toEqual([])
      expect(await leftovers(account)).toEqual([])
      expect(
        (
          await db.ownerDb
            .select()
            .from(contractRequestReceipt)
            .where(eq(contractRequestReceipt.storeId, account))
        ).length,
      ).toBeGreaterThan(0)
      // Repetido, ya no estaba.
      expect(
        (
          await request({
            type: "demo.delete",
            timestamp: new Date().toISOString(),
            data: { account },
          })
        ).body,
      ).toMatchObject({ status: "done", message: "La tienda de demo ya no estaba." })
    })
  }

  it("una tienda de verdad no se arma encima ni se borra", async () => {
    const account = randomUUID()
    await db.ownerDb
      .insert(accountCopy)
      .values({ userId: "u-real", name: "Real", email: "real@tienda.test" })
      .onConflictDoNothing()
    await db.ownerDb
      .insert(store)
      .values({ id: account, name: "Real", currency: "PEN", createdBy: "u-real" })
    expect((await build(account, "clothing")).body).toMatchObject({ status: "failed" })
    expect(
      (
        await request({
          type: "demo.delete",
          timestamp: new Date().toISOString(),
          data: { account },
        })
      ).body,
    ).toMatchObject({ status: "failed", message: "Esa tienda no es de demo: no se borra." })
    // Aunque alguien le pusiera un tipo de demo, sin su armado no se borra.
    await db.ownerDb.update(store).set({ demoKind: "clothing" }).where(eq(store.id, account))
    expect(
      (
        await request({
          type: "demo.delete",
          timestamp: new Date().toISOString(),
          data: { account },
        })
      ).body,
    ).toMatchObject({ status: "failed" })
    expect((await db.ownerDb.select().from(store).where(eq(store.id, account))).length).toBe(1)
  })

  it("un armado que falla no deja nada a medias, lo dice, y un pedido nuevo lo vuelve a armar", async () => {
    const account = randomUUID()
    const good = DEMO_RECIPES.beauty
    DEMO_RECIPES.beauty = { ...good, orders: { ...good.orders, missed: ["No existe", []] } }
    try {
      await build(account, "beauty")
      expect(await runDemoBuilds(db.ownerDb as unknown as Db, { files: null })).toEqual({
        built: 0,
        failed: 1,
      })
    } finally {
      DEMO_RECIPES.beauty = good
    }
    const [job] = await db.ownerDb
      .select()
      .from(storeDemoBuild)
      .where(eq(storeDemoBuild.storeId, account))
    expect(job?.state).toBe("failed")
    expect(await db.ownerDb.select().from(product).where(eq(product.storeId, account))).toEqual([])
    expect(
      await db.ownerDb.select().from(storeMember).where(eq(storeMember.storeId, account)),
    ).toEqual([])
    expect((await progress(account)).at(-1)).toMatchObject({ status: "failed" })

    expect((await build(account, "beauty")).body).toMatchObject({ status: "done" })
    expect(await runDemoBuilds(db.ownerDb as unknown as Db, { files: null })).toEqual({
      built: 1,
      failed: 0,
    })
    expect((await progress(account)).at(-1)).toMatchObject({ status: "ready" })

    // Cortado después de llenarla y antes de terminar: el reintento no la llena otra vez.
    await db.ownerDb
      .update(storeDemoBuild)
      .set({ state: "failed" })
      .where(eq(storeDemoBuild.storeId, account))
    expect((await build(account, "beauty")).body).toMatchObject({ status: "done" })
    expect(await runDemoBuilds(db.ownerDb as unknown as Db, { files: null })).toEqual({
      built: 1,
      failed: 0,
    })
    const products = await db.ownerDb.select().from(product).where(eq(product.storeId, account))
    expect(products.length).toBe(DEMO_RECIPES.beauty.catalog.length)
  })
})
