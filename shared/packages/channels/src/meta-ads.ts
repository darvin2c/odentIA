import { identifier, type MetaConnection, read, rows, write } from "./meta-promotion-graph.js"

export interface MetaAdAccount {
  id: string
  currency: string
}
function accountPath(account: MetaAdAccount) {
  if (!/^act_\d+$/.test(account.id) || !/^[A-Z]{3}$/.test(account.currency))
    throw new Error("Cuenta de anuncios o moneda inválida")
  return account.id
}

/** https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group
 * La campaña queda en pausa hasta que la persona pida activarla. */
export function createMetaCampaign(
  c: MetaConnection,
  account: MetaAdAccount,
  name: string,
  reference: string,
  destination: "website" | "whatsapp" = "website",
) {
  return write(
    c,
    accountPath(account) + "/campaigns",
    {
      name,
      objective: destination === "website" ? "OUTCOME_TRAFFIC" : "OUTCOME_ENGAGEMENT",
      special_ad_categories: [],
      status: "PAUSED",
      is_adset_budget_sharing_enabled: false,
    },
    reference,
  )
}

export interface MetaAdSet {
  campaignId: string
  name: string
  budget: { minorUnits: number; currency: string }
  start: Date
  end: Date
  place: { country: string } | { cityKey: string } | { regionKey: string }
  destination?: { kind: "whatsapp"; pageId: string }
  ageMin: number
  ageMax: number
  gender: "all" | "men" | "women"
}

/** https://developers.facebook.com/docs/marketing-api/reference/ad-campaign
 * Presupuesto total en unidades menores de la cuenta. Por confirmar con Meta:
 * unidad aceptada por moneda y mínimo en PEN; no convertir ni imponer un mínimo local. */
export function createMetaAdSet(
  c: MetaConnection,
  account: MetaAdAccount,
  input: MetaAdSet,
  reference: string,
) {
  if (
    input.budget.currency !== account.currency ||
    !Number.isSafeInteger(input.budget.minorUnits) ||
    input.budget.minorUnits <= 0
  )
    throw new Error("Presupuesto o moneda inválidos para esta cuenta")
  if (!(input.end > input.start)) throw new Error("Fechas del anuncio inválidas")
  if (
    !Number.isInteger(input.ageMin) ||
    !Number.isInteger(input.ageMax) ||
    input.ageMin > input.ageMax
  )
    throw new Error("Edades del público inválidas")
  const place = input.place
  const locations =
    "country" in place
      ? { countries: [place.country] }
      : "cityKey" in place
        ? { cities: [{ key: place.cityKey }] }
        : { regions: [{ key: place.regionKey }] }
  return write(
    c,
    accountPath(account) + "/adsets",
    {
      name: input.name,
      campaign_id: identifier(input.campaignId),
      lifetime_budget: input.budget.minorUnits,
      start_time: input.start.toISOString(),
      end_time: input.end.toISOString(),
      billing_event: "IMPRESSIONS",
      bid_strategy: "LOWEST_COST_WITHOUT_CAP",
      status: "PAUSED",
      ...(input.destination
        ? {
            destination_type: "WHATSAPP",
            optimization_goal: "CONVERSATIONS",
            promoted_object: { page_id: identifier(input.destination.pageId) },
          }
        : { destination_type: "WEBSITE", optimization_goal: "LINK_CLICKS" }),
      targeting: {
        targeting_automation: { advantage_audience: 0 },
        geo_locations: locations,
        age_min: input.ageMin,
        age_max: input.ageMax,
        ...(input.gender !== "all" && { genders: [input.gender === "men" ? 1 : 2] }),
      },
    },
    reference,
  )
}

/** https://developers.facebook.com/docs/marketing-api/reference/ad-creative */
export function createMetaAdCreative(
  c: MetaConnection,
  account: MetaAdAccount,
  name: string,
  source:
    | { pagePostId: string }
    | { instagramMediaId: string; instagramUserId: string; pageId: string },
  reference: string,
  destination?: { kind: "website"; link: string } | { kind: "whatsapp" },
) {
  const story =
    "pagePostId" in source
      ? { object_story_id: identifier(source.pagePostId) }
      : {
          source_instagram_media_id: identifier(source.instagramMediaId),
          instagram_user_id: identifier(source.instagramUserId),
          object_id: identifier(source.pageId),
        }
  const action =
    destination?.kind === "website"
      ? { type: "SHOP_NOW", value: { link: destination.link } }
      : destination?.kind === "whatsapp"
        ? { type: "WHATSAPP_MESSAGE", value: { app_destination: "WHATSAPP" } }
        : undefined
  return write(
    c,
    accountPath(account) + "/adcreatives",
    { name, ...story, ...(action && { call_to_action: action }) },
    reference,
  )
}

/** https://developers.facebook.com/docs/marketing-api/reference/adgroup */
export function createMetaAd(
  c: MetaConnection,
  account: MetaAdAccount,
  name: string,
  adSetId: string,
  creativeId: string,
  reference: string,
) {
  return write(
    c,
    accountPath(account) + "/ads",
    {
      name,
      adset_id: identifier(adSetId),
      creative: { creative_id: identifier(creativeId) },
      status: "PAUSED",
    },
    reference,
  )
}

export async function setMetaAdStatus(
  c: MetaConnection,
  account: MetaAdAccount,
  id: string,
  status: "PAUSED" | "ACTIVE",
  reference: string,
) {
  const owner = await read(c, identifier(id), { fields: "account_id" })
  if (owner.account_id !== accountPath(account).slice(4))
    throw new Error("El anuncio pertenece a otra cuenta")
  return write(c, identifier(id), { status }, reference, "facebook", id)
}

export async function readMetaAdStatus(c: MetaConnection, id: string) {
  const row = await read(c, identifier(id), { fields: "configured_status,effective_status" })
  if (typeof row.configured_status !== "string" || typeof row.effective_status !== "string")
    throw new Error("Meta no confirmó el estado del anuncio")
  return { configured: row.configured_status, effective: row.effective_status }
}

/** https://developers.facebook.com/docs/marketing-api/insights
 * Gasto decimal tal como llega, junto con la moneda que reporta esa fila.
 * Por confirmar en una cuenta real: moneda reportada y atraso de actualización. */
export async function readDailyAdInsights(
  c: MetaConnection,
  campaignId: string,
  since: string,
  until: string,
) {
  const data = await rows(c, identifier(campaignId) + "/insights", {
    fields: "date_start,spend,account_currency,impressions,clicks",
    time_increment: "1",
    time_range: JSON.stringify({ since, until }),
  })
  return data.map((row) => {
    if (
      typeof row.date_start !== "string" ||
      typeof row.account_currency !== "string" ||
      !/^[A-Z]{3}$/.test(row.account_currency) ||
      typeof row.spend !== "string" ||
      !/^\d+(\.\d+)?$/.test(row.spend)
    )
      throw new Error("Meta respondió sin el gasto diario y su moneda")
    function count(value: unknown) {
      if (value == null) return null
      if (typeof value !== "string" || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
        throw new Error("Métrica diaria de Meta incompleta")
      return Number(value)
    }
    return {
      date: row.date_start,
      spend: { amount: row.spend, currency: row.account_currency },
      impressions: count(row.impressions),
      clicks: count(row.clicks),
    }
  })
}
