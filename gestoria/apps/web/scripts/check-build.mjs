#!/usr/bin/env node
// Después de armar la web: comprueba que existe cada página que enlazan los correos de la cuenta
// (/terminos, /privacidad, /contacto), la portada, la 404, el mapa del sitio, robots, el ícono y la
// imagen al compartir; que lo que tiene marcas va con noindex y fuera del mapa, y que ninguna página
// enlaza a otra que no existe. Si algo falla, el armado falla y no se publica.
import { existsSync, readFileSync } from "node:fs"

const dist = new URL("../dist/", import.meta.url)
const read = (file) => readFileSync(new URL(file, dist), "utf8")
const fallos = []

const PAGINAS = [
  "index.html",
  "sofi.html",
  "como-funciona.html",
  "cobros.html",
  "entregas.html",
  "clientes.html",
  "catalogo.html",
  "inventario.html",
  "argos.html",
  "rubros.html",
  "precios.html",
  "preguntas.html",
  "terminos.html",
  "privacidad.html",
  "contacto.html",
  "arm.html",
  "arm-vs-crm.html",
  "arm-vs-chatbot.html",
  "android.html",
  "404.html",
]
// El seguimiento de una entrega: existe, no se indexa y no va en el mapa.
const SEGUIMIENTO = "delivery.html"
// Los correos de gestorIA Reparto llevan aquí (ADR 0252), y Android lo reconoce como de la app.
const COURIER_EMAIL = "courier/email.html"
const ASSET_LINKS = ".well-known/assetlinks.json"
for (const file of [
  ...PAGINAS,
  SEGUIMIENTO,
  COURIER_EMAIL,
  ASSET_LINKS,
  "sitemap-index.xml",
  "sitemap-0.xml",
  "robots.txt",
  "favicon.svg",
  "og.png",
])
  if (!existsSync(new URL(file, dist))) fallos.push(`falta ${file}`)

if (fallos.length === 0) {
  const mapa = read("sitemap-0.xml")
  // El dominio con que se armó, el mismo del mapa del sitio.
  const site = new URL(read("robots.txt").match(/Sitemap: (\S+)/)?.[1] ?? "").origin
  for (const file of PAGINAS) {
    const html = read(file)
    const marcas = /\[Por (completar|confirmar)/.test(html)
    const noindex = html.includes('name="robots" content="noindex')
    const path = file === "index.html" ? "/" : `/${file.replace(/\.html$/, "")}`
    const enMapa = mapa.includes(`<loc>${site}${path}</loc>`)
    if (marcas && !noindex) fallos.push(`${file} tiene marcas «[Por completar]» y no lleva noindex`)
    if (marcas && enMapa) fallos.push(`${file} tiene marcas y está en el mapa del sitio`)
    if (file === "404.html" && enMapa) fallos.push("la 404 está en el mapa del sitio")
    if (!marcas && file !== "404.html" && !enMapa)
      fallos.push(`${file} no está en el mapa del sitio`)
    // Cada enlace interno lleva a una página armada.
    for (const [, href] of html.matchAll(/href="(\/[^"#?]*)/g)) {
      if (href.startsWith("/_astro/")) continue
      const destino = href === "/" ? "index.html" : href.slice(1).replace(/\/$/, "")
      const existe = [destino, `${destino}.html`].some((f) => existsSync(new URL(f, dist)))
      if (!existe) fallos.push(`${file} enlaza a ${href}, que no existe`)
    }
  }
  if (!read(SEGUIMIENTO).includes('name="robots" content="noindex'))
    fallos.push(`${SEGUIMIENTO} no lleva noindex`)
  if (mapa.includes(`<loc>${site}/delivery</loc>`))
    fallos.push("el seguimiento está en el mapa del sitio")
  const correo = read(COURIER_EMAIL)
  if (!correo.includes('name="robots" content="noindex'))
    fallos.push(`${COURIER_EMAIL} no lleva noindex`)
  if (mapa.includes(`<loc>${site}/courier/email</loc>`))
    fallos.push("la página de los correos de Reparto está en el mapa del sitio")
  // La dirección lleva el token: ni se da a otros sitios ni la página se conecta con nadie.
  if (!correo.includes('name="referrer" content="no-referrer"'))
    fallos.push(`${COURIER_EMAIL} no apaga el referrer`)
  if (!correo.includes("connect-src &#39;none&#39;") && !correo.includes("connect-src 'none'"))
    fallos.push(`${COURIER_EMAIL} no impide conectarse`)
  if (/(?:src|href)="(?:https?:)?\/\/(?!gestoria24\.com)/.test(correo))
    fallos.push(`${COURIER_EMAIL} carga o enlaza algo de otro sitio`)
  const links = JSON.parse(read(ASSET_LINKS))
  if (links[0]?.target?.package_name !== "com.gestoria24.reparto")
    fallos.push(`${ASSET_LINKS} no nombra la app del repartidor`)
  if (!read("index.html").includes("gestorIA es una marca del Grupo Sallca"))
    fallos.push("la portada no lleva la firma")
  // El enlace del logo ya dice «gestorIA, inicio»: el dibujo no se lee otra vez.
  if (!/aria-label="gestorIA, inicio"><svg aria-hidden="true"/.test(read("index.html")))
    fallos.push("el logo de la cabecera no está oculto a los lectores de pantalla")
}

if (fallos.length > 0) {
  console.error(`El armado de la web de gestorIA no está listo:\n- ${fallos.join("\n- ")}`)
  process.exit(1)
}
console.log(
  `Web de gestorIA: ${PAGINAS.length} páginas, mapa del sitio, robots e imagen al compartir.`,
)
