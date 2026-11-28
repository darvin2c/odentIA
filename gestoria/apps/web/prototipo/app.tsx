import { Button, cn, Popover, PopoverContent, PopoverTrigger } from "@odentia/ui"
import { ToggleGroup, ToggleGroupItem } from "@odentia/ui/components/toggle-group"
import { brandColorCss } from "@odentia/ui/lib/brand-color"
import {
  AppShell,
  type AppShellNavEntry,
  Brand,
  EmptyState,
  PageHeader,
  PageShell,
  PlaceSwitcher,
  type ShellLinkComponent,
} from "@odentia/ui-patterns"
import {
  Banknote,
  ChartColumn,
  CircleHelp,
  Construction,
  House,
  Info,
  MessagesSquare,
  Package,
  ReceiptText,
  RotateCcw,
  Settings,
  Truck,
  UserRound,
} from "lucide-react"
import { lazy, Suspense, useSyncExternalStore } from "react"
import { CameraPage } from "./camara"
import { MarcoConfiguracion } from "./entregas/marco"
import {
  controles,
  ordenar,
  setFondo,
  setModo,
  subControles,
  TIENDAS_ENTREGA,
  type TiendaId,
} from "./entregas/tiendas"
import { BulkPage } from "./cargar"
import { CatalogPage } from "./catalogo"
import { ChatsPage } from "./conversaciones"
import { CREDITOS, RUBROS } from "./datos"

/** Entregas va aparte: el mapa y los límites se cargan solo ahí. */
const EntregasPage = lazy(() => import("./entregas/entregas"))
const TIENDAS: TiendaId[] = ["calzado", "cosmetica"]
import { ProductPage } from "./ficha/ficha"
import { href, ir, useRuta } from "./ruta"
import { reiniciar, useTienda } from "./tienda"
import { DespachosPage } from "./despachos/despachos"
import { ClientaPage } from "./pedidos/clienta"
import { ComoAvanzaPage } from "./pedidos/como-avanza"
import { CajonGlobal } from "./pedidos/cajon"
import { PedidoPage } from "./pedidos/detalle"
import { InicioPage } from "./pedidos/inicio"
import { PedidosPage } from "./pedidos/lista"
import { reiniciarPedidos, teToca, usePedidos } from "./pedidos/modelo"
import { RepartoPage } from "./pedidos/reparto"
import { PoliticaPage } from "./pedidos/vuelta-ui"
import { CobrosPage } from "./pedidos/cobros-ui"

const HashLink: ShellLinkComponent = ({ to, className, children, title, onClick }) => (
  <a href={href(to)} className={className} title={title} onClick={onClick}>
    {children}
  </a>
)

/** La barra del prototipo: el rubro, el rol y volver a empezar. No es parte de gestorIA. */
function PrototypeBar() {
  const ruta = useRuta()
  return (
    <div className="sticky top-0 z-40 hidden h-11 items-center gap-3 border-b border-white/10 bg-[#18181b] px-4 text-[13px] text-white/80 md:flex">
      <span className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-semibold tracking-wide text-white">
        Prototipo
      </span>
      <ToggleGroup
        value={[ruta.rubro]}
        onValueChange={(v) => {
          if (v[0]) ir(ruta.path, { rubro: v[0] as never })
        }}
        className="gap-0.5"
        aria-label="Tienda de ejemplo"
      >
        {TIENDAS.map((r) => (
          <ToggleGroupItem key={r} value={r} className={CHIP}>
            {TIENDAS_ENTREGA[r].nombre}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup
        value={[ruta.ventas ? "ventas" : "dueno"]}
        onValueChange={(v) => {
          if (v[0]) ir(ruta.path, { ventas: v[0] === "ventas" })
        }}
        className="gap-0.5"
        aria-label="Ver como"
      >
        {[
          ["dueno", "Dueño"],
          ["ventas", "Ventas"],
        ].map(([v, l]) => (
          <ToggleGroupItem
            key={v}
            value={v!}
            className="h-7 rounded-full px-3 text-[13px] text-white/75 hover:bg-white/10 hover:text-white data-pressed:bg-white data-pressed:text-[#18181b]"
          >
            {l}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {ruta.path === "/configuracion/entregas" ? <ControlesEntregas tienda={ruta.rubro as TiendaId} /> : null}
      <span className="ml-auto flex items-center gap-1">
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="text-white/75 hover:bg-white/10 hover:text-white"
              />
            }
          >
            <Info aria-hidden />
            Fotos y datos
          </PopoverTrigger>
          <PopoverContent align="end" className="max-h-96 w-80 overflow-auto">
            <p className="font-semibold">Mapa</p>
            <p className="text-xs text-muted-foreground">
              Distritos, costa y avenidas © OpenStreetMap (ODbL). Mapa de fondo: OpenFreeMap. Letras
              Noto Sans (OFL). Las tiendas, las clientas y las ubicaciones son de ejemplo.
            </p>
            <p className="font-semibold">Fotos de Wikimedia Commons, recortadas</p>
            <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
              {CREDITOS.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Los videos están armados con estas fotos. Tiendas, clientas y cifras son de ejemplo;
              la IA y Sofi responden con reglas fijas.
            </p>
          </PopoverContent>
        </Popover>
        <Button
          variant="ghost"
          size="sm"
          className="text-white/75 hover:bg-white/10 hover:text-white"
          onClick={() => {
            reiniciar()
            reiniciarPedidos()
            ordenar({ tipo: "cero", tienda: ruta.rubro as TiendaId })
            ir("/configuracion/entregas")
          }}
        >
          <RotateCcw aria-hidden />
          Empezar de nuevo
        </Button>
      </span>
    </div>
  )
}

const CHIP =
  "h-7 rounded-full px-3 text-[13px] text-white/75 hover:bg-white/10 hover:text-white data-pressed:bg-white data-pressed:text-[#18181b]"

/** Lo que se puede mirar en Entregas: de cero o ya armadas, sin distritos y sin el mapa de calles. */
function ControlesEntregas({ tienda }: { tienda: TiendaId }) {
  const c = useSyncExternalStore(subControles, controles)
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 text-white/75 hover:bg-white/10 hover:text-white"
        onClick={() => ordenar({ tipo: "cero", tienda })}
      >
        De cero
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 text-white/75 hover:bg-white/10 hover:text-white"
        onClick={() => ordenar({ tipo: "armadas", tienda })}
      >
        Ya armadas
      </Button>
      {tienda === "cosmetica" ? (
        <ToggleGroup
          value={[c.modo.cosmetica]}
          onValueChange={(v) => {
            if (v[0]) setModo("cosmetica", v[0] as never)
          }}
          className="ml-2 gap-0.5"
          aria-label="Con o sin distritos"
        >
          <ToggleGroupItem value="distritos" className={CHIP}>
            Con distritos
          </ToggleGroupItem>
          <ToggleGroupItem value="anillos" className={CHIP}>
            Sin distritos
          </ToggleGroupItem>
        </ToggleGroup>
      ) : null}
      <ToggleGroup
        value={[c.fondo]}
        onValueChange={(v) => {
          if (v[0]) setFondo(v[0] as never)
        }}
        className="ml-2 gap-0.5"
        aria-label="Mapa de fondo"
      >
        <ToggleGroupItem value="auto" className={CHIP}>
          Con calles
        </ToggleGroupItem>
        <ToggleGroupItem value="sin-calles" className={CHIP}>
          Sin calles
        </ToggleGroupItem>
      </ToggleGroup>
    </>
  )
}

function Pending({ title }: { title: string }) {
  return (
    <PageShell className="flex flex-col gap-6">
      <PageHeader title={title} />
      <EmptyState
        icon={Construction}
        title="Esta pantalla no es parte del prototipo"
        description="El prototipo muestra Inicio, los pedidos, el catálogo, la ficha del producto y las conversaciones de Sofi."
        actionLabel="Ir a Pedidos"
        onAction={() => ir("/pedidos")}
      />
    </PageShell>
  )
}

const TITLES: Record<string, string> = {
  "/inicio": "Inicio",
  "/despachos": "Despachos",
  "/pedidos": "Pedidos",
  "/clientes": "Clientes",
  "/caja": "Caja",
  "/reportes": "Reportes",
  "/configuracion": "Configuración",
  "/ayuda": "Ayuda",
}

export function App() {
  const ruta = useRuta()
  const rol = useTienda((s) => s.rol)
  const R = RUBROS[ruta.rubro]
  const owner = rol === "dueno"
  const tocaPedidos = teToca(usePedidos(ruta.rubro)).length
  const items: AppShellNavEntry[] = [
    { label: "Inicio", to: "/inicio", icon: House },
    { label: "Despachos", to: "/despachos", icon: Truck },
    {
      label: "Pedidos",
      to: "/pedidos",
      icon: ReceiptText,
      ...(tocaPedidos ? { badge: tocaPedidos, badgeLabel: "te necesitan" } : {}),
    },
    { label: "Clientes", to: "/clientes", icon: UserRound },
    {
      label: "Conversaciones",
      to: "/conversaciones",
      icon: MessagesSquare,
      badge: 1,
      badgeLabel: "espera una respuesta",
    },
    {
      label: "Gestión",
      children: [
        { label: "Catálogo", to: "/catalogo", icon: Package },
        ...(owner
          ? [
              { label: "Caja", to: "/caja", icon: Banknote },
              { label: "Reportes", to: "/reportes", icon: ChartColumn },
            ]
          : []),
      ],
    },
  ]
  const p = ruta.path
  const productId = /^\/catalogo\/(p[\w-]+)$/.exec(p)?.[1]
  const pedidoId = /^\/pedidos\/(\d{4})$/.exec(p)?.[1]
  let page: React.ReactNode
  if (p === "/inicio") page = <InicioPage />
  else if (p === "/pedidos") page = <PedidosPage />
  else if (p === "/despachos") page = <DespachosPage />
  else if (p === "/pedidos/como-avanza") page = <ComoAvanzaPage />
  else if (p === "/pedidos/politica") page = <PoliticaPage key={ruta.rubro} />
  else if (p === "/configuracion/cobros") page = <CobrosPage key={ruta.rubro} />
  else if (pedidoId) page = <PedidoPage key={`${ruta.rubro}-${pedidoId}`} pid={pedidoId} />
  else if (p === "/clienta") page = <ClientaPage />
  else if (p === "/reparto") page = <RepartoPage />
  else if (p === "/catalogo") page = <CatalogPage />
  else if (p === "/catalogo/cargar") page = <BulkPage />
  else if (p === "/catalogo/camara") page = <CameraPage />
  else if (productId) page = <ProductPage key={`${ruta.rubro}-${productId}`} pid={productId} />
  else if (p === "/conversaciones") page = <ChatsPage />
  else if (p === "/configuracion/entregas")
    page = (
      <MarcoConfiguracion pathname={p} LinkComponent={HashLink}>
        {owner && (ruta.rubro === "calzado" || ruta.rubro === "cosmetica") ? (
          <Suspense fallback={<p className="text-sm text-muted-foreground">Cargando el mapa…</p>}>
            <EntregasPage tienda={ruta.rubro} />
          </Suspense>
        ) : (
          <EmptyState
            icon={Truck}
            title={owner ? "Elige Calzados Rosa o Hoja Viva" : "Entregas la cambia el Dueño o un Administrador"}
            description={
              owner
                ? "El prototipo de Entregas tiene dos tiendas."
                : "Tú ves el precio de cada envío al anotar un pedido; Sofi lo cotiza solo."
            }
          />
        )}
      </MarcoConfiguracion>
    )
  else page = <Pending title={TITLES[p] ?? "gestorIA"} />

  const css = brandColorCss(R.store.color)
  return (
    <>
      {css ? <style>{css}</style> : null}
      <AppShell
        notice={<PrototypeBar />}
        items={items}
        LinkComponent={HashLink}
        pathname={p}
        user={{
          name: owner ? R.store.owner : R.store.ventas,
          email: owner ? R.store.mail : `ventas@${R.store.slug}.pe`,
          avatarUrl: null,
        }}
        userMenuItems={[]}
        footerItems={[
          ...(owner ? [{ label: "Configuración", to: "/configuracion", icon: Settings }] : []),
          { label: "Ayuda", to: "/ayuda", icon: CircleHelp },
        ]}
        brand={<Brand />}
        brandIcon={<Brand compact />}
        switcher={
          <PlaceSwitcher
            current={{
              id: ruta.rubro,
              name: R.store.name,
              brand: "gestoria",
              role: `${R.label} · ${owner ? "Dueño" : "Ventas"}`,
            }}
            places={TIENDAS.map((r) => ({
              id: r,
              name: RUBROS[r].store.name,
              brand: "gestoria" as const,
              role: `${RUBROS[r].label} · ${owner ? "Dueño" : "Ventas"}`,
              href: href("/configuracion/entregas", { rubro: r }),
            }))}
            actions={[
              {
                label: owner ? "Ver como Ventas" : "Ver como Dueño",
                icon: <UserRound aria-hidden />,
                onSelect: () => ir(p, { ventas: owner }),
              },
            ]}
            menuLabel="Menú de la tienda"
          />
        }
        signOutHint="En el prototipo no se cierra nada"
        onSignOut={() => ir("/catalogo")}
      >
        <div className={cn("flex min-w-0 flex-1 flex-col")}>{page}</div>
        {/* El cajón «pedido + lo que toca» de toda la app (Despachos monta el suyo). */}
        {p === "/despachos" ? null : <CajonGlobal />}
      </AppShell>
    </>
  )
}
