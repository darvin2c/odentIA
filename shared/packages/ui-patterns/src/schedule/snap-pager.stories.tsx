import type { Meta, StoryObj } from "@storybook/react"
import { useState } from "react"
import { ScheduleDayStrip } from "./day-strip.js"
import { ScheduleSnapPager } from "./snap-pager.js"
import { addDays, formatDateLong } from "./time.js"

/**
 * Deslizar de lado para pasar de semana (la franja de días) y de día (lo de abajo). Cambiar el
 * tamaño de la ventana (girar el teléfono, una captura de página entera) no cambia de día ni de
 * semana: el panel elegido se queda. Los vecinos se ven al deslizar, pero el teclado y el lector
 * solo recorren el del centro.
 */
const meta = {
  title: "Patrones/Agenda/Deslizar",
  parameters: { layout: "fullscreen" },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

const TODAY = "2026-11-26"
const mondayOf = (date: string) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay()
  return addDays(date, -((day + 6) % 7))
}
const week = (monday: string) => Array.from({ length: 7 }, (_, index) => addDays(monday, index))

/** Lo de un día: alto, para que una captura de página entera estire la ventana. */
function Dia({ date }: { date: string }) {
  return (
    <ol className="flex flex-col gap-2">
      {Array.from({ length: 14 }, (_, index) => (
        <li key={index} className="rounded-xl border bg-card p-3 text-sm">
          <button type="button" className="font-medium underline-offset-2 hover:underline">
            Entrega {index + 1} del {formatDateLong(date)}
          </button>
        </li>
      ))}
    </ol>
  )
}

export const SemanaYDia: Story = {
  render: () => {
    const [day, setDay] = useState(TODAY)
    const monday = mondayOf(day)
    return (
      <div className="flex min-h-svh flex-col gap-3 bg-canvas p-4">
        <p role="status" data-testid="elegido" className="text-sm font-semibold">
          {formatDateLong(day)}
        </p>
        <ScheduleSnapPager
          aria-label="Semanas: desliza a la izquierda para la siguiente"
          position={monday}
          onStep={(direction) => setDay(addDays(day, 7 * direction))}
          renderPane={(offset) => (
            <ScheduleDayStrip
              dates={week(addDays(monday, 7 * offset))}
              value={day}
              today={TODAY}
              onChange={setDay}
              loadDisplay="count"
              noun={["entrega", "entregas"]}
              load={() => ({ count: 14 })}
            />
          )}
        />
        <ScheduleSnapPager
          aria-label="Días: desliza a la izquierda para el día siguiente"
          position={day}
          onStep={(direction) => setDay(addDays(day, direction))}
          className="items-start"
          renderPane={(offset) => <Dia date={addDays(day, offset)} />}
        />
      </div>
    )
  },
}
