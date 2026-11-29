import { Badge, Button, cn, FieldGroup, Skeleton, toast } from "@odentia/ui"
import { ToggleGroup, ToggleGroupItem } from "@odentia/ui/components/toggle-group"
import {
  AgentMark,
  DataTable,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FormDrawer,
  KpiCard,
  PageNotice,
  PersonAvatar,
  RadioChips,
  SkeletonRegion,
  SubmitButton,
  submitErrorMessage,
  UsageMeter,
  useAppForm,
  useFormSurface,
  ViewTabs,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import {
  ArrowRight,
  CalendarHeart,
  Crown,
  HeartHandshake,
  Lock,
  type LucideIcon,
  Megaphone,
  PackagePlus,
  RefreshCw,
  ShoppingCart,
  Sparkles,
  Sunrise,
  Tag,
} from "lucide-react"
import { type ReactNode, useMemo, useState } from "react"
import { z } from "zod"
import { MoneyInput } from "./fields"
import { api } from "./lib/api"
import {
  ARGOS_ACTIONS,
  ARGOS_KEY,
  ARGOS_MODES,
  ARGOS_TABS,
  type ArgosAction,
  type ArgosCampaignStats,
  type ArgosMode,
  type ArgosPlanCampaign,
  type ArgosPlanRecipient,
  type ArgosTab,
  type ArgosView,
  type ArgosWaiting,
  argosTabOf,
  budgetShortMinor,
  campaignTotals,
  hourText,
  MODE_LABELS,
  MODE_STATE,
  metaCostText,
  microsToMinor,
  moneyMicros,
  PLAN_STATE_LABELS,
  percentText,
  planTotals,
  RESULT_LABELS,
  returnText,
  scheduleText,
  WEEK_DAYS,
  waitingText,
} from "./lib/argos"
import { plural } from "./lib/customers"
import { HOME_KEY } from "./lib/home"
import { storeToday } from "./lib/orders"
import { clockOf, shortDate } from "./lib/profile"
import { currencySymbol, money, moneyInput, readMoney } from "./lib/store"
import { readUrl, toUrl } from "./lib/url-params"
import { FromArgos } from "./profile"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Argos (lienzo «Clientas bien perfiladas y Argos que hace el marketing solo»; ADR 0240): lo que
 * le encargó a Sofi y cómo terminó, lo que hará hoy (con lo que espera el sí arriba), cómo le fue a
 * cada campaña y las pocas reglas que pone la tienda. Argos decide con cuentas fijas; Sofi escribe,
 * conversa y vende. Todo sale de `GET /api/stores/:id/argos` (`reports.view`): aquí no se cuenta
 * nada de nuevo. Lo que se decide (el modo de cada campaña, el sí, quitar a una clienta, pasar el
 * presupuesto, las reglas) es de `argos.decide`; quien no lo tiene lo ve sin poder cambiarlo. Sin
 * WhatsApp conectado, lo escrito queda «en cola»: nada dice «enviado».
 */

const ICONS: Record<ArgosAction, LucideIcon> = {
  cart: ShoppingCart,
  pairs_with: PackagePlus,
  repurchase: RefreshCw,
  birthday: CalendarHeart,
  vip: Crown,
  win_back: HeartHandshake,
  wake_up: Sunrise,
  new: Sparkles,
  clearance: Tag,
}

/** Lo que dice el aviso al cambiar el modo de una campaña. */
const MODE_DONE: Record<ArgosMode, string> = {
  auto: "sale solo",
  permission: "te pide permiso antes de salir",
  paused: "queda en pausa",
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** «Hoy · 10:21» o «25 nov · 10:21», con la hora de la tienda. */
function whenText(iso: string, timeZone: string, today: string): string {
  const day =
    storeToday(timeZone, new Date(iso)) === today ? "Hoy" : shortDate(iso, timeZone, today)
  return `${day} · ${clockOf(iso, timeZone)}`
}

/** La pantalla de Argos, solo para quien ve Reportes. */
export function ArgosPage() {
  const { store } = useStoreContext()
  if (!store.permissions.includes("reports.view")) return <NotYours />
  return <Argos />
}

/** Quien no ve Reportes (Ventas, soporte) no ve Argos: se le dice, sin mostrarlo. */
function NotYours() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const attends = store.permissions.includes("sales.handle")
  return (
    <>
      <StoreHeader title="Argos" />
      <EmptyState
        icon={Megaphone}
        title="Argos lo ven el Dueño y el Administrador"
        description={
          attends
            ? "Lo que Argos le encargó a Sofi para cada clienta está en su ficha, en Clientes."
            : "Mientras la tienda te deja entrar, miras lo que está en el menú, sin cambiar nada."
        }
        {...(attends
          ? {
              actionLabel: "Ir a Clientes",
              onAction: () => void navigate({ to: "/s/$id/customers", params: { id: store.id } }),
            }
          : {})}
      />
    </>
  )
}

function Argos() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as { view?: string }
  const tab = argosTabOf(readUrl("view", search.view))
  const go = (next: ArgosTab) =>
    void navigate({
      to: "/s/$id/argos",
      params: { id: store.id },
      search: next === "done" ? {} : { view: toUrl("view", next) },
    })
  const argos = useQuery({
    queryKey: ARGOS_KEY(store.id),
    queryFn: () => api<ArgosView>(`/api/stores/${store.id}/argos`),
    refetchInterval: 60_000,
  })
  const view = argos.data
  const going = view ? planTotals(view.plan).going : undefined
  return (
    <>
      <StoreHeader
        title="Argos"
        subtitle={
          <FromArgos className="text-sm">
            Perfila a tus clientas, decide cada campaña y se la encarga a Sofi, que escribe y vende.
            Mientras WhatsApp no esté conectado, los mensajes quedan escritos y saldrán cuando lo
            conectes.
          </FromArgos>
        }
      />
      {view?.canDecide && view.waiting.length > 0 ? (
        <PageNotice
          tone="alarma"
          label="Espera tu sí"
          action={
            tab === "planned" ? undefined : (
              <Button size="sm" onClick={() => go("planned")}>
                Ver lo que espera
              </Button>
            )
          }
        >
          {waitingText(view.waiting)}
        </PageNotice>
      ) : null}
      <ViewTabs
        label="Qué ver de Argos"
        value={tab}
        onValueChange={go}
        options={ARGOS_TABS.map((option) =>
          option.value === "planned" && going ? { ...option, count: going } : option,
        )}
      />
      {argos.isPending ? <ArgosSkeleton /> : null}
      {argos.isError ? (
        <ErrorState error={argos.error} onRetry={() => void argos.refetch()} />
      ) : null}
      {view ? (
        tab === "done" ? (
          <DidTab view={view} onTab={go} />
        ) : tab === "planned" ? (
          <PlanTab view={view} />
        ) : tab === "campaigns" ? (
          <CampaignsTab view={view} />
        ) : (
          <RulesTab view={view} />
        )
      ) : null}
    </>
  )
}

/** Mientras llega: las cifras y la lista en su lugar, con las mismas rejillas. */
function ArgosSkeleton() {
  return (
    <SkeletonRegion message="Cargando lo de Argos…" className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[7.5rem] rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-72 rounded-xl" />
    </SkeletonRegion>
  )
}

/** Una tarjeta de la pantalla, con su título, la frase que la explica y su acción. */
function Card({
  title,
  subtitle,
  action,
  children,
  className,
}: {
  title: string
  subtitle?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "elevated flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-5",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-base font-semibold">{title}</h2>
          {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** El primer mensaje como le llega a la clienta, con la plantilla de Meta si va con una. */
function Bubble({
  children,
  template,
  footer,
  className,
}: {
  children: ReactNode
  template?: string | null
  footer?: string
  className?: string
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1.5 rounded-xl bg-surface-muted/70 p-2.5",
        className,
      )}
    >
      {template !== undefined ? (
        <span className="px-1 text-[11px] font-semibold text-muted-foreground">
          {template
            ? `Con plantilla de Meta · ${template === "sofi_carrito" ? "aviso de su pedido" : "promoción"}`
            : "Dentro de las 24 h · sin plantilla"}
        </span>
      ) : null}
      <div className="break-words rounded-2xl rounded-br-md border border-agent-border bg-agent-soft px-3.5 py-2.5 text-sm leading-relaxed">
        {children}
        {footer ? (
          <span className="mt-1 block text-right text-[11px] text-muted-foreground">{footer}</span>
        ) : null}
      </div>
    </div>
  )
}

function CampaignIcon({ action, small }: { action: ArgosAction; small?: boolean }) {
  const Icon = ICONS[action]
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-soft-foreground",
        small ? "size-8" : "size-9",
      )}
    >
      <Icon className={small ? "size-4" : "size-[18px]"} aria-hidden />
    </span>
  )
}

function CustomerLink({ id, name }: { id: string; name: string }) {
  const { store } = useStoreContext()
  return (
    <Link
      to="/s/$id/customers/$customerId"
      params={{ id: store.id, customerId: id }}
      className="font-medium underline-offset-4 hover:underline"
    >
      {name}
    </Link>
  )
}

/* ---------------------------------------------------------------- lo que hizo */

function DidTab({ view, onTab }: { view: ArgosView; onTab: (tab: ArgosTab) => void }) {
  const { store } = useStoreContext()
  const cur = view.currency
  const t = campaignTotals(view.campaigns)
  const { budget } = view.rules
  const usedMinor = microsToMinor(budget.usedMicros, cur)
  const written = t.received + t.queued
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Las cifras de Argos" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          title="Vendió con sus campañas"
          value={money(t.soldCents, cur)}
          description={`${plural(t.bought, "clienta compró", "clientas compraron")} en 4 semanas`}
        />
        <KpiCard
          title="Encargos a Sofi"
          value={written}
          description={
            t.received > 0
              ? `le respondieron ${percentText(t.responded, t.received)}`
              : "en las últimas 4 semanas"
          }
        />
        <KpiCard
          title="En cola"
          value={t.queued}
          description="escritos: saldrán cuando conectes WhatsApp"
        />
        <KpiCard
          title="Gastó en Meta"
          value={moneyMicros(budget.usedMicros, cur)}
          description={`de ${money(budget.totalCents, cur)} este mes`}
          meter={{
            value: usedMinor,
            total: budget.totalCents,
            tone:
              budget.totalCents > 0 && usedMinor / budget.totalCents > 0.9 ? "danger" : "primary",
          }}
        />
      </section>
      {view.did.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="Argos todavía no le encargó nada a Sofi"
          description="Cada día revisa a tus clientas y, a las que les toca una campaña, le encarga a Sofi que les escriba. Lo que tiene para hoy está en «Lo que hará»."
          actionLabel="Ver lo que hará"
          onAction={() => onTab("planned")}
        />
      ) : (
        <Card
          title="Lo que le encargó a Sofi"
          subtitle="Las últimas dos semanas, lo más nuevo arriba."
          action={
            <Button variant="outline" size="sm" onClick={() => onTab("campaigns")}>
              Ver las campañas
            </Button>
          }
        >
          <ol className="flex flex-col divide-y">
            {view.did.map((item) => {
              const at = item.sentAt ?? item.writtenAt
              const result = RESULT_LABELS[item.result]
              return (
                <li key={item.briefId} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                  <span className="flex flex-wrap items-center gap-2">
                    {at ? (
                      <span className="text-xs font-medium text-muted-foreground">
                        {whenText(at, store.timeZone, view.today)}
                      </span>
                    ) : null}
                    <Badge variant={result.variant} className="ml-auto">
                      {item.result === "bought" && item.sale
                        ? `Compró ${money(item.sale.totalCents, cur)}`
                        : result.label}
                    </Badge>
                  </span>
                  <p className="text-sm leading-relaxed">
                    Le encargó a Sofi la campaña «{item.title}» para{" "}
                    <CustomerLink id={item.customerId} name={item.customerName} />: {item.reason}.
                  </p>
                  {item.offer ? (
                    <p className="text-xs text-muted-foreground">Qué ofrecer: {item.offer}</p>
                  ) : null}
                  {item.sale ? (
                    <Link
                      to="/s/$id/orders"
                      params={{ id: store.id }}
                      search={{ order: item.sale.orderId }}
                      className="w-fit text-xs text-primary underline-offset-4 hover:underline"
                    >
                      Pedido {item.sale.number} · Venta de la campaña «{item.title}»
                    </Link>
                  ) : null}
                </li>
              )
            })}
          </ol>
        </Card>
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- lo que hará */

function useArgosRefresh() {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ARGOS_KEY(store.id) }),
      // «Te toca» dice cuántas campañas esperan el sí.
      queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
    ])
}

/** «Dar el sí» y «Quitar» de un encargo que todavía no se escribió. */
function useBriefDecision() {
  const { store } = useStoreContext()
  const refresh = useArgosRefresh()
  return useMutation({
    mutationFn: ({
      briefId,
      what,
    }: {
      briefId: string
      what: "approve" | "remove"
      text: string
    }) => api(`/api/stores/${store.id}/argos/briefs/${briefId}/${what}`, { method: "POST" }),
    onSuccess: async (_, { text }) => {
      await refresh()
      toast.success(text)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
}

function PlanTab({ view }: { view: ArgosView }) {
  const { store } = useStoreContext()
  const cur = view.currency
  const t = planTotals(view.plan)
  const { budget } = view.rules
  const left = Math.max(0, budget.totalCents - microsToMinor(budget.usedMicros, cur))
  const [open, setOpen] = useState<ArgosAction | null>(null)
  const [passing, setPassing] = useState(false)
  const shown = view.plan.filter((c) => c.count > 0 || c.out.length > 0)
  const quiet = view.plan.filter((c) => c.count === 0 && c.out.length === 0)
  const opened = view.plan.find((c) => c.action === open) ?? null
  return (
    <div className="flex flex-col gap-5">
      {view.waiting.length > 0 ? <WaitingCard view={view} onPass={() => setPassing(true)} /> : null}
      <section aria-label="Lo que hará hoy" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          title="Encargos a Sofi"
          value={t.going}
          description={`a ${plural(t.people, "clienta", "clientas")} · tope ${view.rules.weekCap} por semana`}
        />
        <KpiCard
          title="Costo en Meta"
          value={moneyMicros(t.costMicros, cur)}
          description={`quedan ${money(Math.floor(left), cur)} de ${money(budget.totalCents, cur)} este mes`}
        />
        <KpiCard
          title="Venta estimada"
          value={t.estimatedCents === null ? "—" : `≈ ${money(t.estimatedCents, cur)}`}
          description={
            t.estimatedCents === null
              ? "sin ventas de campañas para comparar"
              : "con lo que vendió cada campaña antes"
          }
        />
        <KpiCard
          title="Esperan tu sí"
          value={view.waiting.length}
          description={view.waiting.length ? "arriba, para decidir" : "nada: lo demás sale solo"}
        />
      </section>
      {!view.inHours ? (
        <p className="text-sm text-muted-foreground">
          Ahora está fuera del horario ({scheduleText(view.rules.hours).toLowerCase()}): lo que toca
          sale en el próximo.
        </p>
      ) : null}
      {shown.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="Hoy Argos no tiene a quién escribirle"
          description="Revisa a tus clientas cada día. Cuando a alguna le toque una campaña, aparece aquí antes de que Sofi le escriba."
        />
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-2">
          {shown.map((campaign) => (
            <PlanCard
              key={campaign.action}
              campaign={campaign}
              view={view}
              onOpen={() => setOpen(campaign.action)}
            />
          ))}
        </div>
      )}
      {quiet.length > 0 && shown.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Hoy no les toca a nadie: {quiet.map((c) => `«${c.title}»`).join(", ")}.
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {view.rules.rateMicros !== null
          ? `Meta cobra ${moneyMicros(view.rules.rateMicros, cur)} por mensaje de promoción. Si ella escribió en las últimas 24 horas, Sofi le responde sin plantilla y no cuesta.`
          : "Todavía no hay tarifa de Meta para tu país y tu moneda: lo que costaría espera tu sí."}{" "}
        La venta estimada usa lo que compraron antes con cada campaña: es para medir, no una
        promesa.
      </p>
      {opened ? (
        <PlanDrawer
          key={opened.action}
          campaign={opened}
          view={view}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {passing ? (
        <BudgetPassForm view={view} storeId={store.id} onClose={() => setPassing(false)} />
      ) : null}
    </div>
  )
}

/** Arriba de «Lo que hará»: cada encargo que espera el sí, con «Dar el sí» y «Quitar». */
function WaitingCard({ view, onPass }: { view: ArgosView; onPass: () => void }) {
  const decide = useBriefDecision()
  const cur = view.currency
  const canPass =
    view.canDecide &&
    view.waiting.some((w) => w.state === "waiting_budget" && w.costMicros !== null)
  return (
    <Card
      title={`${plural(view.waiting.length, "encargo espera", "encargos esperan")} tu sí`}
      subtitle="Dar el sí no lo envía: Sofi le escribe en la próxima vuelta de Argos, dentro del horario."
      action={
        canPass ? (
          <Button size="sm" variant="outline" onClick={onPass}>
            Pasar el presupuesto
          </Button>
        ) : null
      }
      className="border-warning/40"
    >
      <ul className="flex flex-col divide-y">
        {view.waiting.map((w: ArgosWaiting) => {
          const busy = decide.isPending && decide.variables?.briefId === w.briefId
          return (
            <li key={w.briefId} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
              <span className="flex flex-wrap items-center gap-2">
                <PersonAvatar name={w.customerName} className="size-8" decorative />
                <CustomerLink id={w.customerId} name={w.customerName} />
                <span className="text-sm text-muted-foreground">· «{w.title}»</span>
                <Badge variant="warning" className="ml-auto">
                  {w.state === "waiting_permission"
                    ? "Espera tu permiso"
                    : w.costMicros === null
                      ? "Sin tarifa de Meta"
                      : "Pasa el presupuesto"}
                </Badge>
              </span>
              <p className="text-sm">
                <span className="text-muted-foreground">Por qué: </span>
                {w.reason}.{" "}
                <span className="text-muted-foreground">
                  Meta {w.costMicros === null ? "sin tarifa" : metaCostText(w.costMicros, cur)}.
                </span>
              </p>
              {view.canDecide ? (
                <span className="flex flex-wrap gap-2">
                  <SubmitButton
                    size="sm"
                    pending={busy && decide.variables?.what === "approve"}
                    disabled={decide.isPending}
                    onClick={() =>
                      decide.mutate({
                        briefId: w.briefId,
                        what: "approve",
                        text: `Listo: Sofi le escribe a ${firstName(w.customerName)} en la próxima vuelta, dentro del horario.`,
                      })
                    }
                  >
                    Dar el sí
                  </SubmitButton>
                  <SubmitButton
                    size="sm"
                    variant="outline"
                    pending={busy && decide.variables?.what === "remove"}
                    disabled={decide.isPending}
                    onClick={() =>
                      decide.mutate({
                        briefId: w.briefId,
                        what: "remove",
                        text: `Quitaste a ${firstName(w.customerName)} de «${w.title}»: no vuelve por lo mismo.`,
                      })
                    }
                  >
                    Quitar
                  </SubmitButton>
                </span>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

/** «Sale solo», «Pedirme permiso» o «Pausar» de una campaña, al momento. */
function useModeChange() {
  const { store } = useStoreContext()
  const refresh = useArgosRefresh()
  return useMutation({
    mutationFn: ({ action, mode }: { action: ArgosAction; mode: ArgosMode; title: string }) =>
      api(`/api/stores/${store.id}/argos/campaigns/${action}`, { method: "PATCH", body: { mode } }),
    onSuccess: async (_, { mode, title }) => {
      await refresh()
      toast.success(`«${title}» ${MODE_DONE[mode]}.`)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
}

function PlanCard({
  campaign: c,
  view,
  onOpen,
}: {
  campaign: ArgosPlanCampaign
  view: ArgosView
  onOpen: () => void
}) {
  const cur = view.currency
  const change = useModeChange()
  const first = c.recipients[0]
  const budget = c.recipients.filter((r) => r.state === "waiting_budget").length
  const permission = c.recipients.filter((r) => r.state === "waiting_permission").length
  const state = MODE_STATE[c.mode]
  const paused = c.mode === "paused"
  const titleId = `campana-${c.action}`
  return (
    <article
      aria-labelledby={titleId}
      className={cn(
        "elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-5",
        paused && "bg-surface-muted/40",
      )}
    >
      <div className="flex items-start gap-3">
        <CampaignIcon action={c.action} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 id={titleId} className="font-semibold">
            {c.title}
          </h3>
          <p className="text-xs text-muted-foreground">{c.who}</p>
        </div>
        <Badge variant={state.variant}>{state.label}</Badge>
      </div>
      {c.count > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="A quiénes">
          {c.recipients.slice(0, 5).map((r) => (
            <li key={r.customerId}>
              <Badge variant="outline">{firstName(r.customerName)}</Badge>
            </li>
          ))}
          {c.count > 5 ? (
            <li>
              <Badge variant="outline">y {c.count - 5} más</Badge>
            </li>
          ) : null}
        </ul>
      ) : null}
      {first ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Por qué {firstName(first.customerName)}: </span>
          {first.reason}.
        </p>
      ) : null}
      {c.sample && first ? (
        <Bubble
          template={first.template}
          footer={`Sofi le escribe a ${firstName(first.customerName)}`}
          className={cn(paused && "opacity-60")}
        >
          {c.sample}
        </Bubble>
      ) : null}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>
          A <b className="text-foreground">{plural(c.count, "clienta", "clientas")}</b>
        </span>
        <span>
          Meta <b className="text-foreground">{metaCostText(c.costMicros, cur)}</b>
          {c.unknownCost > 0 ? ` · ${c.unknownCost} sin tarifa` : ""}
        </span>
        <span>
          Venta estimada{" "}
          <b className="text-foreground">
            {c.estimatedCents === null ? "sin historia" : `≈ ${money(c.estimatedCents, cur)}`}
          </b>
        </span>
      </p>
      <p className="text-sm">
        {paused
          ? "En pausa: Argos no se la encarga a Sofi hasta que elijas «Sale solo» o «Pedirme permiso»."
          : permission > 0
            ? `Te pide permiso: ${plural(permission, "encargo espera", "encargos esperan")} tu sí.`
            : budget > 0
              ? `${plural(budget, "encargo espera", "encargos esperan")} tu sí: pasan el presupuesto.`
              : c.count > 0
                ? "Sofi les escribe dentro del horario."
                : "Hoy nadie entra: mira quiénes quedan fuera y por qué."}
        {c.out.length > 0 && c.count > 0
          ? ` ${plural(c.out.length, "queda", "quedan")} fuera.`
          : ""}
      </p>
      <div className="mt-auto flex flex-col gap-3 border-t pt-3">
        {view.canDecide ? (
          <RadioChips
            aria-label={`Cómo sale «${c.title}»`}
            value={c.mode}
            options={ARGOS_MODES.map((mode) => ({ value: mode, label: MODE_LABELS[mode] }))}
            disabled={change.isPending}
            onChange={(mode) => {
              if (mode !== c.mode) change.mutate({ action: c.action, mode, title: c.title })
            }}
          />
        ) : null}
        <Button variant="ghost" size="sm" className="w-fit" onClick={onOpen}>
          {c.count === 0
            ? "Ver quiénes quedan fuera"
            : c.count === 1
              ? "Ver el encargo"
              : `Ver los ${c.count} encargos`}
        </Button>
      </div>
    </article>
  )
}

/** Lo que Argos le encarga a Sofi para cada clienta de una campaña, y quiénes quedan fuera. */
function PlanDrawer({
  campaign: c,
  view,
  onClose,
}: {
  campaign: ArgosPlanCampaign
  view: ArgosView
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const decide = useBriefDecision()
  const cur = view.currency
  return (
    <DetailDrawer
      open
      size="lg"
      onClose={onClose}
      title={c.title}
      description={`${plural(c.count, "encargo", "encargos")} a Sofi · Meta ${metaCostText(c.costMicros, cur)} · ${c.who}`}
      closeLabel="Listo"
    >
      <div className="flex flex-col gap-5">
        {c.count > 0 ? (
          <ul className="flex flex-col">
            {c.recipients.map((r) => (
              <RecipientItem
                key={r.customerId}
                r={r}
                campaign={c}
                view={view}
                timeZone={store.timeZone}
                decide={decide}
              />
            ))}
          </ul>
        ) : null}
        {c.out.length > 0 ? (
          <section
            aria-label="No entran esta vez"
            className="flex flex-col gap-2 rounded-lg bg-surface-muted/60 p-3 text-sm"
          >
            <h3 className="font-semibold">No entran esta vez</h3>
            <ul className="flex flex-col gap-2">
              {c.out.map((o) => (
                <li key={o.customerId} className="flex flex-col">
                  <CustomerLink id={o.customerId} name={o.customerName} />
                  <span className="text-xs text-muted-foreground">{o.why}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </DetailDrawer>
  )
}

function RecipientItem({
  r,
  campaign: c,
  view,
  timeZone,
  decide,
}: {
  r: ArgosPlanRecipient
  campaign: ArgosPlanCampaign
  view: ArgosView
  timeZone: string
  decide: ReturnType<typeof useBriefDecision>
}) {
  const cur = view.currency
  const state = PLAN_STATE_LABELS[r.state]
  const later = r.state === "send" && r.writeOn > view.today
  const busy = decide.isPending && decide.variables?.briefId === r.briefId
  const waits = r.state === "waiting_permission" || r.state === "waiting_budget"
  return (
    <li className="flex flex-col gap-3 border-t py-4 first:border-t-0 first:pt-0">
      <span className="flex flex-wrap items-center gap-2">
        <PersonAvatar name={r.customerName} className="size-8" decorative />
        <CustomerLink id={r.customerId} name={r.customerName} />
        <Badge variant={state.variant} className="ml-auto">
          {later
            ? `Sale el ${shortDate(`${r.writeOn}T12:00:00`, timeZone, view.today)}`
            : state.label}
        </Badge>
      </span>
      <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-agent-border bg-agent-soft/50 p-4">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <AgentMark size="sm" />
          Argos
          <ArrowRight className="size-3.5" aria-label="le encarga a" />
          <span className="rounded-full bg-primary-soft px-2 py-0.5 text-primary-soft-foreground">
            Sofi
          </span>
          <span className="ml-auto font-medium">
            Meta {r.costMicros === null ? "sin tarifa" : metaCostText(r.costMicros, cur)}
          </span>
        </div>
        <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[8.5rem_minmax(0,1fr)]">
          <dt className="text-muted-foreground">Por qué salió</dt>
          <dd className="min-w-0 break-words">{r.reason}.</dd>
          <dt className="text-muted-foreground">Qué ofrecer</dt>
          <dd className="min-w-0 break-words">{r.offer || "Nada aparte: lo de siempre."}</dd>
          <dt className="text-muted-foreground">Plazo</dt>
          <dd>{whenText(r.deadlineAt, timeZone, view.today)}</dd>
          {r.dont.length > 0 ? (
            <>
              <dt className="text-muted-foreground">Lo que no debe hacer</dt>
              <dd>
                <ul className="flex list-disc flex-col gap-0.5 pl-4">
                  {r.dont.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </dd>
            </>
          ) : null}
        </dl>
      </div>
      <span className="text-xs font-medium text-muted-foreground">
        Lo primero que le escribe Sofi
      </span>
      <Bubble template={r.template}>{r.text}</Bubble>
      {view.canDecide && r.briefId ? (
        <span className="flex flex-wrap gap-2">
          {waits ? (
            <SubmitButton
              size="sm"
              pending={busy && decide.variables?.what === "approve"}
              disabled={decide.isPending}
              onClick={() =>
                decide.mutate({
                  briefId: r.briefId ?? "",
                  what: "approve",
                  text: `Listo: Sofi le escribe a ${firstName(r.customerName)} en la próxima vuelta, dentro del horario.`,
                })
              }
            >
              Dar el sí
            </SubmitButton>
          ) : null}
          <SubmitButton
            size="sm"
            variant="outline"
            pending={busy && decide.variables?.what === "remove"}
            disabled={decide.isPending}
            onClick={() =>
              decide.mutate({
                briefId: r.briefId ?? "",
                what: "remove",
                text: `Quitaste a ${firstName(r.customerName)} de «${c.title}»: no vuelve por lo mismo.`,
              })
            }
          >
            Quitar
          </SubmitButton>
        </span>
      ) : view.canDecide && r.state !== "paused" ? (
        <p className="text-xs text-muted-foreground">
          Argos guarda este encargo en su próxima vuelta; desde ahí puedes quitarla.
        </p>
      ) : null}
    </li>
  )
}

/** «Pasar el presupuesto»: cuánto más puede gastar Argos en Meta este mes. */
function BudgetPassForm({
  view,
  storeId,
  onClose,
}: {
  view: ArgosView
  storeId: string
  onClose: () => void
}) {
  const cur = view.currency
  const refresh = useArgosRefresh()
  const { budget } = view.rules
  const short = budgetShortMinor(view)
  const form = useAppForm({
    defaultValues: { amount: moneyInput(short > 0 ? short : null, cur) },
    validators: {
      onSubmit: z.object({ amount: z.string() }).superRefine((value, ctx) => {
        const cents = readMoney(value.amount, cur)
        if (cents === null || cents < 1)
          ctx.addIssue({
            code: "custom",
            path: ["amount"],
            message: `Escribe cuánto más, como ${moneyInput(short > 0 ? short : 500, cur)}`,
          })
      }),
    },
    onSubmit: async ({ value }) => {
      const extraCents = readMoney(value.amount, cur) ?? 0
      await api(`/api/stores/${storeId}/argos/budget`, {
        method: "POST",
        body: { extraCents },
      })
      await refresh()
      toast.success(
        `Listo: este mes Argos puede gastar ${money(budget.totalCents + extraCents, cur)} en Meta. Lo que esperaba sale en su próxima vuelta, dentro del horario.`,
      )
      onClose()
    },
  })
  const surface = useFormSurface(form, { fieldMap: { extraCents: "amount" } })
  return (
    <FormDrawer
      {...surface}
      open
      title="Pasar el presupuesto"
      description={`Este mes van ${moneyMicros(budget.usedMicros, cur)} de ${money(budget.totalCents, cur)}. Vale solo para este mes; el de cada mes se cambia en «Reglas».`}
      submitLabel="Pasar el presupuesto"
      onClose={onClose}
    >
      <FieldGroup className="gap-5">
        <form.AppField name="amount">
          {(field) => (
            <field.Control
              label="¿Cuánto más este mes?"
              description={
                short > 0
                  ? `Con ${money(short, cur)} más sale lo que espera por el presupuesto.`
                  : undefined
              }
            >
              {(control) => (
                <MoneyInput
                  control={control}
                  currency={cur}
                  value={field.state.value}
                  onChange={field.handleChange}
                />
              )}
            </field.Control>
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/* -------------------------------------------------------------------- campañas */

function CampaignsTab({ view }: { view: ArgosView }) {
  const cur = view.currency
  const [open, setOpen] = useState<ArgosAction | null>(null)
  const t = campaignTotals(view.campaigns)
  const costMinor = microsToMinor(t.costMicros, cur)
  const whoOf = useMemo(() => new Map(view.plan.map((c) => [c.action, c.who])), [view.plan])
  const top = Math.max(1, ...view.campaigns.map((c) => c.figures.soldCents))
  const columns = useMemo<ColumnDef<ArgosCampaignStats>[]>(
    () => [
      {
        id: "campaign",
        header: "Campaña",
        meta: { view: { role: "title" } },
        cell: ({ row }) => (
          <span className="flex min-w-0 items-center gap-2.5">
            <CampaignIcon action={row.original.action} small />
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium">{row.original.title}</span>
              {whoOf.get(row.original.action) ? (
                <span className="truncate text-xs text-muted-foreground">
                  {whoOf.get(row.original.action)}
                </span>
              ) : null}
            </span>
          </span>
        ),
      },
      {
        id: "received",
        header: "Recibieron",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => {
          const f = row.original.figures
          return (
            <span className="flex flex-col tabular-nums">
              <span>{f.received}</span>
              {f.queued > 0 ? (
                <span className="text-xs whitespace-nowrap text-muted-foreground">
                  {f.queued} en cola
                </span>
              ) : null}
            </span>
          )
        },
      },
      {
        id: "replied",
        header: "Respondieron",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => <span className="tabular-nums">{row.original.figures.responded}</span>,
      },
      {
        id: "conversed",
        header: "Conversaron con Sofi",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => <span className="tabular-nums">{row.original.figures.conversed}</span>,
      },
      {
        id: "bought",
        header: "Compraron",
        meta: { view: { primary: true } },
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.figures.bought} de {row.original.figures.received}
          </span>
        ),
      },
      {
        id: "sold",
        header: "Vendió",
        meta: { view: { primary: true } },
        cell: ({ row }) => (
          <span className="flex items-center gap-3">
            <span className="whitespace-nowrap font-semibold tabular-nums">
              {money(row.original.figures.soldCents, cur)}
            </span>
            <span
              className="hidden h-2 w-20 overflow-hidden rounded-full bg-muted xl:block"
              aria-hidden
            >
              <span
                className="block h-full rounded-full bg-primary"
                style={{ width: `${(row.original.figures.soldCents / top) * 100}%` }}
              />
            </span>
          </span>
        ),
      },
      {
        id: "meta",
        header: "Meta",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.figures.costMicros > 0
              ? moneyMicros(row.original.figures.costMicros, cur)
              : "Sin costo"}
          </span>
        ),
      },
      {
        id: "return",
        header: "Retorno",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {returnText(row.original.figures.returnRatio)}
          </span>
        ),
      },
      {
        id: "unsubscribes",
        header: "Bajas",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => (
          <span className="tabular-nums">{row.original.figures.optOuts || "—"}</span>
        ),
      },
    ],
    [cur, top, whoOf],
  )
  const table = useReactTable({
    data: view.campaigns,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })
  const opened = view.campaigns.find((c) => c.action === open) ?? null
  return (
    <div className="flex flex-col gap-5">
      <section
        aria-label="Las campañas en 4 semanas"
        className="grid grid-cols-2 gap-3 xl:grid-cols-4"
      >
        <KpiCard
          title="Recibieron"
          value={t.received}
          description={
            t.queued > 0
              ? `${plural(t.queued, "escrito", "escritos")} en cola: saldrán cuando conectes WhatsApp`
              : "encargos de Argos que Sofi escribió"
          }
        />
        <KpiCard
          title="Conversaron con Sofi"
          value={t.conversed}
          description={
            t.received > 0
              ? `${percentText(t.conversed, t.received)} de las que recibieron`
              : "cuando les llegue el mensaje"
          }
        />
        <KpiCard
          title="Compraron"
          value={t.bought}
          description={`${money(t.soldCents, cur)} en pedidos pagados`}
        />
        <KpiCard
          title="Retorno"
          value={
            costMinor > 0
              ? returnText(Math.round((t.soldCents / costMinor) * 10) / 10)
              : "Sin costo"
          }
          description={
            costMinor > 0
              ? `por cada ${currencySymbol(cur)} 1 en Meta (${moneyMicros(t.costMicros, cur)})`
              : "todavía sin gasto en Meta"
          }
        />
      </section>
      <DataTable table={table} onRowClick={(row) => setOpen(row.action)} />
      <p className="text-xs text-muted-foreground">
        Las últimas 4 semanas. Una venta de la campaña es un pedido de esa clienta pagado en los 7
        días después del mensaje de Sofi; lo pedido y sin pagar no suma. Es para medir.
      </p>
      {opened ? (
        <CampaignDrawer
          key={opened.action}
          campaign={opened}
          who={whoOf.get(opened.action) ?? null}
          view={view}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  )
}

/** El detalle de una campaña: sus cifras y cada clienta, con cómo terminó. */
function CampaignDrawer({
  campaign: c,
  who,
  view,
  onClose,
}: {
  campaign: ArgosCampaignStats
  who: string | null
  view: ArgosView
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const cur = view.currency
  const f = c.figures
  const cells: [string, string | number][] = [
    ["Recibieron", f.received],
    ["En cola", f.queued],
    ["Respondieron", f.responded],
    ["Conversaron con Sofi", f.conversed],
    ["Compraron", f.bought],
    ["Vendió", money(f.soldCents, cur)],
    ["Meta", f.costMicros > 0 ? moneyMicros(f.costMicros, cur) : "Sin costo"],
    ["Retorno", returnText(f.returnRatio)],
    ["Bajas", f.optOuts],
  ]
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={`Campaña «${c.title}»`}
      description={`${who ? `Sale por: ${who.toLowerCase()}. ` : ""}Argos se la encarga a Sofi, que escribe y vende. Las últimas 4 semanas.`}
      closeLabel="Listo"
    >
      <div className="flex flex-col gap-5">
        <dl className="grid grid-cols-3 gap-2 text-center text-sm">
          {cells.map(([label, value]) => (
            <div key={label} className="flex flex-col gap-0.5 rounded-lg bg-surface-muted/60 p-2.5">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {c.detail.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            En estas 4 semanas Argos no le encargó esta campaña a nadie.
          </p>
        ) : (
          <section aria-label="Cada clienta" className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold">Cada clienta</h3>
            <ol className="flex flex-col divide-y">
              {c.detail.map((d) => {
                const at = d.sentAt ?? d.writtenAt
                const result = RESULT_LABELS[d.result]
                return (
                  <li key={d.briefId} className="flex flex-col gap-1.5 py-3 first:pt-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <PersonAvatar name={d.customerName} className="size-8" decorative />
                      <CustomerLink id={d.customerId} name={d.customerName} />
                      {at ? (
                        <span className="text-xs text-muted-foreground">
                          {whenText(at, store.timeZone, view.today)}
                        </span>
                      ) : null}
                      <Badge variant={result.variant} className="ml-auto">
                        {d.result === "bought" && d.soldCents > 0
                          ? `Compró ${money(d.soldCents, cur)}`
                          : result.label}
                      </Badge>
                    </span>
                    <span className="text-sm text-muted-foreground">Por qué: {d.reason}.</span>
                    {d.orderNumber ? (
                      <span className="text-xs text-muted-foreground">
                        Pedido {d.orderNumber} · Venta de la campaña «{c.title}»
                      </span>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </section>
        )}
      </div>
    </DetailDrawer>
  )
}

/* ---------------------------------------------------------------------- reglas */

const NEVER: [string, string][] = [
  [
    "Escribir a quien no aceptó o pidió que no",
    "Tampoco a quien solo escribió por Instagram o Messenger. La baja la anota Sofi con lo que dijo ella.",
  ],
  [
    "Escribir a quien espera a una persona o tiene un pedido en camino",
    "Espera a que termine lo suyo.",
  ],
  ["Gastar más del presupuesto de Meta", "Lo que pasa del mes espera tu sí."],
  [
    "Ofrecer fuera del margen",
    "Ningún encargo baja del mínimo que dejaste en el catálogo, y Sofi tampoco.",
  ],
]

function RulesTab({ view }: { view: ArgosView }) {
  const { store } = useStoreContext()
  const cur = view.currency
  const r = view.rules
  const [editing, setEditing] = useState(false)
  const usedMinor = microsToMinor(r.budget.usedMicros, cur)
  const month = new Intl.DateTimeFormat("es-PE", { month: "long", timeZone: "UTC" }).format(
    new Date(`${r.budget.month}T12:00:00Z`),
  )
  const countOf = new Map(view.plan.map((c) => [c.action, c.count]))
  const titleOf = new Map(view.campaigns.map((c) => [c.action, c.title]))
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          {r.saved
            ? "Valen para todas las campañas: lo que ya quedó escrito no cambia."
            : "Son las reglas de entrada. Valen para todas las campañas."}
          {view.canDecide ? "" : " Las ves sin poder cambiarlas."}
        </p>
        {view.canDecide ? (
          <Button onClick={() => setEditing(true)}>Cambiar las reglas</Button>
        ) : null}
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">
          <Card
            title="Presupuesto de Meta"
            subtitle="Meta se lo cobra a la tienda por cada mensaje de promoción; gestorIA no cobra estos mensajes."
          >
            <UsageMeter
              label={`${month[0]?.toUpperCase()}${month.slice(1)}`}
              value={usedMinor}
              total={r.budget.totalCents}
              valueText={`${moneyMicros(r.budget.usedMicros, cur)} de ${money(r.budget.totalCents, cur)}`}
              description={`Salió ${moneyMicros(r.budget.spentMicros, cur)} y está «Reservado» ${moneyMicros(r.budget.reservedMicros, cur)}: lo escrito que espera salir (si vence sin salir, se libera). Hoy suma ${moneyMicros(r.budget.plannedMicros, cur)}. Al llegar al tope, lo que cobra Meta espera tu sí y lo que no cuesta sigue saliendo.${r.budget.unknownCost > 0 ? ` ${r.budget.unknownCost === 1 ? "Un mensaje va" : `${r.budget.unknownCost} mensajes van`} sin tarifa de Meta: no se suman.` : ""}`}
              warnAt={0.8}
              alarmAt={0.95}
            />
            <p className="text-sm">
              Al mes, {money(r.budget.baseCents, cur)}
              {r.budget.extraCents > 0
                ? `; este mes dejaste pasar ${money(r.budget.extraCents, cur)} más.`
                : "."}{" "}
              <span className="text-muted-foreground">
                {r.rateMicros !== null
                  ? `Meta cobra ${moneyMicros(r.rateMicros, cur)} por mensaje.`
                  : "Todavía sin tarifa de Meta para tu país."}
              </span>
            </p>
          </Card>
          <Card
            title="Cuántos mensajes por clienta"
            subtitle="En todas las campañas. Si entra en dos, va la primera de la lista. Los avisos de sus pedidos no cuentan."
          >
            <dl className="flex flex-col">
              <div className="flex items-center justify-between gap-3 border-t pt-3">
                <dt className="text-sm font-medium">Por semana</dt>
                <dd className="font-semibold tabular-nums">{r.weekCap}</dd>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 border-t pt-3">
                <dt className="text-sm font-medium">Por mes, como mucho</dt>
                <dd className="font-semibold tabular-nums">{r.monthCap}</dd>
              </div>
            </dl>
          </Card>
          <Card
            title="Horario"
            subtitle={`Hora de la tienda (${store.timeZone}). Lo que toca fuera de hora espera al siguiente horario; nunca de noche.`}
          >
            <p className="text-sm font-medium">{scheduleText(r.hours)}</p>
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Card
            title="Cómo sale cada campaña"
            subtitle="Lo normal es que Argos se la encargue a Sofi solo, dentro del tope y del presupuesto. «Pedirme permiso» espera tu sí; «Pausar» la detiene."
          >
            <ul className="flex flex-col">
              {ARGOS_ACTIONS.map((action) => {
                const state = MODE_STATE[r.modes[action] ?? "auto"]
                const count = countOf.get(action) ?? 0
                return (
                  <li
                    key={action}
                    className="flex items-center gap-3 border-t py-2.5 first:border-t-0 first:pt-0"
                  >
                    <CampaignIcon action={action} small />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-sm font-medium">{titleOf.get(action) ?? action}</span>
                      <span className="text-xs text-muted-foreground">
                        Hoy {plural(count, "clienta", "clientas")}
                      </span>
                    </span>
                    <Badge variant={state.variant}>{state.label}</Badge>
                  </li>
                )
              })}
            </ul>
          </Card>
          <Card
            title="Lo que Argos nunca hace solo"
            subtitle="Reglas fijas de gestorIA: no se cambian."
          >
            <ul className="flex flex-col gap-3 text-sm">
              {NEVER.map(([title, text]) => (
                <li key={title} className="flex gap-3">
                  <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="flex flex-col">
                    <span className="font-medium">{title}</span>
                    <span className="text-muted-foreground">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      {editing ? (
        <RulesForm view={view} titleOf={titleOf} onClose={() => setEditing(false)} />
      ) : null}
    </div>
  )
}

const HOURS_FROM = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) }))
const HOURS_UNTIL = Array.from({ length: 24 }, (_, h) => ({
  value: String(h + 1),
  label: hourText(h + 1),
}))
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({
    value: String(from + i),
    label: String(from + i),
  }))

/** «Cambiar las reglas»: el tope, el presupuesto, el horario y cómo sale cada campaña. */
function RulesForm({
  view,
  titleOf,
  onClose,
}: {
  view: ArgosView
  titleOf: Map<ArgosAction, string>
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const cur = view.currency
  const refresh = useArgosRefresh()
  const r = view.rules
  const form = useAppForm({
    defaultValues: {
      weekCap: String(r.weekCap),
      monthCap: String(r.monthCap),
      budget: moneyInput(r.budget.baseCents, cur),
      fromHour: String(r.hours.fromHour),
      untilHour: String(r.hours.untilHour),
      days: r.hours.days.map(String),
      modes: { ...r.modes } as Record<ArgosAction, ArgosMode>,
    },
    validators: {
      onSubmit: z
        .object({
          weekCap: z.string(),
          monthCap: z.string(),
          budget: z.string(),
          fromHour: z.string(),
          untilHour: z.string(),
          days: z.array(z.string()),
          modes: z.record(z.enum(ARGOS_ACTIONS), z.enum(ARGOS_MODES)),
        })
        .superRefine((value, ctx) => {
          if (readMoney(value.budget, cur) === null)
            ctx.addIssue({
              code: "custom",
              path: ["budget"],
              message: `Escribe un monto, como ${moneyInput(3000, cur)}`,
            })
          if (Number(value.monthCap) < Number(value.weekCap))
            ctx.addIssue({
              code: "custom",
              path: ["monthCap"],
              message: "El tope del mes no puede ser menor que el de la semana",
            })
          if (Number(value.fromHour) >= Number(value.untilHour))
            ctx.addIssue({
              code: "custom",
              path: ["untilHour"],
              message: "Termina después de empezar",
            })
          if (value.days.length === 0)
            ctx.addIssue({ code: "custom", path: ["days"], message: "Elige al menos un día" })
        }),
    },
    onSubmit: async ({ value }) => {
      await api(`/api/stores/${store.id}/argos/rules`, {
        method: "PATCH",
        body: {
          weekCap: Number(value.weekCap),
          monthCap: Number(value.monthCap),
          metaBudgetCents: readMoney(value.budget, cur) ?? 0,
          fromHour: Number(value.fromHour),
          untilHour: Number(value.untilHour),
          days: value.days.map(Number).sort((a, b) => a - b),
        },
      })
      // Cada campaña con su modo: solo las que cambiaron, una tras otra.
      for (const action of ARGOS_ACTIONS) {
        const mode = value.modes[action]
        if (mode && mode !== r.modes[action])
          // eslint-disable-next-line no-await-in-loop
          await api(`/api/stores/${store.id}/argos/campaigns/${action}`, {
            method: "PATCH",
            body: { mode },
          })
      }
      await refresh()
      toast.success("Reglas de Argos guardadas")
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: { metaBudgetCents: "budget", mode: "modes" },
  })
  return (
    <FormDrawer
      {...surface}
      open
      title="Cambiar las reglas"
      description="Valen para todas las campañas desde la próxima vuelta de Argos. Lo que ya quedó escrito no cambia."
      submitLabel="Guardar"
      onClose={onClose}
    >
      <FieldGroup className="gap-5">
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="weekCap">
            {(field) => <field.SelectField label="Mensajes por semana" options={range(0, 7)} />}
          </form.AppField>
          <form.AppField name="monthCap">
            {(field) => <field.SelectField label="Por mes, como mucho" options={range(0, 31)} />}
          </form.AppField>
        </div>
        <form.AppField name="budget">
          {(field) => (
            <field.Control
              label="Presupuesto de Meta al mes"
              description={
                r.budget.extraCents > 0
                  ? `Lo que dejaste pasar este mes (${money(r.budget.extraCents, cur)}) se suma aparte.`
                  : "Lo que pasa de aquí espera tu sí."
              }
            >
              {(control) => (
                <MoneyInput
                  control={control}
                  currency={cur}
                  value={field.state.value}
                  onChange={field.handleChange}
                />
              )}
            </field.Control>
          )}
        </form.AppField>
        <form.AppField name="days">
          {(field) => (
            <field.Control label="Días en que Sofi escribe">
              {(control) => (
                <ToggleGroup
                  multiple
                  id={control.id}
                  aria-describedby={control.describedBy}
                  aria-invalid={control.invalid || undefined}
                  value={field.state.value}
                  onValueChange={(next) => field.handleChange(next as string[])}
                  className="flex-wrap gap-1"
                >
                  {WEEK_DAYS.map((d) => (
                    <ToggleGroupItem
                      key={d.day}
                      value={String(d.day)}
                      aria-label={d.name}
                      className="size-11 rounded-full border border-input-border data-pressed:border-transparent data-pressed:bg-primary-fill data-pressed:text-primary-fill-foreground sm:size-9"
                    >
                      {d.short}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              )}
            </field.Control>
          )}
        </form.AppField>
        <div className="grid grid-cols-2 gap-4">
          <form.AppField name="fromHour">
            {(field) => <field.SelectField label="Desde" options={HOURS_FROM} />}
          </form.AppField>
          <form.AppField name="untilHour">
            {(field) => <field.SelectField label="Hasta" options={HOURS_UNTIL} />}
          </form.AppField>
        </div>
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 text-sm font-semibold">Cómo sale cada campaña</legend>
          {ARGOS_ACTIONS.map((action) => (
            <form.AppField key={action} name={`modes.${action}`}>
              {(field) => (
                <field.Control label={titleOf.get(action) ?? action}>
                  {(control) => (
                    <RadioChips
                      id={control.id}
                      aria-label={titleOf.get(action) ?? action}
                      aria-describedby={control.describedBy}
                      value={field.state.value as ArgosMode}
                      options={ARGOS_MODES.map((mode) => ({
                        value: mode,
                        label: MODE_LABELS[mode],
                      }))}
                      onChange={(mode) => field.handleChange(mode)}
                      onBlur={control.onBlur}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
          ))}
        </fieldset>
      </FieldGroup>
    </FormDrawer>
  )
}
