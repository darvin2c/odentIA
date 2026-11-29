import { Badge, Field, FieldGroup, FieldLabel, toast } from "@odentia/ui"
import { Switch } from "@odentia/ui/components/switch"
import {
  ErrorState,
  FormFieldGroup,
  FormPanel,
  RadioChips,
  SkeletonRegion,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Banknote, Check, Sparkles, X } from "lucide-react"
import { type ReactNode, useEffect, useId, useMemo, useState } from "react"
import { ToggleField } from "./fields"
import { api } from "./lib/api"
import {
  ADVANCE_ON_FAILURE_OPTIONS,
  ADVANCE_OPTIONS,
  MAX_AMOUNTS,
  type OnDeliveryBody,
  type OnDeliveryExample,
  type OnDeliveryPlace,
  type OnDeliveryScreen,
  placeKey,
} from "./lib/on-delivery"
import { fractionDigits, money } from "./lib/store"
import { FAILED_TRIP_TEXT, type FailedTrip } from "./lib/zones"
import { useStoreContext } from "./stores"

/**
 * El pago al recibir (lienzo de Pedidos, tablero 12; Configuración › Cobros): la política de la
 * tienda. Si lo acepta, hasta cuánto, si pide adelantar algo con el link, si es solo para clientas con
 * compras, en qué zonas (las de Entregas, con su marca de hoy) y quién paga el viaje si no lo recibe o
 * no paga (la misma regla de Entregas). A la derecha, «Así lo dice Sofi» cambia mientras se edita:
 * son las frases que el servidor arma con esta política, las mismas que Sofi le dirá a la clienta.
 * Lo ve y lo cambia quien tiene `configuracion`.
 */
export function OnDeliverySection() {
  const { store } = useStoreContext()
  const screen = useQuery({
    queryKey: ["cobros-al-recibir", store.id],
    queryFn: () => api<OnDeliveryScreen>(`/api/stores/${store.id}/on-delivery-policy`),
  })
  return (
    <section aria-labelledby="al-recibir" className="flex min-w-0 flex-col gap-3">
      <div>
        <h2 id="al-recibir" className="text-base font-semibold">
          El pago al recibir
        </h2>
        <p className="text-sm text-muted-foreground">
          Tu política: Sofi lo ofrece o no según ella y, si no se puede, dice tu regla y deja otra
          forma de pagar. Tu equipo puede anotarlo igual, salvo por agencia: al anotarlo ve la
          regla.
        </p>
      </div>
      {screen.isPending ? (
        <SkeletonRegion message="Cargando tu política de pago al recibir…" className="h-96">
          <span />
        </SkeletonRegion>
      ) : screen.isError ? (
        <ErrorState
          title="No pudimos cargar tu política de pago al recibir"
          onRetry={() => screen.refetch()}
        />
      ) : (
        // Lo guardado manda cuando cambia (al guardar o desde otra pestaña).
        <OnDeliveryForm
          key={JSON.stringify([screen.data.policy, screen.data.failedTrip, screen.data.places])}
          screen={screen.data}
        />
      )}
    </section>
  )
}

/** Lo que edita la pantalla: el monto como texto (de su lista) y cada zona por su clave. */
interface Values {
  enabled: boolean
  maxCents: string
  advance: OnDeliveryBody["advance"]
  /** El porcentaje como texto («20»); vacío si no se escribió. */
  advancePercent: string
  advanceOnFailure: OnDeliveryBody["advanceOnFailure"]
  onlyReturning: boolean
  failedTrip: FailedTrip
  places: Record<string, boolean>
}

function valuesOf(screen: OnDeliveryScreen): Values {
  return {
    enabled: screen.policy.enabled,
    maxCents: String(screen.policy.maxCents ?? 0),
    advance: screen.policy.advance,
    advancePercent: screen.policy.advancePercent ? String(screen.policy.advancePercent) : "",
    advanceOnFailure: screen.policy.advanceOnFailure,
    onlyReturning: screen.policy.onlyReturning,
    failedTrip: screen.failedTrip,
    places: Object.fromEntries(screen.places.map((p) => [placeKey(p), p.accepts])),
  }
}

function bodyOf(values: Values, places: OnDeliveryPlace[] = []): OnDeliveryBody {
  return {
    enabled: values.enabled,
    maxCents: Number(values.maxCents) > 0 ? Number(values.maxCents) : null,
    advance: values.advance,
    advancePercent:
      values.advance === "percent" && Number(values.advancePercent) > 0
        ? Number(values.advancePercent)
        : null,
    advanceOnFailure: values.advanceOnFailure,
    onlyReturning: values.onlyReturning,
    failedTrip: values.failedTrip,
    places: places.map((p) => ({
      methodId: p.methodId,
      zone: p.zone,
      accepts: values.places[placeKey(p)] ?? p.accepts,
    })),
  }
}

function OnDeliveryForm({ screen }: { screen: OnDeliveryScreen }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const saved = valuesOf(screen)
  const form = useAppForm({
    defaultValues: saved,
    onSubmit: async ({ value }) => {
      const result = await api<OnDeliveryScreen>(`/api/stores/${store.id}/on-delivery-policy`, {
        method: "PUT",
        body: bodyOf(value, screen.places),
      })
      queryClient.setQueryData(["cobros-al-recibir", store.id], result)
      // Las zonas y el viaje son los de Entregas: su pantalla y «Lo que falta» leen lo mismo.
      await queryClient.invalidateQueries({ queryKey: ["pagos-y-entregas", store.id] })
      await queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", store.id] })
      toast.success("Guardada. Sofi ya la usa al ofrecer el pago al recibir.")
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const preview = usePreview(store.id, values, screen)
  const unit = 10 ** fractionDigits(store.currency)
  const amounts = MAX_AMOUNTS.map((whole) => ({
    value: String(whole * unit),
    label: whole ? `Hasta ${money(whole * unit, store.currency)}` : "Sin tope",
  }))
  // La guardada aunque no esté en la lista (una que puso la API).
  if (!amounts.some((a) => a.value === saved.maxCents))
    amounts.push({
      value: saved.maxCents,
      label: `Hasta ${money(Number(saved.maxCents), store.currency)}`,
    })
  const fleets = [...Map.groupBy(screen.places, (p) => p.methodId).values()]
  return (
    <div className="grid min-w-0 items-start gap-5 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <FormPanel
        {...surface}
        title="Tu política de pago al recibir"
        description={
          screen.door
            ? `Quien entrega cobra en la puerta ${screen.door}, o con Yape o Plin a tu número.`
            : "Todavía no tienes un medio que se cobre al recibir: agrégalo arriba, en «A tu número o al recibir»."
        }
        onClose={() => form.reset()}
        onDiscard={() => form.reset()}
        cancelLabel="Deshacer"
        submitLabel="Guardar la política"
        className="elevated h-auto rounded-xl border"
      >
        <FieldGroup className="gap-6">
          <Group title="Qué aceptas">
            <form.AppField name="enabled">
              {() => (
                <ToggleField
                  label="Acepta pago al recibir"
                  description="Si lo apagas, Sofi pide el pago antes, con tu link o tu Yape."
                />
              )}
            </form.AppField>
            <form.AppField name="maxCents">
              {(field) => (
                <field.SelectField
                  label="Monto máximo de un pedido al recibir"
                  description="Más que eso, Sofi pide el pago antes."
                  options={amounts}
                />
              )}
            </form.AppField>
            <form.AppField name="advance">
              {(field) => (
                <FormFieldGroup
                  legend="Lo que pide adelantar antes de salir"
                  description="Con su link (o su Yape); el resto, en la puerta. Mientras no lo paga, el pedido espera."
                >
                  {(control) => (
                    <RadioChips
                      aria-label="Lo que pide adelantar antes de salir"
                      aria-describedby={control.describedBy}
                      value={field.state.value}
                      options={[...ADVANCE_OPTIONS]}
                      onChange={(next) => field.handleChange(next as Values["advance"])}
                    />
                  )}
                </FormFieldGroup>
              )}
            </form.AppField>
            {values.advance === "percent" ? (
              <form.AppField name="advancePercent">
                {(field) => (
                  <field.TextField
                    label="Porcentaje"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={2}
                    className="max-w-32"
                    description="De 1 a 99. «Así lo dice Sofi» te cuenta cómo queda."
                  />
                )}
              </form.AppField>
            ) : null}
            <form.AppField name="onlyReturning">
              {() => (
                <ToggleField
                  label="Solo para clientas con compras anteriores"
                  description="Cuenta lo que ya recibió de tu tienda, en su ficha."
                />
              )}
            </form.AppField>
          </Group>
          <Group title="En qué zonas">
            {screen.places.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Todavía no tienes reparto ni recojo en Entregas.
              </p>
            ) : (
              <form.AppField name="places">
                {(field) => (
                  <div className="flex flex-col gap-4">
                    {fleets.map((places) => (
                      <PlaceList
                        key={places[0]!.methodId}
                        places={places}
                        value={field.state.value}
                        onChange={(key, on) =>
                          field.handleChange({ ...field.state.value, [key]: on })
                        }
                        title={fleets.length > 1 ? places[0]!.method : null}
                      />
                    ))}
                  </div>
                )}
              </form.AppField>
            )}
            <p className="text-sm text-muted-foreground">
              Son las zonas de Entregas: lo que marques aquí se ve también allá. Por agencia, nunca:
              se paga antes de que salga.
            </p>
          </Group>
          <Group title="Si no lo recibe o no paga">
            <form.AppField name="failedTrip">
              {(field) => (
                <FormFieldGroup
                  legend="Quién paga el viaje"
                  description="Si lo paga la clienta, queda como cargo en el saldo del pedido y se cobra si lo quiere otro día. Es la misma regla de Entregas."
                >
                  {(control) => (
                    <RadioChips
                      aria-label="Quién paga el viaje"
                      aria-describedby={control.describedBy}
                      value={field.state.value}
                      options={(Object.keys(FAILED_TRIP_TEXT) as FailedTrip[]).map((value) => ({
                        value,
                        label: FAILED_TRIP_TEXT[value],
                      }))}
                      onChange={(next) => field.handleChange(next as FailedTrip)}
                    />
                  )}
                </FormFieldGroup>
              )}
            </form.AppField>
            <form.AppField name="advanceOnFailure">
              {(field) => (
                <FormFieldGroup
                  legend="Si no lo recibe o no paga, ¿qué pasa con el adelanto?"
                  description="Solo cuando el pedido pidió adelanto y vuelve a la tienda."
                >
                  {(control) => (
                    <RadioChips
                      aria-label="Si no lo recibe o no paga, ¿qué pasa con el adelanto?"
                      aria-describedby={control.describedBy}
                      value={field.state.value}
                      options={[...ADVANCE_ON_FAILURE_OPTIONS]}
                      onChange={(next) => field.handleChange(next as Values["advanceOnFailure"])}
                    />
                  )}
                </FormFieldGroup>
              )}
            </form.AppField>
          </Group>
        </FieldGroup>
      </FormPanel>
      <div className="flex min-w-0 flex-col gap-4">
        <SofiSays examples={preview.examples} loading={preview.loading} />
        <section className="elevated flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm">
          <h3 className="flex items-center gap-2 font-semibold">
            <Banknote className="size-4 text-primary" aria-hidden />
            Lo que hace sola, sin que lo pidas
          </h3>
          <ul className="ml-4 flex list-disc flex-col gap-1 text-muted-foreground">
            <li>
              Al cerrar un pedido al recibir en efectivo, Sofi pregunta «¿con cuánto vas a pagar?» y
              el pedido guarda el vuelto que lleva quien entrega.
            </li>
            <li>
              El día de la entrega, desde las 8 a. m., queda el recordatorio de Sofi con el monto y
              su link para pagar ya, así no espera el vuelto.
            </li>
            <li>
              Si no lo recibe o no paga, el pedido vuelve a la tienda y queda la pregunta de Sofi:
              si lo quiere otro día, con el viaje según esta política.
            </li>
          </ul>
          <p className="text-xs text-muted-foreground">
            Los mensajes de Sofi salen cuando WhatsApp esté conectado; mientras tanto quedan en la
            historia de cada pedido.
          </p>
        </section>
      </div>
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-4 border-t pt-5 first:border-t-0 first:pt-0">
      <legend className="mb-1 text-sm font-semibold">{title}</legend>
      {children}
    </fieldset>
  )
}

/** Las zonas de una forma de entrega, cada una con su interruptor y sus distritos. */
function PlaceList({
  places,
  value,
  onChange,
  title,
}: {
  places: OnDeliveryPlace[]
  value: Record<string, boolean>
  onChange: (key: string, on: boolean) => void
  title: string | null
}) {
  return (
    <FormFieldGroup legend={title ?? "Zonas donde acepta"}>
      {() => (
        <div className="grid gap-x-6 gap-y-1 @2xl:grid-cols-2">
          {places.map((place) => (
            <PlaceToggle
              key={placeKey(place)}
              place={place}
              on={value[placeKey(place)] ?? place.accepts}
              onChange={(on) => onChange(placeKey(place), on)}
            />
          ))}
        </div>
      )}
    </FormFieldGroup>
  )
}

function PlaceToggle({
  place,
  on,
  onChange,
}: {
  place: OnDeliveryPlace
  on: boolean
  onChange: (on: boolean) => void
}) {
  const id = useId()
  const label = place.zone ?? place.method
  const districts = place.districts.length
    ? place.districts.length > 4
      ? `${place.districts.slice(0, 4).join(", ")} y ${place.districts.length - 4} más`
      : place.districts.join(", ")
    : null
  return (
    <Field orientation="horizontal" className="min-h-11 justify-between md:min-h-0">
      <FieldLabel htmlFor={id} className="flex flex-col items-start gap-0 font-normal">
        <span>{label}</span>
        {districts ? <span className="text-xs text-muted-foreground">{districts}</span> : null}
      </FieldLabel>
      <Switch id={id} checked={on} onCheckedChange={onChange} />
    </Field>
  )
}

/**
 * Lo que diría Sofi con lo que está a la izquierda, antes de guardar: el servidor lo arma con las
 * mismas frases que usa con la clienta. Se pide un momento después de dejar de tocar.
 */
function usePreview(storeId: string, values: Values, screen: OnDeliveryScreen) {
  const body = useMemo(() => bodyOf(values, screen.places), [values, screen.places])
  const key = JSON.stringify(body)
  const [settled, setSettled] = useState(key)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), 350)
    return () => clearTimeout(timer)
  }, [key])
  const same = settled === JSON.stringify(bodyOf(valuesOf(screen), screen.places))
  const query = useQuery({
    queryKey: ["cobros-al-recibir-vista", storeId, settled],
    queryFn: () =>
      api<OnDeliveryScreen>(`/api/stores/${storeId}/on-delivery-policy/preview`, {
        method: "POST",
        body: JSON.parse(settled) as OnDeliveryBody,
      }),
    enabled: !same,
    placeholderData: (before) => before,
  })
  if (same) return { examples: screen.examples, loading: false }
  return {
    examples: query.data?.examples ?? screen.examples,
    loading: query.isFetching || settled !== key,
  }
}

function SofiSays({ examples, loading }: { examples: OnDeliveryExample[]; loading: boolean }) {
  return (
    <section
      aria-labelledby="asi-cobra"
      aria-busy={loading}
      className="elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <h3 id="asi-cobra" className="flex items-center gap-2 text-base font-semibold">
        <Sparkles className="size-4 text-primary" aria-hidden />
        Así lo dice Sofi con esta política
      </h3>
      <p className="text-sm text-muted-foreground">
        Cuatro clientas de ejemplo. Cambia algo a la izquierda y mira cómo cambia lo que les dice.
      </p>
      <ul className="flex flex-col gap-3">
        {examples.map((example) => (
          <li key={example.id} className="flex flex-col gap-1.5 rounded-xl border p-3 text-sm">
            <span className="flex items-center gap-2">
              {example.ok ? (
                <Check className="size-4 shrink-0 text-success" aria-hidden />
              ) : (
                <X className="size-4 shrink-0 text-destructive" aria-hidden />
              )}
              <b className="min-w-0 flex-1">{example.who}</b>
              <Badge variant={example.ok ? "success" : "outline"}>
                {example.ok ? "Al recibir" : "Paga antes"}
              </Badge>
            </span>
            <span className="text-xs text-muted-foreground">La regla: {example.rule}</span>
            <span className="self-start rounded-2xl rounded-tl-sm bg-primary-soft px-3 py-2 text-[13px] text-primary-soft-foreground">
              {example.sofi}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
