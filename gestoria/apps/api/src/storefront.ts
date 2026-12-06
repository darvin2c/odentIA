import type { IndustryKey } from "@gestoria/db"
import {
  type Db,
  product,
  productColor,
  productLink,
  productPhoto,
  productQuestion,
  promotion,
  promotionItem,
  store,
  storeDeliveryMethod,
  storeImage,
  storeLink,
  storePaymentMethod,
} from "@gestoria/db"
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { colorsIn, productRow, type SaleState, saleStateOf } from "./catalog.js"
import { descriptionForStorefront, plainDescription } from "./description.js"
import type { Storage } from "./files.js"
import { industryOf, templateIn } from "./industries.js"
import { photoFile } from "./keys.js"
import {
  APP_LINK_SECONDS,
  copyKey,
  PUBLIC_LINK_SECONDS,
  publicProduct,
  shownMediaIn,
} from "./media.js"
import { variantPrices } from "./orders.js"
import { autoUnit, autoUnitCents } from "./pricing.js"
import { promotionStateOf } from "./promotions.js"
import { returnPolicyIn } from "./return-cases.js"
import { basisOf, policyBasisIn, policyFacts, shownPages } from "./policy-pages.js"
import { customerPolicy, customerWarranty, ruleWords } from "./return-policy.js"
import { soldRulesIn } from "./return-rules.js"
import { COLLECTION_RANK } from "./settings.js"
import { dateWords, valueText } from "./sofi/product-sheet.js"
import { contactLinks } from "./store-rules.js"
import { showcaseSections } from "./storefront-sections.js"
import { inStore } from "./stores.js"
import { dayIn, storeClockIn } from "./time.js"
import { resolveWarranty, storefrontWarranty, storeWarrantyIn } from "./warranty.js"

/**
 * La página de un producto en la vitrina de la tienda (lienzo «La ficha del producto», «Vitrina
 * viva»): lo que ve la clienta en el celular y en la web (`<tienda>.gestoria24.com/<producto>`).
 * Es una pieza: hoy la usan la vista previa de la ficha y «Probar como clienta»; el catálogo por
 * link la usará igual.
 *
 * Solo lo vendible: el nombre, el texto, los colores con su hex, las tallas que hay, el precio de
 * hoy con su promoción y el precio por cantidad, el estado, lo que la tienda ya respondió y los
 * datos del rubro que llenó, y sus fotos y su video. Nunca el costo, el mínimo, lo que Sofi puede
 * ofrecer, los códigos, el stock exacto (solo «quedan pocas», hasta 3), las preguntas sin
 * responder ni nada del equipo.
 */

/** Hasta cuántas quedan se dice el número: más, solo «hay». */
export const FEW = 3

/** Lo que se dice de un estado en la vitrina; null si está disponible o agotado (sale del stock). */
function stateText(row: {
  status: string | null
  statusDays: number | null
  statusDate: string | null
}): string | null {
  switch (row.status) {
    case "made_to_order":
      return `Por encargo · llega en ${row.statusDays} días`
    case "limited_capacity":
      return "Hecho a pedido"
    case "presale":
      return `Preventa · llega el ${dateWords(row.statusDate ?? "")}`
    case "clearance":
      return "Liquidación · precio final"
    default:
      return null
  }
}

/** Cuándo termina una relámpago, en palabras y a la hora de la tienda (no la del celular). */
export function flashEndsText(timeZone: string, endsAt: Date, now: Date): string {
  const time = new Intl.DateTimeFormat("es-PE", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
  }).format(endsAt)
  const day = dayIn(timeZone, endsAt)
  return day === dayIn(timeZone, now)
    ? `hoy hasta las ${time}`
    : `hasta el ${dateWords(day)} a las ${time}`
}

/** Una relámpago a la vista: el contador sale de la hora del servidor, no del celular (D14). */
export interface FlashOffer {
  endsAt: string
  /** La hora de fin en palabras, a la hora de la tienda: «hoy hasta las 9:00 p. m.». */
  endsText: string
  serverNow: string
  /** Cuántas quedan de la oferta (el tope de la oferta, no el stock); null: sin tope. */
  remaining: number | null
  unitLimit: number | null
}

export interface ShowcaseVariant {
  id: string
  color: string | null
  size: string | null
  priceCents: number
  /** El precio sin la promoción, si la tiene: se muestra tachado. */
  listCents: number
  available: boolean
  /** Cuántas quedan, solo si son pocas; null si hay más o se vende sin stock. */
  left: number | null
  /** La promoción de esta variante, con su último día en palabras («8 de diciembre»). */
  promotion: {
    name: string
    percentOff: number | null
    endsOn: string
    until: string
    flash?: FlashOffer
  } | null
  /**
   * El precio por cantidad de esta variante, con la misma regla del pedido (`autoUnitCents`): desde
   * cuántas unidades del producto y a cuánto cada una. Solo lo que baja de su precio de una.
   */
  tiers: { minQuantity: number; unitCents: number }[]
}

/**
 * La tienda como la ve la clienta, en el catálogo y en la página de un producto: su marca, cómo
 * llega, cómo paga y cómo escribirle. El logo y la portada son del bucket de la tienda; sin
 * almacenamiento, o antes de mudarse, no se dan.
 */
export async function storefrontStoreIn(
  db: Db,
  storage: Storage | null | undefined,
  storeId: string,
  seconds: number,
) {
  const [shop] = await db
    .select({
      name: store.name,
      publicName: store.publicName,
      brandColor: store.brandColor,
      currency: store.currency,
      holdHours: store.holdHours,
      issuesInvoices: store.issuesInvoices,
      contactWhatsapp: store.contactWhatsapp,
      contactEmail: store.contactEmail,
      socialInstagram: store.socialInstagram,
      socialTiktok: store.socialTiktok,
      socialFacebook: store.socialFacebook,
    })
    .from(store)
    .where(eq(store.id, storeId))
  const [link] = await db
    .select({ name: storeLink.name })
    .from(storeLink)
    .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
  const images = await db
    .select({ kind: storeImage.kind, objectKey: storeImage.objectKey })
    .from(storeImage)
    .where(eq(storeImage.storeId, storeId))
  const image = async (kind: "logo" | "cover") => {
    const key = images.find((i) => i.kind === kind)?.objectKey
    return key && storage ? storage.signedUrl(key, seconds) : null
  }
  const deliveries = await db
    .select()
    .from(storeDeliveryMethod)
    .where(and(eq(storeDeliveryMethod.storeId, storeId), eq(storeDeliveryMethod.isActive, true)))
    .orderBy(asc(storeDeliveryMethod.createdAt))
  // En el orden en que cobra Sofi: link, captura y al final al recibir.
  const payments = (
    await db
      .select({
        id: storePaymentMethod.id,
        name: storePaymentMethod.name,
        kind: storePaymentMethod.kind,
        collection: storePaymentMethod.collection,
      })
      .from(storePaymentMethod)
      .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.isActive, true)))
      .orderBy(asc(storePaymentMethod.createdAt))
  ).sort((a, b) => COLLECTION_RANK[a.collection] - COLLECTION_RANK[b.collection])
  // La política solo se muestra desde que la tienda toca «Usar esta política»: antes, nada se promete.
  const policy = await returnPolicyIn(db, storeId)
  const returns = policy.adopted
    ? customerPolicy(policy.policy, policy.rules, { currency: shop!.currency, tripCents: null })
    : null
  // Sus dos páginas (tablero 07): el texto largo, si sigue siendo cierto, y los productos con otra
  // garantía. `pagesStale`: el texto de la IA es de otra política y hay que volver a escribirlo.
  const basis = policy.adopted ? await policyBasisIn(db, storeId) : null
  const facts = basis ? policyFacts(basis) : null
  const policyPages = basis && facts ? shownPages(basis.pageText, facts) : null
  const pagesStale =
    !!basis && !!facts && basis.pageText?.by !== "person" && basis.pageText?.basis !== basisOf(facts)
  const categoryRows = await db
    .select({ category: product.category })
    .from(product)
    .where(
      and(
        eq(product.storeId, storeId),
        eq(product.webVisible, true),
        isNotNull(product.category),
        sql`${product.status} is distinct from 'discontinued'`,
      ),
    )
  const seenCat = new Map<string, string>()
  for (const { category } of categoryRows) {
    if (!category) continue
    const key = category.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es").trim()
    if (key && !seenCat.has(key)) seenCat.set(key, category)
  }
  const categories = [...seenCat.values()].sort((a, b) => a.localeCompare(b, "es"))
  return {
    name: shop!.publicName ?? shop!.name,
    color: shop!.brandColor,
    currency: shop!.currency,
    holdHours: shop!.holdHours,
    issuesInvoices: shop!.issuesInvoices,
    categories,
    link: link?.name ?? null,
    logo: await image("logo"),
    cover: await image("cover"),
    /** Cómo escribirle o encontrarla (Datos de la tienda): al pie de la página. */
    contact: contactLinks(shop!),
    deliveries: deliveries.map((d) => ({
      id: d.id,
      name: d.name,
      type: d.type,
      details: d.details,
      openingHours: d.openingHours,
      eta: d.eta,
      /** Gratis, fijo, por zona o se acuerda en el chat. */
      cost: d.cost,
      priceCents: d.cost === "fixed" ? (d.priceCents ?? 0) : null,
      // De una zona solo se dice su nombre y su precio.
      zones:
        d.cost === "by_zone"
          ? d.zones.map((z) => ({ name: z.name, priceCents: z.priceCents }))
          : [],
      freeFromCents: d.freeFromCents,
    })),
    payments: payments.map((p) => p.name),
    hasOnDelivery: payments.some((p) => p.collection === "on_delivery"),
    /** El titular sale de la línea «Cambio»: plazo y si el primero es gratis. */
    returnHeadline: returns?.headline ?? null,
    returnLine: returns
      ? `${returns.lines[0]!.on ? `${returns.lines[0]!.title} ${returns.lines[0]!.until}. ` : ""}${returns.lines[0]!.text.replaceAll("**", "")}`
      : null,
    /** Las cuatro líneas que lee la clienta (nulo: la tienda todavía no eligió su política). */
    returns,
    /** El texto largo de «Cambios y devoluciones» y «Garantía»; nulo cada uno: solo el resumen. */
    policyPages,
    /** Los productos a la venta con otra garantía que la de la tienda (la suya o ninguna). */
    warrantyExceptions: basis?.exceptions ?? [],
    pagesStale,
    /** Con qué se paga ya, al tocar «Pagar ahora» (no lo que se paga al recibir). */
    payNow: payments
      .filter((p) => p.collection !== "on_delivery")
      .map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
  }
}

/** La página del producto, dentro de la tienda (`db` ya filtra por ella). */
export async function showcaseIn(
  db: Db,
  storage: Storage | null | undefined,
  storeId: string,
  productId: string,
  seconds: number,
  now = new Date(),
) {
  const row = await productRow(db, storeId, productId)
  const { today, timeZone } = await storeClockIn(db, storeId, now)
  const variants = await variantPrices(db, storeId, today, undefined, productId, { now })
  const colorIndex = row.colorOption
  const colors = await colorsIn(db, row)
  const sizeIndex = row.options.findIndex((_, i) => i !== colorIndex)
  const shown: ShowcaseVariant[] = variants.map((v) => {
    const price = autoUnitCents(v.pricing, 1)
    const available = v.stock > 0 || v.sellsWithoutStock
    const offer = autoUnit(v.pricing, 1).reason === "promocion" ? v.pricing.promotion : null
    const endsOn = offer ? dayIn(timeZone, new Date(offer.endsAt.getTime() - 1)) : today
    return {
      id: v.id,
      color: colorIndex === null ? null : (v.optionValues[colorIndex] ?? null),
      size: sizeIndex < 0 ? null : (v.optionValues[sizeIndex] ?? null),
      priceCents: price,
      listCents: v.pricing.listUnitCents,
      available,
      left: !v.sellsWithoutStock && v.stock > 0 && v.stock <= FEW ? v.stock : null,
      promotion:
        v.promotion && offer
          ? {
              name: v.promotion,
              percentOff: v.pricing.percentOff,
              ...(offer.flash
                ? {
                    flash: {
                      endsAt: offer.endsAt.toISOString(),
                      endsText: flashEndsText(timeZone, offer.endsAt, now),
                      serverNow: now.toISOString(),
                      remaining: offer.remaining,
                      unitLimit: offer.unitLimit,
                    },
                  }
                : {}),
              endsOn,
              until: dateWords(endsOn),
            }
          : null,
      tiers: [
        ...new Set([
          ...v.pricing.quantityPrices.map((q) => q.minQuantity),
          offer?.minQuantity ?? 1,
        ]),
      ]
        .filter((n) => n > 1)
        .sort((a, b) => a - b)
        .map((minQuantity) => ({ minQuantity, unitCents: autoUnitCents(v.pricing, minQuantity) }))
        .filter((tier, i, all) => tier.unitCents < (all[i - 1]?.unitCents ?? price)),
    }
  })
  const stock = variants.reduce((n, v) => n + v.stock, 0)
  const template = row.industry ? await templateIn(db, storeId, row.industry) : []
  const answers = await db
    .select({ question: productQuestion.question, answer: productQuestion.answer })
    .from(productQuestion)
    .where(
      and(
        eq(productQuestion.storeId, storeId),
        eq(productQuestion.productId, productId),
        isNotNull(productQuestion.savedAt),
      ),
    )
    .orderBy(desc(productQuestion.savedAt))
    .limit(4)
  const links = await db
    .select({ a: productLink.productA, b: productLink.productB })
    .from(productLink)
    .where(
      and(
        eq(productLink.kind, "matches"),
        or(eq(productLink.productA, productId), eq(productLink.productB, productId)),
      ),
    )
  const otherIds = links.map((l) => (l.a === productId ? l.b : l.a))
  const others = otherIds.length
    ? await db
        .select({
          id: product.id,
          name: product.name,
          slug: product.webSlug,
          listPriceCents: product.listPriceCents,
        })
        .from(product)
        .where(
          and(
            eq(product.storeId, storeId),
            inArray(product.id, otherIds),
            eq(product.webVisible, true),
            sql`${product.status} is distinct from 'discontinued'`,
          ),
        )
    : []
  const firstPhotos = others.length
    ? await db
        .select({ productId: productPhoto.productId, objectKey: productPhoto.objectKey })
        .from(productPhoto)
        .where(
          and(
            eq(productPhoto.storeId, storeId),
            inArray(
              productPhoto.productId,
              others.map((o) => o.id),
            ),
            isNotNull(productPhoto.objectKey),
            sql`${productPhoto.cutout} is distinct from 'used'`,
          ),
        )
        .orderBy(asc(productPhoto.position))
    : []
  const industry = row.industry ? industryOf(row.industry) : null
  const state: SaleState = saleStateOf(row.status, stock)
  return {
    store: await storefrontStoreIn(db, storage, storeId, seconds),
    product: {
      id: row.id,
      name: row.name,
      category: row.category,
      /** La frase de venta, bajo el nombre (lienzo «La ficha que vende», D1). */
      tagline: row.tagline,
      /** «Ideal para» (D9): etiquetas cortas. */
      occasions: row.occasions,
      // Sin marcas para quien lee de corrido (SEO, búsqueda); con ellas, en bloques para pintar.
      description: plainDescription(row.description),
      descriptionBlocks: descriptionForStorefront(row.description),
      slug: row.webSlug,
      visible: row.webVisible,
      state,
      stateText: stateText(row),
      rowLabel: industry?.rowLabel ?? "Color",
      columnLabel: industry?.columnLabel ?? (sizeIndex < 0 ? null : row.options[sizeIndex]!.name),
      colors: colors.map((c) => ({ value: c.value, hex: c.hex, hex2: c.hex2 })),
      sizes: sizeIndex < 0 ? [] : row.options[sizeIndex]!.values,
      variants: shown,
      answers: answers.map((a) => ({ question: a.question, answer: a.answer! })),
      warranty: storefrontWarranty(resolveWarranty(row, await storeWarrantyIn(db, storeId))),
      /** Su garantía como la lee la clienta en «Garantía · Si te llegó fallado» (tablero 04). */
      customerWarranty: await productWarrantyIn(db, storeId, row),
      /** «Este producto: “solo cerrada y con su sello”»: su regla de cambios, si tiene otra. */
      returnRule: await productReturnRuleIn(db, storeId, row),
      facts: template
        .map((field) => ({
          label: field.label,
          value: valueText(field, row.industryData[field.key]),
        }))
        // Todos los que la tienda llenó: la ficha los muestra en «Detalles», uno por línea.
        .filter(
          (f): f is { label: string; value: string } =>
            !!f.value?.trim() && f.value !== "No aplica",
        ),
      // Cada dato en un solo lugar (tablero 07): cómo calza, la guía de tallas, cuidados, detalles.
      sections: showcaseSections(
        template,
        row.industryData,
        sizeIndex < 0 ? [] : row.options[sizeIndex]!.values,
      ),
      combina: await Promise.all(
        others.map(async (o) => {
          const key = firstPhotos.find((p) => p.productId === o.id)?.objectKey
          return {
            id: o.id,
            name: o.name,
            slug: o.slug,
            priceCents: o.listPriceCents,
            photo:
              key && storage ? await storage.signedUrl(photoFile(key, "thumbnail"), seconds) : null,
          }
        }),
      ),
    },
    media: storage
      ? await shownMediaIn(db, storage, storeId, productId, seconds)
      : { photos: [], videos: [], expiresAt: null },
  }
}

export type Showcase = Awaited<ReturnType<typeof showcaseIn>>

/**
 * La página pública de un producto: solo de un producto que se ve en la web (`web_visible`), por
 * el link vigente de la tienda. Sin cuenta: es lo público de la tienda.
 */
export async function publicShowcase(
  ownerDb: Db,
  storage: Storage | null | undefined,
  link: string,
  slugOrId: string,
) {
  const found = await publicProduct(ownerDb, link, slugOrId)
  if (!found) return null
  return showcaseIn(ownerDb, storage, found.storeId, found.productId, PUBLIC_LINK_SECONDS)
}

/** Un producto en la portada del catálogo: lo justo para mostrarlo, buscarlo y filtrarlo. */
export interface CatalogProduct {
  id: string
  /** Su dirección en la web de la tienda: el nombre en el link o, si no tiene, su id. */
  slug: string
  name: string
  description: string
  category: string | null
  /** Las palabras con que lo buscan las clientas: el buscador las lee. */
  keywords: string[]
  state: SaleState
  stateText: string | null
  /** El precio más bajo de lo que se puede pedir (sin nada, el más bajo de sus variantes). */
  priceCents: number
  /** Ese precio sin la promoción: se muestra tachado si es mayor. */
  listCents: number
  /** Sus variantes cuestan distinto: se dice «Desde». */
  from: boolean
  /** La promoción de hoy; `all`: vale para todo lo que se puede pedir (si no, solo en algunas). */
  sale: {
    /** Solo si es «un porcentaje menos»; con precio especial, null (la web dice su nombre). */
    percentOff: number | null
    all: boolean
    name: string
    /** Una relámpago: hasta cuándo, cuántas quedan y la hora del servidor (D14). */
    flash: FlashOffer | null
  } | null
  available: boolean
  arrivedToday?: boolean
  colors: { value: string; hex: string | null; hex2: string | null }[]
  /** Las tallas que se pueden pedir; vacío si el producto no va por talla. */
  sizes: string[]
  /** Todas las tallas de la opción (incluidas las agotadas, para tacharlas en la historia). */
  allSizes: string[]
  photo: { thumbnail: string; storefront: string } | null
}

/** La opción que es la talla: la que no es el color y se llama así (en la plantilla o a mano). */
function sizeOptionOf(row: {
  options: { name: string }[]
  colorOption: number | null
  industry: IndustryKey | null
}): number {
  const columnLabel = row.industry ? industryOf(row.industry).columnLabel : null
  const named = row.options.findIndex(
    (o, i) => i !== row.colorOption && /^tallas?\b/i.test(o.name.trim()),
  )
  if (named >= 0) return named
  return columnLabel === "Talla" ? row.options.findIndex((_, i) => i !== row.colorOption) : -1
}

/**
 * El catálogo de una tienda, dentro de ella (cada consulta filtra por su id: lo lee el dueño de la
 * base): solo lo que se ve en la web y se vende, con el precio y el stock de las mismas cuentas del
 * pedido (`variantPrices`, `autoUnitCents`). Nada que la página de un producto no diga.
 */
async function catalogIn(
  db: Db,
  storage: Storage | null | undefined,
  storeId: string,
  seconds: number,
  now = new Date(),
  /** Solo estos productos (la página de una promoción); sin lista, todo el catálogo. */
  only?: string[],
) {
  const { today, timeZone } = await storeClockIn(db, storeId, now)
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone })
  const rows = await db
    .select({
      id: product.id,
      name: product.name,
      description: product.description,
      category: product.category,
      keywords: product.keywords,
      slug: product.webSlug,
      status: product.status,
      statusDays: product.statusDays,
      statusDate: product.statusDate,
      options: product.options,
      colorOption: product.colorOption,
      industry: product.industry,
      createdAt: product.createdAt,
    })
    .from(product)
    .where(
      and(
        eq(product.storeId, storeId),
        eq(product.webVisible, true),
        sql`${product.status} is distinct from 'discontinued'`,
        only ? inArray(product.id, only) : undefined,
      ),
    )
    // Lo último que entró al catálogo, primero.
    .orderBy(desc(product.createdAt), asc(product.name))
  const ids = rows.map((r) => r.id)
  const variantsBy = Map.groupBy(
    await variantPrices(db, storeId, today, undefined, undefined, { now }),
    (v) => v.productId,
  )
  const looks = ids.length
    ? await db
        .select()
        .from(productColor)
        .where(and(eq(productColor.storeId, storeId), inArray(productColor.productId, ids)))
    : []
  const photos =
    ids.length && storage
      ? await db
          .select({
            productId: productPhoto.productId,
            objectKey: productPhoto.objectKey,
            cutout: productPhoto.cutout,
            cutoutId: productPhoto.cutoutId,
          })
          .from(productPhoto)
          .where(
            and(
              eq(productPhoto.storeId, storeId),
              inArray(productPhoto.productId, ids),
              isNotNull(productPhoto.objectKey),
            ),
          )
          .orderBy(asc(productPhoto.position), asc(productPhoto.createdAt))
      : []
  const firstPhoto = new Map<string, (typeof photos)[number]>()
  for (const photo of photos)
    if (!firstPhoto.has(photo.productId)) firstPhoto.set(photo.productId, photo)

  const products = await Promise.all(
    rows.map(async (row): Promise<CatalogProduct | null> => {
      const variants = (variantsBy.get(row.id) ?? []).map((v) => ({
        ...v,
        priceCents: autoUnitCents(v.pricing, 1),
        available: v.stock > 0 || v.sellsWithoutStock,
      }))
      if (!variants.length) return null
      const orderable = variants.filter((v) => v.available)
      const pool = orderable.length ? orderable : variants
      const cheapest = pool.reduce((a, b) => (b.priceCents < a.priceCents ? b : a))
      // En promoción: la que de verdad baja el precio de una unidad (D14: solo si queda oferta).
      const promoted = pool.filter(
        (v) => v.pricing.promotion && autoUnit(v.pricing, 1).reason === "promocion",
      )
      const flashes = promoted.flatMap((v) =>
        v.pricing.promotion?.flash ? [v.pricing.promotion] : [],
      )
      const firstFlash = flashes.sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime())[0]
      const sizeIndex = sizeOptionOf(row)
      const withSize = new Set(orderable.map((v) => v.optionValues[sizeIndex]))
      const stock = variants.reduce((n, v) => n + v.stock, 0)
      const photo = firstPhoto.get(row.id)
      const sign = (copy: "thumbnail" | "storefront") =>
        storage!.signedUrl(copyKey(photo!.objectKey!, copy, photo!), seconds)
      const colorValues =
        row.colorOption === null ? [] : (row.options[row.colorOption]?.values ?? [])
      return {
        id: row.id,
        slug: row.slug ?? row.id,
        name: row.name,
        description: row.description,
        category: row.category,
        keywords: row.keywords,
        state: saleStateOf(row.status, stock),
        stateText: stateText(row),
        priceCents: cheapest.priceCents,
        listCents: cheapest.pricing.listUnitCents,
        from: pool.some((v) => v.priceCents !== cheapest.priceCents),
        sale: promoted.length
          ? {
              percentOff: promoted.every((v) => v.pricing.percentOff)
                ? Math.max(...promoted.map((v) => v.pricing.percentOff!))
                : null,
              all:
                promoted.length === pool.length &&
                new Set(promoted.map((v) => v.priceCents)).size === 1,
              name: promoted[0]!.pricing.promotion!.name,
              flash: firstFlash
                ? {
                    endsAt: firstFlash.endsAt.toISOString(),
                    endsText: flashEndsText(timeZone, firstFlash.endsAt, now),
                    serverNow: now.toISOString(),
                    remaining: firstFlash.remaining,
                    unitLimit: firstFlash.unitLimit,
                  }
                : null,
            }
          : null,
        available: orderable.length > 0,
        arrivedToday: dayFmt.format(row.createdAt) === today,
        colors: colorValues.map((value) => {
          const look = looks.find(
            (l) =>
              l.productId === row.id &&
              l.value.localeCompare(value, "es", { sensitivity: "base" }) === 0,
          )
          return { value, hex: look?.hex ?? null, hex2: look?.hex2 ?? null }
        }),
        sizes: sizeIndex < 0 ? [] : row.options[sizeIndex]!.values.filter((s) => withSize.has(s)),
        allSizes: sizeIndex < 0 ? [] : row.options[sizeIndex]!.values,
        photo: photo
          ? { thumbnail: await sign("thumbnail"), storefront: await sign("storefront") }
          : null,
      }
    }),
  )
  return {
    store: await storefrontStoreIn(db, storage, storeId, seconds),
    products: products.filter((p) => p !== null),
  }
}

export type Catalog = Awaited<ReturnType<typeof catalogIn>>

/**
 * El catálogo público de una tienda (`<tienda>.gestoria24.com`), por su link. Un nombre que la
 * tienda ya cambió sigue siendo suyo: responde igual y `store.link` dice el de ahora, para que la
 * web la lleve ahí. Sin cuenta: es lo público de la tienda.
 */
export async function publicCatalog(
  ownerDb: Db,
  storage: Storage | null | undefined,
  link: string,
  /** Si el texto de sus páginas quedó de otra política: quien llama lo vuelve a escribir. */
  onStalePages?: (storeId: string) => void,
) {
  if (!/^[a-z0-9-]{3,63}$/.test(link)) return null
  const [found] = await ownerDb
    .select({ storeId: storeLink.storeId })
    .from(storeLink)
    .where(eq(storeLink.name, link))
  if (!found) return null
  const catalog = await catalogIn(ownerDb, storage, found.storeId, PUBLIC_LINK_SECONDS)
  if (catalog.store.pagesStale) onStalePages?.(found.storeId)
  return catalog
}

/**
 * La página de una promoción en la vitrina (`/promo/<id>`, el link de las publicaciones de Meta):
 * su nombre, hasta cuándo (con la hora del servidor) y sus productos que se ven en la web, con el
 * precio de promoción. Si ya terminó, lo dice y los productos salen con el precio de hoy (D18).
 * Una promoción que no existe o es de otra tienda es null (404).
 */
export async function publicPromotion(
  ownerDb: Db,
  storage: Storage | null | undefined,
  link: string,
  promotionId: string,
  now = new Date(),
) {
  if (!/^[a-z0-9-]{3,63}$/.test(link) || !z.uuid().safeParse(promotionId).success) return null
  const [found] = await ownerDb
    .select({ storeId: storeLink.storeId })
    .from(storeLink)
    .where(eq(storeLink.name, link))
  if (!found) return null
  const [promo] = await ownerDb
    .select()
    .from(promotion)
    .where(and(eq(promotion.storeId, found.storeId), eq(promotion.id, promotionId)))
  if (!promo) return null
  const items = await ownerDb
    .select({ productId: promotionItem.productId })
    .from(promotionItem)
    .where(and(eq(promotionItem.storeId, found.storeId), eq(promotionItem.promotionId, promo.id)))
  const { timeZone } = await storeClockIn(ownerDb, found.storeId, now)
  const state = promotionStateOf(promo, now)
  // Terminada antes de lo previsto: la hora real de fin.
  const endsAt = promo.endedAt && promo.endedAt < promo.endsAt ? promo.endedAt : promo.endsAt
  const catalog = await catalogIn(
    ownerDb,
    storage,
    found.storeId,
    PUBLIC_LINK_SECONDS,
    now,
    items.map((i) => i.productId),
  )
  return {
    store: catalog.store,
    products: catalog.products,
    promotion: {
      id: promo.id,
      name: promo.name,
      state,
      flash: promo.flash,
      endsAt: endsAt.toISOString(),
      /** «hoy hasta las 9:00 p. m.» o «hasta el 8 de diciembre a las 9:00 p. m.». */
      endsText: flashEndsText(timeZone, endsAt, now),
      /** El día del fin en palabras: «8 de diciembre». */
      endsOn: dateWords(dayIn(timeZone, new Date(endsAt.getTime() - 1))),
      startsOn: dateWords(dayIn(timeZone, promo.startsAt)),
      serverNow: now.toISOString(),
    },
  }
}

/**
 * La vista previa de la ficha: la misma página, para el equipo, aunque todavía no se muestre en la
 * web (así se ve antes de encenderla).
 */
export async function previewShowcase(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  storeId: string,
  productId: string,
) {
  return inStore(appDb, person, storeId, "catalog.view", (tx) =>
    showcaseIn(tx, storage, storeId, productId, APP_LINK_SECONDS),
  )
}

/** La garantía de un producto en la tienda en línea, solo si la tienda ya usa su política. */
async function productWarrantyIn(
  db: Db,
  storeId: string,
  row: Parameters<typeof resolveWarranty>[0] & { name: string },
) {
  const policy = await returnPolicyIn(db, storeId)
  if (!policy.adopted) return null
  const [shop] = await db.select({ currency: store.currency }).from(store).where(eq(store.id, storeId))
  return customerWarranty(
    policy.policy,
    row.name,
    resolveWarranty(row, await storeWarrantyIn(db, storeId)),
    { currency: shop?.currency ?? "PEN", tripCents: null },
  )
}

/**
 * La regla de cambios de un producto en la tienda en línea, si tiene otra que la de la tienda (la suya
 * o la de su categoría), y solo si la tienda ya usa su política.
 */
async function productReturnRuleIn(
  db: Db,
  storeId: string,
  row: { id: string },
): Promise<string | null> {
  const policy = await returnPolicyIn(db, storeId)
  if (!policy.adopted) return null
  const rule = (await soldRulesIn(db, storeId, [row.id])).get(row.id)
  if (!rule || rule.kind === "store") return null
  return `Este producto: ${ruleWords({ kind: rule.kind, days: rule.days ?? null, condition: rule.condition ?? null }, policy.policy)}.`
}
