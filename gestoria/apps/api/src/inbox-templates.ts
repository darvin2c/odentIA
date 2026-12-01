import type { OutboundMessage, ProviderTemplate } from "@odentia/channels"

/**
 * Lo que gestorIA sabe enviar: aprobado, sin encabezado con datos y con hasta 10 datos. Lleva
 * también los de botón de respuesta y los de botón que abre la página del pedido (lienzo «WhatsApp:
 * lo que nos falta», tablero 06): ese botón se completa con el pedido del chat al enviar.
 */
export function usableTemplate(row: ProviderTemplate) {
  return row.status === "aprobada" && !row.unsupported && row.variables <= 10
}

/** Solo sale el cuerpo aprobado que reproduce el texto. Los importes y las referencias se conservan. */
export function matchingTemplate(
  rows: ProviderTemplate[],
  text: string,
  name: string | null,
  language?: string,
): OutboundMessage["kind"] | null {
  for (const row of rows) {
    if (
      !usableTemplate(row) ||
      (name && row.name !== name) ||
      (language && row.language !== language)
    )
      continue
    const parts = row.body.split(/\{\{\d+\}\}/)
    if (parts.length !== row.variables + 1 || !text.startsWith(parts[0]!)) continue
    let at = parts[0]!.length
    const params: string[] = []
    for (let i = 1; i < parts.length; i++) {
      const suffix = parts[i]!
      const end =
        i === parts.length - 1 && text.endsWith(suffix)
          ? text.length - suffix.length
          : suffix
            ? text.indexOf(suffix, at)
            : -1
      if (end <= at || /[\r\n]/.test(text.slice(at, end))) break
      params.push(text.slice(at, end))
      at = end + suffix.length
    }
    if (params.length === row.variables && at === text.length)
      return { type: "template", name: row.name, language: row.language, params }
  }
  return null
}
