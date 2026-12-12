/**
 * La ubicación que la clienta mandó por el chat antes de que exista su pedido. Cuando llega con
 * un pedido abierto, `locationOnOrderIn` (whatsapp.ts) la pone en ese pedido; si todavía no había
 * pedido, se usa al anotarlo (`createOrderIn`), y la historia del pedido guarda de qué mensaje
 * salió (`created`, `locationMessageId`) para que la Bandeja lo diga debajo del mensaje.
 */
import { conversationMessage, type Db, orderEvent, saleOrder } from "@gestoria/db"
import { and, desc, eq, gt, sql } from "drizzle-orm"
import { mapsLink } from "./maps-link.js"

/** Una dirección que ya trae un punto (un enlace de mapa o coordenadas). */
export const POINT_IN_ADDRESS = String.raw`google\.[a-z.]+/maps|maps\.app\.goo\.gl|-?[0-9]{1,3}\.[0-9]+,\s*-?[0-9]{1,3}\.[0-9]+`

const POINT = new RegExp(POINT_IN_ADDRESS)

/** Una ubicación de más de una semana ya no se usa sola: puede ser de otra compra. */
const LOCATION_DAYS = 7

/**
 * La última ubicación que mandó en este chat y que todavía no es de ningún pedido: posterior al
 * último pedido vivo del chat (así una ubicación nunca va a dos pedidos, y queda libre si ese
 * pedido se anula), de la última semana y que no quedó ya en un pedido al llegar.
 */
export async function earlierLocationIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  now: Date,
): Promise<{ messageId: string; link: string } | null> {
  const since = new Date(now.getTime() - LOCATION_DAYS * 86_400_000)
  const lastOrder = sql`coalesce((select max(o.created_at) from ${saleOrder} o
    where o.store_id = ${storeId} and o.conversation_id = ${conversationId}
      and o.state <> 'cancelled' and not o.test), '-infinity'::timestamptz)`
  const [row] = await tx
    .select({
      id: conversationMessage.id,
      location: sql<unknown>`${conversationMessage.detail} -> 'location'`,
    })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.author, "customer"),
        sql`${conversationMessage.detail} ? 'location'`,
        sql`not (${conversationMessage.detail} ? 'orders')`,
        gt(conversationMessage.createdAt, since),
        sql`${conversationMessage.createdAt} > ${lastOrder}`,
        // Y que ningún pedido vivo la tomó ya: si llegó mientras se anotaba otro, ese pedido
        // empezó antes que el mensaje y la fecha sola no lo ve.
        sql`not exists (select 1 from ${orderEvent} e join ${saleOrder} o2
          on o2.store_id = e.store_id and o2.id = e.order_id
          where e.store_id = ${storeId} and o2.conversation_id = ${conversationId}
            and e.action = 'created' and o2.state <> 'cancelled'
            and e.detail ->> 'locationMessageId' = "conversation_message"."id"::text)`,
      ),
    )
    .orderBy(desc(conversationMessage.createdAt))
    .limit(1)
  const point = row?.location as { latitude?: unknown; longitude?: unknown } | null | undefined
  if (!row || typeof point?.latitude !== "number" || typeof point.longitude !== "number")
    return null
  return { messageId: row.id, link: mapsLink(point.latitude, point.longitude) }
}

/** La dirección con la ubicación al final, como la deja `locationOnOrderIn`; nula si ya trae un punto. */
export function addressWithLocation(address: string, link: string): string | null {
  if (POINT.test(address)) return null
  const text = address.trim()
  return (text ? `${text} · ${link}` : link).slice(0, 500)
}
