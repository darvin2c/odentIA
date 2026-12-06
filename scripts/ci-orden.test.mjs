// Vigila el orden de publicación de `.github/workflows/ci.yml`: una pantalla nunca sale antes que
// su servidor ni sin él. El 6 dic 2026 la app de gestorIA se publicó con su servidor frenado por
// una prueba, y la pantalla nueva se rompió pidiéndole al servidor viejo lo que no tenía.
// Corre en `alcance`, antes que todo: si alguien quita la regla, el CI falla de entrada.
// Uso: node --test scripts/ci-orden.test.mjs
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

// Sin retornos de carro: en Windows el archivo puede salir con CRLF.
const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8")
  .split(String.fromCharCode(13)).join("")

/** El bloque de un job: desde `  nombre:` hasta el siguiente job. */
function job(name) {
  const start = ci.indexOf(`\n  ${name}:\n`)
  assert.ok(start >= 0, `falta el job ${name}`)
  const rest = ci.slice(start + 1)
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/)
  return next < 0 ? rest : rest.slice(0, next + 1)
}

/** Los pasos de un job, cada uno con su nombre, su condición y lo que corre. */
function steps(block) {
  return block
    .split(/\n {6}- /)
    .slice(1)
    .map((step) => ({
      name: step.match(/^name: (.+)/)?.[1] ?? "",
      if: step.match(/\n {8}if: (.+)/)?.[1] ?? "",
      text: step,
    }))
}

const web = job("deploy-web")

test("las pantallas esperan a los dos servidores", () => {
  const needs = web.match(/\n {4}needs: \[(.+)\]/)?.[1].split(/,\s*/) ?? []
  assert.ok(needs.includes("deploy"), "deploy-web debe esperar a `deploy` (servidor de las clínicas)")
  assert.ok(needs.includes("deploy-gestoria"), "deploy-web debe esperar a `deploy-gestoria`")
  // Sin `!cancelled()`, GitHub saltaría las pantallas cuando un servidor se salta sin cambios.
  assert.match(web.match(/\n {4}if: >-\n([\s\S]+?)\n {4}needs:/)?.[1] ?? "", /!cancelled\(\)/)
})

test("cada pantalla se publica solo con su servidor desplegado", () => {
  const publish = steps(web).filter((s) => s.name.startsWith("Publicar "))
  assert.ok(publish.length > 0, "no encontré los pasos «Publicar …»")
  for (const s of publish) {
    const flag = s.name.includes("gestorIA") ? "GESTORIA_LISTA" : "CLINICAS_LISTAS"
    assert.ok(s.if.includes(`env.${flag} == 'true'`), `«${s.name}» debe exigir ${flag}`)
  }
  assert.match(web, /CLINICAS_LISTAS: \$\{\{ needs\.deploy\.result == 'success'/)
  assert.match(web, /GESTORIA_LISTA: \$\{\{ needs\.deploy-gestoria\.result == 'success'/)
})

test("si un servidor no se desplegó, la corrida queda en rojo", () => {
  const guard = steps(web).find((s) => s.name === "Pantallas sin su servidor")
  assert.ok(guard, "falta el paso «Pantallas sin su servidor»")
  assert.match(guard.text, /exit 1/)
})

test("ninguna pantalla se publica fuera de deploy-web", () => {
  for (const name of ci.match(/\n {2}([a-z][a-z0-9-]*):\n/g) ?? []) {
    const id = name.trim().replace(":", "")
    if (id === "deploy-web") continue
    const block = job(id)
    assert.ok(
      !/wrangler deploy(?! --dry-run)/.test(block),
      `el job ${id} publica en Cloudflare: debe hacerlo deploy-web, después de los servidores`,
    )
  }
})
