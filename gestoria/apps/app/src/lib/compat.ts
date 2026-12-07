/**
 * Lo que la app usa y no traen los navegadores de equipos antiguos que igual la abren. La app se
 * arma para Chrome 111, Safari 16.4 y Firefox 114 (el piso de Vite y Tailwind): lo que llegó
 * después (Chrome 117 y 119, Safari 17.4) se pone aquí, solo si falta. Sin esto se caen
 * Despachos, Contraentrega y el logo de «Tu marca» en un iPhone con iOS 16. Sirve también a lo
 * común (`shared/`) y a las bibliotecas. Se carga antes que todo (`client.tsx`).
 */

const maps = Map as { groupBy?: unknown }
if (typeof maps.groupBy !== "function") {
  Object.defineProperty(Map, "groupBy", {
    configurable: true,
    writable: true,
    value<K, T>(items: Iterable<T>, keyOf: (item: T, index: number) => K): Map<K, T[]> {
      const groups = new Map<K, T[]>()
      let index = 0
      for (const item of items) {
        const key = keyOf(item, index++)
        const group = groups.get(key)
        if (group) group.push(item)
        else groups.set(key, [item])
      }
      return groups
    },
  })
}

const promises = Promise as { withResolvers?: unknown }
if (typeof promises.withResolvers !== "function") {
  Object.defineProperty(Promise, "withResolvers", {
    configurable: true,
    writable: true,
    value<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void
      let reject!: (reason?: unknown) => void
      const promise = new Promise<T>((yes, no) => {
        resolve = yes
        reject = no
      })
      return { promise, resolve, reject }
    },
  })
}

// `crypto.randomUUID` no está fuera de https (probar desde el celular por la red local) ni antes
// de Safari 15.4; `getRandomValues` sí.
if (typeof crypto !== "undefined" && typeof crypto.randomUUID !== "function") {
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    writable: true,
    value() {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      // Versión 4 y variante de RFC 9562.
      bytes[6] = (bytes[6]! & 0x0f) | 0x40
      bytes[8] = (bytes[8]! & 0x3f) | 0x80
      const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    },
  })
}

// Con los datos del sitio bloqueados en el navegador, solo tocar el almacenamiento lanza y la app
// queda en blanco: se pone uno en memoria, que dura lo que la pestaña.
if (typeof window !== "undefined") {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      void window[name]
    } catch {
      const kept = new Map<string, string>()
      const memory: Storage = {
        get length() {
          return kept.size
        },
        key: (index) => [...kept.keys()][index] ?? null,
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => void kept.set(key, String(value)),
        removeItem: (key) => void kept.delete(key),
        clear: () => kept.clear(),
      }
      Object.defineProperty(window, name, { configurable: true, value: memory })
    }
  }
}

// Un módulo, para que la prueba pueda cargarlo aparte.
export {}
