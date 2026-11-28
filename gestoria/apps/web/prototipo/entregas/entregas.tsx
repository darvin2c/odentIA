import {
  Badge,
  Button,
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  cn,
  FieldGroup,
  Input,
  toast,
} from "@odentia/ui"
import { RadioGroup, RadioGroupItem } from "@odentia/ui/components/radio-group"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@odentia/ui/components/tabs"
import {
  clockMinutes,
  EmptyState,
  FormDrawer,
  RadioChips,
  TimeSelect,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import {
  Bike,
  Check,
  ChevronDown,
  Crosshair,
  ExternalLink,
  Info,
  Map as MapIcon,
  MapPin,
  MapPinned,
  MessageCircle,
  Package,
  Pencil,
  Search,
  Sparkles,
  Store,
  X,
} from "lucide-react"
import { useEffect, useId, useMemo, useState } from "react"
import { MoneyInput } from "../../src/campos"
import { moneyInput, readMoney, type ZoneLead } from "../../src/lib/tienda"
import { leadText, rangeText, WEEKDAYS } from "../../src/lib/zonas"
import { type Anillo, Mapa } from "./mapa"
import {
  cambiar,
  type Cotizacion,
  cotizar,
  cuantos,
  distancias,
  distritoDe,
  distritoPorCodigo,
  EJEMPLOS,
  type Entregas,
  FRANJAS,
  GEO,
  GRANDES,
  linkDe,
  NO,
  type LngLat,
  proponer,
  puntoDeLink,
  respuestaSofi,
  soles,
  tonoDe,
  useEntregas,
  type Zona,
} from "./modelo"
import { TIENDAS_ENTREGA, type TiendaId } from "./tiendas"

/**
 * Configuración › Entregas, con el mapa de OpenStreetMap (lienzo «Entregas con un mapa real»).
 * Se empieza por el punto de despacho; gestorIA propone 4 zonas por cercanía y la persona
 * confirma. Cada distrito se elige en el mapa o en la lista: las dos hacen lo mismo.
 */

const km1 = (n: number) => `${n.toLocaleString("es-PE", { maximumFractionDigits: 1 })} km`
const reducido = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

function useAncho() {
  const q = "(min-width: 1024px)"
  const [ancho, setAncho] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const f = () => setAncho(m.matches)
    m.addEventListener("change", f)
    return () => m.removeEventListener("change", f)
  }, [])
  return ancho
}

function coloresDe(e: Entregas, hasta = Infinity): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  for (const [u, id] of Object.entries(e.de)) {
    const i = e.zonas.findIndex((z) => z.id === id)
    if (i >= 0 && i < hasta) out[u] = i
    else if (id === NO && hasta >= e.zonas.length) out[u] = null
  }
  return out
}

function anillosDe(e: Entregas): Anillo[] | null {
  return e.modo === "anillos" ? e.zonas.map((z, i) => ({ km: z.hasta, indice: i, nombre: z.name })) : null
}

/** Lo que se ve del mapa: los distritos con entrega, o los anillos. */
function encuadreDe(t: TiendaId, e: Entregas): LngLat[] | null {
  if (!e.pin) return null
  if (e.modo === "anillos") {
    const r = e.zonas.at(-1)?.hasta ?? 10
    return [
      [e.pin[0] - r / 106, e.pin[1] - r / 110.6],
      [e.pin[0] + r / 106, e.pin[1] + r / 110.6],
    ]
  }
  // La ciudad: hasta la tercera zona; lo de días fijos queda al borde.
  const cerca = new Set(e.zonas.slice(0, 3).map((z) => z.id))
  const pts = GEO[t].features
    .filter((f) => cerca.has(e.de[f.properties.u] ?? ""))
    .map((f) => f.properties.k)
  return pts.length ? [e.pin, ...pts] : [e.pin]
}

function Muestra({ i, className }: { i: number | null; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-3.5 shrink-0 rounded-[4px] border", className)}
      style={
        i === null
          ? {
              background:
                "repeating-linear-gradient(135deg, transparent 0 3px, rgb(100 116 139 / .6) 3px 4.5px)",
              borderColor: "rgb(100 116 139 / .5)",
            }
          : { background: tonoDe(i), borderColor: tonoDe(i) }
      }
    />
  )
}

/* =================================================================== la página */

export default function EntregasPage({ tienda }: { tienda: TiendaId }) {
  const e = useEntregas(tienda)
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Entregas</h1>
        <p className="text-sm text-muted-foreground">
          Cómo llega el pedido, cuánto cuesta y cuándo. Lo que apagues, Sofi deja de ofrecerlo.
        </p>
      </header>
      {e.fase === "sin-pin" ? (
        <Empezar tienda={tienda} e={e} />
      ) : e.fase === "propuesta" ? (
        <Propuesta tienda={tienda} e={e} />
      ) : (
        <Zonas tienda={tienda} e={e} />
      )}
      {e.fase === "lista" ? <LoDemas tienda={tienda} /> : null}
    </div>
  )
}

/* =================================================================== 1 · el punto */

function Empezar({ tienda, e }: { tienda: TiendaId; e: Entregas }) {
  const T = TIENDAS_ENTREGA[tienda]
  const [buscando, setBuscando] = useState(false)
  const donde = e.pin ? distritoDe(tienda, e.pin) : null
  const ponerPin = (pin: LngLat) => cambiar(tienda, (x) => ({ ...x, pin }))
  return (
    <section
      aria-labelledby="desde-donde"
      className="elevated flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-col gap-1">
        <p className="text-xs font-medium text-muted-foreground">Paso 1 de 2</p>
        <h2 id="desde-donde" className="text-lg font-semibold">
          ¿Desde dónde despachas?
        </h2>
        <p className="text-sm text-muted-foreground">
          Pon el punto donde salen tus pedidos. Con él, gestorIA arma tus zonas por cercanía.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          size="lg"
          className="min-h-11"
          disabled={buscando}
          onClick={() => {
            setBuscando(true)
            window.setTimeout(
              () => {
                setBuscando(false)
                ponerPin(T.despacho)
                toast.info(`En el prototipo, tu ubicación es la de ejemplo: ${T.direccion}.`)
              },
              reducido() ? 0 : 700,
            )
          }}
        >
          <Crosshair aria-hidden />
          {buscando ? "Buscando dónde estás…" : "Usar mi ubicación"}
        </Button>
        <ElegirDistrito
          tienda={tienda}
          label="O elige tu distrito"
          placeholder="Escribe tu distrito"
          onElegir={(u) => {
            const f = distritoPorCodigo(tienda, u)
            if (f) ponerPin(f.properties.k)
          }}
        />
      </div>
      <Mapa
        tienda={tienda}
        colores={{}}
        pin={e.pin}
        onPin={ponerPin}
        nombre="Mapa para poner tu punto de despacho"
        gestos="cooperativos"
        encuadre={
          e.pin
            ? [
                [e.pin[0] - 0.03, e.pin[1] - 0.03],
                [e.pin[0] + 0.03, e.pin[1] + 0.03],
              ]
            : [
                [T.vista.centro[0] - 0.12, T.vista.centro[1] - 0.12],
                [T.vista.centro[0] + 0.12, T.vista.centro[1] + 0.12],
              ]
        }
        className="h-72 sm:h-96 lg:h-[28rem]"
      >
        {!e.pin ? (
          <p className="pointer-events-none absolute inset-x-0 top-3 z-10 mx-auto w-fit max-w-[90%] rounded-full bg-background/95 px-3 py-1.5 text-center text-sm shadow">
            Toca el mapa donde salen tus pedidos
          </p>
        ) : null}
      </Mapa>
      <p className="min-h-5 text-sm" aria-live="polite">
        {e.pin ? (
          <>
            <MapPin aria-hidden className="mr-1 inline size-4 text-primary" />
            Tu punto está en <strong>{donde?.properties.n ?? "un lugar sin distrito"}</strong>.
            Arrástralo o toca el mapa si no es exacto.
          </>
        ) : (
          <span className="text-muted-foreground">
            Todavía no pusiste tu punto: sin él, gestorIA no sabe qué te queda cerca.
          </span>
        )}
      </p>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          size="lg"
          className="min-h-11"
          disabled={!e.pin}
          onClick={() =>
            cambiar(tienda, (x) => ({
              ...x,
              fase: "propuesta",
              de: x.pin ? proponer(tienda, x.pin, x.zonas) : {},
            }))
          }
        >
          <Sparkles aria-hidden />
          Proponer mis zonas
        </Button>
      </div>
    </section>
  )
}

/** El cuadro combinado común, con los distritos de la ciudad de la tienda. */
function ElegirDistrito({
  tienda,
  label,
  placeholder,
  onElegir,
  extra,
  className,
}: {
  tienda: TiendaId
  label: string
  placeholder: string
  onElegir: (u: string) => void
  extra?: (u: string) => string
  className?: string
}) {
  const id = useId()
  const [q, setQ] = useState("")
  const todos = useMemo(
    () =>
      [...GEO[tienda].features]
        .map((f) => ({ u: f.properties.u, n: f.properties.n }))
        .sort((a, b) => a.n.localeCompare(b.n, "es")),
    [tienda],
  )
  const n = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
  const vistos = todos.filter((d) => !q.trim() || n(d.n).includes(n(q.trim())))
  return (
    <div className={cn("flex min-w-0 flex-1 flex-col gap-1", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Combobox
        items={vistos}
        filter={null}
        value={null}
        inputValue={q}
        itemToStringLabel={(d: { u: string; n: string }) => d.n}
        onInputValueChange={(next, details) => {
          if (details.reason === "input-change") setQ(next)
        }}
        onValueChange={(d: { u: string; n: string } | null) => {
          if (!d) return
          setQ("")
          onElegir(d.u)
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
          />
        </div>
        <ComboboxContent aria-label={label}>
          <ComboboxEmpty>No hay un distrito «{q.trim()}» en tu ciudad.</ComboboxEmpty>
          <ComboboxList aria-label={label}>
            {(d: { u: string; n: string }) => (
              <ComboboxItem key={d.u} value={d} className="min-h-11">
                <span className="flex min-w-0 flex-col">
                  <span>{d.n}</span>
                  {extra ? (
                    <span className="text-xs text-muted-foreground">{extra(d.u)}</span>
                  ) : null}
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  )
}

/* =================================================================== 2 · la propuesta */

function Propuesta({ tienda, e }: { tienda: TiendaId; e: Entregas }) {
  const T = TIENDAS_ENTREGA[tienda]
  const anillos = e.modo === "anillos"
  // Las zonas se pintan una tras otra, de la más cerca a la más lejos.
  const [pintadas, setPintadas] = useState(() => (reducido() ? 9 : 0))
  useEffect(() => {
    if (pintadas > e.zonas.length) return
    const t = window.setTimeout(() => setPintadas((n) => n + 1), pintadas === 0 ? 350 : 420)
    return () => window.clearTimeout(t)
  }, [pintadas, e.zonas.length])
  const form = useAppForm({
    defaultValues: { precios: e.zonas.map((z) => moneyInput(z.priceCents, "PEN")) },
    onSubmit: ({ value }) => {
      const malos = value.precios.findIndex((p) => readMoney(p, "PEN") === null)
      if (malos >= 0) {
        toast.error(`Escribe el precio de «${e.zonas[malos]!.name}», como 8 o 12.50`)
        return
      }
      cambiar(tienda, (x) => ({
        ...x,
        fase: "lista",
        zonas: x.zonas.map((z, i) => ({ ...z, priceCents: readMoney(value.precios[i]!, "PEN") ?? z.priceCents })),
      }))
      toast.success("Listo: Sofi ya cotiza el envío con tus zonas.")
    },
  })
  const lejos = e.pin ? distancias(tienda, e.pin) : []
  const sinEntrega = lejos.filter((d) => e.de[d.u] === NO)
  const colores = coloresDe(e, pintadas)
  const mapa = (
    <Mapa
      tienda={tienda}
      colores={colores}
      pin={e.pin}
      anillos={anillos ? anillosDe(e)?.filter((a) => a.indice < pintadas) : null}
      nombre={`Mapa de las zonas que propone gestorIA desde ${T.direccion}`}
      encuadre={encuadreDe(tienda, e)}
      gestos="cooperativos"
      className="h-72 sm:h-96 @3xl:sticky @3xl:top-4 @3xl:h-[calc(100dvh-8rem)] @3xl:min-h-[28rem]"
    />
  )
  return (
    <div className="@container">
    <form
      className="grid gap-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @3xl:items-start"
      onSubmit={(ev) => {
        ev.preventDefault()
        void form.handleSubmit()
      }}
    >
      <div className="@3xl:order-2">{mapa}</div>
      <section
        aria-labelledby="propuesta"
        className="elevated flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5 @3xl:order-1"
      >
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium text-muted-foreground">Paso 2 de 2</p>
          <h2 id="propuesta" className="text-lg font-semibold">
            Tus zonas, de la más cerca a la más lejos
          </h2>
          <p className="text-sm text-muted-foreground">
            {anillos
              ? "Por distancia desde tu tienda. Cambia los precios si no te cuadran."
              : "Por la distancia de tu tienda a la plaza de cada distrito. Cambia los precios si no te cuadran."}
          </p>
        </div>
        <ol className="flex flex-col gap-2">
          {e.zonas.map((z, i) => {
            const ds = lejos.filter((d) => e.de[d.u] === z.id)
            return (
              <li
                key={z.id}
                className={cn(
                  "flex flex-col gap-2 rounded-xl border p-3 transition-[opacity,translate] duration-500",
                  i < pintadas ? "opacity-100" : "translate-y-1 opacity-0",
                )}
              >
                <div className="flex items-start gap-3">
                  <Muestra i={i} className="mt-1" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium">
                      {z.name}{" "}
                      <span className="font-normal text-muted-foreground">
                        · {anillos ? `hasta ${z.hasta} km` : `${ds.length} distritos`}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground">{leadText(z)}</span>
                  </div>
                  <form.AppField name={`precios[${i}]`}>
                    {(field) => (
                      <field.Control label={`Precio de ${z.name}`} className="w-28 [&_label]:sr-only">
                        {(control) => (
                          <MoneyInput
                            control={control}
                            currency="PEN"
                            value={field.state.value}
                            onChange={field.handleChange}
                            className="[&_input]:h-11"
                          />
                        )}
                      </field.Control>
                    )}
                  </form.AppField>
                </div>
                {anillos ? null : <Nombres nombres={ds.map((d) => d.n)} />}
              </li>
            )
          })}
        </ol>
        {anillos ? null : (
          <div
            className={cn(
              "flex items-start gap-3 rounded-xl border border-dashed p-3 transition-opacity duration-500",
              pintadas > e.zonas.length ? "opacity-100" : "opacity-0",
            )}
          >
            <Muestra i={null} className="mt-1" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-medium">
                No entrego ahí{" "}
                <span className="font-normal text-muted-foreground">
                  · {sinEntrega.length} distritos, a más de {e.zonas.at(-1)?.hasta} km
                </span>
              </span>
              <Nombres nombres={sinEntrega.map((d) => d.n)} />
              <span className="text-xs text-muted-foreground">
                Ahí Sofi ofrece el recojo o la agencia. Puedes cambiarlo después.
              </span>
            </div>
          </div>
        )}
        <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          Son precios de partida, no un tarifario: no hay uno oficial. Después mueves cualquier
          distrito de zona tocándolo en el mapa o en la lista.
        </p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => cambiar(tienda, (x) => ({ ...x, fase: "sin-pin" }))}
          >
            Mover mi punto
          </Button>
          <Button type="submit" size="lg" className="min-h-11">
            <Check aria-hidden />
            Confirmar mis zonas
          </Button>
        </div>
      </section>
    </form>
    </div>
  )
}

function Nombres({ nombres, max = 6 }: { nombres: string[]; max?: number }) {
  const [todo, setTodo] = useState(false)
  if (!nombres.length) return <span className="text-sm text-muted-foreground">Ninguno</span>
  const vistos = todo ? nombres : nombres.slice(0, max)
  return (
    <p className="text-sm text-muted-foreground">
      {vistos.join(", ")}
      {nombres.length > max ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto px-1 py-0 align-baseline"
          aria-expanded={todo}
          onClick={() => setTodo(!todo)}
        >
          {todo ? "ver menos" : `y ${nombres.length - max} más`}
        </Button>
      ) : null}
    </p>
  )
}

/* =================================================================== 3 · las zonas */

type Abierto = { tipo: "distrito"; u: string } | { tipo: "zona"; id: string } | null

function Zonas({ tienda, e }: { tienda: TiendaId; e: Entregas }) {
  const T = TIENDAS_ENTREGA[tienda]
  const ancho = useAncho()
  const [abierto, setAbierto] = useState<Abierto>(null)
  const [pantallaCompleta, setPantallaCompleta] = useState(false)
  const [prueba, setPrueba] = useState<{ punto: LngLat; u: string | null } | null>(null)
  const [pestana, setPestana] = useState("zonas")
  const anillos = e.modo === "anillos"
  const colores = useMemo(() => coloresDe(e), [e])
  const lejos = useMemo(() => (e.pin ? distancias(tienda, e.pin) : []), [tienda, e.pin])
  const kmDe = (u: string) => lejos.find((d) => d.u === u)?.km ?? 0
  const describir = (u: string) => {
    const c = cotizar(tienda, { u })
    const f = distritoPorCodigo(tienda, u)
    return `${f?.properties.n}: ${c.zona ? `${c.zona.name}, ${c.precio}` : "no entregas ahí"}`
  }
  const elegido = anillos
    ? null
    : abierto?.tipo === "distrito"
      ? abierto.u
      : prueba
        ? (prueba.u ?? null)
        : null
  const verDistrito = (u: string) => setAbierto({ tipo: "distrito", u })

  const mapaProps = {
    tienda,
    colores,
    pin: e.pin,
    elegido,
    prueba: prueba?.punto ?? null,
    anillos: anillosDe(e),
    onDistrito: anillos ? undefined : verDistrito,
    describir,
    nombre: `Mapa de tus zonas de entrega. Despachas desde ${T.direccion}`,
  }

  return (
    <div className="@container">
    <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @3xl:items-start">
      <div className="flex min-w-0 flex-col gap-4 @max-3xl:order-2">
        <section
          aria-labelledby="reparto"
          className="elevated flex flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <h2 id="reparto" className="flex items-center gap-2 text-base font-semibold">
                <Bike aria-hidden className="size-4" />
                Reparto propio
              </h2>
              <p className="text-sm text-muted-foreground">
                Despachas desde {T.direccion}.{" "}
                {anillos
                  ? "En tu ciudad no tenemos los distritos: tus zonas son por distancia."
                  : "Un distrito está en una sola zona."}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11 shrink-0"
              onClick={() => cambiar(tienda, (x) => ({ ...x, fase: "sin-pin" }))}
            >
              <MapPin aria-hidden />
              Mover mi punto
            </Button>
          </div>
          {anillos ? (
            <ListaZonas e={e} onZona={(id) => setAbierto({ tipo: "zona", id })} anillos />
          ) : (
            <Tabs value={pestana} onValueChange={(v) => setPestana(String(v))}>
              <TabsList className="h-12! w-full sm:w-fit">
                <TabsTrigger value="zonas" className="min-h-11 flex-1 sm:flex-none">
                  Zonas
                </TabsTrigger>
                <TabsTrigger value="distritos" className="min-h-11 flex-1 sm:flex-none">
                  Distritos
                </TabsTrigger>
              </TabsList>
              <TabsContent value="zonas" className="pt-3">
                <ListaZonas
                  e={e}
                  onZona={(id) => setAbierto({ tipo: "zona", id })}
                  onSinEntrega={() => setPestana("distritos")}
                />
              </TabsContent>
              <TabsContent value="distritos" className="pt-3">
                <ListaDistritos tienda={tienda} e={e} kmDe={kmDe} onDistrito={verDistrito} />
              </TabsContent>
            </Tabs>
          )}
        </section>
        {ancho ? null : (
          <Button
            size="lg"
            variant="outline"
            className="sticky bottom-3 z-20 min-h-12 self-center rounded-full bg-background shadow-lg"
            onClick={() => setPantallaCompleta(true)}
          >
            <MapIcon aria-hidden />
            Ver en el mapa
          </Button>
        )}
        <ProbarDireccion
          tienda={tienda}
          e={e}
          prueba={prueba}
          setPrueba={setPrueba}
          onDistrito={verDistrito}
          onVerMapa={ancho ? undefined : () => setPantallaCompleta(true)}
        />
        <LoQueDiceSofi tienda={tienda} e={e} />
      </div>

      {ancho ? (
        // Con el cajón abierto al lado, la página se angosta: el mapa pasa arriba y sigue a la vista.
        <div className="@max-3xl:sticky @max-3xl:top-0 @max-3xl:z-20 @max-3xl:order-1 @3xl:sticky @3xl:top-4">
          <Mapa
            {...mapaProps}
            encuadre={encuadreDe(tienda, e)}
            className="h-[42dvh] min-h-64 @3xl:h-[calc(100dvh-8rem)] @3xl:min-h-[30rem]"
          >
            <Leyenda e={e} />
          </Mapa>
        </div>
      ) : null}

      {!ancho && pantallaCompleta ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Tus zonas en el mapa"
          className="fixed inset-0 z-40 flex flex-col bg-background duration-300 animate-in fade-in zoom-in-95 motion-reduce:animate-none"
        >
          <div className="flex items-center gap-2 border-b px-2 py-1.5">
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Cerrar el mapa"
              autoFocus
              onClick={() => setPantallaCompleta(false)}
            >
              <X aria-hidden />
            </Button>
            <div className="flex min-w-0 flex-col">
              <span className="font-medium">Tus zonas</span>
              <span className="truncate text-xs text-muted-foreground">
                {anillos ? "Por distancia desde tu tienda" : "Toca un distrito para cambiar su zona"}
              </span>
            </div>
          </div>
          <Mapa
            {...mapaProps}
            encuadre={prueba ? null : encuadreDe(tienda, e)}
            gestos="libres"
            className="min-h-0 flex-1 rounded-none border-0"
          >
            <Leyenda e={e} />
          </Mapa>
        </div>
      ) : null}

      {abierto?.tipo === "distrito" ? (
        <DistritoDrawer
          key={abierto.u}
          tienda={tienda}
          e={e}
          u={abierto.u}
          km={kmDe(abierto.u)}
          onClose={() => setAbierto(null)}
        />
      ) : null}
      {abierto?.tipo === "zona" ? (
        <ZonaDrawer
          key={abierto.id}
          tienda={tienda}
          e={e}
          id={abierto.id}
          onClose={() => setAbierto(null)}
        />
      ) : null}
    </div>
    </div>
  )
}

function Leyenda({ e }: { e: Entregas }) {
  const anillos = e.modo === "anillos"
  return (
    <ul
      aria-label="Zonas"
      className="pointer-events-none absolute top-2 left-2 z-10 flex max-w-[calc(100%-1rem)] flex-wrap gap-1"
    >
      {e.zonas.map((z, i) => (
        <li
          key={z.id}
          className="flex items-center gap-1.5 rounded-full bg-background/95 px-2 py-1 text-xs shadow-sm"
        >
          <Muestra i={i} />
          {z.name} · {soles(z.priceCents)}
        </li>
      ))}
      {anillos ? null : (
        <li className="flex items-center gap-1.5 rounded-full bg-background/95 px-2 py-1 text-xs shadow-sm">
          <Muestra i={null} />
          No entrego ahí
        </li>
      )}
    </ul>
  )
}

function ListaZonas({
  e,
  onZona,
  onSinEntrega,
  anillos = false,
}: {
  e: Entregas
  onZona: (id: string) => void
  onSinEntrega?: () => void
  anillos?: boolean
}) {
  const no = cuantos(e, NO)
  return (
    <ul className="flex flex-col divide-y rounded-xl border">
      {e.zonas.map((z, i) => (
        <li key={z.id}>
          <button
            type="button"
            onClick={() => onZona(z.id)}
            className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
          >
            <Muestra i={i} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">{z.name}</span>
              <span className="text-xs text-muted-foreground">
                {anillos
                  ? `${i === 0 ? "Hasta" : `De ${e.zonas[i - 1]!.hasta} a`} ${z.hasta} km`
                  : `${cuantos(e, z.id)} distritos`}{" "}
                · {leadText(z)}
              </span>
            </span>
            <span className="font-semibold tabular-nums">{soles(z.priceCents)}</span>
            <Pencil aria-hidden className="size-4 text-muted-foreground" />
            <span className="sr-only">Editar {z.name}</span>
          </button>
        </li>
      ))}
      {anillos ? (
        <li className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm text-muted-foreground">
          <Muestra i={null} />
          Más de {e.zonas.at(-1)?.hasta} km: no entregas. Sofi ofrece el recojo o la agencia.
        </li>
      ) : (
        <li>
          <button
            type="button"
            onClick={onSinEntrega}
            className="flex min-h-12 w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
          >
            <Muestra i={null} />
            <span className="flex-1">
              No entrego ahí · {no} distritos
              <span className="block text-xs text-muted-foreground">
                Sofi ofrece el recojo o la agencia.
              </span>
            </span>
          </button>
        </li>
      )}
    </ul>
  )
}

function ListaDistritos({
  tienda,
  e,
  kmDe,
  onDistrito,
}: {
  tienda: TiendaId
  e: Entregas
  kmDe: (u: string) => number
  onDistrito: (u: string) => void
}) {
  const grupos = [...e.zonas.map((z, i) => ({ id: z.id, nombre: z.name, i })), { id: NO, nombre: "No entrego ahí", i: null }]
  const todos = GEO[tienda].features.map((f) => f.properties)
  return (
    <div className="flex flex-col gap-3">
      <ElegirDistrito
        tienda={tienda}
        label="Buscar un distrito"
        placeholder="Buscar un distrito"
        onElegir={onDistrito}
        extra={(u) => {
          const c = cotizar(tienda, { u })
          return c.zona ? `${c.zona.name} · ${c.precio}` : "No entrego ahí"
        }}
      />
      {grupos.map((g) => {
        const ds = todos
          .filter((d) => e.de[d.u] === g.id)
          .sort((a, b) => kmDe(a.u) - kmDe(b.u))
        if (!ds.length) return null
        return (
          <section key={g.id} aria-label={g.nombre} className="flex flex-col">
            <h3 className="flex items-center gap-2 px-1 pb-1 text-xs font-semibold text-muted-foreground uppercase">
              <Muestra i={g.i} />
              {g.nombre} · {ds.length}
            </h3>
            <ul className="flex flex-col divide-y rounded-xl border">
              {ds.map((d) => (
                <li key={d.u}>
                  <button
                    type="button"
                    onClick={() => onDistrito(d.u)}
                    className="flex min-h-11 w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
                  >
                    <span className="flex-1">{d.n}</span>
                    {GRANDES.has(d.u) ? <Badge variant="outline">grande</Badge> : null}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {km1(kmDe(d.u))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/* =================================================================== el distrito */

function DistritoDrawer({
  tienda,
  e,
  u,
  km,
  onClose,
}: {
  tienda: TiendaId
  e: Entregas
  u: string
  km: number
  onClose: () => void
}) {
  const f = distritoPorCodigo(tienda, u)
  const antes = e.de[u] ?? NO
  const [zona, setZona] = useState(antes)
  const nombre = f?.properties.n ?? u
  const destino = e.zonas.find((z) => z.id === zona)
  const cambia = zona !== antes
  const titulo = useId()
  return (
    <FormDrawer
      open
      onClose={onClose}
      title={nombre}
      description={`A ${km1(km)} de tu tienda. Elige su zona: el precio y el día salen de ella.`}
      isDirty={cambia}
      submitDisabled={!cambia}
      submitLabel={
        !cambia ? "Elige otra zona" : destino ? `Pasar a ${destino.name} · ${soles(destino.priceCents)}` : "No entregar ahí"
      }
      onSubmit={(ev) => {
        ev.preventDefault()
        const previo = antes
        cambiar(tienda, (x) => ({ ...x, de: { ...x.de, [u]: zona } }))
        toast.success(
          destino
            ? `${nombre}: ahora ${destino.name}, ${soles(destino.priceCents)}. Sofi ya lo cotiza así.`
            : `${nombre}: ya no entregas ahí. Sofi ofrece el recojo o la agencia.`,
          {
            action: {
              label: "Deshacer",
              onClick: () => cambiar(tienda, (x) => ({ ...x, de: { ...x.de, [u]: previo } })),
            },
          },
        )
        onClose()
      }}
    >
      <FieldGroup className="gap-4">
        {GRANDES.has(u) ? (
          <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            {nombre} es grande: una parte queda cerca y otra lejos. Partirlo llega después; por
            ahora va entero a una zona.
          </p>
        ) : null}
        <p id={titulo} className="text-sm font-medium">
          Zona de {nombre}
        </p>
        <RadioGroup value={zona} onValueChange={(v) => setZona(String(v))} aria-labelledby={titulo}>
          {[...e.zonas, null].map((z, i) => {
            const v = z?.id ?? NO
            return (
              <label
                key={v}
                className={cn(
                  "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition-colors has-data-checked:border-primary has-data-checked:bg-primary/5",
                )}
              >
                <RadioGroupItem value={v} />
                <Muestra i={z ? i : null} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">
                    {z ? z.name : "No entrego ahí"}
                    {v === antes ? <span className="font-normal text-muted-foreground"> · ahora</span> : null}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {z ? leadText(z) : "Sofi ofrece el recojo o la agencia"}
                  </span>
                </span>
                {z ? <span className="font-semibold tabular-nums">{soles(z.priceCents)}</span> : null}
              </label>
            )
          })}
        </RadioGroup>
      </FieldGroup>
    </FormDrawer>
  )
}

/* =================================================================== la zona */

const LEAD_OPTIONS: { value: ZoneLead; label: string }[] = [
  { value: "hoy", label: "Hoy mismo" },
  { value: "manana", label: "Al día siguiente" },
  { value: "dias", label: "Días fijos" },
]
const toClock = (m: number | null) =>
  m === null ? "" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`

function ZonaDrawer({
  tienda,
  e,
  id,
  onClose,
}: {
  tienda: TiendaId
  e: Entregas
  id: string
  onClose: () => void
}) {
  const i = e.zonas.findIndex((z) => z.id === id)
  const zona = e.zonas[i]!
  const anillos = e.modo === "anillos"
  const leadId = useId()
  const form = useAppForm({
    defaultValues: {
      name: zona.name,
      price: moneyInput(zona.priceCents, "PEN"),
      hasta: String(zona.hasta),
      lead: zona.lead,
      cutoff: toClock(zona.cutoff),
      weekdays: zona.weekdays,
      slots: zona.slots.map((s) => `${s.start}-${s.end}`),
    },
    onSubmit: ({ value }) => {
      const price = readMoney(value.price, "PEN")
      if (price === null) {
        toast.error("Escribe el precio, como 10 o 12.50")
        return
      }
      const next: Zona = {
        ...zona,
        name: value.name.trim() || zona.name,
        priceCents: price,
        hasta: Number(value.hasta) || zona.hasta,
        lead: value.lead,
        cutoff: value.lead === "hoy" ? (clockMinutes(value.cutoff) ?? 13 * 60) : null,
        weekdays: value.lead === "dias" ? value.weekdays : [],
        slots: FRANJAS.filter((s) => value.slots.includes(`${s.start}-${s.end}`)),
      }
      cambiar(tienda, (x) => ({ ...x, zonas: x.zonas.map((z) => (z.id === id ? next : z)) }))
      toast.success(`${next.name} guardada. Sofi ya lo dice así.`)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const nombres = GEO[tienda].features
    .filter((f) => e.de[f.properties.u] === id)
    .map((f) => f.properties.n)
  return (
    <FormDrawer
      {...surface}
      open
      title={zona.name}
      description="Lo que cuesta, cuándo llega y en qué horario. Sofi lo dice tal cual."
      onClose={onClose}
      submitLabel="Guardar"
    >
      <FieldGroup className="gap-5">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <form.AppField name="name">
            {(field) => <field.TextField label="Nombre" maxLength={40} />}
          </form.AppField>
          <form.AppField name="price">
            {(field) => (
              <field.Control label="Precio">
                {(control) => (
                  <MoneyInput
                    control={control}
                    currency="PEN"
                    value={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
        </div>
        {anillos ? (
          <form.AppField name="hasta">
            {(field) => (
              <field.TextField
                label="Hasta cuántos km de tu tienda"
                inputMode="numeric"
                className="max-w-40"
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="lead">
          {(field) => (
            <field.Group legend={<span id={leadId}>Llega</span>}>
              {(control) => (
                <RadioChips
                  id={control.id}
                  aria-labelledby={leadId}
                  value={field.state.value}
                  options={LEAD_OPTIONS}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.Subscribe selector={(s) => s.values.lead}>
          {(lead) =>
            lead === "hoy" ? (
              <form.AppField name="cutoff">
                {(field) => (
                  <field.Control label="Hoy, si pide antes de" className="max-w-48">
                    {(control) => (
                      <TimeSelect
                        id={control.id}
                        step={30}
                        value={field.state.value}
                        onChange={(next) => field.handleChange(next)}
                        className="w-full"
                      />
                    )}
                  </field.Control>
                )}
              </form.AppField>
            ) : lead === "dias" ? (
              <form.AppField name="weekdays">
                {(field) => (
                  <field.Group legend="Qué días vas">
                    {() => (
                      <div className="flex flex-wrap gap-2">
                        {WEEKDAYS.map((day) => {
                          const on = field.state.value.includes(day.value)
                          return (
                            <Button
                              key={day.value}
                              type="button"
                              variant={on ? "default" : "outline"}
                              className="min-h-11 min-w-11"
                              aria-pressed={on}
                              aria-label={day.name}
                              onClick={() =>
                                field.handleChange(
                                  on
                                    ? field.state.value.filter((d) => d !== day.value)
                                    : [...field.state.value, day.value].sort(),
                                )
                              }
                            >
                              {day.short}
                            </Button>
                          )
                        })}
                      </div>
                    )}
                  </field.Group>
                )}
              </form.AppField>
            ) : null
          }
        </form.Subscribe>
        <form.AppField name="slots">
          {(field) => (
            <field.Group legend="Horario de entrega" description="Sin ninguna, sale sin franja.">
              {() => (
                <div className="flex flex-wrap gap-2">
                  {FRANJAS.map((s) => {
                    const k = `${s.start}-${s.end}`
                    const on = field.state.value.includes(k)
                    return (
                      <Button
                        key={k}
                        type="button"
                        variant={on ? "default" : "outline"}
                        className="min-h-11"
                        aria-pressed={on}
                        onClick={() =>
                          field.handleChange(
                            on ? field.state.value.filter((x) => x !== k) : [...field.state.value, k],
                          )
                        }
                      >
                        {rangeText(s.start, s.end)}
                      </Button>
                    )
                  })}
                </div>
              )}
            </field.Group>
          )}
        </form.AppField>
        {anillos ? null : (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">Sus {nombres.length} distritos</p>
            <Nombres nombres={nombres} max={12} />
            <p className="text-xs text-muted-foreground">
              Para mover uno, tócalo en el mapa o búscalo en «Distritos».
            </p>
          </div>
        )}
      </FieldGroup>
    </FormDrawer>
  )
}

/* =================================================================== probar una dirección */

function ProbarDireccion({
  tienda,
  e,
  prueba,
  setPrueba,
  onDistrito,
  onVerMapa,
}: {
  tienda: TiendaId
  e: Entregas
  prueba: { punto: LngLat; u: string | null; quien?: string; dice?: string } | null
  setPrueba: (p: { punto: LngLat; u: string | null; quien?: string; dice?: string } | null) => void
  onDistrito: (u: string) => void
  onVerMapa?: () => void
}) {
  const [link, setLink] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [corrigiendo, setCorrigiendo] = useState(false)
  const [corregido, setCorregido] = useState(false)
  const id = useId()
  const anillos = e.modo === "anillos"
  const probar = (punto: LngLat, quien?: string, dice?: string) => {
    setError(null)
    setCorrigiendo(false)
    setCorregido(false)
    setPrueba({ punto, u: distritoDe(tienda, punto)?.properties.u ?? null, quien, dice })
  }
  const c: Cotizacion | null = prueba
    ? anillos
      ? cotizar(tienda, { punto: prueba.punto })
      : prueba.u
        ? { ...cotizar(tienda, { u: prueba.u }), km: e.pin ? cotizar(tienda, { punto: prueba.punto }).km : null }
        : null
    : null
  return (
    <section
      aria-labelledby={`${id}-t`}
      className="elevated flex flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-t`} className="flex items-center gap-2 text-base font-semibold">
          <MapPinned aria-hidden className="size-4" />
          Probar una dirección
        </h2>
        <p className="text-sm text-muted-foreground">
          Pega el link de Google Maps que te mandó la clienta y mira cuánto le cobras.
        </p>
      </div>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(ev) => {
          ev.preventDefault()
          const p = puntoDeLink(tienda, link)
          if (p === "corto")
            setError(
              "Este link corto lo abre gestorIA al guardarlo. En el prototipo, prueba con uno de los ejemplos de abajo.",
            )
          else if (!p) setError("No encuentro un lugar en ese link. Copia el link de Google Maps entero.")
          else probar(p)
        }}
      >
        <label htmlFor={`${id}-l`} className="sr-only">
          Link de Google Maps
        </label>
        <Input
          id={`${id}-l`}
          value={link}
          onChange={(ev) => setLink(ev.target.value)}
          placeholder="https://maps.app.goo.gl/…"
          className="h-11! min-w-0 sm:flex-1"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-e` : undefined}
        />
        <Button type="submit" variant="outline" className="min-h-11" disabled={!link.trim()}>
          Probar
        </Button>
      </form>
      {error ? (
        <p id={`${id}-e`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <p className="text-xs text-muted-foreground">
          O la ubicación que mandó la clienta por WhatsApp (son ejemplos: hoy gestorIA no recibe
          mensajes):
        </p>
        <div className="flex flex-wrap gap-2">
          {EJEMPLOS[tienda].map((x) => (
            <Button
              key={x.id}
              variant="outline"
              size="sm"
              className="min-h-11 rounded-full"
              aria-pressed={prueba?.quien === x.quien}
              onClick={() => probar(x.punto, x.quien, x.dice)}
            >
              <MessageCircle aria-hidden />
              {x.quien}
            </Button>
          ))}
        </div>
      </div>
      {prueba ? (
        <div
          aria-live="polite"
          className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3 duration-300 animate-in fade-in slide-in-from-bottom-1 motion-reduce:animate-none"
        >
          <div className="flex items-start gap-3">
            <Muestra i={c?.zona ? c.indice : null} className="mt-1" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">
                {prueba.quien ?? "El link"}
                {c?.km != null ? ` · a ${km1(c.km)} de tu tienda` : ""}
              </span>
              <span className="text-base font-semibold">
                {anillos
                  ? c?.zona
                    ? `${c.zona.name} · ${c.precio}`
                    : "Más lejos de lo que entregas"
                  : prueba.u
                    ? `${distritoPorCodigo(tienda, prueba.u)?.properties.n} · ${c?.zona ? `${c.zona.name} · ${c.precio}` : "No entrego ahí"}`
                    : "Fuera de tus distritos"}
              </span>
              {c?.zona ? (
                <span className="text-sm">
                  {c.llega}
                  {c.franjas ? `, de ${c.franjas}` : ""}
                </span>
              ) : (
                <span className="text-sm text-muted-foreground">
                  Sofi le ofrece recoger en {TIENDAS_ENTREGA[tienda].recojo} o enviarlo por agencia.
                </span>
              )}
              {corregido ? (
                <span className="text-xs text-muted-foreground">
                  Distrito corregido por ti: vale para esta clienta, no cambia el mapa.
                </span>
              ) : null}
              {prueba.dice && !corregido ? (
                <span className="text-xs text-amber-700 dark:text-amber-400">
                  Ella dice que vive en {prueba.dice}. Los límites del mapa son referenciales: si
                  ella tiene razón, corrígelo.
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {anillos ? null : (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11"
                aria-expanded={corrigiendo}
                onClick={() => setCorrigiendo(!corrigiendo)}
              >
                <ChevronDown aria-hidden className={cn("transition-transform", corrigiendo && "rotate-180")} />
                ¿No es ese distrito?
              </Button>
            )}
            {!anillos && prueba.u && !c?.zona ? (
              <Button variant="outline" size="sm" className="min-h-11" onClick={() => onDistrito(prueba.u!)}>
                Entregar en {distritoPorCodigo(tienda, prueba.u)?.properties.n}
              </Button>
            ) : null}
            {onVerMapa ? (
              <Button variant="outline" size="sm" className="min-h-11" onClick={onVerMapa}>
                <MapIcon aria-hidden />
                Ver en el mapa
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11"
              render={<a href={linkDe(prueba.punto)} target="_blank" rel="noopener noreferrer" />}
            >
              <ExternalLink aria-hidden />
              Abrir en Google Maps
            </Button>
          </div>
          {corrigiendo ? (
            <ElegirDistrito
              tienda={tienda}
              label="El distrito de verdad"
              placeholder="¿En qué distrito está?"
              onElegir={(u) => {
                setPrueba({ ...prueba, u })
                setCorrigiendo(false)
                setCorregido(true)
              }}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/* =================================================================== Sofi */

function LoQueDiceSofi({ tienda, e }: { tienda: TiendaId; e: Entregas }) {
  const T = TIENDAS_ENTREGA[tienda]
  const [chat, setChat] = useState<{ q: string; r: ReturnType<typeof respuestaSofi> }[]>([])
  const [texto, setTexto] = useState("")
  const [porque, setPorque] = useState<number | null>(null)
  const id = useId()
  // Si cambian las zonas, Sofi responde con lo de ahora.
  // biome-ignore lint/correctness/useExhaustiveDependencies: se recalcula con las zonas
  useEffect(() => {
    setChat((c) => c.map((m) => ({ ...m, r: respuestaSofi(tienda, m.q) })))
  }, [e, tienda])
  const preguntar = (q: string) => {
    if (!q.trim()) return
    setChat((c) => [...c.slice(-3), { q, r: respuestaSofi(tienda, q) }])
    setTexto("")
  }
  return (
    <section
      aria-labelledby={`${id}-t`}
      className="elevated flex flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-t`} className="flex items-center gap-2 text-base font-semibold">
          <Sparkles aria-hidden className="size-4 text-primary" />
          Así lo dice Sofi
        </h2>
        <p className="text-sm text-muted-foreground">
          Escribe como una clienta de {T.ciudad}. Es una vista previa: no se envía nada a nadie.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {T.preguntas.map((q) => (
          <Button key={q} variant="outline" size="sm" className="min-h-11 rounded-full" onClick={() => preguntar(q)}>
            {q}
          </Button>
        ))}
      </div>
      {chat.length ? (
        <ol className="flex flex-col gap-2" aria-live="polite">
          {chat.map((m, i) => (
            <li key={`${i}-${m.q}`} className="flex flex-col gap-1.5">
              <span className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-muted px-3 py-2 text-sm">
                {m.q}
              </span>
              <span className="max-w-[85%] self-start rounded-2xl rounded-bl-sm bg-primary/10 px-3 py-2 text-sm">
                {m.r.texto}
              </span>
              <Button
                variant="link"
                size="sm"
                className="-my-2 min-h-11 self-start px-1 text-xs"
                aria-expanded={porque === i}
                onClick={() => setPorque(porque === i ? null : i)}
              >
                Por qué
              </Button>
              {porque === i ? (
                <span className="self-start rounded-md bg-muted/60 px-2 py-1 text-xs text-muted-foreground">
                  {m.r.porque}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(ev) => {
          ev.preventDefault()
          preguntar(texto)
        }}
      >
        <label htmlFor={`${id}-i`} className="sr-only">
          Lo que pregunta la clienta
        </label>
        <Input
          id={`${id}-i`}
          value={texto}
          onChange={(ev) => setTexto(ev.target.value)}
          placeholder="¿cuánto a…?"
          className="h-11! min-w-0 flex-1"
        />
        <Button type="submit" className="min-h-11" disabled={!texto.trim()}>
          Preguntar
        </Button>
      </form>
    </section>
  )
}

/* =================================================================== lo demás */

function LoDemas({ tienda }: { tienda: TiendaId }) {
  const T = TIENDAS_ENTREGA[tienda]
  const filas: [React.ElementType, string, string][] = [
    [Check, "Envío gratis", "Desde S/ 200, en las zonas que lo tienen"],
    [Info, "Si la clienta no está", "La primera vez lo asumo yo; el siguiente viaje lo paga ella"],
    [Store, "Recojo en tienda", `${T.recojo} · listo en 2 horas · gratis`],
    [Package, "Envío a provincia por agencia", "Shalom y Olva · el flete lo paga la clienta al recoger"],
  ]
  return (
    <section aria-labelledby="lo-demas" className="elevated flex flex-col gap-2 rounded-xl border bg-card p-4 sm:p-5">
      <h2 id="lo-demas" className="text-base font-semibold">
        Lo demás de Entregas
      </h2>
      <p className="text-sm text-muted-foreground">
        Las reglas, el recojo, la agencia y las franjas no cambian con el mapa: quedan como ya están.
      </p>
      <ul className="flex flex-col divide-y">
        {filas.map(([Icon, t, v]) => (
          <li key={t} className="flex min-h-12 items-center gap-3 py-2 text-sm">
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="w-44 shrink-0 font-medium max-sm:w-auto max-sm:flex-1">{t}</span>
            <span className="text-muted-foreground max-sm:hidden">{v}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function SoloDueno() {
  return (
    <EmptyState
      icon={Bike}
      title="Entregas la cambia el Dueño o un Administrador"
      description="Tú ves el precio de cada envío al anotar un pedido; Sofi lo cotiza solo."
    />
  )
}
