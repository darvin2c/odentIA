import { Button, cn, Input } from "@odentia/ui"
import { submitErrorMessage } from "@odentia/ui-patterns"
import { useMutation } from "@tanstack/react-query"
import { ChevronDown, ExternalLink, Map as MapIcon, MapPin, MapPinned } from "lucide-react"
import { useId, useMemo, useState } from "react"
import { onDeliverySummaryLine } from "../lib/payment-methods"
import { money } from "../lib/store"
import { type DeliverySetup, type LngLat, leadText, zoneOfDistrict } from "../lib/zones"
import { useStoreContext } from "../stores"
import {
  type DistrictFeature,
  drawnProvinces,
  partsOf,
  type TryResult,
  tryAddress,
  useShapes,
} from "./data"
import { DistrictPicker, km1, Swatch } from "./pieces"

/**
 * «Probar una dirección» (lienzo «Entregas con un mapa real», tablero 9): se pega el link de Google
 * Maps que mandó la clienta (los cortos los abre el servidor) o sus coordenadas, y sale el distrito,
 * la zona, el precio y cuándo llega, con su punto en el mapa: la misma cuenta que usa Sofi. Los
 * límites son referenciales (Ley 27795): «¿No es ese distrito?» lo corrige para esta prueba.
 */
export function TryAddress({
  setup,
  onProbe,
  onDistrict,
  onShowMap,
}: {
  setup: DeliverySetup
  onProbe: (probe: { point: LngLat; district: string | null } | null) => void
  /** «Entregar en …»: abre el distrito para darle zona. */
  onDistrict?: (code: string) => void
  /** En el celular: ver el punto en el mapa a pantalla completa. */
  onShowMap?: () => void
}) {
  const { store } = useStoreContext()
  const id = useId()
  const [link, setLink] = useState("")
  const [result, setResult] = useState<TryResult | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [fixing, setFixing] = useState(false)
  const run = useMutation({
    mutationFn: (body: { text?: string; point?: LngLat; district?: string }) =>
      tryAddress(store.id, body),
    onSuccess: (r) => {
      if (!r.ok) {
        setProblem(r.message)
        return
      }
      setProblem(null)
      setFixing(false)
      setResult(r)
      onProbe({ point: r.point, district: r.district?.code ?? null })
    },
    onError: (e) => setProblem(submitErrorMessage(e)),
  })
  const rings = setup.city?.rings ?? false
  const zone = result?.zone ?? null
  const shapes = useShapes(drawnProvinces(setup.city), setup.geo.version)
  const examples = useMemo(
    () => examplesOf(setup, shapes.data?.features ?? []),
    [setup, shapes.data],
  )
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
          Pega el link de Google Maps que te mandó la clienta, o sus coordenadas, y mira cuánto le
          cobras.
        </p>
      </div>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(ev) => {
          ev.preventDefault()
          if (link.trim()) run.mutate({ text: link.trim() })
        }}
      >
        <label htmlFor={`${id}-l`} className="sr-only">
          Link de Google Maps o coordenadas
        </label>
        <Input
          id={`${id}-l`}
          value={link}
          onChange={(ev) => setLink(ev.target.value)}
          placeholder="https://maps.app.goo.gl/…"
          className="h-11! min-w-0 sm:flex-1"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-e` : undefined}
        />
        <Button
          type="submit"
          variant="outline"
          className="min-h-11"
          disabled={!link.trim() || run.isPending}
        >
          {run.isPending ? "Probando…" : "Probar"}
        </Button>
      </form>
      {problem ? (
        <p id={`${id}-e`} role="alert" className="text-sm text-danger">
          {problem}
        </p>
      ) : null}
      {examples.length ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">
            O prueba con un ejemplo, en la plaza de un distrito de cada zona. Hoy gestorIA no recibe
            mensajes: la ubicación que manda la clienta por WhatsApp se pega arriba.
          </p>
          <div className="flex flex-wrap gap-2">
            {examples.map((x) => (
              <Button
                key={x.code}
                variant="outline"
                size="sm"
                className="min-h-11 rounded-full"
                aria-pressed={result?.point[0] === x.point[0] && result?.point[1] === x.point[1]}
                onClick={() => run.mutate({ point: x.point })}
              >
                <MapPin aria-hidden />
                {x.name}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          Hoy gestorIA no recibe mensajes: la ubicación que manda la clienta por WhatsApp se pega
          aquí.
        </p>
      )}
      {result ? (
        <div
          aria-live="polite"
          className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3 duration-300 animate-in fade-in slide-in-from-bottom-1 motion-reduce:animate-none"
        >
          <div className="flex items-start gap-3">
            <Swatch index={zone ? zone.index : null} className="mt-1" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">
                {result.opened ? "Link corto abierto" : "El punto"}
                {result.km != null ? ` · a ${km1(result.km)} de tu tienda` : ""}
              </span>
              <span className="text-base font-semibold">
                {result.elsewhere
                  ? `${result.district?.name ?? ""} · ${result.elsewhere}: va por agencia`
                  : rings
                    ? zone
                      ? `${zone.name} · ${money(zone.priceCents, store.currency)}`
                      : "Más lejos de lo que entregas"
                    : result.district
                      ? `${result.district.name} · ${zone ? `${zone.name} · ${money(zone.priceCents, store.currency)}` : "No entrego ahí"}`
                      : "Fuera de tus distritos"}
              </span>
              {zone ? (
                <>
                  {/* Primero lo de ahora; la regla de la zona, aparte: juntas se leían como «hoy… mañana». */}
                  <span className="text-sm">
                    Si pide ahora, le llega {zone.dayText}
                    {result.slotText ? `, ${result.slotText}` : ""}
                    {!result.onDelivery.policyEnabled
                      ? " · Pago al recibir: apagado en Cobros"
                      : result.onDelivery.ok
                        ? ` · ${onDeliverySummaryLine(
                            {
                              enabled: true,
                              maxCents: result.onDelivery.maxCents,
                              onlyReturning: result.onDelivery.onlyReturning,
                            },
                            store.currency,
                          )}`
                        : " · paga antes"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    La regla de «{zone.name}»: {leadText(zone)}
                  </span>
                </>
              ) : (
                <span className="text-sm text-muted-foreground">{offersText(result)}</span>
              )}
              {result.corrected ? (
                <span className="text-xs text-muted-foreground">
                  Distrito corregido por ti: vale para esta prueba, no cambia el mapa.
                </span>
              ) : result.near ? (
                <span className="text-xs text-amber-700 dark:text-amber-400">
                  Queda a menos de 300 m del límite con {result.near.name}. Los límites son
                  referenciales: si ella dice otro distrito, corrígelo.
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {rings ? null : (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11"
                aria-expanded={fixing}
                onClick={() => setFixing(!fixing)}
              >
                <ChevronDown
                  aria-hidden
                  className={cn("transition-transform", fixing && "rotate-180")}
                />
                ¿No es ese distrito?
              </Button>
            )}
            {!rings && result.district && !zone && !result.elsewhere && onDistrict ? (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11"
                onClick={() => onDistrict(result.district!.code)}
              >
                Entregar en {result.district.name}
              </Button>
            ) : null}
            {onShowMap ? (
              <Button variant="outline" size="sm" className="min-h-11" onClick={onShowMap}>
                <MapIcon aria-hidden />
                Ver en el mapa
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11"
              render={<a href={result.googleMaps} target="_blank" rel="noopener noreferrer" />}
            >
              <ExternalLink aria-hidden />
              Abrir en Google Maps
            </Button>
          </div>
          {fixing ? (
            <DistrictPicker
              items={setup.districts.map((d) => ({ code: d.code, name: d.name }))}
              label="El distrito de verdad"
              placeholder="¿En qué distrito está?"
              onPick={(code) => run.mutate({ point: result.point, district: code })}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function offersText(r: TryResult): string {
  const offers = [
    r.offers.pickup ? `recoger en ${r.offers.pickup}` : null,
    r.offers.agency ? `enviarlo por agencia (${r.offers.agency})` : null,
  ].filter(Boolean)
  return offers.length
    ? `Sofi le ofrece ${offers.join(" o ")}.`
    : "No hay recojo ni agencia: Sofi dice que lo confirma una persona."
}

/**
 * Los ejemplos para probar sin un link: la plaza del distrito más lejano de cada zona (hasta tres) y
 * la del más cerca de los que no entrega. Son puntos de la ciudad de la tienda, no de clientas.
 */
function examplesOf(setup: DeliverySetup, features: DistrictFeature[]) {
  const { fleet } = partsOf(setup.deliveries)
  if (!fleet || setup.city?.rings || features.length === 0) return []
  const byCode = new Map(features.map((f) => [f.properties.u, f]))
  const of = zoneOfDistrict(fleet.zones)
  const out: { code: string; name: string; point: LngLat }[] = []
  fleet.zones.slice(0, 3).forEach((_, i) => {
    const farthest = setup.districts.filter((d) => of.get(d.code) === i).at(-1)
    const f = farthest ? byCode.get(farthest.code) : undefined
    if (f) out.push({ code: f.properties.u, name: f.properties.n, point: f.properties.k })
  })
  const outside = setup.districts.find((d) => !of.has(d.code))
  const f = outside ? byCode.get(outside.code) : undefined
  if (f) out.push({ code: f.properties.u, name: f.properties.n, point: f.properties.k })
  return out
}
