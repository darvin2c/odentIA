/**
 * El banco de Argos «elegir bien la campaña»: el plan de las campañas como función pura, sin base,
 * con casos de nombre claro. Cada exclusión, la prioridad, el tope, el permiso, el presupuesto, el
 * horario y que ninguna oferta baje del mínimo ni ningún texto nombre a Argos.
 */
import type { ArgosAction } from "@gestoria/db"
import { describe, expect, it } from "vitest"
import { type Computed, computedOf, type Purchase } from "../customer-metrics.js"
import {
  allAutonomous,
  briefKey,
  type CampaignCustomer,
  type CampaignHistory,
  type CampaignProduct,
  type CampaignRules,
  inStoreHours,
  type PlanInput,
  planCampaigns,
} from "./campaigns.js"
import { messageCostMicros } from "./campaigns-money.js"

const TZ = "America/Lima"
/** Viernes 27 de noviembre de 2026, 15:00 en Lima (20:00 UTC). */
const NOW = new Date("2026-11-27T20:00:00Z")
const TODAY = "2026-11-27"
const DAY = 86_400_000
const HOUR = 3_600_000
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const RATE = 233_900
/** La tarifa de utilidad (el carrito, un aviso de su pedido). */
const UTILITY = 99_800

/** Un día del calendario, `n` días antes de hoy. */
const dayAgo = (n: number) =>
  new Date(Date.parse(`${TODAY}T12:00:00Z`) - n * DAY).toISOString().slice(0, 10)

const zapatilla: CampaignProduct = {
  id: "p-zapatilla",
  name: "Zapatilla urbana",
  category: "Zapatillas",
  createdAt: ago(200 * DAY),
  lastsDays: null,
  measureIndex: 1,
  variants: [
    {
      id: "v-zap-37",
      optionValues: ["blanca", "37"],
      stock: 3,
      listCents: 12900,
      autoCents: 12900,
      floorCents: 11900,
      minPriceCents: 11900,
      tomorrowCents: 12900,
    },
    {
      id: "v-zap-39",
      optionValues: ["blanca", "39"],
      stock: 0,
      listCents: 12900,
      autoCents: 12900,
      floorCents: 11900,
      minPriceCents: 11900,
      tomorrowCents: 12900,
    },
  ],
  matches: ["p-limpiador"],
  promotions: [],
}
const limpiador: CampaignProduct = {
  id: "p-limpiador",
  name: "Limpiador de zapatillas",
  category: "Cuidado",
  createdAt: ago(200 * DAY),
  lastsDays: 45,
  measureIndex: null,
  variants: [
    {
      id: "v-limp",
      optionValues: [],
      stock: 10,
      listCents: 1900,
      autoCents: 1900,
      floorCents: 1900,
      minPriceCents: null,
      tomorrowCents: 1900,
    },
  ],
  matches: ["p-zapatilla"],
  promotions: [],
}
const plataforma: CampaignProduct = {
  id: "p-plataforma",
  name: "Sandalia de plataforma",
  category: "Sandalias",
  createdAt: ago(2 * DAY),
  lastsDays: null,
  measureIndex: 1,
  variants: [
    {
      id: "v-plat-37",
      optionValues: ["blanca", "37"],
      stock: 2,
      listCents: 13900,
      autoCents: 13900,
      floorCents: 12900,
      minPriceCents: 12900,
      tomorrowCents: 13900,
    },
    {
      id: "v-plat-38",
      optionValues: ["blanca", "38"],
      stock: 0,
      listCents: 13900,
      autoCents: 13900,
      floorCents: 12900,
      minPriceCents: 12900,
      tomorrowCents: 13900,
    },
  ],
  matches: [],
  promotions: [],
}
const botas: CampaignProduct = {
  id: "p-botas",
  name: "Botas de lluvia",
  category: "Botas",
  createdAt: ago(300 * DAY),
  lastsDays: null,
  measureIndex: 1,
  variants: [
    // En liquidación: 30 % menos hoy, pero su mínimo es S/ 89.
    {
      id: "v-botas-37",
      optionValues: ["fucsia", "37"],
      stock: 4,
      listCents: 11900,
      autoCents: 8330,
      floorCents: 8330,
      minPriceCents: 8900,
      tomorrowCents: 8330,
    },
  ],
  matches: [],
  promotions: [
    {
      id: "promo-lluvia",
      name: "Liquidación de lluvia",
      percentOff: 30,
      startsOn: dayAgo(1),
      endsOn: "2026-12-06",
    },
  ],
}

const purchase = (
  days: number,
  product: CampaignProduct,
  variant = product.variants[0]!,
  extra: { delivered?: number; orderId?: string } = {},
) => ({
  orderId: extra.orderId ?? `o-${product.id}-${days}`,
  day: dayAgo(days),
  deliveredAt: extra.delivered === undefined ? ago(days * DAY) : ago(extra.delivered * DAY),
  items: [
    {
      productId: product.id,
      variantId: variant.id,
      productName: product.name,
      category: product.category,
      measure:
        product.measureIndex === null ? null : (variant.optionValues[product.measureIndex] ?? null),
      color: variant.optionValues[0] ?? null,
    },
  ],
})

/** Lo calculado de sus compras, con la misma cuenta de la ficha. */
function computedFor(
  purchases: { day: string; product: CampaignProduct; ceded?: boolean; promo?: boolean }[],
): Computed {
  const list: Purchase[] = purchases.map((p) => ({
    day: p.day,
    spentCents: 12900,
    ceded: p.ceded ?? false,
    promo: p.promo ?? false,
    items: [{ category: p.product.category, color: null, measure: "37" }],
  }))
  return computedOf(list, TODAY, "PEN")
}

/** Una clienta que acepta promociones, por WhatsApp, que escribió hace 3 días (cuesta Meta). */
function customer(
  over: Partial<CampaignCustomer> & { buys?: [number, CampaignProduct][] } = {},
): CampaignCustomer {
  const buys = over.buys ?? []
  const purchases = buys.map(([d, p]) =>
    purchase(
      d,
      p,
      p.variants.find((v) => v.stock > 0),
    ),
  )
  const { buys: _b, ...rest } = over
  return {
    id: "c-ana",
    name: "Ana Torres",
    computed: computedFor(buys.map(([d, product]) => ({ day: dayAgo(d), product }))),
    measure: "37",
    consent: "si",
    channels: ["whatsapp"],
    whatsapp: { conversationId: "conv-ana", lastCustomerAt: ago(3 * DAY) },
    waitingPerson: false,
    onTheWay: false,
    freeDeliveryOk: true,
    birthday: null,
    purchases,
    cart: null,
    ...rest,
  }
}

const history = (over: Partial<CampaignHistory> = {}): CampaignHistory => ({
  weekWritten: new Map(),
  monthWritten: new Map(),
  written: new Set(),
  removed: new Set(),
  held: new Map(),
  offered: new Map(),
  ...over,
})

const rules = (over: Partial<CampaignRules> = {}): CampaignRules => ({
  modes: allAutonomous(),
  weekCap: 1,
  monthCap: 4,
  budgetMicros: 3000 * 10_000,
  usedMicros: 0,
  fromHour: 10,
  untilHour: 19,
  days: [1, 2, 3, 4, 5, 6],
  ...over,
})

function plan(customers: CampaignCustomer[], over: Partial<PlanInput> = {}) {
  return planCampaigns({
    now: NOW,
    timeZone: TZ,
    today: TODAY,
    currency: "PEN",
    storeName: "Calzados Rosa",
    measureLabel: "Talla",
    customers,
    products: [zapatilla, limpiador, plataforma, botas],
    rules: rules(),
    history: history(),
    rateMicros: RATE,
    utilityRateMicros: UTILITY,
    ...over,
  })
}

const to = (p: ReturnType<typeof plan>, action: ArgosAction) =>
  p.campaigns.find((c) => c.action === action)!.to
const out = (p: ReturnType<typeof plan>, action: ArgosAction) =>
  p.campaigns.find((c) => c.action === action)!.out
/** Dónde quedó cada clienta: la campaña que le toca. */
const chosen = (p: ReturnType<typeof plan>) =>
  Object.fromEntries(p.campaigns.flatMap((c) => c.to.map((r) => [r.customerId, c.action])))

/** Dormida (120 días) que compraba sandalias: le toca «Despertar» con lo nuevo en su talla. */
const dormant = () =>
  customer({
    id: "c-dormida",
    name: "Cecilia Ramos",
    buys: [
      [120, plataforma],
      [180, plataforma],
    ],
  })

describe("cuándo entra cada campaña", () => {
  it("carrito: un pedido de Sofi por pagar de más de 3 horas y menos de 24", () => {
    const cart = (h: number) =>
      customer({
        cart: {
          orderId: "o-cart",
          number: "0160",
          createdAt: ago(h * HOUR),
          priceExpiresAt: null,
          totalCents: 12900,
          items: "Zapatilla urbana · negra 39",
        },
      })
    expect(to(plan([cart(2)]), "carrito")).toHaveLength(0)
    expect(to(plan([cart(25)]), "carrito")).toHaveLength(0)
    const [r] = to(plan([cart(4)]), "carrito")
    expect(r).toMatchObject({
      ref: "o-cart",
      reason: "dejó en su carrito zapatilla urbana · negra 39 hace 4 horas",
    })
    expect(r!.text).toBe(
      "Hola, Ana. Tu carrito sigue aquí: zapatilla urbana · negra 39, S/ 129. ¿Te ayudo a terminar?",
    )
    // Vale hasta que vence el precio del carrito (24 horas desde que se anotó).
    expect(r!.deadlineAt).toEqual(new Date(ago(4 * HOUR).getTime() + 24 * HOUR))
  })

  it("carrito: con el precio vencido ya no se le recuerda", () => {
    const c = customer({
      cart: {
        orderId: "o",
        number: "0160",
        createdAt: ago(5 * HOUR),
        priceExpiresAt: ago(HOUR),
        totalCents: 100,
        items: "x",
      },
    })
    expect(to(plan([c]), "carrito")).toHaveLength(0)
  })

  it("combina: entregado hace 2 a 7 días y hay algo que combina con stock", () => {
    const with_ = (d: number) =>
      customer({
        purchases: [purchase(d + 1, zapatilla, undefined, { delivered: d, orderId: "o-zap" })],
      })
    expect(to(plan([with_(1)]), "combina")).toHaveLength(0)
    expect(to(plan([with_(8)]), "combina")).toHaveLength(0)
    const [r] = to(plan([with_(3)]), "combina")
    expect(r).toMatchObject({ ref: "o-zap", offer: { productId: "p-limpiador", priceCents: 1900 } })
    expect(r!.text).toBe(
      "Hola, Ana. ¿Te llegó bien tu zapatilla urbana? Va muy bien con limpiador de zapatillas (S/ 19). ¿Te lo separo?",
    )
  })

  it("recompra: lo que dura unos 45 días, entre 35 y 60 días después; no si ya lo volvió a comprar", () => {
    const buy = (d: number) => customer({ purchases: [purchase(d, limpiador)] })
    expect(to(plan([buy(34)]), "recompra")).toHaveLength(0)
    expect(to(plan([buy(61)]), "recompra")).toHaveLength(0)
    const [r] = to(plan([buy(35)]), "recompra")
    expect(r!.reason).toBe("compró limpiador de zapatillas hace 35 días y dura unos 45")
    const again = customer({ purchases: [purchase(5, limpiador), purchase(40, limpiador)] })
    expect(to(plan([again]), "recompra")).toHaveLength(0)
  })

  it("cumpleaños: esta semana y no pasado; si cae domingo, Sofi le escribe el sábado", () => {
    const born = (raw: string) => customer({ birthday: { raw, source: "chat" } })
    expect(to(plan([born("--11-26")]), "cumpleanos")).toHaveLength(0)
    expect(to(plan([born("--12-02")]), "cumpleanos")).toHaveLength(0)
    const [sat] = to(plan([born("--11-28")]), "cumpleanos")
    expect(sat).toMatchObject({
      ref: "2026",
      writeOn: "2026-11-28",
      reason: "cumple el 28 de noviembre (lo dijo ella)",
    })
    expect(sat!.offer.freeDelivery).toBe(true)
    const [sun] = to(plan([born("--11-29")]), "cumpleanos")
    expect(sun!.writeOn).toBe("2026-11-28")
  })

  it("cumpleaños: sin una entrega que deje regalar el envío, solo el saludo, sin oferta", () => {
    const c = customer({ birthday: { raw: "--11-28", source: "chat" }, freeDeliveryOk: false })
    const [r] = to(plan([c]), "cumpleanos")
    expect(r!.text).toBe("¡Feliz cumpleaños, Ana! ¿Te muestro lo nuevo?")
    expect(r!.offer.freeDelivery).toBeUndefined()
    expect(r!.offer.priceCents).toBeUndefined()
    expect(r!.text).not.toMatch(/gratis/i)
  })

  it("vip: el precio que tendrá mañana con la promoción, un día antes; sin rebaja real, nada", () => {
    // Mañana, «Liquidación de verano» deja la zapatilla en S/ 120.
    const manana = (tomorrowCents: number): CampaignProduct => ({
      ...zapatilla,
      id: "p-zap-promo",
      variants: zapatilla.variants.map((v) => ({ ...v, tomorrowCents })),
      promotions: [
        {
          id: "promo-manana",
          name: "Liquidación de verano",
          percentOff: 5,
          startsOn: "2026-11-28",
          endsOn: "2026-12-06",
        },
      ],
    })
    const vip = customer({
      id: "c-vip",
      buys: [
        [5, zapatilla],
        [30, zapatilla],
        [60, zapatilla],
        [90, zapatilla],
        [120, zapatilla],
      ],
    })
    expect(vip.computed.segment).toBe("vip")
    const [r] = to(plan([vip], { products: [manana(12000)] }), "vip")
    expect(r!.offer).toMatchObject({
      priceCents: 12000,
      floorCents: 12000,
      promotionId: "promo-manana",
    })
    expect(r!.text).toContain("a S/ 120 en vez de S/ 129")
    expect(r!.text).not.toMatch(/antes S\/ 129/)
    expect(r!.offer.text).not.toMatch(/antes S\//)
    expect(r!.deadlineAt).toEqual(new Date("2026-11-29T05:00:00Z"))
    // Si con la promoción no queda más barato que hoy, no hay adelanto.
    expect(to(plan([vip], { products: [manana(12900)] }), "vip")).toHaveLength(0)
    // Si queda bajo el mínimo de hoy (S/ 119), hasta mañana no se puede cotizar: tampoco.
    expect(to(plan([vip], { products: [manana(10320)] }), "vip")).toHaveLength(0)
  })

  it("recuperar: en riesgo y llegó algo nuevo en su talla", () => {
    const risk = customer({
      buys: [
        [71, plataforma],
        [111, plataforma],
      ],
    })
    expect(risk.computed.segment).toBe("riesgo")
    const [r] = to(plan([risk]), "recuperar")
    expect(r).toMatchObject({
      ref: "p-plataforma",
      offer: { variantId: "v-plat-37", priceCents: 13900, floorCents: 12900 },
    })
    expect(r!.reason).toBe("compró sandalias hace 71 días y su ritmo es cada 40 · en riesgo")
    // En su talla: la 38 no tiene stock.
    expect(to(plan([{ ...risk, measure: "38" }]), "recuperar")).toHaveLength(0)
  })

  it("despertar: dormida y llegó algo nuevo en su talla", () => {
    const [r] = to(plan([dormant()]), "despertar")
    expect(r!.reason).toBe("no compra hace 120 días y compraba sandalias 37 · dormida")
    expect(r!.text).toBe(
      "Hola, Cecilia. Hace tiempo no te vemos por Calzados Rosa. Llegó sandalia de plataforma blanca en talla 37. ¿Te mando fotos?",
    )
  })

  it("nuevo: compró esa categoría y entró algo de esa categoría hace 7 días o menos", () => {
    const frequent = customer({
      buys: [
        [10, plataforma],
        [40, plataforma],
      ],
    })
    expect(frequent.computed.segment).toBe("frecuente")
    const [r] = to(plan([frequent]), "nuevo")
    expect(r!.reason).toBe("compró sandalias 2 veces y llegó sandalia de plataforma en talla 37")
    const viejo = { ...plataforma, createdAt: ago(8 * DAY) }
    expect(to(plan([frequent], { products: [viejo] }), "nuevo")).toHaveLength(0)
  })

  it("liquidación: pide rebaja o compra en liquidación y la promoción empezó hace 3 días o menos", () => {
    const busca = customer({
      computed: computedFor([
        { day: dayAgo(10), product: zapatilla, ceded: true },
        { day: dayAgo(40), product: zapatilla, ceded: true },
      ]),
    })
    expect(busca.computed.priceSensitivity).toBe("rebaja")
    const [r] = to(plan([busca]), "liquidacion")
    // El precio de hoy ya trae la promoción; el piso es ese mismo: no se rebaja más.
    expect(r!.offer).toMatchObject({ productId: "p-botas", priceCents: 8330, floorCents: 8330 })
    const vieja = { ...botas, promotions: [{ ...botas.promotions[0]!, startsOn: dayAgo(4) }] }
    expect(to(plan([busca], { products: [vieja] }), "liquidacion")).toHaveLength(0)
  })
})

describe("a quién nunca", () => {
  const why = (c: CampaignCustomer) => out(plan([c]), "despertar")[0]?.why
  it("pidió la baja", () =>
    expect(why({ ...dormant(), consent: "baja" })).toBe("Pidió que no le escriban"))
  it("no aceptó o no se le preguntó", () => {
    expect(why({ ...dormant(), consent: "no" })).toBe("No aceptó promociones todavía")
    expect(why({ ...dormant(), consent: "sin_preguntar" })).toBe("No aceptó promociones todavía")
  })
  it("solo escribió por Instagram o Messenger", () => {
    expect(why({ ...dormant(), whatsapp: null, channels: ["instagram"] })).toBe(
      "Solo escribió por Instagram: ahí no se le puede escribir primero",
    )
    expect(why({ ...dormant(), whatsapp: null, channels: ["messenger"] })).toBe(
      "Solo escribió por Messenger: ahí no se le puede escribir primero",
    )
  })
  it("una perdida: más de un año sin comprar", () => {
    // Aunque compró sandalias y llegó una nueva, a una perdida no se le escribe.
    const lost = customer({ buys: [[400, plataforma]] })
    expect(lost.computed.segment).toBe("perdida")
    const p = plan([lost])
    expect(Object.keys(chosen(p))).toHaveLength(0)
    expect(out(p, "nuevo")[0]?.why).toBe(
      "Más de un año sin comprar: escribirle arriesga tu número en Meta",
    )
  })
  it("tiene un reclamo abierto o un pedido en camino", () => {
    expect(why({ ...dormant(), waitingPerson: true })).toBe(
      "Tiene un reclamo abierto: espera a una persona",
    )
    expect(why({ ...dormant(), onTheWay: true })).toBe("Tiene un pedido en camino")
  })
  it("la quitó una persona: no vuelve", () => {
    const c = dormant()
    const removed = new Set([briefKey(c.id, "despertar", "p-plataforma")])
    expect(out(plan([c], { history: history({ removed }) }), "despertar")[0]?.why).toBe(
      "La quitaste tú",
    )
  })
  it("lo mismo ya escrito no se repite", () => {
    const c = dormant()
    const written = new Set([briefKey(c.id, "despertar", "p-plataforma")])
    const p = plan([c], { history: history({ written }) })
    expect(to(p, "despertar")).toHaveLength(0)
    expect(out(p, "despertar")).toHaveLength(0)
  })
})

describe("la prioridad y el tope", () => {
  const cart = {
    orderId: "o-cart",
    number: "0160",
    createdAt: ago(4 * HOUR),
    priceExpiresAt: null,
    totalCents: 12900,
    items: "Sandalia",
  }
  const cartAndNew = () =>
    customer({
      buys: [
        [10, plataforma],
        [40, plataforma],
      ],
      cart,
    })
  /** Dormida que cumple mañana: entra en «Cumpleaños» y en «Despertar». */
  const birthdayAndAsleep = () => ({
    ...dormant(),
    birthday: { raw: "--11-28", source: "chat" as const },
  })

  it("si entra en dos, gana la primera del orden: el cumpleaños antes que despertar", () => {
    const p = plan([birthdayAndAsleep()])
    expect(chosen(p)).toEqual({ "c-dormida": "cumpleanos" })
    expect(out(p, "despertar")[0]?.why).toBe("Tope: ya recibe «Cumpleaños» esta semana")
  })

  it("con tope de 2 por semana recibe las dos", () => {
    const p = plan([birthdayAndAsleep()], { rules: rules({ weekCap: 2 }) })
    expect(to(p, "cumpleanos")).toHaveLength(1)
    expect(to(p, "despertar")).toHaveLength(1)
  })

  it("el carrito es un aviso de su pedido: no cuenta en el tope ni pide el permiso de promociones", () => {
    // Con el carrito, lo nuevo sale igual (tope 1).
    const p = plan([cartAndNew()])
    expect(to(p, "carrito")).toHaveLength(1)
    expect(to(p, "nuevo")).toHaveLength(1)
    // Con el tope de la semana lleno, el carrito sale igual.
    const full = plan([cartAndNew()], {
      history: history({
        weekWritten: new Map([["c-ana", ["nuevo" as const]]]),
        monthWritten: new Map([["c-ana", 4]]),
      }),
    })
    expect(to(full, "carrito")).toHaveLength(1)
    expect(to(full, "nuevo")).toHaveLength(0)
    // Sin el permiso de promociones, sale el carrito y nada más; con su baja, nada.
    const noPromo = plan([{ ...cartAndNew(), consent: "sin_preguntar" }])
    expect(to(noPromo, "carrito")).toHaveLength(1)
    expect(out(noPromo, "nuevo")[0]?.why).toBe("No aceptó promociones todavía")
    expect(to(plan([{ ...cartAndNew(), consent: "baja" }]), "carrito")).toHaveLength(0)
    // Ni con un reclamo abierto.
    expect(to(plan([{ ...cartAndNew(), waitingPerson: true }]), "carrito")).toHaveLength(0)
    // Se estima con la tarifa de utilidad; 0 dentro de las 24 horas.
    expect(to(p, "carrito")[0]).toMatchObject({ costMicros: UTILITY, template: "sofi_carrito" })
    const recent = {
      ...cartAndNew(),
      whatsapp: { conversationId: "conv-ana", lastCustomerAt: ago(2 * HOUR) },
    }
    expect(to(plan([recent]), "carrito")[0]).toMatchObject({ costMicros: 0, template: null })
  })

  it("el mismo producto o la misma promoción no se le ofrece en otra campaña dentro de 14 días", () => {
    // Ya se le ofreció la sandalia de plataforma: «Despertar» no se la ofrece otra vez.
    const c = dormant()
    const offered = new Map([
      [c.id, { products: new Set(["p-plataforma"]), promotions: new Set<string>() }],
    ])
    const p = plan([c], { history: history({ offered }) })
    expect(to(p, "despertar")).toHaveLength(0)
    expect(out(p, "despertar")[0]?.why).toBe("Ya se le ofreció ese producto en los últimos 14 días")
    // En el mismo plan: «Recuperar» y «Lo nuevo» ofrecerían lo mismo; solo va la primera.
    const riesgo = customer({
      buys: [
        [71, plataforma],
        [111, plataforma],
      ],
    })
    const both = plan([riesgo], { rules: rules({ weekCap: 2 }) })
    expect(to(both, "recuperar")).toHaveLength(1)
    expect(to(both, "nuevo")).toHaveLength(0)
    // La misma promoción, aunque sea otro producto.
    const busca = customer({
      computed: computedFor([
        { day: dayAgo(10), product: zapatilla, ceded: true },
        { day: dayAgo(40), product: zapatilla, ceded: true },
      ]),
    })
    const promo = new Map([
      [busca.id, { products: new Set<string>(), promotions: new Set(["promo-lluvia"]) }],
    ])
    expect(
      out(plan([busca], { history: history({ offered: promo }) }), "liquidacion")[0]?.why,
    ).toBe("Ya se le ofreció esa promoción en los últimos 14 días")
  })

  it("lo ya escrito esta semana cuenta para el tope; el del mes también", () => {
    const c = dormant()
    const week = plan([c], {
      history: history({ weekWritten: new Map([[c.id, ["nuevo" as const]]]) }),
    })
    expect(out(week, "despertar")[0]?.why).toBe(
      "Tope: ya recibe «Lo nuevo, en su talla» esta semana",
    )
    const month = plan([c], { history: history({ monthWritten: new Map([[c.id, 4]]) }) })
    expect(out(month, "despertar")[0]?.why).toBe("Tope: ya recibió 4 mensajes este mes")
  })

  it("una campaña en pausa no ocupa el tope: le toca la siguiente", () => {
    const modes = { ...allAutonomous(), cumpleanos: "pausa" as const }
    const p = plan([birthdayAndAsleep()], { rules: rules({ modes }) })
    expect(to(p, "cumpleanos")[0]?.state).toBe("pausa")
    expect(to(p, "despertar")[0]?.state).toBe("sale")
  })
})

describe("el permiso y el presupuesto", () => {
  it("«Pedirme permiso» la deja esperando; con el sí de una persona sale", () => {
    const c = dormant()
    const modes = { ...allAutonomous(), despertar: "permiso" as const }
    expect(to(plan([c], { rules: rules({ modes }) }), "despertar")[0]?.state).toBe("espera_permiso")
    const held = new Map([
      [
        briefKey(c.id, "despertar", "p-plataforma"),
        { state: "planeado" as const, permitted: true, budgetOk: false },
      ],
    ])
    expect(
      to(plan([c], { rules: rules({ modes }), history: history({ held }) }), "despertar")[0]?.state,
    ).toBe("sale")
  })

  it("lo que pasa el presupuesto espera el sí; lo gratis de las 24 horas sale igual", () => {
    const paid = dormant()
    const gratis = {
      ...dormant(),
      id: "c-gratis",
      name: "Rocío Vega",
      whatsapp: { conversationId: "conv-r", lastCustomerAt: ago(2 * HOUR) },
    }
    const p = plan([paid, gratis], {
      rules: rules({ budgetMicros: 3000 * 10_000, usedMicros: 3000 * 10_000 - 100_000 }),
    })
    const byId = Object.fromEntries(to(p, "despertar").map((r) => [r.customerId, r]))
    expect(byId["c-dormida"]).toMatchObject({
      state: "espera_presupuesto",
      costMicros: RATE,
      template: "sofi_despertar",
    })
    expect(byId["c-gratis"]).toMatchObject({ state: "sale", costMicros: 0, template: null })
  })

  it("sin tarifa de Meta para su país el costo no se sabe: no sale sin el sí", () => {
    const [r] = to(plan([dormant()], { rateMicros: null }), "despertar")
    expect(r).toMatchObject({ state: "espera_presupuesto", costMicros: null })
  })

  it("el sí del permiso no se salta el presupuesto; el del presupuesto sí, aun sin tarifa", () => {
    const c = dormant()
    const key = briefKey(c.id, "despertar", "p-plataforma")
    const modes = { ...allAutonomous(), despertar: "permiso" as const }
    const full = rules({ modes, budgetMicros: 3000 * 10_000, usedMicros: 3000 * 10_000 })
    const permitted = new Map([
      [key, { state: "planeado" as const, permitted: true, budgetOk: false }],
    ])
    // Con el sí del permiso y el presupuesto lleno: espera el sí del presupuesto.
    expect(
      to(plan([c], { rules: full, history: history({ held: permitted }) }), "despertar")[0]?.state,
    ).toBe("espera_presupuesto")
    // Sin tarifa, tampoco sale con el sí del permiso.
    expect(
      to(
        plan([c], {
          rules: rules({ modes }),
          history: history({ held: permitted }),
          rateMicros: null,
        }),
        "despertar",
      )[0]?.state,
    ).toBe("espera_presupuesto")
    // Esperando el presupuesto con el permiso ya dado: no vuelve a pedir el permiso.
    const waiting = new Map([
      [key, { state: "espera_presupuesto" as const, permitted: true, budgetOk: false }],
    ])
    expect(
      to(plan([c], { rules: full, history: history({ held: waiting }) }), "despertar")[0]?.state,
    ).toBe("espera_presupuesto")
    // El sí del presupuesto: sale, también sin tarifa (y su costo queda sin saberse).
    const budgetOk = new Map([
      [key, { state: "planeado" as const, permitted: true, budgetOk: true }],
    ])
    expect(
      to(plan([c], { rules: full, history: history({ held: budgetOk }) }), "despertar")[0]?.state,
    ).toBe("sale")
    expect(
      to(plan([c], { history: history({ held: budgetOk }), rateMicros: null }), "despertar")[0],
    ).toMatchObject({ state: "sale", costMicros: null })
  })

  it("el costo: 0 dentro de las 24 horas, la tarifa después", () => {
    expect(messageCostMicros(ago(23 * HOUR), NOW, RATE)).toBe(0)
    expect(messageCostMicros(ago(25 * HOUR), NOW, RATE)).toBe(RATE)
    expect(messageCostMicros(null, NOW, RATE)).toBe(RATE)
    expect(messageCostMicros(null, NOW, null)).toBeNull()
  })
})

describe("lo que dice y lo que ofrece", () => {
  it("ninguna oferta baja del mínimo y ningún texto para ella nombra a Argos", () => {
    const all = [
      customer({
        id: "a",
        cart: {
          orderId: "o",
          number: "0160",
          createdAt: ago(4 * HOUR),
          priceExpiresAt: null,
          totalCents: 100,
          items: "x",
        },
      }),
      customer({ id: "b", purchases: [purchase(4, zapatilla, undefined, { delivered: 3 })] }),
      customer({ id: "c", purchases: [purchase(40, limpiador)] }),
      customer({ id: "d", birthday: { raw: "--11-28", source: "tienda" } }),
      customer({
        id: "e",
        buys: [
          [71, plataforma],
          [111, plataforma],
        ],
      }),
      { ...dormant(), id: "f" },
      customer({
        id: "g",
        buys: [
          [10, plataforma],
          [40, plataforma],
        ],
      }),
    ]
    const p = plan(all)
    const recipients = p.campaigns.flatMap((c) => c.to)
    expect(new Set(recipients.map((r) => r.action)).size).toBeGreaterThanOrEqual(6)
    for (const r of recipients) {
      expect(r.text).not.toMatch(/argos/i)
      expect(r.dont.length).toBeLessThanOrEqual(8)
      if (r.offer.variantId) {
        const variant = [zapatilla, limpiador, plataforma, botas]
          .flatMap((x) => x.variants)
          .find((v) => v.id === r.offer.variantId)!
        expect(r.offer.floorCents!).toBeGreaterThanOrEqual(variant.floorCents)
        expect(r.offer.priceCents!).toBeGreaterThanOrEqual(r.offer.floorCents!)
      }
    }
  })

  it("el horario de la tienda: de lunes a sábado, de 10 a 19", () => {
    const r = rules()
    expect(inStoreHours(r, TZ, NOW)).toBe(true)
    expect(inStoreHours(r, TZ, new Date("2026-11-27T14:59:00Z"))).toBe(false) // 09:59
    expect(inStoreHours(r, TZ, new Date("2026-11-28T00:00:00Z"))).toBe(false) // 19:00
    expect(inStoreHours(r, TZ, new Date("2026-11-29T17:00:00Z"))).toBe(false) // domingo
    expect(plan([dormant()], { now: new Date("2026-11-28T02:00:00Z") }).inHours).toBe(false)
  })
})
