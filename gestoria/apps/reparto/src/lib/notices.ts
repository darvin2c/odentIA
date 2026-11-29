import { api } from "@gestoria/entrada/api"
import { createDevicePush } from "@odentia/ui-patterns"

/**
 * Los avisos al celular de gestorIA Reparto (ADR 0247). Lo del navegador (el permiso, la
 * suscripción, la clave VAPID) es lo común de las clínicas y de la tienda (`createDevicePush` de
 * @odentia/ui-patterns); aquí, su servidor y su service worker (`public/sw.js`). Es la misma API y
 * las mismas claves que la tienda, con rutas propias: el celular queda marcado como de esta app.
 */
export const device = createDevicePush({
  request: (path, init) => {
    const call = api<unknown>(path, {
      ...(init?.method ? { method: init.method } : {}),
      ...(init?.body === undefined ? {} : { body: init.body }),
    })
    const signal = init?.signal
    if (!signal) return call
    // Al cerrar sesión no se espera de más: el servicio de push olvida solo lo que no se apagó.
    return Promise.race([
      call,
      new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
      ),
    ])
  },
  paths: {
    key: "/api/courier/push/key",
    subscriptions: "/api/courier/push/device",
    state: "/api/courier/push/device/status",
  },
  readKey: (response) => (response as { publicKey: string | null }).publicKey,
  readActive: (response) => (response as { active: boolean }).active,
})
