import { Badge, Button, Collapsible, CollapsibleContent, CollapsibleTrigger } from "@odentia/ui"
import {
  AgentMark,
  AgentSurface,
  EmptyState,
  ErrorState,
  KpiCard,
  LoadingState,
  ViewTabs,
} from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { BarChart3, ChevronDown } from "lucide-react"
import { useState } from "react"
import { api } from "./lib/api"
import { CHANNELS, when } from "./lib/orders"
import { type ArgosBoard, type StoreReport, usd } from "./lib/sofi"
import { money } from "./lib/store"
import { toUrl } from "./lib/url-params"
import { Row } from "./order/parts"
import type { PromotionProfitData } from "./promotion-profit"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * «Reportes» (lienzo B, tablero 13): cómo va la tienda y lo que hizo Argos; lo que le toca al
 * equipo está en Inicio («Te toca»). Solo Dueño y Administrador. Cada cifra sale de un cálculo fijo del servidor sobre los pedidos, los
 * pagos, el kardex y las conversaciones; los pedidos de prueba no cuentan. «Cambios y
 * devoluciones» dice, de lo entregado en el periodo, cuánto se pidió cambiar o devolver y por qué
 * vuelve cada producto (tablero 10 de Pedidos); lo
 * que gestorIA propone de la horma se decide en Configuración › Sofi › «Lo que aprendió».
 */

type Period = StoreReport["period"]
const PERIODS: { value: Period; label: string }[] = [
  { value: "month", label: "Este mes" },
  { value: "week", label: "Esta semana" },
  { value: "today", label: "Hoy" },
]
/** El periodo dentro de una frase: «De lo que entregaste este mes…». */
const PERIOD_WORDS: Record<Period, string> = {
  month: "este mes",
  week: "esta semana",
  today: "hoy",
}

/** Reportes lo ven el Dueño y el Administrador: a Ventas se le dice que no le toca, no es un error. */
export function ReportsPage() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  if (!store.permissions.includes("reports.view"))
    return (
      <>
        <StoreHeader title="Reportes" />
        <EmptyState
          icon={BarChart3}
          title="Reportes lo ven el Dueño y el Administrador"
          description="Lo que tú atiendes está en Pedidos y en Clientes."
          actionLabel="Ir a Pedidos"
          onAction={() => void navigate({ to: "/s/$id/orders", params: { id: store.id } })}
        />
      </>
    )
  return <ReportsView />
}

function ReportsView() {
  const { store } = useStoreContext()
  const [period, setPeriod] = useState<Period>("month")
  // Los periodos los cuenta el servidor con la hora de la tienda.
  const report = useQuery({
    queryKey: ["reportes", store.id, period],
    queryFn: () =>
      api<StoreReport>(`/api/stores/${store.id}/reports?period=${toUrl("period", period)}`),
  })
  const m = (cents: number) => money(cents, store.currency)
  const r = report.data
  return (
    <>
      <StoreHeader title="Reportes" subtitle="Cómo va la tienda." />
      <Argos />
      <ViewTabs
        label="Qué periodo ver"
        value={period}
        onValueChange={setPeriod}
        options={PERIODS}
      />
      {report.isPending ? <LoadingState message="Cargando el reporte…" /> : null}
      {report.isError ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : null}
      {r ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard
              title="Vendido y cobrado"
              value={m(r.sold.cents)}
              description={[
                r.sold.orders
                  ? `${r.sold.orders} ${r.sold.orders === 1 ? "pedido" : "pedidos"} · ticket ${m(r.sold.ticketCents)}`
                  : "Sin pagos confirmados",
                r.sold.refundedCents > 0 ? `ya resta ${m(r.sold.refundedCents)} devueltos` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <KpiCard
              title="Falta cobrar"
              value={m(r.pending.due.cents)}
              description={[
                `${r.pending.due.orders} ${r.pending.due.orders === 1 ? "pedido" : "pedidos"}`,
                r.pending.toConfirm.cents > 0
                  ? `aparte, ${m(r.pending.toConfirm.cents)} por confirmar`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <KpiCard
              title="Compraron"
              value={
                r.conversations.total
                  ? `${Math.round((r.conversations.bought / r.conversations.total) * 100)} %`
                  : "—"
              }
              description={`${r.conversations.bought} de ${r.conversations.total} conversaciones`}
            />
            <KpiCard
              title="Volvieron a comprar"
              value={r.returning}
              description="Clientes con 2 o más pedidos"
            />
          </div>
          {r.tax ? <Taxes tax={r.tax} money={m} /> : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <Table
              title="De dónde vienen las ventas"
              head={["Canal", "Pedidos", "Vendido"]}
              rows={r.channels.map((c) => [
                CHANNELS[c.channel].replace(/ \(.*\)$/, ""),
                String(c.orders),
                m(c.cents),
              ])}
              empty="Sin pedidos en este periodo"
            />
            <Table
              title="Lo más vendido y lo que se acaba"
              head={["Producto", "Vendidas", "Stock"]}
              rows={r.products.map((p) => [
                p.name,
                String(p.sold),
                p.stock === 0
                  ? "0 · agotado"
                  : p.daysLeft !== null && p.daysLeft < 60
                    ? `${p.stock} · alcanza ~${p.daysLeft < 14 ? `${p.daysLeft} días` : `${Math.round(p.daysLeft / 7)} semanas`}`
                    : String(p.stock),
              ])}
              empty="Sin productos"
            />
          </div>
          <Returns report={r.returns} period={period} />
          <PromotionsReport />
          <section aria-labelledby="reporte-sofi" className="flex flex-col gap-3">
            <h2 id="reporte-sofi" className="flex items-center gap-2 text-lg font-bold">
              <AgentMark size="sm" />
              Sofi
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <KpiCard
                title="Atendió"
                value={r.agent.conversations}
                description={`${r.agent.conversations === 1 ? "Conversación" : "Conversaciones"}; pasó ${r.agent.passedToPerson} a una persona`}
              />
              <KpiCard
                title="Pedidos que armó"
                value={m(r.agent.cents)}
                description={`${r.agent.orders} ${r.agent.orders === 1 ? "pedido" : "pedidos"} sin anular${r.agent.returnedCents > 0 ? `; volvieron ${m(r.agent.returnedCents)} en cambios y devoluciones` : ""}`}
              />
              <KpiCard
                title="Margen que usó"
                value={m(r.agent.marginUsedCents)}
                description={`De ${m(r.agent.marginCents)} que tenía hasta tus mínimos`}
              />
              <KpiCard
                title="Costo por conversación"
                value={usd(r.agent.costPerConversationMicros)}
                description={`${usd(r.agent.costMicros)} en el periodo`}
              />
            </div>
          </section>
        </>
      ) : null}
    </>
  )
}

/**
 * Cambios y devoluciones del periodo: de lo entregado, cuánto se pidió cambiar o devolver (la tasa,
 * del servidor), por qué vuelve y cada producto con sus motivos.
 */
function Returns({ report, period }: { report: StoreReport["returns"]; period: Period }) {
  const { store } = useStoreContext()
  const top = report.motives[0]
  return (
    <section aria-labelledby="reporte-vueltas" className="flex flex-col gap-3">
      <h2 id="reporte-vueltas" className="text-lg font-bold">
        Cambios y devoluciones
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          title="Tasa de cambios y devoluciones"
          value={report.percent === null ? "—" : `${report.percent} %`}
          description={`${report.returned} de ${report.delivered} ${report.delivered === 1 ? "unidad entregada" : "unidades entregadas"}`}
        />
        <KpiCard
          title="Por qué vuelve más"
          value={top ? top.name : "—"}
          description={
            top
              ? `${top.units} de ${report.returned} ${report.returned === 1 ? "unidad" : "unidades"}`
              : "Nada volvió en este periodo"
          }
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {report.percent === null
          ? `No entregaste nada ${PERIOD_WORDS[period]}: todavía no hay tasa.`
          : `De lo que entregaste ${PERIOD_WORDS[period]}, ${report.percent} % pidió cambio o devolución.`}{" "}
        Cuenta lo que pidieron hasta hoy, sin lo de prueba ni lo que no se hizo.
      </p>
      <section className="elevated overflow-hidden rounded-xl border bg-card">
        <h3 className="border-b px-4 py-3 font-bold">Lo que vuelve, por producto</h3>
        {report.products.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted-foreground">Nada volvió en este periodo</p>
        ) : (
          <ul className="divide-y">
            {report.products.map((p) => (
              <li key={p.productId} className="flex flex-col gap-1 px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="font-medium">{p.name}</span>
                  <span className="text-sm tabular-nums">
                    {p.percent === null
                      ? `volvieron ${p.returned}`
                      : `volvieron ${p.returned} de ${p.delivered} · ${p.percent} %`}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {p.motives.map((m) => `${m.name}: ${m.units}`).join(" · ")}
                </p>
                {p.fit?.state === "approved" ? (
                  <p className="text-sm">Sofi ya dice al ofrecerlo: «{p.fit.words}».</p>
                ) : p.fit?.state === "propuesta" ? (
                  <p className="text-sm">
                    gestorIA propone que Sofi diga cómo calza.{" "}
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      to="/s/$id/sofi"
                      params={{ id: store.id }}
                      search={{ part: "learned" }}
                    >
                      Revisarlo en «Lo que aprendió»
                    </Link>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  )
}

/**
 * «Promociones» (lienzo «Crear productos y promociones», tableros 05 y 10): cada promoción con lo
 * vendido de sus pedidos pagados y, para quien ve los costos (`costs.view`), «Dejaste de cobrar» y
 * «Te quedó». Las cuentas son del servidor (`promotion-report.ts`).
 */
function PromotionsReport() {
  const { store } = useStoreContext()
  const seesCosts = store.permissions.includes("costs.view")
  const list = useQuery({
    queryKey: ["promotion-profits", store.id],
    queryFn: () =>
      api<{ promotions: PromotionProfitData[] }>(`/api/stores/${store.id}/promotions/profit`),
  })
  const m = (cents: number) => money(cents, store.currency)
  const promotions = list.data?.promotions ?? []
  return (
    <section aria-labelledby="reporte-promociones" className="flex flex-col gap-3">
      <h2 id="reporte-promociones" className="text-lg font-bold">
        Promociones
      </h2>
      {list.isPending ? <LoadingState message="Cargando las promociones…" /> : null}
      {list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : null}
      {list.data ? (
        <section className="elevated overflow-hidden rounded-xl border bg-card">
          {promotions.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">Todavía no hay promociones.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface-muted text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-left font-semibold">
                      Promoción
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-semibold">
                      Pedidos
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-semibold">
                      Vendido
                    </th>
                    {seesCosts ? (
                      <>
                        <th scope="col" className="px-4 py-2 text-right font-semibold">
                          Dejaste de cobrar
                        </th>
                        <th scope="col" className="px-4 py-2 text-right font-semibold">
                          Te quedó
                        </th>
                        <th scope="col" className="px-4 py-2 text-right font-semibold">
                          Antes, sin promo
                        </th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {promotions.map((p) => {
                    const missing = p.costs?.missingCost.products ?? []
                    const kept = p.costs?.keptCents ?? null
                    const before = p.costs?.previousWeek.keptCents ?? null
                    const difference = p.costs?.previousWeek.differenceCents ?? null
                    return (
                      <tr key={p.promotionId}>
                        <td className="px-4 py-2 font-bold">{p.name}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{p.sold.orders}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{m(p.sold.cents)}</td>
                        {seesCosts && p.costs ? (
                          <>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {m(p.leftUncollectedCents)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {kept === null ? (
                                <>
                                  <span className="text-muted-foreground">
                                    {p.sold.orders === 0 ? "—" : "Sin costo: no se sabe"}
                                  </span>
                                  {p.sold.orders > 0 && missing.length > 0 ? (
                                    <Link
                                      to="/s/$storeId/catalog/$productId"
                                      params={{
                                        storeId: store.id,
                                        productId: missing[0].productId,
                                      }}
                                      className="block text-xs text-primary hover:underline"
                                    >
                                      Ponerlo ›
                                    </Link>
                                  ) : null}
                                </>
                              ) : kept < 0 ? (
                                <span className="font-semibold text-destructive">−{m(-kept)}</span>
                              ) : (
                                <span className="font-semibold text-success">{m(kept)}</span>
                              )}
                              {missing.length > 0 && kept !== null ? (
                                <span className="block text-xs text-muted-foreground">
                                  sin contar {missing.map((one) => one.name).join(", ")}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {before === null ? (
                                "—"
                              ) : (
                                <>
                                  {m(before)}
                                  {difference !== null ? (
                                    <span
                                      className={`block text-xs ${difference >= 0 ? "text-success" : "text-destructive"}`}
                                    >
                                      {difference >= 0 ? "+" : "−"}
                                      {m(Math.abs(difference))}
                                    </span>
                                  ) : null}
                                </>
                              )}
                            </td>
                          </>
                        ) : null}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="border-t px-4 py-3 text-xs text-muted-foreground">
            Solo pedidos pagados.{" "}
            {seesCosts
              ? "«Te quedó» es lo vendido menos lo que costaron esos productos, el anuncio y el envío que cubriste; todavía sin la comisión del cobro. «Antes, sin promo» es la semana anterior con los mismos productos a su precio de siempre. El costo y lo que quedó solo los ven el Dueño y el Administrador."
              : "El costo y lo que quedó solo los ven quienes pueden ver los costos."}
          </p>
        </section>
      ) : null}
    </section>
  )
}

function Table({
  title,
  head,
  rows,
  empty,
}: {
  title: string
  head: string[]
  rows: string[][]
  empty: string
}) {
  return (
    <section className="elevated overflow-hidden rounded-xl border bg-card">
      <h2 className="border-b px-4 py-3 font-bold">{title}</h2>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="bg-surface-muted text-xs text-muted-foreground">
            <tr>
              {head.map((h, i) => (
                <th
                  key={h}
                  scope="col"
                  className={`px-4 py-2 font-semibold ${i ? "text-right" : "text-left"}`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((row) => (
              <tr key={row.join("|")}>
                {row.map((cell, i) => (
                  <td key={head[i]} className={`px-4 py-2 ${i ? "text-right tabular-nums" : ""}`}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------------------ Argos */

function Argos() {
  const { store } = useStoreContext()
  const board = useQuery({
    queryKey: ["argos", store.id],
    queryFn: () => api<ArgosBoard>(`/api/stores/${store.id}/argos`),
    refetchInterval: 60_000,
  })
  const b = board.data
  const m = (cents: number) => money(cents, store.currency)
  return (
    <AgentSurface aria-labelledby="argos" className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <AgentMark />
        <div className="flex flex-col gap-0.5">
          <h2 id="argos" className="text-lg font-bold">
            Argos · lo que hizo
          </h2>
          <p className="text-sm text-muted-foreground">
            Lo de rutina se lo encarga a Sofi sin preguntar. Lo delicado te lo trae a{" "}
            <Link className="underline" to="/s/$id" params={{ id: store.id }}>
              Inicio
            </Link>
            , en «Te toca».
          </p>
        </div>
      </div>
      {board.isError ? (
        <ErrorState error={board.error} onRetry={() => void board.refetch()} />
      ) : null}
      {b ? (
        <>
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Hecho esta semana</h3>
            {b.done.length === 0 ? (
              <p className="text-sm text-muted-foreground">Todavía no le encargó nada a Sofi.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {b.done.map((group) => (
                  <li key={group.kind} className="rounded-lg border bg-card px-3 py-2.5">
                    <Collapsible>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{group.title}</span>
                        <CollapsibleTrigger
                          render={<Button size="sm" variant="ghost" />}
                          className="group"
                        >
                          Ver lo que escribió Sofi
                          <ChevronDown
                            aria-hidden
                            className="transition-transform group-data-[panel-open]:rotate-180"
                          />
                        </CollapsibleTrigger>
                      </div>
                      <CollapsibleContent>
                        <ul className="mt-2 flex flex-col gap-2">
                          {group.messages.map((msg) => (
                            <li
                              key={`${msg.at}-${msg.customer}`}
                              className="flex flex-col gap-1 text-sm"
                            >
                              <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                {msg.customer ?? "Un cliente"} · {when(msg.at)}
                                <Badge variant="outline">Sin enviar</Badge>
                                {msg.needsTemplate ? (
                                  <Badge variant="outline">Saldrá con plantilla aprobada</Badge>
                                ) : null}
                              </span>
                              <span>{msg.text}</span>
                            </li>
                          ))}
                        </ul>
                        <p className="mt-2 text-xs text-muted-foreground">
                          Se enviarán cuando conectes WhatsApp.
                        </p>
                      </CollapsibleContent>
                    </Collapsible>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-sm">
            <span className="font-semibold">Resumen de la semana: </span>
            {m(b.week.collectedCents)} cobrados
            {b.week.changePercent !== null
              ? `, ${Math.abs(b.week.changePercent)} % ${b.week.changePercent >= 0 ? "más" : "menos"} que la anterior`
              : ""}
            . Sofi atendió {b.week.conversations}{" "}
            {b.week.conversations === 1 ? "conversación" : "conversaciones"} y pasó{" "}
            {b.week.passedToPerson} a una persona.
          </p>
        </>
      ) : null}
    </AgentSurface>
  )
}

/**
 * El IGV de «Vendido y cobrado» (Datos de la tienda): lo de los pedidos que lo separan, según el
 * régimen que tenía la tienda cuando nació cada uno. Si el periodo mezcla, lo dice.
 */
function Taxes({
  tax,
  money,
}: {
  tax: NonNullable<StoreReport["tax"]>
  money: (cents: number) => string
}) {
  return (
    <section
      aria-labelledby="tax-report"
      className="elevated flex max-w-xl flex-col gap-2 rounded-xl border bg-card p-4"
    >
      <h2 id="tax-report" className="font-bold">
        IGV de lo vendido y cobrado
      </h2>
      <Row label="Sin IGV">{money(tax.baseCents)}</Row>
      <Row label={`IGV (${tax.percent} %)`}>{money(tax.taxCents)}</Row>
      <Row label="Con IGV" strong>
        {money(tax.baseCents + tax.taxCents)}
      </Row>
      {tax.untaxedCents !== 0 ? (
        <p className="text-sm text-muted-foreground">
          Aparte, {money(tax.untaxedCents)} de pedidos en los que no se separa el IGV: se anotaron
          sin RUC, en Nuevo RUS o antes de que pusieras tu régimen.
        </p>
      ) : null}
    </section>
  )
}
