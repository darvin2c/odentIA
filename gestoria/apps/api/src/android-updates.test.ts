import { createHash, generateKeyPairSync, verify } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  assetKey,
  buildUpdate,
  currentKey,
  updateAsset,
  updateFor,
  uploadUpdate,
} from "./android-updates.js"
import { memoryStorage } from "./files.js"

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
const RUNTIME = "56c1d0db9eaa0e9abdaf38fabd5264415d03daa8"
const files: Record<string, Uint8Array> = {
  "_expo/static/js/android/index-1.hbc": new TextEncoder().encode("bundle"),
  "assets/abc": new Uint8Array([1, 2, 3]),
}
const metadata = {
  version: 0,
  bundler: "metro",
  fileMetadata: {
    android: {
      bundle: "_expo/static/js/android/index-1.hbc",
      assets: [{ path: "assets/abc", ext: "png" }],
    },
  },
}
const headers = { protocol: "1", platform: "android", runtime: RUNTIME }

function build(runtimeVersion = RUNTIME) {
  return buildUpdate({
    metadata,
    read: (path) => files[path]!,
    runtimeVersion,
    origin: "https://servidor.gestoria24.com",
    privateKey: pem,
  })
}

/** Lo que haría el celular: separar la parte del manifiesto y su firma. */
function manifestPart(body: string, boundary: string) {
  const part = body.split(`--${boundary}`).find((p) => p.includes('name="manifest"'))!
  const [head, ...rest] = part.replace(/^\r\n/, "").split("\r\n\r\n")
  const signature = /expo-signature: sig="([^"]+)", keyid="main"/.exec(head!)![1]!
  return { manifest: rest.join("\r\n\r\n").replace(/\r\n$/, ""), signature }
}

describe("actualizaciones por aire de Reparto", () => {
  it("sirve el manifiesto firmado tal cual, con la huella de cada archivo", async () => {
    const bucket = memoryStorage()
    const update = build()
    await uploadUpdate(bucket, update)
    const reply = await updateFor(bucket, headers)
    if (reply.status !== 200) throw new Error("sin actualización")
    const { manifest, signature } = manifestPart(reply.body, reply.boundary)
    expect(manifest).toBe(update.published.manifest)
    expect(
      verify("sha256", Buffer.from(manifest), publicKey, Buffer.from(signature, "base64")),
    ).toBe(true)
    const parsed = JSON.parse(manifest)
    expect(parsed.runtimeVersion).toBe(RUNTIME)
    const bundleHash = createHash("sha256")
      .update(files["_expo/static/js/android/index-1.hbc"]!)
      .digest()
    expect(parsed.launchAsset.hash).toBe(bundleHash.toString("base64url"))
    expect(parsed.launchAsset.url).toBe(
      `https://servidor.gestoria24.com/api/courier/updates/assets/${bundleHash.toString("hex")}`,
    )
    expect(parsed.assets[0]).toMatchObject({ fileExtension: ".png", contentType: "image/png" })
    expect(await updateAsset(bucket, bundleHash.toString("hex"))).toEqual(
      files["_expo/static/js/android/index-1.hbc"],
    )
  })

  it("no manda nada a otra base nativa, ni a quien ya la tiene", async () => {
    const bucket = memoryStorage()
    const update = build()
    await uploadUpdate(bucket, update)
    expect(await updateFor(bucket, { ...headers, runtime: "otra-base" })).toEqual({ status: 204 })
    expect(
      await updateFor(bucket, { ...headers, current: update.published.id.toUpperCase() }),
    ).toEqual({ status: 204 })
    expect(await updateFor(null, headers)).toEqual({ status: 204 })
    // Un puntero subido en la carpeta de otra base no se sirve.
    await bucket.put(
      currentKey("otra-base"),
      await bucket.get(currentKey(RUNTIME)).then((b) => b!),
      "application/json",
    )
    expect(await updateFor(bucket, { ...headers, runtime: "otra-base" })).toEqual({ status: 204 })
  })

  it("rechaza pedidos sin protocolo, de otra plataforma o con una base sin forma", async () => {
    const bucket = memoryStorage()
    expect((await updateFor(bucket, { ...headers, protocol: "0" })).status).toBe(400)
    expect((await updateFor(bucket, { ...headers, platform: "ios" })).status).toBe(400)
    for (const runtime of ["../current", "a/b", "", "x".repeat(65)])
      expect((await updateFor(bucket, { ...headers, runtime })).status).toBe(400)
  })

  it("los archivos solo salen de su carpeta y por una huella con forma", async () => {
    const bucket = memoryStorage()
    await bucket.put("releases/android/current.json", new Uint8Array([1]), "application/json")
    for (const hash of ["../current.json", "A".repeat(64), "a".repeat(63), "%2e%2e"])
      expect(await updateAsset(bucket, hash)).toBeNull()
    expect(assetKey("a".repeat(64))).toBe(`releases/android/updates/assets/${"a".repeat(64)}`)
  })

  it("no publica con una base o un origen sin forma", () => {
    expect(() => build("../x")).toThrow()
    expect(() =>
      buildUpdate({
        metadata,
        read: (p) => files[p]!,
        runtimeVersion: RUNTIME,
        origin: "https://x.com/api",
        privateKey: pem,
      }),
    ).toThrow()
  })
})

it("un puntero dañado no tumba la apertura de los celulares", async () => {
  const bucket = memoryStorage()
  await bucket.put(currentKey(RUNTIME), new TextEncoder().encode("{roto"), "application/json")
  expect(await updateFor(bucket, headers)).toEqual({ status: 204 })
})
