import { Button, Field, FieldDescription, FieldLabel, Input } from "@odentia/ui"
import { RadioChips } from "@odentia/ui-patterns"
import { Check, QrCode } from "lucide-react"
import QRCode from "qrcode"
import { type ReactNode, useEffect, useState } from "react"
import { parseMoney } from "../../api/src/money"
import type { CourierDay, CourierOrder, DoorMethod } from "./lib/api"
import { chargeText, currencySymbol, firstName, isPaid, money, shortName } from "./lib/today"
import { useQueue } from "./queue"
import { Confirm, PhotoTaker, ProductImage, Products, Screen } from "./screen"

/**
 * Las acciones del repartidor, cada una en su pantalla completa (lienzo de Pedidos, tablero 08):
 * «Salí», «Cobrar y entregar» (o «Entregado»), «Dejar en la agencia», «Recoger» y «No se entregó».
 * Cada una deja lo marcado en
 * la cola (`queue.tsx`), que lo envía a la MISMA operación de Despachos; la regla la pone el servidor
 * («Entregado» sin pago confirmado no pasa), y la pantalla solo no ofrece lo que no se puede.
 */

/** Lo que vuelve a la lista: el resumen de lo marcado y lo que se puede deshacer. */
export interface Done {
  text: string
  keys: string[]
  /** El pedido que se acaba de atender: el siguiente de la ruta va marcado «Sigue». */
  orderId: string | null
}

/* ------------------------------------------------------------------------- «Salí» */

export function LeaveScreen({
  day,
  orders,
  onBack,
  onDone,
}: {
  day: CourierDay
  orders: CourierOrder[]
  onBack: () => void
  onDone: (done: Done) => void
}) {
  const queue = useQueue()
  const [busy, setBusy] = useState(false)
  const n = orders.length
  const { currency } = day.store
  return (
    <Screen
      title={`Salir · ${day.store.name}`}
      onBack={onBack}
      footer={
        <Confirm
          busy={busy}
          missing={n === 0 ? "No hay pedidos por salir." : null}
          onConfirm={async () => {
            setBusy(true)
            const keys: string[] = []
            for (const order of orders) {
              // eslint-disable-next-line no-await-in-loop
              const item = await queue.add({
                kind: "salio",
                storeId: day.store.storeId,
                orderId: order.id,
                label: `Salió con el pedido de ${firstName(order.customerName)}`,
              })
              keys.push(item.key)
            }
            onDone({
              text: `Listo: saliste con ${n === 1 ? "1 pedido" : `los ${n}`}.`,
              keys,
              orderId: null,
            })
          }}
        >
          Salí con {n === 1 ? "este pedido" : `los ${n}`}
        </Confirm>
      }
    >
      <p className="text-[15px]">
        Revisa que llevas {n === 1 ? "este paquete" : `estos ${n} paquetes`}, en el orden de la
        ruta.
      </p>
      {day.sencilloCents > 0 ? (
        <section className="flex flex-col gap-1 rounded-xl bg-warning-soft p-3 text-[15px]">
          <b>Sal con {money(day.sencilloCents, currency)} de sencillo</b>
          <span>Para dar de vuelto:</span>
          <ul className="flex flex-col gap-0.5 text-sm">
            {orders
              .filter((order) => order.changeCents)
              .map((order) => (
                <li key={order.id}>
                  {firstName(order.customerName)} paga con{" "}
                  {money(order.paysWithCents ?? 0, currency)} · vuelto{" "}
                  {money(order.changeCents ?? 0, currency)}
                </li>
              ))}
          </ul>
        </section>
      ) : null}
      <ol className="flex flex-col gap-3">
        {orders.map((order, index) => (
          <li key={order.id} className="flex gap-3 rounded-xl border bg-card p-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
              {index + 1}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <span>
                <b className="block text-[15px]">
                  {order.number} · {shortName(order.customerName)}
                </b>
                <span className="text-sm text-muted-foreground">
                  {[order.zone, order.slot].filter(Boolean).join(" · ") || order.address}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                {order.lines.map((line, i) => (
                  <ProductImage
                    // biome-ignore lint/suspicious/noArrayIndexKey: las líneas no cambian de orden.
                    key={i}
                    storeId={day.store.storeId}
                    photoId={line.photoId}
                    alt={`${line.name} · ${line.variant}`}
                    className="size-16"
                  />
                ))}
              </span>
              <span className="text-sm font-medium">{chargeText(order, currency)}</span>
            </span>
          </li>
        ))}
      </ol>
    </Screen>
  )
}

/* ------------------------------------------------------------- «Cobrar y entregar» */

type Way = "link" | "efectivo" | "pos" | "yape"

/** Las formas de cobrar en la puerta, en su orden (decisión 33): primero el link. */
function waysOf(order: CourierOrder, methods: DoorMethod[]) {
  const ways: { way: Way; title: string; detail: string; method?: DoorMethod }[] = []
  if (order.link)
    ways.push({
      way: "link",
      title: "Con su link: Yape o tarjeta",
      detail: "Escanea el código. Se confirma solo.",
    })
  const cash = methods.find((m) => m.kind === "efectivo")
  if (cash)
    ways.push({
      way: "efectivo",
      title: "Efectivo",
      detail: "Lo confirmas tú al recibirlo.",
      method: cash,
    })
  const pos = methods.find((m) => m.kind === "pos")
  if (pos)
    ways.push({
      way: "pos",
      title: "Tarjeta, con el POS",
      detail: "Tomas la foto del voucher aprobado.",
      method: pos,
    })
  const transfer = methods.find((m) => m.kind === "yape" || m.kind === "plin")
  if (transfer)
    ways.push({
      way: "yape",
      title: "Yape o Plin a la tienda",
      detail: "Tomas la foto de su captura. La confirma la tienda.",
      method: transfer,
    })
  return ways
}

/** El código del link de pago, para que la clienta lo escanee con su celular. */
function LinkCode({ link, name }: { link: string; name: string }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void QRCode.toDataURL(link, { margin: 1, width: 240 }).then((url) => live && setSrc(url))
    return () => {
      live = false
    }
  }, [link])
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border bg-card p-4">
      {src ? (
        <img src={src} alt={`El código del link de pago de ${name}`} className="size-56" />
      ) : (
        <QrCode className="size-32" aria-hidden />
      )}
      <span className="text-center text-sm text-muted-foreground">
        El código del mismo link de {name}. Cuando pague, se confirma solo y se activa «Entregado».
      </span>
    </div>
  )
}

export function DeliverScreen({
  day,
  order,
  waiting,
  onBack,
  onDone,
  onMissed,
}: {
  day: CourierDay
  order: CourierOrder
  /** Hay una captura suya en la cola o esperando a la tienda. */
  waiting: boolean
  onBack: () => void
  onDone: (done: Done) => void
  /** «No se entregó»: abre su pantalla. */
  onMissed: () => void
}) {
  const queue = useQueue()
  const { currency, storeId } = day.store
  const name = firstName(order.customerName)
  const paid = isPaid(order)
  const ways = waysOf(order, day.methods)
  // Si Sofi ya supo con cuánto paga en efectivo, parte de ahí: lo cambia si en la puerta es otro.
  const said = order.paysWithCents
  const [way, setWay] = useState<Way | null>(
    said && ways.some((w) => w.way === "efectivo") ? "efectivo" : null,
  )
  const [given, setGiven] = useState(
    said ? money(said, currency).replace(currencySymbol(currency), "").trim() : "",
  )
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [busy, setBusy] = useState(false)
  // Lo que cobra en la puerta lo dice el servidor (`doorCentsOf`), no esta pantalla.
  const due = order.doorCents
  const chosen = ways.find((w) => w.way === way)
  const received = parseMoney(given, currency) ?? 0
  const finish = (text: string, keys: string[]) => onDone({ text, keys, orderId: order.id })
  const deliver = async (
    payments: { methodId: string; amountCents: number }[],
    how: string,
    voucher: Blob | null = null,
  ) => {
    setBusy(true)
    const item = await queue.add({
      kind: "entregado",
      storeId,
      orderId: order.id,
      data: { payments },
      photo: voucher,
      label: `Entregó el pedido de ${name}`,
    })
    finish(`Listo: entregaste el pedido de ${name}${how ? ` · ${how}` : ""}.`, [item.key])
  }

  let footer: ReactNode
  if (paid && !waiting)
    footer = (
      <Confirm
        busy={busy}
        onConfirm={() =>
          deliver([], order.confirmedCents ? `${money(order.confirmedCents, currency)} pagado` : "")
        }
      >
        Entregado
      </Confirm>
    )
  else if (waiting || order.pendingCents > 0)
    footer = (
      <Confirm missing="Espera que la tienda confirme el Yape." onConfirm={() => undefined}>
        Entregado
      </Confirm>
    )
  else if (way === "efectivo" && chosen?.method)
    footer = (
      <Confirm
        busy={busy}
        missing={received < due ? `Escribe cuánto te dio: al menos ${money(due, currency)}.` : null}
        onConfirm={() =>
          deliver(
            [{ methodId: chosen.method!.id, amountCents: due }],
            `${money(due, currency)} en efectivo`,
          )
        }
      >
        Recibí {money(due, currency)} · Entregado
      </Confirm>
    )
  else if (way === "pos" && chosen?.method)
    footer = (
      <Confirm
        busy={busy}
        missing={photo ? null : "Toma la foto del voucher aprobado."}
        onConfirm={() =>
          deliver(
            [{ methodId: chosen.method!.id, amountCents: due }],
            `${money(due, currency)} con el POS`,
            photo,
          )
        }
      >
        Voucher aprobado · Entregado
      </Confirm>
    )
  else if (way === "yape" && chosen?.method)
    footer = (
      <Confirm
        busy={busy}
        missing={photo ? null : "Toma la foto de su captura."}
        onConfirm={async () => {
          setBusy(true)
          const item = await queue.add({
            kind: "captura",
            storeId,
            orderId: order.id,
            data: { methodId: chosen.method!.id, amountCents: due },
            photo,
            label: `Mandó la captura de ${name}`,
          })
          finish(
            `Listo: mandaste la captura de ${name}. Cuando la tienda la confirme, se activa «Entregado».`,
            [item.key],
          )
        }}
      >
        Mandar la captura a la tienda
      </Confirm>
    )
  else
    footer = (
      <Confirm
        missing={way === "link" ? "Espera que pague con el código." : "Elige cómo pagó."}
        onConfirm={() => undefined}
      >
        Entregado
      </Confirm>
    )

  return (
    <Screen
      order={order}
      title={paid ? "Entregar" : "Cobrar y entregar"}
      onBack={onBack}
      footer={footer}
    >
      <section className="text-center">
        <span className="text-sm text-muted-foreground">{paid ? "Ya está pagado" : "Cobra"}</span>
        <b className="block font-heading text-5xl tabular-nums">
          {money(paid ? order.confirmedCents : due || order.pendingCents, currency)}
        </b>
        {order.confirmedCents > 0 && !paid ? (
          <span className="text-sm text-muted-foreground">
            Ya pagó {money(order.confirmedCents, currency)} antes
          </span>
        ) : null}
      </section>
      <Products title="Entregas" storeId={storeId} order={order} />
      {paid && !waiting ? (
        <p className="flex items-center justify-center gap-2 rounded-xl bg-success-soft p-3 text-base font-semibold text-success">
          <Check className="size-5" aria-hidden />
          Pago confirmado
        </p>
      ) : waiting || order.pendingCents > 0 ? (
        <div className="flex flex-col gap-1 rounded-xl bg-warning-soft p-3 text-[15px]">
          <b>Esperando a la tienda</b>
          La tienda está revisando el Yape en su app. Cuando lo confirme, se activa «Entregado».
        </div>
      ) : (
        <section className="flex flex-col gap-2">
          {ways.length === 0 ? (
            <p className="rounded-xl bg-muted p-3 text-[15px]">
              La tienda no tiene una forma de cobrar en la puerta. Llama a la tienda antes de
              entregar.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <span id={`como-${order.id}`} className="text-sm font-bold">
                ¿Cómo pagó?
              </span>
              <RadioChips
                aria-labelledby={`como-${order.id}`}
                className="flex-col"
                value={way}
                options={ways.map((w) => ({ value: w.way, label: w.title }))}
                onChange={(next) => {
                  setWay(next)
                  setPhoto(null)
                }}
              />
              {chosen ? <p className="text-sm text-muted-foreground">{chosen.detail}</p> : null}
            </div>
          )}
          {way === "efectivo" ? (
            <Field className="rounded-xl border p-3 text-[15px]">
              <FieldLabel htmlFor={`dio-${order.id}`} className="text-[15px] font-bold">
                ¿Cuánto te dio?
              </FieldLabel>
              <span className="flex items-center gap-2">
                {currencySymbol(currency)}
                <Input
                  id={`dio-${order.id}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={given}
                  onChange={(event) => setGiven(event.target.value)}
                  className="h-14 flex-1 text-2xl tabular-nums"
                  placeholder={money(due, currency).replace(currencySymbol(currency), "").trim()}
                />
              </span>
              {said ? (
                <span className="text-sm text-muted-foreground">
                  {firstName(order.customerName)} dijo que paga con {money(said, currency)}.
                </span>
              ) : null}
              {received > due ? (
                <b className="text-lg">Dale de vuelto {money(received - due, currency)}</b>
              ) : received === due && due > 0 ? (
                <span className="text-sm font-medium">Justo: no hay vuelto.</span>
              ) : null}
            </Field>
          ) : null}
          {way === "link" && order.link ? <LinkCode link={order.link} name={name} /> : null}
          {way === "pos" || way === "yape" ? (
            <PhotoTaker
              what={way === "pos" ? "del voucher" : "de su captura"}
              photo={photo}
              onPhoto={setPhoto}
            />
          ) : null}
        </section>
      )}
      <Button variant="outline" className="h-12 text-destructive" onClick={onMissed}>
        No se entregó
      </Button>
    </Screen>
  )
}

/* ------------------------------------------------------------- «Dejar en la agencia» */

export function AgencyScreen({
  day,
  order,
  onBack,
  onDone,
}: {
  day: CourierDay
  order: CourierOrder
  onBack: () => void
  onDone: (done: Done) => void
}) {
  const queue = useQueue()
  const agency = order.agency ?? "la agencia"
  const [number, setNumber] = useState("")
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [busy, setBusy] = useState(false)
  const clean = number.replace(/\s+/g, "")
  const short = clean.length < 5
  const missing =
    short && !photo
      ? "Escribe el N.º de envío y toma la foto del comprobante."
      : short
        ? "Escribe el N.º de envío."
        : !photo
          ? "Toma la foto del comprobante."
          : null
  const destination = order.zone ?? order.address
  return (
    <Screen
      title={`Dejar en ${agency}`}
      onBack={onBack}
      footer={
        <Confirm
          busy={busy}
          missing={missing}
          onConfirm={async () => {
            setBusy(true)
            const item = await queue.add({
              kind: "agencia",
              storeId: day.store.storeId,
              orderId: order.id,
              data: { tracking: clean },
              photo,
              label: `Dejó en ${agency} el pedido de ${firstName(order.customerName)}`,
            })
            onDone({
              text: `Listo: dejaste el pedido de ${firstName(order.customerName)} en ${agency}, N.º ${clean}.`,
              keys: [item.key],
              orderId: order.id,
            })
          }}
        >
          Lo dejé en {agency}
        </Confirm>
      }
    >
      <section className="px-1">
        <b className="block text-lg leading-tight">{order.customerName}</b>
        <span className="text-sm text-muted-foreground">
          {order.number}
          {destination ? ` · va a ${destination}` : ""}. Lo recoge ella en {agency}.
        </span>
      </section>
      <p className="rounded-xl bg-success-soft p-3 text-center text-base font-semibold text-success">
        No cobras nada{isPaid(order) ? ": ya está pagado" : ""}
      </p>
      <Products title="Llevas a la agencia" storeId={day.store.storeId} order={order} />
      <Field className="rounded-xl border p-3 text-[15px]">
        <FieldLabel htmlFor={`envio-${order.id}`} className="text-[15px] font-bold">
          N.º de envío de {agency}
        </FieldLabel>
        <FieldDescription>Está en el comprobante que te dan.</FieldDescription>
        <Input
          id={`envio-${order.id}`}
          // Olva y Shalom dan números, pero hay agencias con letras: el teclado no las quita.
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          value={number}
          onChange={(event) => setNumber(event.target.value)}
          className="h-14 text-2xl tabular-nums"
        />
      </Field>
      <section className="flex flex-col gap-2">
        <b className="text-sm">La foto del comprobante</b>
        <PhotoTaker what="del comprobante" photo={photo} onPhoto={setPhoto} />
      </section>
    </Screen>
  )
}
