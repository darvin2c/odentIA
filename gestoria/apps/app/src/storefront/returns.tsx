import { Check, CircleAlert, RotateCcw, X } from "lucide-react"
import type { ReactNode } from "react"
import type { CustomerLine, CustomerPolicy, CustomerWarranty } from "../lib/return-policy"

/**
 * Lo que lee la clienta de cambios y devoluciones (lienzo «Cambios y devoluciones, en dos», tablero
 * 06): siempre las mismas tres líneas (cambio, devolución y si vino fallado), en el mismo orden, cada una con su sí o no, hasta cuándo y
 * lo que cuesta en negrita. El texto lo arma el servidor; aquí solo se pinta. Lo usan la tienda en
 * línea, la página del pedido y la pantalla de la tienda («Así lo leerá tu clienta»).
 */

/** Un texto con lo que cuesta entre `**`: lo pinta en negrita, sin interpretar nada más. */
export function PolicyText({ text }: { text: string }) {
  const parts = text.split("**")
  return (
    <>
      {parts.map((part, i) =>
        // Los pares son texto; los impares, lo que iba entre `**`.
        // biome-ignore lint/suspicious/noArrayIndexKey: el texto no cambia de orden
        i % 2 ? <b key={i}>{part}</b> : <span key={i}>{part}</span>,
      )}
    </>
  )
}

/** Una línea: ✓ o ✕, su nombre con su plazo, la frase y la segunda línea más chica. */
export function PolicyLine({ line, aside }: { line: CustomerLine; aside?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${line.on ? "bg-emerald-600 text-white" : "bg-neutral-200 text-neutral-600"}`}
      >
        {line.on ? (
          <Check className="size-3.5" aria-hidden />
        ) : (
          <X className="size-3.5" aria-hidden />
        )}
        <span className="sr-only">{line.on ? "Sí" : "No"}</span>
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2 font-semibold">
          {line.title}
          {line.until ? <span className="font-normal opacity-70">· {line.until}</span> : null}
          {aside}
        </span>
        <span className="text-[0.95em] leading-snug">
          <PolicyText text={line.text} />
        </span>
        {line.more ? (
          <span className="text-[0.85em] leading-snug opacity-70">{line.more}</span>
        ) : null}
      </div>
    </li>
  )
}

/** Un enlace a una de las páginas de la tienda, que no se corta en el celular: en columna si no cabe. */
export function PolicyLink({ href, lead, label }: { href: string; lead: string; label: string }) {
  return (
    <a
      href={href}
      className="flex flex-col items-start gap-1.5 rounded-2xl border border-current/15 bg-black/[0.03] px-4 py-3 no-underline sm:flex-row sm:items-center sm:justify-between sm:gap-3"
    >
      <span className="leading-snug">{lead}</span>
      <b className="whitespace-nowrap underline underline-offset-2">{label} →</b>
    </a>
  )
}

/** La garantía de un producto como una línea: su nombre con su plazo, o «se vende sin garantía». */
function warrantyLine(w: CustomerWarranty): CustomerLine {
  return {
    key: "fault",
    on: w.on,
    title: w.name,
    until: w.until ?? (w.on ? null : "se vende sin garantía"),
    text: w.text,
    more: w.more,
  }
}

/**
 * La política completa, como la lee la clienta, en dos partes: «Si no te quedó o no te gustó» (cambio,
 * devolución, cómo devolverlo y los productos con otra regla) y «Si te llegó fallado» (la garantía: la de
 * cada producto si se conoce, la de la tienda si no). `part` muestra solo una (las páginas de la tienda
 * ponen arriba la que les toca). `open` la muestra ya abierta (en el pedido y en las páginas). Con
 * `returnsHref` y `warrantyHref` (solo en la tienda en línea) cada parte lleva a su página.
 */
export function CustomerReturns({
  policy,
  open = false,
  className = "",
  part = "all",
  warranties,
  returnsHref,
  warrantyHref,
}: {
  policy: CustomerPolicy
  open?: boolean
  className?: string
  part?: "all" | "returns" | "warranty"
  /** La garantía de lo que se mira o compró; sin ella, la de la tienda (o la que trae la política). */
  warranties?: CustomerWarranty[] | null
  returnsHref?: string
  warrantyHref?: string
}) {
  const notFit = policy.lines.filter((l) => l.key !== "fault")
  const fault = policy.lines.find((l) => l.key === "fault")
  const own = warranties ?? policy.warranties ?? null
  const faultLines: CustomerLine[] = own?.length ? own.map(warrantyLine) : fault ? [fault] : []
  const showReturns = part !== "warranty"
  const showWarranty = part !== "returns" && faultLines.length > 0
  const extra = (
    <div className="flex flex-col gap-3">
      <p className="flex gap-3">
        <RotateCcw className="mt-0.5 size-5 shrink-0 opacity-70" aria-hidden />
        <span>
          <b className="block">Cómo lo devuelves</b>
          {policy.how}
        </span>
      </p>
      {policy.rules ? (
        <p className="flex gap-3">
          <CircleAlert className="mt-0.5 size-5 shrink-0 opacity-70" aria-hidden />
          <span>
            <b className="block">Productos con otra regla</b>
            {policy.rules}
          </span>
        </p>
      ) : null}
    </div>
  )
  return (
    <section
      className={`flex flex-col gap-3 text-sm ${className}`}
      aria-label={part === "warranty" ? "Garantía" : "Cambios y devoluciones"}
    >
      {part === "all" ? <h2 className="text-base font-semibold">Cambios y devoluciones</h2> : null}
      {showReturns ? (
        <>
          <p className="font-medium opacity-80">Si no te quedó o no te gustó</p>
          <ul className="flex flex-col gap-3">
            {notFit.map((line) => (
              <PolicyLine key={line.key} line={line} />
            ))}
          </ul>
          {open ? (
            extra
          ) : (
            <details className="group">
              <summary className="min-h-11 cursor-pointer content-center font-medium underline underline-offset-2">
                Ver cómo devolverlo{policy.rules ? " y los productos con otra regla" : ""}
              </summary>
              <div className="pt-2">{extra}</div>
            </details>
          )}
          {returnsHref ? (
            <PolicyLink
              href={returnsHref}
              lead="Todo sobre cambios y devoluciones"
              label="Ver la política completa"
            />
          ) : null}
        </>
      ) : null}
      {showWarranty ? (
        <>
          <p className={`font-medium opacity-80 ${showReturns ? "border-t pt-3" : ""}`}>
            Si te llegó fallado
          </p>
          <ul className="flex flex-col gap-3">
            {faultLines.map((line, i) => (
              <PolicyLine key={`${line.title}-${i}`} line={line} />
            ))}
          </ul>
          {warrantyHref ? (
            <PolicyLink
              href={warrantyHref}
              lead="Qué cubre y cómo la pides"
              label="Ver la garantía"
            />
          ) : null}
        </>
      ) : null}
      {policy.note && showReturns ? (
        <p className="rounded-lg bg-neutral-100 px-3 py-2">
          <b className="block">Nota de la tienda</b>
          {policy.note}
        </p>
      ) : null}
      <p className="text-[0.85em] opacity-70">{policy.footer}</p>
    </section>
  )
}

/** El resumen del carrito, después del titular del cambio: la devolución, en una línea. */
export function returnsInBrief(policy: CustomerPolicy): string {
  const back = policy.lines.find((l) => l.key === "return")
  return back?.on ? `Devolución ${back.until ?? ""}.`.replace(" .", ".") : "Sin devolución."
}
