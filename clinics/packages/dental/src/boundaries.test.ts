/**
 * Lo común no depende de lo dental (ADR 0079). Lo dental vive en este paquete,
 * en las carpetas `dental/` de los servicios, el agente, la base y la API, y en
 * la app de odentIA; cada producto se conecta con lo común solo por
 * `products.ts` (servicios, agente y API) y, en las pantallas, por `productUi()` de
 * `@clinics/clinic-app` (ADR 0086). Ningún código de lo común importa lo dental: solo las pruebas de la
 * lista de abajo, que prueban lo común con odentIA como ejemplo. Un archivo
 * nuevo que lo necesite es una señal de que falta un punto de extensión del
 * producto, no de agregarlo aquí.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = join(import.meta.dirname, "..", "..", "..", "..")
// Las tablas del esquema dental (ADR 0079) y lo dental de los servicios y del agente también son lo dental.
const IMPORTS_DENTAL =
  /from "@clinics\/dental"|from "(\.\.?\/)+dental\/|import\("@clinics\/dental"\)|from "@clinics\/(db\/schema|db|services|agent)\/dental"|from "\.\/dental\.js"/

/**
 * Las pruebas y mediciones de lo común que usan lo dental como ejemplo (el
 * odontograma en el cierre de la atención, la biblioteca de odentIA al
 * sembrar, Clío): solo pruebas, nunca código que corre (entrega 8).
 */
const STILL_COUPLED = [
  "clinics/packages/agent/src/consumo.eval.ts",
  "clinics/packages/agent/src/product-prompts.test.ts",
  "clinics/apps/api/src/routes/services.test.ts",
  "clinics/apps/api/src/routes/timeline.test.ts",
  "clinics/packages/db/src/procedure-seeds.test.ts",
  "clinics/packages/services/src/agenda-especialidades.test.ts",
  "clinics/packages/services/src/clinica-otro-pais.test.ts",
  "clinics/packages/services/src/composite-keys.test.ts",
  "clinics/packages/services/src/diagnosis-codes.test.ts",
  "clinics/packages/services/src/encounter-lifecycle.test.ts",
  "clinics/packages/services/src/patient-history.test.ts",
  "clinics/packages/services/src/patients.test.ts",
  "clinics/packages/services/src/procedure-codings.test.ts",
  "clinics/packages/services/src/service-interest.test.ts",
  "clinics/packages/services/src/treatment-journey.test.ts",
  // El visor de tomografías se prueba con el fantasma de odentIA (`generateCbctPhantom`).
  "clinics/packages/clinic-app/src/lib/cbct-arch.test.ts",
  "clinics/packages/clinic-app/src/lib/cbct-volume.test.ts",
]

/** Carpetas comunes: ninguno de sus archivos importa lo dental salvo la lista. */
const COMMON = [
  "clinics/packages/clinical/src",
  "clinics/packages/services/src",
  "clinics/packages/db/src",
  "clinics/packages/agent/src",
  "clinics/packages/auth/src",
  "shared/packages/channels/src",
  "shared/packages/mail/src",
  "shared/packages/ui/src",
  "shared/packages/ui-patterns/src",
  "clinics/packages/clinic-app/src",
  "clinics/apps/medical-clinic/src",
  "clinics/apps/optical-clinic/src",
  "clinics/packages/optical/src",
  "clinics/apps/api/src",
  "clinics/apps/worker/src",
  "clinics/apps/panel/src",
  "admin/apps/web/src",
]
/**
 * Dentro de lo común, lo que ya es del producto dental, y `products.ts`: el
 * único lugar que conecta cada producto con los momentos de lo común.
 */
const DENTAL_INSIDE = [
  "clinics/packages/services/src/dental/",
  "clinics/packages/agent/src/dental/",
  "clinics/packages/db/src/dental/",
  "clinics/apps/api/src/routes/dental/",
  "clinics/apps/api/src/routes/products.ts",
  "clinics/packages/services/src/products.ts",
  "clinics/packages/agent/src/products.ts",
  // Las bibliotecas de cada producto, sembradas juntas.
  "clinics/packages/db/src/products.ts",
]

function filesUnder(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) out.push(...filesUnder(path))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path)
  }
  return out
}

describe("límites entre lo común y lo dental (ADR 0079)", () => {
  const coupled = COMMON.flatMap(filesUnder)
    .filter((file) => !DENTAL_INSIDE.some((dir) => file.startsWith(dir)))
    .filter((file) => IMPORTS_DENTAL.test(readFileSync(join(ROOT, file), "utf8")))
    .map((file) => relative(ROOT, join(ROOT, file)).split("\\").join("/"))
    .sort()

  it("clinical nunca importa lo dental", () => {
    expect(coupled.filter((file) => file.startsWith("clinics/packages/clinical/"))).toEqual([])
  })

  it("lo común solo importa lo dental donde aún falta separarlo", () => {
    const fresh = coupled.filter((file) => !STILL_COUPLED.includes(file))
    expect(fresh, "archivos comunes nuevos que importan lo dental").toEqual([])
  })

  it("en la lista solo hay pruebas y mediciones, nunca código que corre", () => {
    expect(STILL_COUPLED.filter((file) => !/.(test|eval).ts$/.test(file))).toEqual([])
  })

  it("la lista se achica: lo que ya no importa lo dental sale de ella", () => {
    const done = STILL_COUPLED.filter((file) => !coupled.includes(file))
    expect(done, "quitar de STILL_COUPLED").toEqual([])
  })
})
