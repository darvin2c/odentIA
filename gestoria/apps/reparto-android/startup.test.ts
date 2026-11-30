import { beforeEach, expect, it, vi } from "vitest"
import { forgetDays, rememberDays, remembered, rememberIdentity, stillToday } from "./startup"
import { wipeVault } from "./vault"

const disk = new Map<string, Uint8Array>()
const secure = new Map<string, string>()

vi.mock("expo-file-system", () => ({
  Paths: { document: "doc" },
  File: class {
    name: string
    constructor(_folder: string, name: string) {
      this.name = name
    }
    get exists() {
      return disk.has(this.name)
    }
    create() {
      disk.set(this.name, new Uint8Array())
    }
    write(bytes: Uint8Array) {
      disk.set(this.name, bytes)
    }
    bytesSync() {
      return disk.get(this.name) ?? new Uint8Array()
    }
    delete() {
      disk.delete(this.name)
    }
  },
}))
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (name: string) => secure.get(name) ?? null,
  setItemAsync: async (name: string, value: string) => void secure.set(name, value),
  deleteItemAsync: async (name: string) => void secure.delete(name),
}))
vi.mock("expo-crypto", () => ({
  getRandomBytes: (size: number) => crypto.getRandomValues(new Uint8Array(size)),
}))

const me = { person: { name: "Kevin", email: "k@x.test" }, profile: null, stores: [] }
const days = [{ orders: [{ name: "María Fernanda" }] }] as never
const noon = new Date(2026, 10, 30, 12).getTime()

beforeEach(async () => {
  await wipeVault()
  disk.clear()
  secure.clear()
})

it("guarda cifrado y lo abre solo su cuenta", async () => {
  await rememberIdentity({ id: "kevin", me })
  await rememberDays("kevin", days, noon)
  for (const bytes of disk.values()) {
    const text = new TextDecoder().decode(bytes)
    expect(text).not.toContain("Kevin")
    expect(text).not.toContain("Fernanda")
  }
  expect((await remembered("kevin", noon))?.saved?.days).toEqual(days)
  expect(await remembered("otra", noon)).toBeNull()
})

it("un archivo cambiado no abre", async () => {
  await rememberIdentity({ id: "kevin", me })
  const [name, bytes] = [...disk][0] ?? ["", new Uint8Array()]
  const changed = bytes.slice()
  changed[changed.length - 1] ^= 1
  disk.set(name, changed)
  expect(await remembered("kevin", noon)).toBeNull()
})

it("la lista de otro día no sirve y se borra", async () => {
  await rememberIdentity({ id: "kevin", me })
  await rememberDays("kevin", days, noon)
  const found = await remembered("kevin", noon + 24 * 3600_000)
  expect(found?.id).toBe("kevin")
  expect(found?.saved).toBeUndefined()
  expect([...disk.keys()]).toEqual(["reparto-identity.bin"])
})

it("al cerrar sesión no queda nada y lo que llegue tarde no se escribe", async () => {
  await rememberIdentity({ id: "kevin", me })
  await wipeVault()
  await rememberDays("kevin", days, noon)
  expect(disk.size).toBe(0)
  expect(secure.size).toBe(0)
  forgetDays()
})

it("la fecha es la del celular y nunca la de mañana", () => {
  expect(stillToday(noon, noon + 60_000)).toBe(true)
  expect(stillToday(noon + 60_000, noon)).toBe(false)
})
