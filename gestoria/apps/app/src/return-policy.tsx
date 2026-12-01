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
import { useNavigate } from "@tanstack/react-router"
import { ScrollText, Sparkles } from "lucide-react"
import { type ReactNode, useEffect, useId, useMemo, useState } from "react"
import { ToggleField } from "./fields"
import { api } from "./lib/api"
import {
  CREDIT_OPTIONS,
  DAY_OPTIONS,
  FIRST_OPTIONS,
  FREE_OPTIONS,
  MONEY_OPTIONS,
  NO_STOCK_OPTIONS,
  NOT_EXCHANGED_OPTIONS,
  type NotExchanged,
  ON_SALE_OPTIONS,
  type PolicyExample,
  type PolicyPreview,
  type PolicyScreen,
  REFUND_OPTIONS,
  type ReturnPolicy,
  type ReturnRubro,
  SHIPPING_OPTIONS,
  WHEN_OPTIONS,
} from "./lib/return-policy"
import { CONFIG_HOME_PATH } from "./lib/settings"
import { StoreHeader, useStoreContext } from "./stores"
import { DurationChips } from "./warranty-fields"

/**
 * La política de cambios y devoluciones (lienzo de Pedidos, tablero 11; Configuración › Vender):
 * parte de la recomendada del rubro y la tienda la ajusta. Todo se elige. A la derecha, «Así lo dice
 * Sofi» cambia mientras se edita: son las frases que el servidor arma con esta política, las mismas
 * que Sofi le dirá a la clienta (nunca un texto de la pantalla). Sofi, «Te toca» y cada cambio la
 * siguen; los que esperan aprobación se vuelven a evaluar con la nueva.
 */
export function ReturnPolicyPage() {
  const { store } = useStoreContext()
  const screen = useQuery({
    queryKey: ["politica-de-cambios", store.id],
    queryFn: () => api<PolicyScreen>(`/api/stores/${store.id}/return-policy`),
  })
  return (
    <>
      <StoreHeader
        title="Cambios y devoluciones"
        subtitle="Tu política: Sofi la informa con estas palabras, arma cada cambio con ella y no promete nada fuera de ella."
      />
      {screen.isPending ? (
        <SkeletonRegion message="Cargando tu política…" className="h-96">
          <span />
        </SkeletonRegion>
      ) : screen.isError ? (
        <ErrorState title="No pudimos cargar tu política" onRetry={() => screen.refetch()} />
      ) : (
        // Lo guardado manda cuando cambia (al guardar o desde otra pestaña).
        <PolicyForm key={JSON.stringify(screen.data.policy)} screen={screen.data} />
      )}
    </>
  )
}

/** Lo que edita la pantalla: los números como texto, para elegirlos de su lista. */
interface PolicyValues {
  rubro: ReturnRubro
  exchanges: boolean
  refunds: ReturnPolicy["refunds"]
  exchangeDays: string
  refundDays: string
  warranty: ReturnPolicy["warranty"]
  warrantyDuration: string | null
  warrantyCovers: string
  unused: boolean
  withTag: boolean
  withBox: boolean
  notExchanged: NotExchanged[]
  onSale: ReturnPolicy["onSale"]
  money: ReturnPolicy["money"]
  offerFirst: ReturnPolicy["offerFirst"]
  creditMonths: "6" | "12" | "no"
  returnShipping: ReturnPolicy["returnShipping"]
  freeExchanges: string
  byCourier: boolean
  atStore: boolean
  byAgency: boolean
  refundWhen: ReturnPolicy["refundWhen"]
  noStock: ReturnPolicy["noStock"]
}

const valuesOf = (policy: ReturnPolicy): PolicyValues => ({
  ...policy,
  exchangeDays: String(policy.exchangeDays),
  refundDays: String(policy.refundDays),
  warrantyCovers: policy.warrantyCovers ?? "",
  creditMonths: policy.creditMonths === null ? "no" : (String(policy.creditMonths) as "6" | "12"),
  freeExchanges: String(policy.freeExchanges),
})

const policyOf = (values: PolicyValues): ReturnPolicy => ({
  ...values,
  exchangeDays: Number(values.exchangeDays),
  refundDays: Number(values.refundDays),
  warrantyCovers: values.warrantyCovers.trim() || null,
  creditMonths: values.creditMonths === "no" ? null : (Number(values.creditMonths) as 6 | 12),
  freeExchanges: Number(values.freeExchanges),
})

/** Las opciones de una lista, con la guardada aunque no esté en ella (una que puso la API). */
function withCurrent(
  options: readonly { value: string; label: string }[],
  value: string,
  label: string,
) {
  return options.some((o) => o.value === value) ? [...options] : [...options, { value, label }]
}

function PolicyForm({ screen }: { screen: PolicyScreen }) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const saved = valuesOf(screen.policy)
  const form = useAppForm({
    defaultValues: saved,
    onSubmit: async ({ value }) => {
      const result = await api<PolicyScreen>(`/api/stores/${store.id}/return-policy`, {
        method: "PUT",
        body: policyOf(value),
      })
      queryClient.setQueryData(["politica-de-cambios", store.id], result)
      await queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", store.id] })
      toast.success("Guardada. Sofi ya la usa, y los cambios por aprobar se evalúan con ella.")
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const preview = usePreview(store.id, values, screen)
  const recommended = (rubro: ReturnRubro) => {
    form.reset(valuesOf(screen.recommended[rubro]), { keepDefaultValues: true })
  }
  const select = (
    name:
      | "exchangeDays"
      | "refundDays"
      | "onSale"
      | "offerFirst"
      | "creditMonths"
      | "freeExchanges"
      | "noStock",
    label: string,
    options: readonly { value: string; label: string }[],
    description?: string,
  ) => (
    <form.AppField name={name}>
      {(field) => (
        <field.SelectField
          label={label}
          description={description}
          options={
            name === "exchangeDays" || name === "refundDays"
              ? withCurrent(options, String(field.state.value), `${field.state.value} días`)
              : options
          }
        />
      )}
    </form.AppField>
  )
  const chips = <K extends "refunds" | "money" | "refundWhen" | "returnShipping" | "rubro">(
    name: K,
    legend: string,
    options: readonly { value: string; label: string }[],
    description?: ReactNode,
    onPick?: (value: PolicyValues[K]) => void,
  ) => (
    <form.AppField name={name}>
      {(field) => (
        <FormFieldGroup legend={legend} description={description}>
          {(control) => (
            <RadioChips
              aria-label={legend}
              aria-describedby={control.describedBy}
              invalid={control.invalid}
              onBlur={control.onBlur}
              value={String(field.state.value)}
              options={[...options]}
              onChange={(next) => {
                if (onPick) onPick(next as PolicyValues[K])
                else field.handleChange(next as never)
              }}
            />
          )}
        </FormFieldGroup>
      )}
    </form.AppField>
  )
  const toggle = (
    name: "exchanges" | "unused" | "withTag" | "withBox" | "byCourier" | "atStore" | "byAgency",
    label: string,
    description?: string,
  ) => (
    <form.AppField name={name}>
      {() => <ToggleField label={label} description={description} />}
    </form.AppField>
  )
  return (
    <div className="grid min-w-0 items-start gap-5 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <FormPanel
        {...surface}
        title="Tu política"
        description={
          screen.saved
            ? "La que guardaste. Cámbiala como trabaja tu tienda."
            : `Viene con la recomendada para ${screen.rubros[saved.rubro]}. Cámbiala como trabaja tu tienda.`
        }
        onClose={() => void navigate({ to: `/s/${store.id}${CONFIG_HOME_PATH}` })}
        cancelLabel="Volver"
        submitLabel="Guardar la política"
        submitDisabled={Object.keys(preview.fields).length > 0}
        error={surface.error ?? Object.values(preview.fields)[0] ?? null}
        className="elevated h-auto rounded-xl border"
      >
        <FieldGroup className="gap-6">
          {chips(
            "rubro",
            "Parte de la recomendada para",
            Object.entries(screen.rubros).map(([value, label]) => ({ value, label })),
            "Elegir un rubro pone su recomendada; después la ajustas.",
            recommended,
          )}
          <Group title="Qué aceptas">
            {toggle("exchanges", "Acepta cambios", "Si no, solo cambia lo que vino con falla.")}
            {chips("refunds", "Devoluciones de dinero", REFUND_OPTIONS)}
            {select("exchangeDays", "Plazo para cambios", DAY_OPTIONS, "Días desde la entrega.")}
            {select("refundDays", "Plazo para devoluciones", DAY_OPTIONS, "Días desde la entrega.")}
          </Group>
          <Group title="Garantía de la tienda">
            <form.AppField name="warrantyDuration">
              {() => (
                <FormFieldGroup
                  legend="Cuánto dura"
                  description="Vale para todos tus productos. Un producto puede tener otra o ninguna, en su ficha."
                >
                  {(control) => (
                    <DurationChips
                      label="Cuánto dura la garantía de la tienda"
                      withNone
                      none={values.warranty === "none"}
                      value={values.warranty === "none" ? null : values.warrantyDuration}
                      describedBy={control.describedBy}
                      invalid={control.invalid || !!preview.fields.warrantyDuration}
                      onChange={(duration) => {
                        form.setFieldValue("warranty", duration === null ? "none" : "custom")
                        form.setFieldValue("warrantyDuration", duration)
                      }}
                    />
                  )}
                </FormFieldGroup>
              )}
            </form.AppField>
            {values.warranty === "custom" ? (
              <form.AppField name="warrantyCovers">
                {(field) => (
                  <field.TextField
                    label="Qué cubre (opcional)"
                    description="Sofi lo dice con estas palabras, tal cual. Por ejemplo: Fallas de fábrica."
                    maxLength={300}
                  />
                )}
              </form.AppField>
            ) : null}
          </Group>
          <Group title="Las condiciones">
            {toggle("unused", "Sin uso")}
            {toggle("withTag", "Con su etiqueta")}
            {toggle("withBox", "Con su caja")}
            <form.AppField name="notExchanged">
              {(field) => (
                <FormFieldGroup
                  legend="Lo que no se cambia"
                  description="Salvo que haya venido con falla."
                >
                  {() => (
                    <div className="flex flex-col gap-2">
                      {NOT_EXCHANGED_OPTIONS.map((option) => (
                        <ExcludedToggle
                          key={option.value}
                          label={option.label}
                          on={field.state.value.includes(option.value)}
                          onChange={(on) =>
                            field.handleChange(
                              on
                                ? [...field.state.value, option.value]
                                : field.state.value.filter((x) => x !== option.value),
                            )
                          }
                        />
                      ))}
                    </div>
                  )}
                </FormFieldGroup>
              )}
            </form.AppField>
            {select("onSale", "Lo que está en liquidación u oferta", ON_SALE_OPTIONS)}
          </Group>
          <Group title="El dinero">
            {chips("money", "Cómo vuelve el dinero", MONEY_OPTIONS)}
            {values.money === "customer_choice"
              ? select("offerFirst", "Sofi ofrece primero", FIRST_OPTIONS)
              : null}
            {select(
              "creditMonths",
              "El saldo a favor vence",
              CREDIT_OPTIONS,
              "Es dinero de la clienta: se descuenta solo en su próxima compra y sale en su ficha.",
            )}
            {chips(
              "refundWhen",
              "Cuándo se devuelve el dinero",
              WHEN_OPTIONS,
              "Recomendado: después de recibir y revisar. Revisar y devolver el dinero siempre lo hace una persona.",
            )}
          </Group>
          <Group title="Cómo vuelve el producto">
            {chips("returnShipping", "Quién paga el envío de vuelta", SHIPPING_OPTIONS)}
            {values.returnShipping !== "store"
              ? select(
                  "freeExchanges",
                  "Cambios sin costo de envío",
                  FREE_OPTIONS,
                  "Un cambio de talla sin costo ayuda a vender por chat.",
                )
              : null}
            {toggle("byCourier", "Lo recoge tu repartidor")}
            {toggle("atStore", "La clienta lo trae a la tienda")}
            {toggle("byAgency", "Por agencia desde provincia")}
            {select("noStock", "Si no hay stock para el cambio, Sofi ofrece", NO_STOCK_OPTIONS)}
          </Group>
        </FieldGroup>
      </FormPanel>
      <div className="flex min-w-0 flex-col gap-4">
        <SofiSays examples={preview.examples} lines={preview.lines} loading={preview.loading} />
        <section className="elevated flex flex-col gap-2 rounded-xl border bg-card p-4 text-sm">
          <h2 className="flex items-center gap-2 font-semibold">
            <ScrollText className="size-4 text-primary" aria-hidden />
            Cómo la usa Sofi
          </h2>
          <p className="text-muted-foreground">
            Sofi informa toda la política, también fuera de horario. Cada cambio o devolución lo
            deja armado según la política y una persona lo aprueba, sin que Sofi deje de contestar
            lo demás. Quién aprueba se elige en Tus agentes › Sofi, en «Sofi te pasa el chat
            cuando…».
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

/** Un «no se cambia» de la lista: su propio interruptor, con su nombre. */
function ExcludedToggle({
  label,
  on,
  onChange,
}: {
  label: string
  on: boolean
  onChange: (on: boolean) => void
}) {
  const id = useId()
  return (
    <Field orientation="horizontal" className="min-h-11 justify-between md:min-h-0">
      <FieldLabel htmlFor={id} className="font-normal">
        {label}
      </FieldLabel>
      <Switch id={id} checked={on} onCheckedChange={onChange} />
    </Field>
  )
}

/**
 * Lo que diría Sofi con lo que está a la izquierda, antes de guardar: el servidor lo arma con las
 * mismas frases que usa con la clienta. Se pide un momento después de dejar de tocar.
 */
function usePreview(storeId: string, values: PolicyValues, screen: PolicyScreen) {
  const policy = useMemo(() => policyOf(values), [values])
  const key = JSON.stringify(policy)
  const [settled, setSettled] = useState(key)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), 350)
    return () => clearTimeout(timer)
  }, [key])
  const same = settled === JSON.stringify(screen.policy)
  const query = useQuery({
    queryKey: ["politica-de-cambios-vista", storeId, settled],
    queryFn: () =>
      api<PolicyPreview>(`/api/stores/${storeId}/return-policy/preview`, {
        method: "POST",
        body: JSON.parse(settled) as ReturnPolicy,
      }),
    enabled: !same,
    placeholderData: (before) => before,
  })
  if (same) return { examples: screen.examples, lines: screen.lines, fields: {}, loading: false }
  return {
    examples: query.data?.examples ?? screen.examples,
    lines: query.data?.lines ?? screen.lines,
    fields: query.data?.fields ?? {},
    loading: query.isFetching || settled !== key,
  }
}

function SofiSays({
  examples,
  lines,
  loading,
}: {
  examples: PolicyExample[]
  lines: string[]
  loading: boolean
}) {
  return (
    <section
      aria-labelledby="asi-lo-dice"
      aria-busy={loading}
      className="elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <h2 id="asi-lo-dice" className="flex items-center gap-2 text-base font-semibold">
        <Sparkles className="size-4 text-primary" aria-hidden />
        Así lo dice Sofi
      </h2>
      <p className="text-sm text-muted-foreground">
        {/* El formulario va a la izquierda en dos columnas, y arriba cuando se apilan. */}
        Tres ejemplos. Cambia algo <span className="@4xl:hidden lg:hidden">arriba</span>
        <span className="hidden @4xl:inline lg:inline">a la izquierda</span> y mira cómo cambia lo
        que dice Sofi y si el caso queda dentro o fuera de tu política.
      </p>
      <ul className="flex flex-col gap-4">
        {examples.map((example) => (
          <li key={example.id} className="flex flex-col gap-1.5 text-sm">
            <span className="flex flex-wrap items-center gap-2 text-xs">
              <b>{example.title}</b>
              <span className="text-muted-foreground">
                {example.customer} · «{example.said}»
              </span>
              <Badge variant={example.inside ? "success" : "outline"}>
                {example.inside ? "Dentro" : example.outside}
              </Badge>
            </span>
            <span className="self-start rounded-2xl rounded-tl-sm bg-primary-soft px-3 py-2 text-[13px] text-primary-soft-foreground">
              {example.sofi}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1 border-t pt-3 text-sm">
        <b>Lo que dice Sofi cuando le preguntan por tu política</b>
        <ul className="ml-4 list-disc text-muted-foreground">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </section>
  )
}
