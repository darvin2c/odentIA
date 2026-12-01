import {
  accountCopy,
  DEMO_STORE_KINDS,
  type Db,
  store,
  storeDemoBuild,
  storeMember,
} from "@gestoria/db"
import type { AdminRequest } from "@odentia/contract"
import { and, asc, eq, inArray, lt, sql } from "drizzle-orm"
import { moveStoredFiles } from "../bucket-move.js"
import { noteDemoProgress } from "../contract.js"
import type { Buckets } from "../files.js"
import { isCurrency } from "../stores.js"
import { DEMO_STEPS, type DemoStep, fillDemoStoreIn } from "./build.js"
import { DEMO_RECIPES } from "./recipes.js"

/**
 * Las tiendas de demo que pide la administración por el acuerdo (ADR 0254): recibir el pedido
 * (`demo.build`), armarla en un trabajo aparte con su avance (`demo.progress`) y borrarla
 * entera (`demo.delete`). Todo con el dueño de la base: la aplicación nunca toca su armado.
 */

type Result = { status: "done" | "failed"; message: string }

/** Lo que tarda como mucho sin latir: más, y el armado se da por fallido. */
const STALE_MS = 10 * 60_000

/**
 * Recibe el pedido de armar una demo, en la transacción del pedido: deja la tienda vacía, marcada
 * demo (sin equipo: nadie la ve hasta que esté armada), y su armado por tomar. Repetido, o con un
 * armado que ya va, no arma otra; uno que falló se vuelve a tomar.
 */
export async function acceptDemoBuild(
  tx: Db,
  data: Extract<AdminRequest, { type: "demo.build" }>["data"],
): Promise<Result> {
  const [existing] = await tx
    .select({ demoKind: store.demoKind })
    .from(store)
    .where(eq(store.id, data.account))
  const [build] = await tx
    .select({ state: storeDemoBuild.state })
    .from(storeDemoBuild)
    .where(eq(storeDemoBuild.storeId, data.account))
  if (existing && (!existing.demoKind || !build))
    return { status: "failed", message: "Esa tienda ya existe y no es de demo: no se toca." }
  if (build && build.state !== "failed")
    return {
      status: "done",
      message: build.state === "ready" ? "La tienda de demo ya está lista." : "Ya se está armando.",
    }
  if (!isCurrency(data.currency))
    return {
      status: "failed",
      message: `gestorIA no vende en ${data.currency}: elige otra moneda.`,
    }
  // La copia de la cuenta de quien la presenta: la de la administración hasta que entre.
  await tx
    .insert(accountCopy)
    .values({
      userId: data.presenter.userId,
      name: data.presenter.name,
      email: data.presenter.email,
    })
    .onConflictDoNothing()
  const [copy] = await tx
    .select({ state: accountCopy.state })
    .from(accountCopy)
    .where(eq(accountCopy.userId, data.presenter.userId))
  if (copy?.state !== "active")
    return { status: "failed", message: "La cuenta de quien la presenta está cerrada o bloqueada." }
  if (!existing)
    await tx.insert(store).values({
      id: data.account,
      name: data.name,
      currency: data.currency,
      country: data.country,
      demoKind: data.kind,
      createdBy: data.presenter.userId,
    })
  const fields = {
    name: data.name,
    kind: data.kind,
    currency: data.currency,
    country: data.country,
    presenterUserId: data.presenter.userId,
    presenterName: data.presenter.name,
    presenterEmail: data.presenter.email,
    state: "pending" as const,
    step: null,
    done: 0,
    total: DEMO_STEPS.length,
    error: null,
    heartbeatAt: null,
    updatedAt: new Date(),
  }
  await tx
    .insert(storeDemoBuild)
    .values({ storeId: data.account, ...fields })
    .onConflictDoUpdate({ target: storeDemoBuild.storeId, set: fields })
  await noteDemoProgress(tx, data.account, {
    status: "building",
    step: null,
    done: 0,
    total: DEMO_STEPS.length,
    message: null,
  })
  return { status: "done", message: "La tienda de demo se está armando." }
}

/** Anota cómo va (en su propia transacción) y lo avisa a la administración. */
async function report(
  ownerDb: Db,
  storeId: string,
  next: {
    state: "building" | "ready" | "failed"
    step: DemoStep | null
    done: number
    error?: string | null
  },
): Promise<void> {
  await ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    await tx
      .update(storeDemoBuild)
      .set({
        state: next.state,
        step: next.step,
        done: next.done,
        error: next.error ?? null,
        heartbeatAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(storeDemoBuild.storeId, storeId))
    await noteDemoProgress(tx, storeId, {
      status: next.state,
      step: next.step,
      done: next.done,
      total: DEMO_STEPS.length,
      message: next.error ?? null,
    })
  })
}

export interface DemoRunDeps {
  files: Buckets | null
  /** Envía ya lo que está en la bandeja del acuerdo, para que el avance se vea al momento. */
  nudge?: () => Promise<void>
}

/**
 * Una vuelta de las demos: da por fallido lo que dejó de latir y arma la siguiente por tomar, una
 * por vez. La tienda se llena en una sola transacción: si algo falla, no queda nada a medias y la
 * demo dice por qué. Las fotos van a su bucket después, como las de cualquier tienda.
 */
export async function runDemoBuilds(ownerDb: Db, deps: DemoRunDeps, now = new Date()) {
  const stale = await ownerDb
    .select({ storeId: storeDemoBuild.storeId, done: storeDemoBuild.done })
    .from(storeDemoBuild)
    .where(
      and(
        eq(storeDemoBuild.state, "building"),
        lt(storeDemoBuild.heartbeatAt, new Date(now.getTime() - STALE_MS)),
      ),
    )
  for (const one of stale)
    await report(ownerDb, one.storeId, {
      state: "failed",
      step: null,
      done: one.done,
      error: "El armado se cortó a medias: intenta de nuevo.",
    })

  const [job] = await ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const [next] = await tx
      .select()
      .from(storeDemoBuild)
      .where(eq(storeDemoBuild.state, "pending"))
      .orderBy(asc(storeDemoBuild.createdAt))
      .limit(1)
      .for("update", { skipLocked: true })
    if (!next) return []
    await tx
      .update(storeDemoBuild)
      .set({
        state: "building",
        attempts: sql`${storeDemoBuild.attempts} + 1`,
        heartbeatAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(storeDemoBuild.storeId, next.storeId))
    return [next]
  })
  if (!job) return { built: 0, failed: stale.length }

  const nudge = async () => {
    await deps.nudge?.().catch(() => undefined)
  }
  try {
    const recipe = DEMO_RECIPES[job.kind]
    // Ya llena (se cortó después de llenarla, antes de terminar): no se llena otra vez, se sigue
    // con las fotos. Su equipo nace en el mismo llenado, así que con equipo, está llena.
    const [filled] = await ownerDb
      .select({ userId: storeMember.userId })
      .from(storeMember)
      .where(eq(storeMember.storeId, job.storeId))
      .limit(1)
    if (!filled)
      await ownerDb.transaction(async (raw) => {
        await fillDemoStoreIn(
          raw as unknown as Db,
          {
            storeId: job.storeId,
            name: job.name,
            presenter: {
              userId: job.presenterUserId,
              name: job.presenterName,
              email: job.presenterEmail,
            },
          },
          recipe,
          deps.files,
          async (step) => {
            await report(ownerDb, job.storeId, {
              state: "building",
              step,
              done: DEMO_STEPS.indexOf(step),
            })
            await nudge()
          },
        )
      })
    // Las fotos a su bucket, como las de cualquier tienda: sin buckets, se quedan en la base.
    await report(ownerDb, job.storeId, {
      state: "building",
      step: "photos",
      done: DEMO_STEPS.indexOf("photos"),
    })
    if (deps.files)
      for (let round = 0; round < 50; round++) {
        const moved = await moveStoredFiles(ownerDb, deps.files)
        if (!moved.more) break
      }
    await report(ownerDb, job.storeId, { state: "ready", step: null, done: DEMO_STEPS.length })
    await nudge()
    return { built: 1, failed: stale.length }
  } catch (error) {
    console.error(`gestoria-api: la demo ${job.storeId} no se pudo armar`, error)
    const [last] = await ownerDb
      .select({ done: storeDemoBuild.done })
      .from(storeDemoBuild)
      .where(eq(storeDemoBuild.storeId, job.storeId))
    await report(ownerDb, job.storeId, {
      state: "failed",
      step: null,
      done: last?.done ?? 0,
      error: "No se pudo armar: no quedó nada a medias. Intenta de nuevo.",
    })
    await nudge()
    return { built: 0, failed: stale.length + 1 }
  }
}

/** Las tablas que no se borran con la tienda: lo que la administración ya pidió queda anotado. */
const KEPT = new Set(["contract_request_receipt"])

/**
 * Borra una tienda de demo entera, en la transacción del pedido. Solo una que se armó como demo
 * (su tipo y su armado, que la aplicación nunca escribe): una de verdad no se toca. Las tablas se
 * leen de la base (todas las que tienen `store_id`), así una tabla nueva no deja restos; se borran
 * en el orden que permiten sus claves foráneas, cada intento en su propio punto de vuelta. Las
 * fotos y videos quedan para el borrado del almacenamiento (`media_trash`).
 */
export async function deleteDemoStore(tx: Db, storeId: string): Promise<Result> {
  const [shop] = await tx
    .select({ demoKind: store.demoKind })
    .from(store)
    .where(eq(store.id, storeId))
  if (!shop) return { status: "done", message: "La tienda de demo ya no estaba." }
  // Con candado: el trabajo no la toma para armarla mientras se borra (y si la está armando, espera).
  const [build] = await tx
    .select({ state: storeDemoBuild.state })
    .from(storeDemoBuild)
    .where(eq(storeDemoBuild.storeId, storeId))
    .for("update")
  if (!shop.demoKind || !build)
    return { status: "failed", message: "Esa tienda no es de demo: no se borra." }
  if (build.state === "building")
    return { status: "failed", message: "Se está armando: bórrala cuando termine." }
  const tables = (
    (await tx.execute(sql`
      select c.table_name as name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
      where c.table_schema = current_schema() and c.column_name = 'store_id'
        and t.table_type = 'BASE TABLE'
      order by c.table_name`)) as unknown as Array<{ name: string }>
  )
    .map((row) => row.name)
    .filter((name) => !KEPT.has(name))
  let pending = tables
  for (let pass = 0; pass < 12 && pending.length > 0; pass++) {
    const blocked: string[] = []
    for (const name of pending) {
      try {
        await tx.transaction((inner) =>
          inner.execute(sql`delete from ${sql.identifier(name)} where store_id = ${storeId}`),
        )
      } catch {
        blocked.push(name)
      }
    }
    if (blocked.length === pending.length) break
    pending = blocked
  }
  if (pending.length > 0)
    throw new Error(`demo: no se pudo borrar lo de ${pending.join(", ")} de la tienda ${storeId}`)
  await tx
    .delete(store)
    .where(and(eq(store.id, storeId), inArray(store.demoKind, [...DEMO_STORE_KINDS])))
  return { status: "done", message: "Tienda de demo borrada." }
}
