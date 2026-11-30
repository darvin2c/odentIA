import { cn, toast } from "@odentia/ui"
import { useQuery } from "@tanstack/react-query"
import { Link, useLocation } from "@tanstack/react-router"
import { Check, ChevronRight } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { api, type MyStore } from "./lib/api"
import { HOME_KEY, type StoreHome } from "./lib/home"
import {
  buildSetupChecklist,
  type ChecklistItem,
  checklistProgress,
  isChecklistItemActive,
  markReadyToastShown,
  readChecklistCollapsed,
  saveChecklistCollapsed,
  wasReadyToastShown,
} from "./lib/setup-checklist"

/**
 * «Lo que falta» en el espacio libre del menú lateral de la tienda (tablero 09 del lienzo
 * «gestorIA · Crear tu tienda», decisiones A, B y C):
 * - Lo ve solo quien puede completarlo (`settings`: Dueño y Administrador).
 * - Se comprime a una línea con `▾` y se abre con `▸`, recordando cómo lo dejó cada persona.
 * - En pantallas bajas, la lista se desplaza dentro de su caja sin tapar el menú ni el trabajo.
 * - Cuando no queda nada, desaparece y avisa una sola vez «Tu tienda está lista para vender».
 * - En el celular (< md), vive arriba en Inicio (`MobileSetupChecklist`), sin repetirse en
 *   computadora (decisión B).
 */

export function useStoreChecklist(store: MyStore, userId: string) {
  const canConfigure = store.permissions.includes("settings")
  const home = useQuery({
    queryKey: HOME_KEY(store.id),
    queryFn: () => api<StoreHome>(`/api/stores/${store.id}/home`),
    enabled: canConfigure,
    staleTime: 30_000,
  })
  const facts = home.data?.setup?.facts ?? null
  const items = facts ? buildSetupChecklist(facts, store) : []
  const progress = checklistProgress(items)
  // La tienda que se vio con pendientes: al cambiar de tienda no se avisa por la anterior.
  const hadPending = useRef<string | null>(null)

  useEffect(() => {
    if (!canConfigure || !facts) return
    if (!progress.complete) {
      hadPending.current = store.id
      return
    }
    if (hadPending.current === store.id && !wasReadyToastShown(userId, store.id)) {
      markReadyToastShown(userId, store.id)
      toast.success("Tu tienda está lista para vender")
    }
  }, [canConfigure, facts, progress.complete, userId, store.id])

  if (!canConfigure || !facts || progress.complete) return null
  return { items, progress }
}

/** Bloque del menú lateral en computadora (se oculta en el riel de íconos y en celular). */
export function SidebarSetupChecklist({ store, userId }: { store: MyStore; userId: string }) {
  const data = useStoreChecklist(store, userId)
  const { pathname } = useLocation()
  const [collapsed, setCollapsed] = useState(() => readChecklistCollapsed(userId))

  useEffect(() => {
    setCollapsed(readChecklistCollapsed(userId))
  }, [userId])

  if (!data) return null
  const { items, progress } = data
  const percent = Math.round((progress.done / progress.total) * 100)
  const base = `/s/${store.id}`
  const inside = pathname.startsWith(base) ? pathname.slice(base.length).replace(/\/$/, "") : ""

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev
      saveChecklistCollapsed(userId, next)
      return next
    })
  }

  if (collapsed) {
    return (
      <div className="hidden group-data-[collapsible=icon]:hidden md:block">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={false}
          aria-label="Abrir lo que falta"
          className="flex w-full flex-col gap-1.5 rounded-xl border border-primary/25 bg-primary-soft/60 px-2.5 py-2 text-left transition-colors hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex items-center justify-between gap-2 text-xs font-semibold text-foreground">
            <span className="truncate">
              Lo que falta{" "}
              <span className="ml-1 font-semibold text-primary">
                {progress.done} de {progress.total}
              </span>
            </span>
            <span aria-hidden className="text-primary">
              ▸
            </span>
          </span>
          <span className="h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
            <span
              className="block h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${percent}%` }}
            />
          </span>
        </button>
      </div>
    )
  }

  return (
    <section
      aria-label="Lo que falta"
      className="hidden flex-col gap-1.5 rounded-xl border border-primary/25 bg-primary-soft/60 px-2.5 pt-2.5 pb-2 group-data-[collapsible=icon]:hidden md:flex"
    >
      <div className="flex items-center justify-between gap-1 px-0.5">
        <span className="text-xs font-semibold text-foreground">
          Lo que falta{" "}
          <span className="ml-1 font-semibold text-primary">
            {progress.done} de {progress.total}
          </span>
        </span>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={true}
          aria-label="Comprimir lo que falta"
          className="flex size-7 items-center justify-center rounded-md text-sm text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden>▾</span>
        </button>
      </div>
      <div className="mx-0.5 h-1.5 overflow-hidden rounded-full bg-primary/15">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
      <ul className="flex max-h-52 flex-col gap-0.5 overflow-y-auto pt-0.5">
        {items.map((item) => (
          <ChecklistRow
            key={item.id}
            item={item}
            storeId={store.id}
            active={isChecklistItemActive(item, inside)}
          />
        ))}
      </ul>
    </section>
  )
}

/** Tarjeta de «Lo que falta para vender» en Inicio, solo en el celular (< md, decisión B). */
export function MobileSetupChecklist({ store, userId }: { store: MyStore; userId: string }) {
  const data = useStoreChecklist(store, userId)
  if (!data) return null
  const { items, progress } = data
  const percent = Math.round((progress.done / progress.total) * 100)
  return (
    <section
      aria-label="Lo que falta para vender"
      className="elevated flex flex-col gap-2 rounded-xl border border-primary/25 bg-card p-4 md:hidden"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold text-foreground">Lo que falta para vender</h2>
        <span className="text-xs font-semibold text-primary">
          {progress.done} de {progress.total}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-primary/15">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
      <ul className="flex flex-col gap-0.5 pt-1">
        {items.map((item) => (
          <ChecklistRow key={item.id} item={item} storeId={store.id} active={false} />
        ))}
      </ul>
    </section>
  )
}

function ChecklistRow({
  item,
  storeId,
  active,
}: {
  item: ChecklistItem
  storeId: string
  active: boolean
}) {
  const check = (
    <span
      aria-hidden
      className={cn(
        "flex size-4.5 shrink-0 items-center justify-center rounded-full border transition-colors",
        item.done
          ? "border-success bg-success text-white"
          : "border-border bg-card",
      )}
    >
      {item.done ? <Check className="size-3" strokeWidth={3} /> : null}
    </span>
  )
  if (item.done || !item.path) {
    return (
      <li className="flex min-h-9 items-center gap-2 rounded-lg px-1.5 py-1 text-xs text-muted-foreground line-through">
        {check}
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
      </li>
    )
  }
  return (
    <li>
      <Link
        to={`/s/${storeId}${item.path}`}
        search={{ setup: item.id }}
        className={cn(
          "flex min-h-10 items-center gap-2 rounded-lg px-1.5 py-1 text-xs leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active
            ? "bg-primary-soft font-semibold text-primary-soft-foreground"
            : "text-foreground hover:bg-primary/10",
        )}
      >
        {check}
        <span className="min-w-0 flex-1">{item.label}</span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  )
}

/** Línea de ayuda arriba de la pantalla cuando se llegó desde un pendiente de «Lo que falta». */
export function SetupStepHint({
  store,
  userId,
  stepId,
}: {
  store: MyStore
  userId: string
  stepId: string | null
}) {
  const data = useStoreChecklist(store, userId)
  if (!data || !stepId) return null
  const index = data.items.findIndex((item) => item.id === stepId)
  const item = index >= 0 ? data.items[index] : undefined
  if (!item || item.done || !item.hint) return null
  return (
    <div
      role="status"
      className="rounded-xl border border-primary/25 bg-primary-soft/60 px-4 py-2.5 text-sm text-foreground"
    >
      <strong className="font-semibold">
        Paso {index + 1} de {data.items.length}:
      </strong>{" "}
      {item.hint}
    </div>
  )
}
