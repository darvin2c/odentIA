/**
 * El almacenamiento de gestorIA contra un S3 de verdad (ADR 0236 y 0246): RustFS, el mismo de
 * desarrollo de las clínicas, en un contenedor propio que se borra al terminar. Guarda, lee, firma
 * un enlace que se abre por HTTP (y que vence), borra una carpeta entera sin tocar la de al lado y
 * nunca guarda en un bucket lo que es del otro.
 */
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createS3Buckets } from "./archivos.js"
import { customerFolder, messageAttachmentKey, photoFile, productPhotoFolder } from "./claves.js"

let container: StartedTestContainer
let buckets: ReturnType<typeof createS3Buckets>

const store = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2401"
const photo = (id: string, file: "original" | "storefront" = "original") =>
  photoFile(productPhotoFolder(store, "p1", id), file)

beforeAll(async () => {
  container = await new GenericContainer("docker.io/rustfs/rustfs:1.0.1")
    .withEnvironment({ RUSTFS_ACCESS_KEY: "gestoria", RUSTFS_SECRET_KEY: "gestoria-prueba" })
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp("/health", 9000).forStatusCode(200))
    .start()
  buckets = createS3Buckets({
    endpoint: `http://${container.getHost()}:${container.getMappedPort(9000)}`,
    region: "us-east-1",
    accessKeyId: "gestoria",
    secretAccessKey: "gestoria-prueba",
    bucket: "gestoria-prueba",
    attachmentsBucket: "gestoria-attachments-prueba",
  })
  await buckets.ensureBuckets()
})

afterAll(async () => {
  await container?.stop()
})

describe("los buckets privados de gestorIA", () => {
  it("guarda y lee; lo que no está es null", async () => {
    await buckets.store.put(photo("f1"), new Uint8Array([1, 2, 3]), "image/jpeg")
    expect(await buckets.store.get(photo("f1"))).toEqual(new Uint8Array([1, 2, 3]))
    expect(await buckets.store.get(photo("no-esta"))).toBeNull()
  })

  it("nadie lo lee sin enlace firmado, y el enlace vence", async () => {
    const key = photo("f1", "storefront")
    await buckets.store.put(key, new TextEncoder().encode("foto"), "image/webp")
    const url = await buckets.store.signedUrl(key, 60)
    const ok = await fetch(url)
    expect(ok.status).toBe(200)
    expect(ok.headers.get("content-type")).toBe("image/webp")
    expect(await ok.text()).toBe("foto")
    const bare = await fetch(url.split("?")[0]!)
    expect(bare.status).toBe(403)
    const short = await buckets.store.signedUrl(key, 1)
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    expect((await fetch(short)).status).toBe(403)
  })

  it("borra una carpeta entera y deja la de al lado", async () => {
    await buckets.store.put(photo("f2"), new Uint8Array([9]), "image/png")
    await buckets.store.put(photo("f22"), new Uint8Array([8]), "image/png")
    await buckets.store.remove(productPhotoFolder(store, "p1", "f2"))
    expect(await buckets.store.get(photo("f2"))).toBeNull()
    expect(await buckets.store.get(photo("f22"))).toEqual(new Uint8Array([8]))
  })

  it("lo de una clienta va solo a su bucket, y borrarla es borrar su carpeta", async () => {
    const customer = "0b6f6f8e-1c1a-4c63-8a0d-1f3f1c0e9a11"
    const key = messageAttachmentKey(store, { customerId: customer }, "m1", "a1")
    await buckets.attachments.put(key, new Uint8Array([7]), "image/jpeg")
    expect(await buckets.attachments.get(key)).toEqual(new Uint8Array([7]))
    // El bucket de la tienda (el que firma la vitrina) no lo guarda, ni lo lee, ni lo firma.
    await expect(buckets.store.put(key, new Uint8Array([7]), "image/jpeg")).rejects.toThrow(
      /no va en el bucket store/,
    )
    await expect(buckets.store.signedUrl(key, 60)).rejects.toThrow(/no va en el bucket store/)
    // Y al revés: una foto del catálogo no cae en el de las clientas.
    await expect(
      buckets.attachments.put(photo("f3"), new Uint8Array([1]), "image/png"),
    ).rejects.toThrow(/no va en el bucket attachments/)
    await buckets.attachments.remove(customerFolder(store, customer))
    expect(await buckets.attachments.get(key)).toBeNull()
  })
})
