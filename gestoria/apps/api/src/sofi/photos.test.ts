import sharp from "sharp"
import { describe, expect, it } from "vitest"
import { forJev, imageSize, jevFormatOf, noteOf, optionText } from "./photos.js"
import { jevClient } from "./jev.js"

const jpegOf = (width: number, height: number) =>
  new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    0x03,
    0x01,
    0x22,
    0x00,
    0x02,
    0x11,
  ])
const pngOf = (width: number, height: number) => {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

describe("lo que Jev puede mirar", () => {
  it("lee el tamaño de un JPEG y de un PNG", () => {
    expect(imageSize(jpegOf(960, 720))).toEqual({ width: 960, height: 720 })
    expect(imageSize(pngOf(800, 600))).toEqual({ width: 800, height: 600 })
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull()
  })
  it("solo PNG o JPEG de 280 a 1568 px por lado; WebP o fuera de tamaño, no", () => {
    expect(jevFormatOf("image/jpeg", jpegOf(1568, 280))).toBe("jpg")
    expect(jevFormatOf("image/png", pngOf(800, 600))).toBe("png")
    expect(jevFormatOf("image/jpeg", jpegOf(1600, 1200))).toBeNull()
    expect(jevFormatOf("image/jpeg", jpegOf(200, 600))).toBeNull()
    expect(jevFormatOf("image/webp", pngOf(800, 600))).toBeNull()
  })
})

describe("lo que se le dice de cada producto y la nota a Sofi", () => {
  it("nombre, categoría y colores; nunca la foto del catálogo", () => {
    expect(
      optionText({
        name: "Zapatilla urbana",
        category: "Zapatillas",
        options: [
          { name: "Talla", values: ["38", "39"] },
          { name: "Color", values: ["Blanco", "Negro"] },
        ],
        colorOption: 1,
      }),
    ).toBe("Zapatilla urbana (Zapatillas). Colores: Blanco, Negro")
  })
  it("la arma el código: el producto del catálogo, ninguno, un pago o que no se pudo", () => {
    expect(noteOf({ kind: "producto", productId: "p-1", productName: "Botín" })).toContain(
      "«Botín» (producto_id p-1)",
    )
    expect(noteOf({ kind: "producto", productId: "p-1", productName: null })).toContain(
      "no se pudo mirar",
    )
    expect(noteOf({ kind: "ninguno", productId: null, productName: null })).toContain(
      "no se reconoció en el catálogo",
    )
    // Nunca le hace negar el producto: Jev compara con una parte del catálogo.
    for (const kind of ["producto", "ninguno"] as const)
      expect(noteOf({ kind, productId: "p-1", productName: "Botín" })).not.toMatch(
        /no lo tienes|no lo tengo/,
      )
    expect(noteOf({ kind: "pago", productId: null, productName: null })).toContain("con_la_foto")
    expect(noteOf(null)).toContain("no se pudo mirar")
  })
})

describe("el adaptador de Jev", () => {
  it("manda la imagen con su encabezado y la versión fija; lo que no es una opción queda nulo", async () => {
    const sent: { url: string; init: RequestInit }[] = []
    let choice = "p1"
    const jev = jevClient({
      apiKey: "clave-de-prueba",
      fetcher: async (url, init) => {
        sent.push({ url: String(url), init: init! })
        return Response.json({ answers: { producto: { type: "choice", choice, confidence: 0.8 } } })
      },
    })
    const input = {
      image: { format: "jpg" as const, bytes: new Uint8Array([1, 2, 3]) },
      instructions: "¿Cuál?",
      options: { p1: "Zapatilla", ninguno: "Ninguno" },
    }
    expect(await jev.choose(input)).toEqual({ choice: "p1", confidence: 0.8 })
    const request = sent[0]!
    expect(request.url).toBe("https://api.typesafe.ai/v1/systemone")
    const headers = new Headers(request.init.headers)
    expect(headers.get("TypeSafe-Danger-Zone-Images")).toBe("true")
    const body = JSON.parse(String(request.init.body))
    expect(body.model).toBe("jev-1.13.0")
    expect(Object.values(body.assets)[0]).toMatchObject({ type: "image", format: "jpg" })
    choice = "otra-cosa"
    expect((await jev.choose(input)).choice).toBeNull()
  })
  it("una clave rechazada no se reintenta; un 503 sí, una vez", async () => {
    let calls = 0
    const rejected = jevClient({
      apiKey: "x",
      fetcher: async () => {
        calls++
        return new Response("", { status: 401 })
      },
    })
    const input = {
      image: { format: "png" as const, bytes: new Uint8Array([1]) },
      instructions: "¿Cuál?",
      options: { ninguno: "Ninguno" },
    }
    await expect(rejected.choose(input)).rejects.toThrow("401")
    expect(calls).toBe(1)
    calls = 0
    const busy = jevClient({
      apiKey: "x",
      fetcher: async () => {
        calls++
        return calls === 1
          ? new Response("", { status: 503 })
          : Response.json({ answers: { producto: { choice: "ninguno", confidence: 1 } } })
      },
    })
    expect((await busy.choose(input)).choice).toBe("ninguno")
    expect(calls).toBe(2)
  })
})

describe("la foto de WhatsApp, como Jev la puede mirar", () => {
  const photo = (width: number, height: number, as: "jpeg" | "webp") =>
    sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
      [as]()
      .toBuffer()
  it("una grande o en WebP se achica a JPEG de 1568 px; una chica no se agranda", async () => {
    const big = await forJev("image/jpeg", await photo(4000, 3000, "jpeg"))
    expect(big?.format).toBe("jpg")
    expect(imageSize(big!.bytes)).toEqual({ width: 1568, height: 1176 })
    const webp = await forJev("image/webp", await photo(1200, 900, "webp"))
    expect(webp?.format).toBe("jpg")
    expect(imageSize(webp!.bytes)).toEqual({ width: 1200, height: 900 })
    expect(await forJev("image/jpeg", await photo(200, 600, "jpeg"))).toBeNull()
    expect(await forJev("image/jpeg", Buffer.from("no es una imagen"))).toBeNull()
  })
})
