import { Badge, Button, cn, Skeleton, toast } from "@odentia/ui"
import { ToggleGroup, ToggleGroupItem } from "@odentia/ui/components/toggle-group"
import {
  ConfirmDialog,
  type CountryCode,
  countryOptions,
  ErrorState,
  FormDrawer,
  FormFieldGroup,
  normalizeCountry,
  openSupportRequest,
  RadioChips,
  SkeletonRegion,
  TimeSelect,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CircleAlert, Info, Lock, Sparkles } from "lucide-react"
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react"
import {
  cleanRuc,
  hoursLabel,
  IGV_PERCENT,
  MAX_HOLD_HOURS,
  MIN_HOLD_HOURS,
  orderCode,
  REGIMES,
  RUC_REGIMES,
  rucKind,
  rucProblem,
  separatesTax,
  splitTax,
  TAX_COUNTRY,
  validRuc,
} from "../../api/src/store-rules"
import { ToggleField } from "./fields"
import { api, type MyStore } from "./lib/api"
import { DraftGuard } from "./lib/draft-guard"
import { shortCurrency } from "./lib/settings"
import { currencySymbol, fractionDigits, money } from "./lib/store"
import {
  type DataValues,
  invoiceBlockOf,
  isChanged,
  payloadOf,
  problemsOf,
  SERVER_FIELDS,
  type StoreProfile,
  valuesOf,
} from "./lib/store-details"
import { FormSection, UnsavedBar } from "./parts"
import { StoreHeader, useCurrencies, useStoreContext } from "./stores"
import { useZones, zoneLabel } from "./time"

/**
 * Configuración › Datos de la tienda (lienzo aprobado el 28 nov 2026): cinco grupos cortos (tu
 * negocio, impuestos, moneda, contacto y pedidos) y un solo «Guardar». Nada de lo nuevo es
 * obligatorio. Las reglas las decide el servidor (`apps/api/src/store-details.ts`); la pantalla
 * avisa mientras se escribe con las mismas (`store-rules.ts`). La dirección del local vive en
 * Entregas y el horario en Sofi: aquí se ven y se enlazan.
 */

const PROFILE_KEY = (storeId: string) => ["store-details", storeId]

/** «Soles (S/)»: la moneda y su símbolo. */
const currencyName = (code: string): string => `${shortCurrency(code)} (${currencySymbol(code)})`

const countryName = (code: string): string =>
  countryOptions(code as CountryCode, undefined, "es").find((c) => c.value === code)?.label ?? code

export function StoreDataPage() {
  const { store } = useStoreContext()
  const canEdit = store.permissions.includes("settings")
  /** Lo que se dice después de cambiar la moneda, hasta «Entendido». */
  const [notice, setNotice] = useState<string | null>(null)
  const profile = useQuery({
    queryKey: PROFILE_KEY(store.id),
    queryFn: () =>
      api<{ details: StoreProfile }>(`/api/stores/${store.id}/details`).then((r) => r.details),
  })
  // El formulario se vuelve a abrir con lo guardado (al guardar, o si cambió en otra pestaña) solo
  // si no hay nada escrito sin guardar: con un borrador, se queda como está.
  const dirty = useRef(false)
  const [opens, setOpens] = useState(0)
  const [opened, setOpened] = useState("")
  const latest = profile.data ? JSON.stringify(valuesOf(profile.data)) : ""
  if (latest !== opened && !dirty.current) setOpened(latest)
  return (
    <>
      <StoreHeader
        title="Datos de la tienda"
        subtitle="Quién eres, cómo te encuentran y cómo se cuentan tus ventas. Tu RUC y tu contacto son opcionales."
      />
      {notice ? (
        <p
          role="status"
          className="flex max-w-2xl flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm"
        >
          <CircleAlert aria-hidden className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1 basis-56">{notice}</span>
          <InlineLink to={`/s/${store.id}/catalog`}>Revisar mis precios</InlineLink>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => setNotice(null)}
          >
            Entendido
          </Button>
        </p>
      ) : null}
      {profile.isPending ? (
        <SkeletonRegion
          message="Cargando los datos de tu tienda"
          className="flex max-w-2xl flex-col gap-5"
        >
          {[0, 1, 2].map((card) => (
            <div key={card} className="elevated flex flex-col gap-4 rounded-xl border bg-card p-5">
              <Skeleton className="h-5 w-1/3" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ))}
        </SkeletonRegion>
      ) : !profile.data ? (
        <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
      ) : canEdit ? (
        <DataForm
          key={`${opens}|${opened}`}
          store={store}
          profile={profile.data}
          dirtyRef={dirty}
          onReopen={() => {
            dirty.current = false
            setOpens((n) => n + 1)
          }}
          onCurrencyChanged={setNotice}
        />
      ) : (
        <ReadOnlyData profile={profile.data} />
      )}
    </>
  )
}

/** Los días de la semana, ISO 8601: 1 = lunes … 7 = domingo. */
const WEEK = [
  { value: 1, short: "Lun", label: "Lunes" },
  { value: 2, short: "Mar", label: "Martes" },
  { value: 3, short: "Mié", label: "Miércoles" },
  { value: 4, short: "Jue", label: "Jueves" },
  { value: 5, short: "Vie", label: "Viernes" },
  { value: 6, short: "Sáb", label: "Sábado" },
  { value: 7, short: "Dom", label: "Domingo" },
]

function InlineLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="inline-flex min-h-11 items-center rounded-md font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 sm:min-h-0"
    >
      {children}
    </Link>
  )
}

/** Un dato que no se escribe aquí: su nombre, su valor y una línea. */
function Row({ label, value, children }: { label: string; value?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {value ? <span className="text-sm font-semibold break-words">{value}</span> : null}
      {children ? <div className="text-sm text-muted-foreground">{children}</div> : null}
    </div>
  )
}

function DataForm({
  store,
  profile,
  dirtyRef,
  onReopen,
  onCurrencyChanged,
}: {
  store: MyStore
  profile: StoreProfile
  /** Se anota aquí si hay algo sin guardar. */
  dirtyRef: RefObject<boolean>
  /** Vuelve a abrir el formulario con lo guardado: al guardar y al descartar. */
  onReopen: () => void
  onCurrencyChanged: (notice: string) => void
}) {
  const queryClient = useQueryClient()
  const id = useId()
  // Lo guardado cuando se abrió: con eso se compara, así solo viaja lo que esta persona cambió.
  const [saved] = useState(() => valuesOf(profile))
  /** El RUC válido al que pertenecen la razón social y la dirección escritas. */
  const lastRuc = useRef(saved.taxId)
  const zones = useZones(store.timeZone)
  const currencies = useCurrencies()
  const [help, setHelp] = useState(false)
  /** El cambio de moneda que espera su «Cambiar moneda». */
  const [asking, setAsking] = useState<{ to: string; answer: (yes: boolean) => void } | null>(null)
  const form = useAppForm({
    defaultValues: saved,
    onSubmit: async ({ value }) => {
      const currency = value.currency
      if (currency !== saved.currency) {
        const yes = await new Promise<boolean>((answer) => setAsking({ to: currency, answer }))
        setAsking(null)
        if (!yes) return
      }
      await api(`/api/stores/${store.id}/details`, {
        method: "PATCH",
        body: payloadOf(value, saved),
      })
      if (currency !== saved.currency)
        onCurrencyChanged(
          `La moneda ahora es ${currencyName(currency)}. ${
            profile.products > 0
              ? `Revisa tus precios: ${profile.products === 1 ? "tu producto conserva su cifra" : `tus ${profile.products} productos conservan su cifra`} anterior.`
              : "Revisa tus precios y tus envíos."
          }`,
        )
      toast.success("Datos de la tienda guardados")
      // El nombre, la moneda, la hora y los impuestos se leen en toda la app: se vuelve a pedir.
      await queryClient.invalidateQueries()
      onReopen()
    },
  })
  const surface = useFormSurface(form, { fieldMap: SERVER_FIELDS })
  // Cada campo revisa lo suyo: al guardar salen todos a la vez, aunque otro ya esté mal. Va al
  // escribir y no solo al guardar: así el aviso no se borra al salir del campo si sigue mal (la
  // pantalla saltaría bajo el dedo) y se va en cuanto se corrige.
  const check = (name: keyof DataValues) => ({
    onChange: () => problemsOf(form.state.values)[name],
  })
  const values = useStore(form.store, (state) => state.values)
  /** Por qué no se puede dar factura con lo que dice ahora el formulario (no solo lo guardado). */
  const invoiceBlock = invoiceBlockOf(values)
  // Sin RUC o en Nuevo RUS se apaga en el formulario, como lo apaga el servidor al guardar.
  useEffect(() => {
    if (invoiceBlock && form.getFieldValue("issuesInvoices"))
      form.setFieldValue("issuesInvoices", false)
  }, [invoiceBlock, form])
  /** El campo de la moneda ya dice lo que pasa (se salió de él o se quiso guardar). */
  const currencySaid = useStore(form.store, (state) => {
    const meta = state.fieldMeta.currency
    return Boolean(meta?.errors.length && (meta.isBlurred || state.submissionAttempts > 0))
  })
  /** A una moneda con otros decimales no se pasa con cifras puestas: ni se pide confirmarlo. */
  const otherDecimals = (to: string) =>
    profile.hasAmounts && fractionDigits(to) !== fractionDigits(saved.currency)
  const changed = isChanged(values, saved)
  dirtyRef.current = changed
  const locked = profile.sales > 0
  const decimalsProblem = otherDecimals(values.currency)
  const base = `/s/${store.id}`

  return (
    <>
      <DraftGuard dirty={changed && !surface.isSubmitting} />
      <form
        noValidate
        aria-label="Datos de la tienda"
        onSubmit={surface.onSubmit}
        // En el teléfono, todo lo que se toca mide 44 px.
        className="flex max-w-2xl min-w-0 flex-col gap-5 max-sm:[&_button[aria-haspopup]]:h-11 max-sm:[&_input:not([type=radio])]:h-11"
      >
        <FormSection title="Tu negocio" className="gap-5 sm:gap-5">
          <form.AppField name="name" validators={check("name")}>
            {(field) => (
              <field.TextField
                label="Nombre de la tienda"
                id={`${id}-name`}
                maxLength={80}
                description={
                  <>
                    Así se llama en gestorIA y en lo que te cobramos, y es el que ve tu clienta si
                    no pones otro en <InlineLink to={`${base}/settings/brand`}>Tu marca</InlineLink>
                    .
                  </>
                }
              />
            )}
          </form.AppField>
          <div className="grid gap-5 sm:grid-cols-2">
            <form.AppField name="country">
              {(field) => (
                // El nombre del país, no el prefijo del teléfono: aquí se elige dónde vende.
                <field.SelectField
                  label="País de tu tienda"
                  id={`${id}-country`}
                  options={countryOptions(field.state.value as CountryCode, undefined, "es").map(
                    (c) => ({ value: c.value, label: c.label }),
                  )}
                  description="Con él sabemos qué impuestos aplican."
                />
              )}
            </form.AppField>
            <form.AppField name="timeZone">
              {(field) => (
                <field.SelectField
                  label="Hora de la tienda"
                  id={`${id}-time-zone`}
                  options={zones}
                  description="Con ella se cuentan «hoy», «mañana», los reportes y las promociones."
                />
              )}
            </form.AppField>
          </div>
        </FormSection>

        <FormSection
          title="Impuestos"
          description="Para que tus reportes y tus pedidos hablen como tu contador. Puedes vender igual sin esto."
          className="gap-5 sm:gap-5"
        >
          {values.country !== TAX_COUNTRY ? (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
              Por ahora gestorIA separa impuestos solo en Perú. Tus precios se muestran tal cual los
              pones.
            </p>
          ) : (
            <>
              <form.AppField name="hasRuc">
                {(field) => (
                  <field.Group legend="¿Tienes RUC?">
                    {(control) => (
                      <>
                        <RadioChips
                          id={control.id}
                          aria-label="¿Tienes RUC?"
                          aria-describedby={`${id}-no-ruc ${control.describedBy ?? ""}`}
                          invalid={control.invalid}
                          className="max-sm:[&_label]:min-h-11"
                          value={field.state.value}
                          options={[
                            { value: "no" as const, label: "Todavía no tengo RUC" },
                            { value: "yes" as const, label: "Sí, tengo RUC" },
                          ]}
                          onChange={(next) => field.handleChange(next)}
                        />
                        <p id={`${id}-no-ruc`} className="text-sm text-muted-foreground">
                          Muchas tiendas empiezan sin RUC y venden igual. Cuando lo tengas, vuelve
                          aquí.
                        </p>
                      </>
                    )}
                  </field.Group>
                )}
              </form.AppField>

              {values.hasRuc === "yes" ? (
                <>
                  <form.AppField
                    name="taxId"
                    validators={check("taxId")}
                    listeners={{
                      // La razón social y la dirección son de un RUC: con otro, no se arrastran.
                      onChange: ({ value }) => {
                        const ruc = cleanRuc(value)
                        if (!validRuc(ruc) || ruc === lastRuc.current) return
                        const mine = ruc === saved.taxId
                        // El primero que se escribe no borra nada: todavía no había otro.
                        if (lastRuc.current) {
                          form.setFieldValue("legalName", mine ? saved.legalName : "")
                          form.setFieldValue("fiscalAddress", mine ? saved.fiscalAddress : "")
                        }
                        lastRuc.current = ruc
                        if (rucKind(ruc) === "business" && form.getFieldValue("regime") === "rus")
                          form.setFieldValue("regime", null)
                      },
                    }}
                  >
                    {(field) => {
                      // Con las 11 cifras se dice enseguida, sin esperar a que salga del campo
                      // (al salir, o al guardar, lo dice el campo).
                      const typed =
                        !field.state.meta.isBlurred && form.state.submissionAttempts === 0
                      const now =
                        typed && cleanRuc(field.state.value).length >= 11
                          ? rucProblem(field.state.value)
                          : undefined
                      return (
                        <field.TextField
                          label="Tu RUC"
                          id={`${id}-ruc`}
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={14}
                          placeholder="11 cifras"
                          description={
                            now ? (
                              <span role="alert" className="text-danger">
                                {now}
                              </span>
                            ) : (
                              "Lo revisamos mientras escribes."
                            )
                          }
                        />
                      )
                    }}
                  </form.AppField>
                  {validRuc(values.taxId) ? (
                    <>
                      <Badge variant="soft" className="-mt-2 w-fit">
                        {rucKind(values.taxId) === "person"
                          ? "Persona natural (RUC 10)"
                          : "Empresa (RUC 20)"}
                      </Badge>
                      <form.AppField name="legalName">
                        {(field) => (
                          <field.TextField
                            label="Razón social (opcional)"
                            id={`${id}-legal-name`}
                            maxLength={160}
                          />
                        )}
                      </form.AppField>
                      <form.AppField name="fiscalAddress">
                        {(field) => (
                          <field.TextField
                            label="Dirección fiscal (opcional)"
                            id={`${id}-fiscal-address`}
                            maxLength={250}
                            description="No sale en tu tienda ni se la mostramos a tus clientas. La ven quienes configuran la tienda y soporte, si lo dejas entrar."
                          />
                        )}
                      </form.AppField>
                      <form.AppField name="regime" validators={check("regime")}>
                        {(field) => (
                          <div className="flex flex-col gap-2">
                            <field.Group legend="¿En qué régimen estás?">
                              {(control) => (
                                <>
                                  <RadioChips
                                    id={control.id}
                                    aria-label="¿En qué régimen estás?"
                                    aria-describedby={control.describedBy}
                                    invalid={control.invalid}
                                    className="max-sm:[&_label]:min-h-11"
                                    value={field.state.value}
                                    options={RUC_REGIMES.filter(
                                      (r) => !(r === "rus" && rucKind(values.taxId) === "business"),
                                    ).map((r) => ({ value: r, label: REGIMES[r].label }))}
                                    onChange={(next) => field.handleChange(next)}
                                  />
                                  {rucKind(values.taxId) === "business" ? (
                                    <p className="text-sm text-muted-foreground">
                                      Las empresas (RUC 20) no pueden estar en Nuevo RUS, por eso no
                                      aparece.
                                    </p>
                                  ) : null}
                                </>
                              )}
                            </field.Group>
                            <Button
                              type="button"
                              variant="link"
                              className="h-auto min-h-11 w-fit p-0 sm:min-h-0"
                              onClick={() => setHelp(true)}
                            >
                              ¿No sabes cuál es el tuyo?
                            </Button>
                          </div>
                        )}
                      </form.AppField>
                    </>
                  ) : null}
                </>
              ) : null}

              <TaxExample
                regime={
                  values.hasRuc === "no"
                    ? "no_ruc"
                    : values.hasRuc === "yes" && validRuc(values.taxId)
                      ? values.regime
                      : null
                }
                currency={values.currency}
                code={orderCode(values.prefix.trim().toUpperCase() || null, profile.nextNumber)}
                example={profile.example}
                missing={
                  values.hasRuc !== "yes"
                    ? "Elige una opción"
                    : validRuc(values.taxId)
                      ? "Elige tu régimen"
                      : "Escribe tu RUC y elige tu régimen"
                }
              />

              <form.AppField name="issuesInvoices">
                {() => (
                  <ToggleField
                    label="Doy factura"
                    disabled={invoiceBlock !== undefined}
                    description={
                      <>
                        Tu clienta verá «¿Necesitas factura?» al pagar. Los pedidos que la pidan
                        salen como «Falta facturar».
                        {invoiceBlock ? <span className="mt-1 block">{invoiceBlock}</span> : null}
                      </>
                    }
                  />
                )}
              </form.AppField>
            </>
          )}
        </FormSection>

        <FormSection title="Moneda" className="gap-5 sm:gap-5">
          {locked ? (
            <Row label="Moneda de tu tienda" value={currencyName(saved.currency)}>
              <p className="flex items-start gap-2">
                <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>
                  Está fija porque ya tienes{" "}
                  {profile.sales === 1
                    ? "1 pedido de una clienta"
                    : `${profile.sales} pedidos de clientas`}{" "}
                  (los de prueba no cuentan). Cambiarla mezclaría tus ventas en dos monedas y tus
                  reportes y tu caja ya no cuadrarían.
                </span>
              </p>
              <Button
                type="button"
                variant="link"
                className="h-auto min-h-11 w-fit p-0 pl-6 sm:min-h-0"
                onClick={() =>
                  openSupportRequest("Mi tienda ya tiene ventas y necesito otra moneda: ")
                }
              >
                Si de verdad la necesitas, escríbenos desde la Ayuda y vemos tu caso
              </Button>
            </Row>
          ) : (
            <>
              <form.AppField
                name="currency"
                validators={{
                  onChange: ({ value }) =>
                    otherDecimals(value)
                      ? `Con precios o envíos ya puestos no se puede pasar a ${currencyName(value)}: usa otra cantidad de decimales y tus cifras cambiarían.`
                      : undefined,
                }}
              >
                {(field) => (
                  <field.SelectField
                    label="Moneda de tu tienda"
                    id={`${id}-currency`}
                    options={currencies.map((c) => ({
                      value: c.code,
                      label: currencyName(c.code),
                    }))}
                    description={
                      profile.testOrders > 0
                        ? `Puedes cambiarla porque todavía no vendes. ${profile.testOrders === 1 ? "Tu pedido de prueba no cuenta" : `Tus ${profile.testOrders} pedidos de prueba no cuentan`}.`
                        : "Puedes cambiarla porque todavía no vendes. Con tu primera venta queda fija."
                    }
                  />
                )}
              </form.AppField>
              {values.currency !== saved.currency && !(decimalsProblem && currencySaid) ? (
                <p
                  role="status"
                  className={cn(
                    "flex items-start gap-2 rounded-lg p-3 text-sm",
                    decimalsProblem ? "bg-danger-soft" : "bg-warning-soft",
                  )}
                >
                  <CircleAlert
                    aria-hidden
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      decimalsProblem ? "text-danger" : "text-warning",
                    )}
                  />
                  <span>
                    {decimalsProblem ? (
                      <>
                        Con precios o envíos ya puestos no se puede pasar a{" "}
                        {currencyName(values.currency)}: usa otra cantidad de decimales y tus cifras
                        cambiarían.
                      </>
                    ) : (
                      <>
                        Tus precios <b>no se convierten solos</b>
                        {profile.example
                          ? `: lo que hoy dice ${money(profile.example.priceCents, saved.currency)} diría ${money(profile.example.priceCents, values.currency)}.`
                          : "."}{" "}
                        Te pediré que los revises.
                        {profile.wallets && values.currency !== "PEN"
                          ? " Yape y Plin cobran en soles."
                          : ""}
                      </>
                    )}
                  </span>
                </p>
              ) : null}
            </>
          )}
        </FormSection>

        <FormSection
          title="Contacto"
          description="Para que tu clienta te escriba o te encuentre: Sofi se lo da si lo pide, y va al pie de la página de cada producto. Todo es opcional."
          className="gap-5 sm:gap-5"
        >
          <form.AppField name="whatsapp">
            {(field) => (
              <field.PhoneField
                label="WhatsApp de ventas"
                id={`${id}-whatsapp`}
                defaultCountry={normalizeCountry(values.country) as CountryCode | undefined}
                description="El número al que tu clienta te escribe. Se guarda con su código de país."
              />
            )}
          </form.AppField>
          <form.AppField name="email" validators={check("email")}>
            {(field) => (
              <field.TextField
                label="Correo de la tienda"
                id={`${id}-email`}
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
              />
            )}
          </form.AppField>
          <div className="grid gap-5 sm:grid-cols-3">
            {(
              [
                ["instagram", "Instagram"],
                ["tiktok", "TikTok"],
                ["facebook", "Facebook"],
              ] as const
            ).map(([name, label]) => (
              <form.AppField key={name} name={name} validators={check(name)}>
                {(field) => (
                  <field.TextField
                    label={label}
                    id={`${id}-${name}`}
                    placeholder="@tutienda"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                )}
              </form.AppField>
            ))}
          </div>
          <Row label="Tienda física">
            {profile.pickups.length > 0 ? (
              <>
                {profile.pickups.map((pickup) => (
                  <p key={pickup.name} className="break-words">
                    <b className="text-foreground">{pickup.name}</b>
                    {pickup.details ? ` · ${pickup.details}` : ""}
                  </p>
                ))}
                <p>
                  Se cambia en{" "}
                  <InlineLink to={`${base}/settings/delivery`}>
                    Entregas › Recojo en tienda
                  </InlineLink>
                </p>
              </>
            ) : (
              <p>
                ¿Tus clientas recogen en un local? Ponlo en{" "}
                <InlineLink to={`${base}/settings/delivery`}>
                  Entregas › Recojo en tienda
                </InlineLink>{" "}
                y aquí lo verás.
              </p>
            )}
          </Row>
          {/* El horario de atención (decisión 10 de «gestorIA · Sofi, solo lo suyo»): es un dato de
              la tienda y se cambia aquí. Sofi lo usa para decir cuándo responde una persona; qué
              hace fuera de él se elige en Sofi. No es el horario en que Sofi escribe primero
              (ese es de Argos). */}
          <form.AppField name="hoursOn">
            {() => (
              <ToggleField
                label="Horario de atención"
                description={
                  <>
                    Con él, Sofi dice cuándo responde una persona. Qué hace fuera de él se elige en{" "}
                    <InlineLink to={`${base}/sofi`}>Sofi</InlineLink>.
                  </>
                }
              />
            )}
          </form.AppField>
          {values.hoursOn ? (
            <>
              <form.AppField name="days" validators={check("days")}>
                {(field) => (
                  <FormFieldGroup legend="Días de atención">
                    {(control) => (
                      <ToggleGroup
                        aria-label="Días de atención"
                        aria-describedby={control.describedBy}
                        multiple
                        spacing={1}
                        className="flex-wrap"
                        value={field.state.value.map(String)}
                        onValueChange={(next: unknown[]) =>
                          field.handleChange(
                            next
                              .map(Number)
                              .filter((d) => d >= 1 && d <= 7)
                              .sort((a, b) => a - b),
                          )
                        }
                      >
                        {WEEK.map((day) => (
                          <ToggleGroupItem
                            key={day.value}
                            value={String(day.value)}
                            aria-label={day.label}
                            variant="outline"
                            className="min-h-11 min-w-12 rounded-full aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground sm:min-h-9"
                          >
                            {day.short}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    )}
                  </FormFieldGroup>
                )}
              </form.AppField>
              <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
                <form.AppField name="from">
                  {(field) => (
                    <field.Control label="Desde">
                      {(control) => (
                        <TimeSelect
                          id={control.id}
                          aria-describedby={control.describedBy}
                          invalid={control.invalid}
                          value={field.state.value}
                          onChange={(next) => field.handleChange(next)}
                        />
                      )}
                    </field.Control>
                  )}
                </form.AppField>
                <form.AppField name="to" validators={check("to")}>
                  {(field) => (
                    <field.Control label="Hasta">
                      {(control) => (
                        <TimeSelect
                          id={control.id}
                          aria-describedby={control.describedBy}
                          invalid={control.invalid}
                          value={field.state.value}
                          onChange={(next) => field.handleChange(next)}
                        />
                      )}
                    </field.Control>
                  )}
                </form.AppField>
              </div>
            </>
          ) : null}
        </FormSection>

        <FormSection title="Pedidos" className="gap-5 sm:gap-5">
          <div className="flex flex-col gap-2">
            <form.AppField
              name="prefix"
              validators={check("prefix")}
              listeners={{
                onChange: ({ value, fieldApi }) => {
                  const letters = value.toUpperCase().replace(/[^A-Z]/g, "")
                  if (letters !== value) fieldApi.setValue(letters)
                },
              }}
            >
              {(field) => (
                <field.TextField
                  label="Letras del número de pedido (opcional)"
                  id={`${id}-prefix`}
                  maxLength={4}
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  description="De 2 a 4 letras. Solo cambian los pedidos nuevos: el número sigue y los que ya tienes conservan el suyo."
                />
              )}
            </form.AppField>
            {!values.prefix && profile.suggestedPrefix ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-fit"
                onClick={() => form.setFieldValue("prefix", profile.suggestedPrefix ?? "")}
              >
                <Sparkles aria-hidden />
                Usar «{profile.suggestedPrefix}», las iniciales de tu tienda
              </Button>
            ) : null}
          </div>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            Tu próximo pedido:
            <Badge variant="soft" className="font-mono text-sm">
              {orderCode(values.prefix.length >= 2 ? values.prefix : null, profile.nextNumber)}
            </Badge>
            <span className="text-muted-foreground">
              en el cobro, en el despacho y en lo que ve tu clienta.
            </span>
          </p>
          <form.AppField name="holdHours" validators={check("holdHours")}>
            {(field) => (
              <field.TextField
                label="Horas de separado"
                id={`${id}-holdHours`}
                inputMode="numeric"
                maxLength={2}
                description={`De ${MIN_HOLD_HOURS} a ${MAX_HOLD_HOURS}. Es lo que un pedido por pagar le guarda a tu clienta lo que lleva; si no paga, se anula solo. Vale para los pedidos nuevos.`}
              />
            )}
          </form.AppField>
          <Row label="Cuánto dura un precio negociado" value="24 horas">
            Cuando Sofi acuerda un precio con tu clienta, vale 24 horas, o tus horas de separado si
            son menos. Por ahora no se cambia.
          </Row>
        </FormSection>

        {changed ? (
          <UnsavedBar error={surface.error} pending={surface.isSubmitting} onDiscard={onReopen} />
        ) : null}
      </form>

      <RegimeHelp open={help} onClose={() => setHelp(false)} />

      <ConfirmDialog
        open={asking !== null}
        variant="default"
        title={`¿Cambiar la moneda a ${asking ? currencyName(asking.to) : ""}?`}
        description={`Tus precios no se convierten solos: ${profile.products > 0 ? `${profile.products === 1 ? "tu producto conserva" : `tus ${profile.products} productos conservan`} la misma cifra con otra moneda` : "cada cifra queda igual con otra moneda"}. Revisa también tus envíos y tus cobros. Todavía no tienes ventas, por eso puedes hacerlo.`}
        confirmLabel="Cambiar moneda"
        cancelLabel="Mejor no"
        onClose={() => asking?.answer(false)}
        onConfirm={() => asking?.answer(true)}
      />
    </>
  )
}

/** Los cuatro regímenes, en una línea cada uno. */
function RegimeHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <FormDrawer
      open={open}
      onClose={onClose}
      title="¿Cuál es mi régimen?"
      description="Es la forma en que pagas tus impuestos. Si no lo sabes, pregúntale a tu contador o mira tu constancia de inscripción."
      onSubmit={(event) => {
        event.preventDefault()
        onClose()
      }}
      hideSubmit
      cancelLabel="Cerrar"
    >
      <ul className="flex flex-col divide-y text-sm">
        {RUC_REGIMES.map((regime) => (
          <li key={regime} className="flex flex-col gap-1 py-3 first:pt-0">
            <b>{REGIMES[regime].label}</b>
            <span>{REGIMES[regime].short}.</span>
            <span className="text-muted-foreground">
              {REGIMES[regime].separates
                ? `Cobras IGV (${IGV_PERCENT} %).`
                : "No cobras IGV aparte."}{" "}
              {REGIMES[regime].receipts}. {REGIMES[regime].who}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted-foreground">
        Los topes de ventas de cada régimen cambian cada año: confírmalos con tu contador o en SUNAT
        antes de decidir.
      </p>
    </FormDrawer>
  )
}

/** «Así se verá»: el precio, el resumen de un pedido y Reportes, con un ejemplo de la tienda. */
function TaxExample({
  regime,
  currency,
  code,
  example,
  missing,
}: {
  regime: string | null
  currency: string
  code: string
  example: StoreProfile["example"]
  /** Lo que falta responder para mostrar el ejemplo. */
  missing: string
}) {
  if (!regime)
    return (
      <p className="flex items-start gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
        <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0" />
        {missing} y te muestro cómo se verán tus precios, tus pedidos y tus reportes.
      </p>
    )
  const unit = 10 ** fractionDigits(currency)
  const name = example?.name ?? "Tu producto"
  const price = example?.priceCents ?? 100 * unit
  const delivery = 10 * unit
  const total = price + delivery
  const split = separatesTax(regime) ? splitTax(total) : null
  const taxLines = split ? (
    <>
      <Line label="Sin IGV" value={money(split.baseCents, currency)} muted />
      <Line label={`IGV (${IGV_PERCENT} %)`} value={money(split.taxCents, currency)} muted />
    </>
  ) : null
  return (
    <div className="flex flex-col gap-3">
      <p className="flex items-start gap-2 text-sm">
        <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          <b>Así se verá, con un ejemplo.</b>{" "}
          {split
            ? `Tus precios ya incluyen el IGV (${IGV_PERCENT} %): lo que ve tu clienta es lo que paga. El IGV se separa solo en tus pedidos y reportes.`
            : "Tus precios son finales y nada de esto frena tus ventas. No se separa ningún impuesto."}
        </span>
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <ExampleCard title="Lo que ve tu clienta">
          <span className="break-words">{name}</span>
          <b className="text-lg">{money(price, currency)}</b>
          <span className="text-xs text-muted-foreground">
            {split ? "Con el IGV incluido." : "Tu precio final."}
          </span>
        </ExampleCard>
        <ExampleCard title={`Resumen del pedido ${code}`}>
          <Line label={name} value={money(price, currency)} />
          <Line label="Envío" value={money(delivery, currency)} />
          {taxLines}
          <Line label="Total" value={money(total, currency)} strong />
        </ExampleCard>
        <ExampleCard title="Reportes">
          <Line label="Vendido y cobrado" value={money(total, currency)} strong />
          {taxLines ?? (
            <span className="text-xs text-muted-foreground">Sin separar impuestos.</span>
          )}
        </ExampleCard>
      </div>
    </div>
  )
}

function ExampleCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border p-3 text-sm">
      <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </span>
      {children}
    </div>
  )
}

function Line({
  label,
  value,
  muted,
  strong,
}: {
  label: string
  value: string
  muted?: boolean
  strong?: boolean
}) {
  return (
    <span
      className={cn(
        "flex justify-between gap-3",
        muted && "text-muted-foreground",
        strong && "border-t pt-1 font-semibold",
      )}
    >
      <span className="min-w-0 break-words">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </span>
  )
}

/** Lo que mira soporte de gestorIA, sin cambiar nada (ADR 0214). */
function ReadOnlyData({ profile }: { profile: StoreProfile }) {
  const { tax, contact } = profile
  const regime =
    tax.regime === null
      ? "Sin decir"
      : tax.regime === "no_ruc"
        ? "Todavía no tiene RUC"
        : REGIMES[tax.regime].label
  const socials = [
    contact.instagram ? `Instagram @${contact.instagram}` : null,
    contact.tiktok ? `TikTok @${contact.tiktok}` : null,
    contact.facebook ? `Facebook @${contact.facebook}` : null,
  ].filter(Boolean)
  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <FormSection title="Tu negocio" className="gap-5 sm:gap-5">
        <Row label="Nombre de la tienda" value={profile.name} />
        <Row
          label="País de tu tienda"
          value={profile.country ? countryName(profile.country) : "Sin poner"}
        />
        <Row label="Hora de la tienda" value={zoneLabel(profile.timeZone)} />
      </FormSection>
      <FormSection title="Impuestos" className="gap-5 sm:gap-5">
        <Row label="Régimen" value={regime} />
        {tax.taxId ? <Row label="RUC" value={tax.taxId} /> : null}
        {tax.legalName ? <Row label="Razón social" value={tax.legalName} /> : null}
        {tax.fiscalAddress ? <Row label="Dirección fiscal" value={tax.fiscalAddress} /> : null}
        <Row label="Doy factura" value={tax.issuesInvoices ? "Sí" : "No"} />
      </FormSection>
      <FormSection title="Moneda" className="gap-5 sm:gap-5">
        <Row label="Moneda de la tienda" value={currencyName(profile.currency)}>
          {profile.sales > 0
            ? "Fija: la tienda ya tiene pedidos de clientas."
            : "Todavía sin ventas."}
        </Row>
      </FormSection>
      <FormSection title="Contacto" className="gap-5 sm:gap-5">
        <Row label="WhatsApp de ventas" value={contact.whatsapp ?? "Sin poner"} />
        <Row label="Correo de la tienda" value={contact.email ?? "Sin poner"} />
        <Row label="Redes" value={socials.length ? socials.join(" · ") : "Sin poner"} />
        <Row
          label="Tienda física"
          value={
            profile.pickups.length
              ? profile.pickups.map((p) => p.name).join(" · ")
              : "Sin recojo en tienda"
          }
        />
      </FormSection>
      <FormSection title="Pedidos" className="gap-5 sm:gap-5">
        <Row label="Próximo pedido" value={orderCode(profile.orderPrefix, profile.nextNumber)} />
        <Row label="Horas de separado" value={hoursLabel(profile.holdHours)} />
      </FormSection>
    </div>
  )
}
