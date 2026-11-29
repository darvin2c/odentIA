import { Button, Field, FieldDescription, FieldLabel, Input } from "@odentia/ui"
import { RadioChips } from "@odentia/ui-patterns"
import { useState } from "react"
import type { Done } from "./actions"
import { type CourierDay, type CourierOrder, MISSED_CHOICES, PICKUP_CONDITIONS } from "./lib/api"
import { firstName, money } from "./lib/today"
import { useQueue } from "./queue"
import { Confirm, PhotoTaker, ProductImage, Products, Screen } from "./screen"

/**
 * «Recoger» y «No se entregó» del repartidor (lienzo de Despachos, tablero de Reparto), cada una en
 * su pantalla completa como las demás acciones (`acciones.tsx`). Cada una deja lo marcado en la cola
 * (`queue.tsx`), que lo envía a la MISMA operación de Despachos; la regla la pone el servidor.
 */

/* ------------------------------------------------------------------------ «Recoger» */

/**
 * El recojo de un cambio o una devolución: lo que recoge, con su foto y su talla; si es un cambio,
 * lo que deja; la foto de cómo está y cómo está. Confirma la misma operación con que Despachos marca
 * que llegó lo que vuelve: la tienda lo revisa después, el repartidor no decide nada más.
 */
export function PickupScreen({
  day,
  order,
  onBack,
  onDone,
  onMissed,
}: {
  day: CourierDay
  order: CourierOrder
  onBack: () => void
  onDone: (done: Done) => void
  onMissed: () => void
}) {
  const queue = useQueue()
  const { storeId } = day.store
  const pickup = order.pickup
  const name = firstName(order.customerName)
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [condition, setCondition] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!pickup) return null
  const missing =
    !photo && !condition
      ? "Toma la foto y elige cómo está."
      : !photo
        ? "Toma la foto de cómo está."
        : !condition
          ? "Elige cómo está."
          : null
  return (
    <Screen
      order={order}
      title="Recoger"
      onBack={onBack}
      footer={
        <Confirm
          busy={busy}
          missing={missing}
          onConfirm={async () => {
            setBusy(true)
            const item = await queue.add({
              kind: "picked_up",
              storeId,
              orderId: order.id,
              data: { condition },
              photo,
              label: `Recogió lo de ${name}`,
            })
            onDone({
              text: `Listo: recogiste lo de ${name}. La tienda lo revisa.`,
              keys: [item.key],
              orderId: order.id,
            })
          }}
        >
          Recogí
        </Confirm>
      }
    >
      <p className="rounded-xl bg-success-soft p-3 text-center text-base font-semibold text-success">
        No cobras nada
      </p>
      {pickup.said ? (
        <p className="rounded-xl bg-muted p-3 text-[15px]">
          <b className="block">Lo que dijo {name}</b>
          {pickup.said}
        </p>
      ) : null}
      <PickLines title="Recoges" storeId={storeId} lines={pickup.back} />
      {pickup.kind === "exchange" && order.lines.length > 0 ? (
        <PickLines title="Dejas" storeId={storeId} lines={order.lines} />
      ) : null}
      <section className="flex flex-col gap-2">
        <b className="text-sm">La foto de cómo está</b>
        <PhotoTaker what="de cómo está" photo={photo} onPhoto={setPhoto} />
      </section>
      <div className="flex flex-col gap-2">
        <span id={`estado-${order.id}`} className="text-sm font-bold">
          ¿Cómo está?
        </span>
        <RadioChips
          aria-labelledby={`estado-${order.id}`}
          className="flex-col"
          value={condition}
          options={PICKUP_CONDITIONS.map((c) => ({ value: c.value, label: c.label }))}
          onChange={setCondition}
        />
      </div>
      <Button variant="outline" className="h-12 text-destructive" onClick={onMissed}>
        No se entregó
      </Button>
    </Screen>
  )
}

/** Lo que recoge o deja, con su foto y su talla (la variante dice el color y la talla). */
function PickLines({
  title,
  storeId,
  lines,
}: {
  title: string
  storeId: string
  lines: CourierOrder["lines"]
}) {
  return (
    <section className="flex flex-col gap-2">
      <b className="text-sm">{title}</b>
      {lines.map((line, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: las líneas no cambian de orden.
          key={index}
          className="flex items-center gap-3 rounded-xl border bg-card p-2"
        >
          <ProductImage
            storeId={storeId}
            photoId={line.photoId}
            alt={`${line.name} · ${line.variant}`}
            className="size-20 shrink-0"
          />
          <span className="text-[15px]">
            <b className="block">{line.name}</b>
            {line.variant === "Única" ? null : line.variant}
            {line.quantity > 1 ? ` · ${line.quantity} unidades` : ""}
          </span>
        </span>
      ))}
    </section>
  )
}

/* ------------------------------------------------------------------ «No se entregó» */

/**
 * Qué pasó en la puerta, con los mismos motivos de Despachos, y lo que pasa con cada uno antes de
 * confirmar: el pedido vuelve a salir mañana o vuelve a la tienda con él, y el viaje (si la regla de
 * la tienda lo cobra, el cargo). Lo guarda la operación de Despachos.
 */
export function MissedScreen({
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
  const { currency, storeId } = day.store
  const name = firstName(order.customerName)
  const [motive, setMotive] = useState<string | null>(null)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const away = motive === "no_estaba"
  const trip = order.failedTrip
  return (
    <Screen
      order={order}
      title="No se entregó"
      onBack={onBack}
      footer={
        <Confirm
          busy={busy}
          missing={motive ? null : "Elige qué pasó."}
          onConfirm={async () => {
            setBusy(true)
            const text = note.trim()
            const item = await queue.add({
              kind: "not_delivered",
              storeId,
              orderId: order.id,
              data: { motive, ...(text ? { note: text } : {}) },
              label: `No entregó el pedido de ${name}`,
            })
            onDone({
              text: away
                ? `Listo: ${name} no estaba. Vuelve a salir mañana.`
                : `Listo: el pedido de ${name} vuelve a la tienda contigo.`,
              keys: [item.key],
              orderId: order.id,
            })
          }}
        >
          No se entregó
        </Confirm>
      }
    >
      <Products title="Lo que llevas" storeId={storeId} order={order} />
      <div className="flex flex-col gap-2">
        <span id={`que-paso-${order.id}`} className="text-sm font-bold">
          ¿Qué pasó?
        </span>
        <RadioChips
          aria-labelledby={`que-paso-${order.id}`}
          className="flex-col"
          value={motive}
          options={MISSED_CHOICES.filter((c) => c.value !== "no_pago" || order.doorCents > 0).map(
            (c) => ({
              value: c.value,
              label: c.label,
            }),
          )}
          onChange={setMotive}
        />
      </div>
      {motive ? (
        <div className="flex flex-col gap-1 rounded-xl bg-muted p-3 text-[15px]">
          <b>Qué pasa</b>
          <span>
            {away
              ? `Vuelve contigo y sale mañana. Sofi le avisa a ${name}.`
              : `Lo traes de vuelta a la tienda. Sofi le pregunta a ${name} si lo quiere otro día.`}
          </span>
          {trip ? (
            <span>
              {trip.cents > 0
                ? `El viaje (${money(trip.cents, currency)}) se suma a lo que ${name} paga, como dice la regla de la tienda.`
                : "El viaje lo asume la tienda."}
            </span>
          ) : null}
        </div>
      ) : null}
      <Field className="rounded-xl border p-3 text-[15px]">
        <FieldLabel htmlFor={`nota-${order.id}`} className="text-[15px] font-bold">
          {away ? "Nota (opcional)" : `Lo que dijo ${name} (opcional)`}
        </FieldLabel>
        <FieldDescription>Queda en la historia del pedido.</FieldDescription>
        <Input
          id={`nota-${order.id}`}
          autoComplete="off"
          maxLength={300}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className="h-12"
        />
      </Field>
    </Screen>
  )
}
