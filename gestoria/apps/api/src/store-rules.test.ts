/**
 * Las reglas de «Datos de la tienda», sin base: el dígito de control del RUC, el IGV, las letras
 * del pedido, las redes y lo que se trae del padrón.
 */
import { describe, expect, it } from "vitest"
import {
  orderCode,
  orderTaxOf,
  rucKind,
  rucProblem,
  separatesTax,
  socialHandle,
  splitTax,
  suggestedPrefix,
  validRuc,
} from "./store-rules.js"
import { decolectaRegistry, RegistryUnavailable } from "./tax-registry.js"

describe("el RUC", () => {
  it("el dígito de control vale en RUC de empresas que figuran en SUNAT", () => {
    // RUC públicos de empresas y entidades del Perú: la regla del módulo 11 los acepta todos.
    for (const ruc of [
      "20100047218",
      "20100055237",
      "20100190797",
      "20131312955",
      "20295613620",
      "20100053455",
      "20100017491",
      "20100113610",
      "20100128056",
      "20337564373",
      "20467534026",
      "20131370645",
      "20100128218",
      "20100070970",
      "20203058781",
    ])
      expect(rucProblem(ruc), ruc).toBeUndefined()
  })

  it("con la última cifra cambiada, dice que no existe", () => {
    expect(rucProblem("20100047219")).toMatch(/Ese RUC no existe/)
    expect(validRuc("20100047219")).toBe(false)
  })

  it("mientras escribe no reprocha que falten cifras; al terminar, sí", () => {
    expect(rucProblem("2010004", false)).toBeUndefined()
    expect(rucProblem("2010004")).toBe("Un RUC tiene 11 cifras y escribiste 7.")
    expect(rucProblem("201000472180", false)).toMatch(/escribiste 12/)
    expect(rucProblem("")).toBeUndefined()
  })

  it("solo números, que empiecen con 10 o 20", () => {
    expect(rucProblem("20-100047218")).toMatch(/solo números/)
    expect(rucProblem("15123456789")).toMatch(/10 \(persona\) o 20 \(empresa\)/)
    // Los espacios no son un error.
    expect(rucProblem("20 100 047 218")).toBeUndefined()
  })

  it("10 es persona natural y 20, empresa", () => {
    expect(rucKind("10456789124")).toBe("persona")
    expect(rucKind("20100047218")).toBe("empresa")
    expect(rucKind("20100047219")).toBeNull()
  })
})

describe("el IGV", () => {
  it("solo RER, MYPE Tributario y General lo separan", () => {
    for (const regime of ["rer", "rmt", "general"]) expect(separatesTax(regime)).toBe(true)
    for (const regime of ["rus", "sin_ruc", null, "otro"])
      expect(separatesTax(regime), String(regime)).toBe(false)
  })

  it("la base y el IGV suman siempre el total, al céntimo", () => {
    // El ejemplo del lienzo: S/ 199 son S/ 168.64 sin IGV y S/ 30.36 de IGV.
    expect(splitTax(19900)).toEqual({ baseCents: 16864, taxCents: 3036 })
    expect(splitTax(1245000)).toEqual({ baseCents: 1055085, taxCents: 189915 })
    for (let total = -300; total <= 3000; total++) {
      const { baseCents, taxCents } = splitTax(total)
      expect(baseCents + taxCents).toBe(total)
      // La base más su 18 % no se aleja del total más de un céntimo.
      expect(Math.abs(baseCents * 1.18 - total)).toBeLessThan(1)
    }
  })

  it("el resumen del pedido no separa nada sin régimen con IGV ni con un total que no es venta", () => {
    expect(orderTaxOf("rmt", 19900)).toEqual({ percent: 18, baseCents: 16864, taxCents: 3036 })
    expect(orderTaxOf("rus", 19900)).toBeNull()
    expect(orderTaxOf(null, 19900)).toBeNull()
    expect(orderTaxOf("rmt", 0)).toBeNull()
    expect(orderTaxOf("rmt", -1200)).toBeNull()
  })
})

describe("las letras del pedido", () => {
  it("propone las iniciales, de 2 a 4 letras, sin tildes ni signos", () => {
    expect(suggestedPrefix("Calzados Rosa")).toBe("CR")
    expect(suggestedPrefix("Brillo Natural")).toBe("BN")
    expect(suggestedPrefix("Óptica Ñandú del Sur Chico")).toBe("ONDS")
    expect(suggestedPrefix("Zapatería")).toBe("ZA")
    expect(suggestedPrefix("Polos 24")).toBe("PO")
    expect(suggestedPrefix("24")).toBeNull()
    expect(suggestedPrefix("A")).toBeNull()
  })

  it("el número sigue: las letras solo van delante", () => {
    expect(orderCode("CR", 147)).toBe("CR-0147")
    expect(orderCode(null, 147)).toBe("0147")
    expect(orderCode("LR", 12345)).toBe("LR-12345")
  })
})

describe("las redes", () => {
  it("guarda el usuario, aunque peguen la dirección o escriban «@»", () => {
    expect(socialHandle("@casaluna.pe")).toBe("casaluna.pe")
    expect(socialHandle("https://www.instagram.com/casaluna.pe/?hl=es")).toBe("casaluna.pe")
    expect(socialHandle("tiktok.com/@casaluna")).toBe("casaluna")
    expect(socialHandle("facebook.com/CasaLuna")).toBe("CasaLuna")
    expect(socialHandle("  ")).toBeNull()
    expect(socialHandle("mi tienda")).toBeUndefined()
    expect(socialHandle("https://facebook.com/profile.php?id=1")).toBeUndefined()
    expect(socialHandle("https://otra.com/casaluna")).toBeUndefined()
    // Una publicación, un video o una página con número no son el usuario.
    for (const address of [
      "facebook.com/share/1AbC",
      "facebook.com/p/Mi-Tienda-615",
      "facebook.com/pages/Tienda/1",
      "instagram.com/reel/Cx1",
      "instagram.com/p/Cx1",
    ])
      expect(socialHandle(address), address).toBeUndefined()
  })
})

describe("el padrón del RUC", () => {
  const answer = (status: number, body: unknown) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

  it("propone la razón social y la dirección con su distrito, y solo del RUC pedido", async () => {
    const body = {
      razon_social: "INVERSIONES CASA LUNA S.A.C.",
      numero_documento: "20512345671",
      direccion: "AV. AREQUIPA 1234",
      distrito: "LINCE",
      provincia: "LIMA",
      departamento: "LIMA",
    }
    await expect(decolectaRegistry("t", answer(200, body)).lookup("20512345671")).resolves.toEqual({
      legalName: "INVERSIONES CASA LUNA S.A.C.",
      address: "AV. AREQUIPA 1234, LINCE, LIMA, LIMA",
    })
    await expect(
      decolectaRegistry("t", answer(200, body)).lookup("20100047218"),
    ).resolves.toBeNull()
  })

  it("sin dirección (pasa en personas naturales) no inventa una", async () => {
    const body = {
      razon_social: "QUISPE HUAMAN ROSA",
      numero_documento: "10456789124",
      direccion: "-",
    }
    await expect(decolectaRegistry("t", answer(200, body)).lookup("10456789124")).resolves.toEqual({
      legalName: "QUISPE HUAMAN ROSA",
      address: null,
    })
  })

  it("lo que no figura es null; si el servicio falla, lo dice", async () => {
    await expect(
      decolectaRegistry("t", answer(422, { message: "ruc no valido" })).lookup("20100047218"),
    ).resolves.toBeNull()
    for (const status of [401, 429, 500])
      await expect(
        decolectaRegistry("t", answer(status, {})).lookup("20100047218"),
      ).rejects.toBeInstanceOf(RegistryUnavailable)
    const down = (async () => {
      throw new TypeError("sin red")
    }) as unknown as typeof fetch
    await expect(decolectaRegistry("t", down).lookup("20100047218")).rejects.toBeInstanceOf(
      RegistryUnavailable,
    )
  })

  it("manda la clave y nada de la tienda", async () => {
    const asked: { url: string; auth: string | null }[] = []
    const spy = (async (url: string, init: RequestInit) => {
      asked.push({ url, auth: new Headers(init.headers).get("authorization") })
      return new Response(null, { status: 404 })
    }) as unknown as typeof fetch
    await decolectaRegistry("clave", spy).lookup("20100047218")
    expect(asked).toEqual([
      {
        url: "https://api.decolecta.com/v1/sunat/ruc?numero=20100047218",
        auth: "Bearer clave",
      },
    ])
  })
})
