// @vitest-environment jsdom
import { toast } from "@odentia/ui"
import { describe, expect, it, vi } from "vitest"

vi.mock("@odentia/ui", () => ({ toast: vi.fn() }))

import { watchNewVersion } from "./new-version"

describe("versión nueva", () => {
  it("la raíz avisa una sola vez, con «Recargar», aunque fallen varias partes", () => {
    const stop = watchNewVersion()
    window.dispatchEvent(new Event("vite:preloadError"))
    window.dispatchEvent(new Event("vite:preloadError"))
    expect(toast).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast).mock.calls[0]?.[1]).toMatchObject({ action: { label: "Recargar" } })
    stop()
  })
})
