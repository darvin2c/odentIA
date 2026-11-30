import { identifier, type MetaConnection, object, read, rows } from "./meta-promotion-graph.js"

/** Para configurar el config_id correspondiente de Facebook Login for Business.
 * https://developers.facebook.com/docs/facebook-login/facebook-login-for-business
 * https://developers.facebook.com/docs/pages-api/posts
 * https://developers.facebook.com/docs/marketing-api/get-started/authorization */
export const metaFeaturePermissions = {
  pageMessages: ["pages_messaging"],
  // Requisitos de «Creating» para feed y fotos, incluida la selección de página:
  // https://developers.facebook.com/docs/graph-api/reference/page/feed/#publish
  // https://developers.facebook.com/docs/graph-api/reference/page/photos/#Creating
  pagePublish: ["pages_manage_posts", "pages_read_engagement", "pages_show_list"],
  pageInsights: ["read_insights", "pages_read_engagement"],
  instagramMessages: ["instagram_basic", "instagram_manage_messages"],
  instagramPublish: ["instagram_basic", "instagram_content_publish", "pages_read_engagement"],
  instagramInsights: ["instagram_basic", "instagram_manage_insights", "pages_read_engagement"],
  manageAds: ["ads_management"],
  readAds: ["ads_read"],
} as const

/** Examina la clave concreta de la página o del usuario. Cada permiso granular
 * debe incluir el activo elegido. https://developers.facebook.com/docs/graph-api/reference/debug_token/ */
export async function readFacebookPermissions(
  app: MetaConnection,
  inputToken: string,
  targets: { pageId?: string; instagramId?: string; adAccountId?: string },
) {
  const page = targets.pageId && identifier(targets.pageId)
  const instagram = targets.instagramId && identifier(targets.instagramId)
  const account = targets.adAccountId && identifier(targets.adAccountId.replace(/^act_/, ""))
  const response = await read(app, "debug_token", { input_token: inputToken })
  const data = object(response.data)
  const granular = Array.isArray(data.granular_scopes) ? data.granular_scopes.map(object) : []
  const granted = new Set<string>()
  if (
    data.is_valid === true &&
    Array.isArray(data.scopes) &&
    (!data.profile_id || data.profile_id === page)
  ) {
    for (const scope of data.scopes) {
      if (typeof scope !== "string") continue
      const targetId = scope.startsWith("ads_")
        ? account
        : scope.startsWith("instagram_")
          ? instagram
          : page
      if (!targetId) continue
      const restrictions = granular.filter((row) => row.scope === scope)
      if (
        restrictions.every(
          (row) =>
            row.target_ids === undefined ||
            (Array.isArray(row.target_ids) && row.target_ids.includes(targetId)),
        )
      )
        granted.add(scope)
    }
  }
  const has = (permissions: readonly string[]) => permissions.every((p) => granted.has(p))
  return {
    granted: [...granted],
    pageMessages: has(metaFeaturePermissions.pageMessages),
    pagePublish: has(metaFeaturePermissions.pagePublish),
    pageInsights: has(metaFeaturePermissions.pageInsights),
    instagramMessages: has(metaFeaturePermissions.instagramMessages),
    instagramPublish: has(metaFeaturePermissions.instagramPublish),
    instagramInsights: has(metaFeaturePermissions.instagramInsights),
    manageAds: has(metaFeaturePermissions.manageAds),
    readAds: has(metaFeaturePermissions.readAds),
  }
}

/** https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login */
export function instagramPermissions(granted: string[]) {
  const has = (scope: string) =>
    granted.includes("instagram_business_basic") && granted.includes(scope)
  return {
    granted,
    messages: has("instagram_business_manage_messages"),
    publish: has("instagram_business_content_publish"),
    insights: has("instagram_business_manage_insights"),
  }
}

/** Solo bajo pedido con la clave del usuario de Marketing, después de consultar
 * sus permisos. https://developers.facebook.com/docs/marketing-api/reference/user/adaccounts/ */
export async function listMetaAdAccounts(c: MetaConnection) {
  const data = await rows(c, "me/adaccounts", {
    fields: "id,name,currency,account_status,user_tasks",
  })
  return data.map((row) => {
    if (
      typeof row.id !== "string" ||
      !/^act_\d+$/.test(row.id) ||
      typeof row.currency !== "string" ||
      !/^[A-Z]{3}$/.test(row.currency)
    )
      throw new Error("Cuenta de anuncios sin identificador o moneda")
    const tasks = Array.isArray(row.user_tasks) ? row.user_tasks : []
    return {
      id: row.id,
      name: typeof row.name === "string" ? row.name : row.id,
      currency: row.currency,
      canAdvertise:
        row.account_status === 1 && (tasks.includes("ADVERTISE") || tasks.includes("MANAGE")),
      canRead: tasks.some((task) => ["ADVERTISE", "MANAGE", "ANALYZE"].includes(task)),
    }
  })
}
