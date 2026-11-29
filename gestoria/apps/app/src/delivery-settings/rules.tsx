import { FieldGroup } from "@odentia/ui"
import { FormDrawer, RadioChips, useAppForm, useFormSurface } from "@odentia/ui-patterns"
import { useId, useState } from "react"
import { z } from "zod"
import { MoneyInput } from "../fields"
import { api } from "../lib/api"
import { type DeliveryMethod, moneyInput, readMoney } from "../lib/store"
import { type DeliverySetup, FAILED_TRIP_TEXT, type FailedTrip } from "../lib/zones"
import { useStoreContext } from "../stores"
import { PATHS, useRefresh } from "./data"
import { SofiWillSay, saved, ZoneChips } from "./pieces"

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
  const zoneNames = zoned?.zones.map((z) => z.name) ?? []
  const freeId = useId()
  const tripId = useId()
  const form = useAppForm({
    defaultValues: {
      freeMode: (zoned?.freeFromCents == null ? "no" : "desde") as "no" | "desde",
      freeAmount: moneyInput(
        zoned?.freeFromCents ?? (store.currency === "PEN" ? 20000 : null),
        store.currency,
      ),
      freeZones: zoned?.zones.filter((z) => z.freeShipping).map((z) => z.name) ?? [],
      failedTrip: setup.failedTrip,
      payZones: zoned?.zones.filter((z) => z.payOnDelivery).map((z) => z.name) ?? [],
    },
    validators: {
      onSubmit: z
        .object({
          freeMode: z.enum(["no", "desde"]),
          freeAmount: z.string(),
          freeZones: z.array(z.string()),
          failedTrip: z.custom<FailedTrip>(),
          payZones: z.array(z.string()),
        })
        .superRefine((v, ctx) => {
          if (zoned && v.freeMode === "desde" && !readMoney(v.freeAmount, store.currency))
            ctx.addIssue({
              code: "custom",
              path: ["freeAmount"],
              message: "Escribe desde qué compra, como 200",
            })
        }),
    },
    onSubmit: async ({ value }) => {
      await api(PATHS.rules(store.id), {
        method: "PUT",
        body: {
          failedTrip: value.failedTrip,
          fleet: zoned
            ? {
                id: zoned.id,
                version: zoned.updatedAt,
                freeFromCents:
                  value.freeMode === "desde" ? readMoney(value.freeAmount, store.currency) : null,
                freeZones: value.freeZones,
                payZones: value.payZones,
              }
            : null,
        },
      })
      await refresh()
      saved("Reglas guardadas. Sofi ya las dice así.")
      onClose()
    },
  })
  const surface = useFormSurface(form, { fieldMap: { "fleet.freeFromCents": "freeAmount" } })
  return (
    <FormDrawer
      {...surface}
      open
      title="Reglas"
      description={
        zoned
          ? "Tres reglas de tu tienda. Sofi las dice antes de que la clienta pague."
          : "Sofi la dice antes de que la clienta pague."
      }
      onClose={onClose}
      submitLabel="Guardar reglas"
    >
      <FieldGroup className="gap-6">
        {zoned ? (
          <>
            <form.AppField name="freeMode">
              {(field) => (
                <field.Group legend={<span id={freeId}>Envío gratis</span>}>
                  {(control) => (
                    <RadioChips
                      className="[&_label]:min-h-11"
                      id={control.id}
                      aria-labelledby={freeId}
                      value={field.state.value}
                      options={[
                        { value: "no", label: "No doy envío gratis" },
                        { value: "desde", label: "Gratis desde un monto" },
                      ]}
                      onChange={(next) => field.handleChange(next)}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
            <form.Subscribe selector={(s) => s.values.freeMode}>
              {(mode) =>
                mode === "desde" ? (
                  <>
                    <form.AppField name="freeAmount">
                      {(field) => (
                        <field.Control label="Desde una compra de" className="max-w-44">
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
                    <form.AppField name="freeZones">
                      {(field) => (
                        <field.Group
                          legend="Vale en estas zonas"
                          description="Donde no vale, el envío se cobra siempre."
                        >
                          {() => (
                            <ZoneChips
                              label="Zonas con envío gratis"
                              value={field.state.value}
                              zones={zoneNames}
                              onChange={field.handleChange}
                            />
                          )}
                        </field.Group>
                      )}
                    </form.AppField>
                  </>
                ) : null
              }
            </form.Subscribe>
          </>
        ) : null}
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
        {zoned ? (
          <form.AppField name="payZones">
            {(field) => (
              <field.Group
                legend="Pago al recibir, por zona"
                description="Donde no lo marcas, Sofi pide el pago antes. Sin pago confirmado no se entrega."
              >
                {() => (
                  <ZoneChips
                    label="Zonas con pago al recibir"
                    value={field.state.value}
                    zones={zoneNames}
                    onChange={field.handleChange}
                  />
                )}
              </field.Group>
            )}
          </form.AppField>
        ) : null}
        <form.Subscribe selector={(s) => s.values}>
          {(v) => (
            <SofiWillSay
              topics={zoned ? ["free", "pay_on_delivery", "not_home"] : ["not_home"]}
              draft={{
                rules: {
                  failedTrip: v.failedTrip,
                  freeFromCents:
                    v.freeMode === "desde" ? readMoney(v.freeAmount, store.currency) : null,
                  freeZones: v.freeZones,
                  payZones: v.payZones,
                },
              }}
            />
          )}
        </form.Subscribe>
      </FieldGroup>
    </FormDrawer>
  )
}
