import { Badge, Button } from "@odentia/ui"
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  submitErrorMessage,
} from "@odentia/ui-patterns"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Bike, Info, Trash2 } from "lucide-react"
import { useState } from "react"
import { api } from "../lib/api"
import { DELIVERY_TYPES, type DeliveryMethod, money } from "../lib/store"
import { byKm, type DeliverySetup, type LngLat } from "../lib/zones"
import { StoreHeader, useStoreContext } from "../stores"
import { type Adjust, PATHS, type Proposal, partsOf, useDeliverySetup, useRefresh } from "./data"
import { HolidaysSection } from "./holidays"
import { OtherParts, type Part } from "./other-parts"
import { SofiSays } from "./sofi"
import { TryAddress } from "./try-address"
import { type Opened, ProposalStep, Start, Zones } from "./zones"

/**
 * Configuración › Entregas, con el mapa de OpenStreetMap (lienzo «Entregas con un mapa real»,
 * aprobado el 28 nov 2026). Se empieza por el punto de despacho; gestorIA propone cuatro zonas por
 * cercanía y la persona confirma. Después, el mapa con la lista, «Probar una dirección», lo que dice
 * Sofi y lo demás de Entregas, cada parte en su cajón. Lo cambia quien tiene `configuracion`;
 * soporte lo mira.
 */

type Step = { kind: "point" } | { kind: "proposal"; point: LngLat; proposal: Proposal } | null

export function DeliveriesPage() {
  const { store } = useStoreContext()
  const canEdit = store.permissions.includes("settings")
  const setup = useDeliverySetup(store.id)
  return (
    <>
      <StoreHeader
        title="Entregas"
        subtitle="Cómo llega el pedido, cuánto cuesta y cuándo. Lo que apagues, Sofi deja de ofrecerlo."
      />
      {setup.isError ? (
        <ErrorState
          error={setup.error instanceof Error ? setup.error : "No se pudo cargar"}
          onRetry={() => void setup.refetch()}
        />
      ) : null}
      {setup.isPending ? <LoadingState /> : null}
      {setup.data ? <Deliveries setup={setup.data} canEdit={canEdit} /> : null}
    </>
  )
}

function Deliveries({ setup, canEdit }: { setup: DeliverySetup; canEdit: boolean }) {
  const { store } = useStoreContext()
  const { fleet, pickup, agency, others } = partsOf(setup.deliveries)
  const zoned = fleet?.cost === "by_zone" ? fleet : null
  const mapped =
    zoned !== null && (byKm(zoned.zones) || zoned.zones.some((z) => z.districts.length > 0))
  const [step, setStep] = useState<Step>(null)
  const [opened, setOpened] = useState<Opened>(null)
  const [part, setPart] = useState<Part | null>(null)
  const [probe, setProbe] = useState<{ point: LngLat; district: string | null } | null>(null)
  // El «Cambiar» del «Por qué» de Sofi abre ese ajuste ahí mismo.
  const change = (adjust: Adjust) => {
    if (adjust.kind === "zone") setOpened({ kind: "zone", name: adjust.zone })
    else if (adjust.kind === "district") setOpened({ kind: "district", code: adjust.district })
    else setPart(adjust.kind)
  }
  const starting = canEdit && (step?.kind === "point" || (!mapped && step === null))
  return (
    <div className="flex flex-col gap-6">
      {step?.kind === "proposal" ? (
        <ProposalStep
          setup={setup}
          point={step.point}
          proposal={step.proposal}
          replacing={mapped}
          onBack={() => setStep({ kind: "point" })}
          onDone={() => setStep(null)}
        />
      ) : starting ? (
        <Start
          setup={setup}
          hasZones={mapped}
          onProposal={(point, proposal) => setStep({ kind: "proposal", point, proposal })}
          onCancel={mapped ? () => setStep(null) : undefined}
        />
      ) : mapped && zoned ? (
        <>
          {canEdit && setup.point && !setup.pointConfirmed ? (
            <p className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/40 p-3 text-sm">
              <Info aria-hidden className="size-4 shrink-0" />
              <span className="flex-1">
                Tu punto de despacho está en la plaza de {setup.home?.name ?? "tu distrito"}, por
                confirmar: así se miden las distancias.
              </span>
              <Button size="sm" className="min-h-11" onClick={() => setStep({ kind: "point" })}>
                Confirmar mi punto
              </Button>
            </p>
          ) : null}
          <Zones
            setup={setup}
            fleet={zoned}
            canEdit={canEdit}
            opened={opened}
            onOpen={setOpened}
            probe={probe}
            onMovePoint={() => setStep({ kind: "point" })}
          >
            <TryAddress
              setup={setup}
              onProbe={setProbe}
              onDistrict={canEdit ? (code) => setOpened({ kind: "district", code }) : undefined}
            />
            <SofiSays cityName={setup.city?.name ?? null} onChange={change} />
          </Zones>
        </>
      ) : (
        <EmptyState
          icon={Bike}
          title="Todavía no hay zonas de reparto"
          description={
            canEdit
              ? "Pon desde dónde despachas y gestorIA te propone tus zonas."
              : "Las arma el Dueño o un Administrador. Tú ves el precio de cada envío al anotar un pedido."
          }
        />
      )}
      {step === null ? (
        <>
          <OtherParts
            setup={setup}
            fleet={fleet}
            pickup={pickup}
            agency={agency}
            canEdit={canEdit}
            opened={part}
            onOpen={setPart}
          />
          {fleet && !zoned ? <FlatFleet method={fleet} /> : null}
          <HolidaysSection storeId={store.id} holidays={setup.holidays ?? []} canEdit={canEdit} />
          {others.length > 0 ? <OtherMethods methods={others} canEdit={canEdit} /> : null}
          {!mapped ? <SofiSays cityName={setup.city?.name ?? null} onChange={change} /> : null}
        </>
      ) : null}
    </div>
  )
}

/** Un reparto de antes, sin zonas (un precio para todo, gratis o se acuerda): lo dice. */
function FlatFleet({ method }: { method: DeliveryMethod }) {
  const { store } = useStoreContext()
  const price =
    method.cost === "fixed"
      ? `cobra ${money(method.priceCents ?? 0, store.currency)} a cualquier distrito`
      : method.cost === "free"
        ? "es gratis a cualquier distrito"
        : "se acuerda en el chat"
  return (
    <p className="rounded-xl border bg-muted/40 p-3 text-sm">
      Hoy «{method.name}» {price}. Al confirmar tus zonas, pasa a cobrar por zona.
    </p>
  )
}

/** Las formas que no son el reparto, el recojo ni la agencia: se ven, se apagan y se borran. */
function OtherMethods({ methods, canEdit }: { methods: DeliveryMethod[]; canEdit: boolean }) {
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState<DeliveryMethod | null>(null)
  const [toggling, setToggling] = useState<DeliveryMethod | null>(null)
  const toggle = useMutation({
    mutationFn: (m: DeliveryMethod) =>
      api(PATHS.method(store.id, m.id), { method: "PATCH", body: { isActive: !m.isActive } }),
    onSuccess: async () => {
      await refresh()
      setToggling(null)
    },
  })
  const remove = useMutation({
    mutationFn: (m: DeliveryMethod) => api(PATHS.method(store.id, m.id), { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["pagos-y-entregas", store.id] })
      setAsking(null)
    },
  })
  return (
    <section aria-labelledby="otras" className="elevated overflow-hidden rounded-xl border bg-card">
      <h2 id="otras" className="border-b px-5 py-4 text-base font-semibold">
        Otras formas de entrega
      </h2>
      <ul className="flex flex-col divide-y">
        {methods.map((method) => (
          <li
            key={method.id}
            className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm"
          >
            <div className="flex flex-col">
              <span className="font-semibold">{method.name}</span>
              <span className="text-muted-foreground">{DELIVERY_TYPES[method.type]}</span>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={method.isActive ? "outline" : "secondary"}>
                {method.isActive ? "Encendido" : "Apagado"}
              </Badge>
              {canEdit ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    onClick={() => setToggling(method)}
                  >
                    {method.isActive ? "Apagar" : "Encender"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 text-danger"
                    aria-label={`Borrar ${method.name}`}
                    onClick={() => setAsking(method)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={toggling !== null}
        title={
          toggling?.isActive ? `¿Apagar «${toggling?.name}»?` : `¿Encender «${toggling?.name}»?`
        }
        description={
          toggling?.isActive ? "Sofi deja de ofrecerlo." : "Sofi vuelve a ofrecerlo a las clientas."
        }
        confirmLabel={toggling?.isActive ? "Apagar" : "Encender"}
        pending={toggle.isPending}
        error={toggle.isError ? submitErrorMessage(toggle.error) : null}
        onConfirm={() => toggling && toggle.mutate(toggling)}
        onClose={() => setToggling(null)}
      />
      <ConfirmDialog
        open={asking !== null}
        title={`¿Borrar «${asking?.name ?? ""}»?`}
        description="Sofi deja de ofrecerlo. Si solo es por un tiempo, mejor apágalo."
        confirmLabel="Borrar"
        pending={remove.isPending}
        error={remove.isError ? submitErrorMessage(remove.error) : null}
        onConfirm={() => asking && remove.mutate(asking)}
        onClose={() => setAsking(null)}
      />
    </section>
  )
}
