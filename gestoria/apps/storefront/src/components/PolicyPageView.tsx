import { brandStyle } from "@gestoria/app/storefront/frames"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { VpFooter, VpHeader } from "@gestoria/app/storefront/product"
import { CustomerReturns, PolicyLink, PolicyText } from "@gestoria/app/storefront/returns"
import { homeHref } from "../lib/catalog"
import { useStorefront } from "./useStorefront"

/**
 * Las páginas «Cambios y devoluciones» y «Garantía» de la tienda en línea: arriba el resumen exacto
 * de la política (el mismo que ve en la ficha y en el carrito) y, debajo, el texto largo que se
 * escribió con ella. Nunca se pinta HTML: solo texto, con lo importante en negrita.
 */
export type PolicyPageKind = "returns" | "warranty"

export const POLICY_TITLES: Record<PolicyPageKind, string> = {
  returns: "Cambios y devoluciones",
  warranty: "Garantía",
}

export function PolicyPageView({
  store,
  kind,
}: {
  store: Showcase["store"]
  kind: PolicyPageKind
}) {
  const policy = store.returns
  const link = store.link ?? ""
  const { cart, ask } = useStorefront(link)
  if (!policy) return null
  const blocks = store.policyPages?.[kind] ?? null
  const other: PolicyPageKind = kind === "returns" ? "warranty" : "returns"
  const exceptions = kind === "warranty" ? (store.warrantyExceptions ?? []) : []
  return (
    <div className="sf-page">
      <div className="vv vp flow" style={brandStyle(store.color)}>
        <div className="tienda">
          <VpHeader
            store={store}
            longSubtitle
            categories={store.categories ?? []}
            homeHref="/"
            categoryHref={(c) => homeHref({ category: c })}
            onSearch={(q) => {
              if (q.trim().length >= 2) window.location.assign(homeHref({ q: q.trim() }))
            }}
            cartCount={cart.count}
            cartTotalCents={cart.totalCents}
            onOpenCart={() =>
              ask("El carrito todavía no está disponible en esta página.", "cart", { store: link })
            }
          />
          <main className="vp-main">
            <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 px-4 py-6 sm:px-6 sm:py-10">
              <a href="/" className="font-semibold no-underline">
                ← Volver a la tienda
              </a>
              <h1 className="m-0 text-[28px] font-extrabold sm:text-4xl">{POLICY_TITLES[kind]}</h1>
              <div className="rounded-2xl border border-current/15 bg-white p-4 sm:p-5">
                <CustomerReturns policy={policy} part={kind} open />
              </div>
              {blocks?.length ? (
                <article className="flex flex-col gap-2.5 text-base leading-relaxed sm:text-[17px]">
                  {blocks.map((block, i) =>
                    block.kind === "h" ? (
                      // biome-ignore lint/suspicious/noArrayIndexKey: el texto no cambia de orden
                      <h2 key={i} className="mt-2 mb-0 text-[22px] leading-tight font-extrabold sm:text-[26px]">
                        <PolicyText text={block.text} />
                      </h2>
                    ) : (
                      // biome-ignore lint/suspicious/noArrayIndexKey: el texto no cambia de orden
                      <p key={i} className="m-0">
                        <PolicyText text={block.text} />
                      </p>
                    ),
                  )}
                </article>
              ) : null}
              {exceptions.length ? (
                <section className="flex flex-col gap-3 rounded-2xl border border-current/15 bg-white p-4 sm:p-5">
                  <h2 className="m-0 text-[19px] font-bold">Productos con otra garantía</h2>
                  <ul className="m-0 flex list-none flex-col gap-3 p-0">
                    {exceptions.map((w, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: la lista no cambia de orden
                      <li key={i} className="flex flex-col gap-0.5">
                        <span className="font-semibold">
                          {w.name}
                          <span className="font-normal opacity-70">
                            {" · "}
                            {w.until ?? (w.on ? "con garantía propia" : "se vende sin garantía")}
                          </span>
                        </span>
                        <span className="leading-snug">
                          <PolicyText text={w.text} />
                        </span>
                        {w.more ? <span className="text-sm opacity-70">{w.more}</span> : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              <PolicyLink
                href={`/${other}`}
                lead={
                  kind === "returns"
                    ? "¿Te llegó fallado? Eso va por la garantía."
                    : "¿No te quedó o no te gustó? Eso es un cambio o una devolución."
                }
                label={kind === "returns" ? "Ver la garantía" : "Ver cambios y devoluciones"}
              />
              <a href="/" className="font-semibold">
                Seguir comprando
              </a>
            </div>
          </main>
          <VpFooter store={store} />
        </div>
      </div>
    </div>
  )
}
