import {
  type Db,
  isOwnIndustry,
  type ProductIndustry,
  product,
  store,
  storeLink,
  storeReturnPolicy,
  storeWhatsappProfile,
} from "@gestoria/db"
import {
  type ChannelAdapterDeps,
  ICE_BREAKER_LENGTH_MAX,
  ICE_BREAKERS_MAX,
  setWhatsAppIceBreakers,
  updateWhatsAppProfile,
} from "@odentia/channels"
import { and, count, desc, eq } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { INDUSTRIES } from "./industries.js"
import { inStore } from "./stores.js"

/**
 * El perfil y las frases para empezar del WhatsApp de la tienda (lienzo «WhatsApp: lo que nos
 * falta», tablero 03, pantallas E y F; decisión 5). Por tienda, y solo si la tienda quiere: al
 * conectar se proponen, y se cambian, quitan o apagan en Integraciones › WhatsApp, no en Sofi
 * (son del número de WhatsApp: no existen en Instagram ni en la web).
 *
 * - El perfil sale de lo que la tienda ya guardó (su nombre, su rubro y su página): no se escribe
 *   dos veces. El nombre lo muestra WhatsApp tal como lo aprobó Meta.
 * - Con la app WhatsApp Business en el celular, Meta puede no dejar escribirlo: entonces la
 *   pantalla dice «cópialo en tu app» y nada falla. SIN PROBAR CONTRA META.
 */

/** Las frases sugeridas: salen de lo que la tienda vende y de lo que tiene, no son iguales para todas. */
export function suggestedIceBreakers(facts: {
  industry: ProductIndustry | null
  hasReturnPolicy: boolean
}): string[] {
  const sized = facts.industry === "footwear" || facts.industry === "clothing"
  return [
    "Ver lo nuevo",
    sized ? "¿Tienen mi talla?" : "¿Lo tienen disponible?",
    "¿Dónde está mi pedido?",
    facts.hasReturnPolicy ? "Cambios y devoluciones" : "¿Cómo puedo pagar?",
  ]
}

/** El rubro del perfil, con la lista cerrada de Meta (`vertical`). */
const VERTICAL: Record<ProductIndustry, string> = {
  footwear: "APPAREL",
  clothing: "APPAREL",
  cosmetics: "BEAUTY",
  technology: "RETAIL",
  home: "RETAIL",
  accessories: "APPAREL",
  food: "GROCERY",
  baby: "RETAIL",
  pets: "RETAIL",
}

export interface StoreProfileFacts {
  name: string
  industry: ProductIndustry | null
  industryLabel: string | null
  website: string | null
  hasReturnPolicy: boolean
  iceBreakers: string[] | null
  appliedAt: Date | null
  problem: string | null
}

/** Lo que la tienda ya guardó y sirve para su perfil, con lo que eligió de las frases. */
export async function profileFactsIn(tx: Db, storeId: string): Promise<StoreProfileFacts> {
  const [shop] = await tx
    .select({ name: store.name, publicName: store.publicName })
    .from(store)
    .where(eq(store.id, storeId))
  const [main] = await tx
    .select({ industry: product.industry, n: count() })
    .from(product)
    .where(eq(product.storeId, storeId))
    .groupBy(product.industry)
    .orderBy(desc(count()))
    .limit(1)
  const [link] = await tx
    .select({ name: storeLink.name })
    .from(storeLink)
    .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
  const [policy] = await tx
    .select({ n: count() })

    .from(storeReturnPolicy)
    .where(eq(storeReturnPolicy.storeId, storeId))
  const [saved] = await tx
    .select()
    .from(storeWhatsappProfile)
    .where(eq(storeWhatsappProfile.storeId, storeId))
  // Un tipo propio de la tienda («Velas») no es una categoría de WhatsApp: queda sin categoría.
  const raw = (main?.industry as string | null | undefined) ?? null
  const industry = raw && !isOwnIndustry(raw) ? (raw as ProductIndustry) : null
  return {
    name: shop?.publicName || shop?.name || "",
    industry,
    industryLabel: industry ? INDUSTRIES[industry].label : null,
    website: link ? `https://${link.name}.gestoria24.com` : null,
    hasReturnPolicy: Number(policy?.n ?? 0) > 0,
    iceBreakers: saved?.iceBreakers ?? null,
    appliedAt: saved?.appliedAt ?? null,
    problem: saved?.problem ?? null,
  }
}

/** Las frases que valen hoy: las que eligió la tienda o, si nunca eligió, las sugeridas. */
export const iceBreakersOf = (facts: StoreProfileFacts) =>
  facts.iceBreakers ?? suggestedIceBreakers(facts)

/** Lo que ve la pantalla de «Perfil y frases». */
export function profileView(facts: StoreProfileFacts) {
  return {
    profile: { name: facts.name, industry: facts.industryLabel, website: facts.website },
    iceBreakers: iceBreakersOf(facts),
    suggested: suggestedIceBreakers(facts),
    chosen: facts.iceBreakers !== null,
    applied: facts.appliedAt ? facts.appliedAt.toISOString() : null,
    problem: facts.problem,
  }
}

const phrase = z
  .string()
  .trim()
  .min(2, "Escribe la frase")
  .max(ICE_BREAKER_LENGTH_MAX, `Hasta ${ICE_BREAKER_LENGTH_MAX} letras`)

export const profileInput = z.object({
  /** Las frases; vacío: ninguna. Nulo: volver a las sugeridas. */
  iceBreakers: z
    .array(phrase)
    .max(ICE_BREAKERS_MAX, `Hasta ${ICE_BREAKERS_MAX} frases`)
    .nullable()
    .refine((list) => !list || new Set(list.map((p) => p.toLowerCase())).size === list.length, {
      message: "Hay dos frases iguales",
    }),
})

/** Guarda lo que eligió la tienda. Escribirlo en WhatsApp lo hace `applyProfile`. */
export async function saveProfile(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof profileInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const row = {
      iceBreakers: input.iceBreakers,
      updatedBy: person.userId,
      updatedAt: new Date(),
    }
    await tx
      .insert(storeWhatsappProfile)
      .values({ storeId, ...row })
      .onConflictDoUpdate({ target: storeWhatsappProfile.storeId, set: row })
    return profileView(await profileFactsIn(tx, storeId))
  })
}

/**
 * Escribe el perfil y las frases en WhatsApp con la clave del número y anota cómo quedó (lo anota
 * el sistema: lo que dijo Meta no es de nadie). Nunca lanza.
 */
export async function applyProfile(
  ownerDb: Db,
  storeId: string,
  config: Record<string, unknown>,
  deps: ChannelAdapterDeps,
): Promise<{ ok: boolean; problem: string | null }> {
  const facts = await profileFactsIn(ownerDb, storeId)
  let problem: string | null = null
  try {
    if (facts.website || facts.industry) {
      const profile = await updateWhatsAppProfile(
        config,
        {
          ...(facts.website ? { websites: [facts.website] } : {}),
          ...(facts.industry ? { vertical: VERTICAL[facts.industry] } : {}),
        },
        deps,
      )
      if (!profile.ok) problem = profile.reason
    }
    const prompts = await setWhatsAppIceBreakers(config, iceBreakersOf(facts), deps)
    if (!prompts.ok) problem ??= prompts.reason
  } catch (error) {
    problem = error instanceof Error ? error.message : "Meta no respondió"
  }
  const row = {
    appliedAt: problem ? null : new Date(),
    problem: problem ? problem.slice(0, 300) : null,
  }
  await ownerDb
    .insert(storeWhatsappProfile)
    .values({ storeId, iceBreakers: facts.iceBreakers, updatedBy: "system:whatsapp", ...row })
    .onConflictDoUpdate({ target: storeWhatsappProfile.storeId, set: row })
  return { ok: !problem, problem }
}
