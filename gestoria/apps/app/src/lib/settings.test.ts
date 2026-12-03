import { describe, expect, it } from "vitest"
import {
  CONFIG_HOME_PATH,
  type ConfigOverview,
  configEntryFor,
  configGroupsFor,
  configLines,
  configSectionOf,
  INTEGRATIONS_READY,
  namesIndex,
  notYoursText,
  SEARCH_INDEX,
  searchConfig,
  sectionById,
  setupProgress,
  toDoItems,
  toDoTitle,
} from "./settings"

/** Los permisos de cada rol, como los manda el servidor (`apps/api/src/permissions.ts`). */
const SALES = [
  "store.view",
  "team.view",
  "payments.view",
  "catalog.view",
  "sales.handle",
  "payments.confirm",
  "deliveries",
  "help.request",
  "notices.receive",
]
const ADMIN = [...SALES, "team.manage", "settings", "costs.view", "reports.view", "cash"]
const OWNER = [...ADMIN, "plan"]
const SUPPORT = ["store.view", "team.view", "payments.view", "catalog.view"]

type Seat = Parameters<typeof configGroupsFor>[0]
const owner: Seat = { role: "owner", permissions: OWNER }
const admin: Seat = { role: "admin", permissions: ADMIN }
const sales: Seat = { role: "sales", permissions: SALES }
const support: Seat = { role: "support", permissions: SUPPORT }

const labels = (store: Seat) =>
  configGroupsFor(store).flatMap((group) => group.items.map((item) => item.label))

describe("qué ve cada rol en Configuración", () => {
  it("el Dueño ve todo, con grupos de tarea; el Administrador, todo menos el plan", () => {
    expect(labels(owner)).toEqual([
      "Lo que falta",
      "Datos de la tienda",
      "Tu marca",
      "Cobros",
      "Entregas",
      "Cambios y devoluciones",
      "Integraciones",
      "Equipo y repartidores",
      "Avisos al celular",
      "Plan y pagos",
    ])
    expect(labels(admin)).not.toContain("Plan y pagos")
    expect(configGroupsFor(admin).map((g) => g.label)).toEqual([
      "Resumen",
      "Tu tienda",
      "Vender",
      "Conexiones",
      "Tu equipo",
      "Para ti",
    ])
  })

  it("Integraciones se ve en «Conexiones» para quien configura la tienda; Ventas y soporte no", () => {
    expect(INTEGRATIONS_READY).toBe(true)
    expect(
      configGroupsFor(owner)
        .find((g) => g.label === "Conexiones")
        ?.items.map((i) => i.label),
    ).toEqual(["Integraciones"])
    expect(labels(sales)).not.toContain("Integraciones")
    expect(labels(support)).not.toContain("Integraciones")
  })

  it("Configuración abre en «Lo que falta»; Ventas ve Cobros (solo mirar) y sus avisos", () => {
    expect(configEntryFor(owner)?.path).toBe(CONFIG_HOME_PATH)
    expect(labels(sales)).toEqual(["Cobros", "Avisos al celular"])
    expect(configEntryFor(sales)?.label).toBe("Cobros")
  })

  it("soporte mira lo que falta, la tienda, su equipo, cobros y entregas; sin Sofi ni el plan", () => {
    expect(labels(support)).toEqual([
      "Lo que falta",
      "Datos de la tienda",
      "Tu marca",
      "Cobros",
      "Entregas",
      "Equipo y repartidores",
    ])
  })

  it("cada apartado se encuentra por su ruta exacta", () => {
    expect(configSectionOf("/settings")?.label).toBe("Lo que falta")
    expect(configSectionOf("/settings/details")?.label).toBe("Datos de la tienda")
    expect(configSectionOf("/settings/brand")?.label).toBe("Tu marca")
    expect(configSectionOf("/settings/payment-methods")?.label).toBe("Cobros")
    expect(configSectionOf("/settings/notifications")?.label).toBe("Avisos al celular")
    expect(configSectionOf("/settings/returns")?.label).toBe("Cambios y devoluciones")
    expect(configSectionOf("/settings/otro")).toBeNull()
    expect(configSectionOf("/sofi")).toBeNull()
    expect(configSectionOf("/settings/sofi")).toBeNull()
    expect(
      configGroupsFor(owner)
        .find((g) => g.label === "Vender")
        ?.items.map((i) => i.label),
    ).toEqual(["Cobros", "Entregas", "Cambios y devoluciones"])
  })
})

/** Calzados Rosa: tiene casi todo; le falta la pasarela y probar a Sofi. */
const ROSA: ConfigOverview = {
  steps: [
    { step: "details", state: "hecho", skippable: false, sells: true },
    { step: "catalog", state: "hecho", skippable: false, sells: true },
    { step: "payments", state: "hecho", skippable: false, sells: true },
    { step: "deliveries", state: "hecho", skippable: false, sells: true },
    { step: "chats", state: "pronto", skippable: false, sells: true },
    { step: "sofi", state: "falta", skippable: true, sells: true },
    { step: "team", state: "hecho", skippable: true, sells: false },
  ],
  fiscal: { country: "PE", taxRegime: null },
  brand: { publicName: "Calzados Rosa", brandColor: "#be185d", logo: true, link: "calzadosrosa" },
  catalog: { products: 32, withStock: 30 },
  payments: [
    { name: "Yape", typeCode: "68", collection: "proof" },
    { name: "Plin", typeCode: "68", collection: "proof" },
    { name: "Efectivo", typeCode: "10", collection: "on_delivery" },
  ],
  paymentLink: null,
  deliveries: [
    {
      name: "Reparto en Lima",
      type: "DeliveryModeOwnFleet",
      cost: "by_zone",
      zones: 2,
      districts: 12,
      acceptsPayOnDelivery: true,
    },
    {
      name: "Recojo en la tienda",
      type: "OnSitePickup",
      cost: "free",
      zones: 0,
      districts: 0,
      acceptsPayOnDelivery: false,
    },
    {
      name: "Shalom",
      type: "ParcelService",
      cost: "negotiated",
      zones: 0,
      districts: 0,
      acceptsPayOnDelivery: false,
    },
  ],
  slots: 3,
  returnPolicy: {
    saved: true,
    exchanges: true,
    exchangeDays: 7,
    returns: true,
    returnDays: 7,
    returnMoney: "credit",
  },
  team: {
    members: 3,
    invitations: 1,
    couriers: ["Kevin"],
    names: ["Lucía Torres", "Mario Huamán", "Rosa Quispe"],
    supportAsks: 1,
  },
  sofi: { enabled: true, tried: false, toAnswer: 0, toReview: 0 },
  whatsapp: { displayNumber: null },
  plan: {
    name: "Emprende",
    status: "active",
    creditLeftCents: 1035,
    currency: "USD",
    toPay: false,
  },
}

const STORE = { name: "Calzados Rosa", country: "PE", currency: "PEN" }

/** Tortas Carmen: recién creada, con su país y su Yape. */
const CARMEN: ConfigOverview = {
  ...ROSA,
  steps: ROSA.steps.map((s) => ({
    ...s,
    state:
      s.step === "details" || s.step === "payments"
        ? "hecho"
        : s.step === "chats"
          ? "pronto"
          : "falta",
  })),
  brand: { publicName: null, brandColor: null, logo: false, link: null },
  catalog: { products: 0, withStock: 0 },
  payments: [{ name: "Yape", typeCode: "68", collection: "proof" }],
  deliveries: [],
  slots: 0,
  returnPolicy: {
    saved: false,
    exchanges: true,
    exchangeDays: 7,
    returns: true,
    returnDays: 7,
    returnMoney: "credit",
  },
  team: { members: 1, invitations: 0, couriers: [], names: ["Carmen Huanca"], supportAsks: 0 },
  sofi: { enabled: false, tried: false, toAnswer: 0, toReview: 0 },
  whatsapp: null,
  plan: null,
}

describe("lo que falta para vender", () => {
  it("se marca con los pasos del servidor y cada pendiente trae su botón", () => {
    const { selling, more } = toDoItems(ROSA, STORE)
    expect(selling.map((i) => [i.id, i.state])).toEqual([
      ["datos", "hecho"],
      ["catalogo", "hecho"],
      ["pagos", "hecho"],
      ["entregas", "hecho"],
      ["sofi", "falta"],
    ])
    // Tu marca, el RUC y el link de pago no frenan la venta: van aparte y no son una falta.
    expect(more.map((i) => [i.id, i.state])).toEqual([
      ["marca", "hecho"],
      ["fiscal", "opcional"],
      ["link", "opcional"],
    ])
    const link = more.find((i) => i.id === "link")
    expect(link?.action).toEqual({
      label: "Conectar pasarela",
      path: "/settings/integrations/mercado-pago",
    })
    expect(link?.detail).toContain("Yape y Plin")
    // Los chats todavía dicen «Muy pronto»: Sofi no vende sola, y el título no lo promete.
    expect(toDoTitle(ROSA.steps)).toBe("Para vender te falta 1 cosa")
    const withChats = ROSA.steps.map((s) =>
      s.step === "chats" ? { ...s, state: "hecho" as const } : s,
    )
    expect(toDoTitle(withChats)).toBe("Para que Sofi venda sola te falta 1 cosa")
  })

  it("Inicio y Configuración cuentan igual: sin lo de «Muy pronto» ni lo que no frena la venta", () => {
    // Rosa: el equipo hecho no suma; los chats no cuentan. 4 de 5.
    expect(setupProgress(ROSA.steps)).toEqual({ done: 4, total: 5, left: 1 })
    // Carmen: país y Yape. Invitar al equipo falta, pero no frena la venta.
    expect(setupProgress(CARMEN.steps)).toEqual({ done: 2, total: 5, left: 3 })
    const carmen = toDoItems(CARMEN, { ...STORE, name: "Tortas Carmen" })
    expect(carmen.selling.filter((i) => i.state === "falta").map((i) => i.id)).toEqual([
      "catalogo",
      "entregas",
      "sofi",
    ])
    // En modo prueba la pasarela no cobra pedidos: queda por terminar, sin frenar la venta.
    const testing = toDoItems(
      { ...ROSA, paymentLink: { provider: "mercadopago", mode: "test", state: "conectada" } },
      STORE,
    ).more.find((i) => i.id === "link")
    expect(testing).toMatchObject({ state: "opcional", action: { label: "Terminar" } })
    expect(testing?.detail).toContain("modo prueba")
    expect(
      configLines(
        { ...ROSA, paymentLink: { provider: "mercadopago", mode: "test", state: "conectada" } },
        STORE,
      ).pagos,
    ).toMatchObject({ status: "Mercado Pago en prueba", pending: true })
    expect(toDoTitle(CARMEN.steps)).toBe("Para vender te faltan 3 cosas")
  })

  it("un link de pago sin pasarela no es una forma de cobrar", () => {
    const onlyLink: ConfigOverview = {
      ...CARMEN,
      // El servidor no manda el link sin pasarela (`chargingPaymentsIn`) ni da el paso por hecho.
      payments: [],
      steps: CARMEN.steps.map((s) => (s.step === "payments" ? { ...s, state: "falta" } : s)),
    }
    const payments = toDoItems(onlyLink, STORE).selling.find((i) => i.id === "pagos")
    expect(payments).toMatchObject({ state: "falta", action: { label: "Agregar un medio" } })
    expect(payments?.detail).not.toContain("Pago en línea")
    expect(configLines(onlyLink, STORE).pagos).toMatchObject({ status: "Falta", pending: true })
  })

  it("con todo listo lo dice; sin Sofi, «para vender»", () => {
    const done: ConfigOverview = {
      ...ROSA,
      paymentLink: { provider: "mercadopago", mode: "live", state: "conectada" },
      steps: ROSA.steps.map((s) => (s.step === "sofi" ? { ...s, state: "saltado" } : s)),
    }
    const { selling } = toDoItems(done, STORE)
    expect(selling.find((i) => i.id === "sofi")?.state).toBe("saltado")
    expect(setupProgress(done.steps).left).toBe(0)
    expect(toDoTitle(done.steps)).toBe("Tienes todo para vender")
  })

  it("soporte ve el paso de Sofi, que cuenta igual (sin botón: no cambia nada)", () => {
    const supportView: ConfigOverview = { ...ROSA, sofi: null }
    expect(toDoItems(supportView, STORE).selling.map((i) => i.id)).toContain("sofi")
  })
})

describe("el RUC, que nunca frena una venta", () => {
  const fiscal = (country: string | null, taxRegime: ConfigOverview["fiscal"]["taxRegime"]) =>
    toDoItems({ ...ROSA, fiscal: { country, taxRegime } }, STORE).more.find(
      (i) => i.id === "fiscal",
    )

  it("va en «Para vender más» hasta que responde; «Todavía no tengo RUC» ya es responder", () => {
    expect(fiscal("PE", null)).toMatchObject({ state: "opcional", action: { label: "Completar" } })
    expect(fiscal("PE", "no_ruc")).toMatchObject({
      state: "hecho",
      detail: "Dijiste que todavía no tienes RUC.",
    })
    expect(fiscal("PE", "rus")?.detail).toBe("Con RUC, en Nuevo RUS.")
    // Fuera de Perú gestorIA no separa impuestos: no se pregunta.
    expect(fiscal("BO", null)).toBeUndefined()
    expect(fiscal(null, null)).toBeUndefined()
    // Nunca cuenta como falta.
    expect(setupProgress(ROSA.steps)).toEqual({ done: 4, total: 5, left: 1 })
  })

  it("la línea de Datos de la tienda dice el nombre, el RUC y la moneda", () => {
    const line = (taxRegime: ConfigOverview["fiscal"]["taxRegime"], currency = "PEN") =>
      configLines({ ...ROSA, fiscal: { country: "PE", taxRegime } }, { ...STORE, currency }).datos
        ?.summary
    expect(line("no_ruc")).toBe("Calzados Rosa · Sin RUC · Soles")
    expect(line("rmt")).toBe("Calzados Rosa · MYPE Tributario · Soles")
    expect(line(null, "USD")).toBe("Calzados Rosa · Dólares")
  })
})

describe("lo que se dice a quien abre una parte ajena", () => {
  it("dice la verdad para cada rol", () => {
    expect(notYoursText(admin, sectionById("plan")).title).toBe(
      "El plan y los pagos los ve el Dueño",
    )
    expect(notYoursText(support, sectionById("sofi")).title).toBe(
      "Soporte de gestorIA no mira esta parte",
    )
    expect(notYoursText(sales, sectionById("marca")).title).toBe(
      "Esto lo cambian el Dueño y el Administrador",
    )
    expect(notYoursText(owner, null).title).toBe("Esta parte no está en Configuración")
  })
})

describe("cómo está cada parte", () => {
  it("cada parte en una línea, con su punto si tiene algo pendiente", () => {
    const lines = configLines(ROSA, STORE)
    expect(lines.pagos).toMatchObject({
      summary: "Yape y Plin con captura · Efectivo al recibir",
      status: "Sin pasarela",
      // Sin pasarela se vende igual: lo dice, sin punto.
      pending: false,
    })
    // El nombre que ya dice cómo se cobra no lo repite.
    const named = configLines(
      {
        ...ROSA,
        payments: [
          { name: "Yape", typeCode: "68", collection: "proof" },
          { name: "Efectivo al recibir", typeCode: "10", collection: "on_delivery" },
        ],
      },
      STORE,
    )
    expect(named.pagos?.summary).toBe("Yape con captura · Efectivo al recibir")
    expect(lines.entregas).toMatchObject({
      summary: "Reparto en Lima · recojo en tienda · Shalom",
      status: "12 distritos en 2 zonas",
      pending: false,
    })
    expect(lines.equipo).toMatchObject({
      summary: "3 personas · 1 invitación por aceptar · Kevin reparte",
      status: "Soporte pide mirar",
      pending: true,
    })
    // Lo pendiente va junto a su punto; el estado de siempre, en la línea.
    expect(lines.sofi).toMatchObject({ summary: "Encendida", status: "Sin probar", pending: true })
    // La política de cambios: sus tres sí o no y si Sofi ya la usa.
    expect(lines.politica).toMatchObject({
      summary: "Cambio hasta 7 días · devolución hasta 7 días, con saldo a favor",
      status: "Sofi la usa",
      pending: false,
    })
    expect(lines.marca).toMatchObject({ status: "Lista", pending: false })
    expect(lines.plan?.summary).toContain("Plan Emprende")
    expect(lines.plan?.status).toBe("Activa")
    expect(lines.plan?.pending).toBe(false)
  })

  it("el plan con un cobro por pagar lleva su punto", () => {
    const owing = configLines({ ...ROSA, plan: { ...ROSA.plan!, toPay: true } }, STORE)
    expect(owing.plan).toMatchObject({ status: "Por pagar", pending: true })
    const late = configLines(
      { ...ROSA, plan: { ...ROSA.plan!, status: "grace", toPay: true } },
      STORE,
    )
    expect(late.plan).toMatchObject({ status: "Pago pendiente", pending: true })
  })

  it("sin plan conocido ni Sofi (soporte), esas líneas no se dibujan", () => {
    const lines = configLines({ ...ROSA, plan: null, sofi: null }, STORE)
    expect(lines.plan).toBeUndefined()
    expect(lines.sofi).toBeUndefined()
  })
})

describe("el buscador de Configuración", () => {
  const entries = [...SEARCH_INDEX, ...namesIndex(ROSA)]
  const find = (query: string, store: Seat = owner) =>
    searchConfig(query, store, entries).map((r) => `${r.text} › ${r.section.label}`)

  it("encuentra lo nuevo de Datos de la tienda con sus palabras", () => {
    for (const word of ["ruc", "razón social"])
      expect(find(word)[0]).toBe("RUC, razón social y dirección fiscal › Datos de la tienda")
    for (const word of ["igv", "impuesto", "régimen"])
      expect(find(word)).toContain("IGV y régimen › Datos de la tienda")
    for (const word of ["moneda", "soles", "dólares"])
      expect(find(word)).toContain("Moneda › Datos de la tienda")
    expect(find("instagram")).toContain("WhatsApp de ventas, correo y redes › Datos de la tienda")
    expect(find("número de pedido")[0]).toBe("Letras del número de pedido › Datos de la tienda")
  })

  it("encuentra lo que hay dentro de cada parte, con las palabras de quien vende", () => {
    expect(find("yape")).toEqual(
      expect.arrayContaining([
        "Yape › Cobros",
        "Yape, Plin y transferencias › Cobros",
        "Cobrar en línea › Integraciones",
        "Pago al recibir por forma de entrega › Entregas",
      ]),
    )
    // Lo que se llama igual va primero.
    expect(find("yape")[0]).toBe("Yape › Cobros")
    expect(find("shalom")).toEqual(["Shalom › Entregas", "Envío por agencia › Entregas"])
    expect(find("envío gratis")[0]).toBe("Envío gratis y descuento del envío › Entregas")
    expect(find("google maps")).toEqual(["Probar una dirección › Entregas"])
    expect(find("punto de despacho")).toEqual(["Desde dónde despachas › Entregas"])
    expect(find("horario")).toEqual(
      expect.arrayContaining([
        "Hora de la tienda › Datos de la tienda",
        "Franjas de entrega › Entregas",
      ]),
    )
  })

  it("los enlaces a Sofi salen hacia Tus agentes, con los mismos permisos", () => {
    expect(sectionById("sofi")).toMatchObject({
      path: "/sofi",
      needs: "settings",
      support: false,
    })
    expect(searchConfig("probar a Sofi", owner, entries)[0]?.section.path).toBe("/sofi")
    expect(searchConfig("sofi", sales, entries)).toEqual([])
    expect(toDoItems(ROSA, STORE).selling.find((item) => item.id === "sofi")?.action.path).toBe(
      "/sofi",
    )
  })

  it("sin tildes ni mayúsculas, y por los nombres que guardó la tienda", () => {
    expect(find("ENVIO GRATIS")[0]).toBe("Envío gratis y descuento del envío › Entregas")
    expect(find("kevin")).toEqual(["Kevin · repartidor › Equipo y repartidores"])
    expect(find("rosa q")).toEqual(["Rosa Quispe › Equipo y repartidores"])
  })

  it("solo busca en lo que ve quien está, y nada sin escribir", () => {
    expect(find("sofi", support)).toEqual([])
    // Lo del plan no sale a quien no tiene «plan».
    expect(find("plan", admin).filter((r) => r.endsWith("Plan y pagos"))).toEqual([])
    expect(find("avisos", sales)).toEqual(["Avisos al celular › Avisos al celular"])
    expect(find("   ")).toEqual([])
    expect(find("whatsapp")).toEqual([
      "WhatsApp de la tienda › Integraciones",
      "WhatsApp de ventas, correo y redes › Datos de la tienda",
    ])
    // Soporte no ve Integraciones: solo lo de Datos de la tienda, que mira.
    expect(find("whatsapp", support)).toEqual([
      "WhatsApp de ventas, correo y redes › Datos de la tienda",
    ])
  })
})

it("el buscador abre la conexión de Mercado Pago y mantiene el permiso", () => {
  const matches = searchConfig("mercado pago", owner, SEARCH_INDEX)
  expect(matches.length).toBeGreaterThan(0)
  for (const match of matches)
    expect(match.section.path).toBe("/settings/integrations/mercado-pago")
  expect(searchConfig("mercado pago", sales, SEARCH_INDEX)).toEqual([])
  expect(configSectionOf("/settings/integrations/mercado-pago")?.needs).toBe("settings")
})

it("Integraciones distingue WhatsApp conectado de Mercado Pago caído", () => {
  const lines = configLines(
    {
      ...ROSA,
      whatsapp: { displayNumber: "+447700900850" },
      paymentLink: { provider: "mercadopago", mode: "live", state: "sin_permiso" },
    },
    STORE,
  )
  expect(lines.integraciones?.summary).toContain("WhatsApp +447700900850: Conectado")
  expect(lines.integraciones?.summary).toContain("Mercado Pago: Se cayó")
  expect(lines.integraciones?.status).not.toBe("Conectado")
})
