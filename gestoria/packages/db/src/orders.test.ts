/**
 * Las reglas de los pedidos (paso B4), con el rol de la aplicación y una base real: cada tienda
 * ve solo sus pedidos; al cambiar uno (ADR 0226) el total sigue siendo su suma y las líneas se
 * reemplazan enteras; un pago solo se revisa a nombre de quien pide, y deshacer su confirmación
 * lo deja esperando a nadie; la historia y el link de pago son de su tienda.
 */
import { randomUUID } from "node:crypto"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  accountCopy,
  type Db,
  enterStore,
  orderBalance,
  orderEvent,
  orderPayment,
  orderRefund,
  product,
  productVariant,
  saleOrder,
  saleOrderLine,
  saleOrderReturn,
  store,
  storeMember,
  storePaymentLink,
  withPerson,
} from "./index.js"
import { startTestDb, type TestDb } from "./testing.js"

let db: TestDb
const rosa = { userId: "u-rosa", email: "rosa@calzados.test" }
const mario = { userId: "u-mario", email: "mario@otra.test" }
const calzados = randomUUID()
const otra = randomUUID()
let orderId = ""

const inRosa = <T>(fn: (tx: Db) => Promise<T>) =>
  withPerson(db.appDb, { ...rosa, storeId: calzados }, fn)
const inMario = <T>(fn: (tx: Db) => Promise<T>) =>
  withPerson(db.appDb, { ...mario, storeId: otra }, fn)

const anOrder = (storeId: string, number: number, createdBy: string) => ({
  storeId,
  number,
  state: "to_pay" as const,
  channel: "other" as const,
  customerName: "Carla",
  deliveryName: "Reparto",
  deliveryType: "DeliveryModeOwnFleet" as const,
  deliveryListCents: 1000,
  deliveryCents: 1000,
  paymentName: "Yape",
  paymentCollection: "proof" as const,
  itemsAutoCents: 12900,
  subtotalCents: 12900,
  totalCents: 13900,
  createdBy,
})

beforeAll(async () => {
  db = await startTestDb()
  await db.ownerDb.insert(accountCopy).values([
    { userId: rosa.userId, name: "Rosa", email: rosa.email },
    { userId: mario.userId, name: "Mario", email: mario.email },
  ])
  for (const [who, id] of [
    [rosa, calzados],
    [mario, otra],
  ] as const)
    await withPerson(db.appDb, who, async (tx) => {
      await enterStore(tx, id)
      await tx.insert(store).values({ id, name: id, currency: "PEN", createdBy: who.userId })
      await tx.insert(storeMember).values({ storeId: id, userId: who.userId, role: "owner" })
    })
  const [row] = await inRosa((tx) =>
    tx
      .insert(saleOrder)
      .values(anOrder(calzados, 1, rosa.userId))
      .returning({ id: saleOrder.id }),
  )
  orderId = row!.id
})

afterAll(async () => {
  await db?.stop()
})

describe("los pedidos de cada tienda", () => {
  it("otra tienda no ve ni toca los pedidos, sus pagos ni su historia", async () => {
    await inRosa(async (tx) => {
      await tx.insert(orderEvent).values({
        storeId: calzados,
        orderId,
        actorUserId: rosa.userId,
        action: "created",
      })
      await tx.insert(orderPayment).values({
        storeId: calzados,
        orderId,
        kind: "proof",
        status: "to_confirm",
        amountCents: 13900,
        methodName: "Yape",
        methodType: "68",
        createdBy: rosa.userId,
      })
    })
    expect(await inMario((tx) => tx.select().from(saleOrder))).toEqual([])
    expect(await inMario((tx) => tx.select().from(orderPayment))).toEqual([])
    expect(await inMario((tx) => tx.select().from(orderEvent))).toEqual([])
    const changed = await inMario((tx) =>
      tx
        .update(saleOrder)
        .set({ state: "cancelled", cancelReason: "no" })
        .where(eq(saleOrder.id, orderId))
        .returning(),
    )
    expect(changed).toEqual([])
    // Ni anota un pedido a nombre de otra tienda.
    await expect(
      inMario((tx) => tx.insert(saleOrder).values(anOrder(calzados, 2, mario.userId))),
    ).rejects.toThrow()
  })

  it("al cambiar un pedido, el total sigue siendo su suma y las líneas se reemplazan enteras", async () => {
    await expect(
      inRosa((tx) =>
        tx.update(saleOrder).set({ totalCents: 100 }).where(eq(saleOrder.id, orderId)),
      ),
    ).rejects.toThrow()
    // Con todo lo que suma, sí (ADR 0226): el envío pasa de S/ 10 a S/ 12.
    const changed = await inRosa((tx) =>
      tx
        .update(saleOrder)
        .set({ deliveryListCents: 1200, deliveryCents: 1200, totalCents: 14100 })
        .where(eq(saleOrder.id, orderId))
        .returning({ total: saleOrder.totalCents }),
    )
    expect(changed).toEqual([{ total: 14100 }])
    await inRosa((tx) =>
      tx
        .update(saleOrder)
        .set({ deliveryListCents: 1000, deliveryCents: 1000, totalCents: 13900 })
        .where(eq(saleOrder.id, orderId)),
    )
    await expect(
      inRosa((tx) =>
        tx.update(saleOrderLine).set({ unitCents: 1 }).where(eq(saleOrderLine.orderId, orderId)),
      ),
    ).rejects.toThrow()
    // Otra tienda no quita sus líneas.
    expect(
      await inMario((tx) =>
        tx
          .delete(saleOrderLine)
          .where(eq(saleOrderLine.orderId, orderId))
          .returning({ id: saleOrderLine.id }),
      ),
    ).toEqual([])
    // Ni el medio de pago ni el cliente se cambian.
    await expect(
      inRosa((tx) =>
        tx.update(saleOrder).set({ paymentName: "Plin" }).where(eq(saleOrder.id, orderId)),
      ),
    ).rejects.toThrow()
    await expect(
      inRosa((tx) => tx.delete(saleOrder).where(eq(saleOrder.id, orderId))),
    ).rejects.toThrow()
  })

  it("un pago se revisa a nombre de quien pide; la historia, también", async () => {
    await expect(
      inRosa((tx) =>
        tx
          .update(orderPayment)
          .set({ status: "confirmed", reviewedBy: mario.userId, reviewedAt: new Date() })
          .where(eq(orderPayment.orderId, orderId)),
      ),
    ).rejects.toThrow()
    // Confirmar no cambia de paso el monto ni la operación: se corrigen aparte.
    await expect(
      inRosa((tx) =>
        tx
          .update(orderPayment)
          .set({
            status: "confirmed",
            reviewedBy: rosa.userId,
            reviewedAt: new Date(),
            amountCents: 1,
          })
          .where(eq(orderPayment.orderId, orderId)),
      ),
    ).rejects.toThrow()
    // «Corregir lo anotado» cambia solo el monto y la operación de una captura por confirmar: ni
    // un monto en cero, ni de paso la nota.
    await expect(
      inRosa((tx) =>
        tx.update(orderPayment).set({ amountCents: 0 }).where(eq(orderPayment.orderId, orderId)),
      ),
    ).rejects.toThrow()
    await expect(
      inRosa((tx) =>
        tx
          .update(orderPayment)
          .set({ amountCents: 1, note: "otra cosa" })
          .where(eq(orderPayment.orderId, orderId)),
      ),
    ).rejects.toThrow()
    await expect(
      inRosa((tx) =>
        tx
          .insert(orderEvent)
          .values({ storeId: calzados, orderId, actorUserId: mario.userId, action: "shipped" }),
      ),
    ).rejects.toThrow()
    // «No coincide» pide motivo, y anular también.
    await expect(
      inRosa((tx) =>
        tx
          .update(orderPayment)
          .set({ status: "mismatch", reviewedBy: rosa.userId, reviewedAt: new Date() })
          .where(eq(orderPayment.orderId, orderId)),
      ),
    ).rejects.toThrow()
    await expect(
      inRosa((tx) =>
        tx.update(saleOrder).set({ state: "cancelled" }).where(eq(saleOrder.id, orderId)),
      ),
    ).rejects.toThrow()
  })

  it("un pago por el link solo lo anota el sistema, y un pago revisado no se vuelve a revisar", async () => {
    await expect(
      inRosa((tx) =>
        tx.insert(orderPayment).values({
          storeId: calzados,
          orderId,
          kind: "link",
          status: "confirmed",
          amountCents: 13900,
          methodName: "Link de pago",
          methodType: "68",
          provider: "mercadopago",
          providerRef: "1",
          reviewedAt: new Date(),
          createdBy: rosa.userId,
        }),
      ),
    ).rejects.toThrow()
    const reviewed = await inRosa((tx) =>
      tx
        .update(orderPayment)
        .set({ status: "confirmed", reviewedBy: rosa.userId, reviewedAt: new Date() })
        .where(eq(orderPayment.orderId, orderId))
        .returning({ id: orderPayment.id }),
    )
    expect(reviewed).toHaveLength(1)
    // Confirmado, no pasa a «no coincide» ni se vuelve a confirmar a nombre de otro.
    await expect(
      inRosa((tx) =>
        tx
          .update(orderPayment)
          .set({ status: "mismatch", note: "otra vez", reviewedBy: rosa.userId })
          .where(eq(orderPayment.orderId, orderId)),
      ),
    ).rejects.toThrow()
    await expect(
      inRosa((tx) =>
        tx
          .update(orderPayment)
          .set({ reviewedBy: rosa.userId, reviewedAt: new Date() })
          .where(eq(orderPayment.orderId, orderId)),
      ),
    ).rejects.toThrow()
    // Deshacer la confirmación de una captura: vuelve a esperar, a nombre de nadie.
    await expect(
      inRosa((tx) =>
        tx
          .update(orderPayment)
          .set({ status: "to_confirm", reviewedAt: null })
          .where(eq(orderPayment.orderId, orderId)),
      ),
    ).rejects.toThrow()
    const undone = await inRosa((tx) =>
      tx
        .update(orderPayment)
        .set({ status: "to_confirm", reviewedBy: null, reviewedAt: null })
        .where(eq(orderPayment.orderId, orderId))
        .returning({ id: orderPayment.id }),
    )
    expect(undone).toHaveLength(1)
    // Desde otra tienda, no.
    expect(
      await inMario((tx) =>
        tx
          .update(orderPayment)
          .set({ status: "confirmed", reviewedBy: mario.userId, reviewedAt: new Date() })
          .where(eq(orderPayment.orderId, orderId))
          .returning({ id: orderPayment.id }),
      ),
    ).toEqual([])
  })

  it("el link de pago es de su tienda y nadie más lo lee", async () => {
    await inRosa((tx) =>
      tx.insert(storePaymentLink).values({
        storeId: calzados,
        provider: "mercadopago",
        accessTokenEnc: "v1:x:y:z",
        hint: "abcd",
        connectedBy: rosa.userId,
      }),
    )
    expect(await inMario((tx) => tx.select().from(storePaymentLink))).toEqual([])
    await expect(
      inMario((tx) =>
        tx.insert(storePaymentLink).values({
          storeId: calzados,
          provider: "mercadopago",
          accessTokenEnc: "v1:x:y:z",
          hint: "abcd",
          connectedBy: mario.userId,
        }),
      ),
    ).rejects.toThrow()
  })

  it("el saldo sale de la base: falta cobrar = total − confirmado − por confirmar", async () => {
    // Diana: S/ 117, paga S/ 80 por Yape (confirmado) y manda otra captura de S/ 20.
    const [diana] = await inRosa((tx) =>
      tx
        .insert(saleOrder)
        .values({ ...anOrder(calzados, 2, rosa.userId), totalCents: 11700, subtotalCents: 10700 })
        .returning({ id: saleOrder.id }),
    )
    const pay = (amountCents: number) => ({
      storeId: calzados,
      orderId: diana!.id,
      kind: "proof" as const,
      status: "to_confirm" as const,
      amountCents,
      methodName: "Yape",
      methodType: "68" as const,
      createdBy: rosa.userId,
    })
    const balance = () =>
      inRosa(async (tx) => {
        const [row] = await tx
          .select()
          .from(orderBalance)
          .where(eq(orderBalance.orderId, diana!.id))
        return row
      })
    expect(await balance()).toMatchObject({ dueCents: 11700, paid: false })
    const [first] = await inRosa((tx) =>
      tx.insert(orderPayment).values(pay(8000)).returning({ id: orderPayment.id }),
    )
    await inRosa((tx) =>
      tx
        .update(orderPayment)
        .set({ status: "confirmed", reviewedBy: rosa.userId, reviewedAt: new Date() })
        .where(eq(orderPayment.id, first!.id)),
    )
    await inRosa((tx) => tx.insert(orderPayment).values(pay(2000)))
    expect(await balance()).toMatchObject({
      confirmedCents: 8000,
      pendingCents: 2000,
      dueCents: 1700,
      overCents: 0,
      paid: false,
    })
    // Otra tienda no ve el saldo de esta: la vista corre con las reglas de quien la lee.
    expect(await inMario((tx) => tx.select().from(orderBalance))).toEqual([])
    // Un pago que no coincide no cuenta.
    await inRosa((tx) =>
      tx
        .update(orderPayment)
        .set({
          status: "mismatch",
          note: "No llegó",
          reviewedBy: rosa.userId,
          reviewedAt: new Date(),
        })
        .where(eq(orderPayment.status, "to_confirm")),
    )
    expect(await balance()).toMatchObject({ pendingCents: 0, dueCents: 3700, paid: false })
  })

  it("cada pago guarda su medio con un tipo de UN/CEFACT 4461", async () => {
    await expect(
      inRosa((tx) =>
        tx.insert(orderPayment).values({
          storeId: calzados,
          orderId,
          kind: "proof",
          status: "to_confirm",
          amountCents: 100,
          methodName: "Yape",
          // Un tipo que no es de la lista no entra, aunque el código se equivoque.
          methodType: "99" as "68",
          createdBy: rosa.userId,
        }),
      ),
    ).rejects.toThrow()
  })

  it("cada pedido nace con la moneda, el régimen y las letras de su tienda, y no se reescriben", async () => {
    await db.ownerDb
      .update(store)
      .set({ country: "PE", taxRegime: "rmt", taxId: "20100047218", orderPrefix: "CR" })
      .where(eq(store.id, calzados))
    const [made] = await inRosa((tx) =>
      tx
        .insert(saleOrder)
        // Aunque la aplicación mande otra cosa, manda lo de la tienda.
        .values({
          ...anOrder(calzados, 147, rosa.userId),
          currency: "USD",
          taxRegime: "rus",
          numberPrefix: "ZZ",
        })
        .returning({
          id: saleOrder.id,
          code: saleOrder.code,
          currency: saleOrder.currency,
          taxRegime: saleOrder.taxRegime,
        }),
    )
    expect(made).toMatchObject({ code: "CR-0147", currency: "PEN", taxRegime: "rmt" })
    for (const change of [{ taxRegime: "general" as const }, { numberPrefix: "LR" }])
      await expect(
        inRosa((tx) => tx.update(saleOrder).set(change).where(eq(saleOrder.id, made!.id))),
      ).rejects.toThrow()
    // Fuera de Perú, el pedido nuevo no lleva régimen; sin letras, el número va solo.
    await db.ownerDb
      .update(store)
      .set({ country: "BO", orderPrefix: null })
      .where(eq(store.id, calzados))
    const [abroad] = await inRosa((tx) =>
      tx
        .insert(saleOrder)
        .values(anOrder(calzados, 148, rosa.userId))
        .returning({ code: saleOrder.code, taxRegime: saleOrder.taxRegime }),
    )
    expect(abroad).toEqual({ code: "0148", taxRegime: null })
    await db.ownerDb.update(store).set({ country: null }).where(eq(store.id, calzados))
  })

  it("la hora de la tienda la cambia solo su tienda, y nada más que la hora", async () => {
    const zone = (tx: Db, id: string) =>
      tx.select({ timeZone: store.timeZone }).from(store).where(eq(store.id, id))
    expect(await inRosa((tx) => zone(tx, calzados))).toEqual([{ timeZone: "America/Lima" }])
    await inRosa((tx) =>
      tx.update(store).set({ timeZone: "America/Bogota" }).where(eq(store.id, calzados)),
    )
    expect(await inRosa((tx) => zone(tx, calzados))).toEqual([{ timeZone: "America/Bogota" }])
    // Desde otra tienda no se toca.
    const other = await inMario((tx) =>
      tx
        .update(store)
        .set({ timeZone: "Europe/London" })
        .where(eq(store.id, calzados))
        .returning({ id: store.id }),
    )
    expect(other).toEqual([])
    // Con ventas, la moneda no se cambia ni desde la base.
    await expect(
      inRosa((tx) => tx.update(store).set({ currency: "USD" }).where(eq(store.id, calzados))),
    ).rejects.toThrow()
    // Lo que no tiene forma de zona horaria no entra.
    await expect(
      inRosa((tx) =>
        tx.update(store).set({ timeZone: "'; drop table store" }).where(eq(store.id, calzados)),
      ),
    ).rejects.toThrow()
  })
})

describe("los cambios y devoluciones (tablero 17)", () => {
  it("lo que vuelve se anota solo con su cambio, no se edita y se marca una vez cuándo volvió", async () => {
    const [shoe] = await db.ownerDb
      .insert(product)
      .values({ storeId: calzados, name: "Sandalia beige", listPriceCents: 12900 })
      .returning()
    const [v38] = await db.ownerDb
      .insert(productVariant)
      .values({ storeId: calzados, productId: shoe!.id, sku: "SAN-38", optionValues: ["38"] })
      .returning()
    const back = (orderId: string) => ({
      storeId: calzados,
      orderId,
      position: 0,
      productId: shoe!.id,
      variantId: v38!.id,
      productName: "Sandalia beige",
      variantName: "38",
      sku: "SAN-38",
      quantity: 1,
      unitCents: 12900,
      reason: "Le quedó chica",
    })
    // Un pedido que no es cambio no tiene nada que vuelva.
    await expect(inRosa((tx) => tx.insert(saleOrderReturn).values(back(orderId)))).rejects.toThrow()
    // El cambio y lo que vuelve, en la misma transacción: vuelve S/ 129 y sale S/ 129 + envío S/ 12.
    const exchangeId = await inRosa(async (tx) => {
      const [row] = await tx
        .insert(saleOrder)
        .values({
          ...anOrder(calzados, 50, rosa.userId),
          state: "to_ship",
          exchangeOfId: orderId,
          returnCreditCents: 12900,
          deliveryListCents: 1200,
          deliveryCents: 1200,
          totalCents: 1200,
        })
        .returning({ id: saleOrder.id })
      await tx.insert(saleOrderReturn).values(back(row!.id))
      return row!.id
    })
    // Después, ya no se suma nada a lo que vuelve, ni se cambia lo descontado o de dónde sale.
    await expect(
      inRosa((tx) =>
        tx.insert(saleOrderReturn).values({ ...back(exchangeId), position: 1, quantity: 2 }),
      ),
    ).rejects.toThrow()
    await expect(
      inRosa((tx) =>
        tx
          .update(saleOrderReturn)
          .set({ quantity: 2 })
          .where(eq(saleOrderReturn.orderId, exchangeId)),
      ),
    ).rejects.toThrow()
    await expect(
      inRosa((tx) =>
        tx
          .update(saleOrder)
          .set({ returnCreditCents: 0, totalCents: 14100 })
          .where(eq(saleOrder.id, exchangeId)),
      ),
    ).rejects.toThrow()
    // Lo descontado sale del total: un total que no lo resta no entra.
    await expect(
      inRosa((tx) =>
        tx.insert(saleOrder).values({
          ...anOrder(calzados, 51, rosa.userId),
          exchangeOfId: orderId,
          returnCreditCents: 12900,
        }),
      ),
    ).rejects.toThrow()
    // Volvió: se marca una vez. Otra tienda no lo ve ni lo marca.
    expect(
      await inMario((tx) =>
        tx
          .update(saleOrderReturn)
          .set({ returnedAt: new Date() })
          .where(eq(saleOrderReturn.orderId, exchangeId))
          .returning({ id: saleOrderReturn.id }),
      ),
    ).toEqual([])
    const marked = await inRosa((tx) =>
      tx
        .update(saleOrderReturn)
        .set({ returnedAt: new Date() })
        .where(eq(saleOrderReturn.orderId, exchangeId))
        .returning({ id: saleOrderReturn.id }),
    )
    expect(marked).toHaveLength(1)
    await expect(
      inRosa((tx) =>
        tx
          .update(saleOrderReturn)
          .set({ returnedAt: new Date() })
          .where(eq(saleOrderReturn.orderId, exchangeId))
          .returning({ id: saleOrderReturn.id }),
      ),
    ).rejects.toThrow()
    // La revisión (cambios con la política): una vez, a nombre de quien revisa, y no se reescribe.
    await expect(
      inRosa((tx) =>
        tx
          .update(saleOrderReturn)
          .set({ outcome: "sellable", reviewedBy: "otra-persona", reviewedAt: sql`now()` })
          .where(eq(saleOrderReturn.orderId, exchangeId)),
      ),
    ).rejects.toThrow()
    await inRosa((tx) =>
      tx
        .update(saleOrderReturn)
        .set({ outcome: "sellable", reviewedBy: rosa.userId, reviewedAt: sql`now()` })
        .where(eq(saleOrderReturn.orderId, exchangeId)),
    )
    // Ya revisado, no se puede tocar: la revisión queda como estaba.
    expect(
      await inRosa((tx) =>
        tx
          .update(saleOrderReturn)
          .set({ outcome: "damaged", outcomeNote: "Suela despegada" })
          .where(eq(saleOrderReturn.orderId, exchangeId))
          .returning({ id: saleOrderReturn.id }),
      ),
    ).toEqual([])
    const [reviewed] = await db.ownerDb
      .select({ outcome: saleOrderReturn.outcome, by: saleOrderReturn.reviewedBy })
      .from(saleOrderReturn)
      .where(eq(saleOrderReturn.orderId, exchangeId))
    expect(reviewed).toEqual({ outcome: "sellable", by: rosa.userId })
    expect(await inMario((tx) => tx.select().from(saleOrderReturn))).toEqual([])
  })
})

describe("el dinero devuelto (tablero 17)", () => {
  it("lo devuelto se resta de lo pagado en el saldo, a nombre de quien lo devolvió, y no se edita", async () => {
    // Una devolución: vuelve S/ 129, sin nada que se lleve ni envío. El total queda en − S/ 129.
    const refundOrder = await inRosa(async (tx) => {
      const [row] = await tx
        .insert(saleOrder)
        .values({
          ...anOrder(calzados, 70, rosa.userId),
          state: "to_ship",
          exchangeOfId: orderId,
          returnCreditCents: 12900,
          itemsAutoCents: 0,
          subtotalCents: 0,
          deliveryListCents: 0,
          deliveryCents: 0,
          totalCents: -12900,
        })
        .returning({ id: saleOrder.id })
      return row!.id
    })
    const balanceOf = () =>
      inRosa(async (tx) => {
        const [row] = await tx
          .select()
          .from(orderBalance)
          .where(eq(orderBalance.orderId, refundOrder))
        return row
      })
    expect(await balanceOf()).toMatchObject({
      dueCents: 0,
      overCents: 12900,
      refundedCents: 0,
      paid: true,
    })
    const refund = {
      storeId: calzados,
      orderId: refundOrder,
      amountCents: 12900,
      methodName: "Plin",
      methodType: "68" as const,
      createdBy: rosa.userId,
    }
    // Nadie anota lo devuelto a nombre de otro, ni en otra tienda.
    await expect(
      inRosa((tx) => tx.insert(orderRefund).values({ ...refund, createdBy: mario.userId })),
    ).rejects.toThrow()
    await expect(
      inMario((tx) => tx.insert(orderRefund).values({ ...refund, createdBy: mario.userId })),
    ).rejects.toThrow()
    await inRosa((tx) => tx.insert(orderRefund).values(refund))
    expect(await balanceOf()).toMatchObject({
      dueCents: 0,
      overCents: 0,
      refundedCents: 12900,
      paid: true,
    })
    await expect(
      inRosa((tx) =>
        tx.update(orderRefund).set({ amountCents: 1 }).where(eq(orderRefund.orderId, refundOrder)),
      ),
    ).rejects.toThrow()
    await expect(
      inRosa((tx) => tx.delete(orderRefund).where(eq(orderRefund.orderId, refundOrder))),
    ).rejects.toThrow()
    expect(await inMario((tx) => tx.select().from(orderRefund))).toEqual([])
  })

  it("un pedido de prueba lleva su numeración, no sale ni se entrega y no se le anota un aviso", async () => {
    // El número 1 de una venta ya existe: la prueba tiene el suyo, también el 1.
    const [test] = await inRosa((tx) =>
      tx
        .insert(saleOrder)
        .values({ ...anOrder(calzados, 1, rosa.userId), test: true })
        .returning({ id: saleOrder.id }),
    )
    await expect(
      inRosa((tx) =>
        tx.insert(saleOrder).values({ ...anOrder(calzados, 1, rosa.userId), test: true }),
      ),
    ).rejects.toThrow()
    // Se paga de prueba (queda por salir), pero nunca va en camino ni entregado.
    await inRosa((tx) =>
      tx.update(saleOrder).set({ state: "to_ship" }).where(eq(saleOrder.id, test!.id)),
    )
    for (const state of ["on_the_way", "delivered"] as const)
      await expect(
        inRosa((tx) => tx.update(saleOrder).set({ state }).where(eq(saleOrder.id, test!.id))),
      ).rejects.toThrow()
    await expect(
      inRosa((tx) =>
        tx
          .insert(saleOrder)
          .values({ ...anOrder(calzados, 2, rosa.userId), test: true, state: "delivered" }),
      ),
    ).rejects.toThrow()
    // Su historia sí se anota, pero no un aviso al cliente.
    await inRosa((tx) =>
      tx.insert(orderEvent).values({
        storeId: calzados,
        orderId: test!.id,
        actorUserId: rosa.userId,
        action: "payment_confirmed",
      }),
    )
    await expect(
      inRosa((tx) =>
        tx.insert(orderEvent).values({
          storeId: calzados,
          orderId: test!.id,
          actorUserId: rosa.userId,
          action: "notice",
          detail: { kind: "payment_confirmed" },
        }),
      ),
    ).rejects.toThrow()
    // Una venta sí avisa.
    await inRosa((tx) =>
      tx.insert(orderEvent).values({
        storeId: calzados,
        orderId,
        actorUserId: rosa.userId,
        action: "notice",
        detail: { kind: "summary" },
      }),
    )
  })
})
