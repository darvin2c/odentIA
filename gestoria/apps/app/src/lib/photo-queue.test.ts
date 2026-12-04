import { afterEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "./api"
import { photoQueue, type QueuedPhoto, queueSummary } from "./photo-queue"

vi.mock("./media", () => ({
  MEDIA_OFF: "MEDIA_OFF",
  isImageFile: (f: File) => f.type.startsWith("image/"),
  preparePhoto: async (f: File) => new Blob([f.name], { type: "image/jpeg" }),
}))

// Sin IndexedDB ni URL de objetos en Node: lo pendiente queda solo en memoria.
globalThis.URL.createObjectURL ??= () => "blob:prueba"
globalThis.URL.revokeObjectURL ??= () => undefined

const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" })
const settle = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => vi.useRealTimers())

describe("la cola de fotos", () => {
  it("una que falla se reintenta sola una vez y sube", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] })
    const queue = photoQueue("prueba:1")
    let calls = 0
    queue.send = async () => {
      calls++
      if (calls === 1) throw new Error("se cortó")
    }
    const uploaded = vi.fn()
    queue.onUploaded = uploaded
    void queue.add([photo("a.jpg")], "negro")
    await vi.runAllTimersAsync()
    expect(calls).toBe(2)
    expect(uploaded).toHaveBeenCalledOnce()
    expect(queue.items).toEqual([])
  })

  it("si vuelve a fallar, queda «No subió» con «Reintentar», y las demás siguen", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] })
    const queue = photoQueue("prueba:2")
    const sent: string[] = []
    queue.send = async (_blob, _group, name) => {
      if (name === "mala.jpg") throw new Error("falló")
      sent.push(name)
    }
    void queue.add([photo("mala.jpg"), photo("buena.jpg")], null)
    await vi.runAllTimersAsync()
    expect(sent).toEqual(["buena.jpg"])
    expect(queue.items.map((i) => [i.name, i.state])).toEqual([["mala.jpg", "failed"]])

    queue.send = async (_blob, _group, name) => void sent.push(name)
    queue.retry(queue.items[0]!.key)
    await vi.runAllTimersAsync()
    expect(sent).toEqual(["buena.jpg", "mala.jpg"])
    expect(queue.items).toEqual([])
  })

  it("una que pesa demasiado no se reintenta: «Pesa demasiado»", async () => {
    const queue = photoQueue("prueba:3")
    let calls = 0
    queue.send = async () => {
      calls++
      throw new ApiError(400, "PHOTO_TOO_LARGE", "La foto pesa demasiado")
    }
    await queue.add([photo("grande.jpg")], null)
    await settle()
    expect(calls).toBe(1)
    expect(queue.items[0]?.state).toBe("too_heavy")
  })

  it("lo que no es una foto queda marcado sin subir", async () => {
    const queue = photoQueue("prueba:4")
    queue.send = vi.fn()
    await queue.add([new File(["x"], "notas.txt", { type: "text/plain" })], null)
    expect(queue.items[0]?.state).toBe("not_photo")
    expect(queue.send).not.toHaveBeenCalled()
  })

  it("arriba solo se lee lo pendiente; cuando todas están, nada", () => {
    const item = (state: QueuedPhoto["state"]) => ({ key: state, state }) as unknown as QueuedPhoto
    expect(queueSummary([item("uploading"), item("waiting"), item("retrying")])).toBe(
      "1 subiendo · 1 en cola · 1 reintentando",
    )
    expect(queueSummary([item("failed")])).toBe("1 no subió")
    expect(queueSummary([])).toBe("")
    // Con una ya subida de la tanda: «1 lista» primero, mientras quede algo por subir.
    expect(queueSummary([item("uploading")], 1)).toBe("1 lista · 1 subiendo")
    expect(queueSummary([], 2)).toBe("")
  })

  it("cada foto dice cuánto va subido, de verdad", async () => {
    const queue = photoQueue("prueba:5")
    const seen: number[] = []
    queue.subscribe(() => {
      const p = queue.items[0]?.progress
      if (p !== undefined && seen.at(-1) !== p) seen.push(p)
    })
    queue.send = async (_blob, _group, _name, onProgress) => {
      onProgress(0.25)
      onProgress(0.251)
      onProgress(0.62)
      onProgress(1)
    }
    await queue.add([photo("a.jpg")], null)
    await settle()
    expect(seen).toEqual([0, 0.25, 0.62, 1])
    expect(queue.items).toEqual([])
    expect(queue.done).toBe(1)
  })
})
