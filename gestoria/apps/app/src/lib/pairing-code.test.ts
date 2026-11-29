import { describe, expect, it } from "vitest"
import { cameraProblem, pairingCodeOf } from "./pairing-code"

describe("el código de «Mi QR»", () => {
  it("vale escaneado o escrito, con espacios, guiones o minúsculas", () => {
    expect(pairingCodeOf("ABCD2345")).toBe("ABCD2345")
    expect(pairingCodeOf(" abcd-23 45 ")).toBe("ABCD2345")
  })

  it("otro QR no es un código: ni un link, ni uno corto, ni con letras que se confunden", () => {
    expect(pairingCodeOf("https://gestoria24.com/android")).toBeNull()
    expect(pairingCodeOf("ABCD234")).toBeNull()
    expect(pairingCodeOf("ABCD2340")).toBeNull()
    expect(pairingCodeOf("ABCD234O")).toBeNull()
  })

  it("dice qué hacer si la cámara no abre", () => {
    const denied = Object.assign(new Error("no"), { name: "NotAllowedError" })
    expect(cameraProblem(denied)).toContain("permiso")
    expect(cameraProblem(new Error("sin cámara"))).toContain("Escribe el código")
  })
})
