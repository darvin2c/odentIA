/**
 * Las reglas de gestorIA Reparto en la base (`0111_reglas_gestoria_reparto.sql`, ADR 0247), con el
 * rol de la aplicación y una base real: en el modo repartidor ve solo los pedidos que le asignaron,
 * de hoy y de mañana, de cada tienda por separado, y nada más de la tienda; no los pasa a otro ni
 * revisa pagos; una cuenta de fuera se enlaza solo con su código, una vez, y de ninguna otra forma;
 * cada tienda ve solo a sus repartidores. Y toda tabla con reglas tiene la suya para ese modo.
 */
import { createHash, randomUUID } from "node:crypto"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  accountCopy,
  courierInvitation,
  courierPairing,
  courierProfile,
  customer,
  type Db,
  enterStore,
  orderEvent,
  orderPayment,
  product as productTable,
  productVariant,
  saleOrder,
  saleOrderLine,
  stockMovement,
  store,
  storeCourier,
  storeMember,
  storePaymentMethod,
  withPerson,
} from "./index.js"
import { startTestDb, type TestDb } from "./testing.js"

let db: TestDb
const rosa = { userId: "u-rosa", email: "rosa@calzados.test" }
const hojaDuena = { userId: "u-ana", email: "ana@hoja.test" }
const kevin = { userId: "u-kevin", email: "kevin@reparto.test" }
const jhon = { userId: "u-jhon", email: "jhon@reparto.test" }
const pedro = { userId: "u-pedro", email: "pedro@reparto.test" }
const calzados = randomUUID()
const hoja = randomUUID()
const ids = {
  kevin: "",
  jhon: "",
  kevinHoja: "",
  hoy: "",
  pasado: "",
  ayer: "",
  ayerEnCamino: "",
  manana: "",
  deJhon: "",
  deHoja: "",
  sinCuenta: "",
  sinDiaViejo: "",
  sinDiaEnCamino: "",
  variant: "",
}
let today = ""

const day = (offset: number) => {
  const d = new Date(`${today}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}

/** En su app: su tienda, y el repartidor que es en ella (`app.courier_id`). */
const asCourier = <T>(
  who: { userId: string; email: string },
  storeId: string,
  courierId: string,
  fn: (tx: Db) => Promise<T>,
) =>
  withPerson(db.appDb, { ...who, storeId }, async (tx) => {
    await tx.execute(sql`select set_config('app.courier_id', ${courierId}, true)`)
    return fn(tx)
  })
const inStore = <T>(
  who: { userId: string; email: string },
  storeId: string,
  fn: (tx: Db) => Promise<T>,
) => withPerson(db.appDb, { ...who, storeId }, fn)

const anOrder = (
  storeId: string,
  number: number,
  over: { state: "to_ship" | "on_the_way" | "delivered"; courierId: string; deliverOn: string },
) => ({
  storeId,
  number,
  channel: "whatsapp" as const,
  customerName: `Clienta ${number}`,
  customerPhone: "+51999000111",
  address: `Calle ${number}`,
  deliveryName: "Reparto",
  deliveryType: "DeliveryModeOwnFleet" as const,
  deliveryListCents: 1000,
  deliveryCents: 1000,
  paymentName: "Efectivo",
  paymentCollection: "on_delivery" as const,
  itemsAutoCents: 9000,
  subtotalCents: 9000,
  totalCents: 10000,
  createdBy: rosa.userId,
  ...over,
})

beforeAll(async () => {
  db = await startTestDb()
  await db.ownerDb.insert(accountCopy).values([
    { userId: rosa.userId, name: "Rosa", email: rosa.email },
    { userId: hojaDuena.userId, name: "Ana", email: hojaDuena.email },
    { userId: kevin.userId, name: "Kevin Rojas", email: kevin.email },
    { userId: jhon.userId, name: "Jhon Vega", email: jhon.email },
    { userId: pedro.userId, name: "Pedro Soto", email: pedro.email },
  ])
  for (const [id, owner, name] of [
    [calzados, rosa, "Calzados Rosa"],
    [hoja, hojaDuena, "Hoja Viva"],
  ] as const)
    await withPerson(db.appDb, owner, async (tx) => {
      await enterStore(tx, id)
      await tx.insert(store).values({ id, name, currency: "PEN", createdBy: owner.userId })
      await tx.insert(storeMember).values({ storeId: id, userId: owner.userId, role: "owner" })
    })
  const [{ today: t }] = (await db.ownerDb.execute(
    sql`select store_day(${calzados}, now())::text as today`,
  )) as unknown as [{ today: string }]
  today = t
  // Kevin y Jhon ya aceptaron su invitación (la demo los enlaza así, con el dueño de la base).
  const [k, j, s] = await db.ownerDb
    .insert(storeCourier)
    .values([
      {
        storeId: calzados,
        name: "Kevin",
        userId: kevin.userId,
        linkedAt: new Date(),
        createdBy: rosa.userId,
      },
      {
        storeId: calzados,
        name: "Jhon",
        userId: jhon.userId,
        linkedAt: new Date(),
        createdBy: rosa.userId,
      },
      { storeId: calzados, name: "Pedro", createdBy: rosa.userId },
    ])
    .returning({ id: storeCourier.id })
  ids.kevin = k!.id
  ids.jhon = j!.id
  ids.sinCuenta = s!.id
  const [kh] = await db.ownerDb
    .insert(storeCourier)
    .values({
      storeId: hoja,
      name: "Kevin R.",
      userId: kevin.userId,
      linkedAt: new Date(),
      createdBy: hojaDuena.userId,
    })
    .returning({ id: storeCourier.id })
  ids.kevinHoja = kh!.id
  const orders = await db.ownerDb
    .insert(saleOrder)
    .values([
      anOrder(calzados, 1, { state: "to_ship", courierId: ids.kevin, deliverOn: day(0) }),
      anOrder(calzados, 2, { state: "to_ship", courierId: ids.kevin, deliverOn: day(2) }),
      // Entregado ayer: lo tocó ayer (lo entregado hoy, aunque fuera de ayer, sí lo ve).
      {
        ...anOrder(calzados, 3, { state: "delivered", courierId: ids.kevin, deliverOn: day(-1) }),
        updatedAt: new Date(Date.now() - 86_400_000),
      },
      anOrder(calzados, 4, { state: "on_the_way", courierId: ids.kevin, deliverOn: day(-1) }),
      anOrder(calzados, 5, { state: "to_ship", courierId: ids.kevin, deliverOn: day(1) }),
      anOrder(calzados, 6, { state: "to_ship", courierId: ids.jhon, deliverOn: day(0) }),
      anOrder(hoja, 1, { state: "to_ship", courierId: ids.kevinHoja, deliverOn: day(0) }),
    ])
    .returning({ id: saleOrder.id, number: saleOrder.number, storeId: saleOrder.storeId })
  const of = (storeId: string, n: number) =>
    orders.find((o) => o.storeId === storeId && o.number === n)!.id
  ids.hoy = of(calzados, 1)
  ids.pasado = of(calzados, 2)
  ids.ayer = of(calzados, 3)
  ids.ayerEnCamino = of(calzados, 4)
  ids.manana = of(calzados, 5)
  ids.deJhon = of(calzados, 6)
  ids.deHoja = of(hoja, 1)
  // Sin día: uno que entregó hace un mes (su dirección ya no se ve) y otro que sigue en la calle.
  const longAgo = new Date(Date.now() - 30 * 86_400_000)
  const [viejo, enCamino] = await db.ownerDb
    .insert(saleOrder)
    .values([
      {
        ...anOrder(calzados, 7, { state: "delivered", courierId: ids.kevin, deliverOn: day(0) }),
        deliverOn: null,
        updatedAt: longAgo,
      },
      {
        ...anOrder(calzados, 8, { state: "on_the_way", courierId: ids.kevin, deliverOn: day(0) }),
        deliverOn: null,
      },
    ])
    .returning({ id: saleOrder.id })
  ids.sinDiaViejo = viejo!.id
  ids.sinDiaEnCamino = enCamino!.id
  const [{ id: product }] = await db.ownerDb
    .insert(productTable)
    .values({ storeId: calzados, name: "Zapatilla", listPriceCents: 9000 })
    .returning({ id: productTable.id })
  const [variant] = await db.ownerDb
    .insert(productVariant)
    .values({ storeId: calzados, productId: product!, sku: "Z-38" })
    .returning({ id: productVariant.id })
  ids.variant = variant!.id
  // El kardex: una entrada con su costo y lo que salió con el pedido 1 (de Kevin) y el 6 (de Jhon).
  await db.ownerDb.insert(stockMovement).values([
    {
      storeId: calzados,
      variantId: variant!.id,
      kind: "entry",
      quantity: 10,
      unitCostCents: 4000,
      reason: "Compra 12",
      actorUserId: rosa.userId,
    },
    {
      storeId: calzados,
      variantId: variant!.id,
      kind: "sale",
      quantity: -1,
      reference: "Pedido 0001",
      actorUserId: rosa.userId,
    },
    {
      storeId: calzados,
      variantId: variant!.id,
      kind: "sale",
      quantity: -1,
      reference: "Pedido 0006",
      actorUserId: rosa.userId,
    },
  ])
  for (const [orderId, position] of [
    [ids.hoy, 0],
    [ids.deJhon, 0],
  ] as const)
    await db.ownerDb.insert(saleOrderLine).values({
      storeId: calzados,
      orderId,
      position,
      productId: product,
      variantId: variant!.id,
      productName: "Zapatilla",
      variantName: "38",
      sku: "Z-38",
      quantity: 1,
      listUnitCents: 9000,
      autoUnitCents: 9000,
      floorUnitCents: 9000,
      unitCents: 9000,
    })
  await db.ownerDb.insert(storePaymentMethod).values({
    storeId: calzados,
    name: "Efectivo",
    typeCode: "10",
    collection: "on_delivery",
    kind: "cash",
  })
  await db.ownerDb
    .insert(customer)
    .values({ storeId: calzados, name: "Clienta 1", createdBy: rosa.userId })
})

afterAll(async () => {
  await db?.stop()
})

describe("en su app, el repartidor ve solo lo suyo", () => {
  it("de cada tienda, solo lo que le asignaron para hoy y mañana (y lo que sigue en la calle)", async () => {
    const seen = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx
        .select({ id: saleOrder.id, address: saleOrder.address, phone: saleOrder.customerPhone })
        .from(saleOrder),
    )
    expect(seen.map((o) => o.id).sort()).toEqual(
      [ids.hoy, ids.ayerEnCamino, ids.manana, ids.sinDiaEnCamino].sort(),
    )
    // Lo de otro día (pasado mañana, lo entregado ayer) no se ve: ni su dirección ni su teléfono.
    expect(seen.find((o) => o.id === ids.pasado)).toBeUndefined()
    const other = await asCourier(kevin, hoja, ids.kevinHoja, (tx) =>
      tx.select({ id: saleOrder.id }).from(saleOrder),
    )
    expect(other.map((o) => o.id)).toEqual([ids.deHoja])
  })

  it("sin día: lo que sigue en la calle sí, lo que entregó hace un mes no", async () => {
    const seen = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx.select({ id: saleOrder.id }).from(saleOrder),
    )
    expect(seen.map((o) => o.id)).toContain(ids.sinDiaEnCamino)
    expect(seen.map((o) => o.id)).not.toContain(ids.sinDiaViejo)
  })

  it("entrega lo de ayer que sigue en camino, y lo sigue viendo hoy", async () => {
    await asCourier(kevin, calzados, ids.kevin, async (tx) => {
      await tx
        .update(saleOrder)
        .set({ state: "delivered", updatedAt: new Date() })
        .where(eq(saleOrder.id, ids.ayerEnCamino))
      await tx.insert(orderEvent).values({
        storeId: calzados,
        orderId: ids.ayerEnCamino,
        actorUserId: kevin.userId,
        action: "delivered",
      })
    })
    const seen = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx.select({ id: saleOrder.id, state: saleOrder.state }).from(saleOrder),
    )
    expect(seen.find((o) => o.id === ids.ayerEnCamino)?.state).toBe("delivered")
  })

  it("del kardex y del catálogo, solo lo de sus pedidos", async () => {
    const kardex = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx.select({ reference: stockMovement.reference }).from(stockMovement),
    )
    expect(kardex.map((m) => m.reference)).toEqual(["Pedido 0001"])
    const variants = await asCourier(jhon, calzados, ids.jhon, (tx) =>
      tx.select({ id: productVariant.id }).from(productVariant),
    )
    expect(variants.map((v) => v.id)).toEqual([ids.variant])
    // En Hoja Viva sus pedidos no llevan productos: nada del catálogo.
    const none = await asCourier(kevin, hoja, ids.kevinHoja, (tx) =>
      tx.select({ id: productTable.id }).from(productTable),
    )
    expect(none).toEqual([])
  })

  it("con el repartidor de otra tienda, de otra cuenta o sin la app, nada", async () => {
    // Su lugar en Hoja Viva no le abre Calzados Rosa, ni el de Jhon a Kevin.
    for (const [who, courierId] of [
      [kevin, ids.kevinHoja],
      [kevin, ids.jhon],
      [kevin, ids.sinCuenta],
      [jhon, ids.kevin],
    ] as const)
      expect(
        await asCourier(who, calzados, courierId, (tx) =>
          tx.select({ id: saleOrder.id }).from(saleOrder),
        ),
      ).toEqual([])
  })

  it("lo de un pedido (líneas, pagos, historia) solo si ve el pedido", async () => {
    const lines = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx.select({ orderId: saleOrderLine.orderId }).from(saleOrderLine),
    )
    expect(lines.map((l) => l.orderId)).toEqual([ids.hoy])
    await expect(
      asCourier(kevin, calzados, ids.kevin, (tx) =>
        tx.insert(orderEvent).values({
          storeId: calzados,
          orderId: ids.deJhon,
          actorUserId: kevin.userId,
          action: "shipped",
        }),
      ),
    ).rejects.toThrow()
  })

  it("nada más de la tienda: ni clientas, ni el equipo, ni la configuración", async () => {
    const closed = await asCourier(kevin, calzados, ids.kevin, async (tx) => ({
      customers: await tx.select({ id: customer.id }).from(customer),
      team: await tx.select({ id: storeMember.userId }).from(storeMember),
      couriers: await tx.select({ id: storeCourier.id }).from(storeCourier),
      people: await tx.select({ id: accountCopy.userId }).from(accountCopy),
    }))
    expect(closed.customers).toEqual([])
    expect(closed.team).toEqual([])
    expect(closed.couriers.map((c) => c.id)).toEqual([ids.kevin])
    expect(closed.people.map((p) => p.id)).toEqual([kevin.userId])
    // Los medios de pago se leen (lo cobrado lleva el suyo), pero no se tocan.
    const methods = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx.select({ id: storePaymentMethod.id }).from(storePaymentMethod),
    )
    expect(methods).toHaveLength(1)
    await expect(
      asCourier(kevin, calzados, ids.kevin, (tx) =>
        tx
          .update(storePaymentMethod)
          .set({ name: "Otro" })
          .where(eq(storePaymentMethod.storeId, calzados)),
      ),
    ).rejects.toThrow()
  })

  it("mueve sus pedidos sin pasarlos a otro, y anota lo cobrado a su nombre, nunca revisa", async () => {
    const moved = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx
        .update(saleOrder)
        .set({ state: "on_the_way" })
        .where(eq(saleOrder.id, ids.hoy))
        .returning({ id: saleOrder.id }),
    )
    expect(moved).toHaveLength(1)
    await expect(
      asCourier(kevin, calzados, ids.kevin, (tx) =>
        tx.update(saleOrder).set({ courierId: ids.jhon }).where(eq(saleOrder.id, ids.hoy)),
      ),
    ).rejects.toThrow()
    // El de Jhon no se toca: ni se ve.
    const other = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx
        .update(saleOrder)
        .set({ state: "on_the_way" })
        .where(eq(saleOrder.id, ids.deJhon))
        .returning({ id: saleOrder.id }),
    )
    expect(other).toEqual([])
    const cash = {
      storeId: calzados,
      orderId: ids.hoy,
      kind: "on_delivery" as const,
      status: "confirmed" as const,
      amountCents: 10000,
      methodName: "Efectivo",
      methodType: "10" as const,
      createdBy: kevin.userId,
      reviewedBy: kevin.userId,
      reviewedAt: new Date(),
    }
    // A nombre de otro repartidor, no.
    await expect(
      asCourier(kevin, calzados, ids.kevin, (tx) =>
        tx.insert(orderPayment).values({ ...cash, courierId: ids.jhon }),
      ),
    ).rejects.toThrow()
    const [paid] = await asCourier(kevin, calzados, ids.kevin, (tx) =>
      tx
        .insert(orderPayment)
        .values({ ...cash, courierId: ids.kevin })
        .returning({ id: orderPayment.id }),
    )
    expect(paid).toBeDefined()
    // Una captura queda por confirmar: confirmarla es de la tienda.
    await expect(
      asCourier(kevin, calzados, ids.kevin, (tx) =>
        tx
          .update(orderPayment)
          .set({
            status: "mismatch",
            note: "No llegó",
            reviewedBy: kevin.userId,
            reviewedAt: new Date(),
          })
          .where(eq(orderPayment.id, paid!.id))
          .returning({ id: orderPayment.id }),
      ),
    ).resolves.toEqual([])
  })
})

describe("una cuenta de fuera se enlaza solo con el código que ella mostró", () => {
  const hash = createHash("sha256").update("ABCD2345").digest("hex")
  /** La tienda, con el código que escaneó. */
  const withCode = <T>(value: string, fn: (tx: Db) => Promise<T>) =>
    inStore(rosa, calzados, async (tx) => {
      await tx.execute(sql`select set_config('app.pairing_code', ${value}, true)`)
      return fn(tx)
    })
  const use = (tx: Db) =>
    tx
      .update(courierPairing)
      .set({
        usedAt: sql`now()`,
        usedBy: rosa.userId,
        usedStoreId: calzados,
        usedCourierId: ids.sinCuenta,
      })
      .where(eq(courierPairing.codeHash, hash))
      .returning({ userId: courierPairing.userId })
  const link = (tx: Db) =>
    tx
      .update(storeCourier)
      .set({ userId: pedro.userId, isActive: true })
      .where(eq(storeCourier.id, ids.sinCuenta))
      .returning({ linkedAt: storeCourier.linkedAt })

  beforeAll(async () => {
    await withPerson(db.appDb, pedro, (tx) =>
      tx.insert(courierPairing).values({
        userId: pedro.userId,
        codeHash: hash,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      }),
    )
  })

  it("la tienda no enlaza una cuenta a mano, ni al cambiar ni al anotar", async () => {
    await expect(inStore(rosa, calzados, link)).rejects.toThrow()
    await expect(
      inStore(rosa, calzados, (tx) =>
        tx.insert(storeCourier).values({
          storeId: calzados,
          name: "Pedro otra vez",
          userId: pedro.userId,
          createdBy: rosa.userId,
        }),
      ),
    ).rejects.toThrow()
    // Traer el código sin usarlo no basta.
    await expect(withCode(hash, link)).rejects.toThrow()
  })

  it("sin el código no se ve el de otra persona ni quién es", async () => {
    const none = await withCode("0".repeat(64), async (tx) => ({
      codes: await tx.select({ userId: courierPairing.userId }).from(courierPairing),
      people: await tx
        .select({ name: accountCopy.name })
        .from(accountCopy)
        .where(eq(accountCopy.userId, pedro.userId)),
    }))
    expect(none).toEqual({ codes: [], people: [] })
    const seen = await withCode(hash, (tx) =>
      tx
        .select({ name: accountCopy.name })
        .from(accountCopy)
        .where(eq(accountCopy.userId, pedro.userId)),
    )
    expect(seen).toEqual([{ name: "Pedro Soto" }])
  })

  it("un código vencido no se usa", async () => {
    const at = (created: number, expires: number) =>
      db.ownerDb
        .update(courierPairing)
        .set({
          createdAt: new Date(Date.now() + created),
          expiresAt: new Date(Date.now() + expires),
        })
        .where(eq(courierPairing.userId, pedro.userId))
    await at(-600_000, -1_000)
    expect(await withCode(hash, use)).toEqual([])
    await at(0, 300_000)
  })

  it("usado en la misma transacción lo enlaza; después ya no sirve para nada", async () => {
    await withCode(hash, async (tx) => {
      expect(await use(tx)).toEqual([{ userId: pedro.userId }])
      const linked = await link(tx)
      expect(linked[0]?.linkedAt).toBeInstanceOf(Date)
    })
    expect(await withCode(hash, use)).toEqual([])
    // La tienda lo saca; con el código ya usado no lo vuelve a meter.
    await inStore(rosa, calzados, (tx) =>
      tx.update(storeCourier).set({ isActive: false }).where(eq(storeCourier.id, ids.sinCuenta)),
    )
    await expect(withCode(hash, link)).rejects.toThrow()
    const [row] = await db.ownerDb
      .select({ userId: storeCourier.userId, isActive: storeCourier.isActive })
      .from(storeCourier)
      .where(eq(storeCourier.id, ids.sinCuenta))
    expect(row).toEqual({ userId: pedro.userId, isActive: false })
  })

  it("la invitación por link ya no se crea", async () => {
    await expect(
      inStore(rosa, calzados, (tx) =>
        tx.insert(courierInvitation).values({
          storeId: calzados,
          courierId: ids.sinCuenta,
          codeHash: hash,
          createdBy: rosa.userId,
          expiresAt: new Date(Date.now() + 86_400_000),
        }),
      ),
    ).rejects.toThrow()
  })
})

describe("cada tienda ve solo a sus repartidores", () => {
  it("su perfil sí, sus otras tiendas no", async () => {
    await withPerson(db.appDb, kevin, (tx) =>
      tx
        .insert(courierProfile)
        .values({ userId: kevin.userId, name: "Kevin Rojas", vehicle: "Moto", plate: "1234-5A" }),
    )
    const fromRosa = await inStore(rosa, calzados, async (tx) => ({
      profile: await tx.select({ name: courierProfile.name }).from(courierProfile),
      couriers: await tx.select({ storeId: storeCourier.storeId }).from(storeCourier),
    }))
    expect(fromRosa.profile.map((p) => p.name)).toContain("Kevin Rojas")
    expect(new Set(fromRosa.couriers.map((c) => c.storeId))).toEqual(new Set([calzados]))
    // Kevin ve sus dos tiendas; nadie más ve su perfil fuera de sus tiendas.
    const mine = await withPerson(db.appDb, kevin, (tx) => tx.select({ id: store.id }).from(store))
    expect(new Set(mine.map((s) => s.id))).toEqual(new Set([calzados, hoja]))
    await expect(
      withPerson(db.appDb, jhon, (tx) =>
        tx
          .update(courierProfile)
          .set({ name: "Otro" })
          .where(eq(courierProfile.userId, kevin.userId))
          .returning({ u: courierProfile.userId }),
      ),
    ).resolves.toEqual([])
  })
})

describe("toda tabla con reglas tiene la suya en el modo repartidor", () => {
  it("ninguna queda abierta en ese modo por olvido", async () => {
    const rows = (await db.ownerDb.execute(sql`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
        and not exists (
          select 1 from pg_policy p
          where p.polrelid = c.oid and not p.polpermissive and p.polname like '%courier%'
        )
      order by 1`)) as unknown as { name: string }[]
    expect(rows.map((r) => r.name)).toEqual([])
    // Y la aplicación no lee ninguna tabla sin reglas.
    const open = (await db.ownerDb.execute(sql`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
        and has_table_privilege('gestoria_app', c.oid, 'select')
      order by 1`)) as unknown as { name: string }[]
    expect(open.map((r) => r.name)).toEqual([])
  })
})
it("solo muestra el último punto tomado durante un reparto de esa tienda", async () => {
  const points = (who: typeof rosa, storeId: string) =>
    inStore(who, storeId, (tx) => tx.execute(sql`select lat from courier_position`))
  await db.ownerDb.execute(sql`update store set time_zone=case when extract(hour from now() at time zone 'UTC')=23 then 'America/Lima' else 'UTC' end
    where id in (${calzados},${hoja})`)
  await db.ownerDb.execute(sql`update sale_order set state='on_the_way' where id=${ids.hoy}`)
  const [trip] = await db.ownerDb.execute<{
    id: string
  }>(sql`insert into courier_trip(user_id,device_id,token_hash,expires_at)
    values(${kevin.userId},gen_random_uuid(),'huella-de-prueba',now()+interval '1 hour') returning id`)
  await db.ownerDb.execute(
    sql`insert into courier_position values(${kevin.userId},${trip!.id},-12,-77,8,false,false,1,clock_timestamp(),clock_timestamp())`,
  )
  expect(await points(rosa, calzados)).toHaveLength(1)
  expect(await points(hojaDuena, hoja)).toHaveLength(0)
  await db.ownerDb.execute(sql`update sale_order set state='on_the_way' where id=${ids.deHoja}`)
  expect(await points(hojaDuena, hoja)).toHaveLength(0)
  await db.ownerDb.execute(
    sql`update courier_position set lat=-12.01, recorded_at=clock_timestamp(),received_at=clock_timestamp()`,
  )
  expect(await points(hojaDuena, hoja)).toHaveLength(1)
  await db.ownerDb.execute(sql`update sale_order set state='delivered' where id=${ids.deHoja}`)
  expect(await points(hojaDuena, hoja)).toHaveLength(0)
  expect(await points(rosa, calzados)).toHaveLength(1)
  await db.ownerDb.execute(
    sql`update sale_order set state='delivered' where courier_id=${ids.kevin} and state='on_the_way'`,
  )
  expect(await db.ownerDb.execute(sql`select lat from courier_position`)).toHaveLength(0)
  await expect(
    inStore(rosa, calzados, (tx) => tx.execute(sql`select token_hash from courier_trip`)),
  ).rejects.toThrow()
})
