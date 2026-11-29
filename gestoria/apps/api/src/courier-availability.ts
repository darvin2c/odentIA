import {
  accountCopy,
  courierAbsence,
  type Db,
  storeCourier,
  storeHoliday,
  storeMember,
} from "@gestoria/db"
import { and, asc, eq, gte, lte, type SQL, sql } from "drizzle-orm"
import { backSql } from "./order-steps.js"
import { addDays } from "./time.js"

/**
 * Quién está libre para repartir (lienzo de Despachos, decisiones 20 y 21): los feriados de la
 * tienda, el cupo de cada repartidor en una franja y quién no viene. Lo usan la asignación sola de
 * gestorIA (`usualCourierIn`), «Kevin no viene hoy», Despachos y «Pasar a…»; Sofi, los feriados (no
 * ofrece ese día). Nada de esto prohíbe: la franja llena y el feriado avisan a quien mueve a mano.
 */

/** Hasta cuántos días después se busca un día que no sea feriado. */
const OPEN_DAY_LOOKAHEAD = 31

/** Los feriados de la tienda entre dos días, los dos incluidos: el día y su nombre. */
export async function holidaysIn(
  tx: Db,
  storeId: string,
  from: string,
  to: string,
): Promise<Map<string, string>> {
  const rows = await tx
    .select({ day: storeHoliday.day, name: storeHoliday.name })
    .from(storeHoliday)
    .where(
      and(
        eq(storeHoliday.storeId, storeId),
        gte(storeHoliday.day, from),
        lte(storeHoliday.day, to),
      ),
    )
    .orderBy(asc(storeHoliday.day))
  return new Map(rows.map((row) => [row.day, row.name]))
}

/**
 * El primer día desde `day` (incluido) que no es feriado. Con 31 feriados seguidos (no pasa), el
 * siguiente a ellos.
 */
export function openDayFrom(day: string, holidays: ReadonlyMap<string, string>): string {
  let at = day
  for (let i = 0; i < OPEN_DAY_LOOKAHEAD && holidays.has(at); i++) at = addDays(at, 1)
  return at
}

/** Los repartidores que no vienen ese día («Kevin no viene hoy»). */
export async function absentIn(tx: Db, storeId: string, day: string): Promise<Set<string>> {
  const rows = await tx
    .select({ courierId: courierAbsence.courierId })
    .from(courierAbsence)
    .where(and(eq(courierAbsence.storeId, storeId), eq(courierAbsence.day, day)))
  return new Set(rows.map((row) => row.courierId))
}

/** Una franja, en minutos desde las 00:00 de la tienda. */
export interface SlotRange {
  start: number
  end: number
}

/** La clave de una franja: «840-1080». Sin franja, «sin». */
export const slotKey = (slot: SlotRange | null) => (slot ? `${slot.start}-${slot.end}` : "sin")

/**
 * Lo que lleva un repartidor en una franja de un día, para su cupo: lo que sale ese día y todavía
 * no se entrega (también lo que espera su pago o ya va en camino), y hoy además lo atrasado y lo que
 * no tiene día. `except` no se cuenta (el pedido que se está moviendo).
 */
export function loadSql(day: SQL, today: string): SQL {
  // Hoy, lo atrasado (y lo que sale sin día) también: como lo muestra Despachos (`onBoardAt`). Lo
  // que no quiso o no pagó y vuelve a la tienda ya no sale con nadie (`backSql`).
  return sql`(o.state in ('por_pagar', 'por_confirmar', 'por_salir', 'en_camino') and (
    o.deliver_on = ${day}
    or (${day} = ${today}::date and (o.deliver_on < ${today}::date
      or (o.deliver_on is null and o.state in ('por_salir', 'en_camino')))))
    and ${backSql("o")} is null)`
}

/** Cuánto lleva cada repartidor en cada franja de un día: «repartidor/franja» → cuántas. */
export async function loadsIn(
  tx: Db,
  storeId: string,
  day: string,
  today: string,
  except?: string,
): Promise<Map<string, number>> {
  const rows = (await tx.execute<{ courier_id: string; slot: string; n: number }>(sql`
    select o.courier_id, (o.slot_start::text || '-' || o.slot_end::text) as slot, count(*)::int as n
    from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.courier_id is not null
      and o.slot_start is not null and ${loadSql(sql`${day}::date`, today)}
      ${except ? sql`and o.id <> ${except}` : sql``}
    group by 1, 2`)) as { courier_id: string; slot: string; n: number }[]
  return new Map(rows.map((row) => [`${row.courier_id}/${row.slot}`, Number(row.n)]))
}

/** Un repartidor activo de la tienda, con su cupo por franja. */
export interface ActiveCourier {
  id: string
  name: string
  perSlot: number | null
}

/** Los repartidores activos de la tienda, con el nombre de su cuenta si son del equipo. */
export async function activeCouriersIn(tx: Db, storeId: string): Promise<ActiveCourier[]> {
  const rows = await tx
    .select({
      id: storeCourier.id,
      name: storeCourier.name,
      account: accountCopy.name,
      perSlot: storeCourier.perSlot,
      linkedAt: storeCourier.linkedAt,
    })
    .from(storeCourier)
    .leftJoin(accountCopy, eq(accountCopy.userId, storeCourier.userId))
    .leftJoin(
      storeMember,
      and(
        eq(storeMember.storeId, storeCourier.storeId),
        eq(storeMember.userId, storeCourier.userId),
      ),
    )
    .where(
      and(
        eq(storeCourier.storeId, storeId),
        // Como `storeCouriersIn`: quien dejó el equipo ya no reparte (ni se le propone nada).
        // El de fuera, con su cuenta enlazada (gestorIA Reparto) o sin ella, mientras siga activo.
        sql`((${storeCourier.isActive} and (${storeCourier.userId} is null or ${storeCourier.linkedAt} is not null)) or ${storeMember.userId} is not null)`,
      ),
    )
    .orderBy(asc(storeCourier.name))
  return rows.map((row) => ({
    id: row.id,
    // El de fuera sigue con el nombre que le puso la tienda; el del equipo, el de su cuenta.
    name: row.linkedAt ? row.name : (row.account ?? row.name),
    perSlot: row.perSlot,
  }))
}

/**
 * Cómo está cada repartidor en una franja de un día: cuánto lleva, su cupo, si ya está lleno y si
 * no viene. Lo que dice «Pasar a…» antes de confirmar y lo que mira la asignación sola. Sin cupo,
 * nunca está lleno.
 */
export interface CourierPlace extends ActiveCourier {
  load: number
  full: boolean
  absent: boolean
}

export async function placesIn(
  tx: Db,
  storeId: string,
  day: string,
  slot: SlotRange | null,
  today: string,
  options: { except?: string; extra?: ReadonlyMap<string, number> } = {},
): Promise<CourierPlace[]> {
  const couriers = await activeCouriersIn(tx, storeId)
  const loads = slot ? await loadsIn(tx, storeId, day, today, options.except) : new Map()
  const absent = await absentIn(tx, storeId, day)
  return couriers.map((c) => {
    const key = `${c.id}/${slotKey(slot)}`
    const load = (loads.get(key) ?? 0) + (options.extra?.get(`${day}/${key}`) ?? 0)
    return {
      ...c,
      load,
      full: slot !== null && c.perSlot !== null && load >= c.perSlot,
      absent: absent.has(c.id),
    }
  })
}
