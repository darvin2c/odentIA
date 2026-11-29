import type { Db } from "@gestoria/db"
import { sql } from "drizzle-orm"
import type { Person } from "./account.js"
import { inStore } from "./stores.js"

export interface LiveCourier extends Record<string,unknown> {
  id:string; name:string; remaining:number; zones:string[] | null; lat:number|null; lng:number|null;
  recordedAt:string|null; pausedAt:string|null; reason:string|null; accuracy:number|null; mocked:boolean|null
}
export function liveCouriers(db:Db, person:Person, storeId:string) {
  return inStore(db,person,storeId,"deliveries",async tx =>
    Array.from(await tx.execute<LiveCourier>(sql`select c.id,c.name,count(o.id)::int as remaining,
      array_agg(o.delivery_zone order by o.slot_start nulls last,o.number) filter(where o.delivery_zone is not null) as zones,
      p.lat,p.lng,p.accuracy_m as accuracy,p.mocked,p.recorded_at as "recordedAt",t.paused_at as "pausedAt",t.pause_reason as reason
      from sale_order o join store_courier c on c.id=o.courier_id and c.store_id=o.store_id
      left join courier_trip t on t.user_id=c.user_id and t.ended_at is null
      left join courier_position p on p.trip_id=t.id
      where o.store_id=${storeId} and o.state='on_the_way' and not o.test and o.delivery_type<>'ParcelService'
      group by c.id,c.name,p.lat,p.lng,p.accuracy_m,p.mocked,p.recorded_at,t.paused_at,t.pause_reason order by c.name,c.id`)))
}
