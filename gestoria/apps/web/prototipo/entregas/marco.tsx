import { cn } from "@odentia/ui"
import {
  PageShell,
  SectionNav,
  type ShellLinkComponent,
  SideDockProvider,
  SideDockSlot,
} from "@odentia/ui-patterns"
import { ChevronLeft } from "lucide-react"
import { CONFIG_GROUPS, CONFIG_HOME_PATH } from "../../src/lib/configuracion"
import { href } from "../ruta"

/**
 * El marco de Configuración del prototipo: el mismo de `ConfigFrame` (src/configuracion.tsx), con
 * el `SectionNav` común y los grupos de `lib/configuracion.ts`, sin la API. En el teléfono no lleva
 * la barra: la parte vuelve con «‹ Configuración». Va con la columna lateral, como la app.
 */
export function MarcoConfiguracion({
  pathname,
  LinkComponent,
  children,
}: {
  pathname: string
  LinkComponent: ShellLinkComponent
  children: React.ReactNode
}) {
  const groups = CONFIG_GROUPS.filter((g) => g.items.length).map((g) => ({
    label: g.label,
    items: g.items.map((item) => ({
      label: item.label,
      to: item.path,
      ...(item.path === CONFIG_HOME_PATH ? { badge: 2 } : {}),
    })),
  }))
  return (
    <SideDockProvider>
      <div className="flex min-w-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <PageShell className="flex flex-col gap-6">
            <SectionNav
              label="Configuración"
              groups={groups}
              items={[]}
              pathname={pathname}
              LinkComponent={LinkComponent}
              className={cn("max-lg:min-h-0! max-lg:[&>nav]:hidden")}
            >
              <div className="flex flex-col gap-6">
                <a
                  href={href(CONFIG_HOME_PATH)}
                  className="-mb-3 inline-flex min-h-11 w-fit items-center gap-1 rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 lg:hidden"
                >
                  <ChevronLeft aria-hidden className="size-4" />
                  Configuración
                </a>
                {children}
              </div>
            </SectionNav>
          </PageShell>
        </div>
        <SideDockSlot />
      </div>
    </SideDockProvider>
  )
}
