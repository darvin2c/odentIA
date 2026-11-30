import type { StoreRole } from "@gestoria/db"

/**
 * Qué puede cada rol de una tienda (decisión 7 del lienzo B). Es la matriz única: la API la
 * aplica en cada pedido y la pantalla solo la usa para no ofrecer lo que no se puede.
 *
 * - Dueño: todo, también el plan.
 * - Administrador: todo menos el plan.
 * - Ventas: atiende, confirma pagos y entrega; no toca la configuración ni el equipo.
 *
 * Los permisos de atender, confirmar pagos y entregar ya están aquí aunque sus pantallas lleguen
 * en B2 y B4: así la matriz se decide una vez. «configuracion» es cambiar los medios de pago, las
 * formas de entrega, el catálogo, sus precios y el stock (entradas y ajustes); «catalogo.ver» es
 * verlos, sin cambiarlos (B3); «costos.ver» es ver lo que costó cada producto (el costo de las
 * entradas del kardex y el aviso del mínimo), que Ventas no ve. «reportes.ver» es Reportes y lo
 * que hizo y le toca a Argos (B5, tablero 13): solo Dueño y Administrador. «ayuda.pedir» es
 * escribirle al equipo de gestorIA desde la Ayuda: todo el equipo (decisión 6 del lienzo
 * «gestorIA como odentIA»); lo del cobro, solo con «plan». «caja» es Caja: lo cobrado del día y
 * marcar «Recibí» el efectivo de cada repartidor (entrega 3 del mismo lienzo): solo Dueño y
 * Administrador, como Reportes, porque son los totales de dinero de la tienda. «entregas» es
 * Despachos: salir, entregar, «No se entregó», «Pasar a…», el repartidor y la agencia.
 * «avisos.recibir» es recibir en el celular los avisos de lo que su rol resuelve y elegir cuáles
 * (tablero 15): todo el equipo; qué avisos le llegan sale de los demás permisos (`notices.ts`).
 * «argos.decidir» es lo que una persona decide de las campañas de Argos (lienzo «Clientas bien
 * perfiladas y Argos que hace el marketing solo», decisiones 7 y 11): sus reglas, el modo de cada
 * campaña, dar el sí a lo que espera, quitar a una clienta de un encargo: Dueño y Administrador. Verlas es «reportes.ver».
 * «courier.deliver» es lo que hace el repartidor desde gestorIA Reparto (tablero 23 del lienzo principal;
 * ADR 0247): ver solo los pedidos que le asignaron, salir, cobrar en la puerta, entregar y dejar en
 * la agencia. No es un rol del equipo: es el lugar «Reparto», de quien es repartidor de la tienda
 * con su cuenta (`store_courier.user_id`), del equipo o de fuera; la base le deja ver solo lo suyo
 * (`0111_reglas_gestoria_reparto.sql`). Nadie del equipo lo tiene por su rol.
 * «payments.view» es mirar Configuración › Cobros sin cambiar nada (las tres formas de cobrar y la
 * política de pago al recibir): Dueño, Administrador, Ventas y Soporte de gestorIA.
 * Soporte no es del equipo: no.
 */
export const STORE_PERMISSIONS = [
  "store.view",
  "team.view",
  "team.manage",
  "settings",
  "payments.view",
  "catalog.view",
  "costs.view",
  "reports.view",
  "plan",
  "sales.handle",
  "payments.confirm",
  "deliveries",
  "help.request",
  "cash",
  "notices.receive",
  "argos.decide",
  "courier.deliver",
] as const
export type StorePermission = (typeof STORE_PERMISSIONS)[number]

const SALES: readonly StorePermission[] = [
  "store.view",
  "team.view",
  "payments.view",
  "catalog.view",
  "sales.handle",
  "payments.confirm",
  "deliveries",
  "help.request",
  "notices.receive",
]

/**
 * Soporte de gestorIA, mientras su entrada esté aceptada (ADR 0214): no es del equipo ni un rol que
 * se da, y solo mira lo que no se toca al mirarlo (la tienda, su equipo, Cobros y su catálogo, sin
 * costos). Lo que se lee con permisos que también escriben (atender, pagos, entregas) queda fuera, y
 * no le pide ayuda a su propio equipo (`help.request`).
 */
export type StoreSeat = StoreRole | "support" | "courier"

/** Lo que tiene todo el equipo de la tienda: el repartidor entra por su app, no por su rol. */
const TEAM = STORE_PERMISSIONS.filter((permission) => permission !== "courier.deliver")

export const ROLE_PERMISSIONS: Record<StoreSeat, readonly StorePermission[]> = {
  owner: TEAM,
  admin: TEAM.filter((permission) => permission !== "plan"),
  sales: SALES,
  support: ["store.view", "team.view", "payments.view", "catalog.view"],
  courier: ["courier.deliver"],
}

/** Los nombres de cada rol, como los ve la persona. */
export const ROLE_NAMES: Record<StoreSeat, string> = {
  owner: "Dueño",
  admin: "Administrador",
  sales: "Ventas",
  support: "Soporte de gestorIA",
  courier: "Reparto",
}

export function can(role: StoreSeat, permission: StorePermission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission)
}

/**
 * Si quien tiene `actor` puede dar el rol `target` (al invitar o al cambiar un rol) o tocar a
 * alguien que lo tiene: solo un Dueño hace o toca a otro Dueño, porque el Dueño decide el plan.
 */
export function canAssign(actor: StoreSeat, target: StoreRole): boolean {
  if (!can(actor, "team.manage")) return false
  return target !== "owner" || actor === "owner"
}
