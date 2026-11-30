import { createHash, generateKeyPairSync, verify } from "node:crypto"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import {
  buildUpdate,
  isNewerVersion,
  pointerName,
  publishedVersion,
  type UpdateSource,
  updateFor,
  urlSource,
  writeUpdate,
} from "./android-updates.js"

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
const RUNTIME = "56c1d0db9eaa0e9abdaf38fabd5264415d03daa8"
const BUNDLE = "_expo/static/js/android/index-1.hbc"
const files: Record<string, Uint8Array> = {
  [BUNDLE]: new TextEncoder().encode("bundle"),
  "assets/abc": new Uint8Array([1, 2, 3]),
}
const metadata = {
  version: 0,
  bundler: "metro",
  fileMetadata: { android: { bundle: BUNDLE, assets: [{ path: "assets/abc", ext: "png" }] } },
}
const headers = { protocol: "1", platform: "android", runtime: RUNTIME }
const FILES = "https://github.com/x/y/releases/download/reparto-updates"
const read = (path: string) => files[path] ?? new Uint8Array()

function build(runtimeVersion = RUNTIME) {
  return buildUpdate({ metadata, read, runtimeVersion, filesBase: FILES, privateKey: pem })
}

/** La publicación de una carpeta, como la deja `writeUpdate`. */
function sourceOf(update: ReturnType<typeof build>): UpdateSource {
  const out = mkdtempSync(join(tmpdir(), "reparto-"))
  writeUpdate(update, out)
  return async (name) => {
    try {
      return new Uint8Array(readFileSync(join(out, name)))
    } catch {
      return null
    }
  }
}

/** Lo que haría el celular: separar la parte del manifiesto y su firma. */
function manifestPart(body: string, boundary: string) {
  const part = body.split(`--${boundary}`).find((p) => p.includes('name="manifest"')) ?? ""
  const [head = "", ...rest] = part.replace(/^\r\n/, "").split("\r\n\r\n")
  const signature = /expo-signature: sig="([^"]+)", keyid="main"/.exec(head)?.[1] ?? ""
  return { manifest: rest.join("\r\n\r\n").replace(/\r\n$/, ""), signature }
}

describe("actualizaciones por aire de Reparto", () => {
  it("lleva la versión que ve la gente y no deja repetirla ni bajarla", () => {
    const update = buildUpdate({
      metadata,
      read,
      runtimeVersion: RUNTIME,
      filesBase: FILES,
      privateKey: pem,
      courierVersion: "2.1.0",
    })
    const pointer = new TextEncoder().encode(JSON.stringify(update.published))
    expect(publishedVersion(pointer)).toBe("2.1.0")
    expect(publishedVersion(new TextEncoder().encode(JSON.stringify(build().published)))).toBeNull()
    expect(isNewerVersion("2.1.0", null)).toBe(true)
    expect(isNewerVersion("2.1.1", "2.1.0")).toBe(true)
    expect(isNewerVersion("2.10.0", "2.9.5")).toBe(true)
    expect(isNewerVersion("3.0.0", "2.9.5")).toBe(true)
    expect(isNewerVersion("2.1.0", "2.1.0")).toBe(false)
    expect(isNewerVersion("2.0.9", "2.1.0")).toBe(false)
    expect(() => isNewerVersion("2.1", null)).toThrow()
  })

  it("sirve el manifiesto firmado tal cual, con la huella de cada archivo", async () => {
    const update = build()
    const reply = await updateFor(sourceOf(update), headers)
    if (reply.status !== 200) throw new Error("sin actualización")
    const { manifest, signature } = manifestPart(reply.body, reply.boundary)
    expect(manifest).toBe(update.published.manifest)
    expect(
      verify("sha256", Buffer.from(manifest), publicKey, Buffer.from(signature, "base64")),
    ).toBe(true)
    const parsed = JSON.parse(manifest)
    expect(parsed.runtimeVersion).toBe(RUNTIME)
    const hash = createHash("sha256").update(read(BUNDLE)).digest()
    expect(parsed.launchAsset.hash).toBe(hash.toString("base64url"))
    expect(parsed.launchAsset.url).toBe(`${FILES}/${hash.toString("hex")}`)
    expect(parsed.assets[0]).toMatchObject({ fileExtension: ".png", contentType: "image/png" })
  })

  it("deja cada archivo por su huella y el puntero aparte", () => {
    const update = build()
    const out = mkdtempSync(join(tmpdir(), "reparto-"))
    writeUpdate(update, out)
    const hash = createHash("sha256").update(read(BUNDLE)).digest("hex")
    expect(readFileSync(join(out, "files", hash))).toEqual(Buffer.from(read(BUNDLE)))
    expect(JSON.parse(readFileSync(join(out, pointerName(RUNTIME)), "utf8")).id).toBe(
      update.published.id,
    )
  })

  it("no manda nada a otra base nativa, ni a quien ya la tiene", async () => {
    const update = build()
    const source = sourceOf(update)
    expect(await updateFor(source, { ...headers, runtime: "otra-base" })).toEqual({ status: 204 })
    const current = update.published.id.toUpperCase()
    expect(await updateFor(source, { ...headers, current })).toEqual({ status: 204 })
    expect(await updateFor(null, headers)).toEqual({ status: 204 })
    // Un puntero subido con el nombre de otra base no se sirve.
    const pointer = (await source(pointerName(RUNTIME))) ?? new Uint8Array()
    const wrong: UpdateSource = async () => pointer
    expect(await updateFor(wrong, { ...headers, runtime: "otra-base" })).toEqual({ status: 204 })
  })

  it("rechaza pedidos sin protocolo, de otra plataforma o con una base sin forma", async () => {
    const source: UpdateSource = async () => null
    expect((await updateFor(source, { ...headers, protocol: "0" })).status).toBe(400)
    expect((await updateFor(source, { ...headers, platform: "ios" })).status).toBe(400)
    for (const runtime of ["../current", "a/b", "", "x".repeat(65)])
      expect((await updateFor(source, { ...headers, runtime })).status).toBe(400)
  })

  it("sin la publicación o con un puntero dañado, el celular abre con lo que tiene", async () => {
    const broken: UpdateSource = async () => new TextEncoder().encode("{roto")
    expect(await updateFor(broken, headers)).toEqual({ status: 204 })
    const down: UpdateSource = async () => {
      throw new Error("sin red")
    }
    expect(await updateFor(down, headers)).toEqual({ status: 204 })
  })

  it("pregunta a la publicación una vez por minuto y no guarda los errores", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("x", { status: 500 }))
      .mockResolvedValue(new Response(null, { status: 404 }))
    const source = urlSource(FILES, fetcher)
    await expect(source(pointerName(RUNTIME))).rejects.toThrow()
    expect(await source(pointerName(RUNTIME))).toBeNull()
    expect(await source(pointerName(RUNTIME))).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[0]?.[0]).toBe(`${FILES}/${pointerName(RUNTIME)}`)
  })

  it("no publica con una base o una dirección sin forma", () => {
    expect(() => build("../x")).toThrow()
    for (const filesBase of [`${FILES}/`, `${FILES}?a=1`, "file:///tmp/x"])
      expect(() =>
        buildUpdate({ metadata, read, runtimeVersion: RUNTIME, filesBase, privateKey: pem }),
      ).toThrow()
  })
})
