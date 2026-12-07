import {
  Badge,
  Button,
  cn,
  FieldDescription,
  FieldGroup,
  FieldLegend,
  FieldSet,
  Input,
  RadioGroup,
  RadioGroupItem,
  Textarea,
  toast,
} from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import {
  AiSuggestion,
  ErrorState,
  type FieldControl,
  FormDrawer,
  FormFieldGroup,
  RadioChips,
  SkeletonRegion,
  setSubmitErrors,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CircleCheck, Lock, Plus, WandSparkles } from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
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
  type ReturnMoney,
  type ReturnPolicy,
  type ReturnRule,
  RULE_KIND_OPTIONS,
  type RuleKind,
  ruleTarget,
  ruleTargetKey,
  ruleText,
  WHEN_OPTIONS,
} from "./lib/return-policy"
import { type CatalogItem, money, moneyInput, readMoney } from "./lib/store"
import { PolicyPagesSection } from "./return-policy-pages"
import { PolicyText } from "./storefront/returns"
import { StoreHeader, useStoreContext } from "./stores"
import { DurationChips } from "./warranty-fields"

/**
 * Cambios y devoluciones (lienzo «gestorIA · Cambios y devoluciones, en dos», tablero 03, y su ronda
 * de devolución y garantía): en «Si se arrepiente», dos tarjetas con su interruptor: el **cambio** (se
 * lleva otro producto) y la **devolución** (lo devuelve y recupera lo que pagó: saldo a favor, su
 * dinero o lo elige ella), con cómo lo devuelve y los productos con otra regla. Aparte, la
 * **garantía** de la tienda (si le llegó fallado), que vale aunque no haya cambio ni devolución. Al
 * final, la nota y las páginas de la tienda en línea. Encender y apagar valen al momento con lo que
 * estaba guardado, con «Deshacer». Hasta «Usar esta política», Sofi no promete cambios ni devoluciones.
 */
export function ReturnPolicyPage() {
  const { store } = useStoreContext()
  const screen = useQuery({
    queryKey: policyKey(store.id),
    queryFn: () => fetchPolicy(store.id),
  })
  return (
    <>
      <StoreHeader
        title="Cambios y devoluciones"
        subtitle="Lo que tu clienta puede hacer si se arrepiente y si le llegó fallado. Lo lee igual en tu tienda en línea, el carrito, su pedido y con Sofi."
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

const policyKey = (storeId: string) => ["politica-de-cambios", storeId]
const fetchPolicy = (storeId: string) => api<PolicyScreen>(`/api/stores/${storeId}/return-policy`)

/** Lo que abre «Editar»: una tarjeta, la garantía, cómo lo devuelve o la nota. */
type Drawer = "exchange" | "return" | "fault" | "how" | "note"
type LineKey = "exchange" | "return"

/** El interruptor de cada tarjeta de arriba. */
const SWITCH: Record<LineKey, "exchanges" | "returns"> = {
  exchange: "exchanges",
  return: "returns",
}

/** Lo que cambia cada cajón: para «Volver a la recomendada» y saber si ya no lo es. */
const DRAWER_FIELDS: Record<Drawer, (keyof ReturnPolicy)[]> = {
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
  note: "note",
}

const LINE_NAME: Record<LineKey, string> = {
  exchange: "Cambio",
  return: "Devolución",
}

/** «el cambio», «la devolución»: para los avisos. */
const LINE_THE: Record<LineKey, string> = {
  exchange: "el cambio",
  return: "la devolución",
}

/** «encenderlo», «encenderla». */
const LINE_IT: Record<LineKey, "lo" | "la"> = {
  exchange: "lo",
  return: "la",
}

/** Qué es cada una, en una línea. */
const LINE_WHAT: Record<LineKey, string> = {
  exchange: "Se lleva otro producto: otra talla, color o modelo.",
  return: "Devuelve el producto y recupera lo que pagó.",
}

/** Cómo recupera lo que pagó, en lo que promete encender la devolución. */
const RETURN_PROMISE: Record<ReturnMoney, string> = {
  credit: "saldo a favor",
  refund: "su dinero",
  choice: "ella elige: saldo a favor o su dinero",
}

/**
 * Lo que promete una tarjeta encendida con lo guardado: «hasta 15 días, su dinero». Es una ayuda para
 * la tienda, armada de su política; lo que lee la clienta lo arma siempre el servidor.
 */
function promiseOf(key: LineKey, policy: ReturnPolicy, currency: string): string {
  if (key === "return")
    return `hasta ${policy.returnDays} días, ${RETURN_PROMISE[policy.returnMoney]}`
  const cost =
    policy.exchangeCost === "free"
      ? "gratis"
      : policy.exchangeCost === "shipping"
        ? "paga el envío del cambio"
        : `${money(policy.exchangeFeeCents, currency)} por cambio`
  return `hasta ${policy.exchangeDays} días, ${cost}`
}

/** El aviso de encender: dice qué quedó prometido, con «Deshacer». */
function toastTurnedOn(
  key: LineKey,
  policy: ReturnPolicy,
  screen: PolicyScreen,
  undo: () => Promise<unknown>,
) {
  toast.success(
    `Encendiste ${LINE_THE[key]}: ${promiseOf(key, policy, screen.currency)}.${
      screen.adopted ? ` Sofi ya ${LINE_IT[key]} ofrece.` : ""
    }`,
    {
      action: {
        label: "Deshacer",
        onClick: () => void undo().catch((error: Error) => toast.error(error.message)),
      },
    },
  )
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
    afterSave(queryClient, store.id, result)
    return result
  }
}

/** Lo guardado se ve al momento aquí, en el resumen de Configuración y en lo que sabe Sofi. */
function afterSave(queryClient: QueryClient, storeId: string, result: PolicyScreen) {
  queryClient.setQueryData(policyKey(storeId), result)
  void queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", storeId] })
  void queryClient.invalidateQueries({ queryKey: ["sofi-fuentes", storeId] })
}

/**
 * Guarda «Productos con otra regla»: el servidor guarda la lista entera, así que antes se vuelve a leer
 * la de hoy (otra pestaña pudo cambiarla mientras el cajón estaba abierto) y solo se toca la regla de
 * este cajón. Devuelve la lista de antes, para «Deshacer».
 */
function useSaveRules() {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return async (change: (rules: ReturnRule[]) => ReturnRule[]) => {
    const fresh = await queryClient.fetchQuery({
      queryKey: policyKey(store.id),
      queryFn: () => fetchPolicy(store.id),
      staleTime: 0,
    })
    const rules = change(fresh.rules)
    const result = await api<PolicyScreen>(`/api/stores/${store.id}/return-policy/rules`, {
      method: "PUT",
      body: { rules: rules.map(({ productName: _, ...rule }) => rule) },
    })
    afterSave(queryClient, store.id, result)
    return { before: fresh.rules, result }
  }
}

function PolicyView({ screen }: { screen: PolicyScreen }) {
  const { store } = useStoreContext()
  const save = useSavePolicy()
  const [drawer, setDrawer] = useState<Drawer | null>(null)
  /** El cajón de una regla: `index` nulo es una nueva. */
  const [ruleDrawer, setRuleDrawer] = useState<{ index: number | null; n: number } | null>(null)
  // Lo que cambió al guardar va en verde un momento (tablero 03, E).
  const [changed, setChanged] = useState<string | null>(null)
  useEffect(() => {
    if (!changed) return
    const timer = setTimeout(() => setChanged(null), 4000)
    return () => clearTimeout(timer)
  }, [changed])
  // Al cerrar un cajón, el foco vuelve a su «Editar».
  const opener = useRef<HTMLElement | null>(null)
  const remember = () => {
    opener.current = document.activeElement as HTMLElement | null
  }
  const open = (which: Drawer) => {
    remember()
    setDrawer(which)
  }
  const openRule = (index: number | null) => {
    if (!ruleDrawer) remember()
    setRuleDrawer((before) => ({ index, n: (before?.n ?? 0) + 1 }))
  }
  const close = () => {
    setDrawer(null)
    setRuleDrawer(null)
    requestAnimationFrame(() => opener.current?.focus())
  }
  const [busy, setBusy] = useState<LineKey | "adopt" | null>(null)
  const line = (key: CustomerLine["key"]) => screen.customer.lines.find((l) => l.key === key)!

  /** Encender y apagar valen al momento con lo que estaba guardado, con «Deshacer». */
  const flip = async (key: LineKey, on: boolean) => {
    const before = screen.policy
    const after = { ...before, [SWITCH[key]]: on }
    const undo = () => save({ policy: before, part: "lines" }).then(() => setChanged(key))
    setBusy(key)
    try {
      await save({ policy: after, part: "lines" })
      setChanged(key)
      if (on) toastTurnedOn(key, after, screen, undo)
      else
        toast.success(
          screen.adopted
            ? `Apagaste «${LINE_NAME[key]}». Sofi ya no ${LINE_IT[key]} ofrece.`
            : `Apagaste «${LINE_NAME[key]}».`,
          {
            action: {
              label: "Deshacer",
              onClick: () => void undo().catch((error: Error) => toast.error(error.message)),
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

  const categories = screen.categories.slice(0, 3).map((c) => c.name.toLowerCase())
  const fault = line("fault")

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
        <div className="flex flex-col items-start gap-3 rounded-xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm text-primary-soft-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>
            Te proponemos esta política
            {categories.length ? ` según lo que vendes: ${categories.join(", ")}` : ""}. Tú la
            confirmas o la cambias. Hasta que toques «Usar esta política», Sofi no promete cambios
            ni devoluciones.
          </p>
          <Button
            type="button"
            className="min-h-11 w-full shrink-0 sm:w-auto"
            disabled={busy === "adopt"}
            onClick={() => void adopt()}
          >
            {busy === "adopt" ? "Guardando…" : "Usar esta política"}
          </Button>
        </div>
      )}

      <SectionHead
        title="Si se arrepiente"
        text="Cambia o devuelve lo que compró aunque esté bien. Tú decides si lo aceptas y hasta cuándo."
      />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-4">
        {(["exchange", "return"] as const).map((key) => (
          <LineCard
            key={key}
            line={line(key)}
            name={LINE_NAME[key]}
            what={LINE_WHAT[key]}
            steps={stepsOf(key, screen.policy, screen.approver)}
            whenOn={`Al encender${LINE_IT[key]}: ${promiseOf(key, screen.policy, screen.currency)}.`}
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
      <section className="elevated flex flex-col divide-y rounded-xl border bg-card">
        <PartRow title="Cómo lo devuelve" fresh={changed === "how"} onEdit={() => open("how")}>
          {screen.customer.how}
        </PartRow>
        <RulesPart
          screen={screen}
          fresh={changed === "rules"}
          onSaved={() => setChanged("rules")}
          onAdd={() => openRule(null)}
          onEdit={(index) => openRule(index)}
        />
      </section>

      <SectionHead
        title="Garantía"
        text="Si le llegó fallado. Vale aunque no aceptes cambios ni devoluciones, y las reglas por producto no la cambian."
      />
      <section className="elevated flex flex-col rounded-xl border bg-card">
        <PartRow
          title={fault.until ? `La de la tienda · ${fault.until}` : "La de la tienda"}
          editName="Garantía de la tienda"
          fresh={changed === "fault"}
          onEdit={() => open("fault")}
        >
          <div className="flex flex-col gap-2">
            <ClientBox title="Así lo lee tu clienta" line={fault} />
            <p className="text-xs text-muted-foreground">
              Un producto puede tener otra garantía, o ninguna, en su ficha del{" "}
              <Link to="/s/$id/catalog" params={{ id: store.id }} className="underline">
                Catálogo
              </Link>
              .
            </p>
          </div>
        </PartRow>
      </section>

      <section className="elevated flex flex-col rounded-xl border bg-card">
        <PartRow
          title="Nota para tu clienta"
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

      <PolicyPagesSection storeId={store.id} screen={screen} onEditNote={() => open("note")} />

      {ruleDrawer ? (
        <RuleDrawer
          key={ruleDrawer.n}
          screen={screen}
          index={ruleDrawer.index}
          onClose={close}
          onSaved={() => setChanged("rules")}
          onEditOther={(index) => openRule(index)}
        />
      ) : drawer ? (
        <PartDrawer
          key={drawer}
          which={drawer}
          screen={screen}
          onClose={close}
          onSaved={() => setChanged(drawer)}
        />
      ) : null}
    </div>
  )
}

/** El título de una parte de la página, con lo que abarca en una línea. */
function SectionHead({ title, text }: { title: string; text: string }) {
  return (
    <div className="mt-2 flex flex-col gap-0.5">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{text}</p>
    </div>
  )
}

/** «Así lo lee tu clienta»: el texto que arma el servidor, en su recuadro verde. */
function ClientBox({ title, line }: { title: string; line: CustomerLine }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-success/40 bg-success/10 p-3 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      <span>
        <PolicyText text={line.text} />
      </span>
      {line.more ? <span className="text-xs text-muted-foreground">{line.more}</span> : null}
    </div>
  )
}

function LineCard({
  line,
  name,
  what,
  steps,
  whenOn,
  busy,
  fresh,
  onFlip,
  onEdit,
}: {
  line: CustomerLine
  name: string
  what: string
  steps: string[]
  /** Lo que queda prometido al encenderla, con lo guardado (solo se ve apagada). */
  whenOn: string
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
            <h3 id={`${id}-name`} className="font-semibold">
              <label htmlFor={id}>
                {name}
                {line.until ? (
                  <span className="font-normal text-muted-foreground"> · {line.until}</span>
                ) : null}
              </label>
            </h3>
            {/* También apagada: lo que elija vale cuando la encienda. */}
            <EditButton name={name} onClick={onEdit} />
          </div>
          <p className="text-sm text-muted-foreground">{what}</p>
          {line.on ? null : <p className="text-sm text-muted-foreground">{whenOn}</p>}
        </div>
      </div>
      {line.on ? (
        <div className="flex flex-col gap-2 rounded-lg bg-surface-muted p-3">
          <h4 className="text-xs font-semibold text-muted-foreground">Qué pasa</h4>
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
      <ClientBox title="Así lo lee tu clienta" line={line} />
    </section>
  )
}

function PartRow({
  title,
  editName,
  fresh,
  onEdit,
  children,
}: {
  title: string
  /** El nombre de «Editar» para el lector de pantalla, si no es el título. */
  editName?: string
  fresh: boolean
  onEdit: () => void
  children: ReactNode
}) {
  return (
    <div
      className={cn("flex flex-col gap-1 px-4 py-3 transition-colors", fresh && "bg-success/10")}
    >
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        <EditButton name={editName ?? title} onClick={onEdit} />
      </div>
      <div className="text-sm">{children}</div>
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

const DRAWER_TITLE: Record<Drawer, string> = {
  exchange: "Cambio",
  return: "Devolución",
  fault: "Garantía de la tienda",
  how: "Cómo lo devuelve",
  note: "Nota para tu clienta",
}

/** Lo que leerá la clienta de esta parte, con lo que se está eligiendo. */
function customerPart(customer: CustomerPolicy, which: Drawer) {
  if (which === "how") return { title: "Cómo lo devuelves", text: customer.how }
  if (which === "note") return { title: "Nota de la tienda", text: customer.note ?? "" }
  const line = customer.lines.find((l) => l.key === which)!
  return {
    title: `${line.title}${line.until ? ` · ${line.until}` : ""}`,
    text: line.text,
    more: line.more,
  }
}

export function PartDrawer({
  which,
  screen,
  onClose,
  onSaved,
}: {
  which: Drawer
  screen: PolicyScreen
  onClose: () => void
  onSaved: () => void
}) {
  const { store } = useStoreContext()
  const save = useSavePolicy()
  const fields = DRAWER_FIELDS[which]
  // Una tarjeta apagada se edita igual: lo elegido vale al encenderla, con «Guardar y encender».
  const lineKey = which === "exchange" || which === "return" ? which : null
  const off = lineKey !== null && !screen.policy[SWITCH[lineKey]]
  const form = useAppForm({
    defaultValues: screen.policy,
    // Los días que no valen se dicen en su campo; el plazo de la otra tarjeta no está en pantalla.
    validators: {
      onSubmit: ({ value }) => {
        const key = which === "exchange" ? "exchangeDays" : which === "return" ? "returnDays" : null
        const problem = key ? daysProblem(value[key]) : undefined
        return key && problem ? { fields: { [key]: problem } } : undefined
      },
    },
    onSubmit: async ({ value }) => {
      if (lineKey && off) {
        const before = screen.policy
        const after = { ...value, [SWITCH[lineKey]]: true }
        await save({ policy: after, part: PART_OF[which] })
        onSaved()
        toastTurnedOn(lineKey, after, screen, () =>
          save({ policy: before, part: PART_OF[which] }).then(onSaved),
        )
        onClose()
        return
      }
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
  // Apagada, la vista previa se pide encendida: muestra lo que leerá cuando la encienda.
  const asked = lineKey && off ? { ...values, [SWITCH[lineKey]]: true } : values
  const preview = usePreview(store.id, asked, screen)
  const part = customerPart(preview.customer, which)
  // El sí o no no cuenta: la recomendada habla de cómo es, no de si está encendida.
  const choices = fields.filter((f) => f !== "exchanges" && f !== "returns")
  const isRecommended = choices.every(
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
  // Lo que la vista previa dice que no vale se dice en su campo (o junto a los botones), sin apagar
  // «Guardar»: si igual se pulsa, el servidor rechaza lo mismo y llega al mismo lugar.
  const problems = JSON.stringify(preview.fields)
  const saidProblems = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando cambia lo que dice la vista previa.
  useEffect(() => {
    if (problems === "{}" && !saidProblems.current) return
    saidProblems.current = problems !== "{}"
    setSubmitErrors(form, { fields: JSON.parse(problems) as Record<string, string> })
  }, [problems])
  const it = lineKey ? LINE_IT[lineKey] : "la"

  return (
    <FormDrawer
      {...surface}
      open
      title={DRAWER_TITLE[which]}
      description={
        lineKey
          ? off
            ? `Está apagad${it === "la" ? "a" : "o"}. Lo que elijas aquí vale cuando ${it} enciendas.`
            : LINE_WHAT[lineKey]
          : which === "fault"
            ? "Es para lo que llegó fallado. Vale aunque no aceptes cambios ni devoluciones. Un producto puede tener otra en su ficha del Catálogo."
            : undefined
      }
      onClose={onClose}
      // «Cancelar» sin cambios cierra sin preguntar; apagada, la línea sigue en «No».
      isDirty={surface.isDirty}
      submitLabel={off ? "Guardar y encender" : "Guardar"}
    >
      <FieldGroup className="gap-6">
        <div
          aria-live="polite"
          aria-busy={preview.loading}
          className={cn(
            "flex flex-col gap-1 rounded-lg border p-3 text-sm",
            off ? "border-border bg-surface-muted" : "border-success/40 bg-success/10",
          )}
        >
          <span className="text-xs font-medium text-muted-foreground">
            {off ? `Así lo leerá tu clienta cuando ${it} enciendas` : "Así lo leerá tu clienta"}
          </span>
          <span>
            <b>{part.title}.</b> {part.text ? <PolicyText text={part.text} /> : "Sin nota."}
          </span>
          {"more" in part && part.more ? (
            <span className="text-xs text-muted-foreground">{part.more}</span>
          ) : null}
        </div>

        {which === "exchange" ? (
          <>
            <form.AppField
              name="exchangeDays"
              validators={{ onChange: ({ value }) => daysProblem(value) }}
            >
              {(field) => (
                <field.Group legend="¿Hasta cuándo puede cambiarlo ella?">
                  {(control) => (
                    <DaysChoice
                      legend="¿Hasta cuándo puede cambiarlo ella?"
                      value={field.state.value}
                      onChange={field.handleChange}
                      control={control}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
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
            <form.AppField
              name="returnDays"
              validators={{ onChange: ({ value }) => daysProblem(value) }}
            >
              {(field) => (
                <field.Group legend="¿Hasta cuándo puede devolverlo ella?">
                  {(control) => (
                    <DaysChoice
                      legend="¿Hasta cuándo puede devolverlo ella?"
                      value={field.state.value}
                      onChange={field.handleChange}
                      control={control}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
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
                <FormFieldGroup legend="¿Cuánto dura tu garantía?">
                  {(control) => (
                    <DurationChips
                      label="¿Cuánto dura tu garantía?"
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
                Con «Sin garantía» no hay más que elegir aquí. Si le llegó fallado, Sofi no le
                ofrece cambiarlo ni devolverle su dinero; si ella insiste, lo pasa a una persona.
              </p>
            ) : (
              <>
                <Choices
                  legend="Si le llegó fallado, ¿qué le ofreces?"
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
            <FieldSet className="gap-1">
              <FieldLegend variant="label" className="mb-1">
                ¿Cómo tiene que estar el producto?
              </FieldLegend>
              <FieldDescription>
                Vale para el cambio y la devolución. Si le llegó fallado, no se pide.
              </FieldDescription>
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
            </FieldSet>
            <FieldSet className="gap-1">
              <FieldLegend variant="label" className="mb-1">
                ¿Por dónde lo devuelve ella?
              </FieldLegend>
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
            </FieldSet>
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
                  for (const f of choices) set(f, screen.recommended[f] as never)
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
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      <ChoiceList value={value} onChange={onChange} options={options} />
    </fieldset>
  )
}

/** Las opciones de `Choices` sin su leyenda (la pone un `field.Group`, que también dice el error). */
function ChoiceList<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T
  onChange: (value: T) => void
  options: readonly { value: T; label: string; description?: string }[]
}) {
  const id = useId()
  return (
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

/** Lo que se dice cuando los días no valen: el rango es el del servidor (`days` de `return-policy.ts`). */
const DAYS_PROBLEM = "Escribe los días con un número entero de 1 a 365."

/** Los días valen si son un entero de 1 a 365; si no, se dice en su campo (nunca se guarda otro número). */
const daysProblem = (days: number): string | undefined =>
  Number.isInteger(days) && days >= 1 && days <= 365 ? undefined : DAYS_PROBLEM

/**
 * 3, 7, 15 o 30 días, u «Otro» con su número. Va dentro de un `field.Group` (que pone la leyenda y
 * dice el error). Lo escrito que no vale (0, 999, vacío, un decimal) llega al formulario tal cual
 * (vacío y texto, como 0) para que el campo lo diga: antes se ignoraba y quedaba guardado el plazo anterior.
 */
function DaysChoice({
  legend,
  value,
  onChange,
  control,
}: {
  legend: string
  value: number
  onChange: (days: number) => void
  control: FieldControl
}) {
  const preset = (DAY_PRESETS as readonly number[]).includes(value)
  const [other, setOther] = useState(!preset)
  const [text, setText] = useState(preset ? "" : String(value))
  return (
    <>
      <RadioChips
        aria-label={legend}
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
            id={control.id}
            inputMode="numeric"
            aria-label="Cuántos días"
            aria-invalid={control.props["aria-invalid"]}
            aria-describedby={control.describedBy}
            className="w-24"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              const n = Number(e.target.value)
              onChange(e.target.value.trim() === "" || Number.isNaN(n) ? 0 : n)
            }}
          />
          <span className="text-sm">días</span>
        </div>
      ) : null}
    </>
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

/** Si dos reglas son para lo mismo: la misma categoría, el mismo producto, la oferta o el grupo. */
const sameTarget = (a: ReturnRule, b: ReturnRule) => ruleTargetKey(a) === ruleTargetKey(b)

/**
 * «Productos con otra regla» en la página (lienzo de la ronda, tablero 06): una fila por regla, cada
 * una con su «Editar», y las que le proponemos por su catálogo con «Usar».
 */
function RulesPart({
  screen,
  fresh,
  onSaved,
  onAdd,
  onEdit,
}: {
  screen: PolicyScreen
  fresh: boolean
  onSaved: () => void
  onAdd: () => void
  onEdit: (index: number) => void
}) {
  const saveRules = useSaveRules()
  const [using, setUsing] = useState<number | null>(null)
  const use = async (i: number) => {
    const suggestion = screen.suggestions[i]
    if (!suggestion) return
    const added: ReturnRule[] = suggestion.rules.map((r) => ({
      ...r,
      productId: null,
      groupKey: null,
      days: null,
    }))
    setUsing(i)
    try {
      await saveRules((list) => [
        ...list,
        ...added.filter((r) => !list.some((x) => sameTarget(x, r))),
      ])
      onSaved()
      toast.success(`Agregaste la regla de ${added.map(ruleTarget).join(" y ")}.`, {
        action: {
          label: "Deshacer",
          onClick: () =>
            void saveRules((list) => list.filter((x) => !added.some((r) => sameTarget(x, r))))
              .then(onSaved)
              .catch((error: Error) => toast.error(error.message)),
        },
      })
    } catch (error) {
      toast.error((error as Error).message)
    } finally {
      setUsing(null)
    }
  }
  return (
    <div
      className={cn("flex flex-col gap-2 px-4 py-3 transition-colors", fresh && "bg-success/10")}
    >
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Productos con otra regla</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 md:min-h-9"
          onClick={onAdd}
        >
          <Plus aria-hidden />
          Agregar una regla
        </Button>
      </div>
      {screen.rules.length ? (
        <ul className="flex flex-col divide-y rounded-lg border">
          {screen.rules.map((rule, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: la posición es la de la lista guardada
              key={i}
              className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm"
            >
              <span className="min-w-0">
                <b>{ruleTarget(rule)}</b> · {ruleText(rule)}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 min-w-11 shrink-0 md:min-h-9"
                aria-label={`Editar la regla de ${ruleTarget(rule)}`}
                onClick={() => onEdit(i)}
              >
                Editar
              </Button>
            </li>
          ))}
        </ul>
      ) : screen.suggestions.length ? null : (
        <p className="text-sm text-muted-foreground">Todos tus productos siguen esta política.</p>
      )}
      {screen.suggestions.map((s, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: las sugerencias no cambian de orden
          key={`s${i}`}
          className="flex flex-col gap-2 rounded-lg border border-dashed border-agent/70 bg-agent-soft p-3 text-sm"
        >
          <span className="flex flex-wrap items-center gap-2">
            <b>
              {s.rules
                .map((r) => (r.target === "on_sale" ? "Lo que se vendió en oferta" : r.category))
                .join(" y ")}
            </b>
            <Badge variant="outline">Sugerida</Badge>
          </span>
          <span className="text-muted-foreground">{s.why}</span>
          <span>{ruleText({ ...s.rules[0]!, days: null })}</span>
          <Button
            type="button"
            size="sm"
            className="min-h-11 self-start md:min-h-9"
            disabled={using !== null}
            onClick={() => void use(i)}
          >
            {using === i ? "Guardando…" : "Usar"}
          </Button>
        </div>
      ))}
    </div>
  )
}

interface RuleDraft {
  target: ReturnRule["target"]
  category: string
  productId: string
  kind: RuleKind
  days: number
}

/** La regla que se guarda con lo elegido; lo que no se elige aquí (el grupo, la condición) queda. */
function ruleOf(
  value: RuleDraft,
  existing: ReturnRule | null,
  productName: string | null,
): ReturnRule {
  return {
    target: value.target,
    category: value.target === "category" ? value.category : null,
    productId: value.target === "product" ? value.productId : null,
    productName: value.target === "product" ? productName : null,
    groupKey: value.target === "group" ? (existing?.groupKey ?? null) : null,
    kind: value.kind,
    days: value.kind === "days" ? value.days : null,
    condition: value.kind === "condition" ? (existing?.condition ?? null) : null,
  }
}

/**
 * El cajón de una regla (tablero 06): para quién y cuál, con un solo «Guardar». Guarda la lista entera
 * con esta regla cambiada, agregada o quitada («Quitar la regla», con «Deshacer»). Una regla de antes
 * (un grupo) solo cambia su regla, no a quién se aplica.
 */
export function RuleDrawer({
  screen,
  index,
  onClose,
  onSaved,
  onEditOther,
}: {
  screen: PolicyScreen
  index: number | null
  onClose: () => void
  onSaved: () => void
  onEditOther: (index: number) => void
}) {
  const { store } = useStoreContext()
  const saveRules = useSaveRules()
  const [existing] = useState<ReturnRule | null>(() =>
    index === null ? null : (screen.rules[index] ?? null),
  )
  const [removing, setRemoving] = useState(false)
  const form = useAppForm({
    defaultValues: {
      target: existing?.target ?? "category",
      category: existing?.category ?? "",
      productId: existing?.productId ?? "",
      kind: existing?.kind ?? "none",
      days: existing?.days ?? 15,
    } as RuleDraft,
    // Lo que falta se dice en su campo (antes «Guardar» se apagaba sin decir por qué).
    validators: {
      onSubmit: ({ value }) => {
        const fields: Record<string, string> = {}
        if (value.target === "category" && !value.category) fields.category = "Elige una categoría."
        if (value.target === "product" && !value.productId) fields.productId = "Elige el producto."
        if (value.kind === "days") {
          const problem = daysProblem(value.days)
          if (problem) fields.days = problem
        }
        return Object.keys(fields).length > 0 ? { fields } : undefined
      },
    },
    onSubmit: async ({ value }) => {
      const product = catalog.data?.products.find((p) => p.id === value.productId)
      const rule = ruleOf(value, existing, product?.name ?? existing?.productName ?? null)
      await saveRules((list) => {
        const at = existing ? list.findIndex((r) => sameTarget(r, existing)) : -1
        if (list.some((r, i) => i !== at && sameTarget(r, rule)))
          throw new Error("Ya tiene una regla: edítala.")
        return at < 0 ? [...list, rule] : list.map((r, i) => (i === at ? rule : r))
      })
      onSaved()
      toast.success(
        existing
          ? `Guardaste la regla de ${ruleTarget(rule)}.`
          : `Agregaste la regla de ${ruleTarget(rule)}.`,
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const set = <K extends keyof RuleDraft>(key: K, value: RuleDraft[K]) =>
    form.setFieldValue(key, value as never)
  const catalog = useQuery({
    queryKey: ["catalogo", store.id],
    queryFn: () => api<{ products: CatalogItem[] }>(`/api/stores/${store.id}/catalog`),
    enabled: values.target === "product",
  })
  const products = [
    ...(existing?.target === "product" &&
    existing.productId &&
    !catalog.data?.products.some((p) => p.id === existing.productId)
      ? [{ value: existing.productId, label: existing.productName ?? "Un producto" }]
      : []),
    ...(catalog.data?.products ?? []).map((p) => ({ value: p.id, label: p.name })),
  ]
  const chosen =
    values.target === "category"
      ? !!values.category
      : values.target === "product"
        ? !!values.productId
        : true
  const draft = ruleOf(values, existing, null)
  // Una regla por destino: si ya tiene una, se edita esa (el servidor guarda solo la primera).
  const taken = chosen
    ? screen.rules.findIndex((r, i) => sameTarget(r, draft) && (existing === null || i !== index))
    : -1
  const legacy = existing && !RULE_KIND_OPTIONS.some((o) => o.value === existing.kind)

  const remove = async () => {
    if (!existing) return
    setRemoving(true)
    try {
      let at = -1
      let removed: ReturnRule = existing
      await saveRules((list) => {
        at = list.findIndex((r) => sameTarget(r, existing))
        if (at >= 0) removed = list[at]!
        return list.filter((_, i) => i !== at)
      })
      onSaved()
      const name = ruleTarget(removed)
      // Otra pestaña ya la había quitado: no hay nada que deshacer.
      if (at < 0) {
        toast.info(`La regla de ${name} ya no estaba.`)
        onClose()
        return
      }
      toast.success(`Quitaste la regla de ${name}.`, {
        action: {
          label: "Deshacer",
          // Vuelve en su lugar, si nadie le puso otra mientras tanto.
          onClick: () =>
            void saveRules((list) =>
              list.some((r) => sameTarget(r, removed))
                ? list
                : [...list.slice(0, at), removed, ...list.slice(at)],
            )
              .then(onSaved)
              .catch((error: Error) => toast.error(error.message)),
        },
      })
      onClose()
    } catch (error) {
      toast.error((error as Error).message)
      setRemoving(false)
    }
  }

  return (
    <FormDrawer
      {...surface}
      open
      title={existing ? `Regla de ${ruleTarget(existing)}` : "Nueva regla"}
      description="Si le llega fallado, vale la garantía, no estas reglas."
      onClose={onClose}
      submitLabel="Guardar"
      submitDisabled={removing}
      secondaryAction={
        existing
          ? {
              label: removing ? "Quitando…" : "Quitar la regla",
              onClick: () => void remove(),
              disabled: removing,
            }
          : undefined
      }
    >
      <FieldGroup className="gap-6">
        {values.target === "group" ? (
          <p className="text-sm">
            Para: <b>{ruleTarget(existing!)}</b>
          </p>
        ) : (
          <Choices
            legend="¿A quién?"
            value={values.target}
            onChange={(v) => set("target", v)}
            options={[
              { value: "category" as const, label: "Una categoría" },
              { value: "product" as const, label: "Un producto" },
              { value: "on_sale" as const, label: "Lo que se vendió en oferta" },
            ]}
          />
        )}
        {values.target === "category" ? (
          screen.categories.length ? (
            <form.AppField name="category">
              {(field) => (
                <field.Group legend="Categoría" description="Las que ya pusiste en tus productos.">
                  {() => (
                    <ChoiceList
                      value={field.state.value}
                      onChange={field.handleChange}
                      options={screen.categories.map((c) => ({
                        value: c.name,
                        label: c.name,
                        description: `${c.products} ${c.products === 1 ? "producto" : "productos"}`,
                      }))}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
          ) : (
            <p className="text-sm text-muted-foreground">
              Tus productos todavía no tienen categoría. Ponla en su ficha, o elige un producto.
            </p>
          )
        ) : null}
        {values.target === "product" ? (
          <form.AppField name="productId">
            {(field) => (
              <field.SelectField
                label="Producto"
                placeholder={catalog.isPending ? "Cargando…" : "Elige el producto"}
                options={products}
              />
            )}
          </form.AppField>
        ) : null}
        {taken >= 0 ? (
          <p role="status" className="text-sm">
            Ya tiene una regla:{" "}
            <Button
              type="button"
              variant="link"
              className="min-h-11 px-0"
              onClick={() => onEditOther(taken)}
            >
              edítala
            </Button>
          </p>
        ) : null}
        {legacy ? (
          <p className="text-sm text-muted-foreground">
            Hoy: {ruleText(existing)}. Queda así si no eliges otra.
          </p>
        ) : null}
        <Choices
          legend="¿Qué regla tiene?"
          value={values.kind}
          onChange={(v) => set("kind", v)}
          options={RULE_KIND_OPTIONS}
        />
        {values.kind === "days" ? (
          <form.AppField name="days" validators={{ onChange: ({ value }) => daysProblem(value) }}>
            {(field) => (
              <field.Group legend="¿Cuál plazo?">
                {(control) => (
                  <DaysChoice
                    legend="¿Cuál plazo?"
                    value={field.state.value}
                    onChange={field.handleChange}
                    control={control}
                  />
                )}
              </field.Group>
            )}
          </form.AppField>
        ) : null}
      </FieldGroup>
    </FormDrawer>
  )
}
