import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createLookWait, LOOK_WAIT_MS, unlookedOf, waitText } from "./look-wait"

describe("la espera antes de que la IA mire", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("mira cuando vencen los segundos, una sola vez", () => {
    const fire = vi.fn()
    const wait = createLookWait({ onFire: fire })
    wait.arm()
    vi.advanceTimersByTime(LOOK_WAIT_MS - 1)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fire).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(LOOK_WAIT_MS * 3)
    expect(fire).toHaveBeenCalledTimes(1)
  })

  it("cada foto nueva reinicia la espera", () => {
    const fire = vi.fn()
    const wait = createLookWait({ onFire: fire })
    wait.arm()
    vi.advanceTimersByTime(3000)
    wait.arm()
    vi.advanceTimersByTime(3000)
    expect(fire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(fire).toHaveBeenCalledTimes(1)
  })

  it("«Mirar ya» la adelanta y no mira dos veces", () => {
    const fire = vi.fn()
    const wait = createLookWait({ onFire: fire })
    wait.arm()
    wait.now()
    expect(fire).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(LOOK_WAIT_MS * 2)
    expect(fire).toHaveBeenCalledTimes(1)
  })

  it("«Mirar ya» sin espera en marcha no hace nada", () => {
    const fire = vi.fn()
    createLookWait({ onFire: fire }).now()
    expect(fire).not.toHaveBeenCalled()
  })

  it("cancelar no mira", () => {
    const fire = vi.fn()
    const wait = createLookWait({ onFire: fire })
    wait.arm()
    wait.cancel()
    vi.advanceTimersByTime(LOOK_WAIT_MS * 2)
    expect(fire).not.toHaveBeenCalled()
    expect(wait.waiting()).toBe(false)
  })

  it("avisa cuando empieza y cuando termina, sin repetir al reiniciar", () => {
    const seen: boolean[] = []
    const wait = createLookWait({ onFire: () => {}, onWaiting: (w) => seen.push(w) })
    wait.arm()
    wait.arm()
    expect(seen).toEqual([true])
    vi.advanceTimersByTime(LOOK_WAIT_MS)
    expect(seen).toEqual([true, false])
    wait.arm()
    wait.cancel()
    expect(seen).toEqual([true, false, true, false])
  })
})

describe("lo que falta por mirar", () => {
  const photo = (key: string, state = "done") => ({ key, state })

  it("la primera vez son todas las fotos", () => {
    const r = unlookedOf([photo("a"), photo("b")], new Set())
    expect(r).toEqual({ count: 2, first: true })
    expect(waitText(r, 2).title).toBe("La IA mirará tus fotos en un momento…")
    expect(waitText({ count: 1, first: true }, 1).title).toBe("La IA mirará tu foto en un momento…")
  })

  it("después de mirar, solo lo nuevo", () => {
    const r = unlookedOf([photo("a"), photo("b"), photo("c")], new Set(["a", "b"]))
    expect(r).toEqual({ count: 1, first: false })
    expect(waitText(r, 3)).toEqual({
      title: "La IA mirará la foto nueva en un momento…",
      hint: "Solo propone lo que falta o lo nuevo.",
    })
  })

  it("lo que todavía sube o falló no cuenta", () => {
    const r = unlookedOf([photo("a"), photo("b", "sending"), photo("c", "failed")], new Set())
    expect(r.count).toBe(1)
  })

  it("nada por mirar cuando ya las miró todas", () => {
    expect(unlookedOf([photo("a")], new Set(["a"])).count).toBe(0)
  })
})
