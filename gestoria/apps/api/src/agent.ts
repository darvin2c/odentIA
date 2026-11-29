import { type Db, withPerson } from "@gestoria/db"
import { z } from "zod"
import { StoreError } from "./stores.js"

/**
 * Sofi y Argos en la base (paso B5): entran con el rol de la aplicación y un remitente propio,
 * nunca con el dueño de la base. Así pasan por las mismas reglas de cada tienda que una persona
 * (solo ven la suya) y la base les niega lo que nunca hacen: confirmar un pago, mover el stock
 * o cambiar la configuración (`drizzle/0007_reglas_sofi.sql`). Ninguna cuenta tiene un id que
 * empiece con «agente:».
 */
export const SOFI_ACTOR = "agente:sofi"
export const ARGOS_ACTOR = "agente:argos"
/**
 * La clienta sin cuenta en la vitrina pública (su carrito): el servidor la fija como un agente más,
 * así la base le niega lo mismo (confirmar un pago, mover el stock, la configuración) y las reglas
 * de la tienda la frenan como a Sofi (`0127_storefront_cart.sql`).
 */
export const STOREFRONT_ACTOR = "agente:vitrina"
export type AgentActor = typeof SOFI_ACTOR | typeof ARGOS_ACTOR | typeof STOREFRONT_ACTOR

/**
 * Quien escribe desde la vitrina (`storefront-messages.ts`). Es un canal, como «canal:whatsapp»:
 * lo anota el sistema, y lo que se le responde se ve en la web, nunca sale por otro canal.
 */
export const WEB_CHANNEL_ACTOR = "canal:web"

/**
 * gestorIA cuando hace algo sola en un pedido (lienzo de Pedidos, tablero 14; ADR 0241): pasarlo a
 * «Preparando» el día de la entrega, asignar al repartidor de siempre o anular lo que venció sin
 * pago. No es un agente ni una cuenta: lo escribe el sistema, con el dueño de la base, y en la
 * historia se ve como «gestorIA».
 */
export const GESTORIA_ACTOR = "sistema:gestoria"
/** Si quien pide es un agente (Sofi, Argos o la vitrina): la base los reconoce igual. */
export const isAgent = (actorUserId: string) => actorUserId.startsWith("agente:")

/** El nombre con que se ve en la historia de un pedido o de una conversación. */
export function agentName(actorUserId: string | null): string | null {
  if (actorUserId === SOFI_ACTOR) return "Sofi"
  if (actorUserId === ARGOS_ACTOR) return "Argos"
  if (actorUserId === GESTORIA_ACTOR) return "gestorIA"
  if (actorUserId === STOREFRONT_ACTOR) return "Vitrina web"
  return null
}

/** Corre `fn` en la tienda como el agente: una transacción con sus reglas. */
export async function withAgent<T>(
  appDb: Db,
  actor: AgentActor,
  storeId: string,
  fn: (tx: Db) => Promise<T>,
): Promise<T> {
  if (!z.uuid().safeParse(storeId).success)
    throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda")
  return withPerson(appDb, { userId: actor, email: "", storeId }, fn)
}
