import { describe, expect, it } from "vitest"
import {
  canReconnect,
  defaultPage,
  isUuid,
  loginErrorNeedsOwnApp,
  loginErrorWords,
  lostWords,
  offerInstagram,
  ownAppProgress,
  readLoginReturn,
  type SocialLine,
  signupExtras,
  socialRowView,
  tokenExpiresWords,
  whatsappRowView,
} from "./meta-channels"
import { readSessionEvent, stepWords } from "./whatsapp-signup"

const LINE: SocialLine = {
  channel: "messenger",
  name: "Calzados Rosa",
  accountId: "1",
  via: "facebook",
  connectedWith: "button",
  connectedAt: "2026-12-01T15:55:00Z",
  connectedByName: "Rosa",
  verified: true,
  lost: null,
  permissions: {
    facebookPublish: false,
    instagramPublish: false,
    facebookInsights: false,
    instagramInsights: false,
    ads: false,
    adAccountId: null,
  },
}

describe("la fila de cada chat en Integraciones", () => {
  it("sin conectar dice para qué sirve y ofrece Conectar", () => {
    const view = socialRowView(undefined, "instagram")
    expect(view).toMatchObject({ state: "Sin conectar", action: "Conectar", lost: false })
  })

  it("conectado dice la cuenta y «Con tu app» solo con app propia", () => {
    expect(socialRowView(LINE, "messenger").detail).toBe("Calzados Rosa")
    expect(socialRowView({ ...LINE, connectedWith: "own_app" }, "messenger").detail).toBe(
      "Calzados Rosa · Con tu app",
    )
  })

  it("caído dice el motivo y cambia el botón", () => {
    const view = socialRowView(
      { ...LINE, lost: { at: "2026-12-02T21:10:00Z", reason: "password_changed" } },
      "messenger",
    )
    expect(view).toMatchObject({ state: "Se cayó", action: "Volver a conectar", lost: true })
    expect(view.detail).toBe(
      "Facebook pidió que vuelvas a entrar. Pasa cuando cambias tu contraseña.",
    )
  })

  it("si ya no administra la página, volver a conectar no sirve", () => {
    expect(canReconnect("not_admin")).toBe(false)
    const view = socialRowView({ ...LINE, lost: { at: "x", reason: "not_admin" } }, "messenger")
    expect(view.action).toBe("Ver")
  })

  it("WhatsApp: conectado, caído y sin conectar", () => {
    const connected = {
      displayNumber: "+51 987 654 321",
      verifiedName: "Rosa",
      connectedWith: "keys",
    }
    expect(whatsappRowView({ connected })).toMatchObject({ state: "Conectado" })
    expect(whatsappRowView({ connected }).detail).toContain("Con tu app")
    expect(
      whatsappRowView({ connected, lost: { at: "x", reason: "primary_inactivity" } }),
    ).toMatchObject({ state: "Se cayó", action: "Volver a conectar" })
    expect(whatsappRowView({ connected: null }).action).toBe("Conectar")
  })

  it("un motivo desconocido no se inventa", () => {
    expect(lostWords("messenger", "otra_cosa")).toBe("Meta avisó que se cortó la conexión.")
  })
})

describe("los textos de la vuelta de Meta", () => {
  const ID = "6a1d2401-9c3b-4f0e-8a77-1b2c3d4e5f60"

  it("lee finish, choose y error de la dirección, y solo acepta uuid", () => {
    expect(readLoginReturn({ finish: ID })).toEqual({
      connected: false,
      choose: null,
      finish: ID,
      error: null,
    })
    expect(readLoginReturn({ choose: ID, error: "" }).choose).toBe(ID)
    expect(readLoginReturn({ error: "taken" }).error).toBe("taken")
    // Lo que no es uuid no pasa, ni se manda al servidor.
    expect(readLoginReturn({ finish: "../x", choose: "123" })).toMatchObject({
      finish: null,
      choose: null,
    })
    expect(readLoginReturn({ error: "<script>" }).error).toBeNull()
    expect(isUuid(ID)).toBe(true)
    expect(isUuid("abc")).toBe(false)
  })

  it("los errores de login/finish en mayúsculas dicen lo mismo que ?error=", () => {
    expect(loginErrorWords("TAKEN", "messenger")).toBe(loginErrorWords("taken", "messenger"))
    expect(loginErrorWords("NOT_YOURS", "instagram")).toBe(
      "Este enlace lo empezó otra persona. Vuelve a conectar desde aquí.",
    )
    expect(loginErrorWords("MISSING_PERMISSION", "instagram")).toContain("Instagram no conectó")
    expect(loginErrorWords("MISSING_PERMISSION", "messenger")).toContain("Facebook no conectó")
    expect(loginErrorNeedsOwnApp("NOT_ENABLED")).toBe(true)
  })

  it("cada código tiene su texto sin códigos de Meta", () => {
    for (const code of [
      "cancelled",
      "personal_account",
      "taken",
      "no_pages",
      "not_admin",
      "missing_permission",
      "not_enabled",
      "meta_down",
      "expired",
      "failed",
    ])
      expect(loginErrorWords(code, "instagram").length).toBeGreaterThan(20)
    expect(loginErrorWords("not_enabled", "messenger")).toContain("Soporte te ayuda")
    expect(loginErrorWords("cosa_rara", "messenger")).toContain("No se conectó nada")
  })

  it("la fecha de la clave que vence va en palabras", () => {
    expect(tokenExpiresWords("2027-02-02T12:00:00Z")).toBe(
      "Esta clave vence el 2 de febrero. Genera otra con «Nunca» y pégala de nuevo.",
    )
    expect(tokenExpiresWords(null)).toContain("vence pronto")
  })
})

describe("Embedded Signup v5", () => {
  it("con el celular, extras solo trae la versión: la app del celular viene encendida", () => {
    expect(signupExtras("phone_app")).toEqual({ version: "v5" })
  })

  it("con un número nuevo, apaga la app del celular", () => {
    expect(signupExtras("new")).toEqual({
      version: "v5",
      features: [{ name: "whatsapp_business_app_onboarding", enabled: false }],
    })
  })

  it("lee el cierre de la ventana con el paso donde quedó", () => {
    const event = readSessionEvent({
      type: "WA_EMBEDDED_SIGNUP",
      event: "CANCEL",
      data: { current_step: "PHONE_NUMBER_SETUP" },
    })
    expect(event).toEqual({ kind: "cancelled", step: "PHONE_NUMBER_SETUP" })
    expect(stepWords("PHONE_NUMBER_SETUP")).toBe(
      "Saliste de la ventana de Meta cuando elegías tu número.",
    )
    expect(stepWords(null)).toContain("antes de terminar")
  })

  it("lee el fin con número y el de la app del celular", () => {
    expect(
      readSessionEvent(
        JSON.stringify({
          type: "WA_EMBEDDED_SIGNUP",
          event: "FINISH",
          data: { waba_id: "2", phone_number_id: "1" },
        }),
      ),
    ).toEqual({ kind: "finished", wabaId: "2", phoneNumberId: "1", businessApp: false })
    expect(
      readSessionEvent({
        type: "WA_EMBEDDED_SIGNUP",
        event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
        data: { waba_id: "2" },
      }),
    ).toMatchObject({ kind: "finished", businessApp: true })
  })

  it("lee el error con su mensaje y descarta lo que no es de la ventana", () => {
    expect(
      readSessionEvent({
        type: "WA_EMBEDDED_SIGNUP",
        event: "ERROR",
        data: { error_message: "boom", error_code: 1 },
      }),
    ).toEqual({ kind: "error", message: "boom" })
    expect(readSessionEvent({ type: "otra" })).toBeNull()
  })
})

describe("la guía de tu propia app", () => {
  it("abre el paso que falta", () => {
    expect(ownAppProgress({ state: "none" }, false).open).toBe(1)
    expect(ownAppProgress({ state: "pending" }, false).open).toBe(3)
    expect(ownAppProgress({ state: "verified" }, false).open).toBe(4)
    expect(ownAppProgress({ state: "pending" }, false).done).toEqual({
      1: true,
      2: true,
      3: false,
      4: false,
    })
  })
})

describe("elegir la página de Messenger", () => {
  const pages = [
    {
      id: "a",
      name: "A",
      instagram: { id: "i", username: "a" },
      takenByOtherStore: true,
      current: false,
    },
    { id: "b", name: "B", instagram: null, takenByOtherStore: false, current: false },
  ]
  it("marca la única que se puede elegir y deja las tomadas", () => {
    expect(defaultPage(pages)).toBe("b")
    expect(defaultPage([pages[0] as (typeof pages)[number]])).toBe("")
  })
  it("ofrece el Instagram unido solo si la tienda aún no tiene el suyo", () => {
    const withIg = pages[0]
    expect(offerInstagram(withIg, false)).toBe(true)
    expect(offerInstagram(withIg, true)).toBe(false)
    expect(offerInstagram(pages[1], false)).toBe(false)
  })
})
