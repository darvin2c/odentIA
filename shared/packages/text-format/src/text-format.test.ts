import { describe, expect, it } from "vitest"
import { docToText, fromDoc, toDoc } from "./doc.js"
import { readText } from "./read.js"
import { readSpans, toOneLine, toPlain, toWhatsApp, visibleLength, writeText } from "./write.js"

const OLD =
  "**Cuero legítimo** y _suela cosida_.\n\n- Tallas 35 a 40\n- Horma **ancha**\n\nfoto_1_final y 2*3*4 quedan igual 🥿"
const NEW =
  "*Cuero legítimo* y _suela cosida_.\n\n- Tallas 35 a 40\n- Horma *ancha*\n\nfoto_1_final y 2*3*4 quedan igual 🥿"

describe("el lector", () => {
  it("entiende la negrita vieja (**) y la nueva (*) igual", () => {
    expect(readText(OLD)).toEqual(readText(NEW))
  })

  it("no corta palabras ni toma un signo entre espacios", () => {
    expect(toPlain("foto_1_final, 2*3*4 y 5 * 3 y 2 ** 3 ** 4")).toBe(
      "foto_1_final, 2*3*4 y 5 * 3 y 2 ** 3 ** 4",
    )
  })

  it("un signo con \\ delante es letra", () => {
    expect(toPlain("Escribe \\*así\\* para negrita")).toBe("Escribe *así* para negrita")
  })

  it("lo que no es una marca queda como texto, también el HTML", () => {
    expect(toPlain("<script>alert(1)</script> # título [x](https://a.pe)")).toBe(
      "<script>alert(1)</script> # título [x](https://a.pe)",
    )
  })

  it("con enlaces, solo https y mailto", () => {
    const [block] = readText("[ver](https://a.pe) [mal](javascript:alert(1)) http://b.pe", {
      links: true,
    })
    expect(block).toMatchObject({ kind: "paragraph" })
    const line = block!.kind === "paragraph" ? block!.lines[0]! : []
    expect(line[0]).toEqual({ kind: "link", href: "https://a.pe", text: "ver" })
    expect(line.filter((node) => node.kind === "link")).toHaveLength(1)
  })

  it("respeta el número con que empieza una lista numerada", () => {
    expect(readText("3. tres\n4. cuatro")[0]).toMatchObject({
      kind: "list",
      ordered: true,
      start: 3,
    })
  })
})

describe("a WhatsApp", () => {
  it("lo viejo y lo nuevo salen igual", () => {
    expect(toWhatsApp(OLD)).toBe(toWhatsApp(NEW))
    expect(toWhatsApp(OLD)).toBe(
      "*Cuero legítimo* y _suela cosida_.\n\n• Tallas 35 a 40\n• Horma *ancha*\n\nfoto_1_final y 2*3*4 quedan igual 🥿",
    )
  })

  it("tachado y lista numerada", () => {
    expect(toWhatsApp("~Antes S/ 199~ hoy\n\n1. uno\n2. dos")).toBe(
      "~Antes S/ 199~ hoy\n\n1. uno\n2. dos",
    )
  })

  it("negrita y cursiva juntas", () => {
    expect(toWhatsApp("**_Oferta_** hoy")).toBe("_*Oferta*_ hoy")
  })

  it("quita un signo suelto que cambiaría el formato de al lado", () => {
    expect(toWhatsApp("Talla *M y **negrita**")).toBe("Talla M y *negrita*")
  })

  it("un enlace va en palabras con su dirección", () => {
    expect(toWhatsApp("Mira [la guía](https://a.pe/guia)", { links: true })).toBe(
      "Mira la guía: https://a.pe/guia",
    )
  })
})

describe("a texto limpio (Instagram, Messenger)", () => {
  it("sin ningún asterisco ni guion bajo, con «•» en cada punto", () => {
    const plain = toPlain(NEW, { dropStrike: true })
    expect(plain).toBe(
      "Cuero legítimo y suela cosida.\n\n• Tallas 35 a 40\n• Horma ancha\n\nfoto_1_final y 2*3*4 quedan igual 🥿",
    )
  })

  it("lo tachado no se manda", () => {
    expect(
      toPlain("Solo en ~negro~ hoy\n\n- ~Solo en negro~\n- Ahora en camel", { dropStrike: true }),
    ).toBe("Solo en  hoy\n\n• Ahora en camel")
  })

  it("en una línea, para el buscador y el título", () => {
    expect(toOneLine("*Botín* de taco.\n\n- 35\n- 36")).toBe("Botín de taco. 35 36")
  })
})

describe("lo que cuenta el tope", () => {
  it("cuenta lo que se ve, sin marcas ni signos de lista", () => {
    expect(visibleLength("*hola*\n\n- uno")).toBe("hola\nuno".length)
  })

  it("un emoji compuesto es una letra", () => {
    expect(visibleLength("👩🏽‍💻")).toBe(1)
  })
})

describe("guardar desde el editor", () => {
  it("ida y vuelta estable, con un asterisco para la negrita", () => {
    expect(docToText(toDoc(OLD))).toBe(NEW)
    expect(docToText(toDoc(NEW))).toBe(NEW)
  })

  it("lo viejo se abre en el mismo documento que lo nuevo", () => {
    expect(toDoc(OLD)).toEqual(toDoc(NEW))
  })

  it("un signo escrito como letra se guarda con \\ solo si hace falta", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Escribe *así* para negrita" }] },
        { type: "paragraph", content: [{ type: "text", text: "- no soy lista" }] },
        { type: "paragraph", content: [{ type: "text", text: "1. tampoco" }] },
        { type: "paragraph", content: [{ type: "text", text: "Precio * por mayor y 2*3" }] },
      ],
    }
    const saved = docToText(doc)
    expect(readSpans(saved)).toEqual(fromDoc(doc))
    expect(toPlain(saved)).toBe(
      "Escribe *así* para negrita\n\n- no soy lista\n\n1. tampoco\n\nPrecio * por mayor y 2*3",
    )
  })

  it("la marca no toca espacios y lo releído es lo mismo", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Oferta " },
            { type: "text", text: "solo ", marks: [{ type: "bold" }] },
            { type: "text", text: "hoy", marks: [{ type: "bold" }, { type: "italic" }] },
          ],
        },
      ],
    }
    expect(docToText(doc)).toBe("Oferta *solo* _*hoy*_")
    expect(readSpans(docToText(doc))[0]).toEqual({
      kind: "paragraph",
      lines: [
        [
          { text: "Oferta " },
          { text: "solo", bold: true },
          { text: " " },
          { text: "hoy", bold: true, italic: true },
        ],
      ],
    })
  })

  it("renglones dentro de un párrafo, listas que empiezan en otro número y bloques vacíos", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "uno" },
            { type: "hardBreak" },
            { type: "text", text: "dos" },
          ],
        },
        { type: "paragraph" },
        {
          type: "orderedList",
          attrs: { start: 3 },
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "tres" }] }],
            },
            { type: "listItem", content: [{ type: "paragraph" }] },
          ],
        },
      ],
    }
    expect(docToText(doc)).toBe("uno\ndos\n\n3. tres")
  })

  it("lo que el editor no conoce (un título, una cita) vuelve como texto", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Zapatilla" }] },
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "cita" }] }],
        },
      ],
    }
    expect(docToText(doc)).toBe("Zapatilla\n\ncita")
  })

  it("un texto vacío es un documento con un párrafo vacío", () => {
    expect(toDoc("")).toEqual({ type: "doc", content: [{ type: "paragraph" }] })
    expect(writeText(fromDoc(toDoc("")))).toBe("")
  })
})

describe("los bordes que encontró la revisión", () => {
  it("una barra escrita queda como está (correo y descripciones de antes)", () => {
    expect(toPlain("\\servidorcarpeta y C:(x) y a-b")).toBe("\\servidorcarpeta y C:(x) y a-b")
  })

  const doc = (...spans: { text: string; marks?: { type: string }[] }[]) => ({
    type: "doc",
    content: [{ type: "paragraph", content: spans.map((s) => ({ type: "text", ...s })) }],
  })

  it("un signo escrito al borde de una negrita vuelve igual", () => {
    for (const d of [
      doc({ text: "5*", marks: [{ type: "bold" }] }),
      doc({ text: "a_", marks: [{ type: "italic" }] }),
      doc({ text: "a " }, { text: "*", marks: [{ type: "bold" }] }, { text: " b" }),
    ]) {
      const saved = docToText(d)
      expect(toDoc(saved)).toEqual(toDoc(docToText(toDoc(saved))))
      expect(readSpans(saved)).toEqual(fromDoc(d))
    }
  })

  it("una barra escrita junto a un signo vuelve igual", () => {
    const d = doc({ text: "ver a*b y C:\\" })
    expect(toPlain(docToText(d))).toBe("ver a*b y C:\\")
  })
})
