import {
  type Db,
  MAX_PHOTO_BYTES,
  STORE_IMAGE_KINDS,
  type StoreImageKind,
  store,
  storeEvent,
  storeImage,
  storeLink,
  withPerson,
} from "@gestoria/db"
import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { imageType } from "./catalog.js"
import { type Storage, storedBytes } from "./files.js"
import { brandImageKey } from "./keys.js"
import {
  LINK_COOLDOWN_DAYS,
  LINK_NAME_MAX,
  LINK_NAME_MIN,
  linkNameProblem,
  MAX_PREVIOUS_LINKS,
  RESERVED_LINK_NAMES,
} from "./link-rules.js"
import { MediaOff } from "./media.js"
import { inStore, StoreError } from "./stores.js"
import { DEFAULT_TIME_ZONE } from "./time.js"

export {
  LINK_COOLDOWN_DAYS,
  LINK_NAME_MAX,
  LINK_NAME_MIN,
  linkNameProblem,
  MAX_PREVIOUS_LINKS,
  RESERVED_LINK_NAMES,
}

/**
 * Tu marca (lienzo «gestorIA como odentIA», tablero 10; lienzo «Crear tu tienda», decisión 3);
 * Datos de la tienda va en `store-details.ts`.
 *
 * - Tu marca, el kit básico de la tienda: el nombre que ve el cliente, el color de marca (cualquier
 *   color vale: los tonos legibles se calculan al mostrarlo, ADR 0162), el logo, la foto de
 *   portada y el nombre del link.
 * - Dirección web: se conservan hasta 3 direcciones anteriores (`current = false`) que siguen
 *   llevando a la nueva; al cambiar una cuarta vez se suelta la más antigua y la base la bloquea
 *   90 días antes de que otra tienda pueda tomarla.
 *
 * Lo ve todo el equipo (`store.view`, el color pinta su app); lo cambia quien tiene
 * `settings`. Cada cambio queda en el registro de la tienda con quién lo hizo.
 */

const link = z
  .string()
  .trim()
  .toLowerCase()
  .transform((name, ctx) => {
    const problem = linkNameProblem(name)
    if (problem) ctx.addIssue({ code: "custom", message: problem })
    return name
  })

export const brandInput = z.object({
  publicName: z
    .string()
    .trim()
    .max(80, "Máximo 80 caracteres")
    .transform((name) => name || null),
  brandColor: z
    .string()
    .trim()
    .toLowerCase()
    .transform((color) => (color === "" ? null : color.startsWith("#") ? color : `#${color}`))
    .refine((color) => color === null || /^#[0-9a-f]{6}$/.test(color), {
      message: "El código del color tiene 6 cifras, como #BE185D",
    }),
  link: link.nullable(),
})

/** El logo o la portada: su versión (cambia al cambiarla) para que el navegador pida la nueva. */
function imageRef(row: { kind: StoreImageKind; updatedAt: Date } | undefined) {
  return row ? { version: row.updatedAt.getTime() } : null
}

async function brandIn(tx: Db, storeId: string) {
  const [row] = await tx
    .select({ name: store.name, publicName: store.publicName, brandColor: store.brandColor })
    .from(store)
    .where(eq(store.id, storeId))
  if (!row) throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda en tu cuenta")
  const images = await tx
    .select({ kind: storeImage.kind, updatedAt: storeImage.updatedAt })
    .from(storeImage)
    .where(eq(storeImage.storeId, storeId))
  const links = await tx
    .select({
      name: storeLink.name,
      current: storeLink.current,
      replacedAt: storeLink.replacedAt,
      createdAt: storeLink.createdAt,
    })
    .from(storeLink)
    .where(eq(storeLink.storeId, storeId))
    .orderBy(asc(storeLink.replacedAt), asc(storeLink.createdAt), asc(storeLink.name))
  const current = links.find((item) => item.current)
  const previousLinks = links.filter((item) => !item.current).map((item) => item.name)
  return {
    storeName: row.name,
    publicName: row.publicName,
    brandColor: row.brandColor,
    link: current?.name ?? null,
    /** Direcciones anteriores activas (de la más antigua a la más reciente; como mucho 3). */
    previousLinks,
    logo: imageRef(images.find((image) => image.kind === "logo")),
    cover: imageRef(images.find((image) => image.kind === "cover")),
  }
}

export async function storeBrand(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "store.view", (tx) => brandIn(tx, storeId))
}

export function imageKindOf(kind: string): StoreImageKind {
  const found = STORE_IMAGE_KINDS.find((known) => known === kind)
  if (!found) throw new StoreError(404, "NOT_FOUND", "Esa imagen no está")
  return found
}

const IMAGE_NAMES: Record<StoreImageKind, string> = {
  logo: "El logo",
  cover: "La foto de portada",
}

/** Lo que cambia de una imagen al guardar: una nueva (su contenido) o quitarla. */
export type ImageChange = Uint8Array | "quitar"

/** Mira una imagen por su contenido antes de abrir la transacción: tamaño y tipo. */
function checkedImage(kind: StoreImageKind, bytes: Uint8Array) {
  const problem = (code: string, message: string) =>
    new StoreError(400, code, message, { [kind]: message })
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES)
    throw problem(
      "PHOTO_TOO_LARGE",
      `${IMAGE_NAMES[kind]} pesa demasiado. Prueba con una más chica.`,
    )
  const contentType = imageType(bytes)
  if (!contentType) throw problem("PHOTO_TYPE", "Sube una imagen en JPG, PNG o WebP")
  return { contentType, bytes }
}

/**
 * «Guardar» de Tu marca (tablero 04 del lienzo «gestorIA · Configuración, de nuevo»): el nombre
 * que ve la clienta, el color, el nombre del link, el logo y la portada, todo de una vez. Si algo
 * no se puede (el link ya es de otra tienda), no se guarda nada: nunca queda un logo nuevo con el
 * link de antes. El nombre del link de antes se queda con la tienda: nadie más lo toma. Volver a
 * uno propio de antes lo vuelve a usar; uno de otra tienda, no (la base lo rechaza aunque no se
 * vea).
 */
export async function saveStoreBrand(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof brandInput>,
  images: Partial<Record<StoreImageKind, ImageChange>> = {},
  storage: Storage | null = null,
) {
  const checked = Object.entries(images).map(([kind, change]) => {
    const known = kind as StoreImageKind
    return [known, change === "quitar" ? null : checkedImage(known, change)] as const
  })
  // Una imagen nueva va al bucket de la tienda (ADR 0246): sin él no se sube (y la app lo dice).
  if (!storage && checked.some(([, image]) => image)) throw new MediaOff()
  const uploaded: string[] = []
  try {
    return await brandSaveIn(appDb, person, storeId, input, checked, storage, uploaded)
  } catch (error) {
    // Lo que alcanzó a subirse no queda sin dueño.
    for (const key of uploaded) await storage?.remove(key).catch(() => undefined)
    throw error
  }
}

async function brandSaveIn(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof brandInput>,
  checked: (readonly [StoreImageKind, ReturnType<typeof checkedImage> | null])[],
  storage: Storage | null,
  uploaded: string[],
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const before = await brandIn(tx, storeId)
    const changes: Record<string, unknown> = {}
    if (before.publicName !== input.publicName || before.brandColor !== input.brandColor) {
      await tx
        .update(store)
        .set({ publicName: input.publicName, brandColor: input.brandColor })
        .where(eq(store.id, storeId))
      if (before.publicName !== input.publicName)
        changes.publicName = { before: before.publicName, after: input.publicName }
      if (before.brandColor !== input.brandColor)
        changes.brandColor = { before: before.brandColor, after: input.brandColor }
    }
    // Un link puesto no se quita: se cambia por otro. Se guardan las 3 direcciones anteriores; al
    // cambiar una cuarta vez se suelta la más antigua y la base la bloquea 90 días (decisión 3).
    if (input.link && input.link !== before.link) {
      await tx
        .select({ name: storeLink.name })
        .from(storeLink)
        .where(eq(storeLink.storeId, storeId))
        .for("update")
      const changedAt = new Date()
      await tx
        .update(storeLink)
        .set({ current: false, replacedAt: changedAt })
        .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
      const [own] = await tx
        .update(storeLink)
        .set({ current: true, replacedAt: null })
        .where(and(eq(storeLink.storeId, storeId), eq(storeLink.name, input.link)))
        .returning({ name: storeLink.name })
      if (!own)
        await tx.insert(storeLink).values({
          name: input.link,
          storeId,
          current: true,
          replacedAt: null,
          createdBy: person.userId,
        })
      const previous = await tx
        .select({ name: storeLink.name })
        .from(storeLink)
        .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, false)))
        .orderBy(asc(storeLink.replacedAt), asc(storeLink.createdAt), asc(storeLink.name))
      const excess = previous.length - MAX_PREVIOUS_LINKS
      const released = excess > 0 ? previous.slice(0, excess).map((row) => row.name) : []
      if (released.length > 0) {
        await tx
          .delete(storeLink)
          .where(and(eq(storeLink.storeId, storeId), inArray(storeLink.name, released)))
      }
      changes.link = {
        before: before.link,
        after: input.link,
        ...(released.length > 0 ? { released } : {}),
      }
    }
    for (const [kind, image] of checked) {
      if (image) {
        // Recién aquí, con el permiso mirado: la clave es nueva y la de antes la anota la base.
        const key = brandImageKey(storeId, kind === "cover" ? "cover" : "logo", crypto.randomUUID())
        await storage!.put(key, image.bytes, image.contentType)
        uploaded.push(key)
        const values = {
          contentType: image.contentType,
          content: null,
          objectKey: key,
          updatedBy: person.userId,
          updatedAt: sql`clock_timestamp()`,
        }
        await tx
          .insert(storeImage)
          .values({ storeId, kind, ...values })
          .onConflictDoUpdate({ target: [storeImage.storeId, storeImage.kind], set: values })
        changes[kind] = "changed"
      } else {
        const removed = await tx
          .delete(storeImage)
          .where(and(eq(storeImage.storeId, storeId), eq(storeImage.kind, kind)))
          .returning({ kind: storeImage.kind })
        if (removed.length > 0) changes[kind] = "removed"
      }
    }
    if (Object.keys(changes).length > 0)
      await tx.insert(storeEvent).values({
        storeId,
        actorUserId: person.userId,
        action: "settings.brand",
        subject: "Tu marca",
        detail: changes,
      })
    return brandIn(tx, storeId)
  })
}

/** Cuántos nombres libres se prueban para sugerir uno (la función de la base mira hasta 10). */
const SUGGESTION_TRIES = 6

/** Otros nombres para sugerir cuando el pedido ya es de otra tienda: «calzadosrosa-lima». */
function linkSuggestions(name: string, timeZone: string, country: string | null): string[] {
  const city = (timeZone.split("/").at(-1) ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-")
  const tails = [city, "tienda", "oficial", country?.toLowerCase() ?? "", "store", "1"]
  return tails
    .filter(Boolean)
    .map((tail) => `${name.slice(0, LINK_NAME_MAX - tail.length - 1)}-${tail}`)
    .filter((candidate) => linkNameProblem(candidate) === null)
    .slice(0, SUGGESTION_TRIES)
}

export type LinkCheck =
  | { name: string; state: "available" | "owned" | "current" }
  | { name: string; state: "invalid"; message: string }
  | { name: string; state: "taken"; message: string; suggestion: string | null }

/**
 * Comprueba si un nombre (y sus sugerencias) están ocupados por otra tienda o bloqueados tras
 * soltarse. `store_link_taken` nunca revela a qué tienda pertenece ni si está en bloqueo de 90 días.
 */
async function checkTakenIn(
  tx: Db,
  name: string,
  timeZone: string,
  country: string | null,
): Promise<LinkCheck> {
  const candidates = [name, ...linkSuggestions(name, timeZone, country)]
  const [row] = (await tx.execute(
    sql`select store_link_taken(array[${sql.join(
      candidates.map((candidate) => sql`${candidate}`),
      sql`, `,
    )}]::text[]) as taken`,
  )) as unknown as Array<{ taken: string[] }>
  const taken = new Set(row?.taken ?? [])
  if (!taken.has(name)) return { name, state: "available" }
  return {
    name,
    state: "taken",
    message: "Ya la usa otra tienda.",
    suggestion: candidates.slice(1).find((candidate) => !taken.has(candidate)) ?? null,
  }
}

/**
 * Lo que la pantalla dice del nombre del link mientras se escribe en Tu marca: si vale, si es el
 * vigente, si es uno propio de antes, si está libre o si ya es de otra tienda, con un nombre libre
 * parecido. De otras tiendas solo se sabe si tienen el nombre (`store_link_taken`), nunca cuál.
 */
export async function checkLinkName(appDb: Db, person: Person, storeId: string, raw: string) {
  const name = raw.trim().toLowerCase()
  return inStore(appDb, person, storeId, "settings", async (tx): Promise<LinkCheck> => {
    const problem = linkNameProblem(name)
    if (problem) return { name, state: "invalid", message: problem }
    const [own] = await tx
      .select({ current: storeLink.current })
      .from(storeLink)
      .where(and(eq(storeLink.storeId, storeId), eq(storeLink.name, name)))
    if (own) return { name, state: own.current ? "current" : "owned" }
    const [shop] = await tx
      .select({ timeZone: store.timeZone, country: store.country })
      .from(store)
      .where(eq(store.id, storeId))
    return checkTakenIn(tx, name, shop?.timeZone ?? "", shop?.country ?? null)
  })
}

/**
 * Comprueba si una dirección web está libre antes de que la tienda exista (alta «Crear tu tienda»,
 * paso 2). Requiere sesión (`withPerson`, sin `storeId`) y usa `store_link_taken`, que nunca
 * revela datos de otras tiendas ni distingue entre en uso, anterior o en bloqueo de 90 días.
 */
export async function checkAvailableLinkName(
  appDb: Db,
  person: Person,
  raw: string,
  country: string | null = "PE",
): Promise<LinkCheck> {
  const name = raw.trim().toLowerCase()
  const problem = linkNameProblem(name)
  if (problem) return { name, state: "invalid", message: problem }
  return withPerson(appDb, person, (tx) =>
    checkTakenIn(tx, name, DEFAULT_TIME_ZONE, country ?? "PE"),
  )
}

/** El logo o la portada, para quien ve la tienda: de su bucket o, si no se mudó, de la base. */
export async function storeImageContent(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  storeId: string,
  kind: StoreImageKind,
) {
  const row = await inStore(appDb, person, storeId, "store.view", async (tx) => {
    const [found] = await tx
      .select({
        contentType: storeImage.contentType,
        content: storeImage.content,
        objectKey: storeImage.objectKey,
      })
      .from(storeImage)
      .where(and(eq(storeImage.storeId, storeId), eq(storeImage.kind, kind)))
    return found
  })
  const content = row ? await storedBytes(storage, { ...row, bytes: row.content }) : null
  if (!row || !content) throw new StoreError(404, "NOT_FOUND", `${IMAGE_NAMES[kind]} ya no está`)
  return { contentType: row.contentType, content }
}
