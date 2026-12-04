import {
  Badge,
  Button,
  cn,
  FieldGroup,
  Input,
  RadioGroup,
  RadioGroupItem,
  Textarea,
  toast,
} from "@odentia/ui"
import { Switch } from "@odentia/ui/components/switch"
import {
  AiSuggestion,
  ErrorState,
  FormDrawer,
  FormFieldGroup,
  RadioChips,
  SkeletonRegion,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CircleCheck, Lock, Plus, ShoppingBag, Trash2, WandSparkles } from "lucide-react"
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react"
import { MoneyInput } from "./fields"
import { improveText } from "./lib/ai"
import { api } from "./lib/api"
import {
  COST_OPTIONS,
  CREDIT_MONTHS_OPTIONS,
  type CustomerLine,
  type CustomerPolicy,
  DAY_PRESETS,
  FAULT_OFFER_OPTIONS,
  FAULT_SHIPPING_OPTIONS,
  type PolicyPart,
  type PolicyPreview,
  type PolicyScreen,
  PRICE_DOWN_OPTIONS,
  PRICE_UP_OPTIONS,
  RETURN_MONEY_OPTIONS,
  type ReturnPolicy,
  type ReturnRule,
  RULE_KIND_OPTIONS,
  type RuleKind,
  ruleTarget,
  ruleText,
  WHEN_OPTIONS,
} from "./lib/return-policy"
import { type CatalogItem, money, moneyInput, readMoney } from "./lib/store"
import { PolicyText } from "./storefront/returns"
import { StoreHeader, useStoreContext } from "./stores"
import { DurationChips } from "./warranty-fields"

/**
 * Cambios y devoluciones (lienzo «gestorIA · Cambios y devoluciones, en dos», tablero 03): arriba,
 * dos tarjetas con su interruptor: el **cambio** (se lleva otro producto) y la **devolución** (lo
 * devuelve y recupera lo que pagó: saldo a favor, su dinero o lo elige ella). Cada una dice qué pasa,
 * paso a paso, y lo que lee la clienta. Apagar vale al momento, con «Deshacer»; encender abre sus
 * detalles con la recomendada marcada. Debajo, «Para los dos»: si vino fallado, cómo lo devuelve, los
 * productos con otra regla y la nota. Hasta «Usar esta política», Sofi no promete cambios ni
 * devoluciones.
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
        subtitle="Un cambio es llevarse otro producto; una devolución, recuperar lo que pagó. Cada uno tiene su sí o no."
      />
      {screen.isPending ? (
        <SkeletonRegion message="Cargando tu política…" className="h-96">
          <span />
        </SkeletonRegion>
      ) : screen.isError ? (
        <ErrorState title="No pudimos cargar tu política" onRetry={() => screen.refetch()} />
      ) : (
        <PolicyView screen={screen.data} />
      )}
    </>
  )
}

/** Lo que abre «Editar»: una línea de arriba o una parte de abajo. */
type Drawer = "exchange" | "return" | "fault" | "how" | "rules" | "note"
type LineKey = "exchange" | "return"

/** El interruptor de cada tarjeta de arriba. */
const SWITCH: Record<LineKey, "exchanges" | "returns"> = {
  exchange: "exchanges",
  return: "returns",
}

/** Lo que cambia cada cajón: para «Volver a la recomendada» y saber si ya no lo es. */
const DRAWER_FIELDS: Record<Exclude<Drawer, "rules">, (keyof ReturnPolicy)[]> = {
  exchange: [
    "exchanges",
    "exchangeDays",
    "exchangeCost",
    "exchangeFeeCents",
    "exchangeFeeAtStore",
    "freeExchanges",
    "priceUp",
    "priceDown",
  ],
  return: ["returns", "returnDays", "returnPickup", "returnMoney", "creditMonths", "refundWhen"],
  fault: [
    "warranty",
    "warrantyDuration",
    "warrantyCovers",
    "faultOffer",
    "faultShipping",
    "faultWhen",
  ],
  how: ["unused", "withTag", "withBox", "byCourier", "atStore", "byAgency"],
  note: ["note"],
}

const PART_OF: Record<Drawer, PolicyPart> = {
  exchange: "lines",
  return: "lines",
  fault: "fault",
  how: "how",
  rules: "rules",
  note: "note",
}

const LINE_NAME: Record<LineKey, string> = {
  exchange: "Cambio",
  return: "Devolución",
}

/** Qué es cada una, en una línea. */
const LINE_WHAT: Record<LineKey, string> = {
  exchange: "Se lleva otro producto: otra talla, color o modelo.",
  return: "Devuelve el producto y recupera lo que pagó.",
}

/** Por dónde vuelve, en palabras: «se recoge en su casa, lo trae a la tienda o lo manda». */
function waysWords(policy: ReturnPolicy): string {
  const ways = [
    policy.byCourier ? "lo recoges en su casa" : null,
    policy.atStore ? "lo trae a la tienda" : null,
    policy.byAgency ? "lo manda por una empresa de envíos" : null,
  ].filter((w): w is string => w !== null)
  const text =
    ways.length <= 1 ? (ways[0] ?? "") : `${ways.slice(0, -1).join(", ")} o ${ways.at(-1)}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Qué pasa, paso a paso, con lo que eligió la tienda (tablero 03). */
function stepsOf(key: LineKey, policy: ReturnPolicy, approver: "person" | "sofi"): string[] {
  if (key === "exchange")
    return [
      "Ella pide el cambio y elige lo que se lleva.",
      approver === "sofi"
        ? "Sofi lo aprueba si está dentro de tu política; si no, tú."
        : "Tú lo apruebas.",
      policy.byCourier
        ? "Un solo viaje: el repartidor lleva lo nuevo y recoge lo anterior."
        : `${waysWords(policy)}, y le envías lo nuevo.`,
      "Revisas lo que volvió: lo que se puede vender vuelve a tu stock.",
    ]
  const money =
    policy.returnMoney === "credit"
      ? "le queda el saldo a favor en su ficha."
      : policy.returnMoney === "refund"
        ? "le devuelves su dinero (lo confirma una persona de tu equipo)."
        : "ella recupera lo que pagó como elija: saldo a favor en su ficha o su dinero (lo confirma una persona de tu equipo)."
  return [
    "Ella pide la devolución.",
    "Tú la apruebas.",
    `${waysWords(policy)}.`,
    policy.returnMoney === "refund" && policy.refundWhen === "on_pickup"
      ? "Al recogerlo, le devuelves su dinero; después revisas lo que volvió."
      : policy.returnMoney === "choice" && policy.refundWhen === "on_pickup"
        ? "Si elige su dinero, se lo devuelves al recogerlo; si elige saldo a favor, le queda al revisar lo que volvió."
        : `Revisas lo que volvió y ${money}`,
  ]
}

function useSavePolicy() {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return async (body: { policy: ReturnPolicy; part?: PolicyPart; adopt?: boolean }) => {
    const result = await api<PolicyScreen>(`/api/stores/${store.id}/return-policy`, {
      method: "PUT",
      body,
    })
    queryClient.setQueryData(["politica-de-cambios", store.id], result)
    void queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", store.id] })
    void queryClient.invalidateQueries({ queryKey: ["sofi-fuentes", store.id] })
    return result
  }
}

function PolicyView({ screen }: { screen: PolicyScreen }) {
  const { store } = useStoreContext()
  const save = useSavePolicy()
  const [drawer, setDrawer] = useState<{ which: Drawer; turnOn?: boolean } | null>(null)
  // Lo que cambió al guardar va en verde un momento (tablero 03, E).
  const [changed, setChanged] = useState<string | null>(null)
  useEffect(() => {
    if (!changed) return
    const timer = setTimeout(() => setChanged(null), 4000)
    return () => clearTimeout(timer)
  }, [changed])
  // Al cerrar un cajón, el foco vuelve a su «Editar».
  const opener = useRef<HTMLElement | null>(null)
  const open = (which: Drawer, turnOn = false) => {
    opener.current = document.activeElement as HTMLElement | null
    setDrawer({ which, turnOn })
  }
  const close = () => {
    setDrawer(null)
    requestAnimationFrame(() => opener.current?.focus())
  }
  const [busy, setBusy] = useState<LineKey | "adopt" | null>(null)
  const line = (key: CustomerLine["key"]) => screen.customer.lines.find((l) => l.key === key)!
  const reviewed = (part: PolicyPart) => screen.reviewed.includes(part)
  // Marca de revisada solo mientras no la usa: después ya no hace falta.
  const mark = (part: PolicyPart) =>
    screen.adopted ? null : reviewed(part) ? (
      <Badge variant="success">
        <CircleCheck aria-hidden />
        Revisada
      </Badge>
    ) : (
      <Badge variant="outline">Por revisar</Badge>
    )

  /** Apagar vale al momento, con «Deshacer»; encender abre sus detalles. */
  const flip = async (key: LineKey, on: boolean) => {
    if (on) return open(key, true)
    const before = screen.policy
    setBusy(key)
    try {
      await save({ policy: { ...before, [SWITCH[key]]: false }, part: "lines" })
      setChanged(key)
      toast.success(
        screen.adopted
          ? `Apagaste «${LINE_NAME[key]}». Sofi ya no lo ofrece.`
          : `Apagaste «${LINE_NAME[key]}».`,
        {
          action: {
            label: "Deshacer",
            onClick: () => void save({ policy: before, part: "lines" }).then(() => setChanged(key)),
          },
        },
      )
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const adopt = async () => {
    setBusy("adopt")
    try {
      await save({ policy: screen.policy, adopt: true })
      toast.success("Desde ahora Sofi usa tu política.")
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const done = POLICY_ORDER.filter(reviewed).length
  const categories = screen.categories.slice(0, 3).map((c) => c.name.toLowerCase())

  return (
    <div className="flex max-w-3xl min-w-0 flex-col gap-4">
      {screen.adopted ? (
        <p className="flex items-center gap-2 text-sm">
          <Badge variant="success">Sofi la usa</Badge>
          <span className="text-muted-foreground">
            Lo que cambies vale desde que lo guardas. Los cambios ya aprobados no cambian.
          </span>
        </p>
      ) : (
        <p className="rounded-xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm text-primary-soft-foreground">
          Te proponemos esta política
          {categories.length ? ` según lo que vendes: ${categories.join(", ")}` : ""}. Tú la
          confirmas o la cambias. Hasta que toques «Usar esta política», Sofi no promete cambios ni
          devoluciones.
        </p>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
        {(["exchange", "return"] as const).map((key) => (
          <LineCard
            key={key}
            line={line(key)}
            name={LINE_NAME[key]}
            what={LINE_WHAT[key]}
            steps={stepsOf(key, screen.policy, screen.approver)}
            mark={
              mark("lines") ??
              (key === "return" && line("return").on && !reviewed("lines") ? (
                <Badge variant="outline">Revisa tu plazo</Badge>
              ) : null)
            }
            busy={busy === key}
            fresh={changed === key}
            onFlip={(on) => void flip(key, on)}
            onEdit={() => open(key)}
          />
        ))}
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">
        Los días cuentan desde que ella recibe su pedido.
      </p>

      <h2 className="mt-2 text-base font-semibold">Para los dos</h2>
      <section className="elevated flex flex-col divide-y rounded-xl border bg-card">
        <PartRow
          title={
            line("fault").until ? `Si vino fallado · ${line("fault").until}` : "Si vino fallado"
          }
          mark={mark("fault")}
          fresh={changed === "fault"}
          onEdit={() => open("fault")}
        >
          <PolicyText text={line("fault").text} />
        </PartRow>
        <PartRow
          title="Cómo lo devuelve"
          mark={mark("how")}
          fresh={changed === "how"}
          onEdit={() => open("how")}
        >
          {screen.customer.how}
        </PartRow>
        <PartRow
          title="Productos con otra regla"
          mark={mark("rules")}
          fresh={changed === "rules"}
          onEdit={() => open("rules")}
        >
          {screen.customer.rules ?? (
            <span className="text-muted-foreground">Todos tus productos siguen esta política.</span>
          )}
        </PartRow>
        <PartRow
          title="Nota para tu clienta"
          mark={mark("note")}
          fresh={changed === "note"}
          onEdit={() => open("note")}
        >
          {screen.noteProblem ? (
            <span className="text-warning-foreground">{screen.noteProblem}</span>
          ) : (
            (screen.policy.note ?? <span className="text-muted-foreground">Sin nota.</span>)
          )}
        </PartRow>
      </section>

      {screen.adopted ? null : (
        <div className="flex flex-col items-start gap-2 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            Revisaste {done} de {POLICY_ORDER.length}.
            {done < POLICY_ORDER.length ? " Puedes usarla ya y revisar el resto después." : ""}
          </p>
          <Button
            type="button"
            className="min-h-11"
            disabled={busy === "adopt"}
            onClick={() => void adopt()}
          >
            {busy === "adopt" ? "Guardando…" : "Usar esta política"}
          </Button>
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        Los cambios los aprueba: <b>{screen.approver === "person" ? "tú" : "Sofi sola"}</b>. Se
        elige en{" "}
        <Link to="/s/$id/sofi" params={{ id: store.id }} className="underline">
          Tus agentes › Sofi
        </Link>
        .
      </p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <ShoppingBag className="size-3.5" aria-hidden />
        Tu clienta lo lee igual en tu tienda en línea, el carrito, su pedido y lo que dice Sofi en
        el chat.
      </p>

      {drawer?.which === "rules" ? (
        <RulesDrawer screen={screen} onClose={close} onSaved={() => setChanged("rules")} />
      ) : drawer ? (
        <PartDrawer
          key={drawer.which}
          which={drawer.which}
          turnOn={drawer.turnOn ?? false}
          screen={screen}
          onClose={close}
          onSaved={() => setChanged(drawer.which)}
        />
      ) : null}
    </div>
  )
}

const POLICY_ORDER: PolicyPart[] = ["lines", "fault", "how", "rules", "note"]

function LineCard({
  line,
  name,
  what,
  steps,
  mark,
  busy,
  fresh,
  onFlip,
  onEdit,
}: {
  line: CustomerLine
  name: string
  what: string
  steps: string[]
  mark: ReactNode
  busy: boolean
  fresh: boolean
  onFlip: (on: boolean) => void
  onEdit: () => void
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={`${id}-name`}
      className={cn(
        "elevated flex flex-col gap-3 rounded-xl border bg-card p-4 transition-colors",
        fresh && "bg-success/10",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="flex w-12 shrink-0 flex-col items-center gap-1 pt-0.5">
          <Switch
            id={id}
            checked={line.on}
            disabled={busy}
            aria-label={`${name}: ${line.on ? "sí" : "no"}`}
            className="min-h-6"
            onCheckedChange={onFlip}
          />
          <span aria-hidden className="text-xs font-medium">
            {line.on ? "Sí" : "No"}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-h-11 items-center justify-between gap-2">
            <h2 id={`${id}-name`} className="flex flex-wrap items-center gap-2 font-semibold">
              <label htmlFor={id}>
                {name}
                {line.until ? (
                  <span className="font-normal text-muted-foreground"> · {line.until}</span>
                ) : null}
              </label>
              {mark}
            </h2>
            {/* Lo apagado no tiene nada que elegir: sin «Editar». */}
            {line.on ? <EditButton name={name} onClick={onEdit} /> : null}
          </div>
          <p className="text-sm text-muted-foreground">{what}</p>
        </div>
      </div>
      {line.on ? (
        <div className="flex flex-col gap-2 rounded-lg bg-surface-muted p-3">
          <h3 className="text-xs font-semibold text-muted-foreground">Qué pasa</h3>
          <ol className="flex flex-col gap-1.5 text-sm">
            {steps.map((step, i) => (
              <li key={step} className="flex gap-2">
                <span
                  aria-hidden
                  className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary-soft-foreground"
                >
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <div className="flex flex-col gap-1">
        <h3 className="text-xs font-semibold text-muted-foreground">Así lo lee tu clienta</h3>
        <p className="text-sm">
          <PolicyText text={line.text} />
        </p>
        {line.more ? <p className="text-xs text-muted-foreground">{line.more}</p> : null}
      </div>
    </section>
  )
}

function PartRow({
  title,
  mark,
  fresh,
  onEdit,
  children,
}: {
  title: string
  mark: ReactNode
  fresh: boolean
  onEdit: () => void
  children: ReactNode
}) {
  return (
    <div
      className={cn("flex flex-col gap-1 px-4 py-3 transition-colors", fresh && "bg-success/10")}
    >
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h3 className="flex flex-wrap items-center gap-2 font-semibold">
          {title}
          {mark}
        </h3>
        <EditButton name={title.split(" · ")[0]!} onClick={onEdit} />
      </div>
      <p className="text-sm">{children}</p>
    </div>
  )
}

function EditButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="min-h-11 min-w-11 md:min-h-9"
      aria-label={`Editar: ${name}`}
      onClick={onClick}
    >
      Editar
    </Button>
  )
}

/* ------------------------------------------------------------------------- los cajones */

const DRAWER_TITLE: Record<Exclude<Drawer, "rules">, string> = {
  exchange: "Cambio",
  return: "Devolución",
  fault: "Si vino fallado",
  how: "Cómo lo devuelve",
  note: "Nota para tu clienta",
}

/** Lo que leerá la clienta de esta parte, con lo que se está eligiendo. */
function customerPart(customer: CustomerPolicy, which: Exclude<Drawer, "rules">) {
  if (which === "how") return { title: "Cómo lo devuelves", text: customer.how }
  if (which === "note") return { title: "Nota de la tienda", text: customer.note ?? "" }
  const line = customer.lines.find((l) => l.key === which)!
  return {
    title: `${line.title}${line.until ? ` · ${line.until}` : ""}`,
    text: line.text,
    more: line.more,
  }
}

function PartDrawer({
  which,
  turnOn,
  screen,
  onClose,
  onSaved,
}: {
  which: Exclude<Drawer, "rules">
  turnOn: boolean
  screen: PolicyScreen
  onClose: () => void
  onSaved: () => void
}) {
  const { store } = useStoreContext()
  const save = useSavePolicy()
  const fields = DRAWER_FIELDS[which]
  // Encender abre con la recomendada marcada (tablero 03, G).
  const start = useMemo<ReturnPolicy>(() => {
    if (!turnOn) return screen.policy
    const recommended = Object.fromEntries(fields.map((f) => [f, screen.recommended[f]]))
    return { ...screen.policy, ...recommended, [SWITCH[which as LineKey]]: true }
  }, [turnOn, screen, fields, which])
  const form = useAppForm({
    defaultValues: start,
    onSubmit: async ({ value }) => {
      await save({ policy: value, part: PART_OF[which] })
      onSaved()
      toast.success(
        screen.adopted
          ? "Guardado. Desde ahora Sofi lo dice así. Los cambios ya aprobados no cambian."
          : "Guardado.",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const preview = usePreview(store.id, values, screen)
  const part = customerPart(preview.customer, which)
  const isRecommended = fields.every(
    (f) => JSON.stringify(values[f]) === JSON.stringify(screen.recommended[f]),
  )
  const set = <K extends keyof ReturnPolicy>(key: K, value: ReturnPolicy[K]) =>
    form.setFieldValue(key, value as never)
  const cur = screen.currency
  const range = screen.shippingRange
  const tripWords = range
    ? range.minCents === range.maxCents
      ? `hoy, ${money(range.minCents, cur)}`
      : `hoy, entre ${money(range.minCents, cur)} y ${money(range.maxCents, cur)} según la zona`
    : null
  const error = Object.values(preview.fields)[0] ?? null

  return (
    <FormDrawer
      {...surface}
      open
      title={DRAWER_TITLE[which]}
      description={which === "exchange" || which === "return" ? LINE_WHAT[which] : undefined}
      onClose={onClose}
      // Encender con lo recomendado no es un cambio de ella: «Cancelar» cierra sin preguntar y la
      // línea sigue en «No» (solo «Guardar» la enciende).
      isDirty={surface.isDirty}
      submitLabel="Guardar"
      submitDisabled={!!error}
      error={surface.error ?? error}
    >
      <FieldGroup className="gap-6">
        <div
          aria-live="polite"
          aria-busy={preview.loading}
          className="flex flex-col gap-1 rounded-lg border border-success/40 bg-success/10 p-3 text-sm"
        >
          <span className="text-xs font-medium text-muted-foreground">Así lo leerá tu clienta</span>
          <span>
            <b>{part.title}.</b> {part.text ? <PolicyText text={part.text} /> : "Sin nota."}
          </span>
          {"more" in part && part.more ? (
            <span className="text-xs text-muted-foreground">{part.more}</span>
          ) : null}
        </div>

        {which === "exchange" ? (
          <>
            <DaysField
              legend="¿Hasta cuándo puede cambiarlo ella?"
              value={values.exchangeDays}
              onChange={(d) => set("exchangeDays", d)}
            />
            <Choices
              legend="¿Cuánto le cuesta a ella cada cambio?"
              value={values.exchangeCost}
              onChange={(v) => set("exchangeCost", v)}
              options={COST_OPTIONS.map((o) =>
                o.value === "shipping"
                  ? {
                      ...o,
                      description: `Lo mismo que su envío normal${tripWords ? `: ${tripWords}` : ""}.${values.atStore ? " Si lo trae a la tienda, no paga nada" : ""}`,
                    }
                  : o,
              )}
            />
            {values.exchangeCost === "fee" ? (
              <>
                <form.AppField name="exchangeFeeCents">
                  {(field) => (
                    <field.Control
                      label="¿Cuánto?"
                      description="Sofi se lo dice antes de armar el cambio y va en el enlace de pago del cambio."
                    >
                      {(control) => (
                        <FeeInput
                          control={control}
                          currency={cur}
                          cents={field.state.value}
                          onChange={(c) => field.handleChange(c)}
                        />
                      )}
                    </field.Control>
                  )}
                </form.AppField>
                {values.atStore ? (
                  <Choices
                    legend="Si lo trae a tu tienda…"
                    value={values.exchangeFeeAtStore ? "yes" : "no"}
                    onChange={(v) => set("exchangeFeeAtStore", v === "yes")}
                    options={[
                      { value: "yes", label: "También lo paga" },
                      { value: "no", label: "No paga nada" },
                    ]}
                  />
                ) : null}
              </>
            ) : null}
            {values.exchangeCost !== "free" ? (
              <CheckRow
                label="El primer cambio de cada pedido es gratis"
                description={exampleOf(values, cur, range?.minCents ?? null)}
                checked={values.freeExchanges > 0}
                onChange={(on) => set("freeExchanges", on ? 1 : 0)}
              />
            ) : null}
            <details className="rounded-lg border px-3 py-2" open={!isDefaultPrice(values)}>
              <summary className="min-h-11 cursor-pointer content-center text-sm font-medium">
                Si lo nuevo cuesta más o menos
                <span className="block text-xs font-normal text-muted-foreground">
                  {PRICE_UP_OPTIONS.find((o) => o.value === values.priceUp)!.label.split(".")[0]} ·{" "}
                  si cuesta menos,{" "}
                  {PRICE_DOWN_OPTIONS.find(
                    (o) => o.value === values.priceDown,
                  )!.label.toLowerCase()}
                </span>
              </summary>
              <div className="flex flex-col gap-4 py-3">
                <Choices
                  legend="¿Por cuál lo puede cambiar ella?"
                  value={values.priceUp}
                  onChange={(v) => set("priceUp", v)}
                  options={PRICE_UP_OPTIONS}
                />
                <Choices
                  legend="Si lo nuevo cuesta menos, la diferencia…"
                  value={values.priceDown}
                  onChange={(v) => set("priceDown", v)}
                  options={PRICE_DOWN_OPTIONS}
                />
              </div>
            </details>
          </>
        ) : null}

        {which === "return" ? (
          <>
            <DaysField
              legend="¿Hasta cuándo puede devolverlo ella?"
              value={values.returnDays}
              onChange={(d) => set("returnDays", d)}
            />
            <Choices
              legend="¿Cómo recupera lo que pagó?"
              value={values.returnMoney}
              onChange={(v) => set("returnMoney", v)}
              options={RETURN_MONEY_OPTIONS}
            />
            {values.returnMoney !== "refund" ? (
              <Choices
                legend="¿Cuándo vence su saldo?"
                value={values.creditMonths === null ? "no" : String(values.creditMonths)}
                onChange={(v) => set("creditMonths", v === "no" ? null : Number(v))}
                options={CREDIT_MONTHS_OPTIONS}
              />
            ) : null}
            {values.byCourier ? (
              <Choices
                legend="Si lo recoges en su casa, ¿quién paga el recojo?"
                value={values.returnPickup}
                onChange={(v) => set("returnPickup", v)}
                options={[
                  {
                    value: "customer",
                    label: "Ella: se descuenta de lo que recupera",
                    description: `Sofi se lo dice antes.${values.atStore ? " Si lo trae a la tienda, no paga nada" : ""}`,
                  },
                  {
                    value: "store",
                    label: "La tienda",
                    description: "El recojo es gratis para ella",
                  },
                ]}
              />
            ) : null}
            {values.returnMoney !== "credit" ? (
              <>
                <Choices
                  legend="¿Cuándo le devuelves su dinero?"
                  value={values.refundWhen === "fault_photo" ? "on_review" : values.refundWhen}
                  onChange={(v) => set("refundWhen", v)}
                  options={WHEN_OPTIONS}
                />
                <Locked>
                  Se devuelve lo que pagó por el producto, por el mismo medio con que pagó. El envío
                  de su compra no se devuelve.
                </Locked>
                <Locked>Devolver dinero siempre lo confirma una persona de tu equipo.</Locked>
              </>
            ) : null}
          </>
        ) : null}

        {which === "fault" ? (
          <>
            <form.AppField name="warrantyDuration">
              {() => (
                <FormFieldGroup legend="¿Hasta cuándo puede avisar ella?">
                  {(control) => (
                    <DurationChips
                      label="¿Hasta cuándo puede avisar ella?"
                      withNone
                      none={values.warranty === "none"}
                      value={values.warranty === "none" ? null : values.warrantyDuration}
                      describedBy={control.describedBy}
                      invalid={!!preview.fields.warrantyDuration}
                      onChange={(duration) => {
                        set("warranty", duration === null ? "none" : "custom")
                        set("warrantyDuration", duration)
                      }}
                    />
                  )}
                </FormFieldGroup>
              )}
            </form.AppField>
            {values.warranty === "none" ? (
              <p className="text-sm text-muted-foreground">
                Con «Sin garantía» no hay más que elegir aquí. Sofi no ofrece cambio ni devolución
                de su dinero por falla; si ella insiste, lo pasa a una persona.
              </p>
            ) : (
              <>
                <Choices
                  legend="¿Qué le ofreces?"
                  value={values.faultOffer}
                  onChange={(v) => set("faultOffer", v)}
                  options={FAULT_OFFER_OPTIONS}
                />
                <Choices
                  legend="¿Quién paga el envío?"
                  value={values.faultShipping}
                  onChange={(v) => set("faultShipping", v)}
                  options={FAULT_SHIPPING_OPTIONS}
                />
                {values.faultOffer === "choice" ? (
                  <Choices
                    legend="¿Cuándo le devuelves su dinero?"
                    value={values.faultWhen}
                    onChange={(v) => set("faultWhen", v)}
                    options={[
                      ...WHEN_OPTIONS,
                      { value: "fault_photo" as const, label: "Apenas manda la foto de la falla" },
                    ]}
                  />
                ) : null}
                <ImprovedText
                  label="¿Qué cubre la garantía? (opcional)"
                  value={values.warrantyCovers ?? ""}
                  max={300}
                  onChange={(text) => set("warrantyCovers", text.trim() ? text : null)}
                />
                <Locked>Devolver dinero siempre lo confirma una persona de tu equipo.</Locked>
              </>
            )}
          </>
        ) : null}

        {which === "how" ? (
          <>
            <FormFieldGroup
              legend="¿Cómo tiene que estar el producto?"
              description="Vale para el cambio y la devolución. Si vino fallado, no se pide."
            >
              {() => (
                <div className="flex flex-col">
                  <CheckRow
                    label="Sin uso"
                    checked={values.unused}
                    onChange={(on) => set("unused", on)}
                  />
                  <CheckRow
                    label="Con su etiqueta"
                    checked={values.withTag}
                    onChange={(on) => set("withTag", on)}
                  />
                  <CheckRow
                    label="En su empaque original"
                    checked={values.withBox}
                    onChange={(on) => set("withBox", on)}
                  />
                </div>
              )}
            </FormFieldGroup>
            <FormFieldGroup legend="¿Por dónde lo devuelve ella?">
              {() => (
                <div className="flex flex-col">
                  <CheckRow
                    label="La tienda lo recoge en su casa"
                    description={
                      screen.ways.courier
                        ? "En un cambio, tu repartidor lleva lo nuevo y recoge lo anterior en el mismo viaje."
                        : "No tienes reparto propio en Entregas."
                    }
                    checked={values.byCourier}
                    disabled={!screen.ways.courier && !values.byCourier}
                    onChange={(on) => set("byCourier", on)}
                  />
                  <CheckRow
                    label="Lo trae a la tienda"
                    checked={values.atStore}
                    onChange={(on) => set("atStore", on)}
                  />
                  <CheckRow
                    label="Lo manda por una empresa de envíos"
                    description={screen.ways.parcel ? undefined : "No la tienes en Entregas."}
                    checked={values.byAgency}
                    disabled={!screen.ways.parcel && !values.byAgency}
                    onChange={(on) => set("byAgency", on)}
                  />
                </div>
              )}
            </FormFieldGroup>
            {!screen.ways.parcel || !screen.ways.courier ? (
              <Link
                to="/s/$id/settings/delivery"
                params={{ id: store.id }}
                className="min-h-11 content-center text-sm underline"
              >
                Agregar una forma de entrega en Entregas
              </Link>
            ) : null}
            <Locked>Solo se ofrecen las formas de devolver que tienes en Entregas.</Locked>
          </>
        ) : null}

        {which === "note" ? (
          <>
            <ImprovedText
              label="Nota para tu clienta"
              description="Opcional. Ella la lee tal cual, y Sofi la repite sin prometer nada más."
              value={values.note ?? ""}
              max={300}
              onChange={(text) => set("note", text.trim() ? text : null)}
            />
            {preview.noteProblem ? (
              <p
                role="status"
                className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm"
              >
                {preview.noteProblem}
              </p>
            ) : null}
          </>
        ) : null}

        {which !== "note" ? (
          isRecommended ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CircleCheck className="size-4 text-success" aria-hidden />
              Así es la política recomendada para lo que vendes.
            </p>
          ) : (
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              Ya no es la recomendada.
              <Button
                type="button"
                variant="link"
                className="min-h-11 px-0"
                onClick={() => {
                  for (const f of fields) set(f, screen.recommended[f] as never)
                  if (turnOn) set(SWITCH[which as LineKey], true)
                }}
              >
                Volver a la recomendada
              </Button>
            </p>
          )
        ) : null}
      </FieldGroup>
    </FormDrawer>
  )
}

/** Con «el envío del cambio» o un monto: el lienzo lo explica con Andrea. */
function exampleOf(values: ReturnPolicy, currency: string, tripCents: number | null): string {
  const cost =
    values.exchangeCost === "fee"
      ? money(values.exchangeFeeCents, currency)
      : tripCents
        ? `${money(tripCents, currency)}, su envío normal`
        : "su envío normal"
  return values.freeExchanges > 0
    ? `Ejemplo. Andrea cambia hoy: gratis. Si vuelve a cambiar el mismo pedido: ${cost}.`
    : `Ejemplo. Andrea cambia hoy: ${cost}.`
}

const isDefaultPrice = (values: ReturnPolicy) =>
  values.priceUp === "any" && values.priceDown === "credit"

/** Lo que la tienda no elige (tablero 03, Q). */
function Locked({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 text-sm text-muted-foreground">
      <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  )
}

/** Una opción entre pocas, cada una con su explicación debajo; cada fila mide 44 px. */
function Choices<T extends string>({
  legend,
  description,
  value,
  onChange,
  options,
}: {
  legend: string
  description?: string
  value: T
  onChange: (value: T) => void
  options: readonly { value: T; label: string; description?: string }[]
}) {
  const id = useId()
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      <RadioGroup value={value} onValueChange={(next) => onChange(next as T)} className="gap-1">
        {options.map((option) => (
          <label
            key={option.value}
            htmlFor={`${id}-${option.value}`}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-muted/60"
          >
            <RadioGroupItem id={`${id}-${option.value}`} value={option.value} className="mt-0.5" />
            <span className="flex flex-col text-sm">
              {option.label}
              {option.description ? (
                <span className="text-xs text-muted-foreground">{option.description}</span>
              ) : null}
            </span>
          </label>
        ))}
      </RadioGroup>
    </fieldset>
  )
}

/** Una casilla con su nombre y su ayuda, de 44 px. */
function CheckRow({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string
  description?: string
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  const id = useId()
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-muted/60",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 accent-primary"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="flex flex-col text-sm">
        {label}
        {description ? <span className="text-xs text-muted-foreground">{description}</span> : null}
      </span>
    </label>
  )
}

/** 3, 7, 15 o 30 días, u «Otro» con su número. */
function DaysField({
  legend,
  value,
  onChange,
}: {
  legend: string
  value: number
  onChange: (days: number) => void
}) {
  const preset = (DAY_PRESETS as readonly number[]).includes(value)
  const [other, setOther] = useState(!preset)
  const [text, setText] = useState(preset ? "" : String(value))
  const inputId = useId()
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium" id={`${inputId}-l`}>
        {legend}
      </span>
      <RadioChips
        aria-labelledby={`${inputId}-l`}
        value={other ? "other" : String(value)}
        options={[
          ...DAY_PRESETS.map((d) => ({ value: String(d), label: `${d} días` })),
          { value: "other", label: "Otro" },
        ]}
        onChange={(next) => {
          if (next === "other") {
            setOther(true)
            setText(String(value))
            return
          }
          setOther(false)
          onChange(Number(next))
        }}
      />
      {other ? (
        <div className="flex items-center gap-2">
          <Input
            id={inputId}
            inputMode="numeric"
            aria-label="Cuántos días"
            className="w-24"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              const n = Number(e.target.value)
              if (Number.isInteger(n) && n >= 1 && n <= 365) onChange(n)
            }}
          />
          <span className="text-sm">días</span>
        </div>
      ) : null}
    </div>
  )
}

/** El monto por cambio: lo escrito se lee como dinero de la tienda. */
function FeeInput({
  control,
  currency,
  cents,
  onChange,
}: {
  control: Parameters<typeof MoneyInput>[0]["control"]
  currency: string
  cents: number
  onChange: (cents: number) => void
}) {
  const [text, setText] = useState(cents ? moneyInput(cents, currency) : "")
  return (
    <MoneyInput
      control={control}
      currency={currency}
      className="w-40"
      value={text}
      onChange={(next) => {
        setText(next)
        onChange(readMoney(next, currency) ?? 0)
      }}
    />
  )
}

/** Un texto de la tienda con «✦ Mejorar»: la IA lo ordena sin cambiar sus reglas. */
function ImprovedText({
  label,
  description,
  value,
  max,
  onChange,
}: {
  label: string
  description?: string
  value: string
  max: number
  onChange: (text: string) => void
}) {
  const { store } = useStoreContext()
  const id = useId()
  const [better, setBetter] = useState<string | null>(null)
  const improve = useMutation({
    mutationFn: () => improveText(store.id, value),
    onSuccess: (result) => {
      if (result.text && result.text !== value) setBetter(result.text)
      else toast("Tu texto ya se lee bien: queda como estaba.")
    },
    onError: (error) => toast.error(error.message),
  })
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      <Textarea
        id={id}
        rows={3}
        maxLength={max}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {value.length} de {max} · «✦ Mejorar» ordena tu texto con IA. No cambia tus reglas.
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="min-h-11 text-primary md:min-h-9"
          disabled={value.trim().length < 3 || improve.isPending}
          onClick={() => improve.mutate()}
        >
          <WandSparkles aria-hidden />
          {improve.isPending ? "Mejorando…" : "Mejorar"}
        </Button>
      </div>
      {better ? (
        <AiSuggestion
          text={better}
          title="Mejor escrito · no se guarda hasta que lo uses"
          reason="Solo reescribe lo que escribiste: no suma nada."
          onAccept={(text) => {
            onChange((text ?? better).slice(0, max))
            setBetter(null)
          }}
          onDiscard={() => setBetter(null)}
        />
      ) : null}
    </div>
  )
}

/**
 * Lo que leerá la clienta con lo que se está eligiendo, antes de guardar: el servidor lo arma con las
 * mismas frases de la tienda en línea y de Sofi. Se pide un momento después de dejar de tocar.
 */
function usePreview(storeId: string, values: ReturnPolicy, screen: PolicyScreen) {
  const key = JSON.stringify(values)
  const [settled, setSettled] = useState(key)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), 300)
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
  if (same)
    return {
      customer: screen.customer,
      fields: {},
      noteProblem: screen.noteProblem,
      loading: false,
    }
  return {
    customer: query.data?.customer ?? screen.customer,
    fields: query.data?.fields ?? {},
    noteProblem: query.data?.noteProblem ?? null,
    loading: query.isFetching || settled !== key,
  }
}

/* --------------------------------------------------------- productos con otra regla */

const NEW_RULE = {
  target: "category" as "category" | "product",
  category: "",
  productId: "",
  kind: "none" as RuleKind,
  days: 15,
  condition: "",
}

/**
 * «Productos con otra regla» (tablero 05): la lista, las que le proponemos por su catálogo
 * («Sugerida», con de dónde sale) y agregar una categoría o un producto. Se guarda toda la lista.
 */
function RulesDrawer({
  screen,
  onClose,
  onSaved,
}: {
  screen: PolicyScreen
  onClose: () => void
  onSaved: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [rules, setRules] = useState<ReturnRule[]>(screen.rules)
  const [suggested, setSuggested] = useState(screen.suggestions)
  const [adding, setAdding] = useState<typeof NEW_RULE | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const catalog = useQuery({
    queryKey: ["catalogo", store.id],
    queryFn: () => api<{ products: CatalogItem[] }>(`/api/stores/${store.id}/catalog`),
    enabled: adding?.target === "product",
  })
  const dirty = JSON.stringify(rules) !== JSON.stringify(screen.rules)
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const result = await api<PolicyScreen>(`/api/stores/${store.id}/return-policy/rules`, {
        method: "PUT",
        body: {
          rules: rules.map(({ productName: _, ...rule }) => rule),
        },
      })
      queryClient.setQueryData(["politica-de-cambios", store.id], result)
      void queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", store.id] })
      onSaved()
      toast.success("Guardado. Lo que ya se vendió conserva la regla con que se vendió.")
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }
  const addRule = () => {
    if (!adding) return
    const product = catalog.data?.products.find((p) => p.id === adding.productId)
    setRules((list) => [
      ...list,
      {
        target: adding.target,
        category: adding.target === "category" ? adding.category : null,
        productId: adding.target === "product" ? adding.productId : null,
        productName: product?.name ?? null,
        groupKey: null,
        kind: adding.kind,
        days: adding.kind === "days" ? adding.days : null,
        condition: adding.kind === "condition" ? adding.condition.trim() : null,
      },
    ])
    setAdding(null)
  }
  const canAdd =
    !!adding &&
    (adding.target === "category" ? !!adding.category : !!adding.productId) &&
    (adding.kind !== "condition" || adding.condition.trim().length >= 3)
  return (
    <FormDrawer
      open
      title="Productos con otra regla"
      description="Una regla para una categoría o un producto. Si vino fallado, vale «Si vino fallado», no estas reglas."
      onClose={onClose}
      onSubmit={(e) => void submit(e)}
      isDirty={dirty}
      isSubmitting={saving}
      error={error}
      submitLabel="Guardar"
    >
      <FieldGroup className="gap-5">
        <ul className="flex flex-col gap-2">
          {rules.length === 0 && suggested.length === 0 ? (
            <li className="text-sm text-muted-foreground">
              Todos tus productos siguen la política de la tienda.
            </li>
          ) : null}
          {rules.map((rule, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: la lista se edita en su orden
              key={i}
              className="flex items-start justify-between gap-2 rounded-lg border p-3 text-sm"
            >
              <span>
                <b>{ruleTarget(rule)}</b>: {ruleText(rule)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
                aria-label={`Quitar la regla de ${ruleTarget(rule)}`}
                onClick={() => setRules((list) => list.filter((_, j) => j !== i))}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
          {suggested.map((s, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: las sugerencias no cambian de orden
              key={`s${i}`}
              className="flex flex-col gap-2 rounded-lg border border-dashed border-agent/70 bg-agent-soft p-3 text-sm"
            >
              <span className="flex flex-wrap items-center gap-2">
                <b>
                  {s.rules
                    .map((r) =>
                      r.target === "on_sale" ? "Lo que se vendió en oferta" : r.category,
                    )
                    .join(" y ")}
                </b>
                <Badge variant="outline">Sugerida</Badge>
              </span>
              <span className="text-muted-foreground">{s.why}</span>
              <span>{ruleText({ ...s.rules[0]!, days: null })}</span>
              <span className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  className="min-h-11 md:min-h-9"
                  onClick={() => {
                    setRules((list) => [
                      ...list,
                      ...s.rules.map((r) => ({
                        ...r,
                        productId: null,
                        groupKey: null,
                        days: null,
                      })),
                    ])
                    setSuggested((list) => list.filter((_, j) => j !== i))
                  }}
                >
                  Usar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-11 md:min-h-9"
                  onClick={() => setSuggested((list) => list.filter((_, j) => j !== i))}
                >
                  Descartar
                </Button>
              </span>
            </li>
          ))}
        </ul>
        {suggested.length ? (
          <p className="text-xs text-muted-foreground">
            Te las proponemos por lo que tienes en tu catálogo.
          </p>
        ) : null}

        {adding ? (
          <fieldset className="flex flex-col gap-4 rounded-lg border p-3">
            <legend className="px-1 text-sm font-semibold">Nueva regla</legend>
            <Choices
              legend="¿A qué productos?"
              value={adding.target}
              onChange={(v) => setAdding({ ...adding, target: v })}
              options={[
                { value: "category", label: "Una categoría" },
                { value: "product", label: "Un producto" },
              ]}
            />
            {adding.target === "category" ? (
              screen.categories.length ? (
                <Choices
                  legend="Categoría"
                  description="Las que ya pusiste en tus productos."
                  value={adding.category}
                  onChange={(v) => setAdding({ ...adding, category: v })}
                  options={screen.categories.map((c) => ({
                    value: c.name,
                    label: c.name,
                    description: `${c.products} productos`,
                  }))}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Tus productos todavía no tienen categoría. Ponla en su ficha, o elige un producto.
                </p>
              )
            ) : (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                Producto
                <select
                  className="min-h-11 rounded-md border bg-background px-3"
                  value={adding.productId}
                  onChange={(e) => setAdding({ ...adding, productId: e.target.value })}
                >
                  <option value="">{catalog.isPending ? "Cargando…" : "Elige el producto"}</option>
                  {(catalog.data?.products ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Choices
              legend="¿Qué regla tienen?"
              value={adding.kind}
              onChange={(v) => setAdding({ ...adding, kind: v })}
              options={RULE_KIND_OPTIONS}
            />
            {adding.kind === "days" ? (
              <DaysField
                legend="¿Hasta cuándo?"
                value={adding.days}
                onChange={(d) => setAdding({ ...adding, days: d })}
              />
            ) : null}
            {adding.kind === "condition" ? (
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                ¿Cuál condición?
                <Input
                  maxLength={200}
                  placeholder="Solo cerrado y con su sello."
                  value={adding.condition}
                  onChange={(e) => setAdding({ ...adding, condition: e.target.value })}
                />
                <span className="text-xs font-normal text-muted-foreground">
                  {adding.condition.length} de 200 · Sofi la repite tal cual y una persona la
                  revisa.
                </span>
              </label>
            ) : null}
            <span className="flex gap-2">
              <Button type="button" className="min-h-11" disabled={!canAdd} onClick={addRule}>
                Agregar
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                onClick={() => setAdding(null)}
              >
                Cancelar
              </Button>
            </span>
          </fieldset>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 self-start"
            onClick={() => setAdding({ ...NEW_RULE })}
          >
            <Plus aria-hidden />
            Agregar una categoría o un producto
          </Button>
        )}
        <p className="text-xs text-muted-foreground">
          Si dos reglas tocan el mismo producto, vale la del producto, luego la de su categoría,
          luego la de oferta. La regla se guarda en la venta, como la garantía: lo vendido conserva
          la regla con que se vendió.
        </p>
      </FieldGroup>
    </FormDrawer>
  )
}
