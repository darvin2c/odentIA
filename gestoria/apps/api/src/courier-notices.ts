import { type Db, pushDevice } from "@gestoria/db"
import { eq, inArray, sql } from "drizzle-orm"
import {
  activeKinds,
  PUSH_ICON,
  type PushDelivery,
  type PushMessage,
  type PushSender,
} from "./notices.js"
import { dayText } from "./orders.js"
import type { StoreSeat } from "./permissions.js"

/**
 * Los avisos de gestorIA Reparto (ADR 0247, segunda parte), con lo común de los avisos de la
 * tienda (`avisos.ts`: el celular, las claves VAPID y el envío) y sin otra bandeja:
 *
 * - Al repartidor: «<tienda> te asignó N entregas para <día>» cuando se las asignan (la asignación
 *   automática, Despachos o «No viene hoy»), y cuando le cambian el día o la franja de una o se la
 *   quitan. Agrupa por tienda y día: nunca un aviso por pedido.
 * - Al repartidor que la tienda agrega con su QR: «Te agregó <tienda>».
 * - A la tienda: «Kevin se unió» cuando otra persona agrega a un repartidor de fuera, a quien
 *   gestiona el equipo y no lo apagó (el tipo `equipo` de «Avisos al celular»).
 *
 * Qué avisar lo anota la base (`push_notice`, sus disparadores) en la misma transacción
 * que el cambio: nada avisa antes de guardar ni se olvida un camino. Esta vuelta lo toma UNA vez
 * (`claimed_at`, antes de enviar) y anota cómo salió (`outcome`): si corre dos veces no repite, y
 * un envío que falla o queda en duda no se reintenta (lo asignado sigue en su lista). Espera unos
 * segundos desde el cambio para juntar lo que la tienda asigna de a uno.
 */

/** Lo que se espera desde el cambio, para que lo que se asigna de a uno salga en un solo aviso. */
export const SETTLE_MS = 20_000
/** Lo más que se toma por vuelta: lo demás, en la siguiente. */
const NOTICES_PER_ROUND = 500
const HOUR = 3600
const PARALLEL_SENDS = 8

type NoticeKind = "assigned" | "changed" | "removed" | "joined" | "added"
type Outcome = "sent" | "in_doubt" | "no_device" | "skipped"

type NoticeRow = {
  id: string
  storeId: string
  kind: NoticeKind
  courierId: string
  orderId: string | null
  day: string | null
  createdAt: string
  storeName: string
  today: string
  courierName: string
  courierUserId: string | null
  courierActive: boolean
  /** Si el pedido sigue con este repartidor y sin salir, y si el último cambio lo hizo él mismo. */
  stillHis: boolean | null
  orderNumber: number | null
  selfMade: boolean
  /** Quién del equipo lo agregó con su QR; null si no se sabe. */
  addedBy: string | null
}

/** Un envío con los avisos anotados que cubre, para anotar cómo salió cada uno. */
type Delivery = PushDelivery & { fcmToken?: string | null; notices: string[] }

/** Un aviso por armar, con los avisos anotados que cubre. */
interface Group {
  userIds: string[]
  app: "store" | "courier"
  message: Omit<PushMessage, "icon">
  topic: string
  ttlSeconds: number
  urgency: "high" | "normal"
  noticeIds: string[]
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** «hoy», «mañana» o «lun, 30 nov». */
export function whenText(day: string | null, today: string): string {
  if (!day || day === today) return "hoy"
  const next = new Date(`${today}T12:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  if (day === next.toISOString().slice(0, 10)) return "mañana"
  return dayText(day)
}

/** El `Topic` del servicio de push: hasta 32 caracteres, sin datos de la persona. */
function topicOf(kind: string, storeId: string, day: string | null): string {
  const compact = day ? day.replace(/-/g, "").slice(2) : "x"
  return `r-${kind}-${storeId.replace(/-/g, "").slice(0, 10)}-${compact}`.slice(0, 32)
}

/**
 * Lo que de verdad cambió para un repartidor en un pedido: si le asignaron y se lo quitaron antes
 * de avisar, o se lo quitaron y se lo devolvieron, no pasó nada. Devuelve null si no se avisa.
 */
export function netKind(kinds: NoticeKind[]): NoticeKind | null {
  const first = kinds[0]
  const last = kinds.at(-1)
  if (!first || !last) return null
  if (first === "assigned" && last === "removed") return null
  if (first === "removed" && last === "assigned") return null
  // Le asignaron y después le cambiaron el día: para él es una asignación nueva.
  if (last === "changed" && kinds.includes("assigned")) return "assigned"
  return last
}

/** Arma los avisos al repartidor: por tienda y día las asignadas y cambiadas, por tienda las quitadas. */
function courierGroups(rows: NoticeRow[], omitted: Set<string>) {
  const groups: Group[] = []
  const byOrder = Map.groupBy(
    rows.filter((row) => row.orderId),
    (row) => `${row.courierId}/${row.orderId}`,
  )
  const net = new Map<string, { row: NoticeRow; kind: NoticeKind; ids: string[] }>()
  for (const [key, list] of byOrder) {
    const kind = netKind(list.map((row) => row.kind))
    const last = list.at(-1)
    const ids = list.map((row) => row.id)
    if (!kind || !last || !last.courierUserId || !last.courierActive) {
      for (const id of ids) omitted.add(id)
      continue
    }
    // Lo que ya no es suyo o ya salió no se avisa como asignado; lo que hizo él mismo, tampoco.
    const stale = kind === "removed" ? last.stillHis === true : last.stillHis === false
    if (stale || (kind !== "removed" && last.selfMade)) {
      for (const id of ids) omitted.add(id)
      continue
    }
    net.set(key, { row: last, kind, ids })
  }
  const bucket = Map.groupBy(
    [...net.values()],
    ({ row, kind }) =>
      `${row.courierId}/${kind === "removed" ? "removed" : kind}/${kind === "removed" ? "" : row.day}`,
  )
  for (const items of bucket.values()) {
    const first = items[0]
    if (!first) continue
    const { row, kind } = first
    const n = items.length
    const noticeIds = items.flatMap((item) => item.ids)
    const when = whenText(row.day, row.today)
    const isToday = (row.day ?? row.today) === row.today
    const one = n === 1 && items[0]?.row.orderNumber
    const number = one ? ` · Pedido ${String(items[0]?.row.orderNumber).padStart(4, "0")}` : ""
    if (kind === "assigned")
      groups.push({
        userIds: [row.courierUserId as string],
        app: "courier",
        message: {
          title: `${row.storeName} te asignó ${plural(n, "entrega", "entregas")} para ${when}`,
          body: `Mira tu lista${number}`,
          tag: `asignadas:${row.storeId}:${row.day ?? "hoy"}`,
          href: "/",
        },
        topic: topicOf("a", row.storeId, row.day),
        ttlSeconds: isToday ? 6 * HOUR : 12 * HOUR,
        urgency: isToday ? "high" : "normal",
        noticeIds,
      })
    else if (kind === "changed")
      groups.push({
        userIds: [row.courierUserId as string],
        app: "courier",
        message: {
          title: `${row.storeName} cambió ${n === 1 ? "una entrega tuya" : `${n} entregas tuyas`} para ${when}`,
          body: `Revisa tu lista${number}`,
          tag: `cambiadas:${row.storeId}:${row.day ?? "hoy"}`,
          href: "/",
        },
        topic: topicOf("c", row.storeId, row.day),
        ttlSeconds: isToday ? 6 * HOUR : 12 * HOUR,
        urgency: isToday ? "high" : "normal",
        noticeIds,
      })
    else
      groups.push({
        userIds: [row.courierUserId as string],
        app: "courier",
        message: {
          title: `${row.storeName} te quitó ${plural(n, "entrega", "entregas")}`,
          body: `${n === 1 ? "Ya no la llevas tú" : "Ya no las llevas tú"}${number}`,
          tag: `quitadas:${row.storeId}`,
          href: "/",
        },
        topic: topicOf("q", row.storeId, null),
        ttlSeconds: 6 * HOUR,
        urgency: "high",
        noticeIds,
      })
  }
  return groups
}

/** Lo que toca enviar ahora, anotado en la misma transacción antes de enviar. */
export async function collectCourierPushes(
  ownerDb: Db,
  now: Date = new Date(),
): Promise<{ deliveries: Delivery[]; outcomes: Map<string, Outcome | "pendiente"> }> {
  return ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const outcomes = new Map<string, Outcome | "pendiente">()
    const rows = await tx.execute<NoticeRow>(sql`
      select n.id, n.store_id as "storeId", n.kind, n.courier_id as "courierId",
        n.order_id as "orderId", n.day::text as day, n.created_at::text as "createdAt",
        s.name as "storeName", store_day(n.store_id, ${now.toISOString()}::timestamptz)::text as today,
        c.name as "courierName", c.user_id as "courierUserId", c.is_active as "courierActive",
        o.number as "orderNumber",
        case when n.order_id is null then null
          else (o.courier_id = n.courier_id and o.state in ('to_pay', 'to_confirm', 'to_ship'))
        end as "stillHis",
        coalesce((
          select e.actor_user_id = c.user_id from order_event e
          where e.store_id = n.store_id and e.order_id = n.order_id and e.action = 'courier'
          order by e.seq desc limit 1
        ), false) as "selfMade",
        (select p.used_by from courier_pairing p
          where p.user_id = c.user_id and p.used_courier_id = c.id) as "addedBy"
      from push_notice n
        join store s on s.id = n.store_id
        join store_courier c on c.store_id = n.store_id and c.id = n.courier_id
        left join sale_order o on o.store_id = n.store_id and o.id = n.order_id
      where n.id in (
        select id from push_notice
        where claimed_at is null and created_at <= ${new Date(now.getTime() - SETTLE_MS).toISOString()}::timestamptz
        order by created_at limit ${NOTICES_PER_ROUND} for update skip locked
      )
      order by n.created_at, n.id`)
    if (rows.length === 0) return { deliveries: [], outcomes }
    for (const row of rows) outcomes.set(row.id, "pendiente")
    // Se toman ahora, antes de enviar: si el envío falla o la vuelta se repite, no se avisa dos veces.
    await tx.execute(sql`update push_notice set claimed_at = ${now.toISOString()}::timestamptz
      where id in (${sql.join(
        rows.map((row) => sql`${row.id}::uuid`),
        sql`, `,
      )})`)

    const omitted = new Set<string>()
    const groups = courierGroups(
      rows.filter((row) => row.kind !== "joined" && row.kind !== "added"),
      omitted,
    )

    // «Te agregó <tienda>»: al repartidor que la tienda agregó con su QR, con cómo salir. Si ya no
    // está (lo sacaron o salió antes del envío), no se avisa.
    for (const row of rows.filter((entry) => entry.kind === "added")) {
      if (!row.courierUserId || !row.courierActive) {
        omitted.add(row.id)
        continue
      }
      groups.push({
        userIds: [row.courierUserId],
        app: "courier",
        message: {
          title: `Te agregó ${row.storeName}`,
          body: "Ya puedes recibir sus entregas. Si no vas a repartir para esta tienda, sal de ella en la app.",
          tag: `agregado:${row.storeId}`,
          href: "/",
        },
        topic: topicOf("t", row.storeId, null),
        ttlSeconds: 24 * HOUR,
        urgency: "high",
        noticeIds: [row.id],
      })
    }

    // «Kevin se unió»: a quien gestiona el equipo de esa tienda y no lo apagó (menos a quien acaba
    // de agregarlo).
    for (const row of rows.filter((entry) => entry.kind === "joined")) {
      const team = await tx.execute<{
        userId: string
        role: StoreSeat
        kinds: string[] | null
      }>(sql`select m.user_id as "userId", m.role, c.kinds
        from store_member m
          left join push_choice c on c.store_id = m.store_id and c.user_id = m.user_id
        where m.store_id = ${row.storeId}`)
      const userIds = team
        .filter((member) => member.userId !== row.courierUserId && member.userId !== row.addedBy)
        .filter((member) => activeKinds(member.role, member.kinds).has("team"))
        .map((member) => member.userId)
      groups.push({
        userIds,
        app: "store",
        message: {
          title: `${row.courierName} se unió`,
          body: `Ya reparte para ${row.storeName}. Ver Equipo y repartidores`,
          tag: `equipo:${row.storeId}`,
          href: `/s/${row.storeId}/settings/team`,
        },
        topic: `r-u-${row.id.replace(/-/g, "").slice(0, 20)}`,
        ttlSeconds: 24 * HOUR,
        urgency: "normal",
        noticeIds: [row.id],
      })
    }

    const wanted = [...new Set(groups.flatMap((group) => group.userIds))]
    const devices = wanted.length
      ? await tx.execute<{
          id: string
          userId: string
          fcmToken: string | null
          app: "store" | "courier" | "reparto_android"
          endpoint: string
          p256dh: string
          auth: string
        }>(sql`select d.id, d.user_id as "userId", d.fcm_token as "fcmToken", d.app, d.endpoint, d.p256dh, d.auth
          from push_device d join account_copy a on a.user_id = d.user_id and a.state = 'active'
          where d.user_id in (${sql.join(
            wanted.map((id) => sql`${id}`),
            sql`, `,
          )})
          order by d.created_at`)
      : []
    const deliveries: Delivery[] = []
    for (const group of groups) {
      let delivered = 0
      for (const device of devices.filter(
        (entry) =>
          (entry.app === group.app ||
            (entry.app === "reparto_android" && group.app === "courier")) &&
          group.userIds.includes(entry.userId),
      )) {
        delivered += 1
        deliveries.push({
          deviceId: device.id,
          fcmToken: device.fcmToken,
          endpoint: device.endpoint,
          p256dh: device.p256dh,
          auth: device.auth,
          message: { ...group.message, icon: PUSH_ICON },
          topic: group.topic,
          ttlSeconds: group.ttlSeconds,
          urgency: group.urgency,
          notices: group.noticeIds,
        })
      }
      for (const id of group.noticeIds) if (delivered === 0) outcomes.set(id, "no_device")
    }
    for (const id of omitted) outcomes.set(id, "skipped")
    return { deliveries, outcomes }
  })
}

async function mark(ownerDb: Db, ids: string[], outcome: Outcome) {
  if (ids.length === 0) return
  await ownerDb.execute(sql`update push_notice set outcome = ${outcome}
    where id in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}) and outcome is null`)
}

/**
 * Una vuelta de los avisos de gestorIA Reparto: anota lo que toca y lo envía, varios a la vez con
 * tope. Lo que falla se anota como `duda` y no se reintenta; el celular que el servicio ya no
 * conoce se olvida. También da la bienvenida («Listo») a cada celular nuevo de la app.
 */
export async function runCourierPushRound(
  ownerDb: Db,
  sender: PushSender | null,
  now: Date = new Date(),
  fcm?: ((delivery: PushDelivery, token: string) => Promise<{ gone: boolean }>) | null,
) {
  const result = { sent: 0, gone: 0, uncertain: 0 }
  const { deliveries, outcomes } = await collectCourierPushes(ownerDb, now)
  const welcome = await welcomeDevices(ownerDb, now)
  const sentFor = new Set<string>()
  const failedFor = new Set<string>()
  const deliver = async (delivery: Delivery) => {
    const { notices } = delivery
    try {
      if (delivery.fcmToken ? !fcm : !sender) return
      const { gone } = delivery.fcmToken
        ? await fcm!(delivery, delivery.fcmToken)
        : await sender!.send(delivery)
      if (gone) {
        await ownerDb.delete(pushDevice).where(eq(pushDevice.id, delivery.deviceId))
        result.gone += 1
      } else {
        result.sent += 1
        for (const id of notices) sentFor.add(id)
      }
    } catch (error) {
      console.error("gestoria-api: un aviso de Reparto quedó en duda", error)
      result.uncertain += 1
      for (const id of notices) failedFor.add(id)
    }
  }
  const all: Delivery[] = [...deliveries, ...welcome.map((d) => ({ ...d, notices: [] }))]
  for (let start = 0; start < all.length; start += PARALLEL_SENDS)
    await Promise.all(all.slice(start, start + PARALLEL_SENDS).map(deliver))
  const byOutcome = new Map<Outcome, string[]>()
  for (const [id, state] of outcomes) {
    const outcome: Outcome =
      state !== "pendiente"
        ? state
        : sentFor.has(id)
          ? "sent"
          : failedFor.has(id)
            ? "in_doubt"
            : // El celular ya no existía (404 o 410): no llegó a nadie.
              "no_device"
    byOutcome.set(outcome, [...(byOutcome.get(outcome) ?? []), id])
  }
  for (const [outcome, ids] of byOutcome) await mark(ownerDb, ids, outcome)
  return result
}

/** «Listo»: una vez por celular de la app, para que se vea que funciona. */
async function welcomeDevices(ownerDb: Db, now: Date): Promise<PushDelivery[]> {
  return ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const fresh = await tx.execute<{
      id: string
      endpoint: string
      p256dh: string
      auth: string
      fcmToken: string | null
    }>(sql`select d.id,d.fcm_token as "fcmToken", d.endpoint, d.p256dh, d.auth
      from push_device d join account_copy a on a.user_id = d.user_id and a.state = 'active'
      where d.app in ('courier','reparto_android') and d.welcomed_at is null
      order by d.created_at for update of d skip locked`)
    if (fresh.length === 0) return []
    await tx
      .update(pushDevice)
      .set({ welcomedAt: now })
      .where(
        inArray(
          pushDevice.id,
          fresh.map((device) => device.id),
        ),
      )
    return fresh.map((device) => ({
      deviceId: device.id,
      fcmToken: device.fcmToken,
      endpoint: device.endpoint,
      p256dh: device.p256dh,
      auth: device.auth,
      message: {
        title: "Listo",
        body: "Los avisos de gestorIA Reparto llegarán a este celular.",
        tag: "listo",
        href: "/",
        icon: PUSH_ICON,
      },
      topic: "listo",
      ttlSeconds: HOUR,
      urgency: "normal" as const,
    }))
  })
}
