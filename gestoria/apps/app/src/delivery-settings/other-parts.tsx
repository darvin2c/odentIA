import { Badge, Button, cn, FieldGroup } from "@shared/ui"
import {
  clearSubmitErrors,
  clockMinutes,
  FormDrawer,
  RadioChips,
  setSubmitErrors,
  TimeSelect,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { Link } from "@tanstack/react-router"
import {
  AlertTriangle,
  Check,
  Clock,
  Info,
  Package,
  Pencil,
  Plus,
  Store,
  Trash2,
} from "lucide-react"
import { type ElementType, type ReactNode, useId, useState } from "react"
import { z } from "zod"
import { MoneyInput } from "../fields"
import { api } from "../lib/api"
import { onDeliverySummaryLine } from "../lib/payment-methods"
import {
  type DeliveryMethod,
  type Freight,
  money,
  moneyInput,
  type OpeningHours,
  type ReadyIn,
  readMoney,
} from "../lib/store"
import {
  AGENCY_SITES,
  type DeliverySetup,
  FAILED_TRIP_TEXT,
  hoursText,
  methodBody,
  READY_TEXT,
  rangeText,
  WEEKDAYS,
} from "../lib/zones"
import { useStoreContext } from "../stores"
import { PATHS, useRefresh, useSaveMethod } from "./data"
import { SofiWillSay, saved, ZoneChips } from "./pieces"
import { RulesDrawer } from "./rules"

/**
 * Lo demás de Entregas (lienzo «Entregas con un mapa real», tablero 7; decisiones 16, 17 y 19):
 * las reglas, el recojo en tienda, el envío por agencia y las franjas, cada parte en su cajón con
 * su «Guardar». Lo que cambia el dinero o lo que ve la clienta se confirma en el cajón, nunca en un
 * toque. Cada cajón dice, antes de guardar, lo que dirá Sofi con lo que se escribió: lo calcula el
 * servidor con las mismas reglas de su herramienta.
 */

export type Part = "rules" | "pickup" | "agency" | "slots"

const listText = (xs: string[]) =>
  xs.length > 1 ? `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}` : (xs[0] ?? "")
const toClock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`

function PartCard({
  id,
  title,
  icon: Icon,
  state,
  onEdit,
  editLabel = "Editar",
  canEdit,
  className,
  children,
}: {
  id: string
  title: string
  icon: ElementType
  state?: ReactNode
  onEdit: () => void
  editLabel?: string
  canEdit: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <h2 id={id} className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold">
          <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0">{title}</span>
        </h2>
        {state}
        {canEdit ? (
          <Button variant="outline" size="sm" className="min-h-11 shrink-0" onClick={onEdit}>
            <Pencil aria-hidden />
            {editLabel}
            <span className="sr-only">: {title}</span>
          </Button>
        ) : null}
      </div>
      {children}
    </section>
  )
}

function Facts({ children }: { children: ReactNode }) {
  return (
    <dl className="grid gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">{children}</dl>
  )
}
function Fact({ t, children }: { t: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground max-sm:-mb-1.5">{t}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  )
}

/* ------------------------------------------------------------------------ las tarjetas */

export function OtherParts({
  setup,
  fleet,
  pickup,
  agency,
  canEdit,
  opened,
  onOpen,
}: {
  setup: DeliverySetup
  fleet: DeliveryMethod | null
  pickup: DeliveryMethod | null
  agency: DeliveryMethod | null
  canEdit: boolean
  opened: Part | null
  onOpen: (part: Part | null) => void
}) {
  const { store } = useStoreContext()
  const zones = fleet?.cost === "by_zone" ? fleet.zones : []
  const freeIn = zones.filter((z) => z.freeShipping)
  const payIn = zones.filter((z) => z.payOnDelivery)
  const payBefore = zones.filter((z) => !z.payOnDelivery)
  const close = () => onOpen(null)
  return (
    <div className="@container">
      <div className="grid gap-4 @3xl:grid-cols-2">
        <PartCard
          id="reglas"
          title="Reglas"
          icon={Check}
          canEdit={canEdit}
          onEdit={() => onOpen("rules")}
          className="@3xl:col-span-2"
        >
          <p className="-mt-1 text-sm text-muted-foreground">
            {zones.length ? "Tres reglas" : "Una regla"} de tu tienda. Sofi las dice antes de que la
            clienta pague.
          </p>
          <Facts>
            {zones.length ? (
              <Fact t="Envío gratis">
                {fleet?.freeFromCents == null ? (
                  "No das envío gratis"
                ) : (
                  <>
                    Desde {money(fleet.freeFromCents, store.currency)} de compra
                    <span className="block text-muted-foreground">
                      {freeIn.length === zones.length
                        ? "Vale en todas las zonas."
                        : freeIn.length
                          ? `Vale en ${listText(freeIn.map((z) => z.name))}; en ${listText(zones.filter((z) => !z.freeShipping).map((z) => z.name))}, no.`
                          : "No vale en ninguna zona."}
                    </span>
                  </>
                )}
              </Fact>
            ) : null}
            <Fact t="Si la clienta no está">{FAILED_TRIP_TEXT[setup.failedTrip]}</Fact>
            {zones.length ? (
              <Fact t="Pago al recibir">
                {!setup.onDelivery.enabled ? (
                  <>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-medium">Pago al recibir: apagado en Cobros</span>
                      {canEdit ? (
                        <Link
                          to="/s/$storeId/settings/payment-methods"
                          params={{ storeId: store.id }}
                          className="text-sm font-medium text-primary hover:underline"
                        >
                          Cambiar en Cobros
                        </Link>
                      ) : null}
                    </span>
                    <span className="block text-muted-foreground">
                      {payIn.length
                        ? `Tus zonas guardan sus marcas (${listText(payIn.map((z) => z.name))}).`
                        : "Ninguna zona está marcada."}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>{onDeliverySummaryLine(setup.onDelivery, store.currency)}</span>
                      {canEdit ? (
                        <Link
                          to="/s/$storeId/settings/payment-methods"
                          params={{ storeId: store.id }}
                          className="text-sm font-medium text-primary hover:underline"
                        >
                          Cambiar en Cobros
                        </Link>
                      ) : null}
                    </span>
                    <span className="block text-muted-foreground">
                      {payIn.length
                        ? `En ${listText(payIn.map((z) => z.name))}${payBefore.length ? `; en ${listText(payBefore.map((z) => z.name))}, paga antes.` : "."}`
                        : "En ninguna zona."}
                    </span>
                    {payIn.length > 0 && !setup.onDelivery.hasDoorMethod ? (
                      <p
                        role="status"
                        className="mt-2 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-soft-foreground"
                      >
                        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                        <span>
                          En la puerta no hay con qué cobrar: enciende efectivo o tu POS en Cobros.
                        </span>
                      </p>
                    ) : null}
                  </>
                )}
              </Fact>
            ) : null}
          </Facts>
        </PartCard>

        <PartCard
          id="pickup"
          title="Recojo en tienda"
          icon={Store}
          canEdit={canEdit}
          onEdit={() => onOpen("pickup")}
          editLabel={pickup ? "Editar" : "Agregar"}
          state={
            pickup ? (
              <Badge variant={pickup.isActive ? "outline" : "secondary"}>
                {!pickup.isActive
                  ? "Apagado"
                  : pickup.cost === "free"
                    ? "Gratis"
                    : pickup.cost === "fixed"
                      ? money(pickup.priceCents ?? 0, store.currency)
                      : "Encendido"}
              </Badge>
            ) : null
          }
        >
          {pickup ? (
            <>
              <Facts>
                <Fact t="Dirección">{pickup.details || "Sin dirección"}</Fact>
                <Fact t="Horario">
                  {pickup.openingHours.length
                    ? pickup.openingHours.map((h) => (
                        <span key={hoursText(h)} className="block">
                          {hoursText(h)}
                        </span>
                      ))
                    : "Sin horario"}
                </Fact>
                <Fact t="Listo en">
                  {pickup.readyIn ? READY_TEXT[pickup.readyIn] : "Sin decir"}
                </Fact>
                <Fact t="Pago al recoger">
                  {pickup.acceptsPayOnDelivery
                    ? setup.onDelivery.enabled
                      ? "Sí"
                      : "Sí (apagado en Cobros)"
                    : "No: paga antes"}
                </Fact>
              </Facts>
              {pickup.isActive ? null : (
                <p className="text-sm text-muted-foreground">Apagado: Sofi no lo ofrece.</p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Sin recojo en tienda: Sofi no lo ofrece.
            </p>
          )}
        </PartCard>

        <PartCard
          id="agency"
          title="Envío a provincia por agencia"
          icon={Package}
          canEdit={canEdit}
          onEdit={() => onOpen("agency")}
          editLabel={agency ? "Editar" : "Agregar"}
          state={agency && !agency.isActive ? <Badge variant="secondary">Apagado</Badge> : null}
        >
          {agency ? (
            <>
              <Facts>
                <Fact t="Agencias">
                  <span className="flex flex-wrap gap-1.5">
                    {agency.agencies.length
                      ? agency.agencies.map((a) => (
                          <Badge key={a} variant="outline">
                            {a}
                          </Badge>
                        ))
                      : "Sin elegir"}
                  </span>
                </Fact>
                <Fact t="El flete">
                  {agency.freight === "upfront"
                    ? `Lo cobras antes: ${money(agency.freightCents ?? 0, store.currency)}`
                    : agency.freight === "on_pickup"
                      ? "Lo paga la clienta al recoger"
                      : "Sin decir"}
                </Fact>
                <Fact t="Llevarlo">
                  {agency.cost === "fixed"
                    ? money(agency.priceCents ?? 0, store.currency)
                    : agency.cost === "negotiated"
                      ? "Se acuerda en el chat"
                      : "Gratis"}
                </Fact>
                <Fact t="Llega">{agency.eta || "Sin decir"}</Fact>
              </Facts>
              <p className="text-xs text-muted-foreground">
                Las agencias no dan una conexión: anotas el n.º de envío al marcar «Salió» y la
                clienta lo sigue en la web de la agencia.
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Sin envío a provincia: Sofi no lo ofrece.
            </p>
          )}
        </PartCard>

        <PartCard
          id="franjas"
          title="Franjas de entrega"
          icon={Clock}
          canEdit={canEdit}
          onEdit={() => onOpen("slots")}
          className="@3xl:col-span-2"
        >
          <p className="-mt-1 text-sm text-muted-foreground">
            Cada zona elige las suyas. En Despachos, cada día se ordena por franja; un pedido sin
            franja sale igual.
          </p>
          {setup.slots.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay franjas.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-xl border">
              {setup.slots.map((slot) => {
                const key = `${slot.start}-${slot.end}`
                const inZones = zones.filter((z) =>
                  z.slots.some((s) => `${s.start}-${s.end}` === key),
                )
                return (
                  <li
                    key={key}
                    className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <Clock aria-hidden className="size-3.5 text-muted-foreground" />
                      {rangeText(slot.start, slot.end)}
                    </span>
                    <span className="text-muted-foreground">
                      {inZones.length
                        ? `Vale en ${listText(inZones.map((z) => z.name))}`
                        : zones.length
                          ? "Ninguna zona la ofrece"
                          : "Para los pedidos de Despachos"}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </PartCard>
      </div>

      {opened === "rules" ? <RulesDrawer setup={setup} fleet={fleet} onClose={close} /> : null}
      {opened === "pickup" ? <PickupDrawer method={pickup} onClose={close} /> : null}
      {opened === "agency" ? <AgencyDrawer method={agency} onClose={close} /> : null}
      {opened === "slots" ? <SlotsDrawer setup={setup} fleet={fleet} onClose={close} /> : null}
    </div>
  )
}

/* ------------------------------------------------------------------------ el recojo */

interface HoursRow {
  days: number[]
  opens: string
  closes: string
}

function TimeField({
  form,
  name,
  label,
}: {
  // biome-ignore lint/suspicious/noExplicitAny: el campo de hora de cada formulario
  form: any
  name: string
  label: string
}) {
  return (
    <form.AppField name={name}>
      {(field: {
        state: { value: string }
        handleChange: (v: string) => void
        handleBlur: () => void
        Control: (props: {
          label: string
          className?: string
          children: (control: { id: string; invalid: boolean; describedBy?: string }) => ReactNode
        }) => ReactNode
      }) => (
        <field.Control label={label} className="w-36">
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
  )
}

function hoursOf(rows: HoursRow[]): OpeningHours[] {
  return rows.map((h) => ({
    days: [...h.days].sort((a, b) => a - b),
    opens: clockMinutes(h.opens) ?? 0,
    closes: clockMinutes(h.closes) ?? 0,
  }))
}

function PickupDrawer({
  method: now,
  onClose,
}: {
  method: DeliveryMethod | null
  onClose: () => void
}) {
  // La versión que se vio al abrir: si cambia en otra pestaña mientras tanto, guardar no la pisa.
  const [method] = useState(now)
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  const save = useSaveMethod(store.id)
  const activeId = useId()
  const readyId = useId()
  const payId = useId()
  const form = useAppForm({
    defaultValues: {
      active: (method?.isActive ?? true) ? "si" : "no",
      details: method?.details ?? "",
      hours: (method?.openingHours.length
        ? method.openingHours
        : [{ days: [1, 2, 3, 4, 5, 6], opens: 600, closes: 1140 }]
      ).map((h) => ({
        days: h.days,
        opens: toClock(h.opens),
        closes: toClock(h.closes),
      })) as HoursRow[],
      readyIn: (method?.readyIn ?? "2h") as ReadyIn,
      pay: (method?.acceptsPayOnDelivery ?? true) ? "si" : "no",
    },
    validators: {
      onSubmit: z
        .object({
          active: z.string(),
          details: z.string(),
          hours: z.array(
            z.object({ days: z.array(z.number()), opens: z.string(), closes: z.string() }),
          ),
          readyIn: z.custom<ReadyIn>(),
          pay: z.string(),
        })
        .superRefine((v, ctx) => {
          if (!v.details.trim())
            ctx.addIssue({ code: "custom", path: ["details"], message: "Escribe la dirección" })
          v.hours.forEach((h, i) => {
            const from = clockMinutes(h.opens)
            const to = clockMinutes(h.closes)
            if (h.days.length === 0)
              ctx.addIssue({
                code: "custom",
                path: [`hours[${i}].days`],
                message: "Elige los días",
              })
            if (from === null || to === null || from >= to)
              ctx.addIssue({
                code: "custom",
                path: [`hours[${i}].closes`],
                message: "Cierra después de abrir",
              })
          })
        }),
    },
    onSubmit: async ({ value }) => {
      const change = {
        details: value.details.trim(),
        openingHours: hoursOf(value.hours),
        readyIn: value.readyIn,
        acceptsPayOnDelivery: value.pay === "si",
        isActive: value.active === "si",
      }
      await save.mutateAsync(
        method
          ? { id: method.id, body: methodBody(method, change) }
          : {
              id: null,
              body: { ...change, name: "Recojo en tienda", type: "OnSitePickup", cost: "free" },
            },
      )
      await refresh()
      saved(
        change.isActive
          ? "Recojo guardado. Sofi ya lo dice así."
          : "Recojo apagado. Sofi ya no lo ofrece.",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: { acceptsPayOnDelivery: "pay", openingHours: "hours", isActive: "active" },
  })
  return (
    <FormDrawer
      {...surface}
      open
      title="Recojo en tienda"
      description="Gratis para la clienta. Sofi da la dirección y el horario."
      onClose={onClose}
      submitLabel="Guardar recojo"
    >
      <FieldGroup className="gap-6">
        <form.AppField name="active">
          {(field) => (
            <field.Group legend={<span id={activeId}>Sofi lo ofrece</span>}>
              {(control) => (
                <RadioChips
                  className="[&_label]:min-h-11"
                  id={control.id}
                  aria-labelledby={activeId}
                  value={field.state.value}
                  options={[
                    { value: "si", label: "Sí, lo ofrece" },
                    { value: "no", label: "Apagado" },
                  ]}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.AppField name="details">
          {(field) => (
            <field.TextField
              label="Dirección"
              placeholder="Jr. Gamarra 650, La Victoria · stand 214"
              maxLength={300}
            />
          )}
        </form.AppField>
        <form.AppField name="hours" mode="array">
          {(list) => (
            <list.Group legend="Horario">
              {() => (
                <div className="flex flex-col gap-3">
                  {list.state.value.map((_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: los horarios no tienen id
                    <div key={i} className="flex flex-col gap-3 rounded-lg border p-3">
                      <form.AppField name={`hours[${i}].days`}>
                        {(field) => (
                          <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
                            <legend className="sr-only">{`Días del horario ${i + 1}`}</legend>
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
                                        : [...field.state.value, day.value],
                                    )
                                  }
                                >
                                  {day.short}
                                </Button>
                              )
                            })}
                          </fieldset>
                        )}
                      </form.AppField>
                      <div className="flex flex-wrap items-end gap-3">
                        <TimeField form={form} name={`hours[${i}].opens`} label="Abre" />
                        <TimeField form={form} name={`hours[${i}].closes`} label="Cierra" />
                        {list.state.value.length > 1 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-11"
                            aria-label={`Quitar el horario ${i + 1}`}
                            onClick={() => list.removeValue(i)}
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                  {list.state.value.length < 7 ? (
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 self-start"
                      onClick={() => list.pushValue({ days: [7], opens: "10:00", closes: "14:00" })}
                    >
                      <Plus aria-hidden />
                      Otro horario
                    </Button>
                  ) : null}
                </div>
              )}
            </list.Group>
          )}
        </form.AppField>
        <form.AppField name="readyIn">
          {(field) => (
            <field.Group legend={<span id={readyId}>Listo para recoger en</span>}>
              {(control) => (
                <RadioChips
                  className="[&_label]:min-h-11"
                  id={control.id}
                  aria-labelledby={readyId}
                  value={field.state.value}
                  options={(Object.keys(READY_TEXT) as ReadyIn[]).map((value) => ({
                    value,
                    label: READY_TEXT[value],
                  }))}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.AppField name="pay">
          {(field) => (
            <field.Group
              legend={<span id={payId}>Pago al recoger</span>}
              description="Si no, la clienta paga antes de recoger."
            >
              {(control) => (
                <RadioChips
                  className="[&_label]:min-h-11"
                  id={control.id}
                  aria-labelledby={payId}
                  value={field.state.value}
                  options={[
                    { value: "si", label: "Acepta pago al recoger" },
                    { value: "no", label: "Paga antes" },
                  ]}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.Subscribe selector={(s) => s.values}>
          {(v) => (
            <SofiWillSay
              topics={["pickup"]}
              draft={{
                pickup: {
                  isActive: v.active === "si",
                  details: v.details.trim(),
                  openingHours: hoursOf(v.hours).filter((h) => h.days.length && h.opens < h.closes),
                  readyIn: v.readyIn,
                  acceptsPayOnDelivery: v.pay === "si",
                },
              }}
            />
          )}
        </form.Subscribe>
      </FieldGroup>
    </FormDrawer>
  )
}

/* ------------------------------------------------------------------------ la agencia */

const KNOWN_AGENCIES = Object.keys(AGENCY_SITES)

function AgencyDrawer({
  method: now,
  onClose,
}: {
  method: DeliveryMethod | null
  onClose: () => void
}) {
  // La versión que se vio al abrir: si cambia en otra pestaña mientras tanto, guardar no la pisa.
  const [method] = useState(now)
  const { store } = useStoreContext()
  const refresh = useRefresh(store.id)
  const save = useSaveMethod(store.id)
  const activeId = useId()
  const freightId = useId()
  const carryId = useId()
  const form = useAppForm({
    defaultValues: {
      active: (method?.isActive ?? true) ? "si" : "no",
      agencies: method?.agencies.filter((a) => KNOWN_AGENCIES.includes(a)) ?? [
        "Shalom",
        "Olva Courier",
      ],
      other: method?.agencies.filter((a) => !KNOWN_AGENCIES.includes(a)).join(", ") ?? "",
      freight: (method?.freight ?? "on_pickup") as Freight,
      freightAmount: moneyInput(method?.freightCents ?? null, store.currency),
      carry: (method && method.cost !== "fixed" ? "free" : "charge") as "free" | "charge",
      carryAmount: moneyInput(method?.priceCents ?? null, store.currency),
      eta: method?.eta ?? "De 2 a 4 días",
    },
    validators: {
      onSubmit: z
        .object({
          active: z.string(),
          agencies: z.array(z.string()),
          other: z.string(),
          freight: z.custom<Freight>(),
          freightAmount: z.string(),
          carry: z.custom<"charge" | "free">(),
          carryAmount: z.string(),
          eta: z.string(),
        })
        .superRefine((v, ctx) => {
          if (v.agencies.length === 0 && !v.other.trim())
            ctx.addIssue({
              code: "custom",
              path: ["agencies"],
              message: "Elige al menos una agencia",
            })
          if (v.freight === "upfront" && !readMoney(v.freightAmount, store.currency))
            ctx.addIssue({
              code: "custom",
              path: ["freightAmount"],
              message: "Escribe cuánto cobras, como 20",
            })
          if (v.carry === "charge" && !readMoney(v.carryAmount, store.currency))
            ctx.addIssue({
              code: "custom",
              path: ["carryAmount"],
              message: "Escribe cuánto cobras, como 8",
            })
          if (!v.eta.trim())
            ctx.addIssue({
              code: "custom",
              path: ["eta"],
              message: "Escribe en cuánto llega, como De 2 a 4 días",
            })
        }),
    },
    onSubmit: async ({ value }) => {
      const change = {
        agencies: [...value.agencies, ...others(value.other)],
        freight: value.freight,
        freightCents:
          value.freight === "upfront" ? readMoney(value.freightAmount, store.currency) : null,
        cost: value.carry === "free" ? ("free" as const) : ("fixed" as const),
        priceCents: value.carry === "free" ? null : readMoney(value.carryAmount, store.currency),
        zones: [],
        maxDiscountCents: null,
        freeFromCents: null,
        eta: value.eta.trim(),
        isActive: value.active === "si",
      }
      await save.mutateAsync(
        method
          ? { id: method.id, body: methodBody(method, change) }
          : { id: null, body: { ...change, name: "Envío a provincia", type: "ParcelService" } },
      )
      await refresh()
      saved(
        change.isActive
          ? "Agencia guardada. Sofi ya lo dice así."
          : "Agencia apagada. Sofi ya no la ofrece.",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: { freightCents: "freightAmount", priceCents: "carryAmount", isActive: "active" },
  })
  const amount = (name: "freightAmount" | "carryAmount", label: string) => (
    <form.AppField name={name}>
      {(field) => (
        <field.Control label={label} className="max-w-44">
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
  )
  return (
    <FormDrawer
      {...surface}
      open
      title="Envío a provincia por agencia"
      description="Con qué agencias envías, quién paga el flete y en cuánto llega."
      onClose={onClose}
      submitLabel="Guardar agencia"
    >
      <FieldGroup className="gap-6">
        <form.AppField name="active">
          {(field) => (
            <field.Group legend={<span id={activeId}>Sofi lo ofrece</span>}>
              {(control) => (
                <RadioChips
                  className="[&_label]:min-h-11"
                  id={control.id}
                  aria-labelledby={activeId}
                  value={field.state.value}
                  options={[
                    { value: "si", label: "Sí, lo ofrece" },
                    { value: "no", label: "Apagado" },
                  ]}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.AppField name="agencies">
          {(field) => (
            <field.Group legend="Agencias">
              {() => (
                <ZoneChips
                  label="Agencias"
                  value={field.state.value}
                  zones={KNOWN_AGENCIES}
                  onChange={field.handleChange}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.AppField name="other">
          {(field) => (
            <field.TextField
              label="Otra agencia (opcional)"
              placeholder="Cruz del Sur Cargo"
              maxLength={120}
            />
          )}
        </form.AppField>
        <form.AppField name="freight">
          {(field) => (
            <field.Group
              legend={<span id={freightId}>El flete</span>}
              description="Es lo que cobra la agencia por el viaje. La tienda no lo conoce: no se lo dice a la clienta si lo paga al recoger."
            >
              {(control) => (
                <RadioChips
                  className="[&_label]:min-h-11"
                  id={control.id}
                  aria-labelledby={freightId}
                  value={field.state.value}
                  options={[
                    { value: "on_pickup", label: "Lo paga la clienta al recoger" },
                    { value: "upfront", label: "Lo cobro antes" },
                  ]}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.Subscribe selector={(s) => s.values.freight}>
          {(freight) => (freight === "upfront" ? amount("freightAmount", "Flete") : null)}
        </form.Subscribe>
        <form.AppField name="carry">
          {(field) => (
            <field.Group legend={<span id={carryId}>Llevarlo a la agencia</span>}>
              {(control) => (
                <RadioChips
                  className="[&_label]:min-h-11"
                  id={control.id}
                  aria-labelledby={carryId}
                  value={field.state.value}
                  options={[
                    { value: "charge", label: "Lo cobro" },
                    { value: "free", label: "Gratis" },
                  ]}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.Subscribe selector={(s) => s.values.carry}>
          {(carry) => (carry === "charge" ? amount("carryAmount", "Cuánto") : null)}
        </form.Subscribe>
        <form.AppField name="eta">
          {(field) => (
            <field.TextField label="Cuándo llega" placeholder="De 2 a 4 días" maxLength={120} />
          )}
        </form.AppField>
        <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          Para anotarlo, Sofi le pide a la clienta la ciudad, la agencia de destino y el nombre y
          DNI de quien recoge. Nunca su dirección de calle.
        </p>
        <form.Subscribe selector={(s) => s.values}>
          {(v) => (
            <SofiWillSay
              topics={["agency"]}
              draft={{
                agency: {
                  isActive: v.active === "si",
                  agencies: [...v.agencies, ...others(v.other)],
                  freight: v.freight,
                  freightCents:
                    v.freight === "upfront" ? readMoney(v.freightAmount, store.currency) : null,
                  cost: v.carry === "free" ? "free" : "fixed",
                  priceCents: v.carry === "free" ? null : readMoney(v.carryAmount, store.currency),
                  eta: v.eta.trim(),
                },
              }}
            />
          )}
        </form.Subscribe>
      </FieldGroup>
    </FormDrawer>
  )
}

const others = (text: string) =>
  text
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean)

/* ------------------------------------------------------------------------ las franjas */

interface SlotRow {
  start: number
  end: number
  zones: string[]
}
const keyOf = (s: { start: number; end: number }) => `${s.start}-${s.end}`

function SlotsDrawer({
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
  const zones = fleet?.cost === "by_zone" ? fleet.zones : []
  const initial: SlotRow[] = setup.slots.map((s) => ({
    start: s.start,
    end: s.end,
    zones: zones.filter((z) => z.slots.some((x) => keyOf(x) === keyOf(s))).map((z) => z.name),
  }))
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const form = useAppForm({
    defaultValues: { rows: initial },
    onSubmit: async ({ value }) => {
      const byZone: Record<string, string[]> = {}
      for (const zone of zones)
        byZone[zone.name] = value.rows.filter((r) => r.zones.includes(zone.name)).map(keyOf)
      await api(PATHS.slots(store.id), {
        method: "PATCH",
        body: {
          slots: value.rows.map(({ start, end }) => ({ start, end })),
          ...(fleet && zones.length
            ? {
                zones: {
                  methodId: fleet.id,
                  byZone,
                  seen: {
                    slots: setup.slots.map(keyOf),
                    byZone: Object.fromEntries(zones.map((z) => [z.name, z.slots.map(keyOf)])),
                  },
                },
              }
            : {}),
        },
      })
      await refresh()
      saved("Franjas guardadas. Sofi ya las dice así.")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Franjas de entrega"
      description="Cada zona elige las suyas. Sofi le ofrece a la clienta las de su zona."
      onClose={onClose}
      submitLabel="Guardar franjas"
    >
      <form.AppField name="rows" mode="array">
        {(list) => {
          const rows = list.state.value
          const gone = initial.filter(
            (f) => f.zones.length && !rows.some((x) => keyOf(x) === keyOf(f)),
          )
          // Lo que no se puede agregar se dice junto a «Agregar una franja»; se va al agregar bien.
          const addError = (list.state.meta.errorMap as { onServer?: string }).onServer
          const say = (message: string) => setSubmitErrors(form, { fields: { rows: message } })
          const add = () => {
            const a = clockMinutes(from)
            const b = clockMinutes(to)
            if (a === null || b === null) return say("Elige desde qué hora y hasta qué hora")
            if (a >= b) return say("La franja termina después de empezar")
            if (rows.some((r) => r.start === a && r.end === b)) return say("Esa franja ya está")
            if (rows.length >= 12) return say("Hasta 12 franjas")
            list.handleChange(
              [...rows, { start: a, end: b, zones: [] }].sort(
                (x, y) => x.start - y.start || x.end - y.end,
              ),
            )
            setFrom("")
            setTo("")
            clearSubmitErrors(form)
          }
          return (
            <FieldGroup className="gap-6">
              {rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Todavía no hay franjas. Sin ellas, la entrega sale sin hora fija.
                </p>
              ) : null}
              <ul className="flex flex-col gap-3">
                {rows.map((row, i) => (
                  <li key={keyOf(row)} className="flex flex-col gap-3 rounded-lg border p-3">
                    <div className="flex items-center gap-2">
                      <span className="flex min-w-0 flex-1 items-center gap-2 font-medium">
                        <Clock aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        {rangeText(row.start, row.end)}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11"
                        aria-label={`Quitar la franja ${rangeText(row.start, row.end)}`}
                        onClick={() => list.removeValue(i)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                    {zones.length ? (
                      <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
                        <legend className="mb-1 text-sm font-medium">Vale en</legend>
                        <ZoneChips
                          label={`Zonas con la franja ${rangeText(row.start, row.end)}`}
                          value={row.zones}
                          zones={zones.map((z) => z.name)}
                          onChange={(next) =>
                            list.handleChange(
                              rows.map((r, k) => (k === i ? { ...r, zones: next } : r)),
                            )
                          }
                        />
                      </fieldset>
                    ) : null}
                  </li>
                ))}
              </ul>
              {gone.length ? (
                <p
                  role="status"
                  className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground"
                >
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {gone
                    .map(
                      (f) =>
                        `Al guardar, ${listText(f.zones)} ${f.zones.length === 1 ? "deja" : "dejan"} de ofrecer ${rangeText(f.start, f.end)}.`,
                    )
                    .join(" ")}
                </p>
              ) : null}
              <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
                <legend className="mb-1 text-sm font-medium">Agregar una franja</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <TimePick label="Desde" value={from} onChange={setFrom} />
                  <TimePick label="Hasta" value={to} onChange={setTo} />
                  <Button type="button" variant="outline" className="min-h-11" onClick={add}>
                    <Plus aria-hidden />
                    Agregar franja
                  </Button>
                </div>
                {addError ? (
                  <p role="alert" className="text-sm text-danger">
                    {addError}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">Después elige en qué zonas vale.</p>
                )}
              </fieldset>
              {zones.length ? (
                <SofiWillSay
                  topics={["when"]}
                  draft={{
                    slots: {
                      slots: rows.map(({ start, end }) => ({ start, end })),
                      byZone: Object.fromEntries(
                        zones.map((z) => [
                          z.name,
                          rows.filter((r) => r.zones.includes(z.name)).map(keyOf),
                        ]),
                      ),
                    },
                  }}
                />
              ) : null}
            </FieldGroup>
          )
        }}
      </form.AppField>
    </FormDrawer>
  )
}

function TimePick({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  const id = useId()
  return (
    <div className="flex w-36 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <TimeSelect id={id} step={30} value={value} onChange={onChange} className="h-11! w-full" />
    </div>
  )
}
