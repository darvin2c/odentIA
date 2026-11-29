/**
 * El punto de un link de Google Maps (lienzo «Entregas con un mapa real», decisión 11), sin red:
 * los links largos se leen; los cortos se abren con un `fetch` controlado, solo dentro de Google.
 */
import { describe, expect, it } from "vitest"
import { googleMapsLink, isShortLink, pointFromLink, pointInText } from "./maps-link.js"

describe("el punto de un link o de unas coordenadas", () => {
  it("lee el pin del lugar antes que el centro de la vista", () => {
    // Parque Kennedy, Miraflores: la vista centrada en otro lado, el pin en !3d…!4d…
    const link =
      "https://www.google.com/maps/place/Parque+Kennedy/@-12.1200,-77.0300,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d-12.1211!4d-77.0297"
    expect(pointInText(link)).toEqual([-77.0297, -12.1211])
    expect(pointInText("https://maps.google.com/?q=-12.0655,-77.015")).toEqual([-77.015, -12.0655])
    expect(pointInText("https://www.google.com/maps/search/-16.39,+-71.53")).toEqual([
      -71.53, -16.39,
    ])
    expect(pointInText("https://www.google.com/maps/@-12.05,-77.04,15z")).toEqual([-77.04, -12.05])
    expect(pointInText("-12.0655, -77.015")).toEqual([-77.015, -12.0655])
    expect(pointInText("geo:-12.0655,-77.015")).toEqual([-77.015, -12.0655])
  })

  it("no inventa un punto donde no lo hay", () => {
    expect(pointInText("Av. La Marina 1200, San Miguel")).toBeNull()
    expect(pointInText("https://www.google.com/maps/place/Parque+Kennedy")).toBeNull()
    expect(pointInText("0,0")).toBeNull()
    expect(pointInText("-120.5, -77")).toBeNull()
  })

  it("«Abrir en Google Maps» es solo un enlace de búsqueda con el punto", () => {
    expect(googleMapsLink([-77.015, -12.0655])).toBe(
      "https://www.google.com/maps/search/?api=1&query=-12.06550,-77.01500",
    )
  })
})

/** Un `fetch` que responde redirecciones fijas y anota a dónde se pidió. */
function fakeFetch(routes: Record<string, string | number>) {
  const asked: string[] = []
  const fetcher = (async (input: URL | string) => {
    const url = String(input)
    asked.push(url)
    const to = routes[url]
    if (typeof to === "number") return new Response(null, { status: to })
    if (to === undefined) return new Response("", { status: 200 })
    return new Response(null, { status: 302, headers: { location: to } })
  }) as typeof fetch
  return { fetcher, asked }
}

describe("los links cortos se abren en el servidor", () => {
  it("sigue las redirecciones de Google hasta el punto", async () => {
    const { fetcher, asked } = fakeFetch({
      "https://maps.app.goo.gl/AbCd123":
        "https://www.google.com/maps/place/x/@-12.1,-77.0,17z/data=!3d-12.12!4d-77.03",
    })
    expect(isShortLink("https://maps.app.goo.gl/AbCd123")).toBe(true)
    expect(await pointFromLink("Mira: https://maps.app.goo.gl/AbCd123", fetcher)).toEqual({
      ok: true,
      point: [-77.03, -12.12],
      opened: true,
    })
    expect(asked).toEqual(["https://maps.app.goo.gl/AbCd123"])
    // Al final de una frase, sin el punto de la frase.
    expect(await pointFromLink("Aquí: https://maps.app.goo.gl/AbCd123.", fetcher)).toMatchObject({
      ok: true,
    })
  })

  it("con la página de consentimiento, lee la dirección de verdad", async () => {
    const target = encodeURIComponent("https://www.google.com/maps/place/@-16.39,-71.53,15z")
    const { fetcher } = fakeFetch({
      "https://maps.app.goo.gl/Xy": `https://consent.google.com/m?continue=${target}`,
    })
    expect(await pointFromLink("https://maps.app.goo.gl/Xy", fetcher)).toMatchObject({
      ok: true,
      point: [-71.53, -16.39],
    })
  })

  it("nunca sigue a otro dominio, y lo que no es de Google no se abre", async () => {
    const { fetcher, asked } = fakeFetch({
      "https://maps.app.goo.gl/Ev1l": "https://ejemplo.invalid/@-12.1,-77.0",
    })
    expect(await pointFromLink("https://maps.app.goo.gl/Ev1l", fetcher)).toEqual({
      ok: false,
      reason: "unreachable",
    })
    expect(asked).toEqual(["https://maps.app.goo.gl/Ev1l"])
    const other = fakeFetch({})
    expect(await pointFromLink("https://ejemplo.invalid/mapa", other.fetcher)).toEqual({
      ok: false,
      reason: "not_google",
    })
    expect(other.asked).toEqual([])
    // Un link corto por http (no https) tampoco.
    expect(isShortLink("http://maps.app.goo.gl/AbCd123")).toBe(false)
  })

  it("si Google no responde o el link no trae punto, lo dice", async () => {
    const failing = (async () => {
      throw new Error("sin red")
    }) as unknown as typeof fetch
    expect(await pointFromLink("https://maps.app.goo.gl/AbCd", failing)).toEqual({
      ok: false,
      reason: "unreachable",
    })
    const { fetcher } = fakeFetch({
      "https://maps.app.goo.gl/Nada": "https://www.google.com/maps/place/Parque+Kennedy",
    })
    expect(await pointFromLink("https://maps.app.goo.gl/Nada", fetcher)).toEqual({
      ok: false,
      reason: "no_point",
    })
  })
})
