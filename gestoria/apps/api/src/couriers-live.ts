import type { Db } from "@gestoria/db"
import { sql } from "drizzle-orm"
import type { Person } from "./account.js"
import { pointInText } from "./maps-link.js"
import { chargeSql } from "./order-steps.js"
import { inStore } from "./stores.js"

interface Stop {
  code: string
  name: string
  zone: string | null
  charge: string
  due: number
  currency: string
  point: [number, number] | null
}
interface CourierPoint {
  id: string
  name: string
  phone: string | null
  lat: number | null
  lng: number | null
  recordedAt: string | null
  pausedAt: string | null
  reason: string | null
  accuracy: number | null
  mocked: boolean | null
  batteryLow: boolean | null
}
export interface LiveCourier extends CourierPoint {
  stops: Stop[]
}
interface Row extends CourierPoint, Record<string, unknown> {
  code: string
  customer: string
  zone: string | null
  address: string
  charge: string
  due: number
  currency: string
}

export function liveCouriers(db: Db, person: Person, storeId: string) {
  return inStore(db, person, storeId, "deliveries", async (tx) => {
    const rows =
      await tx.execute<Row>(sql`select c.id,c.name,c.phone,o.code,o.customer_name as customer,
      o.delivery_zone as zone,o.address,${chargeSql("o")} as charge,b.due_cents as due,o.currency,
      p.lat,p.lng,p.accuracy_m as accuracy,p.mocked,p.battery_low as "batteryLow",p.recorded_at as "recordedAt",
      t.paused_at as "pausedAt",t.pause_reason as reason
      from sale_order o join store_courier c on c.id=o.courier_id and c.store_id=o.store_id
      join order_balance b on b.order_id=o.id
      left join courier_trip t on t.user_id=c.user_id and t.ended_at is null
      left join courier_position p on p.trip_id=t.id
      where o.store_id=${storeId} and o.state='on_the_way' and not o.test and o.delivery_type<>'ParcelService'
      order by c.name,c.id,o.slot_start nulls last,o.number`)
    const couriers = new Map<string, LiveCourier>()
    for (const { code, customer, zone, address, charge, due, currency, ...courier } of rows) {
      let group = couriers.get(courier.id)
      if (!group) {
        group = { ...courier, stops: [] }
        couriers.set(courier.id, group)
      }
      group.stops.push({
        code,
        name: customer,
        zone,
        charge,
        due,
        currency,
        point: pointInText(address),
      })
    }
    return Array.from(couriers.values())
  })
}
