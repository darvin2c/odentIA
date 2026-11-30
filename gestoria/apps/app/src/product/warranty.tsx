import { cn, Input } from "@odentia/ui"
import { RadioChips } from "@odentia/ui-patterns"
import { Link } from "@tanstack/react-router"
import { ChevronDown } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { type ProductWarranty, warrantyLine } from "../lib/warranty"
import { DurationChips } from "../warranty-fields"
import { useStoreContext } from "../stores"
import { useProductSheetContext } from "./context"

/**
 * La garantía del producto (lienzo de productos, tablero 04; decisión D5): una sola línea entre sus
 * datos, «Garantía: La de la tienda (30 días, fallas de fábrica)». Solo al cambiarla se abren las
 * opciones: la de la tienda, otra para este producto (con su plazo y lo que cubre) o sin garantía.
 * Sofi la dice tal cual está escrita y la vitrina muestra «Garantía: 18 meses». Cambiarla pide
 * `settings` (el servidor lo comprueba) y queda en «Quién cambió qué».
 */
export function WarrantyLine() {
  const { draft, sheet, edit, change } = useProductSheetContext()
  const { store } = useStoreContext()
  return (
    <WarrantyChoice
      warranty={draft.warranty}
      store={sheet.warrantyStore}
      storeChosen={sheet.warrantyStoreChosen}
      settingsHref={
        store.permissions.includes("settings") ? `/s/${store.id}/settings/returns` : undefined
      }
      edit={edit}
      onChange={(next, label) =>
        change(label, (d) => {
          d.warranty = next
        })
      }
    />
  )
}

/**
 * La línea y sus opciones, sin saber de dónde viene la garantía: la ficha la guarda al cambiarla y
 * «Nuevo producto» la deja en el borrador. `store` es lo que dice la garantía de la tienda.
 */
export function WarrantyChoice({
  warranty,
  store,
  storeChosen = true,
  settingsHref,
  edit,
  onChange,
}: {
  warranty: ProductWarranty
  store: string | null
  /** Falso si la tienda aún no eligió su garantía: la línea lo dice y no afirma ninguna. */
  storeChosen?: boolean
  /** Cambios y devoluciones, para quien puede elegir la de la tienda (`settings`). */
  settingsHref?: string
  edit: boolean
  onChange: (next: ProductWarranty, label: string) => void
}) {
  const [open, setOpen] = useState(false)
  // «Otra para este producto» sin plazo todavía: no se guarda hasta elegir cuánto dura.
  const [other, setOther] = useState(warranty.kind === "custom")
  useEffect(() => setOther(warranty.kind === "custom"), [warranty.kind])
  const panel = useId()
  const kind = other ? "custom" : warranty.kind
  const set = onChange
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-medium">Garantía:</span>
        {edit ? (
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-1 rounded-md text-left text-primary underline-offset-4 hover:underline md:min-h-0"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen((v) => !v)}
          >
            {warrantyLine(warranty, store, storeChosen)}
            <ChevronDown
              className={cn("size-4 transition-transform", open && "rotate-180")}
              aria-hidden
            />
          </button>
        ) : (
          <span>{warrantyLine(warranty, store, storeChosen)}</span>
        )}
        {warranty.kind === "store" && !storeChosen && settingsHref ? (
          <Link to={settingsHref} className="text-primary underline-offset-4 hover:underline">
            Elegirla en Cambios y devoluciones
          </Link>
        ) : null}
      </div>
      {edit && open ? (
        <div id={panel} className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-3">
          <RadioChips
            aria-label="Garantía de este producto"
            value={kind}
            options={[
              {
                value: "store",
                label: store
                  ? `La de la tienda: ${store}`
                  : storeChosen
                    ? "La de la tienda: sin garantía"
                    : "La de la tienda: aún sin elegir",
              },
              { value: "custom", label: "Otra para este producto" },
              { value: "none", label: "Sin garantía" },
            ]}
            onChange={(next) => {
              // Elegir «otra» no guarda nada hasta elegir cuánto dura.
              if (next === "custom") return setOther(true)
              setOther(false)
              set(
                { kind: next, duration: null, covers: null },
                next === "store" ? "Garantía: la de la tienda" : "Garantía: sin garantía",
              )
            }}
          />
          {kind === "custom" ? (
            <div className="flex flex-col gap-3">
              <DurationChips
                label="Cuánto dura la garantía de este producto"
                value={warranty.kind === "custom" ? warranty.duration : null}
                onChange={(duration) =>
                  set(
                    {
                      kind: "custom",
                      duration,
                      covers: warranty.kind === "custom" ? warranty.covers : null,
                    },
                    "Garantía de este producto",
                  )
                }
              />
              <CoversText
                value={warranty.kind === "custom" ? (warranty.covers ?? "") : ""}
                onChange={(covers) =>
                  warranty.kind === "custom" || covers
                    ? set(
                        {
                          kind: "custom",
                          duration: warranty.kind === "custom" ? warranty.duration : null,
                          covers: covers.trim() ? covers : null,
                        },
                        "Lo que cubre la garantía",
                      )
                    : undefined
                }
              />
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">
            Sofi la dice con estas palabras y nunca promete otra cosa.
          </p>
        </div>
      ) : null}
    </div>
  )
}

/** Lo que cubre, en pocas palabras; se guarda al salir del campo. */
function CoversText({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const id = useId()
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Qué cubre (opcional)
      </label>
      <Input
        id={id}
        maxLength={300}
        value={text}
        placeholder="Fallas de fábrica. No golpes ni agua."
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text !== value) onChange(text)
        }}
      />
    </div>
  )
}
