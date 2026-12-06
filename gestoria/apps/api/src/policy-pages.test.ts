import { describe, expect, it } from "vitest"
import {
  basisOf,
  missingOf,
  numbersTrue,
  pagesFromFacts,
  policyFacts,
  shownPages,
  writePages,
} from "./policy-pages.js"
import { RECOMMENDED, type ReturnPolicy } from "./return-policy.js"
import type { ChatModel } from "./sofi/model.js"

const policy: ReturnPolicy = {
  ...RECOMMENDED,
  exchanges: true,
  exchangeDays: 7,
  returns: true,
  returnDays: 15,
  returnMoney: "refund",
  warranty: "custom",
  warrantyDuration: "P30D",
  warrantyCovers: "Costuras y suela",
  note: null,
}
const basis = { policy, rules: [], currency: "PEN", exceptions: [] }

const modelSaying = (content: unknown): ChatModel => ({
  name: "gpt-prueba",
  async complete() {
    return { content: JSON.stringify(content), usage: { input: 0, output: 0 } } as never
  },
})

describe("las páginas de la política", () => {
  it("los datos dicen los plazos y la firma cambia con la política", () => {
    const facts = policyFacts(basis)
    expect(facts.returns.join(" ")).toContain("15 días")
    expect(facts.warranty.join(" ")).toContain("«Costuras y suela»")
    expect(basisOf(facts)).toBe(basisOf(policyFacts(basis)))
    expect(basisOf(policyFacts({ ...basis, policy: { ...policy, returnDays: 30 } }))).not.toBe(
      basisOf(facts),
    )
  })

  it("una cifra que no está en los datos no pasa, ni en palabras", () => {
    const facts = policyFacts(basis).returns
    expect(numbersTrue([{ kind: "p", text: "Tienes **15 días** para devolverlo." }], facts)).toBe(true)
    expect(numbersTrue([{ kind: "p", text: "Tienes 20 días." }], facts)).toBe(false)
    expect(numbersTrue([{ kind: "p", text: "Tienes veinte días." }], facts)).toBe(false)
    // Un plazo sin cifra también cuenta: «un año» no es «30 días».
    const warranty = policyFacts(basis).warranty
    expect(numbersTrue([{ kind: "p", text: "Tienes un año de garantía." }], warranty)).toBe(false)
    expect(numbersTrue([{ kind: "p", text: "Tienes una semana." }], facts)).toBe(false)
    expect(numbersTrue([{ kind: "p", text: "Es un producto con 30 días de garantía." }], warranty)).toBe(true)
  })

  it("lo que escribe el modelo se guarda solo si sus cifras son ciertas", async () => {
    const facts = policyFacts(basis)
    const ok = await writePages(
      modelSaying({
        returns: [{ kind: "h", text: "Compra tranquila" }, { kind: "p", text: "Tienes 15 días." }],
        warranty: [{ kind: "p", text: "30 días de garantía." }],
      }),
      facts,
    )
    expect(ok?.returns).toHaveLength(2)
    const invented = await writePages(
      modelSaying({
        returns: [{ kind: "p", text: "Te devolvemos tu dinero en 48 horas." }],
        warranty: [{ kind: "p", text: "30 días." }],
      }),
      facts,
    )
    expect(invented).toBeNull()
    const link = await writePages(
      modelSaying({
        returns: [{ kind: "p", text: "Escríbenos a https://ejemplo.com" }],
        warranty: [{ kind: "p", text: "Sí." }],
      }),
      facts,
    )
    expect(link).toBeNull()
  })

  it("un texto de otra política no se muestra: apagar algo no cambia ninguna cifra", () => {
    const old = policyFacts(basis)
    const text = {
      ...pagesFromFacts(old),
      by: "ai" as const,
      basis: basisOf(old),
      missing: [],
      writtenBy: "x",
      writtenAt: "2026-12-06",
    }
    expect(shownPages(text, old).returns).not.toBeNull()
    const now = policyFacts({ ...basis, policy: { ...policy, returnDays: 30 } })
    expect(shownPages(text, now)).toEqual({ returns: null, warranty: null })
    const off = policyFacts({ ...basis, policy: { ...policy, exchanges: false } })
    expect(shownPages(text, off).returns).toBeNull()
  })

  it("pide lo que la clienta va a preguntar y la política no dice", () => {
    expect(missingOf(policy)).toHaveLength(2)
    expect(
      missingOf({
        ...policy,
        warrantyCovers: "Costuras. No cubre el mal uso.",
        note: "Tu dinero te llega en 5 días.",
      }),
    ).toEqual([])
    expect(missingOf({ ...policy, returns: false, warranty: "none" })).toEqual([])
  })
})
