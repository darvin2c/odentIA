import { metaFeaturePermissions as P } from "@odentia/channels"

/** Lo que gestorIA necesita saber de cada conexión de la tienda con Meta. */
export interface MetaConnectionScopes {
  channel: "instagram" | "messenger"
  scopes: readonly string[]
  adAccountId: string | null
}

const has = (row: MetaConnectionScopes, list: readonly string[]) =>
  list.every((scope) => row.scopes.includes(scope))

/**
 * Qué puede hacer la tienda en Meta según los permisos que dio (`social_connection.scopes`), no por
 * un interruptor aparte (decisión D16): publicar en la página, publicar en Instagram, anunciar y
 * leer los números. Sin conexión o sin permisos, todo queda apagado.
 */
export function metaFeatures(rows: readonly MetaConnectionScopes[]) {
  const facebook = rows.find((r) => has(r, P.pagePublish))
  const instagram = rows.find((r) => r.channel === "instagram" && has(r, P.instagramPublish))
  const ads = rows.find((r) => r.adAccountId && has(r, P.manageAds) && has(r, P.readAds))
  return {
    connected: rows.length > 0,
    facebookPublish: Boolean(facebook),
    instagramPublish: Boolean(instagram),
    facebookInsights: rows.some((r) => has(r, P.pageInsights)),
    instagramInsights: rows.some((r) => r.channel === "instagram" && has(r, P.instagramInsights)),
    ads: Boolean(ads),
    adAccountId: ads?.adAccountId ?? rows.find((r) => r.adAccountId)?.adAccountId ?? null,
  }
}
export type MetaFeatures = ReturnType<typeof metaFeatures>

/** La conexión que sirve para cada cosa (la primera que tiene sus permisos). */
export function pickConnections<T extends MetaConnectionScopes>(rows: readonly T[]) {
  return {
    facebook: rows.find((r) => has(r, P.pagePublish)),
    instagram: rows.find((r) => r.channel === "instagram" && has(r, P.instagramPublish)),
    ads: rows.find((r) => r.adAccountId && has(r, P.manageAds) && has(r, P.readAds)),
    facebookInsights: rows.find((r) => has(r, P.pageInsights)),
    instagramInsights: rows.find((r) => r.channel === "instagram" && has(r, P.instagramInsights)),
  }
}
