import {
  type Db,
  product,
  promotion,
  promotionItem,
  store,
  storeAgent,
  storeDeliveryMethod,
} from "@gestoria/db"
import { and, asc, count, eq, gt, isNull, lte, ne, or, sql } from "drizzle-orm"
import type { Person } from "../account.js"
import { deliveryPriceOf } from "../delivery.js"
import { formatMoney } from "../money.js"
import { chargingPaymentsIn } from "../onboarding.js"
import { chargesOrders, linkStateIn } from "../payment-gateway.js"
import { returnPolicyIn } from "../return-cases.js"
import { policyLines } from "../return-policy.js"
import { COLLECTION_RANK } from "../settings.js"
import { contactLinks } from "../store-rules.js"
import { inStore } from "../stores.js"
import { hoursWords } from "./options.js"

/**
 * «Lo que sabe» (lienzo «gestorIA · Sofi, solo lo suyo», tablero 04): todo lo de cara a la clienta
 * que Sofi lee al atender, agrupado por de dónde sale. Aquí solo se ve: cada cosa se cambia en su
 * página. Sale de las mismas consultas que usa Sofi (`load` de `sofi.ts`): las formas de entrega
 * encendidas, los medios con que cobra en su orden (el link, solo si la pasarela cobra de verdad),
 * la política de cambios, el horario, el contacto, el recojo, la factura, el catálogo y las
 * promociones vigentes. Los medios se nombran como los guardó la tienda: ningún nombre de un país.
 *
 * Lo que falta para vender (sin entregas, sin medios de pago, sin horario o sin política guardada)
 * va en `missing`. No tener local no falta: Sofi dice que venden por internet y envían.
 */

type MissingPart = "delivery" | "payment" | "hours" | "policy"

const KIND_WORDS = {
  DeliveryModeOwnFleet: "Reparto propio",
  OnSitePickup: "Recojo en tienda",
  ParcelService: "Agencia",
  DeliveryModeMail: "Correo",
  LockerDelivery: "Casillero o punto de recojo",
} as const

export async function sofiSources(appDb: Db, person: Person, storeId: string, now = new Date()) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [shop] = await tx
      .select({
        currency: store.currency,
        contactWhatsapp: store.contactWhatsapp,
        contactEmail: store.contactEmail,
        socialInstagram: store.socialInstagram,
        socialTiktok: store.socialTiktok,
        socialFacebook: store.socialFacebook,
        issuesInvoices: store.issuesInvoices,
      })
      .from(store)
      .where(eq(store.id, storeId))
    const [agent] = await tx
      .select({ teamHours: storeAgent.teamHours })
      .from(storeAgent)
      .where(eq(storeAgent.storeId, storeId))
    const money = (cents: number) => formatMoney(cents, shop!.currency)

    const methods = await tx
      .select()
      .from(storeDeliveryMethod)
      .where(and(eq(storeDeliveryMethod.storeId, storeId), eq(storeDeliveryMethod.isActive, true)))
      .orderBy(asc(storeDeliveryMethod.createdAt))
    const deliveries = methods.map((d) => {
      const zoned = d.cost === "by_zone"
      const price = deliveryPriceOf(d, { zone: null, listCents: null })
      const cost =
        d.cost === "negotiated"
          ? "el costo se acuerda en el chat"
          : zoned
            ? d.zones.some((z) => z.maxKm != null)
              ? "el costo va por distancia"
              : "el costo va por zona"
            : price.ok && price.listCents > 0
              ? money(price.listCents)
              : "sin costo"
      const words = [
        d.type === "OnSitePickup" && d.details ? d.details : null,
        d.type === "ParcelService" && d.agencies.length ? d.agencies.join(", ") : null,
        cost,
        d.eta ? `llega: ${d.eta.charAt(0).toLowerCase()}${d.eta.slice(1)}` : null,
        !zoned && d.freeFromCents ? `gratis desde ${money(d.freeFromCents)}` : null,
        d.type === "ParcelService"
          ? d.freight === "on_pickup"
            ? "el flete se paga al recoger"
            : d.freight === "upfront"
              ? "el flete va en el precio"
              : null
          : zoned
            ? "el pago al recibir depende de la zona"
            : d.acceptsPayOnDelivery
              ? "acepta pago al recibir"
              : null,
      ].filter((w): w is string => Boolean(w))
      return { id: d.id, name: d.name, kind: KIND_WORDS[d.type], words }
    })

    // Los mismos medios y el mismo orden con que cobra Sofi.
    const linked = chargesOrders(await linkStateIn(tx, storeId))
    const payments = (await chargingPaymentsIn(tx, storeId)).payments
      .filter((p) => p.collection !== "link" || linked)
      .sort((a, b) => COLLECTION_RANK[a.collection] - COLLECTION_RANK[b.collection])
      .map((p) => ({ id: p.id, name: p.name, collection: p.collection }))

    const { policy, rules, adopted } = await returnPolicyIn(tx, storeId)

    const [onSale] = await tx
      .select({ n: count() })
      .from(product)
      .where(
        and(
          eq(product.storeId, storeId),
          or(isNull(product.status), ne(product.status, "discontinued")),
        ),
      )
    // Las vigentes con algún producto que se vende: las mismas que aplica el precio que lee Sofi.
    const promotions = await tx
      .selectDistinct({ id: promotion.id, name: promotion.name, endsAt: promotion.endsAt })
      .from(promotion)
      .innerJoin(promotionItem, eq(promotionItem.promotionId, promotion.id))
      .innerJoin(product, eq(product.id, promotionItem.productId))
      .where(
        and(
          eq(promotion.storeId, storeId),
          lte(promotion.startsAt, now),
          gt(promotion.endsAt, now),
          or(isNull(promotion.endedAt), gt(promotion.endedAt, now)),
          or(isNull(product.status), ne(product.status, "discontinued")),
        ),
      )
      .orderBy(asc(promotion.endsAt))

    // Si vende por tallas (algún producto tiene la opción «Talla»): la prueba habla de tallas.
    const [sized] = await tx.execute<{ sizes: boolean }>(sql`
      select exists (select 1 from product p, jsonb_array_elements(p.options) o
        where p.store_id = ${storeId} and o->>'name' ilike 'talla%') as sizes`)
    const hours = agent?.teamHours ? hoursWords(agent.teamHours) : null
    const pickups = methods
      .filter((d) => d.type === "OnSitePickup")
      .map((d) => ({ name: d.name, details: d.details }))
    const missing: MissingPart[] = [
      ...(deliveries.length === 0 ? (["delivery"] as const) : []),
      ...(payments.length === 0 ? (["payment"] as const) : []),
      ...(hours ? [] : (["hours"] as const)),
      ...(adopted ? [] : (["policy"] as const)),
    ]
    return {
      deliveries,
      payments,
      // Sin «Usar esta política», Sofi no tiene política que decir.
      policy: { saved: adopted, lines: adopted ? policyLines(policy, rules, shop!.currency) : [] },
      store: {
        hours,
        contact: contactLinks(shop!).map(({ id, label }) => ({ id, label })),
        pickups,
        issuesInvoices: shop!.issuesInvoices,
      },
      catalog: { onSale: onSale?.n ?? 0, sizes: Boolean(sized?.sizes) },
      promotions: promotions.map(({ id, name }) => ({ id, name })),
      missing,
    }
  })
}
