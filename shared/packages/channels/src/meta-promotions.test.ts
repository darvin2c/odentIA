import { describe, expect, it, vi } from "vitest"
import fixtures from "./__fixtures__/meta-promotions.json"
import {
  buildInstagramLoginUrl,
  createInstagramContainer,
  createMetaAd,
  createMetaAdCreative,
  createMetaAdSet,
  createMetaCampaign,
  instagramPermissions,
  listMetaAdAccounts,
  type MetaAdSet,
  publishInstagramContainer,
  publishPagePost,
  readDailyAdInsights,
  readFacebookPermissions,
  readInstagramContainer,
  readMetaAdStatus,
  readPagePost,
  readPhotoPostId,
  readPostInsights,
  setMetaAdStatus,
} from "./index.js"

function connection(...responses: unknown[]) {
  const fetch = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
    const response = responses.shift()
    if (response instanceof Error) throw response
    if (response === undefined) throw new Error("Llamada inesperada")
    return response instanceof Response ? response : Response.json(response)
  })
  return { fetch, token: "clave-de-ejemplo" }
}
const account = { id: "act_42", currency: "JPY" }
const set: MetaAdSet = {
  name: "Oferta",
  campaignId: "100",
  budget: { currency: "JPY", minorUnits: 4000 },
  start: new Date("2026-11-30T12:00Z"),
  end: new Date("2026-12-03T12:00Z"),
  place: { cityKey: "123" },
  ageMin: 20,
  ageMax: 50,
  gender: "women",
}

describe("promociones en Meta", () => {
  it("habilita publicar con los permisos para crear en el feed y subir fotos", async () => {
    const data = { ...fixtures.permissions.data, granular_scopes: [] }
    const result = await readFacebookPermissions(connection({ data }), "clave", { pageId: "12" })
    expect(result.pagePublish).toBe(true)
  })
  it("usa solo permisos concedidos para el activo y separa lectura de administración", async () => {
    const c = connection(fixtures.permissions, fixtures.accounts, fixtures.next)
    expect(await readFacebookPermissions(c, "clave-de-pagina", { pageId: "12" })).toMatchObject({
      pageMessages: true,
      pagePublish: false,
      manageAds: false,
    })
    expect(await listMetaAdAccounts(c)).toEqual([
      { ...account, name: "Tienda", canAdvertise: false, canRead: true },
    ])
    const last = new URL(String(c.fetch.mock.calls[2]?.[0]))
    expect(last.host).toBe("graph.facebook.com")
    expect(last.searchParams.get("after")).toBe("pagina2")
    expect(last.searchParams.has("access_token")).toBe(false)
    const url = buildInstagramLoginUrl(
      { appId: "1" },
      { redirectUri: "https://example.org", state: "abc", publish: true },
    )
    expect(new URL(url).searchParams.get("scope")?.split(",")).toEqual([
      "instagram_business_basic",
      "instagram_business_manage_messages",
      "instagram_business_content_publish",
    ])
    expect(instagramPermissions(["instagram_business_basic"])).toMatchObject({
      publish: false,
      insights: false,
    })
  })

  it("publica texto y enlaces y conserva el id de la publicación de una foto programada", async () => {
    const c = connection(fixtures.post, fixtures.post, fixtures.photo, fixtures.scheduled)
    await publishPagePost(c, "12", { kind: "text", message: "Oferta" }, "p1")
    await publishPagePost(
      c,
      "12",
      { kind: "link", message: "Oferta", link: "https://example.org" },
      "p2",
    )
    expect(
      await publishPagePost(
        c,
        "12",
        { kind: "photo", message: "Oferta", url: "https://example.org/a.jpg" },
        "p3",
        set.start,
      ),
    ).toMatchObject({ state: "accepted", id: "12_201" })
    expect(JSON.parse(String(c.fetch.mock.calls[2]?.[1]?.body))).toMatchObject({
      published: false,
      scheduled_publish_time: set.start.getTime() / 1000,
    })
    expect(await readPagePost(c, "12_201")).toMatchObject({ published: false })
  })

  it.each(["instagram", "facebook"] as const)(
    "crea el contenedor y verifica la publicación con login %s",
    async (login) => {
      const c = connection(
        fixtures.campaign,
        fixtures.ready,
        fixtures.ad,
        fixtures.published,
        fixtures.igMetrics,
        fixtures.fbMetrics,
      )
      expect(
        await createInstagramContainer(c, login, "12", "https://example.org/a.jpg", "Oferta", "p4"),
      ).toMatchObject({ state: "accepted", id: "100" })
      expect(await readInstagramContainer(c, login, "100")).toBe("FINISHED")
      expect(await publishInstagramContainer(c, login, "12", "100", "p4")).toMatchObject({
        id: "103",
      })
      expect(await readInstagramContainer(c, login, "100")).toBe("PUBLISHED")
      expect(await readPostInsights(c, { channel: "instagram", login }, "103")).toEqual({
        views: 0,
        reactions: 7,
      })
      expect(new URL(String(c.fetch.mock.calls[0]?.[0])).host).toBe("graph." + login + ".com")
      expect(await readPostInsights(c, { channel: "facebook" }, "12_201")).toEqual({
        views: null,
        reactions: 5,
      })
    },
  )

  it("arma el anuncio en cuatro pasos y distingue revisión, activación y gasto", async () => {
    const c = connection(
      fixtures.campaign,
      fixtures.set,
      fixtures.creative,
      fixtures.ad,
      { account_id: "42" },
      fixtures.updated,
      { account_id: "42" },
      fixtures.updated,
      fixtures.review,
      fixtures.daily,
    )
    expect(await createMetaCampaign(c, account, "Oferta", "a1")).toMatchObject({
      state: "accepted",
      id: "100",
    })
    expect(await createMetaAdSet(c, account, set, "a1")).toMatchObject({ id: "101" })
    const body = JSON.parse(String(c.fetch.mock.calls[1]?.[1]?.body))
    expect(body).toMatchObject({
      campaign_id: "100",
      lifetime_budget: 4000,
      end_time: set.end.toISOString(),
      targeting: {
        age_min: 20,
        age_max: 50,
        genders: [2],
        geo_locations: { cities: [{ key: "123" }] },
      },
    })
    expect(
      await createMetaAdCreative(c, account, "Oferta", { pagePostId: "12_201" }, "a1"),
    ).toMatchObject({ id: "102" })
    expect(await createMetaAd(c, account, "Oferta", "101", "102", "a1")).toMatchObject({
      id: "103",
    })
    for (const status of ["PAUSED", "ACTIVE"] as const)
      expect(await setMetaAdStatus(c, account, "100", status, "a1")).toMatchObject({
        state: "accepted",
      })
    expect(await readMetaAdStatus(c, "103")).toEqual({
      configured: "ACTIVE",
      effective: "PENDING_REVIEW",
    })
    expect(await readDailyAdInsights(c, "100", "2026-11-30", "2026-12-03")).toEqual([
      {
        date: "2026-11-30",
        spend: { amount: "72", currency: "JPY" },
        impressions: 340,
        clicks: 21,
      },
    ])
  })

  it("compara la cuenta antes de activar y conserva la pista de una foto sin post_id", async () => {
    const c = connection({ account_id: "43" }, { id: "200" }, { page_story_id: "12_201" })
    await expect(setMetaAdStatus(c, account, "103", "ACTIVE", "a1")).rejects.toThrow("otra cuenta")
    expect(c.fetch).toHaveBeenCalledTimes(1)
    expect(
      await publishPagePost(
        c,
        "12",
        { kind: "photo", message: "Oferta", url: "https://example.org/a.jpg" },
        "p1",
      ),
    ).toMatchObject({ state: "unknown", photoId: "200" })
    expect(await readPhotoPostId(c, "200")).toBe("12_201")
  })

  it("distingue los permisos granulares de la página, Instagram y la cuenta publicitaria", async () => {
    const scopes = [
      "instagram_basic",
      "instagram_content_publish",
      "pages_read_engagement",
      "ads_management",
    ]
    const data = {
      is_valid: true,
      scopes,
      granular_scopes: scopes.map((scope, i) => ({
        scope,
        target_ids: [["25", "25", "12", "42"][i]],
      })),
    }
    const c = connection({ data }, { data })
    expect(
      await readFacebookPermissions(c, "clave", {
        pageId: "12",
        instagramId: "25",
        adAccountId: account.id,
      }),
    ).toMatchObject({ instagramPublish: true, manageAds: true })
    expect(
      await readFacebookPermissions(c, "clave", { pageId: "13", instagramId: "25" }),
    ).toMatchObject({ instagramPublish: false, manageAds: false })
  })

  it("arma el anuncio para WhatsApp en pausa y con la llamada a la acción correspondiente", async () => {
    const c = connection(fixtures.campaign, fixtures.set, fixtures.creative, fixtures.ad)
    await createMetaCampaign(c, account, "Oferta", "a2", "whatsapp")
    await createMetaAdSet(
      c,
      account,
      { ...set, destination: { kind: "whatsapp", pageId: "12" } },
      "a2",
    )
    await createMetaAdCreative(
      c,
      account,
      "Oferta",
      { instagramMediaId: "20", instagramUserId: "25", pageId: "12" },
      "a2",
      { kind: "whatsapp" },
    )
    await createMetaAd(c, account, "Oferta", "101", "102", "a2")
    const bodies = c.fetch.mock.calls.map((call) => JSON.parse(String(call[1]?.body)))
    expect(bodies[0]).toMatchObject({ status: "PAUSED", objective: "OUTCOME_ENGAGEMENT" })
    expect(bodies[1]).toMatchObject({
      status: "PAUSED",
      destination_type: "WHATSAPP",
      promoted_object: { page_id: "12" },
    })
    expect(bodies[2]).toMatchObject({
      source_instagram_media_id: "20",
      call_to_action: { type: "WHATSAPP_MESSAGE" },
    })
    expect(bodies[3]).toMatchObject({ status: "PAUSED" })
  })

  it("impide enviar un presupuesto de otra moneda o fraccionario", () => {
    const c = connection()
    for (const budget of [
      { minorUnits: 100, currency: "PEN" },
      { minorUnits: 1.5, currency: "JPY" },
    ]) {
      expect(() => createMetaAdSet(c, account, { ...set, budget }, "a1")).toThrow("Presupuesto")
    }
    expect(c.fetch).not.toHaveBeenCalled()
  })

  it("guarda la referencia y no reintenta ante una respuesta ambigua", async () => {
    for (const response of [
      new Error("clave-de-ejemplo"),
      {},
      new Response("clave-de-ejemplo", { status: 503 }),
    ]) {
      const c = connection(response)
      const result = await createMetaCampaign(c, account, "Oferta", "a7")
      expect(result).toMatchObject({ state: "unknown", reference: "a7", path: "act_42/campaigns" })
      expect(JSON.stringify(result)).not.toContain(c.token)
      expect(c.fetch).toHaveBeenCalledTimes(1)
    }
    const c = connection({ account_id: "42" }, Response.json(fixtures.denied, { status: 403 }))
    expect(await setMetaAdStatus(c, account, "103", "PAUSED", "a7")).toMatchObject({
      state: "rejected",
      code: 200,
    })
  })

  it("el límite de ritmo y el bloqueo temporal (368) no son duda: Meta no hizo nada", async () => {
    for (const code of [4, 17, 32, 613, 80001, 80004, 368]) {
      const c = connection(Response.json({ error: { code, message: "x", is_transient: true } }, { status: 400 }))
      expect(await createMetaCampaign(c, account, "Oferta", "a7")).toMatchObject({ state: "rejected", code })
    }
  })
})
