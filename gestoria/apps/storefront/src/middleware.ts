import { defineMiddleware } from "astro:middleware"
import { adminDoorOf } from "./lib/store"

/** `admin.gestoria24.com` lleva a la administración del grupo, con la misma sesión. */
export const onRequest = defineMiddleware((context, next) => {
  const door = adminDoorOf(context.url.hostname)
  return door ? context.redirect(door, 307) : next()
})
