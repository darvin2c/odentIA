import { describe, expect, it } from "vitest"
import { googleErrorMessage, googleReturn } from "./google-return"

describe("a dónde vuelve la persona después de Google", () => {
  it("con «/», al panel y no a la raíz de la API", () => {
    expect(googleReturn("https://app.odentia32.com", "/")).toEqual({
      callbackURL: "https://app.odentia32.com/",
      errorCallbackURL: "https://app.odentia32.com/login",
    })
  })

  it("a donde iba, y si falla vuelve a «Entrar» sin perder a dónde iba", () => {
    expect(googleReturn("https://app.latidia72.com", "/accept-invitation/inv-1")).toEqual({
      callbackURL: "https://app.latidia72.com/accept-invitation/inv-1",
      errorCallbackURL: `https://app.latidia72.com/login?next=${encodeURIComponent("https://app.latidia72.com/accept-invitation/inv-1")}`,
    })
    const admin = "https://admin.odentia32.com/"
    expect(googleReturn("https://app.odentia32.com", admin)).toEqual({
      callbackURL: admin,
      errorCallbackURL: `https://app.odentia32.com/login?next=${encodeURIComponent(admin)}`,
    })
  })

  it("el motivo, dicho en simple", () => {
    expect(googleErrorMessage("state_mismatch")).toBe("El acceso con Google venció antes de terminar. Vuelve a intentarlo.")
    expect(googleErrorMessage("state_not_found")).toMatch(/venció/)
    expect(googleErrorMessage("access_denied")).toMatch(/No se completó/)
    expect(googleErrorMessage("cualquier_otro")).toBe("No pudimos entrar con Google. Vuelve a intentarlo o entra con tu correo.")
  })
})
