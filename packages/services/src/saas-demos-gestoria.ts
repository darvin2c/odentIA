import type { AppEvent } from "@odentia/contract"
import type { Db } from "@odentia/db"
import { type SaasAccountExternalApp, saasAccount } from "@odentia/db/schema/admin-accounts"
import { type DemoProgress, saasDemo } from "@odentia/db/schema/admin-demos"
import { type AppPlaceApp, appPlace, appPlaceMember } from "@odentia/db/schema/auth"
import { and, eq } from "drizzle-orm"

/**
 * Lo que la administración sabe de una demo de gestorIA (ADR 0096 y 0211): la tienda la arma y la
 * borra la app, que es otro sistema; aquí solo se anota el pedido, se lee su avance y se limpia
 * lo de este lado. Va aparte de `saas-demos.ts` para que el acuerdo (`app-contract.ts`) y la
 * bandeja de pedidos lo usen sin dependerse en círculo.
 */

/** Los pasos del armado de una tienda, con las claves que manda gestorIA en `step`. */
export const GESTORIA_DEMO_STEPS = [
  "store",
  "catalog",
  "orders",
  "sofi",
  "argos",
  "photos",
] as const

/** Una demo de gestorIA sin avisos por tanto tiempo se da por fallida: la app no avisó cómo va. */
export const GESTORIA_DEMO_SILENCE_MS = 30 * 60_000

/** La demo que tiene esa cuenta de la administración, o null si la cuenta no es de una demo. */
export async function demoOfAccount(tx: Db, accountId: string) {
  const [row] = await tx.select().from(saasDemo).where(eq(saasDemo.accountId, accountId)).limit(1)
  return row ?? null
}

/** Si la cuenta es de una demo: nunca se cobra ni se cuenta, y siempre puede operar. */
export async function isDemoAccount(tx: Db, accountId: string): Promise<boolean> {
  return (await demoOfAccount(tx, accountId)) !== null
}

/**
 * El avance de una demo (`demo.progress`): `building` la deja «creando», `ready` «lista» y
 * `failed` «fallida» con el motivo de la app. Llegan en desorden si se reintentan: uno más viejo
 * que el último aplicado no pisa. Una que se está borrando no vuelve atrás. Sin demo pedida (ya
 * se borró), se recibe sin efecto: así la app no lo reintenta.
 */
export async function applyDemoProgress(
  tx: Db,
  app: SaasAccountExternalApp,
  event: Extract<AppEvent, { type: "demo.progress" }>,
  now: Date,
): Promise<string | null> {
  const { data } = event
  const [account] = await tx
    .select({ id: saasAccount.id })
    .from(saasAccount)
    .where(and(eq(saasAccount.app, app), eq(saasAccount.externalRef, data.account.trim())))
    .limit(1)
  const [demo] = account
    ? await tx
        .select()
        .from(saasDemo)
        .where(eq(saasDemo.accountId, account.id))
        .limit(1)
        .for("update")
    : []
  if (!account || !demo) return account?.id ?? null
  const at = new Date(event.timestamp)
  if (demo.status === "borrando") return account.id
  if (demo.progressAt && demo.progressAt > at) return account.id
  const progress: DemoProgress = {
    step: data.step ?? demo.progress?.step ?? "pendiente",
    done: data.status === "ready" ? data.total : data.done,
    total: data.total,
  }
  await tx
    .update(saasDemo)
    .set(
      data.status === "building"
        ? { status: "creando", progress, error: null, progressAt: at, updatedAt: now }
        : data.status === "ready"
          ? {
              status: "lista",
              progress,
              error: null,
              progressAt: at,
              readyAt: now,
              updatedAt: now,
            }
          : {
              status: "fallida",
              progress,
              error: data.message ?? "gestorIA no pudo armar la tienda",
              progressAt: at,
              updatedAt: now,
            },
    )
    .where(eq(saasDemo.id, demo.id))
  return account.id
}

/** La app borró la tienda (o ya no estaba): no queda nada de la demo de este lado. */
export async function finishGestoriaDemoDelete(tx: Db, accountId: string): Promise<void> {
  const [account] = await tx
    .select({ app: saasAccount.app, ref: saasAccount.externalRef })
    .from(saasAccount)
    .where(eq(saasAccount.id, accountId))
    .limit(1)
  // Solo la cuenta de una demo: una de un cliente nunca se borra por aquí.
  if (!account || !(await demoOfAccount(tx, accountId))) return
  await tx.delete(saasDemo).where(eq(saasDemo.accountId, accountId))
  if (account.app && account.ref) {
    await tx
      .delete(appPlaceMember)
      .where(and(eq(appPlaceMember.app, account.app as AppPlaceApp), eq(appPlaceMember.ref, account.ref)))
    await tx
      .delete(appPlace)
      .where(and(eq(appPlace.app, account.app as AppPlaceApp), eq(appPlace.ref, account.ref)))
  }
  // La cuenta se lleva en cascada sus pedidos y avisos.
  await tx.delete(saasAccount).where(eq(saasAccount.id, accountId))
}

/**
 * La app no pudo borrarla (no es demo, o se está armando): vuelve a como estaba, «lista» si se
 * terminó de armar o «fallida» si no, con el motivo a la vista. Con el motivo, ya no vence sola:
 * la borra una persona.
 */
export async function failGestoriaDemoDelete(
  tx: Db,
  accountId: string,
  message: string | null,
): Promise<void> {
  const demo = await demoOfAccount(tx, accountId)
  const built = demo?.readyAt != null
  await tx
    .update(saasDemo)
    .set({
      status: built ? "lista" : "fallida",
      error: message ?? "gestorIA no pudo borrar la tienda",
      updatedAt: new Date(),
    })
    .where(and(eq(saasDemo.accountId, accountId), eq(saasDemo.status, "borrando")))
}

/** La app no aceptó armar la tienda: queda «fallida» con su motivo, para intentar de nuevo. */
export async function failGestoriaDemoBuild(
  tx: Db,
  accountId: string,
  message: string | null,
): Promise<void> {
  await tx
    .update(saasDemo)
    .set({
      status: "fallida",
      error: message ?? "gestorIA no aceptó armar la tienda",
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(saasDemo.accountId, accountId),
        // Si ya avisó que va armando o que terminó, ese aviso manda.
        eq(saasDemo.status, "pendiente"),
      ),
    )
}
