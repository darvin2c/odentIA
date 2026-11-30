import { useEffect, useId, useMemo, useRef, useState } from "react"

/** Un lugar para elegir: el distrito o la zona, con lo que pagaría de envío ahí. */
export interface PlaceOption {
  value: string
  name: string
  /** «Gratis», «S/ 10» o «S/ 10 · aquí no hay envío gratis» (lo que dio el servidor). */
  price: string
}

/** Sin tildes ni mayúsculas: «jesus maria» encuentra «Jesús María». */
const plain = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()

/**
 * El distrito (o la zona) con búsqueda: se escribe y la lista se filtra, con el precio al lado.
 * Sigue el patrón combobox de WAI-ARIA 1.2 (lista con `aria-activedescendant`): flechas para
 * moverse, Enter para elegir y Escape para cerrar; el lector oye cuántos quedan.
 */
export function PlacePicker({
  id,
  label,
  placeholder,
  options,
  value,
  invalid,
  sorted = false,
  onChange,
}: {
  id: string
  label: string
  placeholder: string
  options: PlaceOption[]
  value: string | null
  invalid?: boolean
  /** Por nombre (los distritos); si no, en el orden que dio la tienda (las zonas, de cerca a lejos). */
  sorted?: boolean
  onChange: (value: string | null) => void
}) {
  const listId = useId()
  const chosen = options.find((o) => o.value === value) ?? null
  const [text, setText] = useState(chosen?.name ?? "")
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)

  // Si cambia lo elegido desde fuera (un borrador, otra forma de entrega), el texto lo sigue.
  useEffect(() => {
    if (!open) setText(chosen?.name ?? "")
  }, [chosen?.name, open])

  const shown = useMemo(() => {
    const q = plain(text)
    const list = sorted
      ? options.slice().sort((a, b) => a.name.localeCompare(b.name, "es"))
      : options
    // Con lo elegido escrito tal cual, se ve toda la lista para cambiarlo.
    if (!q || (chosen && text === chosen.name)) return list
    return list.filter((o) => plain(o.name).includes(q))
  }, [options, text, chosen, sorted])

  useEffect(() => {
    if (!open) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-i="${active}"]`)
      ?.scrollIntoView({ block: "nearest" })
  }, [active, open])

  const choose = (option: PlaceOption) => {
    setText(option.name)
    setOpen(false)
    if (option.value !== value) onChange(option.value)
  }

  const close = () => {
    setOpen(false)
    setText(chosen?.name ?? "")
  }

  const optionId = (i: number) => `${listId}-${i}`

  return (
    <div className="vp-field place">
      <label htmlFor={id}>{label}</label>
      <div className="place-box">
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={open && shown.length > 0 ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? optionId(active) : undefined}
          aria-invalid={invalid || undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          className={invalid ? "falta" : undefined}
          value={text}
          // Tocarlo otra vez (con el foco ya puesto) vuelve a abrir la lista.
          onClick={() => setOpen(true)}
          onFocus={(e) => {
            e.currentTarget.select()
            setOpen(true)
            setActive(
              Math.max(
                0,
                shown.findIndex((o) => o.value === value),
              ),
            )
          }}
          onChange={(e) => {
            setText(e.target.value)
            setOpen(true)
            setActive(0)
          }}
          onBlur={(e) => {
            // Tocar una opción no cierra antes de elegirla.
            if (listRef.current?.contains(e.relatedTarget as Node | null)) return
            close()
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault()
              if (!open) setOpen(true)
              else setActive((i) => Math.max(0, Math.min(shown.length - 1, i + 1)))
            } else if (e.key === "ArrowUp") {
              e.preventDefault()
              setActive((i) => Math.max(0, i - 1))
            } else if (e.key === "Enter") {
              if (open && shown[active]) {
                e.preventDefault()
                choose(shown[active])
              }
            } else if (e.key === "Escape") {
              if (open) {
                e.preventDefault()
                close()
              }
            }
          }}
        />
        {open && shown.length === 0 ? (
          <p className="place-list place-none">
            No entregamos en «{text.trim()}». Revisa cómo se escribe.
          </p>
        ) : null}
        {open && shown.length > 0 ? (
          <ul id={listId} ref={listRef} role="listbox" aria-label={label} className="place-list">
            {shown.map((o, i) => (
              <li
                key={o.value}
                id={optionId(i)}
                data-i={i}
                role="option"
                tabIndex={-1}
                aria-selected={o.value === value}
                className={i === active ? "on" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => choose(o)}
              >
                <span>{o.name}</span>
                <b className={o.price === "Gratis" ? "gratis-t" : undefined}>{o.price}</b>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <span className="sr-only" aria-live="polite">
        {!open
          ? ""
          : shown.length === 0
            ? `No entregamos en «${text.trim()}»`
            : `${shown.length} ${shown.length === 1 ? "opción" : "opciones"}`}
      </span>
    </div>
  )
}
