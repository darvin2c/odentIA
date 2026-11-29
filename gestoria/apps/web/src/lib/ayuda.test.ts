import { describe, expect, it } from "vitest"
import { helpPanel, helpRequestWithPanel, questionStatus } from "./ayuda"

describe("las palabras de «Tus casos con soporte»", () => {
  it("cómo va cada caso", () => {
    expect(questionStatus("por_enviar")).toBe("Por enviar")
    expect(questionStatus("enviada")).toBe("Enviada")
    expect(questionStatus("esperando_clinica")).toBe("Te respondimos")
    expect(questionStatus("otro")).toBe("Recibida")
  })
})

describe("la Ayuda con «Probar como clienta» abierto", () => {
  it("manda el panel con la ruta: la pantalla y la pregunta hablan de él", () => {
    const screen = "/api/stores/t1/help/screen?path=%2Fs%2Ft1%2Fcatalog%2Fp1"
    expect(helpRequestWithPanel(screen, undefined).path).toBe(screen)
    helpPanel.current = "probar-como-clienta"
    try {
      const sent = helpRequestWithPanel(screen, undefined)
      expect(new URLSearchParams(sent.path.split("?")[1]).get("path")).toBe(
        "/s/t1/catalog/p1#probar-como-clienta",
      )
      expect(
        helpRequestWithPanel("/api/stores/t1/help/ask", {
          question: "¿Se mueve el stock?",
          screen: "/s/t1/catalog/p1",
        }).body,
      ).toEqual({
        question: "¿Se mueve el stock?",
        screen: "/s/t1/catalog/p1#probar-como-clienta",
      })
    } finally {
      helpPanel.current = null
    }
  })
})
