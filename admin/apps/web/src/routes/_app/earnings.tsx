/**
 * Mis ganancias (partner): lo que gana este mes, su nivel y próximo premio, una cuenta de
 * ejemplo de cuánto podría ganar, cómo se gana por cada cliente, su enlace para traer partners
 * y su equipo. Solo la ve un partner; la API además se lo cierra a los demás.
 */
import { Button, cn, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Slider, toast } from "@shared/ui"
import {
  type ChartCategory,
  ColumnChart,
  ErrorState,
  PageHeader,
  PageShell,
  SkeletonRegion,
  submitErrorMessage,
} from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Check, Copy, MessageCircle } from "lucide-react"
import { type ReactNode, useId, useMemo, useState } from "react"
import { z } from "zod"
import { PageLoading, TextBase, TextSm } from "../../components/skeletons/page-loading"
import { api } from "../../lib/api"
import { adminUrl } from "../../lib/host"
import { projectEarnings, RECRUIT_SELLS_PER_MONTH, usd } from "../../lib/partner-projection"
import { requirePartnerRole } from "../../lib/session"

export const Route = createFileRoute("/_app/earnings")({
  beforeLoad: requirePartnerRole,
  pendingComponent: () => <EarningsLoading />,
  component: EarningsPage,
})

const levelSchema = z.object({
  id: z.string(),
  name: z.string(),
  gift: z.string(),
  minBillingCents: z.number(),
  minClients: z.number().nullable(),
  minPartners: z.number().nullable(),
  reachedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
})
const summarySchema = z.object({
  name: z.string(),
  inviteCode: z.string(),
  month: z.object({ totalCents: z.number(), ownCents: z.number(), teamCents: z.number(), currency: z.string() }),
  lastMonth: z.object({ totalCents: z.number(), settled: z.boolean() }).nullable(),
  metrics: z.object({ billingCents: z.number(), clients: z.number(), ownClients: z.number(), partners: z.number() }),
  team: z.array(z.object({ name: z.string(), clients: z.number(), pending: z.boolean() })),
  plan: z.object({ firstPaymentBps: z.number(), rates: z.array(z.number()) }),
  products: z.array(z.object({ name: z.string(), priceCents: z.number(), currency: z.string() })),
  levels: z.array(levelSchema),
})
type Summary = z.infer<typeof summarySchema>
type Level = Summary["levels"][number]

const percent = (bps: number) => `${new Intl.NumberFormat("es-PE", { maximumFractionDigits: 2 }).format(bps / 100)} %`
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const productLine = (product: Summary["products"][number]) => `${product.name} · ${usd(product.priceCents)} al mes`

function EarningsLoading() {
  return (
    <PageLoading
      title="Mis ganancias"
      subtitle="Lo que ganas, tu próximo premio y cuánto puedes ganar"
      bodyClassName="grid gap-4 lg:grid-cols-[2fr_1fr]"
    >
      <div className="flex flex-col gap-2 rounded-lg border p-4">
        <TextSm className="w-24" />
        <TextBase className="h-8 w-40" />
        <TextSm className="w-64" />
      </div>
      <div className="flex flex-col gap-2 rounded-lg border p-4">
        <TextSm className="w-20" />
        <TextBase className="w-32" />
      </div>
    </PageLoading>
  )
}

function EarningsPage() {
  const summary = useQuery({
    queryKey: ["admin", "partner", "summary"],
    queryFn: async () => summarySchema.parse(await api<unknown>("/api/admin/partner/summary")),
  })
  return (
    <PageShell className="flex flex-col gap-6">
      <PageHeader title="Mis ganancias" subtitle="Lo que ganas, tu próximo premio y cuánto puedes ganar" />
      {summary.isPending ? (
        <SkeletonRegion message="Cargando tus ganancias…" className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <div className="flex flex-col gap-2 rounded-lg border p-4">
            <TextSm className="w-24" />
            <TextBase className="h-8 w-40" />
            <TextSm className="w-64" />
          </div>
          <div className="flex flex-col gap-2 rounded-lg border p-4">
            <TextSm className="w-20" />
            <TextBase className="w-32" />
          </div>
        </SkeletonRegion>
      ) : summary.isError ? (
        <ErrorState
          title="No pudimos cargar tus ganancias"
          message={submitErrorMessage(summary.error)}
          onRetry={() => void summary.refetch()}
        />
      ) : (
        <>
          <Hero data={summary.data} />
          <NextPrize data={summary.data} />
          <Projection data={summary.data} />
          <PerClient data={summary.data} />
          <Invite data={summary.data} />
          <Prizes data={summary.data} />
        </>
      )}
    </PageShell>
  )
}

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-lg border p-4">
      <div>
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  )
}

function highestReached(levels: Level[]): Level | null {
  return levels.filter((level) => level.reachedAt).at(-1) ?? null
}

function Hero({ data }: { data: Summary }) {
  const { month, lastMonth, metrics, levels } = data
  const current = highestReached(levels)
  const goal = current ? null : (levels[0] ?? null)
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <section aria-labelledby="earn-month" className="flex flex-col gap-2 rounded-lg bg-primary p-5 text-primary-foreground">
        <h2 id="earn-month" className="text-sm font-medium">
          Este mes ganas
        </h2>
        <p className="text-4xl font-semibold tabular-nums">{usd(month.totalCents)}</p>
        <p className="text-sm">
          {usd(month.ownCents)} de tus {plural(metrics.ownClients, "cliente", "clientes")} · {usd(month.teamCents)} de tu gente (
          {plural(metrics.partners, "partner", "partners")})
        </p>
        {lastMonth ? (
          <p className="text-sm">
            Lo del mes pasado: <span className="font-semibold tabular-nums">{usd(lastMonth.totalCents)}</span> ·{" "}
            {lastMonth.settled ? "pagado" : "por pagar"}
          </p>
        ) : null}
      </section>
      <section aria-labelledby="earn-level" className="flex flex-col gap-1 rounded-lg border p-5">
        <h2 id="earn-level" className="text-sm font-medium text-muted-foreground">
          Tu nivel
        </h2>
        {current ? (
          <>
            <p className="text-xl font-semibold">{current.name}</p>
            <p className="text-sm">{current.gift}</p>
            <p className="text-sm text-muted-foreground">Ya es tuyo, no se pierde</p>
          </>
        ) : (
          <>
            <p className="text-xl font-semibold">Aún sin nivel</p>
            {goal ? (
              <p className="text-sm text-muted-foreground">
                Tu primera meta: {goal.name} · {goal.gift}
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  )
}

function Progress({ label, value, max, valueText }: { label: string; value: number; max: number; valueText: string }) {
  const id = useId()
  const ratio = max > 0 ? Math.min(1, value / max) : 1
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span id={id}>{label}</span>
        <span className="tabular-nums text-muted-foreground">{valueText}</span>
      </div>
      <div
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(value, max)}
        aria-valuetext={valueText}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>
    </div>
  )
}

function NextPrize({ data }: { data: Summary }) {
  const { levels, metrics } = data
  const next = levels.find((level) => !level.reachedAt)
  if (!next) {
    return (
      <Section id="earn-next" title="Tu próximo premio">
        <p className="text-sm">Ya ganaste todos los premios. Gracias por vender con nosotros.</p>
      </Section>
    )
  }
  const missing: string[] = []
  if (next.minClients != null && metrics.clients < next.minClients) missing.push(plural(next.minClients - metrics.clients, "cliente", "clientes"))
  if (next.minBillingCents > 0 && metrics.billingCents < next.minBillingCents) missing.push(`${usd(next.minBillingCents - metrics.billingCents)} al mes`)
  if (next.minPartners != null && metrics.partners < next.minPartners) missing.push(plural(next.minPartners - metrics.partners, "partner", "partners"))
  return (
    <Section id="earn-next" title={`Tu próximo premio: ${next.name} · ${next.gift}`}>
      <div className="flex flex-col gap-3">
        {next.minBillingCents > 0 ? (
          <Progress
            label="Facturación al mes"
            value={metrics.billingCents}
            max={next.minBillingCents}
            valueText={`${usd(metrics.billingCents)} de ${usd(next.minBillingCents)}`}
          />
        ) : null}
        {next.minClients != null ? (
          <Progress label="Clientes" value={metrics.clients} max={next.minClients} valueText={`${metrics.clients} de ${next.minClients}`} />
        ) : null}
        {next.minPartners != null ? (
          <Progress
            label="Partners traídos"
            value={metrics.partners}
            max={next.minPartners}
            valueText={`${metrics.partners} de ${next.minPartners}`}
          />
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {missing.length > 0 ? `Te faltan ${missing.join(" y ")}.` : "Ya cumples lo que pide; lo verás ganado en cuanto cierre el mes."}
      </p>
    </Section>
  )
}

function ProductSelect({ products, value, onChange, label }: { products: Summary["products"]; value: number; onChange: (index: number) => void; label: string }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm font-medium">
        {label}
      </span>
      <Select value={String(value)} onValueChange={(next) => onChange(Number(next ?? 0))} aria-labelledby={id}>
        <SelectTrigger className="w-full sm:w-80">
          <SelectValue>{(selected: string) => (products[Number(selected)] ? productLine(products[Number(selected)] as Summary["products"][number]) : "")}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {products.map((product, index) => (
            <SelectItem key={product.name} value={String(index)}>
              {productLine(product)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

function LabeledSlider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span id={id} className="font-medium">
          {label}
        </span>
        <span className="font-semibold tabular-nums">{value}</span>
      </div>
      <Slider
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={value}
        onValueChange={(next) => onChange(Array.isArray(next) ? (next[0] ?? min) : next)}
      />
    </div>
  )
}

function Projection({ data }: { data: Summary }) {
  const { products, plan } = data
  const [productIndex, setProductIndex] = useState(0)
  const [sells, setSells] = useState(3)
  const [recruits, setRecruits] = useState(2)
  const product = products[productIndex] ?? products[0]
  const result = useMemo(
    () =>
      product
        ? projectEarnings({
            priceCents: product.priceCents,
            sellsPerMonth: sells,
            recruits,
            firstPaymentBps: plan.firstPaymentBps,
            rates: plan.rates,
          })
        : null,
    [product, sells, recruits, plan],
  )
  if (!product || !result) return null
  const last = result.months.at(-1)
  const categories: ChartCategory[] = result.months.map((item) => ({
    key: String(item.month),
    label: `Mes ${item.month}`,
    short: String(item.month),
  }))
  return (
    <Section id="earn-project" title="¿Cuánto puedes ganar?" description="Mueve los números y mira cómo crece mes a mes.">
      <div className="grid gap-4 md:grid-cols-3">
        <ProductSelect products={products} value={productIndex} onChange={setProductIndex} label="Software que vendes" />
        <LabeledSlider label="Clientes que vendes al mes" value={sells} min={1} max={10} onChange={setSells} />
        <LabeledSlider
          label={`Partners que traes (cada uno vende ${RECRUIT_SELLS_PER_MONTH} al mes)`}
          value={recruits}
          min={0}
          max={10}
          onChange={setRecruits}
        />
      </div>
      {last ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            En 12 meses estarías ganando <span className="text-xl font-semibold tabular-nums">{usd(last.totalCents)}</span> al mes
          </p>
          <p className="text-sm text-muted-foreground">
            {usd(last.ownCents)} tuyos y {usd(last.teamCents)} de tu gente · En el año:{" "}
            <span className="font-semibold text-foreground tabular-nums">{usd(result.yearCents)}</span>
          </p>
        </div>
      ) : null}
      <ColumnChart
        title="Lo que ganarías cada mes durante un año"
        categories={categories}
        bars={[
          { key: "own", label: "Tuyos", tone: "series-1", values: result.months.map((item) => item.ownCents) },
          { key: "team", label: "De tu gente", tone: "series-2", values: result.months.map((item) => item.teamCents) },
        ]}
        stacked
        format={usd}
        axis={(value) => usd(value)}
        height={220}
      />
      <p className="text-xs text-muted-foreground">Es una cuenta de ejemplo: lo que ganes depende de lo que paguen tus clientes.</p>
    </Section>
  )
}

const TIERS = ["Lo vendes tú", "Lo vende alguien que trajiste", "Lo vende alguien que trajo tu gente", "Un nivel más abajo"]

function PerClient({ data }: { data: Summary }) {
  const { products, plan } = data
  const [productIndex, setProductIndex] = useState(0)
  const product = products[productIndex] ?? products[0]
  if (!product) return null
  return (
    <Section id="earn-per-client" title="Así ganas por cada cliente">
      <ProductSelect products={products} value={productIndex} onChange={setProductIndex} label="Software" />
      <ul className="flex flex-col gap-2">
        {plan.rates.slice(0, TIERS.length).map((rate, index) => {
          const monthly = Math.round((product.priceCents * rate) / 10000)
          const first = Math.round((product.priceCents * plan.firstPaymentBps) / 10000)
          return (
            <li key={TIERS[index]} className="flex flex-col gap-0.5 rounded-lg border p-3">
              <p className="text-sm">{TIERS[index]}</p>
              {index === 0 ? (
                <>
                  <p className="text-sm font-semibold tabular-nums">
                    {usd(first)} el primer mes y {usd(monthly)} cada mes
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {percent(plan.firstPaymentBps)} del primer mes y {percent(rate)} cada mes
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold tabular-nums">{usd(monthly)} cada mes</p>
                  <p className="text-xs text-muted-foreground">{percent(rate)} cada mes</p>
                </>
              )}
            </li>
          )
        })}
      </ul>
      <p className="text-sm text-muted-foreground">Desde el segundo mes y mientras el cliente siga pagando. Vale para todo nuestro software.</p>
    </Section>
  )
}

function Invite({ data }: { data: Summary }) {
  const link = adminUrl(`/partner/${data.inviteCode}`)
  const [copied, setCopied] = useState(false)
  const inputId = useId()
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Te invito a vender nuestro software y ganar conmigo: ${link}`)}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      toast.success("Copiado")
      window.setTimeout(() => setCopied(false), 3000)
    } catch {
      toast.error("No pudimos copiarlo. Selecciónalo y cópialo a mano.")
    }
  }
  return (
    <Section id="earn-invite" title="Trae partners y gana con lo que venden">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="text-sm font-medium">
          Tu enlace
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input id={inputId} readOnly value={link} onFocus={(event) => event.currentTarget.select()} className="sm:flex-1" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void copy()}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? "Copiado" : "Copiar"}
            </Button>
            <Button render={<a href={whatsapp} target="_blank" rel="noreferrer" />}>
              <MessageCircle aria-hidden />
              Compartir por WhatsApp
            </Button>
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Tu equipo</h3>
        {data.team.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aún no traes a nadie. Comparte tu enlace.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {data.team.map((member, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: el equipo no trae identificador y puede repetir nombres.
              <li key={index} className="flex flex-wrap items-center justify-between gap-x-4 rounded-lg border p-3 text-sm">
                <span>
                  {member.name}
                  {member.pending ? <span className="text-muted-foreground"> (por activar)</span> : null}
                </span>
                <span className="tabular-nums text-muted-foreground">{plural(member.clients, "cliente", "clientes")}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  )
}

function asks(level: Level): string {
  const parts: string[] = []
  if (level.minBillingCents > 0) parts.push(`${usd(level.minBillingCents)} al mes`)
  if (level.minClients != null) parts.push(plural(level.minClients, "cliente", "clientes"))
  if (level.minPartners != null) parts.push(plural(level.minPartners, "partner", "partners"))
  return parts.join(" · ")
}

function Prizes({ data }: { data: Summary }) {
  return (
    <Section id="earn-prizes" title="Premios">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {data.levels.map((level) => (
          <li key={level.id} className={cn("flex flex-col gap-1 rounded-lg border p-4", level.reachedAt && "border-primary")}>
            <p className="text-sm font-semibold">{level.name}</p>
            <p className="text-sm">{level.gift}</p>
            <p className="text-xs text-muted-foreground">{asks(level)}</p>
            {level.reachedAt ? (
              <p className="mt-auto pt-1 text-sm font-medium text-primary">{level.deliveredAt ? "Ganado · Entregado" : "Ganado"}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  )
}
