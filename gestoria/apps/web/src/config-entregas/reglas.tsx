import { FieldGroup } from "@odentia/ui"
import { FormDrawer, RadioChips, useAppForm, useFormSurface } from "@odentia/ui-patterns"
import { useId, useState } from "react"
import { api } from "../lib/api"
import type { DeliveryMethod } from "../lib/tienda"
import { type DeliverySetup, FAILED_TRIP_TEXT, type FailedTrip } from "../lib/zonas"
import { useStoreContext } from "../tiendas"
import { PATHS, useRefresh } from "./datos"
import { SofiWillSay, saved } from "./piezas"

/**
 * «Reglas» de Entregas (lienzo «Entregas con un mapa real», decisiones 16, 17 y 19): el envío
 * gratis desde un monto y en qué zonas vale, quién paga el viaje si la clienta no está y en qué
 * zonas se paga al recibir. Cambian el dinero y lo que ve la clienta: se guardan juntas con
 * «Guardar reglas», nunca con un toque, y antes de guardar dicen «Así lo dirá Sofi».
 */

const TRIP_OPTIONS = (Object.keys(FAILED_TRIP_TEXT) as FailedTrip[]).map((value) => ({
  value,
  label: FAILED_TRIP_TEXT[value],
}))

export function RulesDrawer({
  setup,
  fleet,
  onClose,
}: {
  setup: DeliverySetup
  fleet: DeliveryMethod | null
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  // La versión que se vio al abrir: si cambia en otra pestaña mientras tanto, guardar no la pisa.
  const [zoned] = useState(fleet?.cost === "por_zona" ? fleet : null)
  const tripId = useId()
  const form = useAppForm({
    defaultValues: {
      failedTrip: setup.failedTrip,
    },
    onSubmit: async ({ value }) => {
      await api(PATHS.rules(store.id), {
        method: "PUT",
        body: {
          failedTrip: value.failedTrip,
        },
      })
      await refresh()
      saved("Reglas guardadas. Sofi ya las dice así.")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Reglas"
      description="Sofi la dice antes de que la clienta pague."
      onClose={onClose}
      submitLabel="Guardar reglas"
    >
      <FieldGroup className="gap-6">
        <form.AppField name="failedTrip">
          {(field) => (
            <field.Group
              legend={<span id={tripId}>Si la clienta no está</span>}
              description="Sofi se lo dice a la clienta antes de pagar. En Despachos, «No se entregó» te recuerda tu regla."
            >
              {(control) => (
                <RadioChips
                  className="[&_label]:min-h-11"
                  id={control.id}
                  aria-labelledby={tripId}
                  value={field.state.value}
                  options={TRIP_OPTIONS}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.Subscribe selector={(s) => s.values}>
          {(v) => (
            <SofiWillSay
              topics={["noestoy"]}
              draft={{
                rules: {
                  failedTrip: v.failedTrip,
                  freeFromCents: zoned?.freeFromCents ?? null,
                  freeZones: zoned?.zones.filter((z) => z.freeShipping).map((z) => z.name) ?? [],
                  payZones: zoned?.zones.filter((z) => z.payOnDelivery).map((z) => z.name) ?? [],
                },
              }}
            />
          )}
        </form.Subscribe>
      </FieldGroup>
    </FormDrawer>
  )
}
