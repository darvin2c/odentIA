import { describe, expect, it } from "vitest"
import {
  type CustomerHistoryItem,
  channelsText,
  customerSearch,
  filtersOf,
  groupNameOf,
  hasFilters,
  historyText,
  lastBoughtText,
  listQuery,
  owedText,
  priceText,
  purchasesText,
  reasonText,
  sameFilters,
  saveGroupDescription,
  searchOfGroup,
  sinceText,
  whatsappLink,
} from "./customers"

const item = (over: Partial<CustomerHistoryItem>): CustomerHistoryItem => ({
  id: "e1",
  action: "merged",
  createdAt: "2026-11-26T14:40:00Z",
  actorName: "Lucía Torres",
  self: false,
  with: { id: "c2", name: "Mari R." },
  separates: "c2",
  ...over,
})

describe("cómo se dice una clienta", () => {
  it("lo que debe, con la cifra del servidor, y nada si no debe", () => {
    expect(owedText({ dueCents: 0, dueOnDelivery: false }, "PEN")).toBeNull()
    expect(owedText({ dueCents: 3700, dueOnDelivery: false }, "PEN")).toMatch(/^Debe S\/\s37$/)
    expect(owedText({ dueCents: 20400, dueOnDelivery: true }, "PEN")).toMatch(
      /^Debe S\/\s204 · contra entrega$/,
    )
  })

  it("sus canales, sin «otro»", () => {
    expect(channelsText(["whatsapp", "instagram", "other"])).toBe("WhatsApp · Instagram")
    expect(channelsText([])).toBe("")
  })

  it("sus compras, con el día de la última en la hora de la tienda", () => {
    const lima = "America/Lima"
    expect(purchasesText(0, null, lima, "2026-11-26")).toBe("Sin compras")
    expect(purchasesText(1, "2026-11-26T15:00:00Z", lima, "2026-11-26")).toBe(
      "1 compra · la última hoy",
    )
    expect(purchasesText(3, "2026-11-25T15:00:00Z", lima, "2026-11-26")).toBe(
      "3 compras · la última ayer",
    )
    // Las 02:00 en Londres del 26 son todavía las 21:00 del 25 en Lima: fue ayer.
    expect(purchasesText(1, "2026-11-26T02:00:00Z", lima, "2026-11-26")).toBe(
      "1 compra · la última ayer",
    )
  })

  it("desde cuándo es clienta, sin puntos ni «de»", () => {
    expect(sinceText("2026-10-10T15:00:00")).toBe("clienta desde oct 2026")
  })

  it("escribirle por WhatsApp con su código, o como del país de la tienda; lo envía la persona", () => {
    expect(whatsappLink(["987 654 321", "+51 987 654 321"])).toBe("https://wa.me/51987654321")
    // Anotado sin el código: en una tienda del Perú es un celular del Perú.
    expect(whatsappLink(["987 654 321"], "PE")).toBe("https://wa.me/51987654321")
    // El que trae su código manda, aunque la tienda sea de otro país.
    expect(whatsappLink(["+56 9 6123 4567"], "PE")).toBe("https://wa.me/56961234567")
    // Sin el país de la tienda no se adivina; lo que no es un número, tampoco.
    expect(whatsappLink(["987 654 321"])).toBeNull()
    expect(whatsappLink(["123"], "PE")).toBeNull()
    expect(whatsappLink([])).toBeNull()
  })

  it("por qué se sugiere que son la misma", () => {
    expect(reasonText("telefono")).toBe("Tienen el mismo teléfono.")
    expect(reasonText("nombre")).toBe("Tienen el mismo nombre.")
  })

  it("lo que decidió el equipo, desde la ficha que se ve", () => {
    expect(historyText(item({}))).toBe(
      "Lucía Torres dijo que «Mari R.» es la misma clienta: su ficha quedó dentro de esta.",
    )
    expect(historyText(item({ self: true, with: { id: "c1", name: "Mariela Ríos" } }))).toBe(
      "Lucía Torres dijo que esta ficha es la misma clienta que «Mariela Ríos».",
    )
    expect(historyText(item({ action: "split" }))).toBe(
      "Lucía Torres separó «Mari R.»: volvió a ser otra ficha.",
    )
    expect(historyText(item({ action: "split", self: true }))).toBe(
      "Lucía Torres separó esta ficha de «Mari R.».",
    )
    expect(historyText(item({ action: "distinct", actorName: null }))).toBe(
      "Alguien del equipo dijo que «Mari R.» es otra clienta.",
    )
  })
})

describe("los filtros de Clientes, en la dirección", () => {
  it("toma solo lo que vale: un grupo que no existe o un orden ajeno se descartan", () => {
    expect(
      customerSearch({
        segment: "at_risk",
        measure: " 38 ",
        promotions: "yes",
        sort: "-spent",
        q: "",
        otro: "x",
      }),
    ).toEqual({ segment: "at_risk", measure: "38", promotions: "yes", sort: "-spent" })
    // Los valores de antes, en español, valen y quedan en inglés.
    expect(customerSearch({ segment: "riesgo", promotions: "si", sort: "-gasto" })).toEqual({
      segment: "at_risk",
      promotions: "yes",
      sort: "-spent",
    })
    expect(customerSearch({ segment: "oro", promotions: "talvez", sort: "nombre" })).toEqual({})
  })

  it("el orden va como «orden» al servidor, con la dirección de la flecha del menú", () => {
    const filters = filtersOf({ segment: "at_risk", sort: "-spent", q: "ana" })
    expect(filters).toEqual({ segment: "at_risk", sort: "-spent" })
    expect(listQuery(filters, "ana")).toBe("?segment=at_risk&sort=-spent&q=ana")
    expect(filtersOf({ sort: "recent" })).toEqual({ sort: "recent" })
    expect(filtersOf({ sort: "-nombre" })).toEqual({})
    expect(listQuery({})).toBe("")
  })

  it("«Guardar como grupo» cuenta lo que se guarda: los filtros, sin la búsqueda", () => {
    expect(saveGroupDescription({ searching: true, count: 12, limited: false })).toBe(
      "La búsqueda no se guarda: el grupo son los filtros. Argos lo pone al día solo: entra quien cumpla, sale quien no. Hoy son 12 clientas.",
    )
    expect(saveGroupDescription({ searching: false, count: 1 })).toBe(
      "Argos lo pone al día solo: entra quien cumpla, sale quien no. Hoy es 1 clienta.",
    )
    // Mientras llega la cuenta, ningún número.
    expect(saveGroupDescription({ searching: true })).toBe(
      "La búsqueda no se guarda: el grupo son los filtros. Argos lo pone al día solo: entra quien cumpla, sale quien no.",
    )
    expect(saveGroupDescription({ searching: false, count: 200, limited: true })).toContain(
      "Hoy son más de 200 clientas.",
    )
  })

  it("el orden solo no es un grupo que se pueda guardar", () => {
    expect(hasFilters({ sort: "spent" })).toBe(false)
    expect(hasFilters({ district: "Surco" })).toBe(true)
  })

  it("un grupo guardado reemplaza lo elegido y se reconoce como el de ahora", () => {
    const saved = { segment: "at_risk" as const, category: "Sandalias" }
    expect(searchOfGroup(saved)).toEqual({
      q: undefined,
      segment: "at_risk",
      measure: undefined,
      category: "Sandalias",
      district: undefined,
      promotions: undefined,
      sort: undefined,
    })
    expect(sameFilters(saved, { category: "Sandalias", segment: "at_risk" })).toBe(true)
    expect(sameFilters(saved, { segment: "at_risk" })).toBe(false)
    expect(groupNameOf(saved)).toBe("En riesgo · Sandalias")
    expect(groupNameOf({})).toBe("Mi grupo")
  })
})

describe("lo que Argos calcula, en palabras", () => {
  it("la última compra se cuenta en días de la tienda", () => {
    expect(lastBoughtText(null)).toBe("Sin compras")
    expect(lastBoughtText(0)).toBe("Hoy")
    expect(lastBoughtText(1)).toBe("Ayer")
    expect(lastBoughtText(12)).toBe("Hace 12 días")
  })

  it("el precio dice cómo compra, con su porqué", () => {
    expect(priceText({ priceSensitivity: null, sensitivityWhy: null })).toEqual({
      value: "Paga el precio normal",
      why: "sin rebaja en sus compras",
    })
    expect(
      priceText({ priceSensitivity: "discount", sensitivityWhy: "2 de 3 compras con rebaja" }),
    ).toEqual({ value: "Pide rebaja", why: "2 de 3 compras con rebaja" })
  })
})

describe("una talla en la dirección", () => {
  it("vale aunque la dirección la lea como número", () => {
    expect(customerSearch({ measure: 37 }).measure).toBe("37")
    expect(filtersOf(customerSearch({ segment: "frequent", measure: 37 }))).toEqual({
      segment: "frequent",
      measure: "37",
    })
  })
})
