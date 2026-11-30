/**
 * Con qué se abre un mapa. MapLibre dibuja con WebGL2; un equipo antiguo (o con la aceleración
 * apagada) no lo tiene, y ahí se abre Leaflet, que no lo necesita, con nuestro fondo propio. Cada
 * motor se baja solo cuando toca: si no llega su archivo o no se puede armar, se prueba el
 * siguiente. Sin ninguno, la pantalla lo dice y queda la lista.
 */

export type Engine = "maplibre" | "leaflet"

export type Opened<M> = { engine: Engine; map: M } | { engine: null }

export function hasWebGL2(doc: Pick<Document, "createElement"> = document): boolean {
  try {
    const gl = doc.createElement("canvas").getContext("webgl2")
    if (!gl) return false
    // Solo se preguntaba: el contexto se suelta, que un equipo antiguo tiene pocos.
    gl.getExtension("WEBGL_lose_context")?.loseContext()
    return true
  } catch {
    return false
  }
}

/** Baja un motor y devuelve con qué se arma su mapa dentro de una caja. */
export type Loader<H, M> = () => Promise<(host: H) => M>

/**
 * Abre el primer motor que se pueda. Cada intento tiene su propia caja, que se quita si falla (un
 * motor que no se arma puede dejar cosas a medias). Devuelve `null` si quien lo pidió ya no está.
 */
export async function openMap<H extends { remove(): void }, M>(options: {
  webgl2: () => boolean
  maplibre: Loader<H, M>
  leaflet: Loader<H, M>
  host: () => H
  alive: () => boolean
}): Promise<Opened<M> | null> {
  const engines: Engine[] = options.webgl2() ? ["maplibre", "leaflet"] : ["leaflet"]
  for (const engine of engines) {
    let host: H | null = null
    try {
      const create = await options[engine]()
      if (!options.alive()) return null
      host = options.host()
      return { engine, map: create(host) }
    } catch (error) {
      host?.remove()
      console.warn(`No se pudo abrir el mapa con ${engine}`, error)
      if (!options.alive()) return null
    }
  }
  return { engine: null }
}

/** Cierra un mapa. Uno que ya venía fallando puede fallar también al soltarlo: no pasa de aquí. */
export function closeMap(map: { destroy(): void } | null) {
  try {
    map?.destroy()
  } catch (error) {
    console.warn("No se pudo cerrar el mapa", error)
  }
}

/** La caja de un intento, dentro de la del mapa. */
export function hostIn(root: HTMLElement): () => HTMLDivElement {
  return () => {
    const host = root.ownerDocument.createElement("div")
    host.className = "size-full!"
    root.append(host)
    return host
  }
}
