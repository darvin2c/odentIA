import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { removeWithUndo, settleRemovals, UNDO_MS } from "./pending-removal"
import { viewerTitle } from "./photo-viewer"

const toastMock = vi.hoisted(() => vi.fn())
vi.mock("@odentia/ui", () => ({ toast: toastMock }))

describe("quitar una foto con «Deshacer»", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    toastMock.mockClear()
  })
  afterEach(() => vi.useRealTimers())

  it("borra de verdad solo al vencer la espera", async () => {
    const commit = vi.fn(async () => undefined)
    removeWithUndo({ id: "a", done: "Quitaste la foto", commit })
    expect(commit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10)
    expect(commit).toHaveBeenCalledOnce()
  })

  it("«Deshacer» antes de vencer no borra nada", async () => {
    const commit = vi.fn(async () => undefined)
    removeWithUndo({ id: "b", done: "Quitaste la foto", commit })
    const action = toastMock.mock.calls[0]?.[1]?.action
    expect(action.label).toBe("Deshacer")
    action.onClick()
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2)
    expect(commit).not.toHaveBeenCalled()
  })

  it("si el borrado falla, avisa", async () => {
    const onFail = vi.fn()
    removeWithUndo({
      id: "c",
      done: "Quitaste la foto",
      commit: async () => {
        throw new Error("no")
      },
      onFail,
    })
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10)
    expect(onFail).toHaveBeenCalledOnce()
  })

  it("crear dentro de la espera borra antes la foto quitada, una sola vez", async () => {
    const order: string[] = []
    const commit = vi.fn(async () => {
      order.push("borrar")
    })
    removeWithUndo({ id: "c", done: "Quitaste la foto", commit })
    await settleRemovals(["c"])
    order.push("crear")
    expect(order).toEqual(["borrar", "crear"])
    await vi.advanceTimersByTimeAsync(UNDO_MS * 2)
    expect(commit).toHaveBeenCalledOnce()
  })

  it("lo que no es de este producto sigue esperando", async () => {
    const commit = vi.fn(async () => undefined)
    removeWithUndo({ id: "d", done: "Quitaste la foto", commit })
    await settleRemovals(["otra"])
    expect(commit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(UNDO_MS + 10)
    expect(commit).toHaveBeenCalledOnce()
  })
})

describe("el título del visor", () => {
  const photo = { id: "x", src: null, thumb: null, cover: false }
  it("dice cuál es, el color y la portada", () => {
    expect(viewerTitle({ ...photo, color: "marrón", cover: true }, 1, 3)).toBe(
      "2 de 3 · marrón · ★ Portada",
    )
    expect(viewerTitle(photo, 0, 1)).toBe("1 de 1")
  })
})
