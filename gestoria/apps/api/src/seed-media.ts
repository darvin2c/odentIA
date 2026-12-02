import { readFile } from "node:fs/promises"
import {
  bulkLoad,
  bulkLoadItem,
  bulkLoadPhoto,
  type Db,
  product,
  productColor,
  productVideo,
} from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import sharp from "sharp"
import { moveStoredFiles } from "./bucket-move.js"
import { bucketsFromEnv, type Storage } from "./files.js"
import { importPhotoFolder, productVideoFolder, videoFile } from "./keys.js"
import { storePhoto } from "./media.js"
import { checkVideo } from "./video.js"

/**
 * Los buckets de la demo (ADR 0246), creados si faltan (RustFS de desarrollo); null sin
 * `GESTORIA_S3_*`. Solo en desarrollo y en las pruebas de recorrido: en producción los crea el
 * equipo, privados.
 */
export async function demoBuckets() {
  const buckets = bucketsFromEnv({
    ...process.env,
    GESTORIA_S3_REGION: process.env.GESTORIA_S3_REGION || "us-east-1",
  })
  if (buckets) await buckets.ensureBuckets()
  return buckets
}

/**
 * Los archivos de Calzados Rosa en sus buckets (ADR 0236 y 0246): pasa a su bucket y su clave lo
 * que la semilla dejó en la base (las fotos del catálogo, el logo, la portada y los QR, como en
 * producción, con `moveStoredFiles`) y le suma a la zapatilla negra un video corto, «Puesta,
 * caminando», listo para WhatsApp (H.264 Main sin cuadros B, AAC, el índice al principio). Solo en
 * desarrollo: sin `GESTORIA_S3_*` no hace nada.
 */
export async function seedDemoMedia(ownerDb: Db, storeId: string): Promise<string> {
  const buckets = await demoBuckets()
  if (!buckets) return "sin GESTORIA_S3_*: las fotos quedan en la base y no hay video"
  const storage = buckets.store
  let moved = 0
  for (;;) {
    const run = await moveStoredFiles(ownerDb, buckets)
    moved += run.moved
    if (!run.more) break
  }

  const [zapatilla] = await ownerDb
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.storeId, storeId), eq(product.name, "Zapatilla urbana")))
  if (!zapatilla) return `${moved} archivo(s) al almacenamiento; falta la zapatilla para el video`
  await seedDemoLoad(ownerDb, storage, storeId)
  await seedDraft(ownerDb, storage, storeId)
  const [black] = await ownerDb
    .select({ id: productColor.id })
    .from(productColor)
    .where(and(eq(productColor.productId, zapatilla.id), eq(productColor.value, "negra")))
  const [has] = await ownerDb
    .select({ id: productVideo.id })
    .from(productVideo)
    .where(eq(productVideo.productId, zapatilla.id))
  if (has) return `${moved} archivo(s) al almacenamiento; el video ya estaba`

  const video = new Uint8Array(
    await readFile(new URL("../seed/footwear-video.mp4", import.meta.url)),
  )
  const checked = checkVideo(video)
  if (!checked.ok) throw new Error(`semilla: el video de ejemplo no sirve (${checked.message})`)
  // El póster es la foto de la negra: lo que se ve antes de darle play.
  const poster = await sharp(await readFile(new URL("./seed-photos/black-1.jpg", import.meta.url)))
    .resize({ width: 480, height: 480, fit: "cover" })
    .jpeg({ quality: 80 })
    .toBuffer()
  const id = crypto.randomUUID()
  const folder = productVideoFolder(storeId, zapatilla.id, id)
  await storage.put(videoFile(folder, "original"), video, "video/mp4")
  await storage.put(videoFile(folder, "poster"), new Uint8Array(poster), "image/jpeg")
  await ownerDb.insert(productVideo).values({
    id,
    storeId,
    productId: zapatilla.id,
    colorId: black?.id ?? null,
    label: "Puesta, caminando",
    objectKey: folder,
    sizeBytes: video.length,
    durationMs: checked.facts.durationMs,
    width: checked.facts.width,
    height: checked.facts.height,
    createdBy: "semilla-rosa",
  })
  return `${moved} archivo(s) al almacenamiento y el video de la zapatilla negra`
}

/**
 * Otra carga abierta, la que empezó Mario y nadie tocó en 28 días: «Cargas abiertas» dice quién
 * empezó cada una, y esta se descarta sola en 2 días si no la terminan (decisión del dueño del
 * 28 nov). Un producto con su foto, sin precio.
 */
async function seedStaleLoad(ownerDb: Db, storage: Storage, storeId: string) {
  const [open] = await ownerDb
    .select({ id: bulkLoad.id })
    .from(bulkLoad)
    .where(
      and(
        eq(bulkLoad.storeId, storeId),
        eq(bulkLoad.state, "open"),
        eq(bulkLoad.createdBy, "semilla-mario"),
      ),
    )
  if (open) return
  const started = new Date(Date.now() - 34 * DAY_MS)
  const [load] = await ownerDb
    .insert(bulkLoad)
    .values({ storeId, createdBy: "semilla-mario", createdAt: started })
    .returning({ id: bulkLoad.id })
  const [botin] = await ownerDb
    .insert(bulkLoadItem)
    .values({ storeId, loadId: load!.id, name: "Botín de gamuza", category: "Botines" })
    .returning({ id: bulkLoadItem.id })
  const bytes = new Uint8Array(
    await sharp({
      create: { width: 800, height: 800, channels: 3, background: { r: 120, g: 84, b: 60 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer(),
  )
  const id = crypto.randomUUID()
  const folder = importPhotoFolder(storeId, load!.id, id)
  const stored = await storePhoto(storage, folder, bytes)
  await ownerDb.insert(bulkLoadPhoto).values({
    id,
    storeId,
    loadId: load!.id,
    itemId: botin!.id,
    fileName: "IMG_0398.jpg",
    objectKey: folder,
    ...stored,
    createdBy: "semilla-mario",
  })
  // La base la marca tocada al sumarle la foto: se deja como la tocó Mario hace 28 días.
  await ownerDb
    .update(bulkLoad)
    .set({ touchedAt: new Date(Date.now() - 28 * DAY_MS) })
    .where(eq(bulkLoad.id, load!.id))
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Un borrador de «Nuevo producto» (tablero 03): una carga abierta de un solo producto que se dejó
 * a medias ayer, con su foto, su nombre, su descripción con formato y sus tallas. Sale en
 * Catálogo con «Seguir»; no es del catálogo, así que ni la vitrina ni Sofi lo ven.
 */
async function seedDraft(ownerDb: Db, storage: Storage, storeId: string) {
  const [open] = await ownerDb
    .select({ id: bulkLoadItem.id })
    .from(bulkLoadItem)
    .innerJoin(bulkLoad, eq(bulkLoad.id, bulkLoadItem.loadId))
    .where(
      and(
        eq(bulkLoad.storeId, storeId),
        eq(bulkLoad.state, "open"),
        eq(bulkLoadItem.name, "Zapatilla de lona negra"),
      ),
    )
  if (open) return
  const [load] = await ownerDb
    .insert(bulkLoad)
    .values({ storeId, createdBy: "semilla-lucia" })
    .returning({ id: bulkLoad.id })
  const sizes = ["38", "39", "40"]
  const [item] = await ownerDb
    .insert(bulkLoadItem)
    .values({
      storeId,
      loadId: load!.id,
      name: "Zapatilla de lona negra",
      category: "Zapatillas",
      description:
        "**Para la que camina todo el día.**\nSales temprano y vuelves tarde: esta zapatilla va con el jean y con el vestido.\n\n- En negro o en blanco\n- Planta de goma\n_Escríbenos tu talla y te la separamos hoy._",
      listPriceCents: 12900,
      options: [
        { name: "Color", values: ["negra", "blanca"] },
        { name: "Talla", values: sizes },
      ],
      variants: ["negra", "blanca"].flatMap((color) =>
        sizes.map((size) => ({ values: [color, size], stock: 0 })),
      ),
    })
    .returning({ id: bulkLoadItem.id })
  const bytes = new Uint8Array(
    await readFile(new URL("./seed-photos/black-1.jpg", import.meta.url)),
  )
  const id = crypto.randomUUID()
  const folder = importPhotoFolder(storeId, load!.id, id)
  const stored = await storePhoto(storage, folder, bytes)
  await ownerDb.insert(bulkLoadPhoto).values({
    id,
    storeId,
    loadId: load!.id,
    itemId: item!.id,
    fileName: "IMG_0431.jpg",
    objectKey: folder,
    ...stored,
    createdBy: "semilla-lucia",
  })
  // La base la marca tocada al sumarle la foto: se deja como la tocó ayer.
  await ownerDb
    .update(bulkLoad)
    .set({ touchedAt: new Date(Date.now() - DAY_MS) })
    .where(eq(bulkLoad.id, load!.id))
}

/**
 * Una carga de ejemplo abierta (tablero 7): tres fotos, una zapatilla lista para revisar con su
 * precio y sus tallas, un mocasín con una duda y una foto sin producto. Nada pasa al catálogo
 * hasta «Crear».
 */
async function seedDemoLoad(ownerDb: Db, storage: Storage, storeId: string) {
  await seedStaleLoad(ownerDb, storage, storeId)
  const [open] = await ownerDb
    .select({ id: bulkLoad.id })
    .from(bulkLoad)
    .where(
      and(
        eq(bulkLoad.storeId, storeId),
        eq(bulkLoad.state, "open"),
        eq(bulkLoad.createdBy, "semilla-rosa"),
      ),
    )
  if (open) return
  const [load] = await ownerDb
    .insert(bulkLoad)
    .values({ storeId, createdBy: "semilla-rosa" })
    .returning({ id: bulkLoad.id })
  const [plataforma, mocasin] = await ownerDb
    .insert(bulkLoadItem)
    .values([
      {
        storeId,
        loadId: load!.id,
        position: 0,
        state: "ready",
        name: "Zapatilla plataforma",
        category: "Zapatillas",
        listPriceCents: 12900,
        options: [
          { name: "Color", values: ["rosada"] },
          { name: "Talla", values: ["36", "37", "38"] },
        ],
        variants: ["36", "37", "38"].map((size) => ({ values: ["rosada", size], stock: 2 })),
      },
      {
        storeId,
        loadId: load!.id,
        position: 1,
        name: "Mocasín azul",
        category: "Mocasines",
        doubt: "¿Es el mismo que el mocasín celeste?",
      },
    ])
    .returning({ id: bulkLoadItem.id })
  const photos: [string, [number, number, number], string | null][] = [
    ["IMG_0412.jpg", [251, 207, 232], plataforma!.id],
    ["IMG_0413.jpg", [147, 197, 253], mocasin!.id],
    ["IMG_0414.jpg", [231, 216, 196], null],
  ]
  for (const [position, [fileName, [r, g, b], itemId]] of photos.entries()) {
    const bytes = new Uint8Array(
      await sharp({ create: { width: 800, height: 800, channels: 3, background: { r, g, b } } })
        .jpeg({ quality: 80 })
        .toBuffer(),
    )
    const id = crypto.randomUUID()
    const folder = importPhotoFolder(storeId, load!.id, id)
    const stored = await storePhoto(storage, folder, bytes)
    await ownerDb.insert(bulkLoadPhoto).values({
      id,
      storeId,
      loadId: load!.id,
      itemId,
      position,
      fileName,
      objectKey: folder,
      ...stored,
      createdBy: "semilla-rosa",
    })
  }
}
