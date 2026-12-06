import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { canAccess, ORG_ROLES, type Permission } from "@clinics/auth/permissions"
import { CLINICAL_PRODUCTS } from "@clinics/clinical"
import { describe, expect, it } from "vitest"
import { describeHelpScreen, exactHelpOption } from "./help.js"
import {
  HELP_TOPICS,
  helpGuideForRole,
  helpItemScreen,
  helpSmallTalk,
  helpTopicForScreen,
  helpWritePermissions,
  matchHelpTopics,
  PRODUCT_ONLY_SCREENS,
} from "./help-guide.js"
import { describeHelpSearch, helpBanks, measureHelpBank } from "./help-guide-suite.js"
import { helpTopicsFor } from "./products.js"

/**
 * La guía de Ariadna contra el código y contra lo que pregunta la gente. Sin
 * base de datos. El CI la corre en todo PR, aunque el cambio no toque servicios:
 * una pantalla que cambia de nombre no puede llegar a main con la guía atrasada.
 * Lo mismo para latidIA está en `medical/help.test.ts`.
 */
const ROOT = fileURLToPath(new URL("../../../../", import.meta.url))
const read = (file: string) => readFileSync(resolve(ROOT, file), "utf8").replace(/\r\n/g, "\n")

const APPS = ["dental-clinic", "medical-clinic", "optical-clinic"] as const
const treeOf = (app: string) =>
  new Set(
    [...read(`clinics/apps/${app}/src/routeTree.gen.ts`).matchAll(/fullPath: '([^']+)'/g)].map(
      (match) => (match[1] ?? "").replace(/\/$/, "") || "/",
    ),
  )

describe("la guía coincide con el código", () => {
  it.each(APPS)("cada tema apunta a una pantalla que existe en %s", (app) => {
    const routes = treeOf(app)
    const all = [...routes]
    for (const topic of HELP_TOPICS) {
      expect(routes.has(topic.path), `${topic.id} → ${topic.path} ya no es una pantalla`).toBe(true)
      // `alsoAt` es la raíz de otras direcciones: basta con que exista algo debajo.
      for (const path of topic.alsoAt ?? []) {
        expect(all.some((route) => route === path || route.startsWith(`${path}/`)), `${topic.id} → ${path} ya no existe`).toBe(true)
      }
    }
    expect(new Set(HELP_TOPICS.map((topic) => topic.id)).size).toBe(HELP_TOPICS.length)
    expect(new Set(HELP_TOPICS.map((topic) => topic.path)).size).toBe(HELP_TOPICS.length)
  })

  it.each(APPS)("toda pantalla de la clínica en %s tiene su tema", (app) => {
    const treeText = read(`clinics/apps/${app}/src/routeTree.gen.ts`)
    const screens = [...treeText.matchAll(/id: '\/_org\/[^']*'\s+path: '[^']*'\s+fullPath: '([^']+)'/g)].map((match) => (match[1] ?? "").replace(/\/$/, ""))
    expect(screens.length).toBeGreaterThan(30)
    const orphan = screens.filter((path) => !helpTopicForScreen(path) && !PRODUCT_ONLY_SCREENS.includes(path))
    expect(orphan).toEqual([])
  })

  it("lo que solo muestra un producto tiene su tema en la guía de ese producto", () => {
    for (const path of PRODUCT_ONLY_SCREENS) {
      const owners = CLINICAL_PRODUCTS.filter((product) => helpTopicsFor(product).some((topic) => topic.path === path))
      expect(owners.length, path).toBeGreaterThan(0)
      expect(HELP_TOPICS.some((topic) => topic.path === path), `${path} no va en la guía de odentIA`).toBe(false)
    }
  })

  it("toda entrada del menú y de Configuración tiene su tema, con el mismo nombre", () => {
    const entries = (source: string) =>
      [...source.matchAll(/label: "([^"]+)", to: "([^"]+)"/g)].map((match) => ({ label: match[1] ?? "", to: match[2] ?? "" }))
    const menu = [...entries(read("clinics/packages/clinic-app/src/routes/_org.tsx")), ...entries(read("clinics/packages/clinic-app/src/routes/_org/settings.tsx"))]
    expect(menu.length).toBeGreaterThan(20)
    for (const item of menu) {
      // Lo que solo muestra un producto se busca en su guía.
      const topics = PRODUCT_ONLY_SCREENS.includes(item.to) ? CLINICAL_PRODUCTS.flatMap((product) => helpTopicsFor(product)) : HELP_TOPICS
      const topic = topics.find((candidate) => candidate.path === item.to)
      expect(topic, `Falta el tema de ${item.label} (${item.to})`).toBeTruthy()
      // La entrada «Configuración» del menú lleva a su primera sección: vale el nombre de la sección o el del grupo.
      expect([topic?.title, topic?.menuLabel, topic?.parent], item.to).toContain(item.label)
    }
  })

  it("cada permiso que nombra un tema existe en la matriz", () => {
    for (const topic of HELP_TOPICS) {
      for (const permission of helpWritePermissions(topic)) {
        expect(ORG_ROLES.some((role) => canAccess(role, permission as Permission)), `${topic.id}: ${permission}`).toBe(true)
      }
    }
    const canChange = (role: string, id: string) =>
      helpWritePermissions(HELP_TOPICS.find((topic) => topic.id === id)!).some((permission) => canAccess(role, permission as Permission))
    // Quien trabaja con ventas renombra las etapas; recepción recibe lo que llega al inventario.
    expect(canChange("reception", "pipelines")).toBe(true)
    expect(canChange("reception", "inventario")).toBe(true)
    // Quien atiende trabaja en la página de sus pacientes, aunque no los registre.
    expect(canChange("clinician", "pacientes")).toBe(true)
  })
})

describeHelpSearch("odentIA", HELP_TOPICS)

// QA de formularios del 15 nov (K18, B8 de la entrega 7): «niño» en la pregunta de la mamá llevaba a
// Pacientes cualquier pregunta con un niño. Dicha entera, o con lo que se le pregunta, la sigue encontrando.
describe("la pregunta de la mamá no se lleva cualquier pregunta con un niño", () => {
  const top = (question: string) => matchHelpTopics(question, HELP_TOPICS)[0]
  it("«niño» suelto no la responde ni ancla Pacientes", () => {
    expect(top("le doy una cita a un niño el viernes")?.faq?.id).not.toBe("que-le-preguntan-a-la-mama-de-un-nino")
    expect(top("le doy una cita a un niño el viernes")?.topic.id).not.toBe("pacientes")
  })
  it("lo que se le pregunta a la mamá, sí", () => {
    for (const question of ["¿Qué le preguntan a la mamá de un niño?", "que le preguntan a la mama de un menor", "biberón y chupón"])
      expect(top(question)?.faq?.id, question).toBe("que-le-preguntan-a-la-mama-de-un-nino")
  })
})

describe("la solo lectura por falta de pago", () => {
  const faqsOf = (topicId: string) => HELP_TOPICS.find((topic) => topic.id === topicId)?.faqs ?? []
  const firstFaq = (question: string) => matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id ?? null

  it("cómo salir y qué pasa con un comprobante en revisión tienen su respuesta (QA del 11 nov)", () => {
    expect(firstFaq("Mi clínica está en solo lectura, ¿qué hago para volver a usarla?")).toBe("plan-y-pagos-solo-lectura")
    // Con el alta libre (ADR 0248) es la pregunta de toda clínica nueva.
    expect(firstFaq("¿qué pasa cuando se acabe mi prueba gratis?")).toBe("plan-y-pagos-fin-de-la-prueba")
    expect(firstFaq("¿cuánto voy a pagar y cuándo me cobran?")).toBe("plan-y-pagos-fin-de-la-prueba")
    expect(
      firstFaq("Subí mi comprobante antes de que venza el cargo y todavía dice en revisión. ¿Igual me pueden pasar a solo lectura?"),
    ).toBe("plan-y-pagos-comprobante-en-revision")
  })

  it("no promete una prórroga en solo lectura: solo la da un comprobante en los días de gracia (`registerSaasReceipt`)", () => {
    // Lo que dice que un comprobante da más días: solo vale en los días de gracia.
    const answers = faqsOf("plan-y-pagos").filter((faq) => /da (una prórroga|unos días más)/.test(faq.a))
    expect(answers.length).toBeGreaterThan(0)
    for (const faq of answers) expect(faq.a, faq.id).toMatch(/días de gracia/)
    expect(faqsOf("plan-y-pagos").find((faq) => faq.id === "plan-y-pagos-registrar-comprobante")?.a).toContain("en solo lectura ya no da días")
  })
})

// QA de la entrega 3 (14 nov): «me dice que salga sin guardar aunque ya guardé, ¿se perdió?» llevaba a cómo
// llenar un formulario, que no lo explica, y nombraba una marca que la pantalla no muestra.
describe("salir de un formulario que se guarda solo", () => {
  const firstFaq = (question: string) => matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id ?? null
  const faq = HELP_TOPICS.flatMap((topic) => topic.faqs ?? []).find((item) => item.id === "pacientes-formulario-salir-sin-guardar")

  it("la pregunta del equipo llega a su respuesta", () => {
    expect(firstFaq("Llené un formulario y me dice que salga sin guardar aunque ya guardé, ¿se perdió?")).toBe(
      "pacientes-formulario-salir-sin-guardar",
    )
    expect(firstFaq("¿Qué significa «Guardado, menos lo marcado»?")).toBe("pacientes-formulario-salir-sin-guardar")
  })

  it("explica cada estado y qué hace «Descartar y salir», con los nombres de la pantalla", () => {
    for (const words of ["«Guardado»", "«Guardado, menos lo marcado»", "«No se guardó»", "«¿Salir sin guardar?»", "«Seguir aquí»", "«Descartar y salir»"])
      expect(faq?.a).toContain(words)
    const all = HELP_TOPICS.flatMap((topic) => topic.faqs ?? []).map((item) => item.a).join(" ")
    expect(all).not.toContain("«Declarado por el paciente»")
  })
})

// QA del 14 nov: contado como lo vive la doctora, la Ayuda no llegaba a la recomendada.
describe("la opción recomendada del presupuesto", () => {
  const firstFaq = (question: string) => matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id ?? null
  const answer = HELP_TOPICS.flatMap((topic) => topic.faqs ?? []).find((faq) => faq.id === "ofrecer-dos-opciones")

  it.each([
    "opción recomendada",
    "cambiar la recomendada",
    "le sale marcada otra opción",
    "ya lo envié y la recomendada está mal",
  ])("«%s» la encuentra", (question) => {
    expect(firstFaq(question)).toBe("ofrecer-dos-opciones")
  })

  it("lo entregado se cambia con una revisión, no anulándolo", () => {
    expect(answer?.a).toContain("«Crear revisión»")
    expect(answer?.a).toMatch(/no con «Anular presupuesto»/)
  })
})

describe("saludar y agradecer", () => {
  it("se responden sin buscar", () => {
    expect(helpSmallTalk("Hola")).toContain("soy Ariadna")
    expect(helpSmallTalk("hola Ariadna")).toContain("soy Ariadna")
    expect(helpSmallTalk("¡Muchas gracias!")).toContain("De nada")
    expect(helpSmallTalk("Hola, ¿cómo cambio el logo?")).toBeNull()
  })
})

/** `desarrollo`, `control` y `final` ya se usaron para ajustar: no valen como medida, pero no pueden retroceder. */
describe("lo que se usó para ajustar", () => {
  it("no retrocede", () => {
    // Las 124 de siempre siguen sin fallos. Las 35 de odentIA que se sumaron el 2026-11-10 (lo nuevo de la guía y las de
    // dos partes) no se usaron para ajustar el buscador por palabras, que es solo el respaldo sin Jev: falla 13 de ellas.
    const desarrollo = measureHelpBank(helpBanks.desarrollo, HELP_TOPICS, "odentia")
    expect(desarrollo.bien).toBeGreaterThanOrEqual(138)
    expect(desarrollo.mal).toBeLessThanOrEqual(11)
    expect(desarrollo.noSabe).toBeLessThanOrEqual(2)
    expect(measureHelpBank(helpBanks.control, HELP_TOPICS).bien).toBeGreaterThanOrEqual(130)
    expect(measureHelpBank(helpBanks.final, HELP_TOPICS).bien).toBeGreaterThanOrEqual(85)
  })
})

/** El nombre fijo de cada respuesta: lo usan los videos, el registro y las mediciones. */
describe("cada respuesta tiene su nombre fijo", () => {
  it.each(CLINICAL_PRODUCTS)("único y bien escrito en la guía de %s", (product) => {
    const ids = helpTopicsFor(product).flatMap((topic) => (topic.faqs ?? []).map((faq) => faq.id))
    expect(ids.filter((id) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id))).toEqual([])
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
  })
})

// QA del 14 nov (H5 de desarrollo y el auditor): preguntas de «lo que dijo el paciente» que la guía no
// reconocía, sobre todo después de otra pregunta en la misma conversación.
describe("lo que dijo el paciente, con las palabras de quien pregunta", () => {
  const firstFaq = (question: string) => matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id ?? null
  it.each([
    ["El paciente puso algo mal, ¿cómo lo corrijo?", "pacientes-cuestionario-corregir-lo-que-puso"],
    ["¿Qué pasa cuando le doy Marcar como revisado?", "pacientes-cuestionario-respondio-antes-de-venir"],
    ["¿Qué significa que diga lo dijo ella sin revisar?", "pacientes-antecedentes-declaracion-original"],
    ["La mamá marcó que no tiene alergias, ¿cuenta como niega?", "pacientes-antecedentes-declaracion-original"],
  ])("«%s»", (question, faq) => {
    expect(firstFaq(question)).toBe(faq)
  })
  it("«El paciente puso algo mal, ¿cómo lo corrijo?» se reconoce tal cual, sin pasar por Jev ni por la pregunta anterior", () => {
    const exact = exactHelpOption("El paciente puso algo mal, ¿cómo lo corrijo?", HELP_TOPICS)
    expect(exact?.kind === "faq" ? exact.faq.id : null).toBe("pacientes-cuestionario-corregir-lo-que-puso")
  })
  it("no promete que lo revisado siga a la vista en la atención firmada", () => {
    const answer = HELP_TOPICS.flatMap((topic) => topic.faqs ?? []).find(
      (faq) => faq.id === "pacientes-cuestionario-respondio-antes-de-venir",
    )?.a
    expect(answer).not.toContain("sigue a la vista ahí")
    expect(answer).toContain("después de firmarla")
  })
})

// Revisión final de formularios del 15 nov (A8 del auditor, H8 de desarrollo): «¿dónde veo lo que respondió?»
// le daba a la odontóloga y a caja la respuesta de recepción, y a caja le prometía lo clínico.
describe("cada rol recibe la respuesta que es para él", () => {
  const faqs = HELP_TOPICS.flatMap((topic) => topic.faqs ?? [])
  const idsOf = (role: string) => new Set(helpGuideForRole(HELP_TOPICS, role).flatMap((topic) => (topic.faqs ?? []).map((faq) => faq.id)))
  const WHAT_SHE_SAID = ["pacientes-cuestionario-respondio-antes-de-venir", "recepcion-puedo-ver-lo-que-respondio", "caja-puedo-ver-lo-que-dijo-de-su-salud"]

  it.each([
    ["owner", "pacientes-cuestionario-respondio-antes-de-venir"],
    ["admin", "pacientes-cuestionario-respondio-antes-de-venir"],
    ["clinician", "pacientes-cuestionario-respondio-antes-de-venir"],
    ["reception", "recepcion-puedo-ver-lo-que-respondio"],
    ["cashier", "caja-puedo-ver-lo-que-dijo-de-su-salud"],
  ])("%s tiene una sola de las tres: la suya", (role, own) => {
    const ids = idsOf(role)
    expect(WHAT_SHE_SAID.filter((id) => ids.has(id))).toEqual([own])
  })

  it("cada permiso que nombra una respuesta existe en la matriz", () => {
    for (const faq of faqs) {
      const named = [faq.needs, faq.notFor?.has, faq.notFor?.lacks].flatMap((item) => (item === undefined ? [] : [item].flat()))
      for (const permission of named) expect(ORG_ROLES.some((role) => canAccess(role, permission as Permission)), `${faq.id}: ${permission}`).toBe(true)
    }
  })

  it("lo escrito igual que en la guía tampoco trae la de otro rol", () => {
    const exactId = (question: string, role: string) => {
      const option = exactHelpOption(question, helpGuideForRole(HELP_TOPICS, role))
      return option?.kind === "faq" ? option.faq.id : null
    }
    expect(exactId("¿Puedo ver lo que respondió?", "reception")).toBe("recepcion-puedo-ver-lo-que-respondio")
    expect(exactId("¿Puedo ver lo que respondió?", "clinician")).not.toBe("recepcion-puedo-ver-lo-que-respondio")
    expect(exactId("¿Dónde veo lo que respondió antes de venir?", "clinician")).toBe("pacientes-cuestionario-respondio-antes-de-venir")
    expect(exactId("¿Dónde veo lo que respondió antes de venir?", "cashier")).toBeNull()
  })

  it("la de caja no promete nada clínico ni sus alergias", () => {
    const cashier = faqs.find((faq) => faq.id === "caja-puedo-ver-lo-que-dijo-de-su-salud")
    expect(cashier?.a).toMatch(/^No:/)
    expect(cashier?.a).not.toContain("sí las ves")
  })
})

// Pendiente de la entrega 11 de formularios: en la atención, la Ayuda decía «Estás en la ficha de una persona»
// y «Llévame» sacaba a la lista de Pacientes.
describe("dentro de una persona", () => {
  const patients = HELP_TOPICS.find((topic) => topic.id === "pacientes")
  it("sabe si está en su atención, en su página o en la lista", () => {
    expect(helpItemScreen("/patients/p1/encounters/e1", patients)).toEqual({ label: "la atención", named: true })
    expect(helpItemScreen("/people/p1", patients)).toEqual({ label: "la ficha de una persona", named: false })
    expect(helpItemScreen("/people", patients)).toBeNull()
    expect(helpItemScreen("/agenda", HELP_TOPICS.find((topic) => topic.id === "agenda"))).toBeNull()
  })
  it("la Ayuda nombra la atención", () => {
    expect(describeHelpScreen("/patients/p1/encounters/e1").title).toBe("la atención")
    expect(describeHelpScreen("/people/p1").title).toBe("la ficha de una persona")
    expect(describeHelpScreen("/people").title).toBe("Pacientes")
  })
})

// Estudio de la atención del 16 nov (C9, C22 y las palabras de la novata): la Ayuda le explicaba
// «Nuevo paciente» al odontólogo, que no lo tiene, y no contestaba qué ve recepción de la atención.
describe("la Ayuda sabe del rol, de cada botón y de las palabras de la atención", () => {
  const faqOf = (question: string, role: string) => {
    const option = exactHelpOption(question, helpGuideForRole(HELP_TOPICS, role))
    return option?.kind === "faq" ? option.faq.id : null
  }

  it("«Nuevo paciente» solo a quien lo tiene; al odontólogo, a quién pedírselo", () => {
    expect(faqOf("¿Cómo registro un paciente nuevo?", "reception")).toBe("registro-paciente-nuevo")
    expect(faqOf("¿Cómo registro un paciente nuevo?", "owner")).toBe("registro-paciente-nuevo")
    expect(faqOf("¿Cómo registro un paciente nuevo?", "clinician")).toBe("registro-paciente-nuevo-lo-pide")
    expect(faqOf("¿Cómo registro un paciente nuevo?", "cashier")).toBe("registro-paciente-nuevo-lo-pide")
    const asked = HELP_TOPICS.flatMap((topic) => topic.faqs ?? []).find((faq) => faq.id === "registro-paciente-nuevo-lo-pide")
    expect(asked?.a).toContain("recepción")
    expect(asked?.a).not.toContain("«Nuevo paciente»")
  })

  it("recepción tiene su respuesta sobre la atención, y quien lee la historia no la recibe", () => {
    expect(faqOf("¿Puedo ver la atención de un paciente?", "reception")).toBe("recepcion-ver-atencion")
    expect(faqOf("¿Puedo ver la atención de un paciente?", "clinician")).toBeNull()
  })

  it.each([
    [
      "¿Cómo le reservo lo que aceptó, como la corona o la sesión que sigue?",
      "pacientes-reservar-lo-aceptado",
    ],
    [
      "¿Cómo doy por terminado un tratamiento antes de las sesiones previstas?",
      "pacientes-realizado-hoy-completar",
    ],
    // La atención agrupada (17 nov): el plan es el único lugar de cada tratamiento.
    ["¿Cómo hago hoy algo del plan?", "atencion-donde-hacerla-hoy"],
    ["¿Dónde anulo algo que registré mal?", "pacientes-anular-lo-registrado"],
    ["¿Dónde veo cómo le fue en la sesión anterior?", "pacientes-sesion-anterior-como-le-fue"],
    [
      "Llené la ficha de endodoncia, ¿tengo que poner otra vez el diagnóstico?",
      "pacientes-ficha-endodoncia-propone-diagnostico",
    ],
  ])("«%s» tiene su respuesta propia", (question, id) => {
    expect(faqOf(question, "owner")).toBe(id)
  })

  const WORDS = [
    "palabras-siglas-caries",
    "palabras-nts-188",
    "palabras-cie-10",
    "palabras-asa",
    "palabras-adenda",
    "palabras-inmutable",
    "palabras-liberarla",
    "palabras-lo-piensa",
    "palabras-indicado-hoy",
    "palabras-deshacer-quitar",
    "palabras-acto-libre",
    "palabras-presuntivo-definitivo",
  ]
  it("cada palabra de la atención se dice en una línea", () => {
    const faqs = HELP_TOPICS.flatMap((topic) => topic.faqs ?? [])
    for (const id of WORDS) {
      const faq = faqs.find((item) => item.id === id)
      expect(faq, id).toBeDefined()
      expect(faq!.a.length, id).toBeLessThanOrEqual(260)
    }
  })

  // QA final del 16 nov (Q20): lo que el auditor y la novata preguntaron con el modelo real y la
  // Ayuda no reconoció («no está en la guía», «no estoy segura»).
  it.each([
    ["¿Cuánta anestesia le puedo poner a un niño de 22 kg?", "pacientes-anestesia-dosis-maxima"],
    ["¿Puedo usar articaína en un niño de 3 años?", "pacientes-anestesia-articaina-ninos"],
    // «Hacerla hoy» y «Por decidir» se responden con lo que ya las explicaba: no otra respuesta suelta.
    ["¿Qué es Hacer hoy?", "atencion-donde-hacerla-hoy"],
    ["¿Qué significa Por decidir?", "palabras-lo-piensa"],
    ["¿Qué pasa si quito un tratamiento y le doy Deshacer?", "palabras-deshacer-quitar"],
    ["¿Qué significa inmutable?", "palabras-inmutable"],
    ["¿Qué es un acto libre?", "palabras-acto-libre"],
    ["¿Qué es Presuntivo y Definitivo?", "palabras-presuntivo-definitivo"],
    ["Acabo de atender a una paciente y quiero cerrar la atención, ¿cómo se hace?", "atencion-cerrar-finalizar"],
  ])("«%s» ya tiene respuesta", (question, id) => {
    expect(matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id).toBe(id)
  })

  it("a recepción y a caja no se les manda a la atención firmada ni se les explica un botón que no tienen", () => {
    const next = "Terminé y no sé si ya le reservaron la siguiente, ¿dónde lo veo?"
    expect(faqOf(next, "clinician")).toBe("termine-ya-reservaron-siguiente")
    expect(faqOf(next, "owner")).toBe("termine-ya-reservaron-siguiente")
    for (const role of ["reception", "cashier"]) {
      expect(faqOf(next, role), role).toBe("termine-ya-reservaron-siguiente-sin-atencion")
      // El «Completar» que tienen es el de los datos que faltan; el de terminar un tratamiento no está en su guía.
      const ids = helpGuideForRole(HELP_TOPICS, role).flatMap((topic) =>
        (topic.faqs ?? []).map((faq) => faq.id),
      )
      expect(ids, role).toContain("pacientes-completar-datos")
      expect(ids, role).not.toContain("pacientes-realizado-hoy-completar")
      expect(faqOf("¿Para qué sirve «Completar» junto a «Faltan datos»?", role), role).toBe(
        "pacientes-completar-datos",
      )
      expect(
        faqOf("¿Cómo doy por terminado un tratamiento antes de las sesiones previstas?", role),
        role,
      ).toBeNull()
    }
    expect(faqOf("para que sirve completar", "clinician")).toBe("pacientes-realizado-hoy-completar")
    const faqs = HELP_TOPICS.flatMap((topic) => topic.faqs ?? [])
    const reception = faqs.find((faq) => faq.id === "termine-ya-reservaron-siguiente-sin-atencion")
    expect(reception?.a).toMatch(/^En su página, en «Qué sigue»/)
    // La pantalla dice «Hecho hoy fuera del plan» y «hecha hoy», no «Hecho hoy» a secas.
    expect(faqs.filter((faq) => faq.a.includes("«Hecho hoy»")).map((faq) => faq.id)).toEqual([])
  })

  // La atención agrupada (17 nov): lo que desapareció de la pantalla no puede seguir en la Ayuda.
  it("la guía no nombra lo que la atención ya no tiene", () => {
    const old =
      /«Hoy viene a…»|«Realizado hoy»|«Registrar lo de hoy»|«Indicar un tratamiento»|«Hacerla hoy»|«Registrar la sesión»|«Continuar hoy»|«Iniciar sesión»|«Iniciar la primera sesión»|«Viene a su control»|«Continuar en la atención abierta»/
    const faqs = HELP_TOPICS.flatMap((topic) => topic.faqs ?? [])
    expect(faqs.filter((faq) => old.test(faq.a) || old.test(faq.q)).map((faq) => faq.id)).toEqual(
      [],
    )
  })

  it("al odontólogo que busca a alguien nuevo le dice a quién pedírselo", () => {
    expect(faqOf("¿Por qué no puedo registrar a un paciente nuevo?", "clinician")).toBe(
      "registro-paciente-nuevo-no-puedo",
    )
    expect(faqOf("¿Por qué no puedo registrar a un paciente nuevo?", "reception")).toBeNull()
    const asked = HELP_TOPICS.flatMap((topic) => topic.faqs ?? []).find(
      (faq) => faq.id === "registro-paciente-nuevo-no-puedo",
    )
    expect(asked?.a).toContain("Para registrar a alguien nuevo, pídeselo a recepción")
  })

  it.each([
    ["¿Qué es CDP?", "palabras-siglas-caries"],
    ["que es cdp", "palabras-siglas-caries"],
    ["¿Qué es la ASA?", "palabras-asa"],
    ["que es una adenda", "palabras-adenda"],
  ])("«%s» la responde la palabra, no una pantalla", (question, id) => {
    expect(matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id).toBe(id)
  })
})

// Clío en una consulta conversada (mesa del 20 nov 2026): las tres preguntas del acta llegan a su
// respuesta, con los nombres de la pantalla y sin nombrar decisiones internas. latidIA, en `medical/help.test.ts`.
describe("Clío en una consulta conversada", () => {
  it.each([
    ["¿Clío entiende si converso con el paciente?", "pacientes-dictado-conversar"],
    ["¿Dónde veo lo que se dijo en la consulta?", "pacientes-dictado-lo-que-se-dijo"],
    ["¿Cómo confirmo lo que el paciente dijo de su salud?", "pacientes-dictado-salud"],
    ["¿Cómo termino el dictado si escribo en vez de dictar?", "pacientes-dictado-terminar-escribiendo"],
    // Como lo preguntó la novata en la QA del 21 nov: antes, «No estoy segura de qué preguntas».
    ["como hago para que Clio escuche la consulta y me proponga lo que se registra", "pacientes-dictado-conversar"],
    ["como termino el dictado si escribo en vez de hablar", "pacientes-dictado-terminar-escribiendo"],
    ["el paciente dijo un medicamento y luego se corrigio, como dejo registrado lo que dijo de su salud", "pacientes-dictado-salud"],
    ["atiendo a un nino de 7 anos y responde su mama, como lo registro", "pacientes-dictado-conversar"],
    ["deje una atencion a medias y quiero volver a ella y ver que se dijo", "pacientes-dictado-lo-que-se-dijo"],
  ])("«%s» tiene su respuesta", (question, id) => {
    expect(matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id).toBe(id)
    const faq = HELP_TOPICS.flatMap((topic) => topic.faqs ?? []).find((item) => item.id === id)
    expect(faq?.a).not.toMatch(/ADR|decisión \d/)
  })

  it("la guía ya no nombra los textos de antes del dictado", () => {
    const faqs = HELP_TOPICS.flatMap((topic) => topic.faqs ?? [])
    expect(faqs.filter((faq) => /«Ver lo dictado»|«No pude usar esto»|Tu respaldo/.test(faq.a)).map((faq) => faq.id)).toEqual([])
  })
})

// QA del 22 nov (H9 de esta entrega, H10 del auditor): la Ayuda no conocía «No lo registro» ni «Llevar a
// su salud», y a «¿cómo cambio quién habló?» le daba la de corregir sugerencias.
describe("lo nuevo de la consulta conversada, con los nombres de la pantalla", () => {
  const firstFaq = (question: string) => matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id ?? null
  it.each([
    ["que hace el boton no lo registro en lo que dijo de su salud", "pacientes-dictado-no-lo-registro"],
    ["que hace llevar a su salud", "pacientes-dictado-llevar-a-su-salud"],
    ["clio puso que hablo la paciente pero era la mama como lo cambio", "pacientes-dictado-quien-hablo"],
  ])("«%s»", (question, faq) => {
    expect(firstFaq(question)).toBe(faq)
  })
  // Solo donde Clío dicta: vistIA no dicta y quita estas preguntas de su guía.
  it.each(CLINICAL_PRODUCTS.filter((product) => product !== "optical"))("en %s, cada respuesta en pocas palabras", (product) => {
    const ids = ["pacientes-dictado-no-lo-registro", "pacientes-dictado-llevar-a-su-salud", "pacientes-dictado-quien-hablo"]
    const faqs = helpTopicsFor(product).flatMap((topic) => topic.faqs ?? []).filter((faq) => ids.includes(faq.id))
    expect(faqs.map((faq) => faq.id).sort()).toEqual([...ids].sort())
    for (const faq of faqs) expect(faq.a.split(/\s+/).length, faq.id).toBeLessThanOrEqual(120)
  })
})

// QA del 26 nov (desarrollo, H9): sus tres preguntas no tenían respuesta («No estoy segura de qué preguntas»).
describe("lo nuevo de «el sistema solo sugiere», con las palabras de quien pregunta", () => {
  it.each([
    ["¿Cómo quito por voz un dato de salud?", "pacientes-dictado-quitar-salud"],
    ["como le digo a clio que el paciente no tiene diabetes", "pacientes-dictado-quitar-salud"],
    ["Clío puso una enfermedad que no tiene, ¿cómo la quito?", "pacientes-dictado-quitar-salud"],
    ["¿Qué pasa si anoto un signo vital fuera de lo habitual?", "pacientes-signo-fuera-de-lo-habitual"],
    ["anoté una temperatura de 29, ¿se guarda?", "pacientes-signo-fuera-de-lo-habitual"],
    ["por qué dice fuera de lo habitual en los signos vitales", "pacientes-signo-fuera-de-lo-habitual"],
  ])("«%s» tiene su respuesta", (question, id) => {
    expect(matchHelpTopics(question, HELP_TOPICS)[0]?.faq?.id).toBe(id)
  })
})
