// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ScheduleSnapPager } from "./snap-pager.js"

/**
 * jsdom no hace layout ni desplaza: el ancho y el desplazamiento del pager se fijan a mano, y el
 * observador de tamaño se dispara cuando la prueba dice que la ventana cambió.
 */
let resized: (() => void) | null = null
const originalObserver = window.ResizeObserver

beforeEach(() => {
  vi.useFakeTimers()
  window.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      resized = () => callback([], this as unknown as ResizeObserver)
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  window.ResizeObserver = originalObserver
  resized = null
})

function setup() {
  const onStep = vi.fn()
  const box = { width: 358, left: 0 }
  render(
    <ScheduleSnapPager
      aria-label="Días"
      position="2026-11-26"
      onStep={onStep}
      renderPane={(offset) => <button type="button">Día {offset}</button>}
    />,
  )
  const root = screen.getByRole("group", { name: "Días" })
  Object.defineProperty(root, "clientWidth", { configurable: true, get: () => box.width })
  Object.defineProperty(root, "scrollLeft", {
    configurable: true,
    get: () => box.left,
    set: (value: number) => {
      box.left = value
    },
  })
  // Como al montar: el panel del centro.
  box.left = box.width
  const scrollTo = (left: number) => {
    box.left = left
    fireEvent.scroll(root)
  }
  return { onStep, box, root, scrollTo }
}

describe("ScheduleSnapPager", () => {
  it("deslizar hasta el vecino pasa al siguiente o al anterior", () => {
    const { onStep, box, scrollTo } = setup()
    scrollTo(box.width * 2)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(onStep).toHaveBeenLastCalledWith(1)
    scrollTo(0)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(onStep).toHaveBeenLastCalledWith(-1)
  })

  it("con el dedo puesto no cambia, aunque esté sobre el vecino", () => {
    const { onStep, box, root, scrollTo } = setup()
    fireEvent.touchStart(root)
    scrollTo(box.width * 2)
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onStep).not.toHaveBeenCalled()
    fireEvent.touchEnd(root)
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(onStep).toHaveBeenCalledWith(1)
  })

  it("una captura de página entera lo deja a medio camino: no cambia de día y vuelve al centro", () => {
    const { onStep, box, scrollTo } = setup()
    // Lo que dejó Chromium al estirar la ventana para la captura (medido en la story).
    scrollTo(82)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(onStep).not.toHaveBeenCalled()
    expect(box.left).toBe(box.width)
  })

  it("girar el teléfono (otro ancho) no cambia de día: se queda en el panel del centro", () => {
    const { onStep, box, scrollTo } = setup()
    // El desplazamiento viejo con el ancho nuevo quedaría más cerca del vecino de la izquierda.
    box.width = 844
    act(() => {
      resized?.()
    })
    expect(box.left).toBe(844)
    scrollTo(box.left)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(onStep).not.toHaveBeenCalled()
  })

  it("los vecinos se ven al deslizar, pero son inertes: el teclado y el lector solo tienen el del centro", () => {
    setup()
    const pane = (offset: number) => screen.getByText(`Día ${offset}`).closest("[data-pane]") as HTMLElement
    // jsdom no implementa `inert`: se mira el atributo (en Chromium, Tab no entra y el árbol de
    // accesibilidad solo tiene el del centro; se comprobó en la story).
    expect(pane(0).hasAttribute("inert")).toBe(false)
    expect(pane(-1).hasAttribute("inert")).toBe(true)
    expect(pane(1).hasAttribute("inert")).toBe(true)
  })
})
