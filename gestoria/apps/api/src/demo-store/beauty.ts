import type { DemoRecipe } from "./recipe.js"

/**
 * Belleza y cuidado personal: sin tallas. Labiales y correctores por tono, una crema por presentación, un
 * sérum que se acaba y un delineador que acaba de entrar. Despacha desde Miraflores.
 */
export const BEAUTY: DemoRecipe = {
  kind: "beauty",
  industry: "cosmetics",
  returns: "cosmetics",
  warranty: { duration: "P30D", covers: "Fallas del envase o del producto al recibirlo." },
  brand: { color: "#0f766e", outer: [15, 118, 110], inner: [204, 251, 241] },
  shipFrom: {
    ubigeo: "150122",
    point: [-77.03, -12.121],
    pickup: "Av. Larco 345, Miraflores · tienda 12",
  },
  catalog: [
    {
      name: "Labial líquido mate",
      category: "Labios",
      description: "Acabado mate de larga duración. 6 ml.",
      listPriceCents: 3500,
      options: [{ name: "Tono", values: ["rojo carmín", "nude", "rosa palo"] }],
      stock: ([tone]) => (tone === "rosa palo" ? 0 : 6),
      costCents: () => 1200,
      colors: [
        [185, 28, 28],
        [214, 167, 140],
        [244, 194, 194],
      ],
      photos: ["beauty-lipstick"],
    },
    {
      name: "Corrector líquido",
      category: "Rostro",
      description: "Cobertura media, con aplicador. 7 ml.",
      listPriceCents: 5900,
      minPriceCents: 5200,
      options: [{ name: "Tono", values: ["claro", "medio", "trigueño"] }],
      stock: () => 4,
      costCents: () => 2400,
      colors: [
        [241, 213, 186],
        [214, 172, 135],
        [176, 128, 92],
      ],
      photos: ["beauty-foundation"],
    },
    {
      name: "Crema hidratante facial",
      category: "Cuidado de la piel",
      description: "Textura ligera, de uso diario.",
      listPriceCents: 4900,
      minPriceCents: 4500,
      options: [{ name: "Presentación", values: ["50 ml", "100 ml"] }],
      priceBy: { "100 ml": 7900 },
      stock: () => 5,
      costCents: ([size]) => (size === "100 ml" ? 3000 : 1800),
      colors: [[250, 250, 249]],
      photos: ["beauty-cream"],
      lastsDays: 60,
    },
    {
      name: "Sérum de vitamina C",
      category: "Cuidado de la piel",
      description: "Frasco gotero de 30 ml.",
      listPriceCents: 6900,
      minPriceCents: 5000,
      options: [],
      stock: () => 8,
      costCents: () => 2800,
      colors: [[254, 215, 170]],
      photos: ["beauty-serum"],
      lastsDays: 45,
      daysAgo: 30,
    },
    {
      name: "Delineador líquido negro",
      category: "Ojos",
      description: "Punta fina y secado rápido. Recién llegado.",
      listPriceCents: 2900,
      options: [],
      stock: () => 10,
      costCents: () => 1000,
      colors: [[23, 23, 23]],
      daysAgo: 4,
    },
  ],
  quantityPrice: { product: "Labial líquido mate", minQuantity: 2, unitPriceCents: 3000 },
  promotion: { product: "Corrector líquido", name: "Semana del corrector", percentOff: 10 },
  links: [
    ["Corrector líquido", "Labial líquido mate", "matches"],
    ["Crema hidratante facial", "Sérum de vitamina C", "matches"],
    ["Labial líquido mate", "Delineador líquido negro", "matches"],
  ],
  orders: {
    delivered: ["Sérum de vitamina C", []],
    canceled: ["Labial líquido mate", ["nude"]],
    paid: ["Corrector líquido", ["medio"]],
    paidToo: ["Crema hidratante facial", ["100 ml"]],
    onTheWay: ["Labial líquido mate", ["rojo carmín"]],
    toProvince: ["Corrector líquido", ["trigueño"]],
    pickupTwo: ["Labial líquido mate", ["rojo carmín"]],
    toConfirm: { pick: ["Crema hidratante facial", ["100 ml"]], unitCents: 7200 },
    partPayment: { pick: ["Sérum de vitamina C", []], unitCents: 6500, advanceCents: 4000 },
    corrected: { from: ["Corrector líquido", ["claro"]], to: ["Corrector líquido", ["medio"]] },
    missed: ["Crema hidratante facial", ["50 ml"]],
  },
  customers: {
    first: ["Corrector líquido", ["claro"]],
    second: ["Corrector líquido", ["medio"]],
    note: "Usa el corrector en tono claro. Prefiere Shalom y paga el envío en destino.",
    mergedA: ["Labial líquido mate", ["nude"]],
    mergedB: ["Sérum de vitamina C", []],
  },
  sofi: {
    negotiated: {
      pick: ["Sérum de vitamina C", []],
      unitCents: 6200,
      lines: [
        ["customer", "Hola, ¿tienen el sérum de vitamina C?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. Sí, el Sérum de vitamina C de 30 ml cuesta S/ 69. Viene en frasco gotero. ¿Te lo envío o lo recoges?",
        ],
        ["customer", "¿Me lo dejas en 55? Es para Surco"],
        [
          "sofi",
          "A 55 no llego, pero te regalo el envío a Surco (S/ 10) y te lo dejo en S/ 62, todo incluido. ¿Te lo anoto?",
        ],
        ["customer", "Ya, va. Av. Primavera 123, Surco. Soy Valeria Soto"],
        [
          "sofi",
          "Listo, Valeria: 1 Sérum de vitamina C, reparto a Surco gratis. Total S/ 62. Puedes pagar por Yape y me mandas la captura.",
        ],
        ["customer", "Listo, te yapeé 62, operación 55667788"],
        [
          "sofi",
          "¡Gracias, Valeria! Anoté tu pago de S/ 62: una persona del equipo lo revisa y te aviso apenas esté confirmado.",
        ],
      ],
    },
    unpaid: {
      pick: ["Corrector líquido", ["claro"]],
      lines: [
        ["customer", "Hola, ¿cuánto el corrector líquido en tono claro?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. El Corrector líquido en tono claro cuesta S/ 59. Es de cobertura media y viene con aplicador. ¿Te lo envío?",
        ],
        ["customer", "Sí, a Miraflores. Jorge Salinas, Calle Las Flores 140"],
        [
          "sofi",
          "Listo, Jorge: Corrector líquido tono claro con reparto a Miraflores. ¿Lo confirmo?",
        ],
        ["customer", "Sí"],
        ["sofi", "Anotado. Puedes pagar por Yape y me mandas la captura."],
      ],
    },
    soldOut: {
      pick: ["Labial líquido mate", ["rosa palo"]],
      lines: [
        ["customer", "Hola, ¿el labial mate en rosa palo?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. El rosa palo se nos acabó. Lo tengo en nude, a S/ 35. ¿O prefieres que te avise cuando vuelva el rosa palo?",
        ],
        ["customer", "Avísame porfa"],
        ["sofi", "¡Hecho! Te escribo por aquí apenas vuelva el rosa palo."],
      ],
    },
    complaint: {
      pick: ["Crema hidratante facial", ["100 ml"]],
      lines: [
        ["customer", "Buenas, la crema que me llegó vino con el sello roto. Quiero cambiarla."],
        [
          "sofi",
          "¡Qué pena! Lo del sello lo ve una persona del equipo y te responde por aquí. ¿Te ayudo con algo más mientras?",
        ],
      ],
      reason: "Un reclamo: la crema llegó con el sello roto",
    },
    answers: [
      [
        "¿Hacen cambios?",
        "Solo si el producto llegó fallado o con el sello roto, dentro de 7 días. Lo abierto no se cambia.",
      ],
      [
        "¿Dónde están?",
        "En Av. Larco 345, Miraflores, tienda 12. Puedes recoger de lunes a sábado.",
      ],
      ["¿Cuánto dura el sérum abierto?", "Unos 45 días: guárdalo cerrado y lejos del sol."],
    ],
    gaps: [
      [
        "Camila Torres",
        "Hola, ¿el corrector sirve para piel grasa?",
        "¿El corrector sirve para piel grasa?",
      ],
      [
        "Daniela Ruiz",
        "¿el corrector líquido es para piel grasa?",
        "¿El corrector sirve para piel grasa?",
      ],
      ["Paola Vega", "corrector para piel grasa?", "¿El corrector sirve para piel grasa?"],
      ["Sofía Lara", "¿El labial mate reseca los labios?", "¿El labial mate reseca los labios?"],
      ["Mónica Díaz", "¿Ese labial reseca?", "¿El labial mate reseca los labios?"],
      ["Rocío Salas", "¿Dan boleta o factura?", "¿Dan boleta o factura?"],
    ],
  },
}
