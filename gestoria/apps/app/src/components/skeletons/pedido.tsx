import { Skeleton } from "@odentia/ui"
import { SkeletonRegion } from "@odentia/ui-patterns"

/**
 * El esqueleto de la página del pedido: las mismas rejillas que la página real (los pasos a lo
 * ancho y las dos columnas), en su carga y como `pendingComponent` de su ruta. No pide datos.
 */
export function OrderPageSkeleton() {
  return (
    <SkeletonRegion message="Cargando el pedido" className="flex min-w-0 flex-col gap-4">
      <Skeleton className="h-5 w-36" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-72 max-w-full" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="h-14 w-full rounded-xl" />
      <div className="elevated rounded-xl border bg-card p-3 md:p-4">
        <div className="grid grid-cols-3 gap-1.5 md:grid-cols-7">
          {["a", "b", "c", "d", "e", "f", "g"].map((key) => (
            <Skeleton key={key} className="h-20 rounded-xl" />
          ))}
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:gap-5">
        <div className="flex flex-col gap-4">
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-52 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-96 rounded-xl" />
          <Skeleton className="h-24 rounded-xl" />
        </div>
      </div>
    </SkeletonRegion>
  )
}
