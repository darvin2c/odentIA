import { money } from "@gestoria/app/money"
import {
  type Choice,
  mediaFor,
  type Showcase,
  shownPrice,
  variantOf,
} from "@gestoria/app/storefront/lib"
import { VpProductOptions, VpSheet, VpSofiBubble } from "@gestoria/app/storefront/product"
import { ShoppingBag } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { type CartLineView, centsOf, MAX_QUANTITY, type PaymentOption } from "../../lib/cart"
import { cleanRuc, type InvoiceDraft, isValidRuc, validateInvoiceForm } from "../../lib/invoice"

function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ")
}

/** Hoja «Cambiar» al tocar «Cambiar» en una línea del carrito (`vitrina.src.html` líneas 605-609). */
export function ChangeItemSheet({
  line,
  page,
  currency,
  busy,
  onClose,
  onSave,
  onRemove,
  onChat,
}: {
  line: CartLineView
  page: Showcase | undefined
  currency: string
  busy: boolean
  onClose: () => void
  onSave: (toVariantId: string, quantity: number) => void
  onRemove: () => void
  onChat: () => void
}) {
  const currentVariant = page?.product.variants.find((v) => v.id === line.variantId)
  const [choice, setChoice] = useState<Choice>({
    color: currentVariant?.color ?? page?.product.colors[0]?.value ?? null,
    size: currentVariant?.size ?? null,
  })
  const [quantity, setQuantity] = useState(line.quantity)
  const sizesRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!page) return
    const v = page.product.variants.find((item) => item.id === line.variantId)
    setChoice({
      color: v?.color ?? page.product.colors[0]?.value ?? null,
      size: v?.size ?? null,
    })
    setQuantity(line.quantity)
  }, [page, line.variantId, line.quantity])

  const picked = page ? variantOf(page, choice) : undefined
  const shown = page ? shownPrice(page, choice) : null
  const photo = page ? mediaFor(page, choice.color).photos[0]?.thumbnail : null
  const unitCents = shown?.priceCents ?? line.unitCents ?? 0
  // La misma variante se puede dejar como está, salvo que se haya agotado estando en el carrito.
  const keeps = (id: string) => id === line.variantId && line.problem?.code !== "sold_out"
  const ready = page ? Boolean(picked && (picked.available || keeps(picked.id))) : true

  return (
    <VpSheet title="Cambiar" onClose={onClose}>
      <div className="mini">
        {photo ? (
          <img src={photo} alt="" />
        ) : (
          <span className="mini-ph">
            <ShoppingBag className="size-8 opacity-30" aria-hidden="true" />
          </span>
        )}
        <div>
          <h1>{line.productName ?? "Producto"}</h1>
          {unitCents > 0 ? <span className="vp-price">{money(unitCents, currency)}</span> : null}
        </div>
      </div>

      {page ? (
        <VpProductOptions
          page={page}
          choice={choice}
          quantity={quantity}
          onChoose={setChoice}
          onQuantity={setQuantity}
          onChat={() => {
            onClose()
            onChat()
          }}
          sizesRef={sizesRef}
        />
      ) : (
        <div className="cab">
          <p className="t">Cantidad</p>
          <div className="cant" role="group" aria-label="Cantidad">
            <button
              type="button"
              disabled={quantity <= 1}
              aria-label="Quitar uno"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
            >
              −
            </button>
            <b>{quantity}</b>
            <button
              type="button"
              disabled={quantity >= MAX_QUANTITY}
              aria-label="Agregar uno"
              onClick={() => setQuantity((q) => Math.min(MAX_QUANTITY, q + 1))}
            >
              +
            </button>
          </div>
        </div>
      )}

      <div className="pie">
        <button
          type="button"
          className={cn("vp-btn", !ready && "floja")}
          disabled={busy}
          onClick={() => {
            if (page) {
              if (!picked || (!picked.available && !keeps(picked.id))) {
                const box = sizesRef.current
                if (box) {
                  box.scrollIntoView({ behavior: "smooth", block: "center" })
                  box.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus()
                }
                return
              }
              onSave(picked.id, quantity)
            } else {
              onSave(line.variantId, quantity)
            }
          }}
        >
          Guardar cambio
        </button>
        <button type="button" className="quitar" disabled={busy} onClick={onRemove}>
          Quitar del pedido
        </button>
      </div>
    </VpSheet>
  )
}

export const ABANDON_REASONS = [
  "Está caro",
  "No sé mi talla",
  "Lo compro después",
  "Ya no lo necesito",
] as const
export type AbandonReason = (typeof ABANDON_REASONS)[number]

/** Paso 1 de «Ya no lo quiero»: elegir motivo (`vitrina.src.html` línea 613). */
export function WhyLeaveSheet({
  onSelect,
  onClose,
}: {
  onSelect: (reason: AbandonReason) => void
  onClose: () => void
}) {
  return (
    <VpSheet title="¿Por qué ya no lo quieres?" onClose={onClose}>
      <p className="vp-muted">Así Sofi te ayuda mejor. Nada se cobra.</p>
      <div className="chips2">
        {ABANDON_REASONS.map((reason) => (
          <button key={reason} type="button" onClick={() => onSelect(reason)}>
            {reason}
          </button>
        ))}
      </div>
    </VpSheet>
  )
}

/** Paso 2 de «Ya no lo quiero»: rescate de Sofi (`vitrina.src.html` líneas 614-615). */
export function RescueSheet({
  reason,
  hasOnDelivery,
  untilText,
  returnHeadline,
  busy,
  onAction,
  onRelease,
  onClose,
}: {
  reason: AbandonReason
  hasOnDelivery: boolean
  untilText: string | null
  returnHeadline?: string | null
  busy: boolean
  onAction: (action: "on_delivery" | "catalog" | "sofi" | "stay") => void
  onRelease: () => void
  onClose: () => void
}) {
  const config: Record<
    AbandonReason,
    { text: string; actions: { label: string; id: "on_delivery" | "catalog" | "sofi" | "stay" }[] }
  > = {
    "Está caro": {
      text: hasOnDelivery
        ? "Te entiendo. Puedes pagar al recibir o mirar otras opciones de la tienda."
        : "Te entiendo. Si quieres, mira otras opciones de la tienda o pregúntame.",
      actions: [
        ...(hasOnDelivery ? [{ label: "Pagar al recibir", id: "on_delivery" as const }] : []),
        { label: "Ver otros productos", id: "catalog" },
      ],
    },
    "No sé mi talla": {
      text: `¡Te ayudo! Cuéntame qué talla usas normalmente.${returnHeadline ? ` Si no te queda, tienes ${returnHeadline.toLowerCase()}.` : ""}`,
      actions: [{ label: "Preguntarle a Sofi", id: "sofi" }],
    },
    "Lo compro después": {
      text: untilText
        ? `Claro. Te lo separo hasta ${untilText}; después tu carrito queda guardado en este navegador.`
        : "Claro. Tu carrito queda guardado en este navegador para cuando quieras volver.",
      actions: [{ label: "Seguir con mi compra", id: "stay" }],
    },
    "Ya no lo necesito": {
      text: "Entendido. Si cambias de opinión, tu carrito queda guardado.",
      actions: [],
    },
  }
  const current = config[reason]
  return (
    <VpSheet title="Antes de irte" onClose={onClose}>
      <VpSofiBubble mood="determined">{current.text}</VpSofiBubble>
      {current.actions.length > 0 ? (
        <div className="vp-col" style={{ gap: 8 }}>
          {current.actions.map((act) => (
            <button
              key={act.id}
              type="button"
              className="vp-btn line"
              onClick={() => onAction(act.id)}
            >
              {act.label}
            </button>
          ))}
        </div>
      ) : null}
      <button
        type="button"
        className="vp-link"
        style={{ color: "var(--ink2)" }}
        disabled={busy}
        onClick={onRelease}
      >
        {busy ? "Liberando…" : "Igual, libéralo"}
      </button>
    </VpSheet>
  )
}

/** Hoja «Datos para tu factura» (`vitrina.src.html` líneas 626-628). */
export function InvoiceSheet({
  initial,
  maskedHint,
  saving,
  serverError,
  lookupUrl,
  onSave,
  onClose,
}: {
  initial: InvoiceDraft | null
  maskedHint?: { taxId: string; legalName: string; taxAddress: string; email: string } | null
  saving?: boolean
  serverError?: string | null
  lookupUrl?: string
  onSave: (draft: InvoiceDraft) => void
  onClose: () => void
}) {
  const [form, setForm] = useState<InvoiceDraft>({
    taxId: initial?.taxId ?? "",
    legalName: initial?.legalName ?? "",
    taxAddress: initial?.taxAddress ?? "",
    email: initial?.email ?? "",
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [rucNotice, setRucNotice] = useState("")

  const set = (key: keyof InvoiceDraft, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => {
      if (!prev[key]) return prev
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
  }
  async function lookup() {
    const taxId = form.taxId
    if (!lookupUrl || !isValidRuc(taxId)) return
    try {
      const response = await fetch(lookupUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ taxId }),
      })
      if (!response.ok) return
      const { taxpayer } = (await response.json()) as {
        taxpayer: { legalName: string; taxAddress: string | null; active: boolean } | null
      }
      if (!taxpayer) return
      setForm((previous) =>
        previous.taxId === taxId
          ? {
              ...previous,
              legalName: previous.legalName || taxpayer.legalName,
              taxAddress: previous.taxAddress || taxpayer.taxAddress || "",
            }
          : previous,
      )
      if (!taxpayer.active) setRucNotice("Este RUC no figura como activo en el padrón.")
    } catch {
      // La consulta es una ayuda. Los campos manuales siguen disponibles.
    }
  }

  return (
    <VpSheet title="Datos para tu factura" onClose={onClose}>
      {maskedHint && !initial ? (
        <p className="vp-muted">
          Tienes guardados los datos del RUC {maskedHint.taxId}. Escribe solo lo que quieras cambiar
          o deja vacío para usar esos mismos.
        </p>
      ) : null}
      <label className="vp-field" htmlFor="f-ruc">
        RUC
        <input
          id="f-ruc"
          inputMode="numeric"
          maxLength={11}
          placeholder={maskedHint?.taxId ?? "11 números"}
          value={form.taxId}
          onChange={(e) => {
            setRucNotice("")
            set("taxId", cleanRuc(e.target.value))
          }}
          onBlur={() => void lookup()}
        />
        {errors.taxId ? (
          <span className="mal" role="alert">
            {errors.taxId}
          </span>
        ) : null}
        {rucNotice ? (
          <span className="vp-muted" role="status">
            {rucNotice}
          </span>
        ) : null}
      </label>

      <label className="vp-field" htmlFor="f-razon">
        Razón social
        <input
          id="f-razon"
          maxLength={160}
          placeholder={maskedHint?.legalName ?? "Como figura en SUNAT"}
          value={form.legalName}
          onChange={(e) => set("legalName", e.target.value)}
        />
        {errors.legalName ? (
          <span className="mal" role="alert">
            {errors.legalName}
          </span>
        ) : null}
      </label>

      <label className="vp-field" htmlFor="f-dir">
        Dirección fiscal
        <input
          id="f-dir"
          maxLength={250}
          placeholder={maskedHint?.taxAddress ?? "Av., número, distrito"}
          value={form.taxAddress}
          onChange={(e) => set("taxAddress", e.target.value)}
        />
        {errors.taxAddress ? (
          <span className="mal" role="alert">
            {errors.taxAddress}
          </span>
        ) : null}
      </label>

      <label className="vp-field" htmlFor="f-correo">
        Correo
        <input
          id="f-correo"
          type="email"
          autoComplete="email"
          maxLength={254}
          placeholder={maskedHint?.email ?? "correo@empresa.com"}
          value={form.email}
          onChange={(e) => set("email", e.target.value)}
        />
        {errors.email ? (
          <span className="mal" role="alert">
            {errors.email}
          </span>
        ) : null}
      </label>

      {serverError ? (
        <p className="mal" role="alert">
          {serverError}
        </p>
      ) : null}

      <button
        type="button"
        className="vp-btn"
        disabled={saving}
        onClick={() => {
          const found = validateInvoiceForm(form, Boolean(maskedHint))
          if (Object.keys(found).length > 0) {
            setErrors(found)
            return
          }
          onSave({
            taxId: cleanRuc(form.taxId),
            legalName: form.legalName.trim(),
            taxAddress: form.taxAddress.trim(),
            email: form.email.trim(),
          })
        }}
      >
        {saving ? "Guardando…" : "Guardar datos"}
      </button>
    </VpSheet>
  )
}

/** Hoja «Otras formas de pagar» (`vitrina.src.html` líneas 619-622). */
export function OtherPaymentsSheet({
  methods,
  initialMethodId,
  deliveryType,
  currency,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  methods: PaymentOption[]
  initialMethodId?: string | null
  deliveryType?: string
  currency: string
  busy: boolean
  error?: string | null
  onConfirm: (method: PaymentOption, paysWithCents: number | null) => void
  onClose: () => void
}) {
  const [selectedId, setSelectedId] = useState(
    () => methods.find((m) => m.id === initialMethodId)?.id ?? methods[0]?.id ?? "",
  )
  const [paysWith, setPaysWith] = useState("")
  const [paysError, setPaysError] = useState<string | null>(null)
  const chosen = methods.find((m) => m.id === selectedId) ?? methods[0]
  const isCash = chosen?.kind === "cash" && chosen.collection === "on_delivery"
  const subtitleOf = (m: PaymentOption) => {
    if (m.collection === "on_delivery") {
      return deliveryType === "OnSitePickup" ? "Pagas al recoger" : "Pagas al recibir"
    }
    if (m.kind === "transfer") return "Subes la constancia"
    return "Subes la captura"
  }
  const noteOf = (m: PaymentOption | undefined) => {
    if (!m) return ""
    if (m.collection === "on_delivery") {
      return deliveryType === "OnSitePickup"
        ? "Al pedir, queda separado para que recojas y pagues en la tienda."
        : "Pagas al recibir tu pedido."
    }
    if (m.kind === "transfer") {
      return "Transfieres y subes la constancia, en foto o PDF. Nada se entrega sin el total pagado."
    }
    return `Pagas con ${m.name} y subes la captura. Nada se entrega sin el total pagado.`
  }

  return (
    <VpSheet title="Otras formas de pagar" onClose={onClose}>
      {methods.map((m) => {
        const on = m.id === chosen?.id
        return (
          <button
            key={m.id}
            type="button"
            className={cn("vp-op", on && "on")}
            onClick={() => {
              setSelectedId(m.id)
              setPaysError(null)
            }}
          >
            <i aria-hidden="true" />
            <span>
              <b>{m.name}</b>
              <span className="vp-muted">{subtitleOf(m)}</span>
            </span>
          </button>
        )
      })}

      {isCash ? (
        <label className="vp-field" htmlFor="f-cambio">
          ¿Con cuánto vas a pagar? (opcional)
          <input
            id="f-cambio"
            inputMode="decimal"
            maxLength={10}
            placeholder="Ej. 200"
            value={paysWith}
            onChange={(e) => {
              setPaysWith(e.target.value)
              setPaysError(null)
            }}
          />
          {paysError ? (
            <span className="mal" role="alert">
              {paysError}
            </span>
          ) : null}
        </label>
      ) : null}

      {chosen ? <p className="vp-muted">{noteOf(chosen)}</p> : null}

      {error ? (
        <p className="mal" role="alert">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        className="vp-btn"
        disabled={busy || !chosen}
        onClick={() => {
          if (!chosen) return
          const cents = isCash && paysWith.trim() ? centsOf(paysWith, currency) : null
          if (isCash && paysWith.trim() && cents === null) {
            setPaysError("Escribe solo el monto")
            return
          }
          onConfirm(chosen, cents)
        }}
      >
        {busy ? "Anotando tu pedido…" : "Continuar"}
      </button>
    </VpSheet>
  )
}
