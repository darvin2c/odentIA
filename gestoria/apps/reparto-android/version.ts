import current from "./app-version.json"

/**
 * La versión que ve la gente: mayor.menor.fix (SemVer). El mayor es el número del instalador
 * (APK); el menor son mejoras y el fix correcciones, que llegan por aire. Se sube en
 * `app-version.json` con cada publicación: sin un número mayor, la publicación se detiene.
 */
export const APP_VERSION: string = current.version

const dayOf = (date: Date) =>
  date.toLocaleDateString("es-PE", { day: "numeric", month: "short", timeZone: "America/Lima" })

/** Lo que se ve al pie: la versión que corre y, si llegó por aire, de cuándo es. */
export function versionLabel(
  update: { isEmbeddedLaunch: boolean; createdAt: Date | null },
  version: string = APP_VERSION,
) {
  const base = `Versión ${version}`
  return update.isEmbeddedLaunch || !update.createdAt
    ? base
    : `${base} · ${dayOf(update.createdAt)}`
}

/** El número que viaja en el manifiesto de una actualización publicada, si lo trae. */
export function versionOf(manifest: unknown): string | null {
  const found = (manifest as { extra?: { courierVersion?: unknown } } | null | undefined)?.extra
    ?.courierVersion
  return typeof found === "string" ? found : null
}

export type UpdateStep = "checking" | "downloading" | "ready" | "current" | "unknown"

/** Lo que dice la ventana de versión sobre la última actualización publicada. */
export function updateStatus(state: {
  checking: boolean
  downloading: boolean
  /** La que ya bajó y espera que la persona reinicie. */
  ready: { version: string | null; createdAt: Date } | null
  /** La que el servidor dijo que hay y todavía no bajó. */
  available: { version: string | null; createdAt: Date } | null
  checked: boolean
  failed: boolean
}): { step: UpdateStep; latest: string; note: string } {
  const named = (found: { version: string | null; createdAt: Date }) =>
    `Última publicada: ${found.version ?? "nueva"} · ${dayOf(found.createdAt)}`
  const next = state.ready ?? state.available
  if (state.ready)
    return { step: "ready", latest: named(state.ready), note: "Descargada. Reinicia para usarla." }
  if (state.downloading)
    return { step: "downloading", latest: next ? named(next) : "", note: "Descargando…" }
  if (state.checking)
    return { step: "checking", latest: "", note: "Buscando la última actualización…" }
  if (next) return { step: "unknown", latest: named(next), note: "Todavía no se descarga." }
  if (state.failed)
    return { step: "unknown", latest: "", note: "No pudimos comprobar si hay una más nueva." }
  if (!state.checked) return { step: "unknown", latest: "", note: "Aún sin comprobar." }
  return { step: "current", latest: "Tienes la última publicada.", note: "Estás al día" }
}
