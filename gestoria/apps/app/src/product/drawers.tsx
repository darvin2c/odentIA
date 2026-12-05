import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Kbd,
} from "@odentia/ui"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@odentia/ui/components/command"
import { DetailDrawer, ErrorState } from "@odentia/ui-patterns"
import { Search } from "lucide-react"
import { when } from "../lib/orders"
import type { IndustryTemplate } from "../lib/product"
import { money } from "../lib/store"
import { useProductSheetContext } from "./context"
import { goTo, Swatch } from "./parts"
import { eventLine, useHistory } from "./sidebar"

/**
 * Lo que la ficha abre aparte (prototipo `product/drawers.tsx`): quién cambió qué; buscar en la
 * ficha («/») y los atajos («?»). El kardex y su formulario están en `inventory.tsx`.
 */

/** «Quién cambió qué»: cada cambio guardado, con quién y cuándo; arriba, lo que falta guardar. */
export function HistoryDrawer({ pending, onClose }: { pending: number; onClose: () => void }) {
  const { store, sheet, unit, unitOne } = useProductSheetContext()
  const history = useHistory(store.id, sheet.id)
  const words = { unit, unitOne, money: (c: number) => money(c, store.currency) }
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title="Quién cambió qué"
      description="Cada cambio guardado de la ficha, con quién y cuándo."
      size="lg"
    >
      {pending ? (
        <div className="flex flex-col gap-1.5 rounded-xl border border-dashed p-3 text-sm">
          <span className="font-semibold">Sin guardar todavía</span>
          <span className="text-muted-foreground">
            {pending} {pending === 1 ? "cambio se está guardando" : "cambios se están guardando"}.
          </span>
        </div>
      ) : null}
      {history.isError ? (
        <ErrorState error={history.error} onRetry={() => void history.refetch()} />
      ) : null}
      {history.data ? (
        <ol className="relative flex flex-col gap-4 pl-5 before:absolute before:top-1 before:bottom-1 before:left-[5px] before:w-px before:bg-border">
          {history.data.events.map((e) => (
            <li key={e.id} className="relative flex flex-col text-sm">
              <span
                className="absolute top-1.5 -left-5 size-[11px] rounded-full border-2 border-card bg-muted-foreground/50"
                aria-hidden
              />
              <span>{eventLine(e, words)}</span>
              {e.reason ? (
                <span className="text-muted-foreground">Motivo: «{e.reason}»</span>
              ) : null}
              <span className="text-xs text-muted-foreground">
                {e.actorName ?? "Alguien del equipo"} · {when(e.createdAt)}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </DetailDrawer>
  )
}

/** «Buscar en la ficha» (/): ir a un campo por su nombre. */
export function SearchDialog({
  templates,
  onClose,
}: {
  templates: IndustryTemplate[]
  onClose: () => void
}) {
  const { sheet, draft } = useProductSheetContext()
  const industry = templates.find((t) => t.id === draft.industry)
  const fields = draft.industry === sheet.industry ? sheet.template : (industry?.fields ?? [])
  const groups: [string, [string, string][]][] = [
    [
      "Producto",
      [
        ["Fotos", "fotos"],
        ["Nombre", "texto"],
        ["Descripción para vender", "texto"],
        ["Variantes", "variantes"],
        ["Stock por variante", "stock"],
      ],
    ],
    [
      "Precio y Sofi",
      [
        ["Precio", "precio"],
        ["Mínimo", "campo-minimo"],
        ["Lo que Sofi puede ofrecer", "ofertas"],
        ["Precio por cantidad y promociones", "promos"],
        ["Probar cuánto cobraría Sofi", "simulador"],
      ],
    ],
    [
      industry ? `Datos de ${industry.label.toLowerCase()}` : "Datos para vender",
      [
        ...fields.map((f) => [f.label, `dato-${f.key}`] as [string, string]),
        ["Preguntas respondidas", "preguntas"],
      ],
    ],
    [
      "Al costado",
      [
        ["Estado", "estado"],
        ["Catálogo web", "web"],
        ["Categoría, código y cómo la buscan", "organizacion"],
        ["Inventario y kardex", "inventario"],
        ["Más datos: peso y medidas para el envío", "paquete"],
        ["Venta cruzada", "cruzada"],
        ["Quién cambió qué", "actividad"],
      ],
    ],
  ]
  return (
    <CommandDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Buscar en la ficha"
      description={`Ir a un campo de ${draft.name}`}
    >
      <Command>
        <CommandInput placeholder="Buscar en la ficha: precio, material, talla…" />
        <CommandList>
          <CommandEmpty>Nada con ese nombre en esta ficha.</CommandEmpty>
          {groups.map(([group, items]) => (
            <CommandGroup key={group} heading={group}>
              {items.map(([label, target]) => (
                <CommandItem
                  key={`${group}${label}`}
                  value={`${label} ${group}`}
                  onSelect={() => {
                    onClose()
                    setTimeout(() => goTo(target), 120)
                  }}
                >
                  <Search className="text-muted-foreground" aria-hidden />
                  {label}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
          {draft.grid?.rowName ? (
            <CommandGroup heading={draft.grid.rowName}>
              {draft.grid.rows.map((r) => (
                <CommandItem
                  key={r.id}
                  value={`${r.value} ${draft.grid?.rowName}`}
                  onSelect={() => {
                    onClose()
                    setTimeout(() => goTo("variantes"), 120)
                  }}
                >
                  <Swatch hex={r.hex} hex2={r.hex2} />
                  {r.value}
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

/** Los atajos de la ficha («?»). */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const rows: [string[], string][] = [
    [["/"], "Buscar en la ficha"],
    [["Ctrl", "Z"], "Deshacer"],
    [["Ctrl", "Mayús", "Z"], "Rehacer"],
    [["?"], "Ver los atajos"],
  ]
  const grid: [string[], string][] = [
    [["Flechas"], "Moverse"],
    [["Mayús", "Flechas"], "Elegir varias"],
    [["Un número"], "Llenar lo elegido"],
    [["Ctrl", "V"], "Pegar desde Excel"],
  ]
  const list = (items: [string[], string][]) => (
    <dl className="flex flex-col gap-2.5 text-sm">
      {items.map(([keys, what]) => (
        <div key={what} className="flex items-center justify-between gap-3">
          <dt>{what}</dt>
          <dd className="flex gap-1">
            {keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Atajos de teclado</DialogTitle>
          <DialogDescription>Funcionan cuando no estás escribiendo en un campo.</DialogDescription>
        </DialogHeader>
        {list(rows)}
        <h3 className="text-sm font-semibold">En la cuadrícula de variantes</h3>
        {list(grid)}
      </DialogContent>
    </Dialog>
  )
}
