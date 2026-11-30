import { Badge, Button, FieldGroup, toast } from "@odentia/ui"
import {
  FormDrawer,
  FormFieldGroup,
  RadioChips,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { AlertTriangle, Check, Sparkles, X } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useState } from "react"
import { ToggleField } from "./fields"
import { api } from "./lib/api"
import {
  ADVANCE_ON_FAILURE_OPTIONS,
  ADVANCE_OPTIONS,
  MAX_AMOUNTS,
  type OnDeliveryBody,
  type OnDeliveryExample,
  type OnDeliveryScreen,
} from "./lib/on-delivery"
import { placesSummaryText } from "./lib/payment-methods"
import { fractionDigits, money } from "./lib/store"
import { FAILED_TRIP_TEXT } from "./lib/zones"
import { useStoreContext } from "./stores"

export const ON_DELIVERY_KEY = (storeId: string) => ["cobros-al-recibir", storeId]

interface Values {
  maxCents: string
  advance: OnDeliveryBody["advance"]
  /** El porcentaje como texto («20»); vacío si no se escribió. */
  advancePercent: string
  advanceOnFailure: OnDeliveryBody["advanceOnFailure"]
  onlyReturning: boolean
}

function valuesOf(screen: OnDeliveryScreen): Values {
  return {
    maxCents: String(screen.policy.maxCents ?? 0),
    advance: screen.policy.advance,
    advancePercent: screen.policy.advancePercent ? String(screen.policy.advancePercent) : "",
    advanceOnFailure: screen.policy.advanceOnFailure,
    onlyReturning: screen.policy.onlyReturning,
  }
}

function bodyOf(values: Values, enabled: boolean): OnDeliveryBody {
  return {
    enabled,
    maxCents: Number(values.maxCents) > 0 ? Number(values.maxCents) : null,
    advance: values.advance,
    advancePercent:
      values.advance === "percent" && Number(values.advancePercent) > 0
        ? Number(values.advancePercent)
        : null,
    advanceOnFailure: values.advanceOnFailure,
    onlyReturning: values.onlyReturning,
  }
}

/**
 * «Configurar reglas» del pago al recibir (lienzo «gestorIA · Cobros en tres formas»): reutiliza el
 * formulario de la política de pago al recibir en un cajón lateral. Edita solo las reglas de Cobros
 * (monto máximo, adelanto, para quién y qué pasa con el adelanto); las zonas y quién paga el viaje
 * se muestran y se cambian en Entregas. Incluye «Así lo dice Sofi» en vivo.
 */
export function OnDeliveryRulesDrawer({
  screen,
  onClose,
}: {
  screen: OnDeliveryScreen
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const saved = valuesOf(screen)
  const form = useAppForm({
    defaultValues: saved,
    onSubmit: async ({ value }) => {
      const result = await api<OnDeliveryScreen>(`/api/stores/${store.id}/on-delivery-policy`, {
        method: "PUT",
        body: bodyOf(value, screen.policy.enabled),
      })
      queryClient.setQueryData(ON_DELIVERY_KEY(store.id), result)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pagos-y-entregas", store.id] }),
        queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", store.id] }),
        queryClient.invalidateQueries({ queryKey: ["entregas-sofi", store.id] }),
      ])
      toast.success("Reglas guardadas. Sofi ya las usa al ofrecer el pago al recibir.")
      onClose()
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
  if (!amounts.some((a) => a.value === saved.maxCents))
    amounts.push({
      value: saved.maxCents,
      label: `Hasta ${money(Number(saved.maxCents), store.currency)}`,
    })
  const tripCoveredClash =
    values.advance !== "none" &&
    values.advanceOnFailure === "cover_trip" &&
    screen.failedTrip === "store"

  return (
    <FormDrawer
      {...surface}
      open
      title="Reglas del pago al recibir"
      description="Sofi las aplica al ofrecer el pago al recibir. Tu equipo puede anotarlo igual, salvo por agencia."
      onClose={onClose}
      cancelLabel="Cancelar"
      submitLabel="Guardar reglas"
    >
      <FieldGroup className="gap-6">
        <Group title="Límites y adelanto">
          <form.AppField name="maxCents">
            {(field) => (
              <field.SelectField
                label="Monto máximo de un pedido al recibir"
                description="Más que eso, Sofi pide el pago antes (en línea o con captura)."
                options={amounts}
              />
            )}
          </form.AppField>
          <form.AppField name="advance">
            {(field) => (
              <FormFieldGroup
                legend="Lo que pide adelantar antes de salir"
                description="Paga antes (en línea o con captura); el resto, en la puerta. Mientras no lo paga, el pedido espera."
              >
                {(control) => (
                  <RadioChips
                    className="[&_label]:min-h-11"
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

        <Group title="Si no lo recibe o no paga">
          <form.AppField name="advanceOnFailure">
            {(field) => (
              <FormFieldGroup
                legend="¿Qué pasa con el adelanto?"
                description="Solo cuando el pedido pidió adelanto y vuelve a la tienda."
              >
                {(control) => (
                  <RadioChips
                    className="[&_label]:min-h-11"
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
          {tripCoveredClash ? (
            <p
              role="status"
              className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2.5 text-sm text-warning-soft-foreground"
            >
              <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                El viaje lo asumes tú (en Entregas): no hay viaje que cubrir y se le devuelve todo
                el adelanto.
              </span>
            </p>
          ) : null}
          <div className="flex flex-col gap-2 rounded-lg bg-surface-muted px-4 py-3 text-sm">
            <div className="flex flex-col gap-0.5">
              <span className="font-medium">Zonas y recojo</span>
              <span className="text-muted-foreground">{placesSummaryText(screen.places)}</span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="font-medium">Quién paga el viaje (en Entregas)</span>
              <span className="text-muted-foreground">{FAILED_TRIP_TEXT[screen.failedTrip]}</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="mt-1 min-h-11 self-start"
              render={<Link to="/s/$storeId/settings/delivery" params={{ storeId: store.id }} />}
            >
              Cambiar en Entregas
            </Button>
          </div>
        </Group>

        <SofiSays examples={preview.examples} loading={preview.loading} />
      </FieldGroup>
    </FormDrawer>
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

/**
 * Lo que diría Sofi antes de guardar: el servidor lo arma con las mismas frases que usa con la
 * clienta. Se pide un momento después de dejar de tocar.
 */
function usePreview(storeId: string, values: Values, screen: OnDeliveryScreen) {
  const body = useMemo(() => bodyOf(values, screen.policy.enabled), [values, screen.policy.enabled])
  const key = JSON.stringify(body)
  const [settled, setSettled] = useState(key)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), 350)
    return () => clearTimeout(timer)
  }, [key])
  const same = settled === JSON.stringify(bodyOf(valuesOf(screen), screen.policy.enabled))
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
      className="flex min-w-0 flex-col gap-3 rounded-xl border bg-surface-muted/40 p-4"
    >
      <h3 id="asi-cobra" className="flex items-center gap-2 text-sm font-semibold">
        <Sparkles className="size-4 text-primary" aria-hidden />
        Así lo dice Sofi con estas reglas
      </h3>
      <ul className="flex flex-col gap-2.5">
        {examples.map((example) => (
          <li
            key={example.id}
            className="flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-sm"
          >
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
