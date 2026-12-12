import { type Db, whatsappSend } from "@gestoria/db"
import { sql } from "drizzle-orm"

/**
 * Lo que la demo dice que ya salió hacia la clienta, con su marca del canal: entregado. Los chats
 * de la demo nacen sin pasar por WhatsApp, Instagram ni Messenger, así que sin esta fila la Bandeja
 * diría «Pendiente de envío» en mensajes de días atrás. Quedan fuera los que de verdad esperan: los
 * que necesitan un mensaje aprobado y los seguimientos de Argos, y los que ya tienen su estado.
 */
export async function seedDemoDelivered(tx: Db, storeId: string) {
  await tx.execute(sql`
    insert into ${whatsappSend} (message_id, store_id, state)
    select m.id, m.store_id, 'delivered'
    from conversation_message m
    join conversation c on c.id = m.conversation_id and c.store_id = m.store_id
    where m.store_id = ${storeId}
      and m.delivery = 'unsent'
      and not m.needs_template
      and m.follow_up is null
      and c.channel <> 'test'
      and not exists (select 1 from whatsapp_send s where s.message_id = m.id)
  `)
}
