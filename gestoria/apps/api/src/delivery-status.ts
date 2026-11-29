import type { Db } from "@gestoria/db"
import { sql } from "drizzle-orm"
import { meters } from "./courier-location.js"
import type { Storage } from "./files.js"
import { pointInText } from "./maps-link.js"

/** Lo que vale el enlace del logo; la página lo pide una vez y sigue con el mismo dibujo. */
const LOGO_SECONDS = 3600

/**
 * El seguimiento que recibe la clienta, en la web de gestorIA (ADR 0249). La clave va después de
 * `#`: no viaja en la dirección que registra el servidor de la web.
 */
export const trackingURL = (key: string) => `https://gestoria24.com/delivery#${key}`

/** La clave de esta salida nunca permite consultar otro pedido ni leer el punto. */
export async function deliveryStatus(db: Db, storage: Storage | null | undefined, key: string) {
  const [row] = await db.execute<{
    name: string
    store: string
    color: string | null
    logo: string | null
    zone: string
    address: string
    lat: number | null
    lng: number | null
    accuracy: number | null
  }>(sql`
    select split_part(trim(c.name),' ',1) as name, coalesce(s.public_name,s.name) as store,
      s.brand_color as color, i.object_key as logo, o.delivery_zone as zone, o.address,
      p.lat,p.lng,p.accuracy_m as accuracy from order_event e
    join sale_order o on o.id=e.order_id and o.store_id=e.store_id
    join store s on s.id=o.store_id
    left join store_image i on i.store_id=s.id and i.kind='logo'
    join courier_live_order l on l.order_id=o.id
    join store_courier c on c.id=l.courier_id
    left join courier_trip t on t.user_id=l.user_id and t.ended_at is null and t.expires_at>now() and t.paused_at is null
    left join courier_position p on p.trip_id=t.id and least(p.recorded_at,p.received_at)>=greatest(e.created_at,l.courier_live_since)
      and p.recorded_at>now()-interval '3 minutes' and not p.mocked
      and (now() at time zone l.time_zone)::time < time '23:00'
    where e.action='shipped' and e.detail ? 'deliveryKey' and e.detail->>'deliveryKey'=${key}
      and e.detail->>'deliveryCourier'=c.id::text and not exists (
        select 1 from order_event newer where newer.order_id=o.id and newer.action='shipped' and newer.seq>e.seq)
    limit 1`)
  if (!row) return null
  const target = pointInText(row.address)
  const near =
    !!target &&
    row.lat !== null &&
    row.lng !== null &&
    meters({ lat: row.lat, lng: row.lng }, { lat: target[1], lng: target[0] }) < 1000
  // Sin almacenamiento, o con el logo sin mudar todavía al bucket, va solo el nombre de la tienda.
  const logo = row.logo && storage ? await storage.signedUrl(row.logo, LOGO_SECONDS) : null
  return { name: row.name, near, store: { name: row.store, color: row.color, logo } }
}
