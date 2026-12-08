/**
 * Comisiones de partners (admin): plan de comisiones, niveles de premios,
 * pendientes por liquidar, liquidación mensual con resumen por correo y
 * anulación trazable.
 */
import { formatMoney } from "@clinics/clinical"
import { Button } from "@shared/ui"
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FormDrawer,
  PageHeader,
  PageShell,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
  SkeletonRegion,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useStore } from "@tanstack/react-form"
import { createFileRoute } from "@tanstack/react-router"
import { requireAdminRole } from "../../lib/session"
import { Plus } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { api } from "../../lib/api"
import { CurrencySelect } from "../../components/billing-fields"
import { ReasonDialog } from "../../components/reason-dialog"
import { CommissionsPageSkeleton, PendingCommissionsSkeleton, SellersSkeleton, SettlementsSkeleton } from "../../components/skeletons/commissions"

export const Route = createFileRoute("/_app/commissions")({
  beforeLoad: requireAdminRole,
  pendingComponent: CommissionsPageSkeleton,
  component: CommissionsPage,
})

const LOCALE = "es-PE"

interface Seller {
  id: string
  userId: string | null
  displayName: string
  rateBps: number
  windowDays: number
  isActive: boolean
  parentSellerId: string | null
  parentName: string | null
  /** Llegó por el enlace de un partner y espera su activación. */
  pending: boolean
  email: string | null
  levelName: string | null
}

interface PartnerPlan {
  firstPaymentBps: number
  monthlyBps: number
  uplineShareBps: number
  uplineLevels: number
  rates: number[]
}

interface RewardLevel {
  id: string
  name: string
  gift: string
  minBillingCents: number
  minClients: number | null
  minPartners: number | null
  holders: number
}

interface PendingReward {
  id: string
  sellerId: string
  sellerName: string
  levelName: string
  gift: string
  reachedAt: string
}

interface PendingCommission {
  id: string
  organizationId: string
  organizationName: string | null
  baseCents: number
  commissionCents: number
  currency: string
  rateBps: number
  occurredAt: string
}

interface Settlement {
  id: string
  sellerId: string
  periodYear: number
  periodMonth: number
  currency: string
  grossCents: number
  adjustmentCents: number
  totalCents: number
  settledAt: string | null
  lineCount: number
}

function money(cents: number, currency: string): string {
  try {
    return formatMoney(cents, currency, LOCALE)
  } catch {
    return `${cents} ${currency}`
  }
}

function percent(rateBps: number): string {
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 }).format(rateBps / 100)} %`
}

/** «20» o «12,5» a puntos base; null si no es un porcentaje válido. */
function parsePercentBps(text: string): number | null {
  const value = text.trim().replace(",", ".")
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return null
  const number = Number(value)
  return number <= 100 ? Math.round(number * 100) : null
}

/** Un monto en USD con 2 decimales solo si hacen falta: «20», «2.50». */
function plainAmount(bps: number): string {
  const amount = bps / 100
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2)
}

/** Lo que gana cada nivel de arriba: cada uno la parte indicada del de abajo. */
function uplineRates(monthlyBps: number, shareBps: number, levels: number): number[] {
  const rates: number[] = []
  let current = monthlyBps
  for (let level = 0; level < levels; level += 1) {
    current = Math.round((current * shareBps) / 10000)
    rates.push(current)
  }
  return rates
}

function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts.join("")
  return `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`
}

function usd(cents: number): string {
  return `USD ${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 }).format(cents / 100)}`
}

function requirementsWords(level: RewardLevel): string {
  const parts = [`Facturación ${usd(level.minBillingCents)} al mes`]
  if (level.minClients !== null) parts.push(`${level.minClients} clientes`)
  if (level.minPartners !== null) parts.push(`${level.minPartners} partners`)
  return parts.join(" · ")
}

function reachedDay(iso: string): string {
  return new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" }).format(new Date(iso))
}

function CommissionsPage() {
  const queryClient = useQueryClient()
  const [sellerDrawer, setSellerDrawer] = useState<null | { seller?: Seller }>(null)
  const [settleDrawer, setSettleDrawer] = useState<null | { seller: Seller }>(null)
  const [voidTarget, setVoidTarget] = useState<Settlement | null>(null)
  const [planDrawer, setPlanDrawer] = useState<null | { plan: PartnerPlan }>(null)
  const [levelDrawer, setLevelDrawer] = useState<null | { level?: RewardLevel }>(null)
  const [removeTarget, setRemoveTarget] = useState<RewardLevel | null>(null)

  const sellers = useQuery({
    queryKey: ["admin", "commissions", "sellers"],
    queryFn: () => api<Seller[]>("/api/admin/billing/sellers?includeInactive=1"),
  })
  const plan = useQuery({
    queryKey: ["admin", "commissions", "plan"],
    queryFn: () => api<PartnerPlan>("/api/admin/billing/partner-plan"),
  })
  const levels = useQuery({
    queryKey: ["admin", "commissions", "levels"],
    queryFn: () => api<RewardLevel[]>("/api/admin/billing/reward-levels"),
  })
  const rewards = useQuery({
    queryKey: ["admin", "commissions", "rewards"],
    queryFn: () => api<PendingReward[]>("/api/admin/billing/rewards/pending"),
  })
  const pending = useQuery({
    queryKey: ["admin", "commissions", "pending"],
    queryFn: () => api<PendingCommission[]>("/api/admin/billing/commissions/pending"),
  })
  const settlements = useQuery({
    queryKey: ["admin", "commissions", "settlements"],
    queryFn: () => api<Settlement[]>("/api/admin/billing/settlements?limit=50"),
  })

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin", "commissions"] })
  }

  const voidSettlement = useMutation({
    mutationFn: ({ target, reason }: { target: Settlement; reason: string }) =>
      api(`/api/admin/billing/settlements/${target.id}/void`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    onSuccess: refresh,
  })

  const activate = useMutation({
    mutationFn: (seller: Seller) =>
      api(`/api/admin/billing/sellers/${seller.id}/activate`, { method: "POST" }),
    onSuccess: refresh,
  })
  const delivered = useMutation({
    mutationFn: (reward: PendingReward) =>
      api(`/api/admin/billing/rewards/${reward.id}/delivered`, { method: "POST" }),
    onSuccess: refresh,
  })
  const removeLevel = useMutation({
    mutationFn: (level: RewardLevel) =>
      api(`/api/admin/billing/reward-levels/${level.id}`, { method: "DELETE" }),
    onSuccess: () => {
      setRemoveTarget(null)
      refresh()
    },
  })

  return (
    <PageShell className="flex flex-col gap-6">
      <PageHeader
        title="Comisiones"
        subtitle="Plan, premios, partners, cobros confirmados por liquidar y liquidaciones"
        primary={{ label: "Nuevo partner", icon: <Plus aria-hidden />, onClick: () => setSellerDrawer({}) }}
      />

      <section aria-labelledby="plan-comisiones" className="flex flex-col gap-2">
        <h2 id="plan-comisiones" className="text-base font-semibold">
          Plan de comisiones
        </h2>
        {plan.isPending ? (
          <SkeletonRegion message="Cargando el plan…">
            <SellersSkeleton />
          </SkeletonRegion>
        ) : plan.isError ? (
          <ErrorState
            title="No se pudo cargar el plan"
            message={submitErrorMessage(plan.error)}
            onRetry={() => void plan.refetch()}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-4">
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-bold">
                Quien vende: {percent(plan.data.firstPaymentBps)} del primer pago y{" "}
                {percent(plan.data.monthlyBps)} cada mes
              </p>
              <p className="text-xs text-muted-foreground">
                {plan.data.uplineLevels === 0 || plan.data.rates.length < 2
                  ? "Arriba: nadie cobra"
                  : `Arriba: ${joinWords(plan.data.rates.slice(1).map(percent))} (${
                      plan.data.uplineShareBps === 5000
                        ? "la mitad del de abajo"
                        : `${percent(plan.data.uplineShareBps)} del de abajo`
                    }, ${plan.data.uplineLevels} ${plan.data.uplineLevels === 1 ? "nivel" : "niveles"})`}{" "}
                · mientras el cliente pague
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setPlanDrawer({ plan: plan.data })}>
              Editar
            </Button>
          </div>
        )}
      </section>

      <section aria-labelledby="niveles-premios" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="niveles-premios" className="text-base font-semibold">
            Niveles de premios
          </h2>
          <Button size="sm" variant="outline" onClick={() => setLevelDrawer({})}>
            <Plus aria-hidden /> Agregar nivel
          </Button>
        </div>
        {levels.isPending ? (
          <SkeletonRegion message="Cargando niveles…">
            <SellersSkeleton />
          </SkeletonRegion>
        ) : levels.isError ? (
          <ErrorState
            title="No se pudieron cargar los niveles"
            message={submitErrorMessage(levels.error)}
            onRetry={() => void levels.refetch()}
          />
        ) : levels.data.length === 0 ? (
          <EmptyState
            title="Sin niveles de premios"
            description="Agrega un nivel con su premio y lo que hay que lograr para ganarlo."
            actionLabel="Agregar nivel"
            onAction={() => setLevelDrawer({})}
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {levels.data.map((level) => (
              <li
                key={level.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-4"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm font-bold">
                    {level.name} · {level.gift}
                  </p>
                  <p className="text-xs text-muted-foreground">{requirementsWords(level)}</p>
                </div>
                <p className="text-sm text-muted-foreground">
                  {level.holders === 0 ? "Nadie aún" : `${level.holders} lo tienen`}
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setLevelDrawer({ level })}>
                    Editar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoveTarget(level)}>
                    Quitar
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="premios-por-entregar" className="flex flex-col gap-2">
        <h2 id="premios-por-entregar" className="text-base font-semibold">
          Premios por entregar
        </h2>
        {rewards.isPending ? (
          <SkeletonRegion message="Cargando premios…">
            <SellersSkeleton />
          </SkeletonRegion>
        ) : rewards.isError ? (
          <ErrorState
            title="No se pudieron cargar los premios"
            message={submitErrorMessage(rewards.error)}
            onRetry={() => void rewards.refetch()}
          />
        ) : rewards.data.length === 0 ? (
          <EmptyState title="Nada por entregar" />
        ) : (
          <ul className="flex flex-col gap-2">
            {rewards.data.map((reward) => (
              <li
                key={reward.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-4"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm font-medium">
                    {reward.sellerName} · {reward.levelName}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {reward.gift} · llegó el {reachedDay(reward.reachedAt)}
                  </p>
                </div>
                <Button
                  size="sm"
                  disabled={delivered.isPending}
                  onClick={() => delivered.mutate(reward)}
                >
                  Marcar entregado
                </Button>
              </li>
            ))}
          </ul>
        )}
        {delivered.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {submitErrorMessage(delivered.error)}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="vendedores" className="flex flex-col gap-2">
        <h2 id="vendedores" className="text-base font-semibold">
          Partners
        </h2>
        {sellers.isPending ? (
          <SkeletonRegion message="Cargando partners…">
            <SellersSkeleton />
          </SkeletonRegion>
        ) : sellers.isError ? (
          <ErrorState
            title="No se pudieron cargar los partners"
            message={submitErrorMessage(sellers.error)}
            onRetry={() => void sellers.refetch()}
          />
        ) : sellers.data.length === 0 ? (
          <EmptyState
            title="Sin partners"
            description="Registra un partner con su porcentaje para comisionar cobros confirmados."
            actionLabel="Nuevo partner"
            onAction={() => setSellerDrawer({})}
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {sellers.data.map((seller) => (
              <li
                key={seller.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-4"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm font-medium">
                    {seller.displayName}{" "}
                    {seller.pending ? (
                      <span className="text-muted-foreground">(por activar)</span>
                    ) : !seller.isActive ? (
                      <span className="text-muted-foreground">(inactivo)</span>
                    ) : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {/* El % y la ventana de cada partner solo rigen sus ventas de antes del plan: están en «Editar». */}
                    {[
                      seller.parentName ? `lo trajo ${seller.parentName}` : "nadie lo trajo",
                      seller.levelName,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setSellerDrawer({ seller })}>
                    Editar
                  </Button>
                  {seller.pending || !seller.isActive ? (
                    <Button
                      size="sm"
                      disabled={activate.isPending}
                      onClick={() => activate.mutate(seller)}
                    >
                      Activar
                    </Button>
                  ) : null}
                  {seller.pending ? null : (
                    <Button size="sm" onClick={() => setSettleDrawer({ seller })}>
                      Liquidar
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {activate.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {submitErrorMessage(activate.error)}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="por-liquidar" className="flex flex-col gap-2">
        <h2 id="por-liquidar" className="text-base font-semibold">
          Por liquidar
        </h2>
        {pending.isPending ? (
          <SkeletonRegion message="Cargando comisiones…">
            <PendingCommissionsSkeleton />
          </SkeletonRegion>
        ) : pending.isError ? (
          <ErrorState
            title="No se pudieron cargar las comisiones"
            message={submitErrorMessage(pending.error)}
            onRetry={() => void pending.refetch()}
          />
        ) : pending.data.length === 0 ? (
          <EmptyState
            title="Nada por liquidar"
            description="Las comisiones nacen al confirmar un cobro (nunca de demos)."
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {pending.data.map((commission) => (
              <li
                key={commission.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-4"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm font-medium">
                    {commission.organizationName ?? commission.organizationId}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Base {money(commission.baseCents, commission.currency)} ·{" "}
                    {percent(commission.rateBps)} (congelado)
                  </p>
                </div>
                <p className="text-sm font-semibold tabular-nums">
                  {money(commission.commissionCents, commission.currency)}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="liquidaciones" className="flex flex-col gap-2">
        <h2 id="liquidaciones" className="text-base font-semibold">
          Liquidaciones
        </h2>
        {settlements.isPending ? (
          <SkeletonRegion message="Cargando liquidaciones…">
            <SettlementsSkeleton />
          </SkeletonRegion>
        ) : settlements.isError ? (
          <ErrorState
            title="No se pudieron cargar las liquidaciones"
            message={submitErrorMessage(settlements.error)}
            onRetry={() => void settlements.refetch()}
          />
        ) : settlements.data.length === 0 ? (
          <EmptyState title="Sin liquidaciones" description="Aún no se liquidó ningún mes." />
        ) : (
          <ul className="flex flex-col gap-2">
            {settlements.data.map((settlement) => (
              <li
                key={settlement.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-4"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm font-medium">
                    {settlement.periodYear}-{String(settlement.periodMonth).padStart(2, "0")} ·{" "}
                    {settlement.lineCount} líneas
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Cobros {money(settlement.grossCents, settlement.currency)}
                    {settlement.adjustmentCents > 0
                      ? ` · ajustes −${money(settlement.adjustmentCents, settlement.currency)}`
                      : ""}
                  </p>
                </div>
                <p className="text-sm font-semibold tabular-nums">
                  {money(settlement.totalCents, settlement.currency)}
                </p>
                <Button size="sm" variant="ghost" onClick={() => setVoidTarget(settlement)}>
                  Anular
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {sellerDrawer ? (
        <SellerDrawer
          seller={sellerDrawer.seller}
          partners={sellers.data ?? []}
          onClose={() => setSellerDrawer(null)}
          onSaved={refresh}
        />
      ) : null}
      {planDrawer ? (
        <PlanDrawer plan={planDrawer.plan} onClose={() => setPlanDrawer(null)} onSaved={refresh} />
      ) : null}
      {levelDrawer ? (
        <LevelDrawer level={levelDrawer.level} onClose={() => setLevelDrawer(null)} onSaved={refresh} />
      ) : null}
      <ConfirmDialog
        open={removeTarget !== null}
        title={removeTarget ? `Quitar el nivel ${removeTarget.name}` : "Quitar nivel"}
        description="Nadie más lo podrá ganar. Quien ya lo ganó lo conserva."
        confirmLabel="Quitar"
        pending={removeLevel.isPending}
        error={removeLevel.isError ? submitErrorMessage(removeLevel.error) : null}
        onConfirm={() => {
          if (removeTarget) removeLevel.mutate(removeTarget)
        }}
        onClose={() => {
          removeLevel.reset()
          setRemoveTarget(null)
        }}
      />
      {settleDrawer ? (
        <SettleDrawer
          seller={settleDrawer.seller}
          onClose={() => setSettleDrawer(null)}
          onSaved={refresh}
        />
      ) : null}
      <ReasonDialog
        open={voidTarget !== null}
        id="void-reason"
        title="Anular liquidación"
        description="Las comisiones vuelven a quedar por liquidar y los ajustes a quedar por aplicar. Las líneas originales se conservan (no se borran)."
        confirmLabel="Anular"
        placeholder="Por qué se anula"
        onConfirm={(reason) =>
          voidTarget ? voidSettlement.mutateAsync({ target: voidTarget, reason }) : Promise.resolve()
        }
        onClose={() => setVoidTarget(null)}
      />
    </PageShell>
  )
}

const sellerSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Escribe el nombre del partner")
    .max(120, "Escribe el nombre en 120 caracteres como mucho"),
  rate: z
    .string()
    .trim()
    .min(1, "Escribe el porcentaje")
    .regex(/^\d{1,3}([.,]\d{1,2})?$/, "Escribe el porcentaje con hasta dos decimales, como 10 o 12,5")
    .refine((value) => Number(value.replace(",", ".")) <= 100, "El porcentaje debe estar entre 0 y 100 %"),
  email: z
    .string()
    .trim()
    .refine((value) => value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "Escribe un correo válido"),
  parentId: z.string(),
  windowDays: z
    .string()
    .trim()
    .min(1, "Escribe la ventana en días")
    .regex(/^\d+$/, "Escribe la ventana en días enteros")
    .refine((value) => Number(value) <= 730, "La ventana debe estar entre 0 y 730 días"),
})

function SellerDrawer({
  seller,
  partners,
  onClose,
  onSaved,
}: {
  seller?: Seller
  partners: Seller[]
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: {
      id?: string
      userId: string | null
      displayName: string
      rateBps: number
      windowDays: number
      email?: string
      parentSellerId: string | null
    }) =>
      api("/api/admin/billing/sellers", { method: "PUT", body: JSON.stringify(body) }),
  })
  const form = useAppForm({
    defaultValues: {
      displayName: seller?.displayName ?? "",
      rate: seller ? String(seller.rateBps / 100) : "",
      email: seller?.email ?? "",
      parentId: seller?.parentSellerId ?? "",
      windowDays: seller ? String(seller.windowDays) : "90",
    },
    validators: { onSubmit: sellerSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        ...(seller ? { id: seller.id } : {}),
        userId: seller?.userId ?? null,
        displayName: value.displayName.trim(),
        rateBps: Math.round(Number(value.rate.trim().replace(",", ".")) * 100),
        windowDays: Number(value.windowDays.trim()),
        ...(value.email.trim() ? { email: value.email.trim() } : {}),
        parentSellerId: value.parentId || null,
      })
      onSaved()
      onClose()
    },
  })

  return (
    <FormDrawer
      {...useFormSurface(form, { fieldMap: { rateBps: "rate", parentSellerId: "parentId" } })}
      open
      title={seller ? "Editar partner" : "Nuevo partner"}
      submitLabel="Guardar"
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        El porcentaje y la ventana se congelan por cobro al confirmar; cambiarlos no toca lo ya
        liquidado.
      </p>
      <form.AppField name="displayName">
        {(field) => <field.TextField id="seller-name" label="Nombre" maxLength={120} />}
      </form.AppField>
      <form.AppField name="email">
        {(field) => (
          <field.TextField
            id="seller-email"
            label="Correo de su cuenta"
            type="email"
            autoComplete="off"
            description="Con esa cuenta entra a ver sus ganancias"
          />
        )}
      </form.AppField>
      <form.AppField name="parentId">
        {(field) => (
          <field.SelectField
            id="seller-parent"
            label="Lo trajo"
            options={[
              { value: "", label: "Nadie" },
              ...partners
                .filter((partner) => partner.id !== seller?.id)
                .map((partner) => ({ value: partner.id, label: partner.displayName })),
            ]}
          />
        )}
      </form.AppField>
      <div className="grid grid-cols-2 gap-3">
        <form.AppField name="rate">
          {(field) => <field.TextField id="seller-rate" label="Porcentaje (0–100)" inputMode="decimal" />}
        </form.AppField>
        <form.AppField name="windowDays">
          {(field) => <field.TextField id="seller-window" label="Ventana (días)" inputMode="numeric" />}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}

const settleSchema = z.object({
  year: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Escribe el año con cuatro cifras")
    .refine((value) => Number(value) >= 2000 && Number(value) <= 2100, "El año debe estar entre 2000 y 2100"),
  month: z
    .string()
    .trim()
    .regex(/^\d{1,2}$/, "Escribe el mes con un número del 1 al 12")
    .refine((value) => Number(value) >= 1 && Number(value) <= 12, "El mes debe estar entre 1 y 12"),
  currency: z.string().min(1, "Elige la moneda"),
})

function SettleDrawer({
  seller,
  onClose,
  onSaved,
}: {
  seller: Seller
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: { sellerId: string; year: number; month: number; currency: string }) =>
      api("/api/admin/billing/settlements", { method: "POST", body: JSON.stringify(body) }),
  })
  const now = new Date()
  const form = useAppForm({
    defaultValues: { year: String(now.getUTCFullYear()), month: String(now.getUTCMonth() + 1), currency: "PEN" },
    validators: { onSubmit: settleSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        sellerId: seller.id,
        year: Number(value.year.trim()),
        month: Number(value.month.trim()),
        currency: value.currency,
      })
      onSaved()
      onClose()
    },
  })

  return (
    <FormDrawer
      {...useFormSurface(form)}
      open
      title={`Liquidar a ${seller.displayName}`}
      submitLabel="Liquidar y avisar por correo"
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        Congela las comisiones pendientes del mes y los ajustes por reversos. Se envía un resumen
        por correo una sola vez.
      </p>
      <div className="grid grid-cols-3 gap-3">
        <form.AppField name="year">
          {(field) => <field.TextField id="settle-year" label="Año" inputMode="numeric" maxLength={4} />}
        </form.AppField>
        <form.AppField name="month">
          {(field) => <field.TextField id="settle-month" label="Mes" inputMode="numeric" maxLength={2} />}
        </form.AppField>
        <form.AppField name="currency">
          {(field) => (
            <field.Control id="settle-currency" label="Moneda">
              {(control) => (
                <CurrencySelect
                  id={control.id}
                  invalid={control.invalid}
                  aria-describedby={control.describedBy}
                  onBlur={control.onBlur}
                  value={field.state.value}
                  onChange={(code) => field.handleChange(code)}
                />
              )}
            </field.Control>
          )}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}

const planSchema = z.object({
  firstPayment: z
    .string()
    .trim()
    .refine((value) => parsePercentBps(value) !== null, "Escribe un porcentaje entre 0 y 100, como 100 o 12,5"),
  monthly: z
    .string()
    .trim()
    .refine((value) => parsePercentBps(value) !== null, "Escribe un porcentaje entre 0 y 100, como 20 o 12,5"),
  share: z
    .string()
    .trim()
    .refine((value) => parsePercentBps(value) !== null, "Escribe un porcentaje entre 0 y 100, como 50"),
  levels: z
    .string()
    .trim()
    .regex(/^\d{1,2}$/, "Escribe los niveles con un número entero")
    .refine((value) => Number(value) <= 10, "Pueden ser de 0 a 10 niveles"),
})

function PlanDrawer({
  plan,
  onClose,
  onSaved,
}: {
  plan: PartnerPlan
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: PlanBody) =>
      api("/api/admin/billing/partner-plan", { method: "PUT", body: JSON.stringify(body) }),
  })
  const form = useAppForm({
    defaultValues: {
      firstPayment: String(plan.firstPaymentBps / 100),
      monthly: String(plan.monthlyBps / 100),
      share: String(plan.uplineShareBps / 100),
      levels: String(plan.uplineLevels),
    },
    validators: { onSubmit: planSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        firstPaymentBps: parsePercentBps(value.firstPayment) ?? 0,
        monthlyBps: parsePercentBps(value.monthly) ?? 0,
        uplineShareBps: parsePercentBps(value.share) ?? 0,
        uplineLevels: Number(value.levels.trim()),
      })
      onSaved()
      onClose()
    },
  })
  const values = useStore(form.store, (state) => state.values)
  const monthlyBps = parsePercentBps(values.monthly)
  const shareBps = parsePercentBps(values.share)
  const levelCount = /^\d{1,2}$/.test(values.levels.trim()) ? Math.min(Number(values.levels.trim()), 10) : null
  const preview =
    monthlyBps !== null && shareBps !== null && levelCount !== null
      ? [
          `quien vende ${plainAmount(monthlyBps)}`,
          ...uplineRates(monthlyBps, shareBps, levelCount).map(
            (bps, index) => `nivel ${index + 1} gana ${plainAmount(bps)}`,
          ),
        ].join(" · ")
      : null

  return (
    <FormDrawer
      {...useFormSurface(form, {
        fieldMap: {
          firstPaymentBps: "firstPayment",
          monthlyBps: "monthly",
          uplineShareBps: "share",
          uplineLevels: "levels",
        },
      })}
      open
      title="Editar plan de comisiones"
      submitLabel="Guardar"
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        Rige para lo que se cobre desde que guardas. Lo ya cobrado no cambia.
      </p>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <form.AppField name="firstPayment">
          {(field) => (
            <field.TextField id="plan-first" label="Primer pago para quien vende (%)" inputMode="decimal" />
          )}
        </form.AppField>
        <form.AppField name="monthly">
          {(field) => (
            <field.TextField id="plan-monthly" label="Cada mes para quien vende (%)" inputMode="decimal" />
          )}
        </form.AppField>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <form.AppField name="share">
          {(field) => (
            <field.TextField
              id="plan-share"
              label="Cada nivel de arriba gana (% de lo del de abajo)"
              inputMode="decimal"
            />
          )}
        </form.AppField>
        <form.AppField name="levels">
          {(field) => (
            <field.TextField id="plan-levels" label="Niveles de arriba que cobran" inputMode="numeric" maxLength={2} />
          )}
        </form.AppField>
      </div>
      {preview ? (
        <p className="rounded-lg bg-muted p-3 text-sm" aria-live="polite">
          De cada USD 100 al mes: {preview}
        </p>
      ) : null}
    </FormDrawer>
  )
}

interface PlanBody {
  firstPaymentBps: number
  monthlyBps: number
  uplineShareBps: number
  uplineLevels: number
}

const optionalCount = z
  .string()
  .trim()
  .refine((value) => value === "" || (/^\d{1,6}$/.test(value) && Number(value) > 0), "Escribe un número entero mayor que 0, o déjalo vacío")

const levelSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Escribe el nombre del nivel")
    .max(80, "Escribe el nombre en 80 caracteres como mucho"),
  gift: z
    .string()
    .trim()
    .min(1, "Escribe el premio")
    .max(200, "Escribe el premio en 200 caracteres como mucho"),
  billing: z
    .string()
    .trim()
    .min(1, "Escribe la facturación")
    .regex(/^\d+([.,]\d{1,2})?$/, "Escribe el monto en USD, como 1500 o 1500,50"),
  clients: optionalCount,
  partners: optionalCount,
})

function LevelDrawer({
  level,
  onClose,
  onSaved,
}: {
  level?: RewardLevel
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: {
      name: string
      gift: string
      minBillingCents: number
      minClients: number | null
      minPartners: number | null
    }) =>
      api(level ? `/api/admin/billing/reward-levels/${level.id}` : "/api/admin/billing/reward-levels", {
        method: level ? "PUT" : "POST",
        body: JSON.stringify(body),
      }),
  })
  const form = useAppForm({
    defaultValues: {
      name: level?.name ?? "",
      gift: level?.gift ?? "",
      billing: level ? String(level.minBillingCents / 100) : "",
      clients: level?.minClients != null ? String(level.minClients) : "",
      partners: level?.minPartners != null ? String(level.minPartners) : "",
    },
    validators: { onSubmit: levelSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        name: value.name.trim(),
        gift: value.gift.trim(),
        minBillingCents: Math.round(Number(value.billing.trim().replace(",", ".")) * 100),
        minClients: value.clients.trim() ? Number(value.clients.trim()) : null,
        minPartners: value.partners.trim() ? Number(value.partners.trim()) : null,
      })
      onSaved()
      onClose()
    },
  })

  return (
    <FormDrawer
      {...useFormSurface(form, {
        fieldMap: { minBillingCents: "billing", minClients: "clients", minPartners: "partners" },
      })}
      open
      title={level ? "Editar nivel" : "Agregar nivel"}
      submitLabel="Guardar"
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        Facturación: lo cobrado en un mes, sin impuestos, de sus clientes y los de su gente. El
        nivel no se pierde.
      </p>
      <form.AppField name="name">
        {(field) => <field.TextField id="level-name" label="Nombre" maxLength={80} />}
      </form.AppField>
      <form.AppField name="gift">
        {(field) => <field.TextField id="level-gift" label="Premio" maxLength={200} />}
      </form.AppField>
      <form.AppField name="billing">
        {(field) => <field.TextField id="level-billing" label="Facturación al mes (USD)" inputMode="decimal" />}
      </form.AppField>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <form.AppField name="clients">
          {(field) => (
            <field.TextField id="level-clients" label="Clientes (vacío si no se pide)" inputMode="numeric" />
          )}
        </form.AppField>
        <form.AppField name="partners">
          {(field) => (
            <field.TextField
              id="level-partners"
              label="Partners traídos (vacío si no se pide)"
              inputMode="numeric"
            />
          )}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}
