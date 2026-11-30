/**
 * Lo que dice «Mi perfil» al pie: el número del APK y, si corre una actualización por aire, de
 * cuándo es y su código corto. Sirve para que soporte sepa qué tiene el celular.
 */
export function versionLabel(
  build: string | null,
  update: { isEmbeddedLaunch: boolean; createdAt: Date | null; updateId: string | null },
) {
  const base = `Versión ${build ?? "?"}`
  if (update.isEmbeddedLaunch || !update.createdAt || !update.updateId) return base
  const day = update.createdAt.toLocaleDateString("es-PE", {
    day: "numeric",
    month: "short",
    timeZone: "America/Lima",
  })
  return `${base} · actualizada el ${day} · ${update.updateId.slice(0, 6)}`
}
