import { toast } from "@odentia/ui"

/**
 * Una parte de la app que no bajó: casi siempre, una versión nueva desplegada
 * con la pestaña abierta (Vite pone la huella de cada archivo en su nombre y el
 * despliegue deja solo los nuevos), a veces un corte de la conexión. Lo que
 * baja recién al abrirse (las piezas, el 3D, los lectores de imágenes) no se
 * encuentra. No se recarga sola: cortaría la subida de un CD o borraría lo que
 * alguien está escribiendo. Se avisa una vez, con la salida (ADR 0149). Lo usan las apps de las
 * clínicas y la de gestorIA: un solo aviso para todas.
 */

let warned = false

const NEW_VERSION_TEXT =
  "No se pudo cargar una parte de la página: puede haber una versión nueva o se cortó la conexión. Recarga para seguir; lo que ya guardaste no se pierde."

/** Solo lo llama `watchNewVersion`: el aviso general vive en la raíz de cada app, nunca en una pantalla. */
function markNewVersion(): void {
  if (warned || typeof window === "undefined") return
  warned = true
  toast(NEW_VERSION_TEXT, {
    id: "version-nueva",
    duration: Number.POSITIVE_INFINITY,
    action: { label: "Recargar", onClick: () => window.location.reload() },
  })
}

/**
 * Escucha el aviso de Vite (`vite:preloadError`), que llega por todo `import()` que no baja, también
 * el que una pantalla atrapa. Va solo en la raíz de cada app (`__root.tsx`); ninguna pantalla lo
 * llama. Devuelve cómo quitarlo.
 */
export function watchNewVersion(): () => void {
  const onError = () => markNewVersion()
  window.addEventListener("vite:preloadError", onError)
  return () => window.removeEventListener("vite:preloadError", onError)
}
