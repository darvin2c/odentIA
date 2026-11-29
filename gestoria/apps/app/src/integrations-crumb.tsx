import { Link } from "@tanstack/react-router"
import { useStoreContext } from "./stores"
export function IntegrationsCrumb({ name }: { name: string }) {
  const { store } = useStoreContext()
  return (
    <nav aria-label="Ubicación" className="flex flex-wrap items-center gap-2 text-sm">
      <Link
        className="inline-flex min-h-11 items-center text-primary hover:underline"
        to="/s/$storeId/settings/integrations"
        params={{ storeId: store.id }}
      >
        Integraciones
      </Link>
      <span aria-hidden>›</span>
      <span aria-current="page">{name}</span>
    </nav>
  )
}
