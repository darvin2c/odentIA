import { Badge, cn, Skeleton } from "@shared/ui"
import { ErrorState, SkeletonRegion } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronRight } from "lucide-react"
import type { ReactNode } from "react"
import { api } from "./lib/api"
import {
  CUSTOMER_KEY,
  type CustomerDetail,
  channelsText,
  plural,
  SEGMENTS,
  sinceText,
} from "./lib/customers"
import { stateName } from "./lib/orders"
import { money } from "./lib/store"
import { useOrderDrawer } from "./order/drawer"
import { useStoreContext } from "./stores"

/**
 * Todo el contexto de la clienta al lado del chat, como la persona en la Bandeja de las clínicas:
 * quién es, lo que se sabe de ella, lo que compra y lo que debe, sin salir de la conversación. Lee
 * la misma ficha que Clientes (`customerDetail`): una sola verdad.
 */
export function CustomerContext({ customerId, ids }: { customerId: string; ids: string }) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const detail = useQuery({
    queryKey: CUSTOMER_KEY(store.id, customerId),
    queryFn: async () =>
      (await api<{ customer: CustomerDetail }>(`/api/stores/${store.id}/customers/${customerId}`))
        .customer,
  })
  if (detail.isPending)
    return (
      <SkeletonRegion message="Trayendo su ficha…" className="flex flex-col gap-3">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-24 w-full" />
      </SkeletonRegion>
    )
  if (detail.isError)
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  const c = detail.data
  const computed = c.computed ?? null
  const segment = computed ? SEGMENTS[computed.segment] : null
  const contact = [channelsText(c.channels), ...c.phones, c.addresses[0]?.zone, sinceText(c.since)]
    .filter(Boolean)
    .join(" · ")
  const measure = computed?.measures[0]?.[0]
  const likes = computed?.categories
    .slice(0, 2)
    .map(([name]) => name)
    .join(" y ")
  const wanted = computed?.wanted.slice(0, 2) ?? []
  const notes = [c.note, ...c.members.map((m) => m.note)].filter(Boolean)
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1.5">
        {segment ? (
          <Badge
            variant="outline"
            className={cn("w-fit gap-1.5 border-transparent", segment.className)}
            title={computed?.why}
          >
            <span aria-hidden className="size-1.5 rounded-full bg-current" />
            {segment.label}
          </Badge>
        ) : null}
        {c.whoLine && c.purchases ? <p className="text-pretty">{c.whoLine}</p> : null}
        <p className="text-xs text-muted-foreground">{contact}</p>
      </div>

      <dl className="grid grid-cols-2 gap-2">
        {/* Sus pedidos, también los por pagar; su grupo cuenta solo los pagados. */}
        <Figure label="Pedidos">
          {c.purchases ? plural(c.purchases, "pedido", "pedidos") : "Ninguno"}
        </Figure>
        <Figure label="Debe" tone={c.dueCents > 0 ? "warning" : undefined}>
          {c.dueCents > 0
            ? `${money(c.dueCents, store.currency)}${c.dueOnDelivery ? " al entregar" : ""}`
            : "Nada"}
        </Figure>
        {measure ? <Figure label="Su medida">{measure}</Figure> : null}
        {likes ? <Figure label="Compra">{likes}</Figure> : null}
      </dl>

      {notes.length ? (
        <Block title="Lo que sabemos">
          {notes.map((note) => (
            <p key={note} className="whitespace-pre-line text-pretty">
              {note}
            </p>
          ))}
        </Block>
      ) : null}

      {wanted.length ? (
        <Block title="Quiso y no compró">
          <ul className="flex flex-col gap-1">
            {wanted.map((w) => (
              <li key={`${w.kind}-${w.at}`} className="text-pretty">
                {w.text}
              </li>
            ))}
          </ul>
        </Block>
      ) : null}

      {c.orders.length ? (
        <Block title="Sus últimos pedidos">
          <ul className="flex flex-col">
            {c.orders.slice(0, 3).map((order) => (
              <li key={order.id}>
                <button
                  type="button"
                  className="group flex min-h-11 w-full items-center justify-between gap-2 rounded-md py-1 text-left outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
                  onClick={() => drawer.open(order.id)}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {order.number} · {order.text}
                    </span>
                    <span className="block text-xs text-muted-foreground">{stateName(order)}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {money(order.totalCents, order.currency ?? store.currency)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Block>
      ) : null}

      {c.similar.length ? (
        <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
          Hay otra ficha que puede ser ella:{" "}
          <span className="font-medium text-foreground">
            {c.similar.map((s) => [s.name, s.phone].filter(Boolean).join(" · ")).join(", ")}
          </span>
          . En su ficha completa decides si las unes: así sus chats y compras quedan juntos.
        </p>
      ) : null}

      <Link
        to="/s/$id/customers/$customerId"
        params={{ id: store.id, customerId: c.id }}
        className="inline-flex min-h-11 items-center gap-1 self-start rounded-md font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
        aria-describedby={ids}
      >
        Ver su ficha completa
        <ChevronRight className="size-4" aria-hidden />
      </Link>
    </div>
  )
}

function Figure({
  label,
  children,
  tone,
}: {
  label: string
  children: ReactNode
  tone?: "warning"
}) {
  return (
    <div className="rounded-lg bg-muted/60 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("font-medium", tone === "warning" && "text-warning")}>{children}</dd>
    </div>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h4>
      {children}
    </section>
  )
}
