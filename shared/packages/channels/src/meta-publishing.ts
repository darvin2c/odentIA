import { identifier, object, read, rows, write, type MetaConnection, type InstagramLoginKind } from "./meta-promotion-graph.js"

type PagePost = { kind: "text"; message: string } | { kind: "link"; message: string; link: string } | { kind: "photo"; message: string; url: string }

/** https://developers.facebook.com/docs/pages-api/posts */
export function publishPagePost(c: MetaConnection, pageId: string, post: PagePost, reference: string, scheduledAt?: Date) {
  const schedule = scheduledAt ? { published: false, scheduled_publish_time: Math.floor(scheduledAt.getTime() / 1000) } : {}
  if (scheduledAt && !Number.isFinite(scheduledAt.getTime())) throw new Error("Fecha de publicación inválida")
  const path = identifier(pageId)
  if (post.kind === "photo") return write(c, path + "/photos", { url: post.url, caption: post.message, ...(scheduledAt && { unpublished_content_type: "SCHEDULED" }), ...schedule }, reference)
  return write(c, path + "/feed", { message: post.message, ...(post.kind === "link" && { link: post.link }), ...schedule }, reference)
}

/** https://developers.facebook.com/docs/graph-api/reference/page-post/ */
export async function readPagePost(c: MetaConnection, id: string) {
  const row = await read(c, identifier(id), { fields: "id,is_published,permalink_url" })
  if (identifier(row.id) !== id || typeof row.is_published !== "boolean") throw new Error("Meta no confirmó el estado de la publicación")
  return { published: row.is_published, permalink: typeof row.permalink_url === "string" ? row.permalink_url : null }
}

/** JPEG accesible para Meta. Guardar el id antes del siguiente paso.
 * https://developers.facebook.com/docs/instagram-platform/content-publishing */
export function createInstagramContainer(c: MetaConnection, login: InstagramLoginKind, accountId: string, jpegUrl: string, caption: string, reference: string) {
  return write(c, identifier(accountId) + "/media", { image_url: jpegUrl, caption }, reference, login)
}

export async function readInstagramContainer(c: MetaConnection, login: InstagramLoginKind, id: string) {
  const row = await read(c, identifier(id), { fields: "status_code" }, login)
  if (typeof row.status_code !== "string") throw new Error("Meta no confirmó el estado del contenedor")
  return row.status_code
}

export function publishInstagramContainer(c: MetaConnection, login: InstagramLoginKind, accountId: string, containerId: string, reference: string) {
  return write(c, identifier(accountId) + "/media_publish", { creation_id: identifier(containerId) }, reference, login)
}

/** Los valores ausentes pueden corresponder a métricas aún no disponibles.
 * https://developers.facebook.com/docs/graph-api/reference/insights
 * https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights */
export async function readPostInsights(c: MetaConnection, target: { channel: "facebook" } | { channel: "instagram"; login: InstagramLoginKind }, id: string) {
  const facebook = target.channel === "facebook"
  const viewsMetric = facebook ? "post_media_view" : "views"
  const reactionsMetric = facebook ? "post_reactions_by_type_total" : "likes"
  const data = await rows(c, identifier(id) + "/insights", { metric: viewsMetric + "," + reactionsMetric }, facebook ? "facebook" : target.login)
  function value(name: string) {
    const values = data.find(row => row.name === name)?.values
    return Array.isArray(values) && values.length ? object(values[values.length - 1]).value : null
  }
  const views = value(viewsMetric)
  const raw = value(reactionsMetric)
  let reactions: number | null = null
  if (typeof raw === "number") reactions = raw
  else if (facebook && raw && typeof raw === "object") {
    const counts = Object.values(object(raw))
    if (counts.every((v): v is number => typeof v === "number")) reactions = counts.reduce((sum, count) => sum + count, 0)
  }
  return { views: typeof views === "number" ? views : null, reactions }
}
