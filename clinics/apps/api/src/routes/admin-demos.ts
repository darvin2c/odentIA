import { CLINICAL_PRODUCTS } from "@odentia/clinical"
import type { Db } from "@odentia/db"
import { DEMO_MONTHS, DEMO_SIZES } from "@odentia/db/schema/admin-demos"
import { DEMO_STORE_KINDS } from "@odentia/contract"
import {
  type AppContractSender,
  deleteDemo,
  deliverAppContractRequests,
  getDemoById,
  getDemoOfOrganization,
  getDemoOptions,
  listDemos,
  markDemoOpened,
  requestDemo,
  resetDemo,
} from "@odentia/services"
import { Hono } from "hono"
import { z } from "zod"
import type { AppDeps } from "../app.js"
import { adminContextOf } from "../lib/admin-context.js"
import { runService, serviceErrorResponse, validationError } from "./helpers.js"

/**
 * Las demos para presentar (ADR 0096): pedirlas, ver cómo van, volver a
 * empezar y borrarlas. Las arma el worker. Crear, volver a empezar y borrar
 * son de la administración (el servicio lo exige); soporte las lee.
 */
const DEMO_NAME_WORDS = "El nombre va de 3 a 80 letras"

const months = z.coerce
  .number()
  .int("La historia es de 6, 12 o 24 meses")
  .refine(
    (value) => (DEMO_MONTHS as readonly number[]).includes(value),
    "La historia es de 6, 12 o 24 meses",
  )

const baseDemo = {
  kind: z.string().trim().min(1, "Elige el tipo de demo").max(60, "Elige el tipo de demo"),
  name: z.string().trim().min(3, DEMO_NAME_WORDS).max(80, DEMO_NAME_WORDS),
  presenterUserId: z
    .string()
    .trim()
    .min(1, "Elige quién la presenta")
    .max(200, "Quien presenta es alguien del equipo de la administración"),
}

/** Una tienda de gestorIA: sin tamaño ni historia, solo de Perú y de un tipo del acuerdo. */
const gestoriaDemoInput = z
  .object({
    ...baseDemo,
    product: z.literal("gestoria", "Elige el producto"),
    kind: z.enum(DEMO_STORE_KINDS, "Elige el tipo de tienda"),
    countryCode: z.literal("PE", "Las demos de gestorIA son de Perú"),
    // Se aceptan y se ignoran: una tienda no tiene tamaño ni historia.
    size: z.unknown().optional(),
    months: z.unknown().optional(),
  })
  .strict()
  .transform(({ size: _size, months: _months, ...rest }) => rest)

const clinicDemoInput = z
  .object({
    product: z.enum(CLINICAL_PRODUCTS, "Elige el producto"),
    kind: baseDemo.kind,
    size: z.enum(DEMO_SIZES, "Elige el tamaño"),
    months,
    countryCode: z.enum(["PE", "CO", "MX"], "Las demos son de Perú, Colombia o México"),
    name: baseDemo.name,
    presenterUserId: baseDemo.presenterUserId,
  })
  .strict()

/** Según el producto: una clínica pide su receta entera; una tienda, solo lo suyo. */
function parseDemoInput(body: unknown) {
  const isGestoria =
    typeof body === "object" && body !== null && (body as { product?: unknown }).product === "gestoria"
  return isGestoria ? gestoriaDemoInput.safeParse(body) : clinicDemoInput.safeParse(body)
}

const deleteInput = z
  .object({
    confirmName: z.string("Escribe el nombre de la demo para borrarla").max(120, "Escribe el nombre de la demo para borrarla"),
  })
  .strict()

export function createAdminDemosRoute(
  deps: Pick<AppDeps, "ownerDb" | "storage"> & { appContractSenders?: AppContractSender[] },
) {
  const app = new Hono()
  const senders = deps.appContractSenders ?? []
  // Los pedidos a gestorIA salen en el momento; si no llegan, los reintenta el trabajador.
  const sendNow = () => {
    if (!senders.length) return
    void deliverAppContractRequests(deps.ownerDb, senders).catch((error: unknown) =>
      console.error("api: pedido de demo a una app", error),
    )
  }
  const owner = <T>(fn: (tx: Db) => Promise<T>): Promise<T> =>
    deps.ownerDb.transaction((tx) => fn(tx as Db))

  app.get("/options", (c) => runService(c, 200, () => owner((tx) => getDemoOptions(tx))))
  app.get("/", (c) =>
    runService(c, 200, () => owner(async (tx) => ({ items: await listDemos(tx) }))),
  )
  app.get("/organization/:orgId", (c) =>
    runService(c, 200, () =>
      owner(async (tx) => ({ demo: await getDemoOfOrganization(tx, c.req.param("orgId")) })),
    ),
  )

  app.get("/:id", (c) =>
    runService(c, 200, () => owner(async (tx) => ({ demo: await getDemoById(tx, c.req.param("id")) }))),
  )

  app.post("/", async (c) => {
    const actor = adminContextOf(c)
    const parsed = parseDemoInput(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const response = await runService(c, 201, () =>
      owner((tx) => requestDemo(tx, actor, parsed.data, senders)),
    )
    if (response.status === 201) sendNow()
    return response
  })

  app.post("/:id/reset", async (c) => {
    const response = await runService(c, 200, () =>
      owner((tx) => resetDemo(tx, adminContextOf(c), c.req.param("id"), senders)),
    )
    if (response.status === 200) sendNow()
    return response
  })

  app.post("/:id/open", (c) =>
    runService(c, 200, async () => {
      await owner((tx) => markDemoOpened(tx, c.req.param("id")))
      return { ok: true }
    }),
  )

  app.delete("/:id", async (c) => {
    const actor = adminContextOf(c)
    const parsed = deleteInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    try {
      const purged = await owner((tx) =>
        deleteDemo(tx, actor, c.req.param("id"), parsed.data.confirmName, senders),
      )
      sendNow()
      // Ya confirmado el borrado: lo que la clínica tenía guardado se quita después.
      for (const key of purged.storageKeys)
        await deps.storage.deleteAttachment(key).catch(() => undefined)
      return c.json({ data: { ok: true } })
    } catch (error) {
      const response = serviceErrorResponse(c, error)
      if (response) return response
      throw error
    }
  })

  return app
}
