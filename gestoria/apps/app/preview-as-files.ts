import { createReadStream, statSync } from "node:fs"
import { extname, join, normalize, resolve, sep } from "node:path"
import type { Plugin } from "vite"

/** Lo que la app publica, con el tipo que le pone Cloudflare. */
const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".mjs": "text/javascript; charset=utf-8",
  ".pbf": "application/x-protobuf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
}

function fileIn(dir: string, pathname: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }
  const file = normalize(join(dir, decoded))
  if (file !== dir && !file.startsWith(dir + sep)) return null
  try {
    return statSync(file).isFile() ? file : null
  } catch {
    return null
  }
}

/**
 * `vite preview` como Cloudflare (`wrangler.jsonc`): solo lo que se publica (`dist/client`, o la
 * carpeta de `GESTORIA_APP_CLIENT_DIR`), y toda página que no es un archivo devuelve `index.html`.
 * Sin esto, el `vite preview` de Start armaría cada página en un servidor, cosa que en producción
 * no pasa. Lo usan los e2e de gestorIA y la QA.
 */
export function previewAsFiles(): Plugin {
  return {
    name: "gestoria:preview-as-files",
    configurePreviewServer(server) {
      const client = server.config.environments.client?.build.outDir ?? "dist/client"
      const dir = resolve(server.config.root, client)
      server.middlewares.use((req, res, next) => {
        // Al armar, Start escribe la página de arranque pidiéndosela a este mismo `vite preview`
        // (con `X-TSS_SHELL`): esa sí la arma su servidor.
        if (req.headers["x-tss_shell"] || (req.method !== "GET" && req.method !== "HEAD"))
          return next()
        const pathname = new URL(req.url ?? "/", "http://localhost").pathname
        // Como Cloudflare: la página de arranque solo para lo que se abre como página. Un archivo que no
        // existe (un pedazo de una versión anterior) da 404, y así salta el aviso de versión nueva.
        const page =
          req.headers["sec-fetch-mode"] === "navigate" ||
          /text\/html/.test(req.headers.accept ?? "")
        const file = fileIn(dir, pathname) ?? (page ? fileIn(dir, "/index.html") : null)
        if (!file) {
          res.statusCode = 404
          return res.end()
        }
        res.statusCode = 200
        res.setHeader("Content-Type", TYPES[extname(file)] ?? "application/octet-stream")
        res.setHeader("Cache-Control", "no-cache")
        if (req.method === "HEAD") return res.end()
        createReadStream(file).pipe(res)
      })
    },
  }
}
