import { expect, it } from "vitest"
import { accessWords } from "./no-admin-access"

it("dice qué acceso tiene la cuenta que no entra a la administración", () => {
  expect(accessWords({ staff: false, registered: false, partner: null })).toContain("No es del equipo de la administración ni partner")
  expect(accessWords({ staff: false, registered: true, partner: null })).toContain("su acceso está desactivado")
  expect(accessWords({ staff: false, registered: false, partner: "pendiente" })).toContain("espera que la administración lo active")
  expect(accessWords({ staff: false, registered: false, partner: "inactivo" })).toContain("acceso de partner está desactivado")
})
