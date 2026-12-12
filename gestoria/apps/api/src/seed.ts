import {
  accountCopy,
  createAppDb,
  createOwnerDb,
  type Db,
  POLICY_PARTS,
  store,
  storeEvent,
  storeInvitation,
  storeMember,
  storeReturnPolicy,
  storeReturnRule,
  storeSupportAccess,
} from "@gestoria/db"
import type { AccountState } from "@shared/contract"
import { and, eq, isNull, sql } from "drizzle-orm"
import { customersForOldChatsIn } from "./chat-customer.js"
import { saveState } from "./contract.js"
import { recomputeStoreIn } from "./customer-groups.js"
import type { Buckets } from "./files.js"
import { seedPolicyPages } from "./policy-pages.js"
import { DEMO_POLICIES, faultDaysCopy, policyColumns } from "./return-policy.js"
import { seedDemoProposals } from "./seed-ai.js"
import { seedDemoBrand } from "./seed-brand.js"
import { seedDemoCampaigns } from "./seed-campaigns.js"
import { seedDemoConfiguration } from "./seed-catalog.js"
import {
  seedDemoCourier,
  seedDemoCourierCash,
  seedDemoCourierStreet,
  seedDemoLocation,
} from "./seed-courier.js"
import { seedDemoCustomers } from "./seed-customers.js"
import { seedDemoDelivered } from "./seed-delivered.js"
import { seedDemoDispatch } from "./seed-dispatch.js"
import { seedDemoDispatchWeek } from "./seed-dispatch-week.js"
import { seedDemoExchanges } from "./seed-exchanges.js"
import { seedDemoSegments } from "./seed-groups.js"
import { demoBuckets, seedDemoMedia } from "./seed-media.js"
import { seedDemoPushChoices } from "./seed-notices.js"
import { seedDemoOnDelivery } from "./seed-on-delivery.js"
import {
  DEMO_NEW_STORE_ID,
  DEMO_NEW_STORE_OWNER,
  seedDemoNewStore,
  seedDemoSetupDone,
} from "./seed-onboarding.js"
import { seedDemoOrderInside } from "./seed-order-detail.js"
import { seedDemoCorrections, seedDemoOrders, seedDemoPartPayment } from "./seed-orders.js"
import { seedDemoPayments } from "./seed-payment-methods.js"
import { seedDemoPaymentRules } from "./seed-payment-rules.js"
import { seedDemoSheet } from "./seed-product-sheet.js"
import { seedDemoProfiles } from "./seed-profile.js"
import { seedDemoPromotionMeta } from "./seed-promotion-meta.js"
import { seedDemoPromotionProfit } from "./seed-promotion-profit.js"
import { seedDemoPromotions } from "./seed-promotions.js"
import { seedDemoReturns } from "./seed-return-cases.js"
import { seedDemoSocial } from "./seed-social.js"
import { seedDemoSofi, seedDemoSofiKnows } from "./seed-sofi.js"
import { seedDemoStoreData } from "./seed-store-details.js"
import { seedDemoTax } from "./seed-tax.js"
import { seedDemoTeam } from "./seed-team.js"
import { seedDemoWhatsApp, seedDemoWhatsAppLocation } from "./seed-whatsapp.js"
import { profileStore } from "./sofi/profiling.js"
import { receiveSupportRequest } from "./support.js"

/**
 * La tienda de ejemplo de gestorIA, Calzados Rosa (lienzo B, tablero 2), para desarrollo y
 * demostraciones: nunca corre en producción ni en las pruebas. Cada entrega de gestorIA le suma
 * lo suyo (B2 sus conversaciones, B3 su configuración y su catálogo en `seed-catalog.ts`,
 * B4 sus pedidos, B5 Sofi y Argos en `seed-sofi.ts`, Clientes en `seed-customers.ts` y
 * «Tu marca» en `seed-brand.ts`, la ficha del producto en `seed-product-sheet.ts`, sus fotos y su
 * video en el almacenamiento en `seed-media.ts`, lo que cada persona elige recibir en el
 * celular en `seed-notices.ts`, los grupos de las clientas en `seed-groups.ts`, las
 * campañas de Argos en `seed-campaigns.ts`, el pago contra entrega en `seed-on-delivery.ts`, y su
 * RUC, su contacto y sus letras en `seed-store-details.ts`).
 * Inicio muestra su «Te toca» con eso mismo; para sus primeros pasos, la demo suma una tienda que
 * recién empieza, Tortas Carmen (`seed-onboarding.ts`).
 *
 * Las personas del equipo son copias de cuentas de ejemplo: no existen en la cuenta, así que no
 * se puede entrar con ellas. Para entrar a la tienda, `GESTORIA_SEMILLA_CORREO` deja una
 * invitación de Dueño para ese correo: se acepta entrando con la cuenta de ese correo.
 */
export const DEMO_STORE_ID = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2401"

const TEAM = [
  {
    userId: "semilla-rosa",
    name: "Rosa Quispe",
    email: "rosa@calzadosrosa.demo",
    role: "owner" as const,
  },
  {
    userId: "semilla-mario",
    name: "Mario Huamán",
    email: "mario@calzadosrosa.demo",
    role: "admin" as const,
  },
  {
    userId: "semilla-lucia",
    name: "Lucía Torres",
    email: "lucia@calzadosrosa.demo",
    role: "sales" as const,
  },
]

/**
 * Siembra la tienda. Con los buckets (`demoBuckets`, ADR 0246), la captura de Valeria va como foto
 * en su conversación y en su pago; sin ellos, sin foto.
 */
export async function seedDemoStore(
  ownerDb: Db,
  invite?: string,
  files: Buckets | null = null,
): Promise<void> {
  await ownerDb.transaction(async (tx) => {
    await tx
      .insert(accountCopy)
      .values(TEAM.map(({ userId, name, email }) => ({ userId, name, email })))
      .onConflictDoNothing()
    const [created] = await tx
      .insert(store)
      .values({
        id: DEMO_STORE_ID,
        name: "Calzados Rosa",
        currency: "PEN",
        country: "PE",
        createdBy: "semilla-rosa",
      })
      .onConflictDoNothing()
      .returning({ id: store.id })
    if (created) {
      await tx.insert(storeMember).values(
        TEAM.map(({ userId, role }) => ({
          storeId: DEMO_STORE_ID,
          userId,
          role,
          addedBy: role === "owner" ? null : "semilla-rosa",
        })),
      )
      await tx
        .insert(storeEvent)
        .values({ storeId: DEMO_STORE_ID, actorUserId: "semilla-rosa", action: "store.created" })
      // Una invitación pendiente, como la de cualquier tienda que está armando su equipo.
      await tx.insert(storeInvitation).values({
        storeId: DEMO_STORE_ID,
        email: "carla.ventas@calzadosrosa.demo",
        role: "sales",
        invitedBy: "semilla-rosa",
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      })
    }
    await seedDemoConfiguration(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoPayments(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoBrand(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoOrders(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoPartPayment(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoCorrections(tx as unknown as Db, DEMO_STORE_ID)
    // Desde aquí, los pedidos nacen con su IGV separado y las letras de la tienda.
    await seedDemoStoreData(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoSofi(tx as unknown as Db, DEMO_STORE_ID, files)
    await seedDemoSofiKnows(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoWhatsApp(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoSocial(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoCustomers(tx as unknown as Db, DEMO_STORE_ID)
    // Sus cambios y devoluciones (lienzo «Cambios y devoluciones, de nuevo»), ya en uso antes de sus cambios: cambio hasta
    // 7 días con el primero de cada pedido gratis, saldo a favor y devolución de su dinero, si vino
    // fallado 30 días por fallas de fábrica, y lo vendido en oferta solo con cambio o saldo a favor.
    const [newPolicy] = await tx
      .insert(storeReturnPolicy)
      .values({
        storeId: DEMO_STORE_ID,
        ...policyColumns(DEMO_POLICIES.footwear),
        warrantyDuration: "P30D",
        warrantyCovers: "Fallas de fábrica.",
        faultDays: faultDaysCopy({ ...DEMO_POLICIES.footwear, warrantyDuration: "P30D" }),
        adoptedAt: new Date(),
        reviewed: [...POLICY_PARTS],
        updatedBy: "semilla-rosa",
      })
      .onConflictDoNothing()
      .returning({ storeId: storeReturnPolicy.storeId })
    if (newPolicy)
      await tx.insert(storeReturnRule).values({
        storeId: DEMO_STORE_ID,
        position: 0,
        target: "on_sale",
        kind: "exchange_or_credit",
        createdBy: "semilla-rosa",
      })
    // El texto de sus páginas de la tienda en línea, después de sus productos y su regla.
    if (newPolicy) await seedPolicyPages(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoExchanges(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoPushChoices(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoDispatch(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoSheet(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoProposals(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoTeam(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoOrderInside(tx as unknown as Db, DEMO_STORE_ID, files)
    await seedDemoCourier(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoReturns(tx as unknown as Db, DEMO_STORE_ID, files)
    await seedDemoCourierStreet(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoCourierCash(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoLocation(tx as unknown as Db)
    await seedDemoOnDelivery(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoDispatchWeek(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoPaymentRules(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoTax(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoPromotionProfit(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoPromotionMeta(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoSetupDone(tx as unknown as Db, DEMO_STORE_ID)
    await seedDemoNewStore(tx as unknown as Db)
    await seedDemoDelivered(tx as unknown as Db, DEMO_STORE_ID)
    // Al final: su pedido separa un botín, y lo de arriba cuenta con su stock.
    await seedDemoWhatsAppLocation(tx as unknown as Db, DEMO_STORE_ID)
    // Cada chat de la demo con su clienta. La demo sabe quién es quién (son personas de ficción con
    // un solo nombre): el chat de quien ya tiene ficha va a esa. En una tienda real nunca se une por
    // el nombre: lo sugiere «¿Es la misma clienta?». Los demás nacen con la suya, como hoy.
    await tx.execute(sql`insert into conversation_customer_link
        (store_id, conversation_id, customer_id, verified_by)
      select c.store_id, c.id, k.id, 'channel:' || c.channel
      from conversation c
      join lateral (select id from customer k where k.store_id = c.store_id
        and k.merged_into is null and lower(k.name) = lower(btrim(c.customer_name))
        order by k.created_at limit 1) k on true
      where c.store_id = ${DEMO_STORE_ID} and c.channel in ('whatsapp', 'instagram', 'messenger')
        and not exists (select 1 from conversation_customer_link l
          where l.store_id = c.store_id and l.conversation_id = c.id)
        and not exists (select 1 from sale_order o where o.store_id = c.store_id
          and o.conversation_id = c.id and o.customer_id is not null)`)
    await customersForOldChatsIn(tx as unknown as Db, DEMO_STORE_ID)
    // Quien va a usar la demo, si ya entró alguna vez a gestorIA (su copia de la cuenta).
    const email = invite?.trim().toLowerCase()
    const [guest] = email
      ? await tx
          .select({ userId: accountCopy.userId })
          .from(accountCopy)
          .where(eq(accountCopy.email, email))
          .limit(1)
      : []
    await seedDemoPlan(tx as unknown as Db, DEMO_STORE_ID, guest?.userId)
    await seedDemoSupport(tx as unknown as Db, DEMO_STORE_ID)
    if (email) {
      await inviteGuest(tx as unknown as Db, DEMO_STORE_ID, "semilla-rosa", email, guest?.userId)
      // La tienda que recién empieza (tablero 16), para ver sus primeros pasos en Inicio.
      await inviteGuest(
        tx as unknown as Db,
        DEMO_NEW_STORE_ID,
        DEMO_NEW_STORE_OWNER,
        email,
        guest?.userId,
      )
    }
    // Las promociones al final: lo que se pidió antes no cambia de precio por una relámpago de hoy.
    await seedDemoPromotions(tx as unknown as Db, DEMO_STORE_ID)
  })
}

/**
 * Una invitación de Dueño para quien va a usar la demo, si todavía no es del equipo ni tiene una
 * pendiente: así sembrar otra vez no le deja otra.
 */
async function inviteGuest(
  tx: Db,
  storeId: string,
  invitedBy: string,
  email: string,
  guestId?: string,
): Promise<void> {
  if (guestId) {
    const [member] = await tx
      .select({ role: storeMember.role })
      .from(storeMember)
      .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, guestId)))
    if (member) return
  }
  const [pending] = await tx
    .select({ id: storeInvitation.id })
    .from(storeInvitation)
    .where(
      and(
        eq(storeInvitation.storeId, storeId),
        eq(storeInvitation.email, email),
        isNull(storeInvitation.acceptedAt),
        isNull(storeInvitation.revokedAt),
      ),
    )
  if (pending) return
  await tx.insert(storeInvitation).values({
    storeId,
    email,
    role: "owner",
    invitedBy,
    expiresAt: new Date(Date.now() + 30 * 86_400_000),
  })
}

/**
 * «Plan y pagos» de ejemplo (B7): lo que respondería la administración, como si ya hubiera
 * preguntado (en desarrollo, sin `GESTORIA_CONTRACT_SECRET`, no se pregunta y queda esto). Un mes
 * pagado, el anterior por pagar, el saldo de este mes y preguntas respondidas. Quien usa la demo
 * (`guestId`, de `GESTORIA_SEMILLA_CORREO`) ve una suya en la Ayuda: la Ayuda muestra a cada
 * persona solo las suyas. Sin su copia de la cuenta (nunca entró) no se sabe quién es: sembrar
 * otra vez después de entrar la suma.
 */
async function seedDemoPlan(tx: Db, storeId: string, guestId?: string): Promise<void> {
  const day = 86_400_000
  const now = Date.now()
  const at = (days: number) => new Date(now + days * day).toISOString()
  const state: AccountState = {
    account: storeId,
    found: true,
    at: at(0),
    access: {
      allowed: true,
      status: "active",
      reason: null,
      readOnlyAt: null,
      trialEndsAt: null,
    },
    agents: { trialExhausted: false, capReached: false },
    // El plan decidido: la cuota de USD 19 vuelve como saldo y de ahí sale el 1 % del total, con
    // el envío, de cada venta completada (pagada y entregada, o despachada por agencia con su
    // número), venga de donde venga; lo devuelto se descuenta. Este mes va dentro del saldo; el
    // anterior lo pasó un poco y ese cobro está por pagar.
    budget: {
      currency: "USD",
      creditCents: 1900,
      creditUsedCents: 865,
      capCents: 4000,
      spentCents: 0,
      periodStart: at(-5),
      periodEnd: at(25),
    },
    plan: {
      code: "gestoria-tienda",
      name: "Tienda",
      currency: "USD",
      priceCents: 1900,
      creditCents: 1900,
    },
    charges: [
      {
        id: "semilla-cargo-2",
        periodStart: at(-35),
        periodEnd: at(-5),
        amountCents: 2140,
        paidCents: 0,
        currency: "USD",
        status: "pendiente",
        dueAt: at(5),
        lines: [
          {
            kind: "plan",
            description: "Plan Tienda · vuelve como saldo",
            quantity: 1,
            amountCents: 1900,
          },
          {
            kind: "pedido",
            description: "1 % de las ventas completadas que pasaron tu saldo",
            quantity: 18,
            amountCents: 240,
          },
        ],
      },
      {
        id: "semilla-cargo-1",
        periodStart: at(-65),
        periodEnd: at(-35),
        amountCents: 1900,
        paidCents: 1900,
        currency: "USD",
        status: "pagada",
        dueAt: at(-25),
        lines: [
          {
            kind: "plan",
            description: "Plan Tienda · vuelve como saldo",
            quantity: 1,
            amountCents: 1900,
          },
        ],
      },
    ],
    payments: [
      {
        id: "semilla-pago-1",
        chargeId: "semilla-cargo-1",
        amountCents: 1900,
        currency: "USD",
        status: "confirmed",
        at: at(-27),
      },
    ],
    notices: [],
    paymentMethods: [
      {
        code: "yape",
        name: "Yape",
        instructions: "Yapea a Sallca Group al 999 888 777 y sube la captura.",
      },
      {
        code: "transferencia",
        name: "Transferencia BCP",
        instructions: "Cuenta en dólares 193-0000000-1-00 a nombre de Sallca Group E.I.R.L.",
      },
    ],
    // Cada caso dice quién lo abrió: la Ayuda le muestra a cada persona solo los suyos (ADR 0221).
    support: [
      ...(guestId
        ? [
            {
              id: "semilla-soporte-3",
              status: "esperando_clinica",
              question: "¿Dónde le digo a Sofi el horario de la tienda?",
              createdAt: at(-2),
              userId: guestId,
              replies: [
                {
                  body: "En Sofi, en «Cuándo te deja un mensaje»: elige los días y las horas de tu equipo con «Cambiar». Sofi lo dice y, fuera de ese horario, dice cuándo le responden.",
                  at: at(-2),
                },
              ],
            },
          ]
        : []),
      {
        id: "semilla-soporte-2",
        status: "esperando_clinica",
        question: "Un cliente dice que ya pagó por Yape, pero su pedido sigue «Pago por confirmar»",
        createdAt: at(-1),
        userId: "semilla-lucia",
        replies: [
          {
            body: "Su captura está anotada y falta confirmarla: revisa la cuenta de la tienda y, si el pago está, usa «Confirmar pago» en el pedido.",
            at: at(-1),
          },
        ],
      },
      {
        id: "semilla-soporte-1",
        status: "esperando_clinica",
        question: "¿Puedo pagar con Yape?",
        createdAt: at(-3),
        userId: "semilla-rosa",
        replies: [
          {
            body: "Sí: al pagar el cobro de este mes, elige Yape y sube la captura.",
            at: at(-2),
          },
        ],
      },
    ],
  }
  await saveState(tx, storeId, state, new Date(now))
}

/**
 * Soporte de gestorIA pide mirar la tienda (ADR 0214), como lo pediría la administración: la
 * Dueña lo ve arriba en cada sección y decide. Uno solo, mientras no haya otro por responder.
 */
async function seedDemoSupport(tx: Db, storeId: string): Promise<void> {
  const [pending] = await tx
    .select({ id: storeSupportAccess.id })
    .from(storeSupportAccess)
    .where(and(eq(storeSupportAccess.storeId, storeId), eq(storeSupportAccess.state, "requested")))
  if (pending) return
  await receiveSupportRequest(tx, {
    account: storeId,
    staff: {
      userId: "semilla-soporte",
      name: "Ana de Soporte (ficticia)",
      email: "soporte@example.test",
    },
    minutes: 30,
    reason: "Revisar contigo por qué no se ven las fotos del catálogo",
  })
}

const isMain = process.argv[1]?.endsWith("seed.ts")
if (isMain) {
  const url = process.env.GESTORIA_DATABASE_URL
  if (!url)
    throw new Error("GESTORIA_DATABASE_URL es obligatoria para sembrar la tienda de ejemplo")
  const db = createOwnerDb(url, { max: 1 })
  await seedDemoStore(db, process.env.GESTORIA_SEMILLA_CORREO, await demoBuckets())
  // Las fotos y el video, en el almacenamiento (ADR 0236): fuera de la transacción de la tienda.
  console.log(`gestoria: ${await seedDemoMedia(db, DEMO_STORE_ID)}`)
  // El perfil de las clientas lo anotan Sofi, Argos y Lucía con sus reglas: con la base de la app.
  const appUrl = process.env.GESTORIA_APP_DATABASE_URL
  if (appUrl) await seedDemoProfiles(db, createAppDb(appUrl, { max: 1 }), DEMO_STORE_ID)
  else console.warn("gestoria: sin GESTORIA_APP_DATABASE_URL, las clientas quedan sin perfil")
  // Los grupos de las clientas: sus compras de meses atrás y lo que calcula la vuelta de la noche.
  await seedDemoSegments(db, DEMO_STORE_ID)
  // Argos pasa por las clientas nuevas de los grupos (lo de sus pedidos) y la noche las recalcula.
  if (appUrl) {
    await profileStore(createAppDb(appUrl, { max: 1 }), DEMO_STORE_ID, new Date())
    await db.transaction((tx) => recomputeStoreIn(tx as unknown as Db, DEMO_STORE_ID))
  }
  // Las campañas de Argos: la semana con lo que ya salió y cómo terminó, y el plan de hoy.
  await seedDemoCampaigns(db, DEMO_STORE_ID)
  console.log("gestoria: Calzados Rosa lista")
  process.exit(0)
}
