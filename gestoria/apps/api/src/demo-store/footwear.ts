import type { DemoProduct, DemoRecipe } from "./recipe.js"

/**
 * Zapatería: la de Calzados Rosa, la tienda de ejemplo de desarrollo (`seed.ts`), que lee su
 * catálogo de aquí. Zapatillas, sandalias, un botín y un mocasín, con color y talla.
 */

const sizes = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String(from + i))

export const FOOTWEAR_CATALOG: DemoProduct[] = [
  {
    name: "Zapatilla urbana",
    category: "Zapatillas",
    description: "Cuero sintético, planta de goma. Horma normal: pide tu talla de siempre.",
    listPriceCents: 12900,
    minPriceCents: 10000,
    options: [
      { name: "Color", values: ["blanca", "negra"] },
      { name: "Talla", values: sizes(35, 42) },
    ],
    priceBy: { negra: 8900 },
    stock: ([color, size]) =>
      color === "blanca" ? (size === "42" ? 0 : 3) : size === "35" ? 0 : 2,
    costCents: ([color]) => (color === "blanca" ? 6800 : 5500),
    colors: [
      [242, 240, 234],
      [31, 31, 31],
      [226, 223, 215],
    ],
    // La blanca, la negra (las de su muestra) y otra de la blanca.
    photos: ["white-1", "black-1", "white-2"],
  },
  {
    name: "Sandalia",
    category: "Sandalias",
    description: "Taco bajo de 3 cm, correa ajustable con hebilla. Suela antideslizante.",
    listPriceCents: 8900,
    options: [
      { name: "Color", values: ["negra", "beige"] },
      { name: "Talla", values: sizes(35, 39) },
    ],
    stock: ([color]) => (color === "negra" ? 2 : 2),
    costCents: () => 4200,
    colors: [
      [28, 28, 28],
      [231, 216, 195],
    ],
    // La negra y la beige, en ese orden (las de su muestra).
    photos: ["gold-1", "platform-1"],
  },
  {
    name: "Botín de cuero marrón",
    category: "Botines",
    description:
      "Cuero natural, cierre lateral y forro térmico. Horma un poco ajustada: si dudas, una talla más.",
    listPriceCents: 21900,
    options: [{ name: "Talla", values: sizes(39, 43) }],
    // La 40 la piden Sofi y Despachos en la demo: el pedido por pagar de Sofi la separa.
    stock: ([size]) => (size === "43" ? 0 : size === "39" ? 3 : size === "40" ? 2 : 1),
    costCents: () => 13500,
    // Garantía propia: más larga que la de la tienda, con lo que no cubre.
    warranty: {
      kind: "custom",
      duration: "P1Y",
      covers: "Fallas de fábrica. No cubre golpes ni agua.",
    },
    colors: [[180, 120, 80]],
    photos: ["ankle-boot-1", "ankle-boot-2"],
  },
  {
    name: "Mocasín azul",
    category: "Mocasines",
    description: "Gamuza sintética, sin cordones. Ideal para oficina.",
    listPriceCents: 14900,
    options: [{ name: "Talla", values: sizes(38, 42) }],
    stock: () => 1,
    costCents: () => 7900,
    // Se vende sin garantía: Sofi lo dice así y no promete otra cosa.
    warranty: { kind: "none" },
    colors: [[147, 197, 253]],
    photos: ["loafer-2"],
  },
]

export const FOOTWEAR: DemoRecipe = {
  kind: "footwear",
  industry: "footwear",
  returns: "footwear",
  warranty: { duration: "P30D", covers: "Fallas de fábrica." },
  brand: { color: "#be185d", outer: [190, 24, 93], inner: [251, 207, 232] },
  shipFrom: {
    ubigeo: "150115",
    point: [-77.015, -12.0655],
    pickup: "Jr. Gamarra 650, La Victoria · stand 214",
  },
  catalog: [
    ...FOOTWEAR_CATALOG,
    {
      name: "Limpiador de zapatillas",
      category: "Cuidado",
      description: "Espuma de 200 ml con cepillo. Para lona, cuero y sintético.",
      listPriceCents: 1900,
      options: [],
      stock: () => 20,
      costCents: () => 800,
      colors: [[224, 242, 254]],
      lastsDays: 45,
      daysAgo: 30,
    },
  ],
  quantityPrice: { product: "Zapatilla urbana", minQuantity: 2, unitPriceCents: 11000 },
  promotion: { product: "Sandalia", name: "Semana de sandalias", percentOff: 15 },
  links: [
    ["Zapatilla urbana", "Mocasín azul", "similar"],
    ["Botín de cuero marrón", "Mocasín azul", "similar"],
    ["Zapatilla urbana", "Sandalia", "matches"],
    ["Zapatilla urbana", "Limpiador de zapatillas", "matches"],
  ],
  orders: {
    delivered: ["Botín de cuero marrón", ["39"]],
    canceled: ["Sandalia", ["negra", "36"]],
    paid: ["Sandalia", ["beige", "38"]],
    paidToo: ["Zapatilla urbana", ["blanca", "41"]],
    onTheWay: ["Zapatilla urbana", ["negra", "36"]],
    toProvince: ["Botín de cuero marrón", ["41"]],
    pickupTwo: ["Sandalia", ["negra", "37"]],
    toConfirm: { pick: ["Zapatilla urbana", ["blanca", "38"]], unitCents: 12000 },
    partPayment: {
      pick: ["Zapatilla urbana", ["blanca", "39"]],
      unitCents: 10700,
      advanceCents: 8000,
    },
    corrected: { from: ["Sandalia", ["beige", "37"]], to: ["Sandalia", ["beige", "38"]] },
    missed: ["Zapatilla urbana", ["negra", "39"]],
  },
  customers: {
    first: ["Zapatilla urbana", ["blanca", "38"]],
    second: ["Zapatilla urbana", ["negra", "38"]],
    note: "Talla 38. Prefiere Shalom y paga el envío en destino.",
    mergedA: ["Sandalia", ["beige", "37"]],
    mergedB: ["Sandalia", ["negra", "38"]],
  },
  sofi: {
    negotiated: {
      pick: ["Zapatilla urbana", ["blanca", "38"]],
      unitCents: 12000,
      lines: [
        ["customer", "Hola, ¿tienen la zapatilla blanca en 38?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. Sí, la Zapatilla urbana blanca en 38 cuesta S/ 129. Es de cuero sintético con planta de goma. ¿Te la envío o la recoges?",
        ],
        ["customer", "¿Me la dejas en 110? Es para Surco"],
        [
          "sofi",
          "A 110 no llego, pero te regalo el envío a Surco (S/ 10) y te la dejo en S/ 120, todo incluido. ¿Te la anoto?",
        ],
        ["customer", "Ya, va. Av. Primavera 123, Surco. Soy Valeria Soto"],
        [
          "sofi",
          "Listo, Valeria: 1 Zapatilla urbana blanca talla 38, reparto a Surco gratis. Total S/ 120. Puedes pagar por Yape y me mandas la captura.",
        ],
        ["customer", "Listo, te yapeé 120, operación 55667788"],
        [
          "sofi",
          "¡Gracias, Valeria! Anoté tu pago de S/ 120: una persona del equipo lo revisa y te aviso apenas esté confirmado.",
        ],
      ],
    },
    unpaid: {
      pick: ["Botín de cuero marrón", ["40"]],
      lines: [
        ["customer", "Hola, ¿cuánto el botín de cuero en 40?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. El Botín de cuero marrón en 40 cuesta S/ 219. Es de cuero natural con forro térmico. ¿Te lo envío?",
        ],
        ["customer", "Sí, a Miraflores. Jorge Salinas, Calle Las Flores 140"],
        ["sofi", "Listo, Jorge: Botín de cuero marrón 40 con reparto a Miraflores. ¿Lo confirmo?"],
        ["customer", "Sí"],
        ["sofi", "Anotado. Puedes pagar por Yape y me mandas la captura."],
      ],
    },
    soldOut: {
      pick: ["Zapatilla urbana", ["blanca", "42"]],
      lines: [
        ["customer", "Hola, ¿la zapatilla blanca en 42?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. La blanca en 42 se nos acabó. La tengo en negra en 41, a S/ 89. ¿O prefieres que te avise cuando vuelva la blanca?",
        ],
        ["customer", "Avísame porfa"],
        ["sofi", "¡Hecho! Te escribo por aquí apenas vuelva la blanca en 42."],
      ],
    },
    complaint: {
      pick: ["Botín de cuero marrón", ["39"]],
      lines: [
        ["customer", "Buenas, el botín que me llegó tiene la suela despegada. Quiero cambiarlo."],
        [
          "sofi",
          "¡Qué pena! Lo de la suela lo ve una persona del equipo y te responde por aquí. ¿Te ayudo con algo más mientras?",
        ],
      ],
      reason: "Un reclamo: el botín llegó con la suela despegada",
    },
    answers: [
      ["¿Hacen cambios?", "Sí, de talla dentro de 7 días, con la caja y sin usar."],
      [
        "¿Dónde están?",
        "En Jr. Gamarra 650, La Victoria, stand 214. Puedes recoger de lunes a sábado.",
      ],
      ["¿Cómo se limpian las zapatillas blancas?", "Con un paño húmedo, sin lavadora."],
    ],
    gaps: [
      [
        "Camila Torres",
        "Hola, ¿la zapatilla blanca es de cuero?",
        "¿La zapatilla blanca es de cuero?",
      ],
      ["Daniela Ruiz", "¿Es de cuero la blanca o sintética?", "¿La zapatilla blanca es de cuero?"],
      ["Paola Vega", "la blanca es cuero?", "¿La zapatilla blanca es de cuero?"],
      [
        "Sofía Lara",
        "¿El botín marrón viene en horma chica?",
        "¿La horma del botín marrón es chica?",
      ],
      ["Mónica Díaz", "¿La horma del botín es chica?", "¿La horma del botín marrón es chica?"],
      ["Rocío Salas", "¿Dan boleta o factura?", "¿Dan boleta o factura?"],
    ],
  },
}
