import { createHash } from "node:crypto"
import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { type Bucket, bucketOf } from "./keys.js"

/**
 * Dónde se guardan los archivos de gestorIA (ADR 0236 y 0246): dos buckets privados con la API de
 * S3 (RustFS en local, R2 en producción), uno con lo de la tienda y otro con lo de las clientas.
 * Qué va en cuál y con qué clave lo dice `keys.ts`. El resto de gestorIA solo ve esta interfaz:
 * no sabe del proveedor ni del SDK. Nadie lee un bucket directo: el servidor mira el permiso y
 * recién entonces da un enlace firmado que vence en minutos o sirve el archivo él mismo.
 *
 * Cada `Storage` es de un solo bucket y no acepta una clave del otro: lo de una clienta nunca cae
 * en el bucket que firma la vitrina, ni al revés.
 *
 * Es propio de gestorIA y no el de las clínicas (`packages/services/src/storage.ts`): gestorIA no
 * importa nada de ellas (ADR 0203) y lo común de los dos es solo el SDK.
 */
export interface Storage {
  /** Guarda un archivo en su clave, con su tipo. */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>
  /** El contenido de un archivo; null si no está. */
  get(key: string): Promise<Uint8Array | null>
  exists?(key: string): Promise<boolean>
  /**
   * Un enlace de lectura que vence en `ttlSeconds`: lo usan la app, la vitrina y Sofi. Lo da
   * solo quien ya miró el permiso.
   */
  signedUrl(key: string, ttlSeconds: number): Promise<string>
  /**
   * Borra un archivo y todo lo que está bajo su carpeta (la foto con sus copias, la carpeta de una
   * clienta). Nunca toca la de al lado (`f2` no borra `f22`).
   */
  remove(key: string): Promise<void>
}

/** Los dos buckets; null cuando no hay `GESTORIA_S3_*` (no se sube nada y la app lo dice). */
export interface Buckets {
  store: Storage
  attachments: Storage
}

/** La huella SHA-256 de un archivo (32 bytes): la misma imagen da la misma huella. */
export function sha256Of(bytes: Uint8Array): Buffer {
  return createHash("sha256").update(bytes).digest()
}

/** El contenido de un archivo: de su clave en el bucket o, si todavía no se mudó, de la base. */
export async function storedBytes(
  files: Storage | null | undefined,
  row: { objectKey: string | null; bytes: Buffer | Uint8Array | null },
): Promise<Uint8Array | null> {
  if (row.bytes) return new Uint8Array(row.bytes)
  if (!row.objectKey || !files) return null
  return files.get(row.objectKey)
}

export interface S3Config {
  endpoint: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  /** El bucket de la tienda (`gestoria`). */
  bucket: string
  /** El bucket de las clientas (`gestoria-attachments`). */
  attachmentsBucket: string
}

class WrongBucket extends Error {
  constructor(bucket: Bucket, key: string) {
    super(`gestoria: la clave ${key} no va en el bucket ${bucket}`)
  }
}

/** Un `Storage` que rechaza lo que no es de su bucket, antes de llegar al proveedor. */
function only(bucket: Bucket, inner: Storage): Storage {
  const check = (key: string) => {
    if (bucketOf(key) !== bucket) throw new WrongBucket(bucket, key)
  }
  return {
    async exists(key) {
      check(key)
      return inner.exists ? inner.exists(key) : Boolean(await inner.get(key))
    },
    async put(key, bytes, type) {
      check(key)
      return inner.put(key, bytes, type)
    },
    async get(key) {
      check(key)
      return inner.get(key)
    },
    async signedUrl(key, ttl) {
      check(key)
      return inner.signedUrl(key, ttl)
    },
    async remove(key) {
      check(key)
      return inner.remove(key)
    },
  }
}

function s3Bucket(client: S3Client, Bucket: string): Storage & { ensure(): Promise<void> } {
  return {
    async exists(key) {
      try {
        await client.send(new HeadObjectCommand({ Bucket, Key: key }))
        return true
      } catch (error) {
        if (
          (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404
        )
          return false
        throw error
      }
    },
    async put(key, bytes, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
          // Una clave nunca cambia de contenido: otra foto es otra clave.
          CacheControl: "private, max-age=31536000, immutable",
        }),
      )
    },
    async get(key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket, Key: key }))
        return out.Body ? new Uint8Array(await out.Body.transformToByteArray()) : null
      } catch (error) {
        if ((error as { name?: string }).name === "NoSuchKey") return null
        throw error
      }
    },
    signedUrl(key, ttlSeconds) {
      return getSignedUrl(client, new GetObjectCommand({ Bucket, Key: key }), {
        expiresIn: ttlSeconds,
      })
    },
    async remove(key) {
      const base = key.endsWith("/") ? key.slice(0, -1) : key
      let token: string | undefined
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket, Prefix: base, ContinuationToken: token }),
        )
        const keys = (page.Contents ?? []).flatMap((o) =>
          o.Key && (o.Key === base || o.Key.startsWith(`${base}/`)) ? [{ Key: o.Key }] : [],
        )
        if (keys.length > 0) {
          const out = await client.send(
            new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys } }),
          )
          // S3 responde 200 aunque alguno no se borre: lo dice en `Errors`.
          if (out.Errors?.length)
            throw new Error(
              `no se borraron ${out.Errors.length} archivo(s): ${out.Errors[0]?.Code ?? "?"}`,
            )
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined
      } while (token)
    },
    /** Solo en desarrollo y en las pruebas: en producción el bucket lo crea el equipo, privado. */
    async ensure() {
      try {
        await client.send(new HeadBucketCommand({ Bucket }))
      } catch {
        await client.send(new CreateBucketCommand({ Bucket }))
      }
    },
  }
}

/** Los dos buckets con un mismo cliente de S3 (el mismo token de R2 abre los dos). */
export function createS3Buckets(config: S3Config): Buckets & { ensureBuckets(): Promise<void> } {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // RustFS y R2 aceptan la ruta con el bucket; así no hace falta un dominio por bucket.
    forcePathStyle: true,
  })
  const store = s3Bucket(client, config.bucket)
  const attachments = s3Bucket(client, config.attachmentsBucket)
  return {
    store: only("store", store),
    attachments: only("attachments", attachments),
    async ensureBuckets() {
      await store.ensure()
      await attachments.ensure()
    },
  }
}

/** Los buckets de las variables (`GESTORIA_S3_*`); null si falta el endpoint o el token. */
export function bucketsFromEnv(env: {
  GESTORIA_S3_ENDPOINT?: string
  GESTORIA_S3_REGION?: string
  GESTORIA_S3_ACCESS_KEY?: string
  GESTORIA_S3_SECRET_KEY?: string
  GESTORIA_S3_BUCKET?: string
  GESTORIA_S3_ATTACHMENTS_BUCKET?: string
}) {
  if (!env.GESTORIA_S3_ENDPOINT || !env.GESTORIA_S3_ACCESS_KEY || !env.GESTORIA_S3_SECRET_KEY)
    return null
  return createS3Buckets({
    endpoint: env.GESTORIA_S3_ENDPOINT,
    region: env.GESTORIA_S3_REGION || "auto",
    accessKeyId: env.GESTORIA_S3_ACCESS_KEY,
    secretAccessKey: env.GESTORIA_S3_SECRET_KEY,
    bucket: env.GESTORIA_S3_BUCKET || "gestoria",
    attachmentsBucket: env.GESTORIA_S3_ATTACHMENTS_BUCKET || "gestoria-attachments",
  })
}

export type MemoryStorage = Storage & {
  files: Map<string, { bytes: Uint8Array; type: string }>
}

function memoryBucket(name: string): MemoryStorage {
  const files = new Map<string, { bytes: Uint8Array; type: string }>()
  return {
    files,
    async put(key, bytes, type) {
      files.set(key, { bytes, type })
    },
    async get(key) {
      return files.get(key)?.bytes ?? null
    },
    async signedUrl(key, ttlSeconds) {
      return `memoria://${name}/${key}?expires=${ttlSeconds}`
    },
    async remove(key) {
      const base = key.endsWith("/") ? key.slice(0, -1) : key
      for (const one of [...files.keys()])
        if (one === base || one.startsWith(`${base}/`)) files.delete(one)
    },
  }
}

/**
 * El bucket de la tienda en memoria, solo para las pruebas: nunca se usa al correr el servidor.
 * Sus enlaces no abren nada; dicen qué bucket y qué clave firmarían y hasta cuándo.
 */
export function memoryStorage(): MemoryStorage {
  const inner = memoryBucket("gestoria")
  return { ...only("store", inner), files: inner.files }
}

/** Los dos buckets en memoria, solo para las pruebas. */
export function memoryBuckets(): { store: MemoryStorage; attachments: MemoryStorage } {
  const attachments = memoryBucket("gestoria-attachments")
  return {
    store: memoryStorage(),
    attachments: { ...only("attachments", attachments), files: attachments.files },
  }
}
