import { Badge } from "@odentia/ui"
import { ErrorState, LoadingState } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { api } from "./lib/api"
import { unitWord } from "./lib/promotions"
import { money } from "./lib/store"
import { Row } from "./order/parts"
import { useStoreContext } from "./stores"

/**
 * Lo que dejó una promoción («Te quedó», lienzo «Crear productos y promociones», tablero 05;
 * decisiones D25 a D27): lo vendido de los pedidos pagados menos lo que costaron esos productos, el
 * anuncio y el envío que cubrió la tienda, con «Dejaste de cobrar» y la semana anterior. Todas las
 * cuentas son del servidor (`promotion-report.ts`); aquí solo se muestran. Quien no tiene
 * `reports.view` no ve nada; quien no tiene `costs.view` ve lo vendido, sin costos ni lo que quedó:
 * la API no se los devuelve.
 */

export interface ProfitProduct {
  productId: string
  name: string
  units: number
  soldCents: number
  costCents?: number | null
  keptCents?: number | null
  keptPerUnitCents?: number | null
  missingCost?: boolean
}

export interface PromotionProfitData {
  promotionId: string
  name: string
  startsAt: string
  endsAt: string
  endedAt: string | null
  sold: { orders: number; units: number; cents: number }
  leftUncollectedCents: number
  returned: { orders: number; units: number; cents: number }
  products: ProfitProduct[]
  costs: {
    costCents: number
    costOfToday: { lines: number; units: number }
    missingCost: { products: { productId: string; name: string }[]; units: number }
    adSpend: { cents: number; otherCurrencies: string[]; currency: string }
    coveredShippingCents: number
    collectionFeeCents: number | null
    keptCents: number | null
    previousWeek: {
      from: string
      to: string
      hours: number
      units: number
      soldCents: number
      keptCents: number | null
      differenceCents: number | null
    }
  } | null
}

const DAY_FORMAT = (timeZone: string) =>
  new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "short", timeZone })

/** «23 al 29 nov»: la semana anterior, con la hora de la tienda. */
function weekWords(from: string, to: string, timeZone: string) {
  const format = DAY_FORMAT(timeZone)
  const last = new Date(Date.parse(to) - 1)
  const start = format.formatToParts(new Date(from))
  const end = format.formatToParts(last)
  const part = (parts: Intl.DateTimeFormatPart[], type: string) =>
    parts.find((p) => p.type === type)?.value ?? ""
  const sameMonth = part(start, "month") === part(end, "month")
  return `${part(start, "day")}${sameMonth ? "" : ` ${part(start, "month")}`} al ${part(end, "day")} ${part(end, "month")}`
}

/** El periodo con que se compara: «la hora antes», «las 3 horas antes», «los 7 días antes». */
function beforeWords(hours: number) {
  if (hours <= 48) return hours === 1 ? "la hora antes" : `las ${hours} horas antes`
  return `los ${Math.round(hours / 24)} días antes`
}

function Card({
  title,
  aside,
  children,
}: {
  title: string
  aside?: string
  children: React.ReactNode
}) {
  return (
    <section className="elevated overflow-hidden rounded-xl border bg-card">
      <header className="flex items-baseline justify-between gap-3 border-b px-4 py-3">
        <h2 className="font-bold">{title}</h2>
        {aside ? <span className="text-sm text-muted-foreground">{aside}</span> : null}
      </header>
      <div className="flex flex-col gap-3 p-4">{children}</div>
    </section>
  )
}

/** Qué costó cada unidad cuando todas costaron lo mismo: «17 × S/ 68 y 3 × S/ 98». */
function costWords(products: ProfitProduct[], m: (cents: number) => string) {
  const parts: string[] = []
  for (const p of products) {
    if (p.costCents == null || p.units === 0 || p.costCents % p.units !== 0) return null
    parts.push(`${p.units} × ${m(p.costCents / p.units)}`)
  }
  return parts.length ? parts.join(" y ") : null
}

const negative = (cents: number, m: (cents: number) => string) =>
  cents === 0 ? m(0) : `−${m(cents)}`

export function PromotionProfit({
  promotionId,
  industry = null,
}: {
  promotionId: string
  industry?: string | null
}) {
  const { store } = useStoreContext()
  const sees = store.permissions.includes("reports.view")
  const seesCosts = store.permissions.includes("costs.view")
  const profit = useQuery({
    queryKey: ["promotion-profit", store.id, promotionId],
    queryFn: () =>
      api<{ promotion: PromotionProfitData }>(
        `/api/stores/${store.id}/promotions/${promotionId}/profit`,
      ),
    enabled: sees,
  })
  if (!sees) return null
  if (profit.isPending) return <LoadingState message="Calculando lo que te quedó…" />
  if (profit.isError)
    return <ErrorState error={profit.error} onRetry={() => void profit.refetch()} />
  const p = profit.data.promotion
  const costs = seesCosts ? p.costs : null
  const m = (cents: number) => money(cents, store.currency)
  const units = (count: number) => `${count} ${unitWord(industry, count !== 1)}`
  const before = beforeWords(costs?.previousWeek.hours ?? 168)
  const orders = (count: number) => `${count} ${count === 1 ? "pedido" : "pedidos"}`
  const percent =
    costs?.keptCents != null && p.sold.cents > 0
      ? Math.round((costs.keptCents * 100) / p.sold.cents)
      : null
  const withoutCost = costs?.missingCost.products ?? []
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex flex-col gap-4">
        <Card title={costs ? "Te quedó" : "Lo que vendió"} aside="Solo pedidos pagados">
          {costs ? (
            costs.keptCents !== null ? (
              <p className="flex flex-wrap items-baseline gap-x-3">
                <span
                  className={`text-4xl font-bold tabular-nums ${costs.keptCents < 0 ? "text-destructive" : "text-success"}`}
                >
                  {costs.keptCents < 0 ? `−${m(-costs.keptCents)}` : m(costs.keptCents)}
                </span>
                <span className="text-sm text-muted-foreground">
                  de {m(p.sold.cents)} vendidos{percent !== null ? ` · ${percent} %` : ""}
                </span>
              </p>
            ) : (
              <p className="text-lg font-bold">
                {p.sold.orders === 0
                  ? "Todavía no hay ventas pagadas"
                  : "Sin costo: no se sabe lo que te quedó"}
              </p>
            )
          ) : (
            <p className="text-4xl font-bold tabular-nums">{m(p.sold.cents)}</p>
          )}
          {withoutCost.length > 0 ? (
            <p className="text-sm">
              Sin costo en {withoutCost.length}{" "}
              {withoutCost.length === 1 ? "producto" : "productos"}:{" "}
              {withoutCost.map((one, i) => (
                <span key={one.productId}>
                  {i ? ", " : ""}
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to="/s/$id/catalog/$productId"
                    params={{ id: store.id, productId: one.productId }}
                  >
                    {one.name}
                  </Link>
                </span>
              ))}
              . Lo que quedó se calcula con los que sí tienen costo; no se inventa ninguno.
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            <Row label={`Vendiste ${units(p.sold.units)} en ${orders(p.sold.orders)} pagados`} strong>
              {m(p.sold.cents)}
            </Row>
            {costs ? (
              <>
                <Row
                  label={
                    <>
                      Lo que te costaron esos productos
                      {costWords(p.products, m) ? (
                        <span className="ml-2 text-xs">{costWords(p.products, m)}</span>
                      ) : null}
                    </>
                  }
                >
                  {negative(costs.costCents, m)}
                </Row>
                <Row
                  label={
                    <>
                      El anuncio en Meta
                      <span className="ml-2 text-xs">
                        {costs.adSpend.otherCurrencies.length > 0
                          ? `Meta lo dio en ${costs.adSpend.otherCurrencies.join(", ")}: no se resta`
                          : "lo da Meta"}
                      </span>
                    </>
                  }
                >
                  {negative(costs.adSpend.cents, m)}
                </Row>
                <Row
                  label={
                    <>
                      Envío que cubriste (tarifa)
                      <span className="ml-2 text-xs">
                        {costs.coveredShippingCents > 0
                          ? "lo que pagaste por los envíos gratis"
                          : "esta promoción no lo da"}
                      </span>
                    </>
                  }
                >
                  {negative(costs.coveredShippingCents, m)}
                </Row>
                <Row
                  label={
                    <>
                      Comisión del cobro{" "}
                      <Badge variant="outline" className="ml-1">
                        Por confirmar
                      </Badge>
                    </>
                  }
                >
                  gestorIA todavía no la guarda
                </Row>
                <div className="border-t pt-2">
                  <Row label="Te quedó" strong>
                    {costs.keptCents === null ? "Sin costo" : m(costs.keptCents)}
                  </Row>
                </div>
                {costs.costOfToday.lines > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {costs.costOfToday.lines === 1
                      ? "Un pedido es de antes de que se guardara el costo"
                      : `${costs.costOfToday.lines} pedidos son de antes de que se guardara el costo`}
                    : para ellos se usó el costo de hoy.
                  </p>
                ) : null}
              </>
            ) : null}
            {p.returned.orders > 0 || p.returned.cents > 0 ? (
              <p className="text-xs text-muted-foreground">
                Aparte, devuelto: {m(p.returned.cents)}
                {p.returned.units > 0 ? ` en ${units(p.returned.units)}` : ""}. Ya está restado de
                lo vendido.
              </p>
            ) : null}
          </div>
        </Card>
        {p.products.length > 0 ? (
          <Card title="Por producto">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-2 py-2 text-left font-semibold">
                      Producto
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      {unitWord(industry, true).replace(/^./, (c) => c.toUpperCase())}
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      Vendido
                    </th>
                    {costs ? (
                      <>
                        <th scope="col" className="px-2 py-2 text-right font-semibold">
                          Costo
                        </th>
                        <th scope="col" className="px-2 py-2 text-right font-semibold">
                          Te quedó
                        </th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {p.products.map((row) => (
                    <tr key={row.productId}>
                      <td className="px-2 py-2 align-top">
                        <span className="font-semibold">{row.name}</span>
                        {costs && row.keptPerUnitCents != null ? (
                          <span
                            className={`block text-xs ${row.keptPerUnitCents < 0 ? "text-destructive" : "text-muted-foreground"}`}
                          >
                            {row.keptPerUnitCents < 0
                              ? `−${m(-row.keptPerUnitCents)} por ${unitWord(industry, false)}: bajo el costo`
                              : `${m(row.keptPerUnitCents)} por ${unitWord(industry, false)}`}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums align-top">{row.units}</td>
                      <td className="px-2 py-2 text-right tabular-nums align-top">
                        {m(row.soldCents)}
                      </td>
                      {costs ? (
                        <>
                          <td className="px-2 py-2 text-right tabular-nums align-top">
                            {row.costCents == null ? "Sin costo" : m(row.costCents)}
                          </td>
                          <td
                            className={`px-2 py-2 text-right font-semibold tabular-nums align-top ${row.keptCents != null && row.keptCents < 0 ? "text-destructive" : ""}`}
                          >
                            {row.keptCents == null
                              ? "—"
                              : row.keptCents < 0
                                ? `−${m(-row.keptCents)}`
                                : m(row.keptCents)}
                          </td>
                        </>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {costs ? (
              <p className="text-xs text-muted-foreground">
                El anuncio y el envío se restan del total, no de cada producto.
              </p>
            ) : null}
          </Card>
        ) : null}
      </div>
      <div className="flex flex-col gap-4">
        {costs ? (
          <Card title={`Frente a ${before}`}>
            <Row
              label={`Sin promoción, ${before}${costs.previousWeek.hours > 24 ? ` (${weekWords(costs.previousWeek.from, costs.previousWeek.to, store.timeZone)})` : ""}`}
            >
              {costs.previousWeek.keptCents === null
                ? "Sin ventas con costo"
                : `${units(costs.previousWeek.units)} · ${m(costs.previousWeek.keptCents)}`}
            </Row>
            <Row label="Con la promoción">
              {costs.keptCents === null ? "—" : `${units(p.sold.units)} · ${m(costs.keptCents)}`}
            </Row>
            {costs.previousWeek.differenceCents !== null ? (
              <p
                className={`rounded-lg px-3 py-2 text-sm font-medium ${costs.previousWeek.differenceCents >= 0 ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}
              >
                {costs.previousWeek.differenceCents === 0
                  ? `Te quedó lo mismo que ${before}`
                  : `Te quedaron ${m(Math.abs(costs.previousWeek.differenceCents))} ${costs.previousWeek.differenceCents > 0 ? "más" : "menos"} que ${before}`}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              La misma cuenta, con los mismos productos. No dice que la promoción sea la única
              causa: también cuentan la quincena, el clima o un anuncio.
            </p>
          </Card>
        ) : null}
        <Card title="Dejaste de cobrar">
          <p className="text-2xl font-bold tabular-nums">{m(p.leftUncollectedCents)}</p>
          <p className="text-sm text-muted-foreground">
            La diferencia con el precio de siempre en {units(p.sold.units)}. Ya está dentro de lo
            vendido: no se resta otra vez.
          </p>
        </Card>
      </div>
    </div>
  )
}
