import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { CustomerPolicy } from "../lib/return-policy"
import { CustomerReturns } from "./returns"

const policy: CustomerPolicy = {
  headline: null,
  lines: [
    { key: "exchange", on: true, title: "Cambio", until: "15 días", text: "Gratis.", more: null },
    { key: "return", on: true, title: "Devolución", until: "7 días", text: "Tu dinero.", more: null },
    { key: "fault", on: true, title: "Garantía", until: "30 días", text: "De la tienda.", more: null },
  ],
  how: "Escríbenos.",
  rules: null,
  note: null,
  footer: "Pie.",
}

describe("CustomerReturns", () => {
  it("separa lo que no te quedó de lo que llegó fallado, con la garantía de la tienda", () => {
    const html = renderToStaticMarkup(<CustomerReturns policy={policy} />)
    expect(html).toContain("Si no te quedó o no te gustó")
    expect(html).toContain("Si te llegó fallado")
    expect(html).toContain("De la tienda.")
  })

  it("con la garantía de un producto reemplaza la de la tienda; sin garantía lo dice", () => {
    const html = renderToStaticMarkup(
      <CustomerReturns
        policy={policy}
        warranties={[
          { name: "Botín", on: true, until: "1 año", text: "Fallas de fábrica.", more: null },
          { name: "Mocasín", on: false, until: null, text: "Sin garantía.", more: null },
        ]}
      />,
    )
    expect(html).not.toContain("De la tienda.")
    expect(html).toContain("Botín")
    expect(html).toContain("se vende sin garantía")
  })

  it("los enlaces salen solo si se piden, y cada página muestra su mitad", () => {
    expect(renderToStaticMarkup(<CustomerReturns policy={policy} />)).not.toContain("/returns")
    const html = renderToStaticMarkup(
      <CustomerReturns policy={policy} returnsHref="/returns" warrantyHref="/warranty" />,
    )
    expect(html).toContain('href="/returns"')
    expect(html).toContain('href="/warranty"')
    const only = renderToStaticMarkup(<CustomerReturns policy={policy} part="warranty" />)
    expect(only).not.toContain("Si no te quedó")
    expect(only).toContain("Si te llegó fallado")
  })
})
