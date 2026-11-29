import { Button } from "@odentia/ui"
import { LoadingState } from "@odentia/ui-patterns"
import { Check } from "lucide-react"
import type { CourierPlata } from "./lib/api"
import { clockText, firstName, money } from "./lib/hoy"
import { Screen } from "./pantalla"

/**
 * «Mi plata hoy» (lienzo de Pedidos, tablero 08; ADR 0247): el efectivo que cobró en la puerta, pedido
 * por pedido, lo que le falta entregar a la tienda y lo que la tienda ya le recibió. Todas las cifras
 * las cuenta el servidor con las definiciones de Caja (el mismo «Recibí»): aquí solo se muestran, y
 * esta pantalla no recibe nada ni cambia cómo lo recibe la tienda.
 */
export function PlataScreen({
  plata,
  loading,
  onBack,
}: {
  plata: CourierPlata[]
  loading: boolean
  onBack: () => void
}) {
  // Con varias tiendas, la que hoy no tiene nada (ni cobrado ni por entregar) no ocupa lugar.
  const busy = plata.filter(
    (one) => one.collected.length > 0 || one.toHandOverCents > 0 || one.handovers.length > 0,
  )
  const shown = busy.length > 0 ? busy : plata.slice(0, 1)
  return (
    <Screen
      title="Mi plata hoy"
      onBack={onBack}
      footer={
        <Button className="h-12" onClick={onBack}>
          Listo
        </Button>
      }
    >
      {loading ? <LoadingState message="Contando tu plata" /> : null}
      {!loading && plata.length === 0 ? (
        <p className="rounded-xl bg-muted p-3 text-[15px]">
          Todavía no repartes para ninguna tienda.
        </p>
      ) : null}
      {shown.map((one) => (
        <StorePlata key={one.store.storeId} plata={one} named={plata.length > 1} />
      ))}
    </Screen>
  )
}

function StorePlata({ plata, named }: { plata: CourierPlata; named: boolean }) {
  const { currency } = plata.store
  const empty = plata.collected.length === 0 && plata.toHandOverCents === 0
  return (
    <section
      className="flex flex-col gap-3"
      aria-label={named ? `Mi plata en ${plata.store.name}` : "Mi plata hoy"}
    >
      {named ? (
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span
            className="size-3 rounded-full bg-primary"
            style={plata.store.color ? { background: plata.store.color } : undefined}
            aria-hidden
          />
          {plata.store.name}
        </span>
      ) : null}
      <div className="rounded-xl border bg-card p-4 text-center">
        <span className="text-sm text-muted-foreground">Te falta entregar a la tienda</span>
        <b className="block font-heading text-5xl tabular-nums">
          {money(plata.toHandOverCents, currency)}
        </b>
        {plata.toHandOverCents === 0 && !empty ? (
          <span className="mt-1 flex items-center justify-center gap-1 text-sm font-medium text-success">
            <Check className="size-4" aria-hidden />
            Ya entregaste todo
          </span>
        ) : null}
        {plata.earlierCents > 0 ? (
          <span className="mt-1 block text-sm text-muted-foreground">
            Incluye {money(plata.earlierCents, currency)} de otros días.
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <span className="flex items-baseline justify-between text-sm font-bold">
          Cobraste en efectivo hoy
          <span className="tabular-nums">{money(plata.collectedCents, currency)}</span>
        </span>
        {plata.collected.length === 0 ? (
          <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
            Hoy todavía no cobraste en efectivo.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {plata.collected.map((one) => (
              <li
                key={`${one.orderId}-${one.at}`}
                className="flex min-h-11 items-center gap-3 rounded-xl border bg-card p-3"
              >
                <span className="min-w-0 flex-1">
                  <b className="block text-[15px]">
                    {one.number} · {firstName(one.customerName)}
                  </b>
                  <span className="text-sm text-muted-foreground">
                    {clockText(one.at)} ·{" "}
                    {one.received ? "Ya lo recibió la tienda" : "Falta entregar a la tienda"}
                  </span>
                </span>
                <b className="tabular-nums">{money(one.cents, currency)}</b>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <span className="flex items-baseline justify-between text-sm font-bold">
          Ya entregaste hoy
          <span className="tabular-nums">{money(plata.receivedCents, currency)}</span>
        </span>
        {plata.handovers.length === 0 ? (
          <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
            La tienda todavía no te ha recibido nada hoy.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {plata.handovers.map((one) => (
              <li key={one.id} className="flex flex-col gap-0.5 rounded-xl border bg-card p-3">
                <span className="flex items-baseline justify-between">
                  <b className="text-[15px]">La tienda recibió · {clockText(one.at)}</b>
                  <b className="tabular-nums">{money(one.receivedCents, currency)}</b>
                </span>
                {one.differenceCents !== 0 ? (
                  <span className="text-sm text-muted-foreground">
                    Eran {money(one.expectedCents, currency)}:{" "}
                    {one.differenceCents < 0
                      ? `faltaron ${money(-one.differenceCents, currency)}`
                      : `sobraron ${money(one.differenceCents, currency)}`}
                    , anotado en Caja.
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {plata.posCents + plata.walletCents > 0 ? (
        <p className="rounded-xl bg-muted p-3 text-sm">
          Con POS cobraste {money(plata.posCents, currency)} y con Yape o Plin{" "}
          {money(plata.walletCents, currency)}: eso va directo a la cuenta de la tienda, no lo
          entregas.
        </p>
      ) : null}
    </section>
  )
}
