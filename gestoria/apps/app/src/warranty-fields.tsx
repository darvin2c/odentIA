import { Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@odentia/ui"
import { RadioChips } from "@odentia/ui-patterns"
import { useEffect, useState } from "react"
import {
  DURATION_PRESETS,
  type DurationUnit,
  durationDays,
  durationOf,
  MAX_DAYS,
  parseDuration,
  UNIT_OPTIONS,
} from "./lib/warranty"

const OTHER = "other"
const NONE = "none"

/**
 * El plazo de una garantía (lienzo de productos, tablero 04): 7 días, 30 días, 3 meses, 6 meses, 1
 * año u «Otro» con su número y sus días, meses o años. Sirve a la de la tienda (con «Sin garantía»)
 * y a la de un producto. El plazo va en ISO 8601; el servidor lo comprueba otra vez.
 */
export function DurationChips({
  value,
  onChange,
  label,
  withNone = false,
  none = false,
  disabled,
  describedBy,
  invalid,
}: {
  /** El plazo elegido (`P30D`, `P18M`); nulo si no hay. */
  value: string | null
  /** Nulo: «Sin garantía» (solo si `withNone`). */
  onChange: (value: string | null) => void
  label: string
  /** Suma «Sin garantía» antes de los plazos. */
  withNone?: boolean
  /** «Sin garantía» está elegido. */
  none?: boolean
  disabled?: boolean
  describedBy?: string
  invalid?: boolean
}) {
  const parsed = parseDuration(value)
  const preset = DURATION_PRESETS.some((p) => p.value === value)
  const [other, setOther] = useState(!!value && !preset)
  const [amount, setAmount] = useState(parsed ? String(parsed.amount) : "")
  const [unit, setUnit] = useState<DurationUnit>(parsed?.unit ?? "M")
  // Lo guardado manda cuando cambia por otro lado (deshacer, la pantalla que recarga).
  useEffect(() => {
    const next = parseDuration(value)
    if (next) {
      setAmount(String(next.amount))
      setUnit(next.unit)
    }
    if (value && !DURATION_PRESETS.some((p) => p.value === value)) setOther(true)
  }, [value])
  const showOther = other && !none
  const selected = none ? NONE : showOther ? OTHER : preset ? value : null
  const send = (text: string, next: DurationUnit) => {
    const n = Number(text)
    if (Number.isInteger(n) && n >= 1 && n <= 999 && durationDays(n, next) <= MAX_DAYS)
      onChange(durationOf(n, next))
  }
  return (
    <div className="flex flex-col gap-2">
      <RadioChips
        aria-label={label}
        aria-describedby={describedBy}
        invalid={invalid}
        disabled={disabled}
        value={selected}
        options={[
          ...(withNone ? [{ value: NONE, label: "Sin garantía" }] : []),
          ...DURATION_PRESETS,
          { value: OTHER, label: "Otro" },
        ]}
        onChange={(next) => {
          if (next === NONE) {
            setOther(false)
            onChange(null)
          } else if (next === OTHER) {
            setOther(true)
            if (amount) send(amount, unit)
          } else {
            setOther(false)
            onChange(next)
          }
        }}
      />
      {showOther ? (
        <div className="flex items-center gap-2">
          <Input
            aria-label="Cuánto dura la garantía"
            className="w-20 tabular-nums"
            inputMode="numeric"
            disabled={disabled}
            value={amount}
            onChange={(e) => {
              const text = e.target.value.replace(/\D/g, "").slice(0, 3)
              setAmount(text)
              send(text, unit)
            }}
          />
          <Select
            items={Object.fromEntries(UNIT_OPTIONS.map((u) => [u.value, u.label]))}
            value={unit}
            disabled={disabled}
            onValueChange={(next) => {
              const changed = (next ?? "M") as DurationUnit
              setUnit(changed)
              send(amount, changed)
            }}
          >
            <SelectTrigger className="w-28" aria-label="En qué se cuenta">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNIT_OPTIONS.map((u) => (
                <SelectItem key={u.value} value={u.value}>
                  {u.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  )
}
