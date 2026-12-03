import { BRAND_NAMES, BRAND_PLACES, type BrandId, cn } from "@odentia/ui"
import { ArrowUpRight, ChevronDown } from "lucide-react"
import { useId, useState } from "react"
import type { Place } from "./place-switcher.js"

/**
 * Los lugares de la persona en otra app, para «También tienes» (lienzo «Una administración, una
 * puerta en cada app», tableros 5 y 6). Llegan ya armados: cada `href` abre el lugar en su
 * dominio con la misma sesión (el pase, ADR 0215); el patrón no conoce dominios.
 */
export interface AlsoHaveGroup {
  brand: BrandId
  places: readonly Place[]
  /** Con más lugares que `limit`, «Ver los N en <app>» lleva a su selector. */
  allHref?: string
}

/** Cuántos lugares de una app se ven al abrir su fila; los demás, en su selector. */
export const ALSO_HAVE_LIMIT = 5

/** La marca de una app en pequeño: su inicial sobre su color (`--app-<marca>`). */
export function AppMark({ brand, className }: { brand: BrandId; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold",
        className,
      )}
      style={{
        color: `var(--app-${brand})`,
        background: `color-mix(in oklab, var(--app-${brand}) 12%, transparent)`,
      }}
    >
      {BRAND_NAMES[brand].charAt(0).toUpperCase()}
    </span>
  )
}

/** «2 clínicas dentales», «1 tienda»: cuántos lugares y qué son, en minúscula. */
export function placesCount(brand: BrandId, count: number): string {
  const words = count === 1 ? BRAND_PLACES[brand].one : BRAND_PLACES[brand].many
  return `${count} ${words.toLowerCase()}`
}

const ROW =
  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** Un lugar de otra app: su nombre, la app y el rol, y que se abre allá (↗). */
function PlaceLink({ place, withApp }: { place: Place; withApp: boolean }) {
  const app = BRAND_NAMES[place.brand]
  return (
    <a
      href={place.href}
      aria-label={`${place.name}, ${BRAND_PLACES[place.brand].one}, ${place.role}. Abrir en ${app}`}
      className={ROW}
    >
      {withApp ? <AppMark brand={place.brand} /> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium [overflow-wrap:anywhere]">{place.name}</span>
        <span className="text-xs text-muted-foreground">
          {withApp ? `${app} · ${place.role}` : place.role}
        </span>
      </span>
      {withApp ? (
        <span className="shrink-0 text-xs text-muted-foreground max-sm:hidden">Abrir en {app}</span>
      ) : null}
      <ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </a>
  )
}

/** Una app con varios lugares: la fila dice cuántos y se abre ahí mismo. */
function AppGroup({ group, limit }: { group: AlsoHaveGroup; limit: number }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const app = BRAND_NAMES[group.brand]
  const shown = group.places.slice(0, limit)
  const rest = group.places.length - shown.length
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
        className={ROW}
      >
        <AppMark brand={group.brand} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{app}</span>
          <span className="text-xs text-muted-foreground">
            {placesCount(group.brand, group.places.length)}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      {open ? (
        <ul
          id={listId}
          className="mt-0.5 ml-[2.375rem] flex flex-col gap-0.5 border-l-2 pl-2"
          style={{ borderColor: `color-mix(in oklab, var(--app-${group.brand}) 35%, transparent)` }}
        >
          {shown.map((place) => (
            <li key={place.id}>
              <PlaceLink place={place} withApp={false} />
            </li>
          ))}
          {rest > 0 && group.allHref ? (
            <li>
              <a href={group.allHref} className={cn(ROW, "text-muted-foreground")}>
                {/* Sin artículo: «las clínicas», «los consultorios» cambian con la app. */}
                <span className="flex-1">
                  Ver todo en {app} · {placesCount(group.brand, group.places.length)}
                </span>
                <ArrowUpRight aria-hidden className="size-4 shrink-0" />
              </a>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  )
}

/**
 * «También tienes»: lo de la persona en las otras apps, debajo de lo de la app donde está. Una
 * fila por app con su marca: con un solo lugar, la fila es ese lugar; con varios, dice cuántos y
 * se abre ahí mismo. Sin nada en otras apps no se pinta: nunca un «También tienes» vacío. Lo de
 * otra app se hace allá: aquí solo el nombre, la app y el rol.
 */
export function AlsoHave({
  groups,
  limit = ALSO_HAVE_LIMIT,
  className,
}: {
  groups: readonly AlsoHaveGroup[]
  limit?: number
  className?: string
}) {
  const titleId = useId()
  const withPlaces = groups.filter((group) => group.places.length > 0)
  if (withPlaces.length === 0) return null
  return (
    <section aria-labelledby={titleId} className={cn("rounded-xl bg-muted/40 p-2", className)}>
      <h2
        id={titleId}
        className="px-3 pt-1 pb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
      >
        También tienes
      </h2>
      <ul className="flex flex-col gap-0.5">
        {withPlaces.map((group) =>
          group.places.length === 1 && group.places[0] ? (
            <li key={group.brand}>
              <PlaceLink place={group.places[0]} withApp />
            </li>
          ) : (
            <AppGroup key={group.brand} group={group} limit={limit} />
          ),
        )}
      </ul>
    </section>
  )
}
