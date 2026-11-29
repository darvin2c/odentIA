import { money } from "@gestoria/app/money"
import { deliveryFrom } from "@gestoria/app/storefront/lib"
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react"
import {
  type Cart,
  type CartDelivery,
  type CartOptions,
  centsOf,
  type DeliveryOption,
  hoursText,
} from "../../lib/cart"
import { FreeDeliveryBar, Summary } from "./Lines"
import type { CartStore } from "./useCart"

const EMPTY: CartDelivery = {
  deliveryMethodId: "",
  zone: null,
  district: null,
  address: "",
  agency: "",
  destination: "",
  pickupName: "",
  pickupDocument: "",
  customerName: "",
  customerPhone: "",
  notes: "",
}

/** Lo escrito se conserva al cambiar de página, solo en esta pestaña, hasta que se guarda. */
const draftKey = (link: string) => `gestoria-cart-draft:${link}`

function readDraft(link: string): CartDelivery | null {
  try {
    const saved = sessionStorage.getItem(draftKey(link))
    return saved ? { ...EMPTY, ...(JSON.parse(saved) as Partial<CartDelivery>) } : null
  } catch {
    return null
  }
}

function keepDraft(link: string, draft: CartDelivery | null) {
  try {
    if (draft) sessionStorage.setItem(draftKey(link), JSON.stringify(draft))
    else sessionStorage.removeItem(draftKey(link))
  } catch {
    // Sin almacenamiento, el borrador vive mientras la página esté abierta.
  }
}

/** Solo lo que pide la forma de entrega elegida. */
function payloadOf(form: CartDelivery, method: DeliveryOption): CartDelivery {
  const parcel = method.type === "ParcelService"
  const home = !parcel && method.type !== "OnSitePickup"
  const only = (on: boolean, value: string) => (on ? value.trim() : "")
  return {
    deliveryMethodId: method.id,
    zone: method.zoneBy === "zone" ? form.zone : null,
    district: method.zoneBy === "district" ? form.district : null,
    address: only(home, form.address),
    agency: only(parcel, form.agency),
    destination: only(parcel, form.destination),
    pickupName: only(parcel, form.pickupName),
    pickupDocument: only(parcel, form.pickupDocument),
    customerName: form.customerName.trim(),
    customerPhone: form.customerPhone.trim(),
    notes: form.notes.trim(),
  }
}

const same = (a: CartDelivery, b: CartDelivery) =>
  (Object.keys(EMPTY) as (keyof CartDelivery)[]).every((k) => (a[k] ?? "") === (b[k] ?? ""))

function Field({
  label,
  error,
  children,
}: {
  label: string
  error?: string
  children: (props: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode
}) {
  const id = useId()
  return (
    <div className="sf-field">
      <label htmlFor={id}>{label}</label>
      {children({
        id,
        ...(error ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {}),
      })}
      {error ? (
        <p id={`${id}-error`} className="hint">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function priceOf(option: DeliveryOption, currency: string) {
  if (!option.orderable) return "Se acuerda"
  const from = deliveryFrom(option)
  if (from === null) return "Se acuerda"
  if (from === 0) return "Gratis"
  return `${option.cost === "by_zone" ? "desde " : ""}${money(from, currency)}`
}

/** A dónde llega, con qué se paga y «Pagar ahora». Primero se ve el total; después se pide. */
export function Checkout({
  link,
  data,
  options,
  cart,
  onPlaced,
}: {
  link: string
  data: Cart
  options: CartOptions
  cart: CartStore
  /** Quedó pedido, con este medio de pago. */
  onPlaced: (paymentMethodId: string) => void
}) {
  const orderable = options.deliveries.filter((d) => d.orderable)
  const [form, setForm] = useState<CartDelivery>(
    () => readDraft(link) ?? data.delivery ?? EMPTY,
  )
  const [paymentId, setPaymentId] = useState("")
  const [paysWith, setPaysWith] = useState("")
  const [paysError, setPaysError] = useState<string | undefined>(undefined)
  const element = useRef<HTMLFormElement>(null)
  const method = orderable.find((d) => d.id === form.deliveryMethodId) ?? orderable[0]
  const payment = options.payments.find((p) => p.id === paymentId) ?? options.payments[0]
  const fields = cart.problem?.fields ?? {}
  const payload = method ? payloadOf(form, method) : null
  const saved = Boolean(payload && data.delivery && same(payload, data.delivery))
  const ready = saved && data.quote !== null
  const cash = payment?.kind === "cash" && payment.collection === "on_delivery"
  const busy = cart.busy !== null
  const set = (change: Partial<CartDelivery>) => {
    const next = { ...form, deliveryMethodId: method?.id ?? "", ...change }
    setForm(next)
    keepDraft(link, next)
    cart.clearProblem()
  }
  // Al rechazar, el foco va al primer campo que hay que corregir.
  useEffect(() => {
    if (cart.problem)
      element.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus()
  }, [cart.problem])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !payload) return
    if (!ready) {
      if (await cart.saveDelivery(payload)) keepDraft(link, null)
      return
    }
    if (!payment) return
    const cents = cash && paysWith.trim() ? centsOf(paysWith, data.currency) : null
    if (cash && paysWith.trim() && cents === null) return setPaysError("Escribe solo el monto")
    if (await cart.order(payment.id, cents)) onPlaced(payment.id)
  }

  if (!method)
    return (
      <p className="hint">
        La tienda no tiene una entrega que se pueda pedir por la web: escríbele.
      </p>
    )

  const districts = method.zones.flatMap((z) => z.districts.map((d) => ({ ...d, zone: z })))
  const text = (
    key: "address" | "destination" | "pickupName" | "pickupDocument" | "customerName",
    label: string,
    max: number,
    autoComplete?: string,
  ) => (
    <Field label={label} error={fields[key]}>
      {(props) => (
        <input
          {...props}
          value={form[key]}
          maxLength={max}
          autoComplete={autoComplete}
          required
          onChange={(e) => set({ [key]: e.target.value } as Partial<CartDelivery>)}
        />
      )}
    </Field>
  )

  return (
    <form ref={element} className="sf-form" onSubmit={submit}>
      <fieldset>
        <legend>Cómo te llega</legend>
        {options.deliveries.map((d) => (
          <label key={d.id} className={d.id === method.id ? "ship on" : "ship"}>
            <input
              type="radio"
              className="sr-only"
              name="delivery"
              checked={d.id === method.id}
              disabled={!d.orderable}
              onChange={() => set({ deliveryMethodId: d.id, zone: null, district: null })}
            />
            <i aria-hidden />
            <span>
              <b>{d.name}</b>
              <small className="muted">
                {d.orderable ? d.eta : "Se acuerda con la tienda: escríbele"}
              </small>
            </span>
            <b>{priceOf(d, data.currency)}</b>
          </label>
        ))}
        {fields.deliveryMethodId ? <p className="hint">{fields.deliveryMethodId}</p> : null}
      </fieldset>

      {method.details || method.openingHours.length ? (
        <div className="hold">
          {method.details ? <p>{method.details}</p> : null}
          {method.openingHours.map((h) => (
            <p key={hoursText(h)} className="muted">
              {hoursText(h)}
            </p>
          ))}
        </div>
      ) : null}

      {method.zoneBy === "district" ? (
        <Field label="Tu distrito" error={fields.district}>
          {(props) => (
            <select
              {...props}
              required
              value={form.district ?? ""}
              onChange={(e) => set({ district: e.target.value || null })}
            >
              <option value="">Elige tu distrito</option>
              {districts
                .sort((a, b) => a.name.localeCompare(b.name, "es"))
                .map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.name} · {money(d.zone.priceCents, data.currency)}
                  </option>
                ))}
            </select>
          )}
        </Field>
      ) : null}
      {method.zoneBy === "zone" ? (
        <Field label="Tu zona" error={fields.zone}>
          {(props) => (
            <select
              {...props}
              required
              value={form.zone ?? ""}
              onChange={(e) => set({ zone: e.target.value || null })}
            >
              <option value="">Elige tu zona</option>
              {method.zones.map((z) => (
                <option key={z.name} value={z.name}>
                  {z.name} · {money(z.priceCents, data.currency)}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}

      {method.type === "ParcelService" ? (
        <>
          <Field label="Agencia" error={fields.agency}>
            {(props) =>
              method.agencies.length ? (
                <select
                  {...props}
                  required
                  value={form.agency}
                  onChange={(e) => set({ agency: e.target.value })}
                >
                  <option value="">Elige la agencia</option>
                  {method.agencies.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              ) : (
                <input
                  {...props}
                  required
                  maxLength={60}
                  value={form.agency}
                  onChange={(e) => set({ agency: e.target.value })}
                />
              )
            }
          </Field>
          {text("destination", "Ciudad de destino", 80, "address-level2")}
          {text("pickupName", "Quién recoge", 80)}
          {text("pickupDocument", "DNI o carné de extranjería de quien recoge", 20)}
        </>
      ) : method.type !== "OnSitePickup" ? (
        text("address", "Dirección", 240, "street-address")
      ) : null}

      {text("customerName", "Tu nombre", 120, "name")}
      <Field label="Tu celular" error={fields.customerPhone}>
        {(props) => (
          <input
            {...props}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            maxLength={30}
            value={form.customerPhone}
            onChange={(e) => set({ customerPhone: e.target.value })}
          />
        )}
      </Field>
      <Field label="Una nota para la tienda (opcional)" error={fields.notes}>
        {(props) => (
          <textarea
            {...props}
            rows={2}
            maxLength={500}
            value={form.notes}
            onChange={(e) => set({ notes: e.target.value })}
          />
        )}
      </Field>

      {options.payments.length ? (
        <fieldset>
          <legend>Cómo pagas</legend>
          {options.payments.map((p) => (
            <label key={p.id} className={p.id === payment?.id ? "ship on" : "ship"}>
              <input
                type="radio"
                className="sr-only"
                name="payment"
                checked={p.id === payment?.id}
                onChange={() => {
                  setPaymentId(p.id)
                  cart.clearProblem()
                }}
              />
              <i aria-hidden />
              <span>
                <b>{p.name}</b>
                <small className="muted">
                  {p.collection === "link"
                    ? "Pagas en línea ahora"
                    : p.collection === "on_delivery"
                      ? "Pagas al recibir"
                      : "Coordinas el pago con la tienda"}
                </small>
              </span>
              <span />
            </label>
          ))}
          {fields.paymentMethodId ? (
            <p className="hint" role="alert">
              {fields.paymentMethodId}
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {cash ? (
        <Field label="¿Con cuánto vas a pagar? (opcional)" error={paysError ?? fields.paysWithCents}>
          {(props) => (
            <input
              {...props}
              inputMode="decimal"
              maxLength={10}
              value={paysWith}
              onChange={(e) => {
                setPaysWith(e.target.value)
                setPaysError(undefined)
              }}
            />
          )}
        </Field>
      ) : null}

      {ready ? <FreeDeliveryBar data={data} /> : null}
      <Summary data={data} stale={!saved} />
      {saved && data.problem ? (
        <p className="hint" role="status">
          {data.problem}
        </p>
      ) : null}
      {cart.problem ? (
        <p className="hint" role="alert">
          {cart.problem.message}
        </p>
      ) : null}
      <button type="submit" className="btn" aria-disabled={busy}>
        {cart.busy ??
          (!ready
            ? "Ver el total"
            : `${payment?.collection === "link" ? "Pagar ahora" : "Pedir"} · ${money(data.quote!.totalCents, data.currency)}`)}
      </button>
    </form>
  )
}
