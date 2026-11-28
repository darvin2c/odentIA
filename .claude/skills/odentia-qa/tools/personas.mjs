// Las personas de la demo de gestorIA en la QA (lo levanta `entorno.sh … gestoria`). La cuenta de
// mentira del arnés de sus e2e (`gestoria/e2e/servidor.ts`) atiende a una sola persona a la vez,
// así que cada persona tiene su propia web y su propia entrada a la cuenta: antes de cada pedido a la
// cuenta, en fila, fija a su persona (`POST /__como/<persona>`). Así varias voces trabajan a la vez,
// cada una siempre con la suya. A la API le cambia el origen por el que espera el arnés y devuelve el
// permiso CORS al origen de verdad. No toca el repositorio.
//
// Uso: node personas.mjs <api> <cuenta> <web> <api-del-proxy> <persona>:<su-web>:<su-cuenta> …
//   <api>, <cuenta> y <web> son los puertos del arnés; <su-web> es el puerto donde corre la web armada
//   para esa persona, y <su-cuenta>, el de su entrada a la cuenta.
import http from "node:http"

const [api, cuenta, web, apiProxy, ...personas] = process.argv.slice(2)
if (!api || !cuenta || !web || !apiProxy || personas.length === 0) {
  console.error("uso: node personas.mjs <api> <cuenta> <web> <api-del-proxy> <persona>:<su-web>:<su-cuenta> …")
  process.exit(2)
}
const REAL = `http://127.0.0.1:${web}`
const lista = personas.map((p) => {
  const [nombre, suWeb, suCuenta] = p.split(":")
  return { nombre, suWeb, suCuenta }
})
const MIAS = new Set(lista.map((p) => `http://127.0.0.1:${p.suWeb}`))
let fila = Promise.resolve()

function leer(req) {
  return new Promise((ok) => {
    const partes = []
    req.on("data", (c) => partes.push(c))
    req.on("end", () => ok(Buffer.concat(partes)))
  })
}

function pedir(puerto, method, path, headers, body) {
  return new Promise((ok, falla) => {
    const sube = http.request({ host: "127.0.0.1", port: puerto, path, method, headers }, (r) => {
      const partes = []
      r.on("data", (c) => partes.push(c))
      r.on("end", () => ok({ status: r.statusCode ?? 502, headers: r.headers, body: Buffer.concat(partes) }))
    })
    sube.on("error", falla)
    if (body?.length) sube.write(body)
    sube.end()
  })
}

function cabeceras(req, destino) {
  const h = { ...req.headers, host: `127.0.0.1:${destino}` }
  if (MIAS.has(req.headers.origin)) h.origin = REAL
  if (h.referer) for (const m of MIAS) h.referer = h.referer.replace(m, REAL)
  return h
}

function devolverOrigen(headers, origen) {
  const out = { ...headers }
  if (out["access-control-allow-origin"] === REAL && MIAS.has(origen)) out["access-control-allow-origin"] = origen
  return out
}

// La API, en tubo: lo que llega de a poco (un chat que se escribe) no se corta.
http
  .createServer((req, res) => {
    const sube = http.request(
      { host: "127.0.0.1", port: api, path: req.url, method: req.method, headers: cabeceras(req, api) },
      (r) => {
        res.writeHead(r.statusCode ?? 502, devolverOrigen(r.headers, req.headers.origin))
        r.pipe(res)
      },
    )
    sube.on("error", (e) => {
      res.writeHead(502)
      res.end(String(e))
    })
    req.pipe(sube)
  })
  .listen(Number(apiProxy), "127.0.0.1")

// La cuenta de cada persona, en fila con las demás.
for (const p of lista) {
  http
    .createServer(async (req, res) => {
      const body = await leer(req)
      const correr = async () => {
        if (req.method !== "OPTIONS") await pedir(cuenta, "POST", `/__como/${p.nombre}`, {}, null)
        return pedir(cuenta, req.method, req.url, cabeceras(req, cuenta), body)
      }
      try {
        const r = await (fila = fila.then(correr, correr))
        const out = devolverOrigen(r.headers, req.headers.origin)
        delete out["transfer-encoding"]
        out["content-length"] = String(r.body.length)
        res.writeHead(r.status, out)
        res.end(r.body)
      } catch (e) {
        res.writeHead(502)
        res.end(String(e))
      }
    })
    .listen(Number(p.suCuenta), "127.0.0.1")
}
console.log(`personas: API en ${apiProxy}; ${lista.map((p) => `${p.nombre} en ${p.suWeb}`).join(", ")}`)
