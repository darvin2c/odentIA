/**
 * Lo que el servidor dijo de cada dato de un envío rechazado. `ApiError` lo guarda en
 * `shape.fields` (`lib/api.ts` de la clínica), no en `fields`: leerlo de ahí dejaba el error de
 * la receta sin mostrarse junto a su campo y caía siempre al mensaje general.
 */
export function serverFields(cause: unknown): Record<string, string> | undefined {
  const fields = (cause as { shape?: { fields?: Record<string, string> } } | null | undefined)?.shape?.fields
  return fields && Object.keys(fields).length > 0 ? fields : undefined
}
