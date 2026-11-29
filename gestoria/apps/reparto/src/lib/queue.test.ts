import { ApiError, SignedOut } from "@gestoria/sign-in/api"
import { describe, expect, it } from "vitest"
import { flush, MAX_SERVER_TRIES, memoryQueue, outcomeOf, type Pending, UNDO_MS } from "./queue"

/**
 * La cola de gestorIA Reparto (`queue.ts`): lo marcado se envía en orden, con su clave; sin señal
 * espera (y lo que sigue también); lo que el servidor rechaza no se reintenta; mientras se puede
 * deshacer, no sale.
 */

const at = 1_000_000

function item(key: string, over: Partial<Pending> = {}): Pending {
  return {
    key,
    kind: "shipped",
    who: "kevin@reparto.test",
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

describe("la cola de lo marcado", () => {
  it("envía en el orden en que se marcó y borra lo que salió", async () => {
    const store = memoryQueue()
    await store.put(item("b", { at: at + 1 }))
    await store.put(item("a"))
    const sent: string[] = []
    const result = await flush(
      store,
      async (p) => void sent.push(p.key),
      "kevin@reparto.test",
      at + UNDO_MS + 1,
    )
    expect(sent).toEqual(["a", "b"])
    expect(result).toMatchObject({ waiting: false, rejected: [] })
    expect(await store.all()).toEqual([])
  })

  it("mientras se puede deshacer, no sale", async () => {
    const store = memoryQueue()
    await store.put(item("a"))
    const sent: string[] = []
    const result = await flush(
      store,
      async (p) => void sent.push(p.key),
      "kevin@reparto.test",
      at + 1000,
    )
    expect(sent).toEqual([])
    expect(result.waiting).toBe(true)
  })

  it("sin señal espera con la misma clave, y lo que sigue también (salir va antes que entregar)", async () => {
    const store = memoryQueue()
    await store.put(item("shipped"))
    await store.put(item("delivered", { at: at + 1, kind: "delivered" }))
    const sent: string[] = []
    const result = await flush(
      store,
      async (p) => {
        if (p.key === "shipped") throw new ApiError(0, "NETWORK", "Sin conexión")
        sent.push(p.key)
      },
      "kevin@reparto.test",
      at + UNDO_MS + 1,
    )
    expect(sent).toEqual([])
    expect(result.waiting).toBe(true)
    const kept = await store.all()
    expect(kept.map((p) => [p.key, p.tries])).toEqual([
      ["shipped", 1],
      ["delivered", 0],
    ])
    // Al volver la señal sale todo, con las mismas claves.
    const keys: string[] = []
    await flush(store, async (p) => void keys.push(p.key), "kevin@reparto.test", at + UNDO_MS + 2)
    expect(keys).toEqual(["shipped", "delivered"])
  })

  it("lo que el servidor rechaza no se reintenta: queda con su motivo", async () => {
    const store = memoryQueue()
    await store.put(item("a", { kind: "delivered" }))
    const result = await flush(
      store,
      async () => {
        throw new ApiError(409, "PAYMENT_PENDING", "Hay un pago por confirmar.")
      },
      "kevin@reparto.test",
      at + UNDO_MS + 1,
    )
    expect(result.rejected.map((p) => p.rejected)).toEqual(["Hay un pago por confirmar."])
    const again: string[] = []
    await flush(store, async (p) => void again.push(p.key), "kevin@reparto.test", at + UNDO_MS + 2)
    expect(again).toEqual([])
  })

  it("lo de otra cuenta en el mismo celular no se envía con esta", async () => {
    const store = memoryQueue()
    await store.put(item("a", { who: "jhon@reparto.test" }))
    const sent: string[] = []
    await flush(store, async (p) => void sent.push(p.key), "kevin@reparto.test", at + UNDO_MS + 1)
    expect(sent).toEqual([])
  })

  it("si el servidor no puede con uno, espera lo de ese pedido y no lo de los demás; al final lo dice", async () => {
    const store = memoryQueue()
    await store.put(item("a", { kind: "delivered", orderId: "uno" }))
    await store.put(item("b", { at: at + 1, kind: "shipped", orderId: "uno" }))
    await store.put(item("c", { at: at + 2, kind: "shipped", orderId: "dos" }))
    const broken = async (p: Pending) => {
      if (p.orderId === "uno") throw new ApiError(500, "INTERNAL", "Algo falló")
    }
    const first = await flush(store, broken, "kevin@reparto.test", at + UNDO_MS + 3)
    expect(first.sent.map((p) => p.key)).toEqual(["c"])
    expect(first.waiting).toBe(true)
    for (let i = 1; i < MAX_SERVER_TRIES; i++)
      await flush(store, broken, "kevin@reparto.test", at + UNDO_MS + 3)
    const left = await store.all()
    expect(left.find((p) => p.key === "a")?.rejected).toMatch(/Avísale a la tienda/)
    expect(left.find((p) => p.key === "b")?.rejected).toBeNull()
  })

  it("sin respuesta o sin sesión, espera; un no del servidor, se dice", () => {
    expect(outcomeOf(new ApiError(0, "NETWORK", "x"))).toBe("sin_senal")
    expect(outcomeOf(new ApiError(503, "ACCOUNT_UNAVAILABLE", "x"))).toBe("esperar")
    expect(outcomeOf(new ApiError(502, "BAD_GATEWAY", "x"))).toBe("esperar")
    expect(outcomeOf(new SignedOut("x"))).toBe("esperar")
    expect(outcomeOf(new ApiError(404, "NOT_FOUND", "Ese pedido ya no está"))).toEqual({
      rejected: "Ese pedido ya no está",
    })
  })
})
