import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import test from "node:test"

// Los imports sin extensión y `import.meta.env` son de Vite: aquí se resuelven a mano.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./origin")
      return {
        url: 'data:text/javascript,export const API_ORIGIN = "https://api.test"; export const withVisitor = (send) => send',
        shortCircuit: true,
      }
    return next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const { readPrivateChat, readWebChat, writePrivateChat, writeWebChat } = await import("../src/lib/chat-proxy.ts")

const ORIGIN = "https://rosa.gestoria24.com"
const ID = "3f1b2c44-9a1e-4c3b-8d2a-6f7e8a9b0c1d"
const KEY = "k".repeat(43)
const SESSION = "s".repeat(43)
const MESSAGE = JSON.stringify({ id: ID, text: "hola" })

function contextOf({ cookies = {}, origin = ORIGIN, body = MESSAGE } = {}) {
  const jar = new Map(Object.entries(cookies))
  return {
    jar,
    url: new URL(`${ORIGIN}/api/chat`),
    request: new Request(`${ORIGIN}/api/chat`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body,
    }),
    cookies: {
      get: (name) => (jar.has(name) ? { value: jar.get(name) } : undefined),
      set: (name, value) => jar.set(name, value),
      delete: (name) => jar.delete(name),
    },
  }
}

/** La API de mentira: anota lo que le piden y responde en orden. */
function apiOf(...answers) {
  const calls = []
  const send = async (url, init) => {
    calls.push({ path: url.pathname, key: init.headers.Authorization, body: init.body })
    const [status, data] = answers.shift()
    return new Response(JSON.stringify(data), { status })
  }
  return { calls, send }
}

test("sin carrito abre uno, guarda su clave y nunca la entrega a la página", async () => {
  const context = contextOf()
  const api = apiOf(
    [201, { key: KEY, cart: { id: ID } }],
    [200, { status: "ready", messages: [] }],
  )
  const response = await writeWebChat(context, "messages", false, api.send)
  assert.equal(response.status, 200)
  assert.equal(context.jar.get("__Host-gestoria_cart"), `${ID}.${KEY}`)
  assert.deepEqual(api.calls[1], {
    path: `/public/stores/rosa/carts/${ID}/messages`,
    key: `Bearer ${KEY}`,
    body: MESSAGE,
  })
  assert.ok(!(await response.text()).includes(KEY))
})

test("otra web no escribe y leer sin carrito no llama a la tienda", async () => {
  const api = apiOf()
  const other = contextOf({ origin: "https://otra.example" })
  assert.equal((await writeWebChat(other, "messages", false, api.send)).status, 403)
  assert.equal((await readWebChat(contextOf(), false, api.send)).status, 200)
  assert.equal(api.calls.length, 0)
})

test("una caída no abre otro carrito: el reintento usa el mismo", async () => {
  const context = contextOf({ cookies: { "__Host-gestoria_cart": `${ID}.${KEY}` } })
  const response = await writeWebChat(context, "messages", false, async () => {
    throw new Error("sin red")
  })
  assert.equal(response.status, 503)
  assert.equal(context.jar.get("__Host-gestoria_cart"), `${ID}.${KEY}`)
})

test("la conversación privada usa solo su sesión y la olvida si terminó", async () => {
  const context = contextOf({
    cookies: { "__Host-gestoria_chat": SESSION, "__Host-gestoria_cart": `${ID}.${KEY}` },
  })
  const api = apiOf([401, { error: { code: "CHAT_SESSION_ENDED" } }])
  assert.equal((await writePrivateChat(context, false, api.send)).status, 401)
  assert.equal(api.calls[0].key, `Bearer ${SESSION}`)
  assert.equal(api.calls[0].path, "/public/stores/rosa/chat/messages")
  assert.equal(context.jar.has("__Host-gestoria_chat"), false)
  assert.equal((await writePrivateChat(contextOf(), false, api.send)).status, 401)
  assert.equal(api.calls.length, 1)
})

test("el panel lee la conversación privada solo con su sesión; sin ella conversa como web", async () => {
  const api = apiOf(
    [200, { shop: { name: "Rosa" }, code: "CR-12", messages: [{ author: "sofi", text: "hola" }] }],
    [401, { error: { code: "CHAT_SESSION_ENDED" } }],
  )
  const none = await readPrivateChat(contextOf(), false, api.send)
  assert.deepEqual(await none.json(), { private: false })
  assert.equal(api.calls.length, 0)
  const open = await readPrivateChat(
    contextOf({ cookies: { "__Host-gestoria_chat": SESSION } }),
    false,
    api.send,
  )
  assert.equal((await open.json()).private, true)
  assert.equal(api.calls[0].path, "/public/stores/rosa/chat/history")
  assert.equal(api.calls[0].key, `Bearer ${SESSION}`)
  const ended = contextOf({ cookies: { "__Host-gestoria_chat": SESSION } })
  assert.deepEqual(await (await readPrivateChat(ended, false, api.send)).json(), { private: false })
  assert.equal(ended.jar.has("__Host-gestoria_chat"), false)
})
