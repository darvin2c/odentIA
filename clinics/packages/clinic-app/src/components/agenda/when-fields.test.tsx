// @vitest-environment jsdom

/**
 * El «cuándo» dentro de un `useAppForm` (Nueva cita, Mover cita, Programar control): lo que elige
 * `useWhen` pasa a `when.startsAt` y `when.professionalUserId` sin que la persona toque nada, así que
 * no cuenta como cambio (no arma el aviso de descartar) y no borra lo que dijo el servidor del hueco.
 */
import { ApiError } from "../../lib/api"
import { submitForm, useAppForm } from "@shared/ui-patterns"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { EMPTY_WHEN, WHEN_FIELD_MAP, type WhenState, WhenFields } from "./when"

afterEach(cleanup)

const START = "2026-11-25T15:00:00.000Z"
const END = "2026-11-25T15:30:00.000Z"
const TEAM = [{ id: "u-ana", label: "Dra. Ana", tone: "primary" as never }]

/** Lo mínimo de `useWhen` que pintan las horas: un bloque ya elegido sobre lo libre. */
function whenWith(shown: { columnId: string; start: string; end: string } | null): WhenState {
  return {
    input: { timeZone: "America/Lima", today: "2026-11-25", now: "2026-11-25T14:00:00.000Z", duration: 30 },
    team: TEAM,
    lanes: TEAM,
    free: [{ columnId: "u-ana", start: "2026-11-25T14:00:00.000Z", end: "2026-11-25T22:00:00.000Z" }],
    open: [{ columnId: "u-ana", start: "2026-11-25T14:00:00.000Z", end: "2026-11-25T22:00:00.000Z" }],
    date: "2026-11-25",
    week: ["2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30"],
    professionalFilter: null,
    shown,
    state: shown ? "free" : null,
    past: false,
    exception: null,
    professional: TEAM[0],
    chosenMinutes: 30,
    nextFree: null,
    attending: null,
    seedNote: null,
    hoursThatDay: [],
    offDuty: null,
    blocked: null,
    loading: false,
    failed: false,
    ready: true,
    marker: undefined,
    choose: () => {},
    goToDate: () => {},
    pickProfessional: () => {},
    resize: () => {},
    refetch: () => {},
  } as unknown as WhenState
}

/** Lo que de la forma interesa a la prueba. */
let current: {
  state: { values: { when: { startsAt: string; professionalUserId: string } }; isDirty: boolean }
} | null = null
const rejection = vi.fn<() => Promise<void>>()

function Harness({ when }: { when: WhenState }) {
  const form = useAppForm({
    defaultValues: { when: EMPTY_WHEN },
    onSubmit: async () => {
      await rejection()
    },
  })
  current = form
  return (
    <div>
      <WhenFields form={form} fields="when" when={when} />
      <button type="button" onClick={() => void submitForm(form, { fieldMap: WHEN_FIELD_MAP })}>
        Enviar
      </button>
    </div>
  )
}

describe("«Cuándo» en el formulario", () => {
  it("lo elegido pasa al formulario sin contar como cambio", async () => {
    render(<Harness when={whenWith({ columnId: "u-ana", start: START, end: END })} />)
    await waitFor(() => expect(current?.state.values.when.startsAt).toBe(START))
    expect(current?.state.values.when.professionalUserId).toBe("u-ana")
    expect(current?.state.isDirty).toBe(false)
  })

  it("el rechazo del servidor sobre el hueco llega a «Cuándo» y no lo borra un nuevo render", async () => {
    rejection.mockRejectedValue(
      new ApiError(409, { message: "Esa hora ya fue tomada.", fields: { startsAt: "Esa hora ya fue tomada." } }),
    )
    const shown = { columnId: "u-ana", start: START, end: END }
    const view = render(<Harness when={whenWith(shown)} />)
    await waitFor(() => expect(current?.state.values.when.startsAt).toBe(START))
    screen.getByRole("button", { name: "Enviar" }).click()
    await waitFor(() => expect(screen.getByText("Esa hora ya fue tomada.")).toBeTruthy())
    // La disponibilidad vuelve a llegar con el mismo bloque: el ajuste no toca lo dicho.
    view.rerender(<Harness when={whenWith({ ...shown })} />)
    expect(screen.getByText("Esa hora ya fue tomada.")).toBeTruthy()
    expect(current?.state.isDirty).toBe(false)
  })

  it("sin hora elegida, enviar lo dice en «Cuándo»", async () => {
    render(<Harness when={whenWith(null)} />)
    screen.getByRole("button", { name: "Enviar" }).click()
    await waitFor(() => expect(screen.getByText("Elige la hora: toca un hueco libre.")).toBeTruthy())
  })
})
