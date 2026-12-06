import { describe, expect, it } from "vitest"
import {
  benefitsOf,
  bubble,
  buyingLines,
  clock,
  colorSoldOut,
  firstChoice,
  mediaFor,
  needsSize,
  photoColorNotice,
  promotionFor,
  type Showcase,
  shownPrice,
  soldOutOf,
  swatch,
  tierFor,
  variantOf,
} from "./storefront"

/** La página de la zapatilla de lona como la da el servidor (solo lo vendible). */
function page(over: Partial<Showcase["product"]> = {}): Showcase {
  const variant = (color: string, size: string, extra = {}) => ({
    id: `${color}-${size}`,
    color,
    size,
    priceCents: 12900,
    listCents: 12900,
    available: true,
    left: null,
    promotion: null,
    tiers: [],
    ...extra,
  })
  return {
    store: {
      name: "Calzados Rosa",
      color: "#be185d",
      currency: "PEN",
      link: "calzadosrosa",
      contact: [],
      deliveries: [
        {
          id: "d1",
          name: "Reparto en Lima",
          eta: "Mañana",
          cost: "fixed",
          priceCents: 1000,
          zones: [],
          freeFromCents: 25000,
        },
      ],
      payments: ["Yape", "Tarjeta con enlace"],
      payNow: [
        { id: "m1", name: "Yape", kind: "wallet" },
        { id: "m2", name: "Tarjeta con enlace", kind: "link" },
      ],
    },
    product: {
      id: "p1",
      name: "Zapatilla de lona",
      category: "Zapatillas",
      description: "",
      descriptionBlocks: [],
      slug: "zapatilla-de-lona",
      visible: true,
      state: "in_stock",
      stateText: null,
      rowLabel: "Color",
      columnLabel: "Talla",
      colors: [
        { value: "blanca", hex: "#ffffff", hex2: null },
        { value: "negra", hex: "#1f1f1f", hex2: null },
      ],
      sizes: ["35", "38"],
      variants: [
        variant("blanca", "35", {
          available: false,
        }),
        variant("blanca", "38"),
        variant("negra", "35", {
          priceCents: 9030,
          promotion: {
            name: "Liquidación talla 35",
            percentOff: 30,
            endsOn: "2026-12-07",
            until: "7 de diciembre",
          },
        }),
        variant("negra", "38", {
          priceCents: 11900,
          listCents: 11900,
          left: 2,
          tiers: [{ minQuantity: 2, unitCents: 11000 }],
        }),
      ],
      answers: [],
      warranty: null,
      facts: [{ label: "Material", value: "Cuero" }],
      sections: {
        fit: "Calza normal: pide tu talla de siempre.",
        sizeGuide: null,
        care: [],
        details: [{ label: "Material", value: "Cuero" }],
      },
      combina: [],
      ...over,
    },
    media: {
      photos: [
        { id: "f1", color: "blanca", width: 1, height: 1, thumbnail: "b-m", storefront: "b-v" },
        { id: "f2", color: "negra", width: 1, height: 1, thumbnail: "n-m", storefront: "n-v" },
      ],
      videos: [],
      expiresAt: null,
    },
  }
}

describe("la página del producto en la vitrina", () => {
  it("abre en el primer color que tiene algo para vender, sin talla elegida", () => {
    expect(firstChoice(page())).toEqual({ color: "blanca", size: null })
    const soldOut = page()
    soldOut.product.variants = soldOut.product.variants.map((v) =>
      v.color === "blanca" ? { ...v, available: false } : v,
    )
    expect(firstChoice(soldOut).color).toBe("negra")
  })

  it("sin talla no hay variante; el precio que se ve no es el de la promoción de una talla", () => {
    const p = page()
    expect(variantOf(p, { color: "negra", size: null })).toBeNull()
    expect(shownPrice(p, { color: "negra", size: null })?.priceCents).toBe(11900)
    expect(variantOf(p, { color: "negra", size: "35" })?.priceCents).toBe(9030)
  })

  it("la foto del color elegido va primero", () => {
    expect(mediaFor(page(), "negra").photos.map((f) => f.id)).toEqual(["f2", "f1"])
  })

  it("sin fotos marcadas de ese color, va primero la que el color eligió (el negro no muestra la marrón)", () => {
    const p = page()
    p.media.photos = [
      { id: "marron", color: null, width: 1, height: 1, thumbnail: "", storefront: "" },
      {
        id: "negro",
        color: null,
        chosenFor: ["negra"],
        width: 1,
        height: 1,
        thumbnail: "",
        storefront: "",
      },
    ]
    expect(mediaFor(p, "Negra").photos.map((f) => f.id)).toEqual(["negro", "marron"])
    expect(mediaFor(p, "blanca").photos.map((f) => f.id)).toEqual(["marron", "negro"])
    // Con fotos marcadas de ese color, la que eligió va igual primero.
    p.media.photos[0]!.color = "negra"
    expect(mediaFor(p, "negra").photos.map((f) => f.id)).toEqual(["negro", "marron"])
  })

  it("sin tallas nunca pide talla; con tallas, sí", () => {
    expect(needsSize(page())).toBe(true)
    const single = page({ sizes: [] })
    single.product.variants = single.product.variants
      .filter((v) => v.size === "38")
      .map((v) => ({ ...v, size: null }))
    expect(needsSize(single)).toBe(false)
    expect(variantOf(single, { color: "negra", size: null })?.available).toBe(true)
  })

  it("un color agotado dice «Agotado en …» y trae el mensaje para que Sofi anote el aviso", () => {
    const p = page()
    expect(soldOutOf(p, { color: "negra", size: "38" })).toBeNull()
    expect(soldOutOf(p, { color: "negra", size: null })).toBeNull()
    p.product.variants = p.product.variants.map((v) =>
      v.color === "negra" ? { ...v, available: false } : v,
    )
    expect(colorSoldOut(p, "negra")).toBe(true)
    expect(colorSoldOut(p, "blanca")).toBe(false)
    // Sin talla elegida, el color entero agotado ya se dice.
    expect(soldOutOf(p, { color: "negra", size: null })).toEqual({
      label: "Agotado en negra por ahora",
      prompt: "Avísame cuando vuelva el Zapatilla de lona en negra",
    })
    expect(soldOutOf(p, { color: "negra", size: "38" })?.label).toBe(
      "Agotado en negra, talla 38 por ahora",
    )
    // La blanca 35 está agotada pero la 38 no: sin talla, no se da por agotada.
    expect(soldOutOf(p, { color: "blanca", size: null })).toBeNull()
  })

  it("avisa sobre la foto cuando no es del color elegido", () => {
    const p = page()
    p.media.photos = [
      { id: "m", color: "blanca", width: 1, height: 1, thumbnail: "", storefront: "" },
    ]
    const first = mediaFor(p, "negra").photos[0]
    expect(photoColorNotice(p, first, "negra")).toBe(
      "Foto del color blanca · Aún no hay foto del color negra",
    )
    expect(photoColorNotice(p, first, "blanca")).toBeNull()
    // Una foto general (sin color) o la que el color eligió no avisan.
    expect(photoColorNotice(p, { ...first!, color: null }, "negra")).toBeNull()
    expect(photoColorNotice(p, { ...first!, chosenFor: ["negra"] }, "negra")).toBeNull()
    expect(photoColorNotice(p, undefined, "negra")).toBeNull()
  })

  it("los puntos de la descripción van arriba con su ✓ y el párrafo en «Cómo es»", () => {
    const point = (text: string) => [{ text }]
    const paragraph = { type: "paragraph" as const, spans: [{ text: "Un mocasín elegante." }] }
    const list = {
      type: "list" as const,
      items: ["Uno", "Dos", "Tres", "Cuatro", "Cinco"].map(point),
    }
    const out = benefitsOf([paragraph, list])
    expect(out.benefits).toHaveLength(4)
    expect(out.rest).toEqual([paragraph, { type: "list", items: [point("Cinco")] }])
    expect(benefitsOf([paragraph])).toEqual({ benefits: [], rest: [paragraph] })
  })

  it("el envío y el pago como los diría la clienta, sin inventar", () => {
    const money = (c: number) => `S/ ${c / 100}`
    expect(buyingLines(page().store, money)).toEqual([
      { title: "Llega mañana en Lima", detail: "Reparto en Lima: S/ 10. Gratis desde S/ 250." },
      { title: "Paga con Yape o tarjeta", detail: null },
    ])
    const store = { ...page().store, hasOnDelivery: true }
    store.deliveries = [
      { ...store.deliveries[0]!, eta: "", cost: "negotiated", freeFromCents: null },
    ]
    expect(buyingLines(store, money)).toEqual([
      { title: "Reparto en Lima", detail: "El costo del envío lo ves con la tienda por chat." },
      { title: "Paga con Yape, tarjeta o al recibir", detail: null },
    ])
    // En palabras de la clienta: sin mayúsculas en medio, y el pago en línea es con tarjeta.
    const words = { ...page().store, payments: ["Pago en línea", "Plin", "Transferencia BCP"] }
    expect(buyingLines(words, money).at(-1)?.title).toBe(
      "Paga con tarjeta, Plin o transferencia BCP",
    )
  })

  it("lo que dice Sofi junto a la foto sale de la ficha", () => {
    const p = page()
    expect(bubble(p, { color: "negra", size: "38" }).text).toBe("Quedan 2 en tu 38 en negra.")
    expect(bubble(p, { color: "blanca", size: "35" })).toEqual({
      text: "En negra sí hay 35.",
      action: { label: "Ver en negra", color: "negra" },
      promo: false,
    })
    // La promoción de una sola talla se dice con su talla y con el mes, nunca para todo el color.
    expect(bubble(p, { color: "negra", size: null }).text).toBe(
      "¡Liquidación talla 35! 30 % menos en la 35 hasta el 7 de diciembre.",
    )
    expect(bubble(p, { color: "blanca", size: null }).text).toBe("Material: cuero.")
    expect(
      bubble(page({ stateText: "Por encargo · llega en 5 días" }), { color: "blanca", size: null })
        .text,
    ).toBe("Por encargo · llega en 5 días.")
  })

  it("con promoción Sofi dice el precio, lo que ahorra y lo que queda, sin inventar", () => {
    const p = page()
    // Con la talla de la promoción elegida: el precio de hoy, el de siempre y el ahorro.
    const promo = bubble(p, { color: "negra", size: "35" })
    expect(promo.promo).toBe(true)
    expect(promo.text).toMatch(
      /^¡Liquidación talla 35! Hoy está S\/\s?90\.30 en vez de S\/\s?129: te ahorras S\/\s?38\.70/,
    )
    // La liquidación de la tienda: precio final y lo que queda en su talla.
    const clearance = bubble(page({ state: "clearance" }), { color: "negra", size: "38" })
    expect(clearance).toMatchObject({ promo: true })
    expect(clearance.text).toMatch(
      /^¡Está en Liquidación! S\/\s?119 precio final y quedan 2 en tu 38/,
    )
    // Sin promoción, tranquila.
    expect(bubble(p, { color: "blanca", size: null }).promo).toBe(false)
  })

  it("la muestra bicolor va en diagonal", () => {
    expect(swatch("#ffffff", null)).toBe("#ffffff")
    expect(swatch("#ffffff", "#000000")).toContain(
      "linear-gradient(135deg, #ffffff 50%, #000000 50%)",
    )
  })

  it("la insignia y el precio por cantidad, solo de lo que vale para la variante elegida", () => {
    const p = page()
    // La 35 negra tiene la promoción; la 38 no, y sin talla no se promete para todo el color.
    expect(promotionFor(p, { color: "negra", size: "35" })).toMatchObject({ sizes: null })
    expect(promotionFor(p, { color: "negra", size: "38" })).toBeNull()
    expect(promotionFor(p, { color: "negra", size: null })?.sizes).toEqual(["35"])
    expect(promotionFor(p, { color: "blanca", size: null })).toBeNull()
    // «2 o más» es de la variante: la 38 lo tiene; la 35 (con promoción) no.
    expect(tierFor(p, { color: "negra", size: "38" })).toEqual({ minQuantity: 2, unitCents: 11000 })
    expect(tierFor(p, { color: "negra", size: "35" })).toBeNull()
  })

  it("el reloj de lo acordado", () => {
    expect(clock(86_399_000)).toBe("23:59:59")
    expect(clock(-5)).toBe("00:00:00")
  })
})
