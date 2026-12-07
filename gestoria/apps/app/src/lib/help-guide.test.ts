import { describe, expect, it } from "vitest"

/**
 * La guía de la Ayuda vive en el servidor (`apps/api/src/help.ts`) y cita lo que dice esta app.
 * `help.test.ts` de la API lo comprueba cuando cambia la guía; esta prueba, cuando cambia la
 * pantalla: el CI corre solo los paquetes que cambiaron, y un botón renombrado aquí dejaría a la
 * guía diciendo otra cosa. Las dos leen el código como texto.
 */

const web = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.*"], {
  query: "?raw",
  import: "default",
  eager: true,
})
// Lo del repartidor lo cita de su propia app (solo sus archivos de arriba, sin pruebas).
const courier = import.meta.glob<string>(
  ["../../../reparto-android/*.{ts,tsx}", "!../../../reparto-android/*.test.*"],
  { query: "?raw", import: "default", eager: true },
)
const storefront = import.meta.glob<string>(
  ["../../../storefront/src/**/*.{ts,tsx}", "!../../../storefront/src/**/*.test.*"],
  { query: "?raw", import: "default", eager: true },
)
const [guideSource] = Object.values(
  import.meta.glob<string>("../../../api/src/help.ts", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)

/** El trozo del archivo de la guía desde `export const <name>` hasta el cierre de su valor. */
function section(name: string, end: RegExp): string {
  const source = guideSource ?? ""
  const start = source.indexOf(`export const ${name}`)
  expect(start, name).toBeGreaterThanOrEqual(0)
  const rest = source.slice(start)
  const close = rest.search(end)
  expect(close, name).toBeGreaterThan(0)
  return rest.slice(0, close)
}

describe("lo que la guía de la Ayuda cita de esta app", () => {
  it("cada texto entre «» de sus respuestas está en la pantalla de hoy", () => {
    const screens = [...Object.values(web), ...Object.values(courier), ...Object.values(storefront)].join("\n")
    const quoted = [...section("HELP_GUIDE", /\r?\n\]\r?\n/).matchAll(/«([^»]+)»/g)].map(
      ([, text]) => text as string,
    )
    expect(quoted.length).toBeGreaterThan(10)
    for (const text of quoted) expect(screens.includes(text), `«${text}»`).toBe(true)
  })

  it("cada pantalla a la que lleva existe; la Ayuda es el panel de la cabecera, sin página", () => {
    // Las direcciones de la tienda, como las arma Start desde `src/routes/` (`routeTree.gen.ts`).
    const routes =
      Object.entries(web).find(([file]) => file.endsWith("/routeTree.gen.ts"))?.[1] ?? ""
    const inStore = (path: string) => `/s/$id${path === "/" ? "" : path}`
    const paths = [...section("HELP_SCREENS", /\r?\n\} as const/).matchAll(/path: "([^"]+)"/g)].map(
      ([, path]) => path as string,
    )
    expect(paths.length).toBeGreaterThan(3)
    for (const path of paths) {
      const full = inStore(path)
      expect(routes.includes(`'${full}'`) || routes.includes(`'${full}/'`), path).toBe(true)
    }
    expect(routes.includes(`'${inStore("/ayuda")}'`)).toBe(false)
    const shell = Object.entries(web).find(([file]) => file.endsWith("/stores.tsx"))?.[1] ?? ""
    expect(shell.includes("<StoreHelpButton")).toBe(true)
  })
})
