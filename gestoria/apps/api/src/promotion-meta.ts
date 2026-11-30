import {
  type Db,
  product,
  productPhoto,
  promotion,
  promotionAd,
  promotionItem,
  promotionPost,
  promotionVisit,
  socialConnection,
  store,
  storeLink,
} from "@gestoria/db"
import {
  createInstagramContainer,
  type MetaConnection,
  type MetaWriteResult,
  publishInstagramContainer,
  publishPagePost,
  readInstagramContainer,
  readPagePost,
  readPhotoPostId,
  readPostInsights,
} from "@odentia/channels"
import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { APP_LINK_SECONDS, copyKey, whatsappPhotoUrl } from "./media.js"
import { type MetaFeatures, metaFeatures, pickConnections } from "./meta-features.js"
import { formatMoney } from "./money.js"
import { autoUnitCents } from "./pricing.js"
import { socialConfig } from "./social-channels.js"
import { inStore, StoreError } from "./stores.js"
import { dayIn, zoneOr } from "./time.js"
import type { WhatsAppDeps } from "./whatsapp.js"

/**
 * Publicar una promoción en Facebook e Instagram (lienzo «Crear productos y promociones», tablero
 * 07). Todo va con el cliente de Meta de `@odentia/channels`; aquí solo se decide qué se manda, con
 * qué permisos y qué se hace con la respuesta:
 *
 * - Está apagado según lo que dio la conexión de la tienda (`metaFeatures`), no por un interruptor.
 * - Cada envío se reserva antes de llamar (`sending`, con el turno de la base) y nunca se repite
 *   solo: una respuesta que no llega queda `unknown` y una persona dice si se publicó.
 * - Programar es de gestorIA (la vuelta de `automations.ts` publica lo que toca), no de Meta.
 * - Al terminar la promoción, la publicación no se borra ni se cambia (D18).
 */
export type MetaDeps = WhatsAppDeps

/** Lo que anota la demo de Calzados Rosa en `created_by`: nada de eso se manda ni se lee en Meta. */
export const DEMO_MARK = "demo"

const NETWORK_NAMES = { facebook: "Facebook", instagram: "Instagram" } as const
const MAX_PHOTOS = 10
/** Lo que espera un envío reservado antes de darlo por «no se supo» (el servidor se cayó en medio). */
export const STUCK_SENDING_MS = 10 * 60_000

/** Algo que se puede decir tal cual a la persona y que no deja el envío en duda. */
export class Failure extends Error {}

export const metaUnavailable = (what: string) =>
  new StoreError(
    409,
    "META_UNAVAILABLE",
    `${what} no está disponible: la conexión de tu tienda con Meta no tiene los permisos. Conéctala en Integraciones.`,
  )

export const postInput = z.object({
  network: z.enum(["facebook", "instagram"]),
  text: z.string().trim().min(1, "Escribe el texto").max(2000, "Máximo 2000 caracteres"),
  photoIds: z.array(z.uuid()).max(MAX_PHOTOS).default([]),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().default(null),
})
export const postPatch = z.object({
  text: z.string().trim().min(1, "Escribe el texto").max(2000, "Máximo 2000 caracteres").optional(),
  photoIds: z.array(z.uuid()).max(MAX_PHOTOS).optional(),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
})
export const resolveInput = z.object({ published: z.boolean() })
export const visitInput = z.object({
  postId: z.uuid().optional(),
  source: z.enum(["facebook", "instagram", "other"]).optional(),
})

const nowOf = (deps: MetaDeps) => deps.now?.() ?? new Date()

/** El link de la promoción en la vitrina; con `?p=` dice de qué publicación viene la clienta. */
export const promotionLink = (linkName: string, promotionId: string, postId?: string | null) =>
  `https://${linkName}.gestoria24.com/promo/${promotionId}${postId ? `?p=${postId}` : ""}`

type SocialRow = typeof socialConnection.$inferSelect

/** Las conexiones de la tienda con Meta y lo que permiten. */
export async function featuresIn(db: Db, storeId: string) {
  const rows = await db.select().from(socialConnection).where(eq(socialConnection.storeId, storeId))
  return { rows, features: metaFeatures(rows), pick: pickConnections(rows) }
}

/** La clave y la página de una conexión, ya abiertas. */
export function connectionOf(row: SocialRow, deps: MetaDeps) {
  if (!deps.secretsKey) throw new Failure("gestorIA no puede abrir la conexión con Meta ahora")
  const config = socialConfig(row, deps.secretsKey, row.channel)
  const connection: MetaConnection = { fetch: deps.fetch, token: config.pageAccessToken }
  return { connection, pageId: config.pageId, instagramId: row.accountId }
}

export async function promotionOf(db: Db, storeId: string, promotionId: string) {
  const [row] = z.uuid().safeParse(promotionId).success
    ? await db
        .select()
        .from(promotion)
        .where(and(eq(promotion.storeId, storeId), eq(promotion.id, promotionId)))
    : []
  if (!row) throw new StoreError(404, "NOT_FOUND", "No encontramos esa promoción")
  return row
}
export const isOver = (p: { endsAt: Date; endedAt: Date | null }, now: Date) =>
  p.endsAt <= now || (p.endedAt !== null && p.endedAt <= now)

async function postOf(db: Db, storeId: string, promotionId: string, postId: string) {
  const [row] = z.uuid().safeParse(postId).success
    ? await db
        .select()
        .from(promotionPost)
        .where(
          and(
            eq(promotionPost.storeId, storeId),
            eq(promotionPost.promotionId, promotionId),
            eq(promotionPost.id, postId),
          ),
        )
    : []
  if (!row) throw new StoreError(404, "NOT_FOUND", "No encontramos esa publicación")
  return row
}

/** Las fotos de los productos de la promoción, en orden, con su enlace para verlas o bajarlas. */
export async function promotionPhotos(
  db: Db,
  deps: MetaDeps,
  storeId: string,
  promotionId: string,
) {
  const rows = await db
    .select({
      id: productPhoto.id,
      productId: product.id,
      productName: product.name,
      objectKey: productPhoto.objectKey,
      cutout: productPhoto.cutout,
      cutoutId: productPhoto.cutoutId,
    })
    .from(promotionItem)
    .innerJoin(product, eq(product.id, promotionItem.productId))
    .innerJoin(productPhoto, eq(productPhoto.productId, product.id))
    .where(and(eq(promotionItem.storeId, storeId), eq(promotionItem.promotionId, promotionId)))
    .orderBy(asc(product.name), asc(productPhoto.position), asc(productPhoto.createdAt))
  const seen = new Set<string>()
  const unique = rows.filter((r) => r.objectKey && !seen.has(r.id) && seen.add(r.id))
  return Promise.all(
    unique.map(async (r) => ({
      id: r.id,
      productName: r.productName,
      url: deps.storage
        ? await deps.storage.signedUrl(copyKey(r.objectKey!, "storefront", r), APP_LINK_SECONDS)
        : null,
    })),
  )
}

/**
 * El texto que arma gestorIA con los datos de la promoción: nombre, precio (la misma cuenta de
 * `pricing.ts`) y hasta cuándo. La persona lo cambia; lo publicado no se actualiza solo.
 */
export async function draftText(db: Db, storeId: string, promotionId: string) {
  const promo = await promotionOf(db, storeId, promotionId)
  const [shop] = await db
    .select({ name: store.name, currency: store.currency, timeZone: store.timeZone })
    .from(store)
    .where(eq(store.id, storeId))
  const items = await db
    .select({
      name: product.name,
      listPriceCents: product.listPriceCents,
      optionIndex: promotionItem.optionIndex,
    })
    .from(promotionItem)
    .innerJoin(product, eq(product.id, promotionItem.productId))
    .where(and(eq(promotionItem.storeId, storeId), eq(promotionItem.promotionId, promotionId)))
    .orderBy(asc(product.name))
  const names = [...new Set(items.map((i) => i.name))]
  const first = items[0]
  const zone = zoneOr(shop?.timeZone)
  const currency = shop?.currency ?? "PEN"
  const lines: string[] = [
    `${promo.flash ? "⚡ " : ""}${promo.name} en ${shop?.name ?? "la tienda"}`,
  ]
  if (first) {
    const unit = autoUnitCents(
      {
        listUnitCents: first.listPriceCents,
        minPriceCents: null,
        percentOff: null,
        promotion: {
          id: promo.id,
          name: promo.name,
          kind: promo.kind,
          value: promo.value,
          minQuantity: promo.minQuantity,
        },
        quantityPrices: [],
      },
      promo.minQuantity,
    )
    const label = names.length > 1 ? `${names[0]} y ${names.length - 1} más` : names[0]
    const lead = promo.kind === "quantity" ? `Llevando ${promo.minQuantity}: ` : ""
    lines.push(
      unit < first.listPriceCents
        ? `${lead}${label} a ${formatMoney(unit, currency)} (antes ${formatMoney(first.listPriceCents, currency)}).`
        : `${lead}${label}.`,
    )
  }
  const until = new Intl.DateTimeFormat("es-PE", {
    timeZone: zone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(Math.min(promo.endsAt.getTime(), (promo.endedAt ?? promo.endsAt).getTime())))
  lines.push(`Hasta el ${until}.`)
  const [link] = await db
    .select({ name: storeLink.name })
    .from(storeLink)
    .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
  return {
    text: lines.join("\n"),
    link: link ? promotionLink(link.name, promotionId) : null,
  }
}

async function checkPhotos(tx: Db, storeId: string, promotionId: string, photoIds: string[]) {
  if (photoIds.length === 0) return
  if (new Set(photoIds).size !== photoIds.length)
    throw new StoreError(400, "VALIDATION_ERROR", "Hay una foto repetida")
  const found = await tx
    .select({ id: productPhoto.id })
    .from(productPhoto)
    .innerJoin(promotionItem, eq(promotionItem.productId, productPhoto.productId))
    .where(
      and(
        eq(productPhoto.storeId, storeId),
        eq(promotionItem.promotionId, promotionId),
        inArray(productPhoto.id, photoIds),
      ),
    )
  if (new Set(found.map((f) => f.id)).size !== photoIds.length)
    throw new StoreError(400, "VALIDATION_ERROR", "Usa solo fotos de los productos de la promoción")
}

function checkSchedule(scheduledAt: string | null, promo: { endsAt: Date }, now: Date) {
  if (!scheduledAt) return null
  const at = new Date(scheduledAt)
  if (at <= now) throw new StoreError(400, "VALIDATION_ERROR", "Elige una hora que todavía no pasó")
  if (at >= promo.endsAt)
    throw new StoreError(
      400,
      "VALIDATION_ERROR",
      "Elige una hora antes de que termine la promoción",
    )
  return at
}

function must(features: MetaFeatures, network: "facebook" | "instagram") {
  if (!(network === "facebook" ? features.facebookPublish : features.instagramPublish))
    throw metaUnavailable(`Publicar en ${NETWORK_NAMES[network]}`)
}

export async function createPost(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  input: z.infer<typeof postInput>,
  deps: MetaDeps,
) {
  return inStore(db, person, storeId, "settings", async (tx) => {
    const promo = await promotionOf(tx, storeId, promotionId)
    const now = nowOf(deps)
    if (isOver(promo, now))
      throw new StoreError(409, "PROMOTION_OVER", "La promoción ya terminó: no se publica")
    must((await featuresIn(tx, storeId)).features, input.network)
    if (input.network === "instagram" && input.photoIds.length === 0)
      throw new StoreError(400, "VALIDATION_ERROR", "Instagram pide al menos una foto")
    await checkPhotos(tx, storeId, promotionId, input.photoIds)
    const at = checkSchedule(input.scheduledAt, promo, now)
    const [row] = await tx
      .insert(promotionPost)
      .values({
        storeId,
        promotionId,
        network: input.network,
        text: input.text,
        photoIds: input.photoIds,
        state: at ? "scheduled" : "draft",
        scheduledAt: at,
        createdBy: person.userId,
      })
      .returning()
    return row!
  })
}

export async function updatePost(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  postId: string,
  input: z.infer<typeof postPatch>,
  deps: MetaDeps,
) {
  return inStore(db, person, storeId, "settings", async (tx) => {
    const promo = await promotionOf(tx, storeId, promotionId)
    const post = await postOf(tx, storeId, promotionId, postId)
    if (!["draft", "scheduled", "failed"].includes(post.state))
      throw new StoreError(409, "POST_SENT", "Esa publicación ya salió: no se cambia desde aquí")
    const now = nowOf(deps)
    if (isOver(promo, now))
      throw new StoreError(409, "PROMOTION_OVER", "La promoción ya terminó: no se publica")
    if (input.photoIds) await checkPhotos(tx, storeId, promotionId, input.photoIds)
    if (post.network === "instagram" && input.photoIds && input.photoIds.length === 0)
      throw new StoreError(400, "VALIDATION_ERROR", "Instagram pide al menos una foto")
    const at =
      input.scheduledAt === undefined ? undefined : checkSchedule(input.scheduledAt, promo, now)
    const [row] = await tx
      .update(promotionPost)
      .set({
        ...(input.text !== undefined && { text: input.text }),
        ...(input.photoIds !== undefined && { photoIds: input.photoIds }),
        ...(at !== undefined && { scheduledAt: at, state: at ? "scheduled" : "draft" }),
        updatedAt: now,
      })
      .where(
        and(
          eq(promotionPost.id, postId),
          inArray(promotionPost.state, ["draft", "scheduled", "failed"]),
        ),
      )
      .returning()
    if (!row)
      throw new StoreError(409, "POST_SENT", "Esa publicación ya salió: no se cambia desde aquí")
    return row
  })
}

/** Solo un borrador, una programada o una que falló: lo publicado nunca se borra desde aquí (D18). */
export async function deletePost(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  postId: string,
) {
  await inStore(db, person, storeId, "settings", async (tx) => {
    await promotionOf(tx, storeId, promotionId)
    await postOf(tx, storeId, promotionId, postId)
    const [ad] = await tx
      .select({ id: promotionAd.id })
      .from(promotionAd)
      .where(and(eq(promotionAd.storeId, storeId), eq(promotionAd.postId, postId)))
      .limit(1)
    if (ad) throw new StoreError(409, "POST_IN_AD", "Un anuncio usa esa publicación")
    const gone = await tx
      .delete(promotionPost)
      .where(
        and(
          eq(promotionPost.id, postId),
          inArray(promotionPost.state, ["draft", "scheduled", "failed"]),
        ),
      )
      .returning({ id: promotionPost.id })
    if (gone.length === 0)
      throw new StoreError(409, "POST_SENT", "Esa publicación ya salió: se borra en tu página")
  })
}

/** Reserva el envío con el turno de la base y lo manda. Una publicación sale una sola vez. */
export async function publishPost(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  postId: string,
  deps: MetaDeps,
) {
  await inStore(db, person, storeId, "settings", async (tx) => {
    const promo = await promotionOf(tx, storeId, promotionId)
    const post = await postOf(tx, storeId, promotionId, postId)
    if (isOver(promo, nowOf(deps)))
      throw new StoreError(409, "PROMOTION_OVER", "La promoción ya terminó: no se publica")
    must((await featuresIn(tx, storeId)).features, post.network)
    const [claimed] = await tx
      .update(promotionPost)
      .set({ state: "sending", error: null, updatedAt: nowOf(deps) })
      .where(
        and(
          eq(promotionPost.id, postId),
          inArray(promotionPost.state, ["draft", "scheduled", "failed"]),
        ),
      )
      .returning({ id: promotionPost.id })
    if (!claimed)
      throw new StoreError(
        409,
        "POST_SENT",
        post.state === "unknown"
          ? "Primero di si esa publicación salió o no"
          : "Esa publicación ya se envió o se está enviando",
      )
  })
  await sendPost(owner, deps, storeId, postId)
  return inStore(db, person, storeId, "settings", (tx) => postOf(tx, storeId, promotionId, postId))
}

/** Una publicación en duda: la persona mira su página y dice si salió (nunca se reintenta sola). */
export async function resolvePost(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  postId: string,
  input: z.infer<typeof resolveInput>,
  deps: MetaDeps,
) {
  return inStore(db, person, storeId, "settings", async (tx) => {
    await promotionOf(tx, storeId, promotionId)
    const [row] = await tx
      .update(promotionPost)
      .set(
        input.published
          ? { state: "published", publishedAt: nowOf(deps), error: null, updatedAt: nowOf(deps) }
          : { state: "draft", error: null, updatedAt: nowOf(deps) },
      )
      .where(
        and(
          eq(promotionPost.storeId, storeId),
          eq(promotionPost.promotionId, promotionId),
          eq(promotionPost.id, postId),
          eq(promotionPost.state, "unknown"),
        ),
      )
      .returning()
    if (!row) throw new StoreError(409, "NOT_UNKNOWN", "Esa publicación no está en duda")
    return row
  })
}

const rejectedWords = (code: number) =>
  code === 190
    ? "La conexión con Meta venció: vuelve a conectarla en Integraciones."
    : code === 10 || code === 200
      ? "Meta no deja publicar con los permisos que tiene la conexión: revísalos en Integraciones."
      : `Meta no aceptó la publicación (código ${code}).`
const unknownWords = (network: "facebook" | "instagram") =>
  `${NETWORK_NAMES[network]} no respondió a tiempo. No lo intentamos de nuevo para no publicarla dos veces: mira tu ${NETWORK_NAMES[network]} y dinos.`

type Outcome =
  | { state: "published"; externalId: string; permalink?: string | null }
  | { state: "unknown" | "failed"; error: string }

async function settle(
  result: MetaWriteResult,
  network: "facebook" | "instagram",
  connection: MetaConnection,
): Promise<Outcome> {
  if (result.state === "rejected") return { state: "failed", error: rejectedWords(result.code) }
  if (result.state === "accepted") return { state: "published", externalId: result.id }
  // Una foto aceptada sin su publicación: se busca sin volver a enviar.
  if (result.photoId) {
    const found = await readPhotoPostId(connection, result.photoId).catch(() => null)
    if (found) return { state: "published", externalId: found }
  }
  return { state: "unknown", error: unknownWords(network) }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Manda a Meta una publicación ya reservada (`sending`) y anota lo que respondió. */
export async function sendPost(owner: Db, deps: MetaDeps, storeId: string, postId: string) {
  const [post] = await owner
    .select()
    .from(promotionPost)
    .where(
      and(
        eq(promotionPost.id, postId),
        eq(promotionPost.storeId, storeId),
        eq(promotionPost.state, "sending"),
      ),
    )
  if (!post) return
  const finish = (set: Partial<typeof promotionPost.$inferInsert>) =>
    owner
      .update(promotionPost)
      .set({ ...set, updatedAt: nowOf(deps) })
      .where(and(eq(promotionPost.id, postId), eq(promotionPost.state, "sending")))
  let touchedMeta = false
  try {
    const { pick } = await featuresIn(owner, storeId)
    const [link] = await owner
      .select({ name: storeLink.name })
      .from(storeLink)
      .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
    if (!link) throw new Failure("Guarda primero el enlace público de la tienda en Tu marca.")
    const url = promotionLink(link.name, post.promotionId, post.id)
    const photo = post.photoIds[0]
      ? await whatsappPhotoUrl(owner, deps.storage, post.photoIds[0], 3600)
      : null
    if (post.photoIds[0] && !photo)
      throw new Failure("No se pudo preparar la foto. Prueba con otra o más tarde.")
    let outcome: Outcome
    if (post.network === "facebook") {
      const row = pick.facebook
      if (!row)
        throw new Failure("Publicar en Facebook ya no está disponible: revisa Integraciones.")
      const { connection, pageId } = connectionOf(row, deps)
      touchedMeta = true
      const result = await publishPagePost(
        connection,
        pageId,
        photo
          ? { kind: "photo", message: `${post.text}\n${url}`, url: photo }
          : { kind: "link", message: post.text, link: url },
        `post:${post.id}`,
      )
      outcome = await settle(result, "facebook", connection)
      if (outcome.state === "published")
        outcome.permalink = await readPagePost(connection, outcome.externalId)
          .then((r) => r.permalink)
          .catch(() => null)
    } else {
      const row = pick.instagram
      if (!row)
        throw new Failure("Publicar en Instagram ya no está disponible: revisa Integraciones.")
      if (!photo) throw new Failure("Instagram pide al menos una foto.")
      const { connection, instagramId } = connectionOf(row, deps)
      touchedMeta = true
      const container = await createInstagramContainer(
        connection,
        "facebook",
        instagramId,
        photo,
        `${post.text}\nLink en el perfil.`,
        `post:${post.id}:container`,
      )
      // Todavía no se publicó nada: si el contenedor no se arma, repetir es seguro.
      if (container.state !== "accepted")
        throw new Failure(
          container.state === "rejected"
            ? rejectedWords(container.code)
            : "Instagram no respondió al preparar la foto. Prueba de nuevo.",
        )
      let ready = false
      for (let i = 0; i < 8 && !ready; i++) {
        if (i > 0) await sleep(2000)
        const status = await readInstagramContainer(connection, "facebook", container.id)
        if (status === "FINISHED") ready = true
        else if (status === "ERROR" || status === "EXPIRED")
          throw new Failure("Instagram no aceptó la foto. Prueba con otra en JPEG.")
      }
      if (!ready) throw new Failure("Instagram tardó en preparar la foto. Prueba de nuevo.")
      outcome = await settle(
        await publishInstagramContainer(
          connection,
          "facebook",
          instagramId,
          container.id,
          `post:${post.id}:publish`,
        ),
        "instagram",
        connection,
      )
    }
    await finish(
      outcome.state === "published"
        ? {
            state: "published",
            externalId: outcome.externalId,
            permalink: outcome.permalink ?? null,
            publishedAt: nowOf(deps),
            error: null,
          }
        : { state: outcome.state, error: outcome.error },
    )
  } catch (error) {
    // Lo que falla antes de hablar con Meta se puede repetir; después, no se sabe.
    if (error instanceof Failure || !touchedMeta)
      await finish({
        state: "failed",
        error: error instanceof Failure ? error.message : "No se pudo publicar. Prueba de nuevo.",
      })
    else await finish({ state: "unknown", error: unknownWords(post.network) })
    if (!(error instanceof Failure)) console.error("gestoria-api: publicar en Meta falló", error)
  }
}

/** Los números de una publicación que da Meta (vistas y reacciones), con su fecha. */
export async function readPostNumbers(owner: Db, deps: MetaDeps, storeId: string, postId: string) {
  const [post] = await owner
    .select()
    .from(promotionPost)
    .where(and(eq(promotionPost.id, postId), eq(promotionPost.storeId, storeId)))
  if (!post || post.state !== "published" || !post.externalId) return false
  const { pick } = await featuresIn(owner, storeId)
  const row = post.network === "facebook" ? pick.facebookInsights : pick.instagramInsights
  if (!row) return false
  const { connection } = connectionOf(row, deps)
  const numbers = await readPostInsights(
    connection,
    post.network === "facebook"
      ? { channel: "facebook" }
      : { channel: "instagram", login: "facebook" },
    post.externalId,
  )
  const insights: Record<string, number> = {}
  if (numbers.views !== null) insights.views = numbers.views
  if (numbers.reactions !== null) insights.reactions = numbers.reactions
  await owner
    .update(promotionPost)
    .set({ insights, insightsAt: nowOf(deps) })
    .where(eq(promotionPost.id, postId))
  return true
}

/* ------------------------------------------------------------------------ las visitas */

/**
 * Cuenta una entrada a la vitrina por una promoción: por día de la tienda y origen, sin ningún dato
 * de la persona (ni IP ni cookie). La vitrina pública no tiene permiso de escribir esta tabla
 * (0142 solo le da lectura al rol de la app), así que escribe el dueño de la base, como hace hoy la
 * vitrina para leer el catálogo.
 */
export async function recordVisit(
  owner: Db,
  storeId: string,
  promotionId: string,
  input: z.infer<typeof visitInput>,
  now = new Date(),
) {
  const [promo] = await owner
    .select({ id: promotion.id, timeZone: store.timeZone })
    .from(promotion)
    .innerJoin(store, eq(store.id, promotion.storeId))
    .where(and(eq(promotion.storeId, storeId), eq(promotion.id, promotionId)))
  if (!promo) return false
  let source: "facebook" | "instagram" | "other" = input.source ?? "other"
  if (input.postId) {
    const [post] = await owner
      .select({ network: promotionPost.network })
      .from(promotionPost)
      .where(
        and(
          eq(promotionPost.id, input.postId),
          eq(promotionPost.storeId, storeId),
          eq(promotionPost.promotionId, promotionId),
        ),
      )
    // Un `?p=` que no es de esta promoción no cuenta como de una red.
    source = post?.network ?? input.source ?? "other"
  }
  await owner
    .insert(promotionVisit)
    .values({
      storeId,
      promotionId,
      day: dayIn(zoneOr(promo.timeZone), now),
      source,
      visits: 1,
    })
    .onConflictDoUpdate({
      target: [promotionVisit.promotionId, promotionVisit.day, promotionVisit.source],
      set: { visits: sql`${promotionVisit.visits} + 1` },
    })
  return true
}
