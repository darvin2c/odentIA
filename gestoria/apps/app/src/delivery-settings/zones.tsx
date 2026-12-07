import {
  Badge,
  Button,
  cn,
  FieldGroup,
  RadioGroup,
  RadioGroupItem,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from "@shared/ui"
import {
  ConfirmDialog,
  clockMinutes,
  FormDrawer,
  RadioChips,
  submitErrorMessage,
  submitForm,
  TimeSelect,
  useAppForm,
  useFormSubmitError,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  AlertTriangle,
  Bike,
  Check,
  Clock,
  Crosshair,
  Info,
  Map as MapIcon,
  MapPin,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { z } from "zod"
import { MoneyInput } from "../fields"
import { ApiError, api } from "../lib/api"
import { onDeliverySummaryLine } from "../lib/payment-methods"
import {
  type DeliveryMethod,
  type DeliveryZone,
  money,
  moneyInput,
  readMoney,
  type ZoneLead,
} from "../lib/store"
import {
  byKm,
  type DeliverySetup,
  type LngLat,
  leadText,
  rangeText,
  WEEKDAYS,
  zoneOfDistrict,
} from "../lib/zones"
import { useStoreContext } from "../stores"
import {
  backgroundLoader,
  type DistrictCollection,
  type DistrictFeature,
  drawnProvinces,
  PATHS,
  type Proposal,
  useRefresh,
  useSettled,
  useShapes,
  useZoneChange,
} from "./data"
import type { Ring } from "./map"
import { DeliveryMap, DistrictPicker, km1, Names, reduced, Swatch } from "./pieces"

/**
 * Las zonas de Entregas (lienzo «Entregas con un mapa real», tableros 5, 6 y 8): se empieza por el
 * punto de despacho; gestorIA propone cuatro zonas por cercanía y la persona confirma. Cada distrito
 * se elige en el mapa o en la lista: las dos hacen lo mismo, y con el teclado también.
 */

const EMPTY: DistrictCollection = { type: "FeatureCollection", features: [] }
const LIMA: LngLat = [-77.03, -12.06]

function useWide() {
  const q = "(min-width: 1024px)"
  const [wide, setWide] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const m = window.matchMedia(q)
    const f = () => setWide(m.matches)
    m.addEventListener("change", f)
    return () => m.removeEventListener("change", f)
  }, [])
  return wide
}

const box = (p: LngLat, d: number): LngLat[] => [
  [p[0] - d, p[1] - d],
  [p[0] + d, p[1] + d],
]

/** Un distrito grande: partirlo en cerca y lejos llega después (decisión 14). */
export function isLarge(f: DistrictFeature | undefined): boolean {
  if (!f) return false
  let [w, s, e, n] = [180, 90, -180, -90]
  for (const poly of f.geometry.coordinates)
    for (const [x, y] of poly[0] ?? []) {
      w = Math.min(w, x)
      s = Math.min(s, y)
      e = Math.max(e, x)
      n = Math.max(n, y)
    }
  const kx = 111.32 * Math.cos((((s + n) / 2) * Math.PI) / 180)
  return Math.hypot((e - w) * kx, (n - s) * 110.57) > 11
}

/* =================================================================== 1 · el punto */

/**
 * «¿Desde dónde despachas?»: «Usar mi ubicación» (la del navegador), tocar el mapa o elegir el
 * distrito. El distrito del punto lo dice el servidor. Con zonas ya armadas se puede guardar solo
 * el punto, sin cambiar las zonas.
 */
export function Start({
  setup,
  hasZones,
  onProposal,
  onCancel,
}: {
  setup: DeliverySetup
  hasZones: boolean
  onProposal: (point: LngLat, proposal: Proposal) => void
  onCancel?: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  // «Guardar solo el punto» guarda en el servidor; «Proponer mis zonas» sigue al paso 2 sin guardar.
  const intent = useRef<"save" | "propose">("propose")
  const [locating, setLocating] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [wantPeru, setWantPeru] = useState(false)
  const [noMap, setNoMap] = useState(false)
  // Sin mapa, no se pide tocarlo.
  const byHand = noMap ? "elige tu distrito" : "toca el mapa o elige tu distrito"
  const form = useAppForm({
    defaultValues: { point: setup.point as LngLat | null },
    validators: {
      onSubmit: ({ value }) =>
        value.point
          ? undefined
          : {
              fields: {
                point: `Pon el punto donde salen tus pedidos: usa tu ubicación, ${byHand}.`,
              },
            },
    },
    onSubmit: async ({ value }) => {
      const point = value.point
      if (!point) return
      if (intent.current === "save") await saveOnly.mutateAsync(point)
      else if (proposal.data) onProposal(point, proposal.data)
    },
  })
  const pin = useStore(form.store, (state) => state.values.point)
  const setPin = (point: LngLat | null) => form.setFieldValue("point", point)
  const settled = useSettled(pin, 350)
  const [frameAt, setFrameAt] = useState<LngLat | null>(setup.point)
  const error = useFormSubmitError(form)
  const send = (which: "save" | "propose") => {
    intent.current = which
    void submitForm(form, { fieldMap: () => "point" })
  }
  const jump = (point: LngLat) => {
    setPin(point)
    setFrameAt(point)
  }
  // Lo que se revisa es la propuesta del punto que se ve: mientras se acomoda, no se propone.
  const ready = pin !== null && settled !== null && pin[0] === settled[0] && pin[1] === settled[1]
  const proposal = useQuery({
    queryKey: ["entregas-propuesta", store.id, settled],
    enabled: settled !== null,
    placeholderData: (previous) => previous,
    queryFn: () =>
      api<Proposal>(PATHS.proposal(store.id), { method: "POST", body: { point: settled } }),
  })
  const peru = useQuery({
    queryKey: ["geo", "peru"],
    enabled: wantPeru,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: () =>
      api<{
        districts: { code: string; name: string; province: string; capital: LngLat | null }[]
      }>(PATHS.peru()),
  })
  const provinces = drawnProvinces(proposal.data?.city ?? setup.city)
  const shapes = useShapes(provinces, setup.geo.version)
  const saveOnly = useMutation({
    mutationFn: (point: LngLat) =>
      api(PATHS.shipFrom(store.id), { method: "PUT", body: { point } }),
    onSuccess: async () => {
      await refresh()
      toast.success("Punto guardado. Tus zonas no cambian.")
      onCancel?.()
    },
  })
  const locate = () => {
    if (!("geolocation" in navigator)) {
      setProblem(`Este navegador no da tu ubicación: ${byHand}.`)
      return
    }
    setLocating(true)
    setProblem(null)
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false)
        jump([position.coords.longitude, position.coords.latitude])
      },
      (error) => {
        setLocating(false)
        setProblem(
          error.code === error.PERMISSION_DENIED
            ? `No diste permiso para ver tu ubicación: ${byHand}.`
            : `No pudimos saber dónde estás: ${byHand}.`,
        )
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    )
  }
  const home = settled && pin ? proposal.data?.home : null
  const items = (peru.data?.districts ?? [])
    .filter((d) => d.capital)
    .map((d) => ({ code: d.code, name: d.name, note: d.province }))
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
      {setup.point && !setup.pointConfirmed ? (
        <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          Tu punto está en la plaza de {setup.home?.name ?? "tu distrito"}, por confirmar. Muévelo
          adonde salen tus pedidos.
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button size="lg" className="min-h-11" disabled={locating} onClick={locate}>
          <Crosshair aria-hidden />
          {locating ? "Buscando dónde estás…" : "Usar mi ubicación"}
        </Button>
        <DistrictPicker
          items={items}
          label="O elige tu distrito"
          placeholder="Escribe tu distrito"
          onOpen={() => setWantPeru(true)}
          onPick={(code) => {
            const found = peru.data?.districts.find((d) => d.code === code)
            if (found?.capital) jump(found.capital)
          }}
        />
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      ) : null}
      <form.AppField name="point">
        {(field) => (
          <field.Group legend={<span className="sr-only">Punto de despacho</span>}>
            {() => (
              <>
                <DeliveryMap
                  districts={shapes.data ?? EMPTY}
                  loadBackground={backgroundLoader(provinces, setup.geo.version)}
                  colors={{}}
                  pin={pin}
                  onPin={setPin}
                  label="Mapa para poner tu punto de despacho"
                  gestures="cooperative"
                  frame={frameAt ? box(frameAt, 0.03) : box(LIMA, 0.12)}
                  className="h-72 sm:h-96 lg:h-[28rem]"
                  without="Elige tu distrito en el buscador o usa tu ubicación."
                  onUnavailable={() => setNoMap(true)}
                >
                  {!pin ? (
                    <p className="pointer-events-none absolute inset-x-0 top-3 z-10 mx-auto w-fit max-w-[90%] rounded-full bg-background/95 px-3 py-1.5 text-center text-sm shadow">
                      Toca el mapa donde salen tus pedidos
                    </p>
                  ) : null}
                </DeliveryMap>
              </>
            )}
          </field.Group>
        )}
      </form.AppField>
      <p className="min-h-5 text-sm" aria-live="polite">
        {pin ? (
          <>
            <MapPin aria-hidden className="mr-1 inline size-4 text-primary" />
            {home ? (
              <>
                Tu punto está en <strong>{home.name}</strong>.{" "}
              </>
            ) : proposal.data?.rings ? (
              "En tu ciudad no tenemos los distritos: tus zonas serán por distancia. "
            ) : proposal.data ? (
              "Tu punto no cae en un distrito (¿quedó en el mar o en el límite?). "
            ) : null}
            {noMap
              ? "Si no es exacto, usa tu ubicación estando donde despachas."
              : "Arrástralo o toca el mapa si no es exacto."}
          </>
        ) : (
          <span className="text-muted-foreground">
            Todavía no pusiste tu punto: sin él, gestorIA no sabe qué te queda cerca.
          </span>
        )}
      </p>
      {proposal.isError ? (
        <p role="alert" className="text-sm text-danger">
          No pudimos armar la propuesta: {submitErrorMessage(proposal.error)}. Mueve el punto para
          probar otra vez.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {onCancel ? (
          <Button variant="ghost" className="min-h-11" onClick={onCancel}>
            Cancelar
          </Button>
        ) : null}
        {hasZones ? (
          <Button
            variant="outline"
            className="min-h-11"
            disabled={saveOnly.isPending}
            onClick={() => send("save")}
          >
            Guardar solo el punto
          </Button>
        ) : null}
        <Button
          size="lg"
          className="min-h-11"
          // Con el punto puesto, espera a que llegue la propuesta de ese punto; sin él, dice qué falta.
          disabled={pin !== null && (!ready || !proposal.data || proposal.isFetching)}
          onClick={() => send("propose")}
        >
          <Sparkles aria-hidden />
          Proponer mis zonas
        </Button>
      </div>
    </section>
  )
}

/* =================================================================== 2 · la propuesta */

/** Los distritos de cada zona propuesta, pintados por su orden. */
function proposalColors(proposal: Proposal, upTo = Number.POSITIVE_INFINITY) {
  const out: Record<string, number | null> = {}
  proposal.zones.forEach((zone, i) => {
    if (i < upTo) for (const code of zone.districts) out[code] = i
  })
  if (upTo >= proposal.zones.length) for (const d of proposal.outside) out[d.code] = null
  return out
}

export function ProposalStep({
  setup,
  point,
  proposal,
  replacing,
  onBack,
  onDone,
}: {
  setup: DeliverySetup
  point: LngLat
  proposal: Proposal
  /** Ya tenía zonas: al confirmar, cambian por estas. */
  replacing: boolean
  onBack: () => void
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  const rings = proposal.rings
  const [painted, setPainted] = useState(() => (reduced() ? 9 : 0))
  useEffect(() => {
    if (painted > proposal.zones.length) return
    const t = window.setTimeout(() => setPainted((n) => n + 1), painted === 0 ? 350 : 420)
    return () => window.clearTimeout(t)
  }, [painted, proposal.zones.length])
  const provinces = drawnProvinces(proposal.city)
  const shapes = useShapes(provinces, setup.geo.version)
  const names = useMemo(
    () => new Map((shapes.data?.features ?? []).map((f) => [f.properties.u, f.properties.n])),
    [shapes.data],
  )
  const capitals = useMemo(
    () => new Map((shapes.data?.features ?? []).map((f) => [f.properties.u, f.properties.k])),
    [shapes.data],
  )
  const form = useAppForm({
    defaultValues: {
      prices: proposal.zones.map((z) => moneyInput(z.priceCents, store.currency)),
    },
    validators: {
      onSubmit: z.object({ prices: z.array(z.string()) }).superRefine((v, ctx) => {
        v.prices.forEach((price, i) => {
          if (readMoney(price, store.currency) === null)
            ctx.addIssue({
              code: "custom",
              path: [`prices[${i}]`],
              message: "Escribe el precio, como 8 o 12.50",
            })
        })
      }),
    },
    onSubmit: async ({ value }) => {
      await api(PATHS.confirm(store.id), {
        method: "POST",
        body: { point, prices: value.prices.map((p) => readMoney(p, store.currency) ?? 0) },
      })
      await refresh()
      toast.success("Listo: Sofi ya cotiza el envío con tus zonas.")
      onDone()
    },
  })
  const surface = useFormSurface(form)
  const ringList: Ring[] | null = rings
    ? proposal.zones.slice(0, painted).map((z, i) => ({ km: z.maxKm, index: i, name: z.name }))
    : null
  const firstThree = proposal.zones.slice(0, 3).flatMap((z) => z.districts)
  const frame: LngLat[] = rings
    ? box(point, (proposal.zones.at(-1)?.maxKm ?? 10) / 108)
    : [point, ...firstThree.flatMap((code) => (capitals.has(code) ? [capitals.get(code)!] : []))]
  return (
    <div className="@container">
      <form
        noValidate
        onSubmit={surface.onSubmit}
        className="grid gap-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] @3xl:items-start"
      >
        <div className="@3xl:order-2">
          <DeliveryMap
            districts={shapes.data ?? EMPTY}
            loadBackground={backgroundLoader(provinces, setup.geo.version)}
            colors={rings ? {} : proposalColors(proposal, painted)}
            pin={point}
            rings={ringList}
            label="Mapa de las zonas que propone gestorIA desde tu punto"
            frame={frame}
            gestures="cooperative"
            className="h-72 sm:h-96 @3xl:sticky @3xl:top-4 @3xl:h-[calc(100dvh-8rem)] @3xl:min-h-[28rem]"
          />
        </div>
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
              {rings
                ? "En tu ciudad no tenemos los distritos: tus zonas son por distancia desde tu tienda. Cambia los precios si no te cuadran."
                : "Por la distancia de tu tienda a la plaza de cada distrito. Cambia los precios si no te cuadran."}
            </p>
          </div>
          <ol className="flex flex-col gap-2">
            {proposal.zones.map((zone, i) => (
              <li
                key={zone.name}
                className={cn(
                  "flex flex-col gap-2 rounded-xl border p-3 transition-[opacity,translate] duration-500",
                  i < painted ? "opacity-100" : "translate-y-1 opacity-0",
                )}
              >
                <div className="flex items-start gap-3">
                  <Swatch index={i} className="mt-1" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium">
                      {zone.name}{" "}
                      <span className="font-normal text-muted-foreground">
                        ·{" "}
                        {rings
                          ? `hasta ${zone.maxKm} km`
                          : `${zone.districts.length} ${zone.districts.length === 1 ? "distrito" : "distritos"}`}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {leadText(zone)}
                      {zone.slots.length
                        ? ` · ${zone.slots.map((s) => rangeText(s.start, s.end)).join(" o ")}`
                        : ""}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {zone.payOnDelivery ? "Pago al recibir" : "Paga antes"} ·{" "}
                      {zone.freeShipping ? "cuenta para el envío gratis" : "sin envío gratis"}
                    </span>
                  </div>
                  <form.AppField name={`prices[${i}]`}>
                    {(field) => (
                      <field.Control
                        label={`Precio de ${zone.name}`}
                        className="w-28 [&_label]:sr-only"
                      >
                        {(control) => (
                          <MoneyInput
                            control={control}
                            currency={store.currency}
                            value={field.state.value}
                            onChange={field.handleChange}
                            className="[&_input]:h-11"
                          />
                        )}
                      </field.Control>
                    )}
                  </form.AppField>
                </div>
                {rings ? null : (
                  <Names names={zone.districts.map((code) => names.get(code) ?? code)} />
                )}
              </li>
            ))}
          </ol>
          {rings ? null : (
            <div
              className={cn(
                "flex items-start gap-3 rounded-xl border border-dashed p-3 transition-opacity duration-500",
                painted > proposal.zones.length ? "opacity-100" : "opacity-0",
              )}
            >
              <Swatch index={null} className="mt-1" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="font-medium">
                  No entrego ahí{" "}
                  <span className="font-normal text-muted-foreground">
                    · {proposal.outside.length} distritos, a más de {proposal.zones.at(-1)?.maxKm}{" "}
                    km
                  </span>
                </span>
                <Names names={proposal.outside.map((d) => d.name)} />
                <span className="text-xs text-muted-foreground">
                  Ahí Sofi ofrece el recojo o la agencia. Puedes cambiarlo después.
                </span>
              </div>
            </div>
          )}
          <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            Son precios de partida, no un tarifario: no hay uno oficial. El pago al recibir y el
            envío gratis de cada zona se cambian después en «Reglas»
            {proposal.addsSlots.length
              ? `; las franjas ${proposal.addsSlots.map((s) => rangeText(s.start, s.end)).join(" y ")} se suman a tu tienda`
              : ""}
            .{" "}
            {rings
              ? "Después cambias los km de cada zona en su cajón."
              : "Después mueves cualquier distrito de zona tocándolo en el mapa o en la lista."}
          </p>
          {replacing ? (
            <p className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
              <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
              Al confirmar, tus zonas de hoy cambian por estas. Los pedidos que ya tienen su zona no
              cambian.
            </p>
          ) : null}
          {surface.error ? (
            <p role="alert" className="text-sm text-danger">
              {surface.error}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
            <Button type="button" variant="ghost" className="min-h-11" onClick={onBack}>
              Mover mi punto
            </Button>
            <Button type="submit" size="lg" className="min-h-11" disabled={surface.isSubmitting}>
              <Check aria-hidden />
              Confirmar mis zonas
            </Button>
          </div>
        </section>
      </form>
    </div>
  )
}

/* =================================================================== 3 · las zonas */

export type MapView = "price" | "pay" | "free"

/** UBIGEO → la zona de cada distrito de la ciudad; los que no están, «No entrego ahí». */
function zoneColors(fleet: DeliveryMethod, setup: DeliverySetup): Record<string, number | null> {
  const of = zoneOfDistrict(fleet.zones)
  const out: Record<string, number | null> = {}
  for (const d of setup.districts) out[d.code] = of.get(d.code) ?? null
  return out
}

/** El mismo mapa, visto por pago al recibir o por envío gratis: sí (añil) o no (ámbar). */
function viewColors(fleet: DeliveryMethod, setup: DeliverySetup, view: MapView) {
  const base = zoneColors(fleet, setup)
  if (view === "price") return base
  const out: Record<string, number | null> = {}
  for (const [code, index] of Object.entries(base)) {
    const zone = index === null ? null : fleet.zones[index]
    if (!zone) out[code] = null
    else
      out[code] = (
        view === "pay"
          ? setup.onDelivery.enabled && zone.payOnDelivery
          : fleet.freeFromCents !== null && zone.freeShipping
      )
        ? 0
        : 3
  }
  return out
}

function ViewPicker({
  view,
  onChange,
  className,
}: {
  view: MapView
  onChange: (v: MapView) => void
  className?: string
}) {
  const id = useId()
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", className)}>
      <span id={id} className="text-sm font-medium">
        Ver en el mapa
      </span>
      <RadioChips
        className="[&_label]:min-h-11"
        aria-labelledby={id}
        value={view}
        options={[
          { value: "price", label: "Precio" },
          { value: "pay", label: "Pago al recibir" },
          { value: "free", label: "Envío gratis" },
        ]}
        onChange={(v) => onChange(v as MapView)}
      />
    </div>
  )
}

export type Opened =
  | { kind: "district"; code: string }
  | { kind: "zone"; name: string }
  | { kind: "new" }
  | null

export function Zones({
  setup,
  fleet,
  canEdit,
  opened,
  onOpen,
  probe,
  onMovePoint,
  children,
}: {
  setup: DeliverySetup
  fleet: DeliveryMethod
  canEdit: boolean
  opened: Opened
  onOpen: (o: Opened) => void
  /** El punto de «Probar una dirección», para verlo en el mapa. */
  probe: { point: LngLat; district: string | null } | null
  onMovePoint: () => void
  /** Lo que va debajo de la lista: probar una dirección y lo que dice Sofi. */
  children?: React.ReactNode
}) {
  const { store } = useStoreContext()
  const wide = useWide()
  const [fullscreen, setFullscreen] = useState(false)
  const [tab, setTab] = useState("zonas")
  const [view, setView] = useState<MapView>("price")
  const [noMap, setNoMap] = useState(false)
  const rings = byKm(fleet.zones)
  const provinces = drawnProvinces(setup.city)
  const shapes = useShapes(provinces, setup.geo.version)
  const features = shapes.data?.features ?? []
  const byCode = useMemo(() => new Map(features.map((f) => [f.properties.u, f])), [features])
  const colors = useMemo(
    () => (rings ? {} : viewColors(fleet, setup, view)),
    [fleet, setup, view, rings],
  )
  const kmOf = (code: string) => setup.districts.find((d) => d.code === code)?.km ?? 0
  const of = zoneOfDistrict(fleet.zones)
  const describe = (code: string) => {
    const index = of.get(code)
    const zone = index === undefined ? null : fleet.zones[index]
    const name = byCode.get(code)?.properties.n ?? code
    const extra = !zone
      ? ""
      : view === "pay"
        ? !setup.onDelivery.enabled
          ? ", pago al recibir apagado en Cobros"
          : zone.payOnDelivery
            ? ", pago al recibir"
            : ", paga antes"
        : view === "free"
          ? fleet.freeFromCents !== null && zone.freeShipping
            ? ", envío gratis"
            : ", sin envío gratis"
          : ""
    return `${name}: ${zone ? `${zone.name}, ${money(zone.priceCents, store.currency)}${extra}` : "no entregas ahí"}`
  }
  const selected = rings
    ? null
    : opened?.kind === "district"
      ? opened.code
      : (probe?.district ?? null)
  const ringList: Ring[] | null = rings
    ? fleet.zones.map((z, i) => ({ km: z.maxKm ?? 0, index: i, name: z.name }))
    : null
  const pin = setup.point
  // Se encuadra al abrir (con el punto y las tres primeras zonas), no cada vez que se mueve un
  // distrito: quien acercó el mapa no lo pierde.
  // biome-ignore lint/correctness/useExhaustiveDependencies: el encuadre no sigue a las zonas
  const frame: LngLat[] | null = useMemo(() => {
    if (!pin) return null
    if (rings) return box(pin, (fleet.zones.at(-1)?.maxKm ?? 10) / 108)
    const near = fleet.zones.slice(0, 3).flatMap((z) => z.districts)
    return [pin, ...near.flatMap((c) => (byCode.get(c) ? [byCode.get(c)!.properties.k] : []))]
  }, [pin?.[0], pin?.[1], rings, byCode])
  const dialog = useRef<HTMLDivElement>(null)
  // El mapa a pantalla completa es un diálogo: Escape lo cierra y Tab no sale de él.
  const keepFocus = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation()
      setFullscreen(false)
      return
    }
    if (e.key !== "Tab" || !dialog.current) return
    const focusable = [
      ...dialog.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])',
      ),
    ]
    const first = focusable[0]
    const last = focusable.at(-1)
    if (!first || !last) return
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }
  const mapProps = {
    districts: shapes.data ?? EMPTY,
    loadBackground: backgroundLoader(provinces, setup.geo.version),
    colors,
    pin,
    selected,
    probe: probe?.point ?? null,
    rings: ringList,
    onDistrict:
      rings || !canEdit ? undefined : (code: string) => onOpen({ kind: "district", code }),
    describe,
    label: `Mapa de tus zonas de entrega${setup.home ? `. Despachas desde ${setup.home.name}` : ""}`,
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
                  {fleet.name}
                  {fleet.isActive ? null : <Badge variant="secondary">Apagado</Badge>}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {setup.home ? `Despachas desde ${setup.home.name}. ` : null}
                  {rings
                    ? "En tu ciudad no tenemos los distritos: tus zonas son por distancia."
                    : "Un distrito está en una sola zona."}
                </p>
              </div>
              {canEdit ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11 shrink-0"
                  onClick={onMovePoint}
                >
                  <MapPin aria-hidden />
                  Mover mi punto
                </Button>
              ) : null}
            </div>
            {rings ? (
              <ZoneList
                fleet={fleet}
                canEdit={canEdit}
                onZone={(name) => onOpen({ kind: "zone", name })}
                rings
              />
            ) : (
              <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
                <TabsList className="h-12! w-full sm:w-fit">
                  <TabsTrigger value="zonas" className="min-h-11 flex-1 sm:flex-none">
                    Zonas
                  </TabsTrigger>
                  <TabsTrigger value="distritos" className="min-h-11 flex-1 sm:flex-none">
                    Distritos
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="zonas" className="pt-3">
                  <ZoneList
                    fleet={fleet}
                    canEdit={canEdit}
                    outside={setup.districts.filter((d) => !of.has(d.code)).length}
                    districtsAvailable={setup.districts.length > 0}
                    onZone={(name) => onOpen({ kind: "zone", name })}
                    onOutside={() => {
                      if (setup.districts.length) setTab("distritos")
                    }}
                  />
                </TabsContent>
                <TabsContent value="distritos" className="pt-3">
                  <DistrictList
                    setup={setup}
                    fleet={fleet}
                    byCode={byCode}
                    canEdit={canEdit}
                    onDistrict={(code) => onOpen({ kind: "district", code })}
                  />
                </TabsContent>
              </Tabs>
            )}
            {setup.onDelivery.enabled &&
            fleet.zones.some((z) => z.payOnDelivery) &&
            !setup.onDelivery.hasDoorMethod ? (
              <p
                role="status"
                className="flex flex-wrap items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-soft-foreground"
              >
                <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    En la puerta no hay con qué cobrar: enciende efectivo o tu POS en Cobros.
                  </span>
                  {canEdit ? (
                    <Link
                      to="/s/$storeId/settings/payment-methods"
                      params={{ storeId: store.id }}
                      className="font-medium underline underline-offset-2"
                    >
                      Ir a Cobros
                    </Link>
                  ) : null}
                </span>
              </p>
            ) : null}
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  onClick={() => onOpen({ kind: "new" })}
                >
                  <Plus aria-hidden />
                  Agregar zona
                </Button>
                <FleetSwitch fleet={fleet} />
              </div>
            ) : null}
          </section>
          {wide ? null : (
            <Button
              size="lg"
              variant="outline"
              className="sticky bottom-3 z-20 min-h-12 self-center rounded-full bg-background shadow-lg"
              onClick={() => setFullscreen(true)}
            >
              <MapIcon aria-hidden />
              Ver en el mapa
            </Button>
          )}
          {children}
        </div>

        {wide ? (
          // Con el cajón abierto al lado, la página se angosta: el mapa pasa arriba y sigue a la vista.
          <div className="flex flex-col gap-2 @max-3xl:sticky @max-3xl:top-0 @max-3xl:z-20 @max-3xl:order-1 @max-3xl:bg-background @3xl:sticky @3xl:top-4">
            {rings || noMap ? null : <ViewPicker view={view} onChange={setView} />}
            <DeliveryMap
              {...mapProps}
              onUnavailable={() => setNoMap(true)}
              frame={frame}
              className={cn(
                "h-[42dvh] min-h-64 @3xl:min-h-[30rem]",
                rings ? "@3xl:h-[calc(100dvh-8rem)]" : "@3xl:h-[calc(100dvh-12rem)]",
              )}
            >
              <Legend fleet={fleet} setup={setup} view={rings ? "price" : view} />
            </DeliveryMap>
          </div>
        ) : null}

        {!wide && fullscreen ? (
          <div
            ref={dialog}
            role="dialog"
            aria-modal="true"
            aria-label="Tus zonas en el mapa"
            onKeyDown={keepFocus}
            className="fixed inset-0 z-40 flex flex-col bg-background duration-300 animate-in fade-in zoom-in-95 motion-reduce:animate-none"
          >
            <div className="flex items-center gap-2 border-b px-2 py-1.5">
              <Button
                variant="ghost"
                size="icon"
                className="size-11"
                aria-label="Cerrar el mapa"
                autoFocus
                onClick={() => setFullscreen(false)}
              >
                <X aria-hidden />
              </Button>
              <div className="flex min-w-0 flex-col">
                <span className="font-medium">Tus zonas</span>
                <span className="truncate text-xs text-muted-foreground">
                  {rings
                    ? "Por distancia desde tu tienda"
                    : canEdit && !noMap
                      ? "Toca un distrito para cambiar su zona"
                      : "Cada distrito con su zona"}
                </span>
              </div>
            </div>
            {rings || noMap ? null : (
              <ViewPicker view={view} onChange={setView} className="border-b px-2 py-1.5" />
            )}
            <DeliveryMap
              {...mapProps}
              onUnavailable={() => setNoMap(true)}
              fallback={
                <ZoneList
                  fleet={fleet}
                  canEdit={canEdit}
                  rings={rings}
                  onZone={(name) => {
                    setFullscreen(false)
                    onOpen({ kind: "zone", name })
                  }}
                />
              }
              frame={probe ? null : frame}
              gestures="free"
              className="min-h-0 flex-1 rounded-none border-0"
            >
              <Legend fleet={fleet} setup={setup} view={rings ? "price" : view} />
            </DeliveryMap>
          </div>
        ) : null}

        {opened?.kind === "district" ? (
          <DistrictDrawer
            key={opened.code}
            fleet={fleet}
            code={opened.code}
            feature={byCode.get(opened.code)}
            km={kmOf(opened.code)}
            onClose={() => onOpen(null)}
          />
        ) : null}
        {opened?.kind === "zone" || opened?.kind === "new" ? (
          <ZoneDrawer
            key={opened.kind === "zone" ? opened.name : "nueva"}
            setup={setup}
            fleet={fleet}
            name={opened.kind === "zone" ? opened.name : null}
            names={byCode}
            onClose={() => onOpen(null)}
          />
        ) : null}
      </div>
    </div>
  )
}

/**
 * Encender o apagar el reparto: cambia lo que Sofi ofrece, así que se confirma (decisión 17),
 * nunca en un toque.
 */
function FleetSwitch({ fleet }: { fleet: DeliveryMethod }) {
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  const [asking, setAsking] = useState(false)
  const toggle = useMutation({
    mutationFn: () =>
      api(PATHS.method(store.id, fleet.id), {
        method: "PATCH",
        body: { isActive: !fleet.isActive },
      }),
    onSuccess: async () => {
      await refresh()
      toast.success(
        fleet.isActive
          ? `${fleet.name}: apagado, Sofi ya no lo ofrece`
          : `${fleet.name}: encendido, Sofi vuelve a cotizarlo`,
      )
      setAsking(false)
    },
  })
  return (
    <>
      <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setAsking(true)}>
        {fleet.isActive ? "Apagar el reparto" : "Encender el reparto"}
      </Button>
      <ConfirmDialog
        open={asking}
        title={fleet.isActive ? `¿Apagar «${fleet.name}»?` : `¿Encender «${fleet.name}»?`}
        description={
          fleet.isActive
            ? "Sofi deja de ofrecer el reparto y ofrece el recojo o la agencia, si están. Tus zonas se guardan."
            : "Sofi vuelve a cotizar el envío con tus zonas."
        }
        confirmLabel={fleet.isActive ? "Apagar" : "Encender"}
        pending={toggle.isPending}
        error={toggle.isError ? submitErrorMessage(toggle.error) : null}
        onConfirm={() => toggle.mutate()}
        onClose={() => setAsking(false)}
      />
    </>
  )
}

function Legend({
  fleet,
  setup,
  view,
}: {
  fleet: DeliveryMethod
  setup: DeliverySetup
  view: MapView
}) {
  const { store } = useStoreContext()
  const rings = byKm(fleet.zones)
  const chip = "flex items-center gap-1.5 rounded-full bg-background/95 px-2 py-1 text-xs shadow-sm"
  if (view !== "price") {
    const free = view === "free"
    const yes = free
      ? fleet.freeFromCents === null
        ? null
        : `Envío gratis desde ${money(fleet.freeFromCents, store.currency)}`
      : setup.onDelivery.enabled
        ? onDeliverySummaryLine(setup.onDelivery, store.currency)
        : null
    return (
      <ul
        aria-label="Leyenda"
        className="pointer-events-none absolute top-2 left-2 z-10 flex max-w-[calc(100%-1rem)] flex-wrap gap-1"
      >
        {yes ? (
          <li className={chip}>
            <Swatch index={0} />
            {yes}
          </li>
        ) : null}
        <li className={chip}>
          <Swatch index={3} />
          {free
            ? yes
              ? "No vale: se cobra el envío"
              : "Sin envío gratis"
            : setup.onDelivery.enabled
              ? "Paga antes"
              : "Pago al recibir: apagado en Cobros"}
        </li>
        <li className={chip}>
          <Swatch index={null} />
          No entrego ahí
        </li>
      </ul>
    )
  }
  return (
    <ul
      aria-label="Zonas"
      className="pointer-events-none absolute top-2 left-2 z-10 flex max-w-[calc(100%-1rem)] flex-wrap gap-1"
    >
      {fleet.zones.map((z, i) => (
        <li key={z.name} className={chip}>
          <Swatch index={i} />
          {z.name} · {money(z.priceCents, store.currency)}
        </li>
      ))}
      {rings ? null : (
        <li className={chip}>
          <Swatch index={null} />
          No entrego ahí
        </li>
      )}
    </ul>
  )
}

function ZoneList({
  fleet,
  canEdit,
  onZone,
  onOutside,
  outside = 0,
  districtsAvailable = true,
  rings = false,
}: {
  fleet: DeliveryMethod
  canEdit: boolean
  onZone: (name: string) => void
  onOutside?: () => void
  outside?: number
  districtsAvailable?: boolean
  rings?: boolean
}) {
  const { store } = useStoreContext()
  const row =
    "flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
  return (
    <ul className="flex flex-col divide-y rounded-xl border" aria-label="Zonas">
      {fleet.zones.map((z, i) => {
        const body = (
          <>
            <Swatch index={i} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">{z.name}</span>
              <span className="text-xs text-muted-foreground">
                {rings
                  ? `${i === 0 ? "Hasta" : `De ${fleet.zones[i - 1]?.maxKm ?? 0} a`} ${z.maxKm ?? 0} km`
                  : `${z.districts.length} ${z.districts.length === 1 ? "distrito" : "distritos"}`}{" "}
                · {leadText(z)}
              </span>
            </span>
            <span className="font-semibold tabular-nums">
              {money(z.priceCents, store.currency)}
            </span>
          </>
        )
        return (
          <li key={z.name}>
            {canEdit ? (
              <button type="button" onClick={() => onZone(z.name)} className={row}>
                {body}
                <Pencil aria-hidden className="size-4 text-muted-foreground" />
                <span className="sr-only">Editar {z.name}</span>
              </button>
            ) : (
              <div className={row}>{body}</div>
            )}
          </li>
        )
      })}
      {rings ? (
        <li className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm text-muted-foreground">
          <Swatch index={null} />
          Más de {fleet.zones.at(-1)?.maxKm ?? 0} km: no entregas. Sofi ofrece el recojo o la
          agencia.
        </li>
      ) : (
        <li>
          <button
            type="button"
            onClick={onOutside}
            disabled={!districtsAvailable}
            className={cn(row, "min-h-12 text-sm", !districtsAvailable && "cursor-default")}
          >
            <Swatch index={null} />
            <span className="flex-1">
              {districtsAvailable
                ? `No entrego ahí · ${outside} ${outside === 1 ? "distrito" : "distritos"}`
                : "No entrego ahí"}
              <span className="block text-xs text-muted-foreground">
                {districtsAvailable
                  ? "Sofi ofrece el recojo o la agencia."
                  : "No se pudo cargar la lista de distritos. Puedes seguir con tus zonas."}
              </span>
            </span>
          </button>
        </li>
      )}
    </ul>
  )
}

function DistrictList({
  setup,
  fleet,
  byCode,
  canEdit,
  onDistrict,
}: {
  setup: DeliverySetup
  fleet: DeliveryMethod
  byCode: Map<string, DistrictFeature>
  canEdit: boolean
  onDistrict: (code: string) => void
}) {
  const { store } = useStoreContext()
  const of = zoneOfDistrict(fleet.zones)
  const groups = [
    ...fleet.zones.map((z, i) => ({ key: z.name, name: z.name, index: i as number | null })),
    { key: "", name: "No entrego ahí", index: null },
  ]
  const zoneName = (code: string) => {
    const i = of.get(code)
    return i === undefined ? null : (fleet.zones[i] ?? null)
  }
  return (
    <div className="flex flex-col gap-3">
      <DistrictPicker
        items={setup.districts.map((d) => {
          const zone = zoneName(d.code)
          return {
            code: d.code,
            name: d.name,
            note: zone
              ? `${zone.name} · ${money(zone.priceCents, store.currency)}`
              : "No entrego ahí",
          }
        })}
        label="Buscar un distrito"
        placeholder="Buscar un distrito"
        onPick={onDistrict}
      />
      {groups.map((g) => {
        const list = setup.districts.filter((d) => (zoneName(d.code)?.name ?? "") === g.key)
        if (!list.length) return null
        return (
          <section key={g.key || "fuera"} aria-label={g.name} className="flex flex-col">
            <h3 className="flex items-center gap-2 px-1 pb-1 text-xs font-semibold text-muted-foreground uppercase">
              <Swatch index={g.index} />
              {g.name} · {list.length}
            </h3>
            <ul className="flex flex-col divide-y rounded-xl border">
              {list.map((d) => {
                const body = (
                  <>
                    <span className="flex-1">{d.name}</span>
                    {isLarge(byCode.get(d.code)) ? <Badge variant="outline">grande</Badge> : null}
                    <span className="text-xs text-muted-foreground tabular-nums">{km1(d.km)}</span>
                  </>
                )
                const row =
                  "flex min-h-11 w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/40 focus-visible:outline-none"
                return (
                  <li key={d.code}>
                    {canEdit ? (
                      <button type="button" onClick={() => onDistrict(d.code)} className={row}>
                        {body}
                      </button>
                    ) : (
                      <div className={row}>{body}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

/* =================================================================== el distrito */

const isStale = (error: unknown) => error instanceof ApiError && error.code === "STALE"
const STALE_SEEN =
  "Esto cambió en otra pestaña o lo cambió otra persona: ya ves lo último. Vuelve a hacer tu cambio."

/**
 * Un distrito en su cajón: elegir su zona o «No entrego ahí». El botón dice lo que hará («Pasar a
 * Media · S/ 12») y el aviso trae «Deshacer». Va sobre lo guardado ahora: no pisa otra pestaña.
 */
function DistrictDrawer({
  fleet,
  code,
  feature,
  km,
  onClose,
}: {
  fleet: DeliveryMethod
  code: string
  feature: DistrictFeature | undefined
  km: number
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  const change = useZoneChange(store.id, fleet.id)
  const before = fleet.zones.find((z) => z.districts.includes(code))?.name ?? null
  const name = feature?.properties.n ?? code
  const move = (from: string | null, to: string | null) =>
    change.mutateAsync({ op: "district", district: code, from, to })
  const form = useAppForm({
    defaultValues: { zone: before ?? "" },
    validators: {
      // Sin cambiar de zona no hay nada que mover: se dice en la elección, sin apagar el botón.
      onSubmit: ({ value }) =>
        value.zone === (before ?? "")
          ? { fields: { zone: "Elige otra zona: esa es la de ahora." } }
          : undefined,
    },
    onSubmit: async ({ value }) => {
      const target = fleet.zones.find((z) => z.name === value.zone) ?? null
      const to = target?.name ?? null
      try {
        await move(before, to)
      } catch (e) {
        if (!isStale(e)) throw e
        await refresh()
        throw new Error(STALE_SEEN)
      }
      await refresh()
      toast.success(
        target
          ? `${name}: ahora ${target.name}, ${money(target.priceCents, store.currency)}. Sofi ya lo cotiza así.`
          : `${name}: ya no entregas ahí. Sofi ofrece el recojo o la agencia.`,
        {
          action: {
            label: "Deshacer",
            onClick: () =>
              void move(to, before)
                .then(refresh)
                .catch((e) => toast.error(isStale(e) ? STALE_SEEN : submitErrorMessage(e))),
          },
        },
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const zone = useStore(form.store, (state) => state.values.zone)
  const target = fleet.zones.find((z) => z.name === zone) ?? null
  const changes = zone !== (before ?? "")
  return (
    <FormDrawer
      {...surface}
      open
      onClose={onClose}
      title={name}
      description={`A ${km1(km)} de tu tienda. Elige su zona: el precio y el día salen de ella.`}
      submitLabel={
        !changes
          ? "Elige otra zona"
          : target
            ? `Pasar a ${target.name} · ${money(target.priceCents, store.currency)}`
            : "No entregar ahí"
      }
    >
      <FieldGroup className="gap-4">
        {isLarge(feature) ? (
          <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            {name} es grande: una parte queda cerca y otra lejos. Partirlo llega después; por ahora
            va entero a una zona.
          </p>
        ) : null}
        <form.AppField name="zone">
          {(field) => (
            <field.Group legend={`Zona de ${name}`}>
              {(control) => (
                <RadioGroup
                  value={field.state.value}
                  onValueChange={(v) => {
                    field.handleChange(String(v))
                    field.handleBlur()
                  }}
                  aria-label={`Zona de ${name}`}
                  aria-invalid={control.invalid || undefined}
                  aria-describedby={control.describedBy}
                >
                  {[...fleet.zones, null].map((z, i) => {
                    const value = z?.name ?? ""
                    return (
                      // biome-ignore lint/a11y/noLabelWithoutControl: el control de la fila es su RadioGroupItem
                      <label
                        key={value || "fuera"}
                        className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition-colors has-data-checked:border-primary has-data-checked:bg-primary/5"
                      >
                        <RadioGroupItem value={value} />
                        <Swatch index={z ? i : null} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="font-medium">
                            {z ? z.name : "No entrego ahí"}
                            {value === (before ?? "") ? (
                              <span className="font-normal text-muted-foreground"> · ahora</span>
                            ) : null}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {z ? leadText(z) : "Sofi ofrece el recojo o la agencia"}
                          </span>
                        </span>
                        {z ? (
                          <span className="font-semibold tabular-nums">
                            {money(z.priceCents, store.currency)}
                          </span>
                        ) : null}
                      </label>
                    )
                  })}
                </RadioGroup>
              )}
            </field.Group>
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/* =================================================================== la zona */

const LEAD_OPTIONS: { value: ZoneLead; label: string }[] = [
  { value: "today", label: "Hoy mismo" },
  { value: "tomorrow", label: "Al día siguiente" },
  { value: "days", label: "Días fijos" },
]
const toClock = (m: number | null) =>
  m === null
    ? ""
    : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`

/**
 * Una zona en su cajón: el nombre, el precio, cuándo llega y sus franjas (con anillos, también
 * hasta cuántos km). El pago al recibir y el envío gratis van en «Reglas»; los distritos se mueven
 * desde el mapa o la lista. Guarda solo esta zona, sobre lo que se vio al abrirla.
 */
function ZoneDrawer({
  setup,
  fleet,
  name,
  names,
  onClose,
}: {
  setup: DeliverySetup
  fleet: DeliveryMethod
  name: string | null
  names: Map<string, DistrictFeature>
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  const change = useZoneChange(store.id, fleet.id)
  const index = name === null ? -1 : fleet.zones.findIndex((z) => z.name === name)
  const zone = index < 0 ? null : (fleet.zones[index] ?? null)
  // La zona como estaba al abrir el cajón: si cambia en otra pestaña, guardar no la pisa.
  const [seen] = useState(zone)
  const [asking, setAsking] = useState(false)
  const rings = byKm(fleet.zones)
  const leadId = useId()
  const form = useAppForm({
    defaultValues: {
      name: zone?.name ?? `Zona ${fleet.zones.length + 1}`,
      price: moneyInput(zone?.priceCents ?? null, store.currency),
      maxKm: zone?.maxKm != null ? String(zone.maxKm) : "",
      lead: (zone?.lead ?? "tomorrow") as ZoneLead,
      cutoff: toClock(zone?.cutoff ?? null),
      weekdays: zone?.weekdays ?? ([] as number[]),
      slots: (zone?.slots ?? []).map((s) => `${s.start}-${s.end}`),
    },
    validators: {
      onSubmit: z
        .object({
          name: z.string(),
          price: z.string(),
          maxKm: z.string(),
          lead: z.custom<ZoneLead>(),
          cutoff: z.string(),
          weekdays: z.array(z.number()),
          slots: z.array(z.string()),
        })
        .superRefine((v, ctx) => {
          if (!v.name.trim())
            ctx.addIssue({
              code: "custom",
              path: ["name"],
              message: "Escribe el nombre de la zona",
            })
          else if (
            fleet.zones.some(
              (z, i) => i !== index && z.name.toLowerCase() === v.name.trim().toLowerCase(),
            )
          )
            ctx.addIssue({
              code: "custom",
              path: ["name"],
              message: "Ya hay una zona con ese nombre",
            })
          if (readMoney(v.price, store.currency) === null)
            ctx.addIssue({
              code: "custom",
              path: ["price"],
              message: "Escribe el precio, como 10 o 12.50",
            })
          const km = Number(v.maxKm.replace(",", "."))
          if (rings && !(km > 0 && km <= 200))
            ctx.addIssue({
              code: "custom",
              path: ["maxKm"],
              message: "Escribe hasta cuántos km, como 6",
            })
          if (v.lead === "today" && clockMinutes(v.cutoff) === null)
            ctx.addIssue({
              code: "custom",
              path: ["cutoff"],
              message: "Elige hasta qué hora es hoy",
            })
          if (v.lead === "days" && v.weekdays.length === 0)
            ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Elige qué días vas" })
        }),
    },
    onSubmit: async ({ value }) => {
      const next: DeliveryZone = {
        name: value.name.trim(),
        priceCents: readMoney(value.price, store.currency) ?? 0,
        districts: zone?.districts ?? [],
        lead: value.lead,
        cutoff: value.lead === "today" ? clockMinutes(value.cutoff) : null,
        weekdays: value.lead === "days" ? value.weekdays : [],
        slots: setup.slots
          .filter((s) => value.slots.includes(`${s.start}-${s.end}`))
          .map((s) => ({ start: s.start, end: s.end })),
        payOnDelivery: zone?.payOnDelivery ?? false,
        freeShipping: zone?.freeShipping ?? false,
        ...(rings ? { maxKm: Number(value.maxKm.replace(",", ".")) } : {}),
      }
      let saved: { method: DeliveryMethod }
      try {
        saved = (await change.mutateAsync(
          seen
            ? { op: "zone", before: seen.name, seen, zone: next }
            : { op: "zone", before: null, zone: next },
        )) as { method: DeliveryMethod }
      } catch (e) {
        if (isStale(e)) await refresh()
        throw e
      }
      await refresh()
      // «Deshacer» vuelve la zona a como estaba, sobre lo que quedó guardado.
      const after = saved.method.zones.find((z) => z.name === next.name)
      toast.success(
        zone ? `${next.name} guardada. Sofi ya lo dice así.` : "Zona agregada",
        seen && after
          ? {
              action: {
                label: "Deshacer",
                onClick: () =>
                  void change
                    .mutateAsync({ op: "zone", before: after.name, seen: after, zone: seen })
                    .then(refresh)
                    .catch((e) => toast.error(isStale(e) ? STALE_SEEN : submitErrorMessage(e))),
              },
            }
          : undefined,
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const remove = useMutation({
    mutationFn: () =>
      seen ? change.mutateAsync({ op: "remove", name: seen.name, seen }) : Promise.resolve(null),
    onSuccess: async () => {
      await refresh()
      toast.success(rings ? "Zona quitada" : "Zona quitada: sus distritos quedan sin entrega")
      setAsking(false)
      onClose()
    },
  })
  const districtNames = (zone?.districts ?? []).map((code) => names.get(code)?.properties.n ?? code)
  return (
    <FormDrawer
      {...surface}
      open
      title={zone ? zone.name : "Nueva zona"}
      description={
        zone
          ? "Lo que cuesta, cuándo llega y en qué horario. Sofi lo dice tal cual."
          : "Lo que cuesta, cuándo llega y en qué horario. Empieza sin pago al recibir ni envío gratis: se eligen en «Reglas»."
      }
      onClose={onClose}
      submitLabel="Guardar"
    >
      <FieldGroup className="gap-5">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <form.AppField name="name">
            {(field) => <field.TextField label="Nombre" maxLength={60} />}
          </form.AppField>
          <form.AppField name="price">
            {(field) => (
              <field.Control label="Precio">
                {(control) => (
                  <MoneyInput
                    control={control}
                    currency={store.currency}
                    value={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
        </div>
        {rings ? (
          <form.AppField name="maxKm">
            {(field) => (
              <field.TextField
                label="Hasta cuántos km de tu tienda"
                inputMode="decimal"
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
                  className="[&_label]:min-h-11"
                  id={control.id}
                  aria-labelledby={leadId}
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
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
            lead === "today" ? (
              <form.AppField name="cutoff">
                {(field) => (
                  <field.Control
                    label="Hoy, si pide antes de"
                    description="En la hora de tu tienda. Después, llega al día siguiente."
                    className="max-w-48"
                  >
                    {(control) => (
                      <TimeSelect
                        id={control.id}
                        step={30}
                        value={field.state.value}
                        onChange={(next) => {
                          field.handleChange(next)
                          field.handleBlur()
                        }}
                        invalid={control.invalid}
                        aria-describedby={control.describedBy}
                        className="h-11! w-full"
                      />
                    )}
                  </field.Control>
                )}
              </form.AppField>
            ) : lead === "days" ? (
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
            <field.Group
              legend="Horario de entrega"
              description={
                setup.slots.length
                  ? "Sin ninguna, sale sin franja. Para agregar o quitar franjas, usa «Franjas de entrega»."
                  : "Todavía no hay franjas: agrégalas en «Franjas de entrega»."
              }
            >
              {() => (
                <div className="flex flex-wrap gap-2">
                  {setup.slots.map((s) => {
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
                            on
                              ? field.state.value.filter((x) => x !== k)
                              : [...field.state.value, k],
                          )
                        }
                      >
                        <Clock aria-hidden />
                        {rangeText(s.start, s.end)}
                      </Button>
                    )
                  })}
                </div>
              )}
            </field.Group>
          )}
        </form.AppField>
        {rings || !zone ? null : (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">
              Sus {districtNames.length} {districtNames.length === 1 ? "distrito" : "distritos"}
            </p>
            <Names names={districtNames} max={12} />
            <p className="text-xs text-muted-foreground">
              Para mover uno, tócalo en el mapa o búscalo en «Distritos».
            </p>
          </div>
        )}
        {zone && fleet.zones.length > 1 ? (
          <>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 self-start text-danger"
              onClick={() => setAsking(true)}
            >
              <Trash2 aria-hidden />
              Quitar esta zona
            </Button>
            <ConfirmDialog
              open={asking}
              title={`¿Quitar «${zone.name}»?`}
              description={
                rings
                  ? "Lo que estaba en su anillo pasa a la zona siguiente o queda sin entrega. Los pedidos que ya la tienen no cambian."
                  : `Sus ${zone.districts.length} distritos quedan en «No entrego ahí». Los pedidos que ya tienen esta zona no cambian.`
              }
              confirmLabel="Quitar"
              pending={remove.isPending}
              error={remove.isError ? submitErrorMessage(remove.error) : null}
              onConfirm={() => remove.mutate()}
              onClose={() => setAsking(false)}
            />
          </>
        ) : null}
      </FieldGroup>
    </FormDrawer>
  )
}
