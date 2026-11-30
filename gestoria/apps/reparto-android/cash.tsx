import { useEffect, useState } from "react"
import { RefreshControl, ScrollView, View } from "react-native"
import type { CourierCash, CourierCashToday } from "../api/src/courier-view"
import { currencySymbol } from "../api/src/money"
import { request } from "./client"
import { Action, Amount, Card, Note, StoreTag, T } from "./controls"
import { amountText, cashView, money } from "./day"
import { InkTop } from "./orders"
import { useQueueView } from "./queue"
import { useTheme } from "./theme"

/**
 * «Mi plata» (tablero 10): por tienda, lo que le entrega = lo cobrado hoy + lo de otros días, sin
 * repetir cifras ni decir ceros. Las cifras las cuenta el servidor (`GET /api/courier/money`, las
 * mismas de Caja): la app solo las dice. Se mira seguido mientras está abierta.
 */
function useCash() {
  const queued = useQueueView().pending.length
  const [cash, setCash] = useState<CourierCash[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [again, setAgain] = useState(0)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    let alive = true
    const load = () => {
      setLoading(true)
      return request<CourierCashToday>("/api/courier/money")
        .then((result) => {
          if (!alive) return
          setCash(result.stores)
          setFailed(false)
        })
        .catch(() => alive && setFailed(true))
        .finally(() => alive && setLoading(false))
    }
    void load()
    const every = setInterval(() => void load(), 10_000)
    return () => {
      alive = false
      clearInterval(every)
    }
    // `queued` cambia al marcar y al enviar: las cifras se piden otra vez.
  }, [queued, again])
  return { cash, failed, loading, retry: () => setAgain((n) => n + 1) }
}

/** `day`: «Hoy · lunes 30», la misma fecha que en «Hoy» (tablero 10). */
export function MoneyTab({ initials, day }: { initials: string; day: string }) {
  const theme = useTheme()
  const { cash, failed, loading, retry } = useCash()
  // El indicador de recarga solo cuando la persona desliza, no en cada vuelta de 10 s.
  const [pulling, setPulling] = useState(false)
  useEffect(() => {
    if (!loading) setPulling(false)
  }, [loading])
  const views = (cash ?? []).flatMap((one) => {
    const view = cashView(one)
    return view ? [{ one, view }] : []
  })
  return (
    <View style={{ flex: 1 }}>
      <InkTop right={day} initials={initials}>
        <T accessibilityRole="header" size={26} weight={700} color="#ffffff" style={{ letterSpacing: -0.6 }}>
          Mi plata hoy
        </T>
      </InkTop>
      <ScrollView
        contentContainerStyle={{ padding: 16, gap: 10 }}
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            onRefresh={() => {
              setPulling(true)
              retry()
            }}
          />
        }
      >
        {!cash && !failed ? <T size={16}>Contando tu plata…</T> : null}
        {failed ? (
          <Note tone="warn" alert>
            <T size={15} color={theme.amber}>
              {cash
                ? "Sin conexión: estas cifras pueden estar atrasadas."
                : "No pudimos contar tu plata. Revisa tu conexión."}
            </T>
            <Action label="Volver a intentar" kind="ink" compact onPress={retry} />
          </Note>
        ) : null}
        {cash && cash.length === 0 ? <T size={16}>Todavía no repartes para ninguna tienda.</T> : null}
        {cash && cash.length > 0 && views.length === 0 ? (
          <T size={16}>Hoy todavía no cobraste nada.</T>
        ) : null}
        {views.map(({ one, view }) => {
          const { currency } = one.store
          return (
            <View key={one.store.storeId} style={{ gap: 10 }}>
              <Card style={{ gap: 12 }}>
                <StoreTag name={one.store.name} color={one.store.color} />
                <T size={view.amount ? 17 : 19} weight={700}>
                  {view.title}
                </T>
                {view.amount ? (
                  <Amount symbol={currencySymbol(currency)} value={amountText(view.amount, currency)} />
                ) : null}
                {view.rows.map((row) => (
                  <View
                    key={row.label}
                    style={{ flexDirection: "row", justifyContent: "space-between", gap: 12, borderTopWidth: 1, borderColor: theme.line, paddingTop: 9 }}
                  >
                    <View style={{ flex: 1 }}>
                      <T size={15}>{row.label}</T>
                      {row.detail.map((line) => (
                        <T key={line} size={15} color={theme.muted}>
                          {line}
                        </T>
                      ))}
                    </View>
                    {row.cents !== null ? (
                      <T size={15} weight={700}>
                        {money(row.cents, currency)}
                      </T>
                    ) : null}
                  </View>
                ))}
                {view.received.map((line) => (
                  <T key={line} size={15} color={theme.muted}>
                    {line}
                  </T>
                ))}
              </Card>
              {view.direct ? <Note icon="wal">{view.direct}</Note> : null}
            </View>
          )
        })}
        <T size={15} color={theme.muted}>
          La tienda te recibe la plata en Caja. Aquí solo ves lo que dice su cuenta.
        </T>
      </ScrollView>
    </View>
  )
}
