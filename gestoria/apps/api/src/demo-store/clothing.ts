import type { DemoRecipe } from "./recipe.js"

/**
 * Ropa: polos, jeans, un vestido, una casaca y un top que acaba de entrar, con talla y, en algunos,
 * color. Despacha desde Gamarra, como la zapatería.
 */
export const CLOTHING: DemoRecipe = {
  kind: "clothing",
  industry: "clothing",
  returns: "clothing",
  warranty: { duration: "P30D", covers: "Fallas de confección." },
  brand: { color: "#4338ca", outer: [67, 56, 202], inner: [224, 231, 255] },
  shipFrom: {
    ubigeo: "150115",
    point: [-77.0148, -12.0668],
    pickup: "Jr. Gamarra 780, La Victoria · galería El Rey, stand 118",
  },
  catalog: [
    {
      name: "Polo básico de algodón",
      category: "Polos",
      description:
        "Algodón peinado, cuello redondo y manga corta. Calce regular: pide tu talla de siempre.",
      listPriceCents: 3900,
      minPriceCents: 3500,
      options: [
        { name: "Color", values: ["blanco", "negro"] },
        { name: "Talla", values: ["S", "M", "L", "XL"] },
      ],
      stock: ([color, size]) => (color === "blanco" && size === "XL" ? 0 : 4),
      costCents: () => 1500,
      colors: [
        [245, 245, 244],
        [28, 25, 23],
      ],
      photos: ["clothing-tee-white", "clothing-tee-black"],
    },
    {
      name: "Jean mom fit",
      category: "Jeans",
      description:
        "Denim rígido de tiro alto y pierna recta. Si estás entre dos tallas, pide la mayor.",
      listPriceCents: 11900,
      minPriceCents: 9900,
      options: [
        { name: "Color", values: ["celeste", "azul"] },
        { name: "Talla", values: ["26", "28", "30", "32"] },
      ],
      stock: () => 2,
      costCents: () => 5200,
      colors: [
        [147, 197, 253],
        [30, 58, 138],
      ],
      photos: ["clothing-jeans"],
    },
    {
      name: "Vestido largo floral",
      category: "Vestidos",
      description: "Viscosa estampada, largo hasta el tobillo y sin mangas.",
      listPriceCents: 13900,
      minPriceCents: 12500,
      options: [{ name: "Talla", values: ["S", "M", "L"] }],
      stock: () => 2,
      costCents: () => 6000,
      colors: [[251, 207, 232]],
      photos: ["clothing-dress"],
    },
    {
      name: "Casaca denim",
      category: "Casacas",
      description: "Jean grueso con botones metálicos y dos bolsillos al pecho.",
      listPriceCents: 15900,
      options: [{ name: "Talla", values: ["S", "M", "L"] }],
      stock: () => 1,
      costCents: () => 7500,
      // Se vende sin garantía: Sofi lo dice así y no promete otra cosa.
      warranty: { kind: "none" },
      colors: [[96, 165, 250]],
      photos: ["clothing-jacket"],
    },
    {
      name: "Top de lino",
      category: "Tops",
      description: "Lino fresco, sin mangas, con botones al frente. Recién llegado.",
      listPriceCents: 6900,
      options: [{ name: "Talla", values: ["S", "M", "L"] }],
      stock: () => 3,
      costCents: () => 2800,
      colors: [[250, 245, 230]],
      daysAgo: 4,
    },
  ],
  quantityPrice: { product: "Polo básico de algodón", minQuantity: 3, unitPriceCents: 3300 },
  promotion: { product: "Vestido largo floral", name: "Semana de vestidos", percentOff: 10 },
  links: [
    ["Polo básico de algodón", "Jean mom fit", "matches"],
    ["Casaca denim", "Jean mom fit", "matches"],
    ["Vestido largo floral", "Top de lino", "similar"],
  ],
  orders: {
    delivered: ["Casaca denim", ["M"]],
    canceled: ["Vestido largo floral", ["S"]],
    paid: ["Jean mom fit", ["azul", "28"]],
    paidToo: ["Polo básico de algodón", ["negro", "M"]],
    onTheWay: ["Polo básico de algodón", ["blanco", "L"]],
    toProvince: ["Vestido largo floral", ["M"]],
    pickupTwo: ["Polo básico de algodón", ["negro", "L"]],
    toConfirm: { pick: ["Jean mom fit", ["celeste", "28"]], unitCents: 10900 },
    partPayment: { pick: ["Vestido largo floral", ["L"]], unitCents: 12900, advanceCents: 8000 },
    corrected: { from: ["Jean mom fit", ["azul", "30"]], to: ["Jean mom fit", ["azul", "32"]] },
    missed: ["Polo básico de algodón", ["blanco", "M"]],
  },
  customers: {
    first: ["Jean mom fit", ["celeste", "28"]],
    second: ["Jean mom fit", ["azul", "28"]],
    note: "Talla 28 en jean y M en polos. Prefiere Shalom y paga el envío en destino.",
    mergedA: ["Polo básico de algodón", ["blanco", "S"]],
    mergedB: ["Polo básico de algodón", ["negro", "S"]],
  },
  sofi: {
    negotiated: {
      pick: ["Jean mom fit", ["celeste", "30"]],
      unitCents: 10900,
      lines: [
        ["customer", "Hola, ¿tienen el jean mom en celeste talla 30?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. Sí, el Jean mom fit celeste en 30 cuesta S/ 119. Es de denim rígido con tiro alto. ¿Te lo envío o lo recoges?",
        ],
        ["customer", "¿Me lo dejas en 100? Es para Surco"],
        [
          "sofi",
          "A 100 no llego, pero te regalo el envío a Surco (S/ 10) y te lo dejo en S/ 109, todo incluido. ¿Te lo anoto?",
        ],
        ["customer", "Ya, va. Av. Primavera 123, Surco. Soy Valeria Soto"],
        [
          "sofi",
          "Listo, Valeria: 1 Jean mom fit celeste talla 30, reparto a Surco gratis. Total S/ 109. Puedes pagar por Yape y me mandas la captura.",
        ],
        ["customer", "Listo, te yapeé 109, operación 55667788"],
        [
          "sofi",
          "¡Gracias, Valeria! Anoté tu pago de S/ 109: una persona del equipo lo revisa y te aviso apenas esté confirmado.",
        ],
      ],
    },
    unpaid: {
      pick: ["Casaca denim", ["L"]],
      lines: [
        ["customer", "Hola, ¿cuánto la casaca de jean en L?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. La Casaca denim en L cuesta S/ 159. Es de jean grueso con botones metálicos. ¿Te la envío?",
        ],
        ["customer", "Sí, a Miraflores. Jorge Salinas, Calle Las Flores 140"],
        ["sofi", "Listo, Jorge: Casaca denim L con reparto a Miraflores. ¿La confirmo?"],
        ["customer", "Sí"],
        ["sofi", "Anotado. Puedes pagar por Yape y me mandas la captura."],
      ],
    },
    soldOut: {
      pick: ["Polo básico de algodón", ["blanco", "XL"]],
      lines: [
        ["customer", "Hola, ¿el polo blanco en XL?"],
        [
          "sofi",
          "¡Hola! Soy Sofi. El blanco en XL se nos acabó. Lo tengo en negro en XL, a S/ 39. ¿O prefieres que te avise cuando vuelva el blanco?",
        ],
        ["customer", "Avísame porfa"],
        ["sofi", "¡Hecho! Te escribo por aquí apenas vuelva el blanco en XL."],
      ],
    },
    complaint: {
      pick: ["Vestido largo floral", ["M"]],
      lines: [
        [
          "customer",
          "Buenas, el vestido que me llegó tiene una costura abierta. Quiero cambiarlo.",
        ],
        [
          "sofi",
          "¡Qué pena! Lo de la costura lo ve una persona del equipo y te responde por aquí. ¿Te ayudo con algo más mientras?",
        ],
      ],
      reason: "Un reclamo: el vestido llegó con una costura abierta",
    },
    answers: [
      ["¿Hacen cambios?", "Sí, de talla o color dentro de 7 días, con la etiqueta y sin usar."],
      [
        "¿Dónde están?",
        "En Jr. Gamarra 780, La Victoria, galería El Rey, stand 118. Puedes recoger de lunes a sábado.",
      ],
      ["¿Cómo se lava el jean?", "Al revés, con agua fría y sin secadora, para que no destiña."],
    ],
    gaps: [
      ["Camila Torres", "Hola, ¿el polo es 100 % algodón?", "¿El polo es 100 % algodón?"],
      ["Daniela Ruiz", "¿el polo blanco es de algodón puro?", "¿El polo es 100 % algodón?"],
      ["Paola Vega", "el polo es algodon?", "¿El polo es 100 % algodón?"],
      [
        "Sofía Lara",
        "¿El jean talla 28 a qué cintura equivale?",
        "¿A qué cintura equivale cada talla del jean?",
      ],
      [
        "Mónica Díaz",
        "¿Cuánto mide de cintura el jean 30?",
        "¿A qué cintura equivale cada talla del jean?",
      ],
      ["Rocío Salas", "¿Dan boleta o factura?", "¿Dan boleta o factura?"],
    ],
  },
}
