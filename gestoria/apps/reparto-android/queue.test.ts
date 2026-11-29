import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * La cola de gestorIA Reparto (`queue.ts`): lo marcado se envía en orden, con su clave; sin señal
 * espera (y lo que sigue también); lo que el servidor rechaza no se reintenta; mientras se puede
 * deshacer, no sale; y queda guardado en el celular.
 */

const disk = vi.hoisted(() => new Map<string, string>())
const send = vi.hoisted(() => vi.fn(async (_path: string, _init: RequestInit) => ({ ok: true })))

vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }))
vi.mock("expo-crypto", () => ({ randomUUID: () => "key" }))
vi.mock("./client", () => ({
  HttpError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message)
    }
  },
  request: send,
}))
// El disco del celular, en la memoria.
vi.mock("expo-file-system", () => {
  const join = (parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/")
  class File {
    uri: string
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts)
    }
    get exists() {
      return disk.has(this.uri)
    }
    create() {
      if (this.exists) throw new Error("ya existe")
      disk.set(this.uri, "")
    }
    write(content: string) {
      disk.set(this.uri, content)
    }
    textSync() {
      return disk.get(this.uri) ?? ""
    }
    delete() {
      disk.delete(this.uri)
    }
    move(to: File) {
      if (to.exists) throw new Error("ya existe")
      disk.set(to.uri, this.textSync())
      disk.delete(this.uri)
      this.uri = to.uri
    }
    copy(to: File) {
      disk.set(to.uri, this.textSync())
    }
  }
  class Directory {
    uri: string
    exists = true
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(parts)
    }
    create() {}
    list() {
      return [...disk.keys()]
        .filter((uri) => uri.startsWith(`${this.uri}/`))
        .map((uri) => new File(uri))
    }
  }
  return { File, Directory, Paths: { document: "file:///docs" } }
})

import { HttpError } from "./client"
import {
  deviceQueue,
  flush,
  MAX_SERVER_TRIES,
  memoryQueue,
  outcomeOf,
  type Pending,
  sendAction,
  UNDO_MS,
} from "./queue"

const at = 1_000_000
const who = "kevin"
const due = at + UNDO_MS + 1

function item(key: string, over: Partial<Pending> = {}): Pending {
  return {
    key,
    kind: "shipped",
    who,
    storeId: "tienda",
    orderId: `pedido-${key}`,
    data: {},
    photo: null,
    at,
    label: key,
    tries: 0,
    rejected: null,
    ...over,
  }
}

beforeEach(() => {
  disk.clear()
  send.mockClear()
})

describe("la cola de lo marcado", () => {
  it("envía en el orden en que se marcó y borra lo que salió", async () => {
    const store = memoryQueue()
    await store.put(item("b", { at: at + 1 }))
    await store.put(item("a"))
    const sent: string[] = []
    const result = await flush(store, async (p) => void sent.push(p.key), who, due)
    expect(sent).toEqual(["a", "b"])
    expect(result).toMatchObject({ waiting: false, rejected: [] })
    expect(await store.all()).toEqual([])
  })

  it("mientras se puede deshacer, no sale", async () => {
    const store = memoryQueue()
    await store.put(item("a"))
    const sent: string[] = []
    const result = await flush(store, async (p) => void sent.push(p.key), who, at + 1000)
    expect(sent).toEqual([])
    expect(result.waiting).toBe(true)
  })

  it("sin señal espera con la misma clave, y lo que sigue también", async () => {
    const store = memoryQueue()
    await store.put(item("shipped"))
    await store.put(item("delivered", { at: at + 1, kind: "delivered" }))
    const result = await flush(
      store,
      async () => {
        throw new HttpError(0, "Sin conexión")
      },
      who,
      due,
    )
    expect(result.waiting).toBe(true)
    expect((await store.all()).map((p) => [p.key, p.tries])).toEqual([
      ["shipped", 1],
      ["delivered", 0],
    ])
    const keys: string[] = []
    await flush(store, async (p) => void keys.push(p.key), who, due + 1)
    expect(keys).toEqual(["shipped", "delivered"])
  })

  it("lo que el servidor rechaza no se reintenta: queda con su motivo", async () => {
    const store = memoryQueue()
    await store.put(item("a", { kind: "delivered" }))
    const result = await flush(
      store,
      async () => {
        throw new HttpError(409, "Hay un pago por confirmar.")
      },
      who,
      due,
    )
    expect(result.rejected.map((p) => p.rejected)).toEqual(["Hay un pago por confirmar."])
    const again: string[] = []
    await flush(store, async (p) => void again.push(p.key), who, due + 1)
    expect(again).toEqual([])
  })

  it("lo de otra cuenta en el mismo celular no se envía con esta", async () => {
    const store = memoryQueue()
    await store.put(item("a", { who: "jhon" }))
    const sent: string[] = []
    await flush(store, async (p) => void sent.push(p.key), who, due)
    expect(sent).toEqual([])
  })

  it("al cambiar de cuenta a mitad, no sigue ni cuenta el intento", async () => {
    const store = memoryQueue()
    await store.put(item("a"))
    await store.put(item("b", { at: at + 1 }))
    let active = true
    const tried: string[] = []
    await flush(
      store,
      async (p) => {
        tried.push(p.key)
        active = false
        throw new HttpError(401, "La cuenta ha cambiado.")
      },
      who,
      due,
      () => active,
    )
    expect(tried).toEqual(["a"])
    expect((await store.all()).map((p) => p.tries)).toEqual([0, 0])
  })

  it("si el servidor no puede con uno, espera ese pedido y no los demás; al final lo dice", async () => {
    const store = memoryQueue()
    await store.put(item("a", { kind: "delivered", orderId: "uno" }))
    await store.put(item("b", { at: at + 1, orderId: "uno" }))
    await store.put(item("c", { at: at + 2, orderId: "dos" }))
    const broken = async (p: Pending) => {
      if (p.orderId === "uno") throw new HttpError(500, "Algo falló")
    }
    const first = await flush(store, broken, who, due + 2)
    expect(first.sent.map((p) => p.key)).toEqual(["c"])
    expect(first.waiting).toBe(true)
    for (let i = 1; i < MAX_SERVER_TRIES; i++) await flush(store, broken, who, due + 2)
    const left = await store.all()
    expect(left.find((p) => p.key === "a")?.rejected).toMatch(/Avísale a la tienda/)
    expect(left.find((p) => p.key === "b")?.rejected).toBeNull()
  })

  it("sin respuesta o sin sesión, espera; un no del servidor, se dice", () => {
    expect(outcomeOf(new HttpError(0, "x"))).toBe("sin_senal")
    expect(outcomeOf(new HttpError(503, "x"))).toBe("esperar")
    expect(outcomeOf(new HttpError(401, "x"))).toBe("esperar")
    expect(outcomeOf(new HttpError(404, "Ese pedido ya no está"))).toEqual({
      rejected: "Ese pedido ya no está",
    })
  })
})

describe("en el celular", () => {
  const folder = "file:///docs/reparto-queue"

  it("sigue ahí al volver a abrir la app, y se borra con su foto", async () => {
    disk.set(`${folder}/a.jpg`, "foto")
    await deviceQueue().put(item("a"))
    await deviceQueue().put(item("a", { tries: 2 }))
    expect((await deviceQueue().all()).map((p) => [p.key, p.tries])).toEqual([["a", 2]])
    await deviceQueue().remove("a")
    expect(disk.size).toBe(0)
  })

  it("si la app se cierra a medio guardar, queda una copia completa", async () => {
    disk.set(`${folder}/a.tmp`, JSON.stringify(item("a", { tries: 1 })))
    disk.set(`${folder}/b.json`, JSON.stringify(item("b")))
    disk.set(`${folder}/b.tmp`, '{"key":')
    expect((await deviceQueue().all()).map((p) => p.key).sort()).toEqual(["a", "b"])
    await deviceQueue().put(item("a", { tries: 2 }))
    expect(disk.has(`${folder}/a.tmp`)).toBe(false)
  })
})

describe("el envío", () => {
  it("repite la clave de la acción", async () => {
    await sendAction(item("a", { data: { motive: "no_estaba" }, kind: "not_delivered" }))
    const [path, init] = send.mock.calls[0]!
    expect(path).toBe("/api/courier/stores/tienda/orders/pedido-a/not-delivered")
    expect(JSON.parse(String(init.body))).toEqual({ motive: "no_estaba", key: "a" })
  })

  it("con foto manda los datos y el archivo en su campo", async () => {
    disk.set("file:///foto.jpg", "foto")
    await sendAction(item("a", { kind: "proof", photo: "file:///foto.jpg" }))
    const form = send.mock.calls[0]![1].body as FormData
    expect(form.has("datos")).toBe(true)
    expect(form.has("captura")).toBe(true)
  })

  it("una foto que ya no está se dice, sin frenar la cola", async () => {
    const lost = item("a", { kind: "agency", photo: "file:///no.jpg" })
    const error = await sendAction(lost).catch((e: unknown) => e)
    expect(outcomeOf(error)).toHaveProperty("rejected")
    expect(send).not.toHaveBeenCalled()
  })
})
