import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  type CutoutReply,
  type CutoutRequest,
  loadModel,
  MODEL_URL,
  ModelDownloadError,
  SIDE,
} from "./background-removal-model"

/**
 * «Quitar el fondo» sin navegador ni red: con qué corre, el paso al procesador, el lienzo y el
 * modelo guardado. Que el modelo recorta de verdad se prueba aparte, en un navegador.
 */

/** Un navegador de mentira: anota lo que se pide al worker y lo que se dibuja. */
function fakeBrowser(
  options: {
    adapter?: unknown
    offscreen?: boolean
    webp?: boolean
    bytes?: (width: number) => number
  } = {},
) {
  const sent: CutoutRequest[] = []
  const terminated: string[] = []
  const drawn: { kind: "offscreen" | "element"; width: number; operation: string }[] = []
  const answers: Array<(request: CutoutRequest) => CutoutReply[] | "crash"> = []

  class FakeWorker {
    onmessage: ((event: { data: CutoutReply }) => void) | null = null
    onerror: ((event: { message: string }) => void) | null = null
    engine = ""
    postMessage(request: CutoutRequest) {
      this.engine = request.engine
      sent.push(request)
      const answer = answers.shift() ?? done
      queueMicrotask(() => {
        const replies = answer(request)
        if (replies === "crash") this.onerror?.({ message: "se cayó" })
        else for (const data of replies) this.onmessage?.({ data })
      })
    }
    terminate() {
      terminated.push(this.engine)
    }
  }

  const canvasOf = (kind: "offscreen" | "element", width = 0, height = 0) => {
    const canvas = {
      width,
      height,
      getContext: () => {
        const ctx = {
          globalCompositeOperation: "source-over",
          drawImage: () =>
            drawn.push({ kind, width: canvas.width, operation: ctx.globalCompositeOperation }),
          getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
          }),
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: () => {},
        }
        return ctx
      },
    }
    const blob = (type: string) => {
      const real = type === "image/webp" && options.webp === false ? "image/png" : type
      const size = options.bytes?.(canvas.width) ?? 10
      return { type: real, size } as Blob
    }
    return Object.assign(
      canvas,
      kind === "offscreen"
        ? { convertToBlob: async ({ type }: { type: string }) => blob(type) }
        : { toBlob: (resolve: (b: Blob) => void, type: string) => resolve(blob(type)) },
    )
  }

  vi.stubGlobal("Worker", FakeWorker)
  vi.stubGlobal("navigator", {
    gpu:
      options.adapter === undefined ? undefined : { requestAdapter: async () => options.adapter },
  })
  vi.stubGlobal(
    "OffscreenCanvas",
    options.offscreen === false
      ? undefined
      : function Offscreen(width: number, height: number) {
          return canvasOf("offscreen", width, height)
        },
  )
  vi.stubGlobal("document", { createElement: () => canvasOf("element") })
  vi.stubGlobal("createImageBitmap", async () => ({ width: 1600, height: 1200, close() {} }))
  return { sent, terminated, drawn, answers }
}

const done = (): CutoutReply[] => [
  { type: "looking" },
  { type: "done", logits: new Float32Array(SIDE * SIDE) },
]
const failed = (reason: "download" | "engine") => (): CutoutReply[] => [
  { type: "failed", reason, detail: "x" },
]
const goodAdapter = { features: new Set(["shader-f16"]) }
const photo = {} as Blob

/** El módulo limpio: sin la placa dada por fallada ni un modelo retenido de la prueba anterior. */
const fresh = async () => {
  vi.resetModules()
  return import("./background-removal")
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("con qué corre", () => {
  const cases: Array<[string, unknown, "gpu" | "cpu"]> = [
    ["con placa que hace media precisión", goodAdapter, "gpu"],
    ["sin WebGPU", undefined, "cpu"],
    ["sin placa que la sirva", null, "cpu"],
    ["sin media precisión", { features: new Set() }, "cpu"],
    ["con una placa simulada", { ...goodAdapter, info: { isFallbackAdapter: true } }, "cpu"],
  ]
  for (const [name, adapter, engine] of cases)
    it(`${name}: ${engine}`, async () => {
      fakeBrowser({ adapter })
      expect(await (await fresh()).cutoutEngine()).toBe(engine)
    })

  it("sin WebAssembly o sin workers no puede, y no pide nada", async () => {
    const browser = fakeBrowser()
    vi.stubGlobal("WebAssembly", undefined)
    const lib = await fresh()
    expect(await lib.cutoutEngine()).toBeNull()
    await expect(lib.removeBackground(photo)).rejects.toThrow(/no puede quitar el fondo/)
    expect(browser.sent).toEqual([])
  })
})

describe("la vuelta", () => {
  it("con el procesador suelta la memoria al terminar", async () => {
    const browser = fakeBrowser()
    const out = await (await fresh()).removeBackground(photo)
    expect(out.type).toBe("image/webp")
    expect(browser.sent.map((r) => r.engine)).toEqual(["cpu"])
    expect(browser.sent[0]?.input).toHaveLength(3 * SIDE * SIDE)
    expect(browser.terminated).toEqual(["cpu"])
    expect(browser.drawn.at(-1)).toMatchObject({ width: 1600, operation: "destination-in" })
  })

  it("con la placa la deja lista", async () => {
    const browser = fakeBrowser({ adapter: goodAdapter })
    await (await fresh()).removeBackground(photo)
    expect(browser.terminated).toEqual([])
  })

  it("si la placa falla, avisa antes y sigue con el procesador, ya sin volver a ella", async () => {
    const browser = fakeBrowser({ adapter: goodAdapter })
    browser.answers.push(failed("engine"))
    const lib = await fresh()
    const steps: string[] = []
    await lib.removeBackground(photo, (s) => steps.push(`${s.step}/${browser.sent.length}`))
    expect(browser.sent.map((r) => r.engine)).toEqual(["gpu", "cpu"])
    // «slower» llega con un solo pedido hecho: antes de empezar el del procesador.
    expect(steps).toEqual(["slower/1", "looking/2"])
    expect(browser.sent[1]?.input).toHaveLength(3 * SIDE * SIDE)
    expect(await lib.cutoutEngine()).toBe("cpu")
  })

  it("sin red no cambia de motor: dice que se reintente", async () => {
    const browser = fakeBrowser({ adapter: goodAdapter })
    browser.answers.push(failed("download"))
    const lib = await fresh()
    await expect(lib.removeBackground(photo)).rejects.toThrow(/No se pudo bajar/)
    expect(browser.sent).toHaveLength(1)
    expect(await lib.cutoutEngine()).toBe("gpu")
  })

  it("si el procesador no puede, lo dice, y la siguiente empieza limpia", async () => {
    const browser = fakeBrowser()
    browser.answers.push(failed("engine"))
    const lib = await fresh()
    await expect(lib.removeBackground(photo)).rejects.toThrow(/Tu foto sigue como estaba/)
    await expect(lib.removeBackground(photo)).resolves.toBeTruthy()
    expect(browser.terminated).toEqual(["cpu", "cpu"])
  })

  it("si el worker ni arranca, dice que este navegador no puede, no que falló la descarga", async () => {
    const browser = fakeBrowser()
    browser.answers.push(() => "crash")
    const error = await (await fresh()).removeBackground(photo).catch((e: Error) => e)
    expect((error as Error).message).toMatch(/Este navegador no puede quitar el fondo/)
    expect((error as Error).message).not.toMatch(/No se pudo bajar/)
  })

  it("va una a la vez", async () => {
    const browser = fakeBrowser()
    const lib = await fresh()
    let atSecond = -1
    browser.answers.push(done, (request) => {
      atSecond = browser.terminated.length
      expect(request.engine).toBe("cpu")
      return done()
    })
    await Promise.all([lib.removeBackground(photo), lib.removeBackground(photo)])
    // La segunda se pidió cuando la primera ya había terminado.
    expect(atSecond).toBe(1)
  })

  it("retiene el modelo que no se pudo guardar y lo entrega a la siguiente", async () => {
    const browser = fakeBrowser()
    const model = new ArrayBuffer(4)
    browser.answers.push(() => [{ type: "unsaved", model }, ...done()])
    const lib = await fresh()
    await lib.removeBackground(photo)
    await lib.removeBackground(photo)
    expect(browser.sent.map((r) => r.model)).toEqual([null, model])
    expect(await lib.modelSaved()).toBe(true)
  })
})

describe("el lienzo", () => {
  it("sin OffscreenCanvas usa uno común y, sin WebP, PNG", async () => {
    const browser = fakeBrowser({ offscreen: false, webp: false })
    const out = await (await fresh()).removeBackground(photo)
    expect(out.type).toBe("image/png")
    expect(browser.drawn.every((d) => d.kind === "element")).toBe(true)
  })

  it("achica la que pasa lo que acepta el servidor", async () => {
    const browser = fakeBrowser({ bytes: (width) => (width > 1000 ? 9_000_000 : 5_000_000) })
    const out = await (await fresh()).removeBackground(photo)
    expect(out.size).toBe(5_000_000)
    expect(browser.drawn.at(-1)?.width).toBe(900)
  })
})

describe("el modelo guardado", () => {
  const body = new Uint8Array([1, 2, 3, 4])
  function fakeCaches(initial?: Uint8Array, full = false) {
    const store = new Map<string, Uint8Array>()
    if (initial) store.set(MODEL_URL, initial)
    vi.stubGlobal("caches", {
      open: async () => ({
        match: async (url: string) => {
          const kept = store.get(url)
          return kept && new Response(kept.slice())
        },
        put: async (url: string, response: Response) => {
          if (full) throw new Error("sin espacio")
          store.set(url, new Uint8Array(await response.arrayBuffer()))
        },
        delete: async (url: string) => store.delete(url),
      }),
    })
    return store
  }
  const network = (bytes: Uint8Array = body) => {
    const fetch = vi.fn(async () => new Response(bytes.slice()))
    vi.stubGlobal("fetch", fetch)
    return fetch
  }

  it("la primera vez lo baja con su avance y lo guarda; después no", async () => {
    const store = fakeCaches()
    const fetch = network()
    const parts: number[] = []
    const first = await loadModel((p) => parts.push(p), 4)
    expect(new Uint8Array(first.bytes)).toEqual(body)
    expect(first.saved).toBe(true)
    expect(parts.at(-1)).toBe(1)
    expect(store.get(MODEL_URL)).toEqual(body)
    await loadModel(() => {}, 4)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("uno guardado cortado se borra y se vuelve a bajar", async () => {
    const store = fakeCaches(new Uint8Array([1]))
    const fetch = network()
    await loadModel(() => {}, 4)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(store.get(MODEL_URL)).toEqual(body)
  })

  for (const [name, setUp] of [
    ["sin `caches` (fuera de https)", () => vi.stubGlobal("caches", undefined)],
    [
      "si abrirlo falla (modo privado)",
      () =>
        vi.stubGlobal("caches", {
          open: async () => {
            throw new Error("SecurityError")
          },
        }),
    ],
    ["sin espacio para guardarlo", () => fakeCaches(undefined, true)],
  ] as const)
    it(`${name} igual sirve y avisa que no quedó guardado`, async () => {
      setUp()
      network()
      const loaded = await loadModel(() => {}, 4)
      expect(new Uint8Array(loaded.bytes)).toEqual(body)
      expect(loaded.saved).toBe(false)
    })

  it("uno que llega cortado, de más o sin red no se guarda", async () => {
    const store = fakeCaches()
    for (const bytes of [new Uint8Array([1]), new Uint8Array(9)]) {
      network(bytes)
      await expect(loadModel(() => {}, 4)).rejects.toBeInstanceOf(ModelDownloadError)
    }
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch")
    })
    await expect(loadModel(() => {}, 4)).rejects.toBeInstanceOf(ModelDownloadError)
    expect(store.size).toBe(0)
  })
})
