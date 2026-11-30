import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

// Un navegador antiguo: sin `Map.groupBy`, `Promise.withResolvers` ni `crypto.randomUUID`.
const grouping = Object.getOwnPropertyDescriptor(Map, "groupBy")
const resolvers = Object.getOwnPropertyDescriptor(Promise, "withResolvers")
const random = crypto.getRandomValues.bind(crypto)

beforeAll(async () => {
  Reflect.deleteProperty(Map, "groupBy")
  Reflect.deleteProperty(Promise, "withResolvers")
  vi.stubGlobal("crypto", { getRandomValues: random })
  // El navegador con los datos del sitio bloqueados: tocar el almacenamiento lanza.
  const blocked = {}
  for (const name of ["localStorage", "sessionStorage"])
    Object.defineProperty(blocked, name, {
      configurable: true,
      get() {
        throw new Error("SecurityError")
      },
    })
  vi.stubGlobal("window", blocked)
  vi.resetModules()
  await import("./compat")
})

afterAll(() => {
  if (grouping) Object.defineProperty(Map, "groupBy", grouping)
  if (resolvers) Object.defineProperty(Promise, "withResolvers", resolvers)
  vi.unstubAllGlobals()
})

describe("compat", () => {
  it("agrupa en el orden en que llega", () => {
    const groups = Map.groupBy([1, 2, 3, 4], (n) => (n % 2 ? "impar" : "par"))
    expect([...groups]).toEqual([
      ["impar", [1, 3]],
      ["par", [2, 4]],
    ])
  })

  it("entrega la promesa con cómo cumplirla", async () => {
    const { promise, resolve } = Promise.withResolvers<string>()
    resolve("listo")
    await expect(promise).resolves.toBe("listo")
  })

  it("con el almacenamiento bloqueado deja uno en memoria", () => {
    window.localStorage.setItem("tema", "dark")
    expect(window.localStorage.getItem("tema")).toBe("dark")
    window.localStorage.removeItem("tema")
    expect(window.localStorage.getItem("tema")).toBeNull()
    expect(window.sessionStorage.length).toBe(0)
  })

  it("arma un UUID de versión 4", () => {
    const id = crypto.randomUUID()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(crypto.randomUUID()).not.toBe(id)
  })
})
