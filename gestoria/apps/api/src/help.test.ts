/**
 * La guía de la Ayuda (entrega 7, tablero 19), sin base: que cada respuesta diga bien quién puede,
 * que no nombre lo que no existe y que lleve a pantallas que existen.
 */

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { type HelpAskAnswer, helpAskQuestion } from "@odentia/contract"
import { describe, expect, it } from "vitest"
import {
  HELP_GUIDE,
  HELP_SCREENS,
  HELP_WORDS,
  helpAnswerFor,
  helpReplyOf,
  helpReplyWithoutAriadna,
  helpScreenOf,
  helpScreenView,
  helpTopics,
  storePath,
  whoCan,
} from "./help.js"
import { ROLE_NAMES, ROLE_PERMISSIONS } from "./permissions.js"

const faqs = HELP_GUIDE.flatMap((group) => group.faqs)

/** Lo que muestran la app del equipo, la vitrina y gestorIA Reparto. */
function webSource(): string {
  const read = (root: string, recursive: boolean) =>
    readdirSync(root, { recursive, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
      .map((file) => readFileSync(join(root, file), "utf8"))
  return [
    ...read(fileURLToPath(new URL("../../app/src/", import.meta.url)), true),
    ...read(fileURLToPath(new URL("../../storefront/src/", import.meta.url)), true),
    // Solo sus archivos de arriba: `node_modules` no cuenta.
    ...read(fileURLToPath(new URL("../../reparto-android/", import.meta.url)), false),
  ].join("\n")
}

describe("la guía", () => {
  it("cada pregunta tiene su nombre fijo, único, y cada tema sus preguntas", () => {
    const ids = faqs.map((faq) => faq.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const group of HELP_GUIDE) expect(group.faqs.length, group.id).toBeGreaterThan(0)
    for (const faq of faqs) {
      expect(faq.id, faq.id).toMatch(/^[a-z0-9-]+$/)
      expect(faq.a.length, faq.id).toBeGreaterThan(0)
    }
  })

  it("quién puede sale de los permisos, nunca del texto", () => {
    expect(whoCan("plan")).toBe("Dueño")
    expect(whoCan("settings")).toBe("Dueño y Administrador")
    expect(whoCan("payments.confirm")).toBe("Dueño, Administrador y Ventas")
    for (const faq of faqs) {
      const named = (["owner", "admin", "sales"] as const).filter((role) =>
        whoCan(faq.needs).includes(ROLE_NAMES[role]),
      )
      const allowed = (["owner", "admin", "sales"] as const).filter((role) =>
        ROLE_PERMISSIONS[role].includes(faq.needs),
      )
      expect(named, faq.id).toEqual(allowed)
      // Las respuestas no nombran roles: si cambia la matriz, no dicen otra cosa que «Lo pueden hacer».
      for (const text of [faq.q, ...faq.a])
        expect(text, faq.id).not.toMatch(/\b(Dueño|Administrador|Ventas)\b/)
    }
  })

  it("no nombra decisiones internas", () => {
    for (const faq of faqs)
      for (const text of [faq.q, ...faq.a])
        expect(text, faq.id).not.toMatch(/\bADR\b|decisión \d|issue|lienzo|tablero/i)
  })

  it("lo que pone entre comillas es lo que dice la pantalla de hoy", () => {
    const source = webSource()
    for (const faq of faqs)
      for (const text of [faq.q, ...faq.a])
        for (const [, quoted] of text.matchAll(/«([^»]+)»/g))
          expect(source.includes(quoted as string), `${faq.id}: «${quoted}»`).toBe(true)
  })

  it("lleva a pantallas que existen", () => {
    const routes = readFileSync(
      fileURLToPath(new URL("../../app/src/routeTree.gen.ts", import.meta.url)),
      "utf8",
    )
    // Las direcciones de la tienda, como las arma Start desde `app/src/routes/`.
    const inStore = (path: string) => `/s/$id${path === "/" ? "" : path}`
    for (const screen of Object.values(HELP_SCREENS).map((one) => one.path)) {
      const full = inStore(screen)
      expect(routes.includes(`'${full}'`) || routes.includes(`'${full}/'`), screen).toBe(true)
    }
    // La Ayuda es el panel de la cabecera: ya no tiene página.
    expect(routes.includes(`'${inStore("/ayuda")}'`)).toBe(false)
  })

  it("viaja entera a Ariadna como el acuerdo la pide: un tema por pantalla, con sus preguntas", () => {
    const guide = helpTopics()
    expect(() =>
      helpAskQuestion.parse({
        question: "¿Cómo subo un producto?",
        screen: "/",
        previous: null,
        guide,
      }),
    ).not.toThrow()
    expect(guide.map((topic) => topic.id)).toEqual(Object.keys(HELP_SCREENS))
    expect(guide.flatMap((topic) => topic.faqs)).toHaveLength(faqs.length)
    expect(guide.find((topic) => topic.id === "marca")).toMatchObject({
      path: "/settings/brand",
      title: "Tu marca",
      parent: "Configuración",
    })
    expect(guide.find((topic) => topic.id === "pedidos")?.parent).toBeNull()
    // Los párrafos van unidos, tal cual.
    const passTo = guide.flatMap((topic) => topic.faqs).find((faq) => faq.id === "pasar-a")
    expect(passTo?.a).toBe(faqs.find((faq) => faq.id === "pasar-a")?.a.join("\n\n"))
  })
})

const STORE = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2401"

describe("la pantalla donde está", () => {
  it("es la de la ruta dentro de la tienda, la más precisa", () => {
    expect(storePath(`/s/${STORE}/orders?order=p-1`, STORE)).toBe("/orders")
    // La página de un pedido y su cajón son de Pedidos: la Ayuda de ahí habla de pedidos.
    expect(helpScreenOf(storePath(`/s/${STORE}/orders/p-1?do=empacar`, STORE))).toBe("pedidos")
    expect(storePath(`/s/${STORE}`, STORE)).toBe("/")
    expect(helpScreenOf("/")).toBe("inicio")
    expect(helpScreenOf("/catalog")).toBe("catalogo")
    // La ficha de un producto tiene su pantalla, con sus preguntas.
    expect(helpScreenOf("/catalog/prod-1")).toBe("producto")
    // Configuración abre en «Lo que falta»; Datos de la tienda tiene su ruta.
    expect(helpScreenOf("/settings")).toBe("configuracion")
    expect(helpScreenOf("/settings/details")).toBe("datos")
    expect(helpScreenOf("/settings/brand")).toBe("marca")
    expect(helpScreenOf("/sofi")).toBe("sofi")
    expect(HELP_SCREENS.sofi.path).toBe("/sofi")
    expect(HELP_SCREENS.sofi.purpose).toContain("en Tus agentes")
    expect(helpScreenOf("/customers/cl-1")).toBe("clientes")
    expect(helpScreenOf("/no-existe")).toBeNull()
  })

  it("«Probar como clienta», abierto al lado de la ficha, tiene su pantalla y sus preguntas", () => {
    // La web manda el panel abierto con la ruta; lo demás tras `#` no cuenta.
    expect(storePath(`/s/${STORE}/catalog/prod-1#probar-como-clienta`, STORE)).toBe(
      "/catalog/prod-1#probar-como-clienta",
    )
    expect(storePath(`/s/${STORE}/catalog/prod-1#otra-cosa`, STORE)).toBe("/catalog/prod-1")
    expect(helpScreenOf("/catalog/prod-1#probar-como-clienta")).toBe("probar")
    expect(helpScreenOf("/catalog#probar-como-clienta")).toBe("catalogo")
    const view = helpScreenView("owner", "/catalog/prod-1#probar-como-clienta")
    expect(view.title).toBe("Probar como clienta")
    expect(view.suggestions).toContain("¿Un pedido de prueba entra a Pedidos o mueve el stock?")
    // Lo que dice de un pedido de prueba es lo que pasa: no entra a Pedidos ni gasta su número.
    const reply = HELP_GUIDE.flatMap((g) => g.faqs).find((f) => f.id === "probar-no-es-venta")!
    expect(reply.a.join(" ")).toContain("no entra a Pedidos")
    expect(reply.a.join(" ")).toContain("no gasta el número")
  })

  it("sugiere hasta tres preguntas de esa pantalla que su rol puede hacer", () => {
    const owner = helpScreenView("owner", "/orders")
    expect(owner.title).toBe("Pedidos")
    expect(owner.suggestions).toHaveLength(3)
    // A Ventas no se le sugiere lo que no puede hacer, aunque abra la pantalla: del catálogo, solo
    // responder lo que Sofi no supo y ver la vista previa, que están en la ficha.
    expect(helpScreenView("sales", "/catalog")).toEqual({ title: "Catálogo", suggestions: [] })
    // En la ficha, Ventas ve lo que sí puede: el simulador, lo que Sofi no supo y la vista previa.
    expect(helpScreenView("sales", "/catalog/prod-1")).toEqual({
      title: "Ficha del producto",
      suggestions: [
        "¿Cuánto cobraría Sofi por un producto?",
        "Sofi no supo responder algo de un producto, ¿cómo se lo enseño?",
        "¿Cómo se ve mi producto en la vitrina y en la web?",
      ],
    })
    expect(helpScreenView("owner", "/catalog/prod-1").suggestions[0]).toBe(
      "¿Cómo guardo los cambios de un producto?",
    )
    // A Ventas no le dice que no puede usar el simulador.
    expect(helpAnswerFor("sales", STORE, "faq:simulador")?.restriction).toBeNull()
    expect(helpScreenView("sales", "/")).toEqual({
      title: "Inicio",
      suggestions: ["¿Qué me toca hacer hoy?", "¿Cómo cambio de tienda o creo otra tienda?"],
    })
    // Soporte solo mira: nada de pedidos que hacer.
    expect(helpScreenView("support", "/orders").suggestions).toEqual([])
    expect(helpScreenView("owner", "/customers").title).toBe("Clientes")
    expect(helpScreenView("owner", "/no-existe")).toEqual({ title: null, suggestions: [] })
  })

  it("«Cargar muchos» tiene su pantalla; «Nuevo producto», la suya, con borrador", () => {
    // «Nuevo producto» tiene su página; en el catálogo sigue siendo el catálogo.
    expect(helpScreenOf("/catalog/new")).toBe("agregar")
    // El panel no tiene dirección propia: en el catálogo sigue siendo el catálogo.
    expect(helpScreenOf("/catalog")).toBe("catalogo")
    const load = helpScreenView("owner", "/catalog/import")
    expect(load.title).toBe("Cargar muchos")
    expect(load.suggestions[0]).toBe("¿Cómo cargo muchos productos con sus fotos de una vez?")
    // En el catálogo se sugiere cómo subir un producto; en su página, cómo hacerlo desde las fotos.
    expect(helpScreenView("owner", "/catalog").suggestions).toContain(
      "¿Cómo subo un producto con tallas y stock?",
    )
    expect(helpScreenView("owner", "/catalog/new").suggestions).toContain(
      "¿Cómo agrego un producto desde sus fotos?",
    )
    const topics = helpTopics()
    const add = topics.find((t) => t.id === "agregar")!
    expect(add.title).toBe("Nuevo producto")
    expect(add.faqs.map((f) => f.id)).toEqual(
      expect.arrayContaining(["agregar-desde-fotos", "que-hace-la-ia", "agregar-sin-guardar"]),
    )
    expect(topics.find((t) => t.id === "cargar")!.faqs.map((f) => f.id)).toEqual(
      expect.arrayContaining(["cargar-muchos", "cargar-no-crear", "juntar-con-ia"]),
    )
    // Su respuesta dice dónde, y el enlace lleva a su página.
    expect(helpAnswerFor("owner", STORE, "faq:agregar-desde-fotos")).toMatchObject({
      where: "Nuevo producto",
      path: `/s/${STORE}/catalog/new`,
    })
    expect(helpAnswerFor("owner", STORE, "faq:cargar-muchos")).toMatchObject({
      where: "Cargar muchos",
      path: `/s/${STORE}/catalog/import`,
    })
  })

  it("a quien no configura la tienda le explica por qué en Configuración solo ve Cobros y sus avisos", () => {
    const why = "¿Por qué en Configuración solo veo Cobros y mis avisos?"
    expect(helpScreenView("sales", "/settings/notifications").suggestions).toContain(why)
    // A quien sí la configura no se le pregunta.
    expect(helpScreenView("owner", "/settings/notifications").suggestions).not.toContain(why)
    expect(helpScreenView("admin", "/settings/notifications").suggestions).not.toContain(why)
    // Soporte no tiene avisos: tampoco se le pregunta.
    expect(helpScreenView("support", "/settings/notifications").suggestions).not.toContain(why)
    // Y la respuesta le dice a quién pedírselo.
    expect(helpAnswerFor("sales", STORE, "faq:configuracion-sin-permiso")?.restriction).toContain(
      "Dueño y Administrador",
    )
  })
})

describe("cada respuesta para el rol de quien pregunta", () => {
  it("Ventas sabe qué no puede, a quién pedírselo, y no va a lo que no abre", () => {
    expect(helpAnswerFor("sales", STORE, "faq:pago-por-confirmar")).toEqual({
      topicId: "pedidos",
      where: "Pedidos",
      text: faqs.find((faq) => faq.id === "pago-por-confirmar")?.a.join("\n\n"),
      path: `/s/${STORE}/orders`,
      restriction: null,
    })
    // El stock lo cambian Dueño y Administrador; el catálogo sí lo puede abrir.
    expect(helpAnswerFor("sales", STORE, "faq:cambiar-stock")).toMatchObject({
      path: `/s/${STORE}/catalog`,
      restriction:
        "Con tu rol (Ventas) no se puede: pídeselo a quien sí puede. Lo pueden hacer: Dueño y Administrador.",
    })
    expect(helpAnswerFor("sales", STORE, "faq:reportes")).toMatchObject({ path: null })
    expect(helpAnswerFor("sales", STORE, "faq:plan")).toMatchObject({
      path: null,
      restriction:
        "Con tu rol (Ventas) no se puede: pídeselo a quien sí puede. Lo puede hacer: Dueño.",
    })
    expect(helpAnswerFor("sales", STORE, "faq:te-toca")?.path).toBe(`/s/${STORE}`)
  })

  it("la página del pedido, su cajón, «Te toca», los filtros, «¿Cuánto llegó?» y empacar", () => {
    const text = (id: string) => faqs.find((faq) => faq.id === id)?.a.join(" ") ?? ""
    expect(text("pagina-pedido")).toContain("«El seguimiento»")
    expect(text("cajon-pedido")).toContain("«Que Sofi le avise»")
    expect(text("cajon-pedido")).toContain("sin enviar")
    expect(text("te-toca-pedidos")).toContain("«Te toca»")
    expect(text("lista-pedidos")).toContain("«Repartidor»")
    expect(text("pago-por-confirmar")).toContain("«¿Cuánto llegó?»")
    expect(text("empacar")).toContain("«Listo: se lo di a»")
    // Empacar es de quien entrega: Ventas también, el Dueño también.
    expect(helpAnswerFor("sales", STORE, "faq:empacar")).toMatchObject({
      path: `/s/${STORE}/orders`,
      restriction: null,
    })
    // Ningún texto promete que se envió ni que algo se hace con un solo toque.
    for (const id of ["pagina-pedido", "cajon-pedido", "te-toca-pedidos", "empacar"])
      expect(text(id)).not.toMatch(/un toque|se envió|le llegó el aviso/)
  })

  it("el Dueño puede todo y va a todo; el Administrador, todo menos el plan", () => {
    for (const faq of faqs) {
      const answer = helpAnswerFor("owner", STORE, `faq:${faq.id}`)
      expect(answer?.restriction, faq.id).toBeNull()
      expect(answer?.path, faq.id).not.toBeNull()
    }
    expect(helpAnswerFor("admin", STORE, "faq:plan")).toMatchObject({ path: null })
    expect(helpAnswerFor("admin", STORE, "faq:cambiar-stock")?.restriction).toBeNull()
  })

  it("soporte, que solo mira, no va a los pedidos y sabe que no puede", () => {
    expect(helpAnswerFor("support", STORE, "faq:anotar-pedido")).toMatchObject({
      path: null,
      restriction: expect.stringContaining("Con tu rol (Soporte de gestorIA) no se puede"),
    })
    expect(helpAnswerFor("support", STORE, "faq:agregar-producto")).toMatchObject({
      path: `/s/${STORE}/catalog`,
    })
  })

  it("lo que no es de la guía no se responde", () => {
    expect(helpAnswerFor("owner", STORE, "faq:no-existe")).toBeNull()
    expect(helpAnswerFor("owner", STORE, "tema:no-existe")).toBeNull()
    expect(helpAnswerFor("owner", STORE, "tema:toString")).toBeNull()
  })
})

describe("lo que respondió Ariadna, hecho texto", () => {
  const ASK = "0c6f7f4e-4d1b-4f43-9f4f-0b8a9b1f3a11"
  const answer = (parts: Partial<HelpAskAnswer>): HelpAskAnswer => ({
    askId: ASK,
    via: "jev",
    verdict: "ninguna",
    shown: [],
    offered: [],
    written: null,
    ...parts,
  })

  it("seguro: cada respuesta con su pantalla, y la redactada si vino", () => {
    const reply = helpReplyOf(
      answer({
        verdict: "seguro",
        shown: ["faq:cambiar-stock", "tema:pedidos"],
        written: "Unido.",
      }),
      "sales",
      STORE,
    )
    expect(reply).toMatchObject({
      askId: ASK,
      kind: "guia",
      written: "Unido.",
      argos: false,
      basedOn: "La guía de gestorIA: Ficha del producto y Pedidos.",
    })
    expect(reply.answers.map((one) => [one.where, one.path])).toEqual([
      ["Ficha del producto", `/s/${STORE}/catalog`],
      ["Pedidos", `/s/${STORE}/orders`],
    ])
    expect(reply.answers[0]?.restriction).toContain("Lo pueden hacer: Dueño y Administrador.")
    expect(reply.answers[1]?.text).toBe(HELP_SCREENS.pedidos.purpose)
  })

  it("seguro con ids que no son de la guía no inventa: no está", () => {
    expect(
      helpReplyOf(answer({ verdict: "seguro", shown: ["faq:otra"] }), "owner", STORE),
    ).toMatchObject({ kind: "nada", say: HELP_WORDS.notInGuide, answers: [] })
  })

  it("duda: las preguntas para elegir, tal cual", () => {
    const reply = helpReplyOf(
      answer({ verdict: "duda", offered: ["faq:link-de-pago", "tema:pagos"] }),
      "owner",
      STORE,
    )
    expect(reply).toMatchObject({ kind: "duda", say: HELP_WORDS.doubt })
    expect(reply.choices).toEqual([
      { question: "¿Cómo le mando un link de pago?", where: "Pedidos" },
      { question: "¿Para qué sirve Cobros?", where: "Cobros" },
    ])
  })

  it("ninguna: no está en la guía", () => {
    expect(helpReplyOf(answer({}), "owner", STORE)).toMatchObject({
      kind: "nada",
      say: HELP_WORDS.notInGuide,
    })
  })

  it("datos: a Reportes si su rol lo ve; si no, a quién pedírselo", () => {
    expect(helpReplyOf(answer({ verdict: "datos" }), "admin", STORE)).toMatchObject({
      kind: "datos",
      argos: false,
      answers: [{ where: "Reportes", path: `/s/${STORE}/reports` }],
    })
    const sales = helpReplyOf(answer({ verdict: "datos" }), "sales", STORE)
    expect(sales).toMatchObject({ kind: "datos", argos: false, answers: [] })
    expect(sales.say).toContain("Pídeselo a quien ve Reportes: Dueño y Administrador.")
  })

  it("sin Ariadna, solo una pregunta exacta de la guía; lo demás no se inventa", () => {
    const exact = helpReplyWithoutAriadna(
      "como subo un producto con tallas y stock",
      "owner",
      STORE,
      "local-1",
    )
    expect(exact).toMatchObject({
      askId: "local-1",
      kind: "guia",
      written: null,
      answers: [{ where: "Catálogo", path: `/s/${STORE}/catalog` }],
    })
    expect(
      helpReplyWithoutAriadna("¿Cómo subo un producto?", "owner", STORE, "local-2"),
    ).toMatchObject({ kind: "nada", say: "Ahora no puedo buscar bien en la guía.", answers: [] })
    expect(
      helpReplyWithoutAriadna("¿Cómo habilito las facturas?", "owner", STORE, "local-3"),
    ).toMatchObject({
      kind: "guia",
      answers: [{ where: "Integraciones", path: `/s/${STORE}/settings/integrations` }],
    })
  })
})

describe("las preguntas de Argos", () => {
  const argos = HELP_GUIDE.find((group) => group.id === "argos")?.faqs ?? []

  it("van a su pantalla, que abre quien ve Reportes", () => {
    expect(argos.map((faq) => faq.id)).toEqual(["argos-que-manda", "argos-como-salen"])
    for (const faq of argos) expect(faq.screen, faq.id).toBe("argos")
    expect(HELP_SCREENS.argos.opens).toBe("reports.view")
    expect(helpScreenOf("/argos")).toBe("argos")
  })

  it("decidir es de quien tiene `argos.decide`; la guía del envío es de Reportes", () => {
    expect(argos.find((f) => f.id === "argos-que-manda")?.needs).toBe("argos.decide")
    expect(argos.find((f) => f.id === "argos-como-salen")?.needs).toBe("reports.view")
    expect(whoCan("argos.decide")).toBe("Dueño y Administrador")
  })

  it("explica la ventana de 24 horas y que lo escrito sin conexión no sale después", () => {
    const sending = argos.find((f) => f.id === "argos-como-salen")!
    expect(sending.a.join(" ")).toMatch(/24 horas.*plantilla.*no se envía al volver a conectar/)
    for (const faq of argos)
      for (const text of [faq.q, ...faq.a])
        expect(text, faq.id).not.toMatch(/se envi[óo]|\benviad[oa]s?\b/i)
  })
})

describe("las preguntas de la guía", () => {
  // La Ayuda contesta por la pregunta exacta: dos iguales harían que una pantalla reciba la
  // respuesta de otra (pasó con «¿Qué es la app propia de Meta?» en los tres canales).
  it("no se repiten", () => {
    const seen = new Map<string, string>()
    for (const faq of HELP_GUIDE.flatMap((group) => group.faqs)) {
      const key = faq.q
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
      expect(seen.get(key), `${faq.id} repite la pregunta de ${seen.get(key)}`).toBeUndefined()
      seen.set(key, faq.id)
    }
  })
})
