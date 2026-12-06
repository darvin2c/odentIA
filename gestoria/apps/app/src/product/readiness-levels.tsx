import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger, cn } from "@odentia/ui"
import { Check, ChevronDown } from "lucide-react"
import { type LevelItem, levelsOf } from "../lib/readiness"

/**
 * La lista de lo que falta en tres niveles (lienzo «Catálogo: lo que falta», tablero 03): lo que
 * falta siempre a la vista, con «Completar» si se puede llevar al campo, y lo completo plegado en
 * «✓ Ya lo sabe: N cosas». El nivel 3 va en tono suave: suma, no pide. Nada de esto frena nada.
 */
export function ReadinessLevels({
  items,
  onComplete,
  className,
}: {
  items: LevelItem[]
  onComplete?: (item: LevelItem) => void
  className?: string
}) {
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {levelsOf(items)
        .filter((group) => group.missing.length + group.done.length > 0)
        .map((group) => (
          <section key={group.level} className="flex flex-col gap-1.5">
            <h3
              className={cn(
                "text-xs font-semibold tracking-wide uppercase",
                group.level === 3 ? "text-muted-foreground/80" : "text-muted-foreground",
              )}
            >
              {group.title}
            </h3>
            {group.missing.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Check className="size-4 shrink-0 text-success" aria-hidden />
                Todo listo
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {group.missing.map((item) => (
                  <li key={item.id} className="flex min-h-8 items-center gap-2 text-sm">
                    <span
                      className={cn(
                        "mx-1 size-2 shrink-0 rounded-full",
                        group.level === 3 ? "bg-muted-foreground/40" : "bg-warning",
                      )}
                      aria-hidden
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className={cn(group.level === 3 && "text-muted-foreground")}>
                        {item.label}
                        <span className="sr-only">
                          {group.level === 3 ? ", suma" : ", falta"}
                        </span>
                      </span>
                      {item.note ? (
                        <span className="text-xs text-muted-foreground">{item.note}</span>
                      ) : null}
                    </span>
                    {onComplete ? (
                      <Button size="xs" variant="secondary" onClick={() => onComplete(item)}>
                        Completar
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {group.done.length > 0 ? (
              <Collapsible>
                <CollapsibleTrigger className="group flex min-h-8 items-center gap-1.5 rounded-md text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30">
                  <Check className="size-4 shrink-0 text-success" aria-hidden />
                  <span>
                    Ya lo sabe: {group.done.length} {group.done.length === 1 ? "cosa" : "cosas"}
                  </span>
                  <ChevronDown
                    aria-hidden
                    className="size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul className="flex flex-col gap-1 pt-1 pl-6 text-sm text-muted-foreground">
                    {group.done.map((item) => (
                      <li key={item.id}>{item.label}</li>
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            ) : null}
          </section>
        ))}
    </div>
  )
}
