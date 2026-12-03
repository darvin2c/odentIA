import { describe, expect, it } from "vitest"
import {
  descriptionForChannel,
  descriptionForStorefront,
  descriptionForWhatsApp,
  descriptionText,
  parseDescription,
  plainDescription,
} from "./description.js"

const SAVED = `**Para la que camina todo el día y quiere verse bien sin pensarlo mucho.**
Sales temprano, vas y vienes.

- En blanco o en negro
- Planta de **goma**
_Escríbenos tu talla y te la separamos hoy._`

describe("descripción con formato básico", () => {
  it("lee negrita, cursiva, listas y párrafos", () => {
    const blocks = parseDescription(SAVED)
    expect(blocks[0]).toEqual({
      type: "paragraph",
      spans: [
        {
          text: "Para la que camina todo el día y quiere verse bien sin pensarlo mucho.",
          bold: true,
        },
        { text: "\nSales temprano, vas y vienes." },
      ],
    })
    expect(blocks[1]).toMatchObject({ type: "list" })
    expect((blocks[1] as { items: unknown[] }).items).toHaveLength(2)
    expect(blocks[2]).toEqual({
      type: "paragraph",
      spans: [{ text: "Escríbenos tu talla y te la separamos hoy.", italic: true }],
    })
  })

  it("la cursiva no corta una palabra ni una marca con espacios", () => {
    expect(plainDescription("foto_1_final y 2 ** 3 ** 4")).toBe("foto_1_final y 2 ** 3 ** 4")
    expect(descriptionForStorefront("foto_1_final")).toEqual([
      { type: "paragraph", spans: [{ text: "foto_1_final" }] },
    ])
  })

  it("pasa a WhatsApp con *negrita*, _cursiva_ y viñetas", () => {
    expect(descriptionForWhatsApp(SAVED)).toBe(
      [
        "*Para la que camina todo el día y quiere verse bien sin pensarlo mucho.*\nSales temprano, vas y vienes.",
        "• En blanco o en negro\n• Planta de *goma*",
        "_Escríbenos tu talla y te la separamos hoy._",
      ].join("\n\n"),
    )
  })

  it("en WhatsApp no deja un * o _ suelto que cambie el formato de al lado", () => {
    expect(descriptionForWhatsApp("Talla *M y **negrita**")).toBe("Talla M y *negrita*")
  })

  it("junta negrita y cursiva anidadas", () => {
    expect(descriptionForWhatsApp("**_Oferta_** hoy")).toBe("_*Oferta*_ hoy")
  })

  it("la vitrina deja todo lo demás como texto, sin HTML", () => {
    const blocks = descriptionForStorefront(
      "<script>alert(1)</script> **ok** [link](http://x) # título",
    )
    expect(blocks).toEqual([
      {
        type: "paragraph",
        spans: [
          { text: "<script>alert(1)</script> " },
          { text: "ok", bold: true },
          { text: " [link](http://x) # título" },
        ],
      },
    ])
  })

  it("un texto vacío no tiene bloques", () => {
    expect(parseDescription("   \n ")).toEqual([])
    expect(descriptionForWhatsApp("")).toBe("")
  })

  it("una línea en blanco corta la lista", () => {
    const blocks = parseDescription("- uno\n- dos\n\nfin")
    expect(blocks.map((b) => b.type)).toEqual(["list", "paragraph"])
  })
})

describe("el tope y los canales", () => {
  it("el tope cuenta lo que se ve, no las marcas", () => {
    expect(descriptionText.safeParse(`*${"a".repeat(1998)}*`).success).toBe(true)
    expect(descriptionText.safeParse("a".repeat(2001)).success).toBe(false)
  })

  it("por Instagram y Messenger llega sin marcas ni tachado; por WhatsApp, con su formato", () => {
    const text = "*Botín* de taco\n\n- Va con jean\n- ~Solo en negro~"
    expect(descriptionForChannel(text, "instagram")).toBe("Botín de taco\n\n• Va con jean")
    expect(descriptionForChannel(text, "messenger")).not.toMatch(/[*_~]/)
    expect(descriptionForChannel(text, "whatsapp")).toBe(
      "*Botín* de taco\n\n• Va con jean\n• ~Solo en negro~",
    )
  })
})
