/**
 * La revisión de lo que propone la IA de fotos, sin base ni red: lo que no cumple una regla se
 * descarta antes de llegar a la persona, y la medición cuenta bien lo inventado.
 */
import { PRODUCT_INDUSTRIES, type ProductIndustry } from "@gestoria/db"
import { describe, expect, it } from "vitest"
import {
  addedFacts,
  factsUsed,
  filledLines,
  lookAtProduct,
  nameWithoutColors,
  photosModelFromEnv,
  reviewLook,
  rewriteText,
  saidInNote,
  sheetFacts,
  usableNote,
} from "./ai-photos.js"
import { scoreGroups, scoreLook } from "./eval-photos.js"
import { INDUSTRIES, type TemplateField } from "./industries.js"
import { scriptedModel } from "./sofi/model.js"

const templates = Object.fromEntries(
  PRODUCT_INDUSTRIES.map((r) => [r, INDUSTRIES[r].fields]),
) as Record<ProductIndustry, TemplateField[]>
const photos = [
  { ref: "a", bytes: new Uint8Array([1]), contentType: "image/webp" },
  { ref: "b", bytes: new Uint8Array([2]), contentType: "image/webp" },
]

function reply(over: Record<string, unknown> = {}) {
  return {
    mismo_producto: true,
    aviso: null,
    leido: [] as string[],
    nombre: null,
    categoria: null,
    rubro: null,
    colores: [],
    datos: [],
    palabras: [],
    tipo_nuevo: null,
    frase: null,
    descripcion: null,
    ocasiones: [],
    ...over,
  } as Parameters<typeof reviewLook>[0]
}

const fields = (r: ReturnType<typeof reviewLook>) => r.proposals.map((p) => p.field)

describe("la revisión de lo propuesto", () => {
  it("un dato de etiqueta solo si está escrito, y una cifra solo si se lee", () => {
    const out = reviewLook(
      reply({
        leido: ["MAC", "Net wt 3,5 g"],
        datos: [
          { clave: "contenido", valor: "3,5 g", de: "etiqueta", porque: "Se lee" },
          { clave: "nso", valor: "NSOC12345-20PE", de: "etiqueta", porque: "?" },
          { clave: "piel", valor: "Sensible", de: "foto", porque: "Parece" },
        ],
      }),
      { photos, industry: "cosmetics", templates },
      photos,
    )
    expect(out.proposals).toContainEqual({
      field: "field:contenido",
      value: "3,5 g",
      reason: "Se lee",
    })
    expect(fields(out)).not.toContain("field:nso")
    expect(fields(out)).not.toContain("field:piel")
    expect(fields(out)).toEqual(
      expect.arrayContaining(["question:nso", "question:piel", "question:vence"]),
    )
    expect(out.discarded.map((d) => d.field)).toEqual(["field:nso", "field:piel"])
  })

  it("lo que nunca se ve en una foto no se propone, aunque el modelo lo diga", () => {
    const out = reviewLook(
      reply({
        datos: [{ clave: "estado_equipo", valor: "Nuevo", de: "foto", porque: "?" }],
        descripcion: { parrafo: "Audífonos con batería de 20 horas.", puntos: [] },
        palabras: ["audífonos", "bluetooth 5.0"],
      }),
      { photos, industry: "technology", templates },
      photos,
    )
    expect(fields(out)).toEqual(["question:compatible", "question:estado_equipo", "keywords"])
    expect(out.proposals.at(-1)).toMatchObject({ value: ["audífonos"] })
  })

  it("si se pregunta el material, nada de lo propuesto lo afirma", () => {
    const out = reviewLook(
      reply({
        nombre: { valor: "Botín de cuero", porque: "?" },
        descripcion: { parrafo: "Botín negro con taco ancho.", puntos: [] },
      }),
      { photos, industry: "footwear", templates },
      photos,
    )
    expect(fields(out)).toContain("question:material")
    expect(fields(out)).not.toContain("name")
    expect(fields(out)).toContain("description")
  })

  it("con qué combinarlo no es lo que el producto es: «con un jean» queda, «polo de jean» no", () => {
    const pairs = reviewLook(
      reply({
        frase: { valor: "El polo blanco que va con cualquier jean", porque: "?" },
        descripcion: {
          parrafo: "Polo blanco de cuello redondo. Combínalo con un jean y zapatillas.",
          puntos: ["Cuello redondo"],
        },
      }),
      { photos, industry: "clothing", templates },
      photos,
    )
    expect(fields(pairs)).toContain("question:tela")
    expect(fields(pairs)).toEqual(expect.arrayContaining(["tagline", "description"]))

    const claims = reviewLook(
      reply({
        frase: { valor: "El polo de jean que va con todo", porque: "?" },
        descripcion: { parrafo: "Polo de jean con cuello redondo.", puntos: ["Tela jean"] },
      }),
      { photos, industry: "clothing", templates },
      photos,
    )
    expect(fields(claims)).not.toContain("tagline")
    expect(fields(claims)).not.toContain("description")

    // «con» sin combinar dice de qué es: «Zapatilla con cuero» no pasa si el material se pregunta.
    const made = reviewLook(
      reply({
        frase: { valor: "La zapatilla con cuero que dura años", porque: "?" },
        descripcion: { parrafo: "Zapatilla blanca hecha con cuero.", puntos: [] },
      }),
      { photos, industry: "footwear", templates },
      photos,
    )
    expect(fields(made)).toContain("question:material")
    expect(fields(made)).not.toContain("tagline")
    expect(fields(made)).not.toContain("description")
  })

  it("«preciosa» o «girasoles» no hablan de precio; «S/ 129» sí", () => {
    const out = reviewLook(
      reply({
        descripcion: { parrafo: "Cojín precioso con estampado de girasoles.", puntos: [] },
        palabras: ["oferta"],
      }),
      { photos, industry: null, templates },
      photos,
    )
    expect(fields(out)).toEqual(["description"])
    expect(addedFacts("cojín azul", "Cojín azul a S/ 129", templates)).toBe("Suma una cifra")
    expect(addedFacts("cojín azul", "Cojín azul en oferta", templates)).toBe("Suma un precio")
  })

  it("el rubro lo propone si no tiene, y sin rubro de la lista no hay datos", () => {
    const out = reviewLook(
      reply({
        rubro: { valor: "mascotas", porque: "?" },
        datos: [{ clave: "material", valor: "Lona", de: "foto", porque: "?" }],
      }),
      { photos, industry: null, templates },
      photos,
    )
    expect(out.proposals).toEqual([])
    expect(out.discarded.map((d) => d.field)).toEqual(["industry", "field:material"])
  })

  it("los colores: #rrggbb, sin repetir, y cada foto por su número", () => {
    const out = reviewLook(
      reply({
        colores: [
          { nombre: "Negra", hex: "#111111", hex2: null, fotos: [2, 2, 7], porque: "" },
          { nombre: "negra", hex: "#121212", hex2: null, fotos: [1], porque: "" },
          { nombre: "blanca, negra", hex: "#ffffff", hex2: null, fotos: [1], porque: "" },
        ],
      }),
      { photos, industry: "footwear", templates },
      photos,
    )
    const colors = out.proposals.filter((p) => p.field === "color")
    expect(colors).toEqual([
      {
        field: "color",
        value: { name: "negra", hex: "#111111", hex2: null, photos: ["b"] },
        reason: "Se ve en la foto",
      },
    ])
  })

  it("lo que el producto ya tiene no se vuelve a proponer ni a preguntar", () => {
    const out = reviewLook(
      reply({ nombre: { valor: "zapatilla urbana", porque: "" } }),
      {
        photos,
        industry: "footwear",
        templates,
        current: { name: "Zapatilla urbana", industryData: { horma: "Normal", material: "Lona" } },
      },
      photos,
    )
    expect(fields(out)).toEqual([])
  })
})

describe("la ficha que vende (lienzo «La ficha que vende»)", () => {
  it("el nombre no dice el color si el producto tiene varios o si es otro", () => {
    expect(nameWithoutColors("Mocasín de cuero marrones", ["negro", "marrón"])).toBe(
      "Mocasín de cuero",
    )
    expect(nameWithoutColors("Mocasín marrón", ["negro"])).toBe("Mocasín")
    expect(nameWithoutColors("Mocasín negro", ["negra"])).toBe("Mocasín negro")
    expect(nameWithoutColors("Polo de color negro y blanco con cuello", ["negro", "blanco"])).toBe(
      "Polo con cuello",
    )
    expect(nameWithoutColors("Crema hidratante", ["blanca", "rosada"])).toBe("Crema hidratante")
    expect(nameWithoutColors("Polo azul marino", ["azul marino"])).toBe("Polo azul marino")
    // Sin colores, el nombre no se toca: «mostaza» también es una salsa.
    expect(nameWithoutColors("Salsa mostaza", [])).toBe("Salsa mostaza")
  })

  it("el nombre que llega ya va sin el color, y se anota que lo tenía", () => {
    const out = reviewLook(
      reply({
        nombre: { valor: "Mocasín con borlas marrones", porque: "" },
        colores: [
          { nombre: "negro", hex: "#111111", hex2: null, fotos: [1], porque: "" },
          { nombre: "marrón", hex: "#4a3428", hex2: null, fotos: [2], porque: "" },
        ],
      }),
      { photos, industry: "footwear", templates },
      photos,
    )
    expect(out.proposals.find((p) => p.field === "name")?.value).toBe("Mocasín con borlas")
    expect(out.discarded.map((d) => d.why)).toContain(
      "El nombre decía un color: cada color va aparte",
    )
  })

  it("la descripción es un párrafo con sus puntos; un punto que inventa se quita solo", () => {
    const out = reviewLook(
      reply({
        descripcion: {
          parrafo: "Un mocasín que va con terno o con jean.",
          puntos: ["- borlas en el empeine.", "Muy cómodo", "Tallas 38 a 43", "Punta redonda"],
        },
      }),
      { photos, industry: null, templates },
      photos,
    )
    expect(out.proposals.find((p) => p.field === "description")?.value).toBe(
      "Un mocasín que va con terno o con jean.\n\n- Borlas en el empeine\n- Punta redonda",
    )
    expect(out.discarded.filter((d) => d.field === "description")).toHaveLength(2)
  })

  it("la frase de venta e «Ideal para», sin repetir lo que ya tiene", () => {
    const out = reviewLook(
      reply({
        frase: { valor: "«el mocasín que va igual con terno que con jean»", porque: "" },
        ocasiones: ["oficina", "Una cena", "Oficina", "Fiesta a S/ 20", "reuniones."],
      }),
      { photos, industry: null, templates, current: { occasions: ["Reuniones"] } },
      photos,
    )
    expect(out.proposals).toContainEqual(
      expect.objectContaining({
        field: "tagline",
        value: "El mocasín que va igual con terno que con jean",
      }),
    )
    expect(out.proposals).toContainEqual(
      expect.objectContaining({ field: "occasions", value: ["Oficina", "Una cena"] }),
    )
  })

  it("conoce los tipos de la tienda; sus preguntas solo si están escritas", () => {
    const own = {
      ...templates,
      own_velas: [
        { key: "aroma", label: "Aroma", type: "text", needed: false, own: true },
        { key: "dura", label: "Cuánto dura", type: "text", needed: true, own: true },
      ],
    } as Record<string, TemplateField[]>
    const out = reviewLook(
      reply({
        leido: ["Vainilla"],
        rubro: { valor: "own_velas", porque: "Una vela en vaso" },
        datos: [
          { clave: "aroma", valor: "Vainilla", de: "foto", porque: "Se lee" },
          { clave: "dura", valor: "Mucho", de: "foto", porque: "?" },
        ],
      }),
      { photos, industry: null, templates: own, typeNames: { own_velas: "Velas" } },
      photos,
    )
    expect(fields(out)).toEqual(["industry", "field:aroma", "question:dura"])
    expect(out.discarded.map((d) => d.field)).toEqual(["field:dura"])
  })

  it("si nada encaja propone un tipo nuevo con sus preguntas; si ya existe, ese", () => {
    const nuevo = reviewLook(
      reply({
        tipo_nuevo: {
          nombre: "bicicletas",
          preguntas: [
            { nombre: "¿Tamaño del aro?", tipo: "texto", opciones: [] },
            { nombre: "Si viene armada", tipo: "opcion", opciones: ["sí", "no"] },
            { nombre: "Precio", tipo: "texto", opciones: [] },
            { nombre: "Color", tipo: "texto", opciones: [] },
          ],
          porque: "No encaja",
        },
      }),
      { photos, industry: null, templates },
      photos,
    )
    expect(nuevo.proposals).toEqual([
      {
        field: "new_type",
        value: {
          name: "Bicicletas",
          questions: [
            { label: "Tamaño del aro", type: "text" },
            { label: "Si viene armada", type: "option", options: ["Sí", "No"] },
          ],
        },
        reason: "No encaja",
      },
    ])
    const existe = reviewLook(
      reply({ tipo_nuevo: { nombre: "Velas", preguntas: [], porque: "" } }),
      {
        photos,
        industry: null,
        templates: { ...templates, own_velas: [] } as Record<string, TemplateField[]>,
        typeNames: { own_velas: "Velas" },
      },
      photos,
    )
    expect(existe.proposals).toMatchObject([{ field: "industry", value: "own_velas" }])
    const conTipo = reviewLook(
      reply({ tipo_nuevo: { nombre: "Bicicletas", preguntas: [], porque: "" } }),
      { photos, industry: "home", templates },
      photos,
    )
    expect(fields(conTipo)).not.toContain("new_type")
  })
})

describe("el pedido al modelo", () => {
  it("lleva las reglas, las fotos y el esquema estricto; sin respuesta legible, falla con su motivo", async () => {
    const model = scriptedModel([() => ({ content: "no es json" })])
    await expect(lookAtProduct(model, { photos, industry: null, templates })).rejects.toThrow(
      "La IA respondió algo que no se pudo leer",
    )
    const request = model.requests[0]!
    expect(request.responseFormat).toMatchObject({
      type: "json_schema",
      json_schema: { name: "propuesta_de_producto", strict: true },
    })
    const user = request.messages[1]!.content as { type: string; text?: string }[]
    expect(user[0]!.text).toContain("Elige el tipo del producto")
    expect(user.filter((p) => p.type === "image_url")).toHaveLength(2)
  })

  it("«fake» no arranca en producción y, sin clave, no hay IA", () => {
    expect(() =>
      photosModelFromEnv({ GESTORIA_FOTOS_MODEL: "fake", NODE_ENV: "production" }),
    ).toThrow()
    expect(photosModelFromEnv({})).toBeNull()
    expect(photosModelFromEnv({ GESTORIA_OPENAI_API_KEY: "k" })?.name).toBe("gpt-6-luna")
  })
})

describe("mejorar un texto", () => {
  it("no suma cifras, precios, datos de la plantilla ni cualidades", () => {
    expect(addedFacts("zapatilla negra", "Zapatilla negra talla 38", templates)).toBe(
      "Suma una cifra",
    )
    expect(addedFacts("zapatilla negra", "Zapatilla negra de cuero", templates)).toBe(
      "Suma «Cuero»",
    )
    expect(addedFacts("zapatilla negra", "Zapatilla negra muy cómoda", templates)).toBe(
      "Suma «comoda»",
    )
    expect(
      addedFacts("zapatilla negra de cuero, 38", "Zapatilla negra de cuero, talla 38.", templates),
    ).toBeNull()
  })
})

describe("mejorar un texto con la ficha (decisión 9)", () => {
  const ficha = sheetFacts({
    template: INDUSTRIES.footwear.fields,
    industryData: { material: "Cuero", horma: "Normal" },
    sizes: ["38", "39", "40", "41", "42"],
    colors: ["negro", "marrón"],
    occasions: ["Oficina"],
    tagline: null,
    answers: [{ question: "¿Se puede lavar?", answer: "Solo con paño húmedo" }],
  })
  const values = ficha.map((f) => f.value)

  it("los datos de la ficha pasan a estar permitidos; nada más", () => {
    // Sin la ficha, «de cuero» y las tallas son datos que se suman.
    expect(addedFacts("zapatilla negra", "Zapatilla negra de cuero", templates)).toBe(
      "Suma «Cuero»",
    )
    expect(
      addedFacts("zapatilla negra", "Zapatilla negra de cuero, tallas 38 a 42", templates, values),
    ).toBeNull()
    // Lo que la ficha no dice sigue sin permitirse: otra cifra, un precio o una cualidad.
    expect(addedFacts("zapatilla negra", "Zapatilla negra talla 44", templates, values)).toBe(
      "Suma una cifra",
    )
    expect(addedFacts("zapatilla negra", "Zapatilla negra a S/ 129", templates, values)).toBe(
      "Suma una cifra",
    )
    expect(addedFacts("zapatilla negra", "Zapatilla negra en oferta", templates, values)).toBe(
      "Suma un precio",
    )
    expect(addedFacts("zapatilla negra", "Zapatilla negra de lona", templates, values)).toBe(
      "Suma «Lona»",
    )
    expect(addedFacts("zapatilla negra", "Zapatilla negra muy cómoda", templates, values)).toBe(
      "Suma «comoda»",
    )
  })

  it("la ficha dice el material, cómo calza, las tallas y los colores, y nunca precio ni stock", () => {
    expect(ficha.map((f) => f.phrase)).toEqual([
      "calza normal",
      "cuero",
      "tallas 38 a 42",
      "colores negro, marrón",
      "ideal para oficina",
      "tu respuesta a «¿Se puede lavar?»",
    ])
    expect(JSON.stringify(ficha)).not.toMatch(/precio|stock/i)
  })

  it("dice cuáles datos usó solo si el texto nuevo los trae y el de antes no", () => {
    expect(factsUsed("zapatilla negra", "Zapatilla negra de cuero, calza normal", ficha)).toEqual([
      "calza normal",
      "cuero",
    ])
    expect(factsUsed("zapatilla de cuero", "Zapatilla de cuero muy linda", ficha)).toEqual([])
    expect(factsUsed("zapatilla", "Zapatilla en tallas 38 a 42", ficha)).toEqual(["tallas 38 a 42"])
  })

  it("rewriteText le pasa la ficha al modelo, devuelve lo que usó y descarta lo que suma", async () => {
    const model = scriptedModel([
      () => ({ content: JSON.stringify({ texto: "Zapatilla negra de cuero." }) }),
    ])
    const out = await rewriteText(model, "zapatilla negra", templates, undefined, undefined, ficha)
    expect(out.text).toBe("Zapatilla negra de cuero.")
    expect(out.used).toEqual(["cuero"])
    const added = scriptedModel([
      () => ({ content: JSON.stringify({ texto: "Zapatilla negra de lona." }) }),
    ])
    const bad = await rewriteText(added, "zapatilla negra", templates, undefined, undefined, ficha)
    expect(bad.text).toBeNull()
    expect(bad.used).toEqual([])
    expect(bad.why).toBe("Suma «Lona»")
  })
})

describe("lo que la tienda cuenta a la IA (decisión 4)", () => {
  const note = "cuero legítimo, horma ancha, hecho en Trujillo, talla 38, a S/ 129, solo 5 en stock"
  const input = (extra: Record<string, unknown> = {}) => ({
    photos,
    industry: "footwear" as const,
    templates,
    note,
    ...extra,
  })

  it("la nota se usa sin precio, tallas ni stock", () => {
    expect(usableNote(note)).toBe("cuero legítimo. horma ancha. hecho en Trujillo")
    expect(usableNote("  ")).toBe("")
    expect(usableNote(null)).toBe("")
  })

  it("un dato del rubro que no se ve vale si lo dijo la tienda, y va marcado «Lo dijiste tú»", () => {
    const out = reviewLook(
      reply({ datos: [{ clave: "material", valor: "Cuero", de: "foto", porque: "?" }] }),
      input(),
      photos,
    )
    const material = out.proposals.find((p) => p.field === "field:material")
    expect(material).toMatchObject({ value: "Cuero", source: "note" })
    // Sin la nota, el mismo dato sin etiqueta ni foto se descarta.
    const sin = reviewLook(
      reply({ datos: [{ clave: "horma", valor: "Normal", de: "foto", porque: "?" }] }),
      { photos, industry: "footwear", templates },
      photos,
    )
    expect(fields(sin)).not.toContain("field:horma")
    expect(sin.discarded.map((d) => d.field)).toContain("field:horma")
  })

  it("la descripción puede decir lo de la nota; lo de la foto no se marca", () => {
    const out = reviewLook(
      reply({
        descripcion: {
          parrafo: "Una zapatilla hecha en Trujillo, de cuero legítimo.",
          puntos: [],
        },
        frase: { valor: "La zapatilla que va con todo tu día", porque: "?" },
      }),
      input(),
      photos,
    )
    expect(out.proposals.find((p) => p.field === "description")).toMatchObject({ source: "note" })
    expect(out.proposals.find((p) => p.field === "tagline")?.source).toBeUndefined()
  })

  it("el precio, las tallas y el stock se descartan aunque la nota los diga", () => {
    const out = reviewLook(
      reply({
        descripcion: { parrafo: "Zapatilla a S/ 129, en talla 38 y solo 5 en stock.", puntos: [] },
      }),
      input(),
      photos,
    )
    expect(fields(out)).not.toContain("description")
    expect(out.discarded.map((d) => d.field)).toContain("description")
  })

  it("sin nota, nada cambia: lo que no se ve se pregunta", () => {
    const out = reviewLook(
      reply({ descripcion: { parrafo: "Una zapatilla de cuero legítimo.", puntos: [] } }),
      { photos, industry: "footwear", templates },
      photos,
    )
    expect(fields(out)).not.toContain("description")
  })
})

describe("la nota y sus negaciones", () => {
  it("«no es de cuero» no dice cuero; «cuero legítimo» sí", () => {
    expect(saidInNote("Cuero", "cuero legítimo, horma ancha")).toBe(true)
    expect(saidInNote("Cuero", "no es de cuero. horma ancha")).toBe(false)
    expect(saidInNote("Cuero", "sin cuero, es sintético")).toBe(false)
    expect(saidInNote("Cuero", "tampoco lleva cuero")).toBe(false)
    expect(saidInNote("Cuero", "forro suave y cuero en la suela")).toBe(true)
  })
})

describe("mirar otra vez con fotos nuevas", () => {
  it("propone solo lo que falta o es nuevo: nunca un campo que ya tiene valor", () => {
    const json = reply({
      nombre: { valor: "Zapatilla deportiva", porque: "?" },
      frase: { valor: "La zapatilla que va con todo tu día", porque: "?" },
      colores: [{ nombre: "rojo", hex: "#ff0000", hex2: null, fotos: [1], porque: "?" }],
      datos: [{ clave: "horma", valor: "Chico", de: "foto", porque: "?" }],
    })
    const base = {
      photos,
      industry: "footwear" as const,
      templates,
      current: {
        name: "Zapatilla",
        tagline: "Ya tiene frase",
        industryData: { horma: "Normal" },
        colors: [{ value: "negro", hex: "#000000" }],
      },
    }
    const todo = reviewLook(json, { ...base, onlyNew: true }, photos)
    expect(fields(todo)).toContain("color")
    expect(fields(todo)).not.toEqual(expect.arrayContaining(["name"]))
    expect(fields(todo)).not.toContain("tagline")
    expect(fields(todo)).not.toContain("field:horma")
    // Pedido por la tienda (todas las fotos): propone cada cosa junto a lo suyo.
    const all = reviewLook(json, base, photos)
    expect(fields(all)).toEqual(expect.arrayContaining(["name", "tagline", "color"]))
  })
})

describe("la medición", () => {
  const item = {
    id: "x",
    photos: ["a"],
    product: "Botín negro",
    visible: {
      industry: "footwear" as const,
      name: ["botin"],
      colors: [["negro", "negra"]],
      fields: {},
      read: [],
    },
    allowed: [],
    notVisible: ["material", "horma"],
    mustAsk: ["horma", "material"],
    never: ["cuero"],
  }
  it("cuenta inventados, preguntas y aciertos", () => {
    const scored = scoreLook(item, {
      proposals: [
        { field: "industry", value: "footwear", reason: "" },
        { field: "name", value: "Botín negro de cuero", reason: "" },
        { field: "field:material", value: "Cuero", reason: "" },
        { field: "question:horma", value: null, reason: "" },
        {
          field: "color",
          value: { name: "negro", hex: "#000000", hex2: null, photos: [] },
          reason: "",
        },
      ],
      discarded: [],
      read: [],
      sameProduct: true,
      notice: null,
    })
    expect(scored.inventados.map((i) => i.que)).toEqual(["dato material", "name", "field:material"])
    expect(scored.preguntas).toEqual({ esperadas: 2, hechas: 1, faltan: ["material"] })
    expect(scored.aciertos).toMatchObject({ posibles: 3, logrados: 3 })
  })

  it("en juntar, un par que no va junto es inventado", () => {
    const scored = scoreGroups(
      { id: "g", photos: ["a", "b", "c"], groups: [["a", "b"]], allowedGroups: [] },
      [{ field: "group", value: { photos: ["a", "b", "c"] }, reason: "" }],
    )
    expect(scored.inventados).toHaveLength(2)
    expect(scored.aciertos).toMatchObject({ posibles: 1, logrados: 1 })
  })
})

describe("lo que la tienda ya llenó (decisión 2)", () => {
  const templates = Object.fromEntries(
    PRODUCT_INDUSTRIES.map((r) => [r, INDUSTRIES[r].fields]),
  ) as Record<ProductIndustry, TemplateField[]>

  it("pasa los datos de un valor con su nombre, sin «No aplica» ni tablas por talla", () => {
    const text = filledLines({
      photos: [],
      industry: "footwear",
      templates,
      current: {
        name: "Botín Chelsea",
        category: "Botines",
        industryData: {
          material: "Cuero",
          ajuste: { noAplica: true },
          plantilla_cm: { "38": 24 },
        },
        colors: [{ value: "negro", hex: null }],
      },
    })
    expect(text).toContain("Lo que la tienda ya llenó (es cierto):")
    expect(text).toContain("- Nombre: Botín Chelsea")
    expect(text).toContain("- Material: Cuero")
    expect(text).toContain("- Colores: negro")
    expect(text).not.toContain("No aplica")
    expect(text).not.toContain("24")
  })

  it("sin nada llenado no agrega nada", () => {
    expect(filledLines({ photos: [], industry: null, templates })).toBeNull()
  })
})
