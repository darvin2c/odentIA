/**
 * Plan de partners: quien vende se lleva el primer pago y después el 20 %
 * cada mes; quien lo trajo gana la mitad de lo de abajo, hasta 3 niveles; los
 * niveles de premios se ganan por facturación, clientes y partners y no se
 * pierden.
 */
import { randomUUID } from "node:crypto"
import { member, user } from "@clinics/db/schema/auth"
import { saasRewardAchievement, saasRewardLevel, saasSeller, saasSellerCommission, saasSubscription } from "@clinics/db/schema/saas-billing"
import { asc, eq, sql } from "drizzle-orm"
import { beforeEach, expect, it } from "vitest"
import { getSupportCaseForStaff, listSupportCasesForStaff } from "./admin-support.js"
import {
  assignSaasSeller,
  createSaasCharge,
  createSaasPlan,
  registerManualSaasPayment,
  reverseSaasPayment,
  startSaasTrial,
  upsertSaasPaymentMethod,
  upsertSaasSeller,
} from "./saas-billing.js"
import {
  activatePartner,
  evaluateRewards,
  joinPartnerNetwork,
  listPendingRewards,
  markRewardDelivered,
  partnerSummary,
  partnerTierRates,
  saveRewardLevel,
} from "./saas-partners.js"
import { insertOrg, ownerDb, setupTestDb } from "./test-setup.js"

setupTestDb()

let admin = ""

/** PNG 1x1 real: la verificación por bytes lo acepta. */
const REAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)
const storage = {
  putAttachment: async ({ orgId, conversationId, bytes, contentType }: { orgId: string; conversationId: string; bytes: Uint8Array; contentType: string }) => ({
    objectKey: `${orgId}/${conversationId}/comprobante.png`,
    mimeType: contentType,
    filename: "comprobante.png",
    size: bytes.byteLength,
  }),
}

beforeEach(async () => {
  if (admin) return
  admin = randomUUID()
  await ownerDb.insert(user).values({ id: admin, name: "Admin", email: `${admin}@example.test` })
  await upsertSaasPaymentMethod(ownerDb, admin, { code: "transferencia", name: "Transferencia" })
})

/** Rosa trajo a Pedro, Pedro a Luis y Luis a Ana: Ana vende. */
async function chain(prefix: string) {
  const make = async (name: string, parentSellerId: string | null) =>
    upsertSaasSeller(ownerDb, admin, { displayName: `${name} ${prefix}`, rateBps: 2000, parentSellerId })
  const rosa = await make("Rosa", null)
  const pedro = await make("Pedro", rosa.id)
  const luis = await make("Luis", pedro.id)
  const ana = await make("Ana", luis.id)
  return { rosa, pedro, luis, ana }
}

/** Un cliente de Ana que paga USD 100 al mes. */
async function clientOf(orgId: string, sellerId: string) {
  await insertOrg(ownerDb, orgId, orgId)
  const owner = randomUUID()
  await ownerDb.insert(user).values({ id: owner, name: "Dueña", email: `${owner}@example.test` })
  await ownerDb.insert(member).values({ id: randomUUID(), organizationId: orgId, userId: owner, role: "owner", createdAt: new Date() })
  await createSaasPlan(ownerDb, admin, { code: `plan-${orgId}`, name: "Plan", currency: "USD", priceCents: 10000 })
  await startSaasTrial(ownerDb, orgId, { planCode: `plan-${orgId}`, sellerId })
  return orgId
}

/** Cobra un mes completo del cliente. */
async function pay(orgId: string, month: number) {
  const charge = await createSaasCharge(ownerDb, orgId, admin, {
    planCode: `plan-${orgId}`,
    periodStart: new Date(Date.UTC(2027, month, 1)),
    periodEnd: new Date(Date.UTC(2027, month + 1, 1)),
  })
  const result = await registerManualSaasPayment(ownerDb, { storage }, orgId, admin, {
    chargeId: charge.id,
    methodCode: "transferencia",
    amountCents: charge.amountCents,
    receipt: { bytes: new Uint8Array(REAL_PNG), contentType: "image/png", filename: "comprobante.png" },
    idempotencyKey: randomUUID(),
  })
  return result.payment
}

const commissionsOf = (paymentId: string) =>
  ownerDb.select().from(saasSellerCommission).where(eq(saasSellerCommission.paymentId, paymentId)).orderBy(asc(saasSellerCommission.tier))

it("el primer pago es entero de quien vendió y la red no cobra; después 20, 10, 5 y 2,50", async () => {
  const { rosa, pedro, luis, ana } = await chain("p1")
  const orgId = await clientOf("partner-01", ana.id)

  const first = await pay(orgId, 0)
  expect((await commissionsOf(first.id)).map((row) => [row.sellerId, row.tier, row.commissionCents, row.firstPayment])).toEqual([
    [ana.id, 0, 10000, true],
  ])

  const second = await pay(orgId, 1)
  expect((await commissionsOf(second.id)).map((row) => [row.sellerId, row.tier, row.rateBps, row.commissionCents])).toEqual([
    [ana.id, 0, 2000, 2000],
    [luis.id, 1, 1000, 1000],
    [pedro.id, 2, 500, 500],
    [rosa.id, 3, 250, 250],
  ])
})

it("un partner de arriba inactivo no cobra y su parte no pasa al de más arriba", async () => {
  const { rosa, pedro, ana } = await chain("p2")
  await ownerDb.update(saasSeller).set({ isActive: false }).where(eq(saasSeller.id, pedro.id))
  const orgId = await clientOf("partner-02", ana.id)
  await pay(orgId, 0)
  const second = await pay(orgId, 1)
  const rows = await commissionsOf(second.id)
  expect(rows.map((row) => row.tier)).toEqual([0, 1, 3])
  expect(rows.find((row) => row.tier === 3)).toMatchObject({ sellerId: rosa.id, commissionCents: 250 })
})

it("reversar un cobro deshace la comisión de toda la cadena", async () => {
  const { ana } = await chain("p3")
  const orgId = await clientOf("partner-03", ana.id)
  await pay(orgId, 0)
  const second = await pay(orgId, 1)
  expect(await commissionsOf(second.id)).toHaveLength(4)
  await reverseSaasPayment(ownerDb, orgId, admin, second.id, "Cobro duplicado")
  expect(await commissionsOf(second.id)).toHaveLength(0)
})

it("el plan paga mientras el cliente pague, sin el límite de meses de antes", async () => {
  const { ana } = await chain("p4")
  const orgId = await clientOf("partner-04", ana.id)
  const past = new Date()
  past.setUTCMonth(past.getUTCMonth() - 30)
  await ownerDb.update(saasSubscription).set({ trialStartedAt: past }).where(eq(saasSubscription.organizationId, orgId))
  await pay(orgId, 0)
  const later = await pay(orgId, 1)
  expect((await commissionsOf(later.id))[0]).toMatchObject({ sellerId: ana.id, commissionCents: 2000 })
})

it("los porcentajes de cada nivel salen del plan", () => {
  expect(partnerTierRates({ monthlyBps: 2000, uplineShareBps: 5000, uplineLevels: 3 })).toEqual([2000, 1000, 500, 250])
})

it("el nivel se gana con lo que pide y no se pierde; la administración marca la entrega", async () => {
  // Niveles propios de esta prueba: los de la migración se quitan para no mezclar.
  await ownerDb.update(saasRewardLevel).set({ archivedAt: new Date() })
  await saveRewardLevel(ownerDb, { name: "Inicio", gift: "Placa", minBillingCents: 15000, minClients: null, minPartners: null })
  await saveRewardLevel(ownerDb, { name: "Equipo", gift: "Kit", minBillingCents: 15000, minClients: 2, minPartners: 1 })
  const { luis, ana } = await chain("p5")
  const orgA = await clientOf("partner-05a", ana.id)
  const orgB = await clientOf("partner-05b", luis.id)
  for (const orgId of [orgA, orgB]) {
    await ownerDb.update(saasSubscription).set({ status: "activa" }).where(eq(saasSubscription.organizationId, orgId))
  }
  await pay(orgA, 0)
  await pay(orgB, 0)

  // Luis: USD 200 cobrados (lo suyo y lo de Ana), 2 clientes y 1 partner: gana los dos.
  const luisLevels = await ownerDb.select().from(saasRewardAchievement).where(eq(saasRewardAchievement.sellerId, luis.id))
  expect(luisLevels).toHaveLength(2)
  // Ana: USD 100 no llega a 150.
  expect(await ownerDb.select().from(saasRewardAchievement).where(eq(saasRewardAchievement.sellerId, ana.id))).toHaveLength(0)

  // Aunque el cliente deje de pagar, lo ganado se queda.
  await ownerDb.update(saasSubscription).set({ status: "cancelada" }).where(eq(saasSubscription.organizationId, orgB))
  await evaluateRewards(ownerDb, [luis.id])
  expect(await ownerDb.select().from(saasRewardAchievement).where(eq(saasRewardAchievement.sellerId, luis.id))).toHaveLength(2)

  const pending = (await listPendingRewards(ownerDb)).filter((row) => row.sellerId === luis.id)
  expect(pending).toHaveLength(2)
  await markRewardDelivered(ownerDb, admin, pending[0]!.id)
  await expect(markRewardDelivered(ownerDb, admin, pending[0]!.id)).rejects.toMatchObject({ code: "REWARD_DELIVERED" })
})

it("con el enlace queda por activar debajo de quien invitó, y no cobra hasta activarlo", async () => {
  const { ana } = await chain("p6")
  const summary = await partnerSummary(ownerDb, ana.id)
  const guest = randomUUID()
  await ownerDb.insert(user).values({ id: guest, name: "Invitado", email: `${guest}@example.test` })
  expect(await joinPartnerNetwork(ownerDb, guest, summary.inviteCode)).toEqual({ status: "pendiente" })
  expect(await joinPartnerNetwork(ownerDb, guest, summary.inviteCode)).toEqual({ status: "ya_partner" })
  const [joined] = await ownerDb.select().from(saasSeller).where(eq(saasSeller.userId, guest))
  expect(joined).toMatchObject({ parentSellerId: ana.id, isActive: false })
  expect(joined?.pendingSince).not.toBeNull()
  expect((await partnerSummary(ownerDb, ana.id)).team).toEqual([{ name: "Invitado", clients: 0, pending: true }])
  await activatePartner(ownerDb, joined!.id)
  expect((await partnerSummary(ownerDb, ana.id)).metrics.partners).toBe(1)
  await expect(joinPartnerNetwork(ownerDb, randomUUID(), "noexiste")).rejects.toMatchObject({ status: 400 })
})

it("un partner no queda debajo de su propia gente", async () => {
  const { rosa, ana } = await chain("p7")
  await expect(
    upsertSaasSeller(ownerDb, admin, { id: rosa.id, displayName: rosa.displayName, rateBps: 2000, parentSellerId: ana.id }),
  ).rejects.toMatchObject({ fields: { parentSellerId: expect.any(String) } })
})


it("en soporte el partner ve solo los casos de sus clientes, nunca los de cobro", async () => {
  const mine = "partner-08a"
  const other = "partner-08b"
  await insertOrg(ownerDb, mine, mine)
  await insertOrg(ownerDb, other, other)
  const open = async (orgId: string, kind: string) => {
    const [row] = await ownerDb.execute<{ id: string }>(sql`
      insert into support_case (organization_id, question, dedupe_key, opened_by, kind)
      values (${orgId}, 'Ayuda', ${randomUUID()}, ${admin}, ${kind}) returning id`)
    return row!.id
  }
  const myCase = await open(mine, "pregunta")
  const myBilling = await open(mine, "cobro")
  const otherCase = await open(other, "pregunta")
  const actor = { userId: admin, role: "partner" as const, partner: { sellerId: randomUUID(), organizationIds: [mine] } }
  const list = await listSupportCasesForStaff(ownerDb, actor)
  expect(list.items.map((item) => item.id)).toEqual([myCase])
  await expect(getSupportCaseForStaff(ownerDb, actor, otherCase)).rejects.toMatchObject({ status: 404 })
  await expect(getSupportCaseForStaff(ownerDb, actor, myBilling)).rejects.toMatchObject({ status: 404 })
  // Las notas internas del equipo no son para el partner; las suyas sí.
  const teammate = randomUUID()
  await ownerDb.insert(user).values({ id: teammate, name: "Soporte", email: `${teammate}@example.test` })
  await ownerDb.execute(sql`
    insert into support_message (case_id, organization_id, author_kind, author_user_id, body, is_internal)
    values (${myCase}, ${mine}, 'staff', ${teammate}, 'Nota del equipo', true),
           (${myCase}, ${mine}, 'staff', ${admin}, 'Nota del partner', true)`)
  const detail = await getSupportCaseForStaff(ownerDb, actor, myCase)
  expect(detail.messages.map((message) => message.body)).toContain("Nota del partner")
  expect(detail.messages.map((message) => message.body)).not.toContain("Nota del equipo")
  // Sin clientes no ve nada.
  const none = await listSupportCasesForStaff(ownerDb, { ...actor, partner: { sellerId: actor.partner.sellerId, organizationIds: [] } })
  expect(none.items).toEqual([])
})

it("un cliente que ya pagaba sin vendedor no estrena «primer pago» al recibir uno", async () => {
  const { ana, luis } = await chain("p9")
  const orgId = await clientOf("partner-09", ana.id)
  await assignSaasSeller(ownerDb, orgId, admin, null)
  await pay(orgId, 0)
  await assignSaasSeller(ownerDb, orgId, admin, ana.id)
  const later = await pay(orgId, 1)
  const [own, up] = await commissionsOf(later.id)
  expect([own?.sellerId, own?.commissionCents, own?.firstPayment]).toEqual([ana.id, 2000, false])
  expect([up?.sellerId, up?.commissionCents]).toEqual([luis.id, 1000])
})
