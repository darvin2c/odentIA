import {
  Button,
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  cn,
  toast,
} from "@odentia/ui"
import { LoadingState } from "@odentia/ui-patterns"
import { Check, Search, Sparkles } from "lucide-react"
import { lazy, Suspense, useId, useMemo, useState } from "react"
import { zoneTone } from "../lib/zones"
import { MapBoundary, ZONES_HINT } from "../map/unavailable"
import { useStoreContext } from "../stores"
import { type Draft, type Topic, usePreview } from "./data"
import type { MapProps } from "./map"

/** El mapa va en su propio pedazo: se baja solo al abrir Entregas. */
const LazyMap = lazy(() => import("./map"))

/** Si el mapa no llega o falla al dibujar, queda el aviso en su lugar y se sigue con la lista. */
export function DeliveryMap(props: MapProps) {
  return (
    <MapBoundary
      hint={props.without ?? ZONES_HINT}
      fallback={props.fallback}
      onUnavailable={props.onUnavailable}
    >
      <Suspense
        fallback={
          <div
            className={cn(
              "grid place-items-center rounded-xl border bg-[#f5f4f0]",
              props.className,
            )}
          >
            <LoadingState message="Abriendo el mapa" />
          </div>
        }
      >
        <LazyMap {...props} />
      </Suspense>
    </MapBoundary>
  )
}

/** El color de una zona; rayado, «No entrego ahí». Nunca es la única señal: va con su nombre. */
export function Swatch({ index, className }: { index: number | null; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-3.5 shrink-0 rounded-[4px] border", className)}
      style={
        index === null
          ? {
              background:
                "repeating-linear-gradient(135deg, transparent 0 3px, rgb(100 116 139 / .6) 3px 4.5px)",
              borderColor: "rgb(100 116 139 / .5)",
            }
          : { background: zoneTone(index), borderColor: zoneTone(index) }
      }
    />
  )
}

/** Unos nombres, y «y N más» para ver el resto. */
export function Names({ names, max = 6 }: { names: string[]; max?: number }) {
  const [all, setAll] = useState(false)
  if (!names.length) return <span className="text-sm text-muted-foreground">Ninguno</span>
  const shown = all ? names : names.slice(0, max)
  return (
    <p className="text-sm text-muted-foreground">
      {shown.join(", ")}
      {names.length > max ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-1 py-0 align-baseline"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "ver menos" : `y ${names.length - max} más`}
        </Button>
      ) : null}
    </p>
  )
}

export interface PickItem {
  code: string
  name: string
  /** Lo que se lee debajo: la provincia, o su zona y su precio. */
  note?: string
}

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")

/** El buscador común (`Combobox`), con distritos: hace lo mismo que tocarlos en el mapa. */
export function DistrictPicker({
  items,
  label,
  placeholder,
  onPick,
  className,
  onOpen,
}: {
  items: PickItem[]
  label: string
  placeholder: string
  onPick: (code: string) => void
  className?: string
  /** Al abrirlo por primera vez (para pedir la lista si todavía no está). */
  onOpen?: () => void
}) {
  const id = useId()
  const [q, setQ] = useState("")
  const sorted = useMemo(
    () => [...items].sort((a, b) => a.name.localeCompare(b.name, "es")),
    [items],
  )
  const wanted = plain(q.trim())
  // Con todo el Perú son 1892: se muestran los primeros 50 que calzan.
  const shown = sorted.filter((d) => !wanted || plain(d.name).includes(wanted)).slice(0, 50)
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col gap-1", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Combobox
        items={shown}
        filter={null}
        value={null}
        inputValue={q}
        itemToStringLabel={(d: PickItem) => d.name}
        onOpenChange={(open: boolean) => {
          if (open) onOpen?.()
        }}
        onInputValueChange={(next: string, details: { reason: string }) => {
          if (details.reason === "input-change") setQ(next)
        }}
        onValueChange={(d: PickItem | null) => {
          if (!d) return
          setQ("")
          onPick(d.code)
        }}
      >
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <ComboboxInput
            id={id}
            className="h-12! w-full [&_input]:h-full [&_input]:pl-9"
            placeholder={placeholder}
            autoComplete="off"
            showTrigger={false}
            onFocus={() => onOpen?.()}
          />
        </div>
        <ComboboxContent aria-label={label}>
          <ComboboxEmpty>No hay un distrito «{q.trim()}».</ComboboxEmpty>
          <ComboboxList aria-label={label}>
            {(d: PickItem) => (
              <ComboboxItem key={d.code} value={d} className="min-h-11">
                <span className="flex min-w-0 flex-col">
                  <span>{d.name}</span>
                  {d.note ? <span className="text-xs text-muted-foreground">{d.note}</span> : null}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  )
}

export const km1 = (n: number) => `${n.toLocaleString("es-PE", { maximumFractionDigits: 1 })} km`
export const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** El aviso de lo guardado, con un salto a lo que dice Sofi ahora. */
export function saved(text: string) {
  toast.success(text, {
    action: {
      label: "Ver a Sofi",
      onClick: () => {
        const el = document.getElementById("sofi-says")
        el?.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
          block: "center",
        })
        el?.focus({ preventScroll: true })
      },
    },
  })
}

/** «Así lo dirá Sofi»: lo que diría con lo que está escrito en el cajón, antes de guardar. */
export function SofiWillSay({ draft, topics }: { draft: Draft; topics: Topic[] }) {
  const { store } = useStoreContext()
  const preview = usePreview(store.id, { draft })
  const answers = (preview.data?.answers ?? []).filter((a) => topics.includes(a.topic))
  return (
    <section
      aria-label="Así lo dirá Sofi"
      aria-live="polite"
      aria-busy={preview.isFetching}
      className="flex flex-col gap-2 rounded-xl bg-primary/5 p-3"
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <Sparkles aria-hidden className="size-3.5 text-primary" />
        Así lo dirá Sofi
      </p>
      {preview.isError ? (
        <p className="text-sm text-muted-foreground">No pudimos preguntarle a Sofi ahora.</p>
      ) : answers.length === 0 ? (
        <p className="text-sm text-muted-foreground">Preguntándole…</p>
      ) : (
        answers.map((a) => (
          <div key={a.question} className="flex flex-col gap-0.5">
            <p className="text-xs text-muted-foreground">Si preguntan: «{a.question}»</p>
            <p className="text-sm">{a.text}</p>
          </div>
        ))
      )}
      <p className="text-xs text-muted-foreground">
        Es una vista previa: no se envía nada a nadie. En el chat, Sofi lo dice con sus palabras.
      </p>
    </section>
  )
}

/** Botones de a uno, de 44 px, para elegir varias zonas. */
export function ZoneChips({
  value,
  zones,
  onChange,
  label,
}: {
  value: string[]
  zones: string[]
  onChange: (next: string[]) => void
  label: string
}) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
      <legend className="sr-only">{label}</legend>
      {zones.map((name) => {
        const on = value.includes(name)
        return (
          <Button
            key={name}
            type="button"
            variant={on ? "default" : "outline"}
            className="min-h-11"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== name) : [...value, name])}
          >
            {on ? <Check aria-hidden /> : null}
            {name}
          </Button>
        )
      })}
    </fieldset>
  )
}
