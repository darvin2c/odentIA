import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// El respaldo de index.html se ve antes de que monte la app: si se muestra enseguida,
// parpadea arriba sin estilo en cada carga. Solo debe aparecer si la carga tarda.
const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8")

describe("respaldo de la carga en index.html", () => {
  it("el aviso «Abriendo gestorIA…» está dentro del bloque que espera antes de mostrarse", () => {
    const late = html.match(/<div class="boot-late">([\s\S]*?)<\/div>/)
    expect(late?.[1]).toContain("Abriendo gestorIA…")
    expect(late?.[1]).toContain("¿La pantalla sigue sin abrir?")
  })

  it("el bloque nace oculto y se muestra con retardo, sin JavaScript", () => {
    const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? ""
    expect(style).toMatch(/\.boot-late\s*\{[^}]*visibility:\s*hidden/)
    expect(style).toMatch(/\.boot-late\s*\{[^}]*animation:[^;]*\d+(\.\d+)?s\s+forwards/)
  })

  it("el aviso sin JavaScript queda fuera del retardo", () => {
    const late = html.match(/<div class="boot-late">([\s\S]*?)<\/div>/)?.[1] ?? ""
    expect(late).not.toContain("<noscript>")
    expect(html).toContain("<noscript>")
  })
})
