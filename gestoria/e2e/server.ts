/**
 * El entorno del recorrido de gestorIA en un navegador (ADR 0214): su base de verdad
 * (testcontainers), su servidor de verdad (`createApp`), una cuenta de mentira que firma el token
 * de quien se elija y una administración de mentira que responde el estado de la tienda. Siembra
 * una tienda abierta por la administración, con Lucía en Ventas, un pedido de soporte por aceptar
 * y una conversación que espera a una persona porque Sofi está apagada. Solo pruebas: nunca corre en producción.
 *
 * Sofi responde con el modelo de desarrollo (`fakeModel`: reglas fijas, sin red), por su misma
 * tubería. `POST /__clienta` hace escribir a una clienta en un chat de verdad (de WhatsApp) desde
 * un producto, como llegará por el canal, y Sofi le responde.
 *
 * La cuenta de mentira: `GET /api/auth/get-session` y `/api/auth/token` responden por quien diga
 * `POST /__como/<persona>` (`nadie`: sin sesión), o por quien entró con su correo y `KEY`.
 * También lo de Mi perfil que usa el recorrido de la cuenta (ADR 0218): cambiar la contraseña
 * (la actual es `KEY`; la nueva no se guarda) y activar los dos pasos con el código
 * `TOTP_CODE`. `GET /__cuenta` dice lo que pidió la pantalla. `POST /__reclamo` deja un reclamo
 * como lo anota Sofi (su conversación y su tema, con el pedido si se dice). Sin la red: ningún
 * proveedor real.
 */

import { createECDH, randomBytes, randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import {
  accountCopy,
  agentGap,
  conversation,
  conversationMessage,
  conversationTopic,
  socialConnection,
  store,
  storeMember,
  storeSupportAccess,
} from "@gestoria/db"
import { startTestDb } from "@gestoria/db/testing"
import { serve } from "@hono/node-server"
import {
  type AccountState,
  type AdminRequest,
  APP_CONTRACT_PATHS,
  CONTRACT_PATHS,
  type HelpAskAnswer,
  type HelpAskQuestion,
} from "@shared/contract"
import { signMessage } from "@shared/contract/signing"
import { eq, inArray, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { GenericContainer, Wait } from "testcontainers"
import { fakePhotosModel } from "../apps/api/src/ai-photos.js"
import { createApp } from "../apps/api/src/app.js"
import { runDemoBuilds } from "../apps/api/src/demo-store/jobs.js"
import { createS3Buckets } from "../apps/api/src/files.js"
import { defaultLinkAdapters } from "../apps/api/src/payment-link.js"
import { fakeModel } from "../apps/api/src/sofi/model.js"
import { answer } from "../apps/api/src/sofi/sofi.js"
import {
  ACCOUNT_PORT,
  API_PORT,
  KEY,
  MP_PORT,
  PEOPLE,
  STORE_ID,
  TOTP_CODE,
  WEB_PORT,
  type Who,
} from "./environment.js"
import { fakeMercadoPago } from "./mercadopago-test.js"

const ACCOUNT = `http://127.0.0.1:${ACCOUNT_PORT}`
const WEB = `http://127.0.0.1:${WEB_PORT}`
const SECRET = `whsec_${Buffer.alloc(32, 3).toString("base64")}`

const db = await startTestDb()
if (process.env.E2E_DEMO === "1") console.log("gestoria-e2e: postgres", db.container.getId())
// Los archivos (ADR 0236 y 0246): un RustFS propio, el mismo S3 de desarrollo, con los dos buckets
// (el de la tienda y el de las clientas), que se borra al terminar. Los enlaces firmados apuntan a
// su puerto en 127.0.0.1: el navegador los abre.
const rustfs = await new GenericContainer("docker.io/rustfs/rustfs:1.0.1")
  .withEnvironment({ RUSTFS_ACCESS_KEY: "gestoria", RUSTFS_SECRET_KEY: "gestoria-e2e" })
  .withExposedPorts(9000)
  .withWaitStrategy(Wait.forHttp("/health", 9000).forStatusCode(200))
  .start()
if (process.env.E2E_DEMO === "1") console.log("gestoria-e2e: rustfs", rustfs.getId())
const buckets = createS3Buckets({
  endpoint: `http://127.0.0.1:${rustfs.getMappedPort(9000)}`,
  region: "us-east-1",
  accessKeyId: "gestoria",
  secretAccessKey: "gestoria-e2e",
  bucket: "gestoria-e2e",
  attachmentsBucket: "gestoria-attachments-e2e",
})
await buckets.ensureBuckets()
const storage = buckets.store
const attachments = buckets.attachments
const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "e2e" }

/** El estado que respondería la administración: un cobro por pagar y cómo pagarlo. */
function stateOf(account: string): AccountState {
  const at = new Date().toISOString()
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()
  return {
    account,
    found: account === STORE_ID || (ANDROID && account === HOJA_ID),
    at,
    access: { allowed: true, status: "active", reason: null, readOnlyAt: null, trialEndsAt: null },
    agents: { trialExhausted: false, capReached: false },
    budget: {
      currency: "USD",
      creditCents: 500,
      creditUsedCents: 200,
      capCents: 3000,
      spentCents: 900,
      periodStart: day(-10),
      periodEnd: day(20),
    },
    plan: { code: "tienda", name: "Tienda", currency: "USD", priceCents: 1900, creditCents: 500 },
    charges: [
      {
        id: "cargo-e2e",
        periodStart: day(-40),
        periodEnd: day(-10),
        amountCents: 2380,
        paidCents: 0,
        currency: "USD",
        status: "pendiente",
        dueAt: day(5),
        lines: [{ kind: "plan", description: "Plan Tienda", quantity: 1, amountCents: 2380 }],
      },
    ],
    payments: [],
    notices: [],
    paymentMethods: [
      { code: "yape", name: "Yape", instructions: "Yapea al 999 000 000 y sube la captura." },
      { code: "transferencia", name: "Transferencia", instructions: null },
    ],
    support: [],
  }
}

/**
 * La administración responde como toda su API (`{ data: … }`). Ariadna, de mentira: si la
 * pregunta es una de la guía que llegó con ella, esa; si no, no está en la guía.
 */
const adminFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input))
  const body = String(init?.body ?? "{}")
  if (url.pathname === CONTRACT_PATHS.state) {
    const { account } = JSON.parse(body) as { account: string }
    return Response.json({ data: stateOf(account) })
  }
  if (url.pathname === CONTRACT_PATHS.help) {
    const asked = JSON.parse(body) as HelpAskQuestion
    const faq = asked.guide
      .flatMap((topic) => topic.faqs)
      .find((one) => one.q === asked.question.trim())
    const reply: HelpAskAnswer = {
      askId: randomUUID(),
      via: "respaldo",
      verdict: faq ? "seguro" : "ninguna",
      shown: faq ? [`faq:${faq.id}`] : [],
      offered: [],
      written: null,
    }
    return Response.json({ data: reply })
  }
  if (url.pathname === CONTRACT_PATHS.helpFeedback) return Response.json({ data: { ok: true } })
  return Response.json({ data: { received: true, repeated: false } })
}

const contract = { url: ACCOUNT, secret: SECRET, fetch: adminFetch }
/**
 * El ensayo de Android (`android/journey.py`, con `E2E_ANDROID_TRACE=1`) suma una segunda tienda de
 * Rosa, Hoja Viva, para ver «Hoy» con dos tiendas y sus colores. Los demás recorridos no la ven.
 */
const ANDROID = process.env.E2E_ANDROID_TRACE === "1"
const HOJA_ID = "9c2f4e1a-7b3d-4c5e-8f6a-1d2b3c4e5f60"
const model = fakeModel()
// Cobros: un Mercado Pago de mentira (OAuth, el link y su pago) que avisa a este servidor.
const mercadoPago = fakeMercadoPago({
  port: MP_PORT,
  notify: async (paymentId, notificationURL) => {
    const url = new URL(notificationURL)
    url.searchParams.set("data.id", paymentId)
    url.searchParams.set("type", "payment")
    await app.request(url.toString(), { method: "POST", body: "{}" })
  },
})
/** La llave de las credenciales; la demo la usa también para conectar sus pasarelas de prueba. */
const SECRETS_KEY = randomBytes(32)
// El ensayo de Android (`android/updates.py`) deja sus actualizaciones por aire en una carpeta,
// como la publicación de GitHub: la API lee de ahí el puntero y el celular baja los archivos de
// un servidor de archivos en el puerto 4712.
const updatesDir = process.env.E2E_UPDATES_DIR
const updates = updatesDir
  ? async (name: string) => {
      try {
        return new Uint8Array(readFileSync(join(updatesDir, name)))
      } catch {
        return null
      }
    }
  : null
if (updatesDir)
  createServer((request, response) => {
    const hash = /^\/([a-f0-9]{64})$/.exec(request.url ?? "")?.[1]
    try {
      if (!hash) throw new Error("sin huella")
      response.writeHead(200, { "content-type": "application/octet-stream" })
      response.end(readFileSync(join(updatesDir, "files", hash)))
    } catch {
      response.writeHead(404).end()
    }
  }).listen(4712, "127.0.0.1")
/**
 * Meta simulado para WhatsApp, solo con `E2E_DEMO=1` (la demo local de la QA): responde lo que pide
 * la pantalla de un número conectado (el número, los mensajes aprobados, el perfil y los envíos).
 * Nunca la red. «Conectar con Facebook» se ve, pero su ventana es de Meta y aquí no se abre.
 */
const fakeMeta = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url)
  const reply = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })
  if (url.pathname.endsWith("/message_templates") && (init.method ?? "GET") === "GET")
    return reply({
      data: [
        {
          id: "1",
          name: "gestoria_pedido_confirmado",
          language: "es",
          status: "APPROVED",
          category: "UTILITY",
          components: [
            {
              type: "BODY",
              text: "Hola, {{1}}. Tu pedido {{2}} en {{3}} quedó confirmado. Aquí ves cómo va.",
            },
          ],
        },
        {
          id: "2",
          name: "gestoria_recordar_pago",
          language: "es",
          status: "APPROVED",
          category: "UTILITY",
          components: [
            {
              type: "BODY",
              text: "Hola, {{1}}. Tu pedido {{2}} en {{3}} está esperando tu pago de {{4}}. Puedes pagarlo aquí.",
            },
          ],
        },
        {
          id: "3",
          name: "gestoria_recordar_pago_t1",
          language: "es",
          status: "PENDING",
          category: "UTILITY",
          components: [{ type: "BODY", text: "Hola, {{1}}." }],
        },
        {
          id: "4",
          name: "gestoria_salio_envio",
          language: "es",
          status: "APPROVED",
          category: "UTILITY",
          components: [
            {
              type: "BODY",
              text: "Hola, {{1}}. Tu pedido {{2}} de {{3}} salió hoy. Aquí sigues tu envío.",
            },
          ],
        },
      ],
    })
  if (url.pathname.endsWith("/messages"))
    return reply({ messages: [{ id: `wamid.${randomUUID()}` }] })
  if (/\/\d+$/.test(url.pathname))
    return reply({
      id: "1379498931910941",
      display_phone_number: "+51 987 654 321",
      verified_name: "Calzados Rosa",
    })
  return reply({ success: true })
}) as typeof fetch
const demoWhatsApp =
  process.env.E2E_DEMO === "1"
    ? {
        app: { appId: "1470990151803975", appSecret: "secreto-e2e", graphVersion: "v25.0" },
        signupConfigId: "123456789012",
        verifyToken: "token-e2e",
        secretsKey: SECRETS_KEY,
        fetch: fakeMeta,
        apiURL: `http://127.0.0.1:${API_PORT}`,
      }
    : undefined

const app = createApp({
  updates,
  ...(demoWhatsApp ? { whatsapp: demoWhatsApp } : {}),
  appDb: db.appDb,
  ownerDb: db.ownerDb,
  account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
  webURL: WEB,
  link: {
    adapters: {
      mercadopago: mercadoPago.adapter,
      // Culqi controlado, sin la red: reconoce cualquier llave secreta bien escrita y no cobra
      // nada (su ventana real no abre con las llaves de la demo).
      culqi: {
        check: async () => "ok",
        charge: async () => ({
          kind: "declined",
          message: "Prueba de gestorIA: aquí no se cobra.",
        }),
      },
    },
    secretsKey: SECRETS_KEY,
    apiURL: `http://127.0.0.1:${API_PORT}`,
    app: {
      clientId: "app-e2e",
      clientSecret: "secreto-e2e",
      redirectURL: `${WEB}/mercadopago/vuelta`,
    },
  },
  contract,
  // «Probar a Sofi» con el modelo de desarrollo: responde por reglas, sin la red (ADR 0234: la
  // prueba muestra «Por qué»). No mide nada de cómo vende.
  model,
  // Los avisos al celular (tablero 15): una clave pública VAPID de prueba, para que la pantalla los
  // ofrezca. Nada se envía: el servidor de prueba no corre la vuelta de los avisos.
  vapidPublicKey: createECDH("prime256v1").generateKeys().toString("base64url"),
  storage,
  attachments,
  // La IA de fotos, con el modelo de desarrollo: sin red, responde lo grabado para las fotos de la
  // demo y del banco (`ai-photos-sample.ts`). Nunca un proveedor real. En la demo de la QA tarda
  // unos segundos, como la de verdad, para que se vea el escáner y se pueda tocar «Detener».
  photosModel:
    process.env.E2E_DEMO === "1" ? slowPhotosModel(fakePhotosModel(), 5000) : fakePhotosModel(),
})

/** El modelo que tarda `ms` y respeta el corte («Detener») como el de verdad. */
function slowPhotosModel(model: ReturnType<typeof fakePhotosModel>, ms: number) {
  return {
    name: model.name,
    complete: (request: Parameters<typeof model.complete>[0]) =>
      new Promise<Awaited<ReturnType<typeof model.complete>>>((resolve, reject) => {
        const wait = setTimeout(() => resolve(model.complete(request)), ms)
        request.signal?.addEventListener(
          "abort",
          () => {
            clearTimeout(wait)
            reject(new DOMException("This operation was aborted", "AbortError"))
          },
          { once: true },
        )
      }),
  }
}
const sofiDeps = {
  appDb: db.appDb,
  lockDb: db.ownerDb,
  model,
  link: { adapters: defaultLinkAdapters(), secretsKey: null, apiURL: WEB },
  storage,
  attachments,
}

/** Un pedido de la administración, firmado como lo firmaría ella. */
async function ask(request: AdminRequest) {
  const body = JSON.stringify(request)
  const response = await app.request(`http://127.0.0.1:${API_PORT}${APP_CONTRACT_PATHS.requests}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...signMessage({ secret: SECRET, id: randomUUID(), body }),
    },
    body,
  })
  const result = (await response.json()) as { status?: string; message?: string }
  if (result.status !== "done")
    throw new Error(`El pedido ${request.type} no se hizo: ${JSON.stringify(result)}`)
}

const rosa = PEOPLE.rosa
const now = () => new Date().toISOString()
await ask({
  type: "account.open",
  timestamp: now(),
  data: {
    account: STORE_ID,
    name: "Calzados Rosa",
    currency: "PEN",
    country: "PE",
    owner: { userId: rosa.id, name: rosa.name, email: rosa.email },
  },
})
if (ANDROID)
  await ask({
    type: "account.open",
    timestamp: now(),
    data: {
      account: HOJA_ID,
      name: "Hoja Viva",
      currency: "PEN",
      country: "PE",
      owner: { userId: rosa.id, name: rosa.name, email: rosa.email },
    },
  })
if (ANDROID) {
  // El viaje de Reparto se cierra a las 23:00 de la tienda (`courier-location.ts`): pasada esa hora
  // no se comparte la ubicación. El ensayo puede correr a cualquier hora, así que sus dos tiendas
  // van en la zona donde ahora es mediodía (POSIX: «Etc/GMT-8» es UTC+8) y el recorrido entero cabe
  // en su día.
  const offset = Math.max(-12, Math.min(14, 12 - new Date().getUTCHours()))
  const zone = offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`
  await db.ownerDb
    .update(store)
    .set({ timeZone: zone })
    .where(inArray(store.id, [STORE_ID, HOJA_ID]))
}
// Lucía atiende con el rol de Ventas: la Ayuda le dice lo que su rol no hace.
const lucia = PEOPLE.lucia
await db.ownerDb
  .insert(accountCopy)
  .values({ userId: lucia.id, name: lucia.name, email: lucia.email })
await db.ownerDb
  .insert(storeMember)
  .values({ storeId: STORE_ID, userId: lucia.id, role: "sales", addedBy: rosa.id })
/** El pedido de soporte por aceptar: Ana quiere mirar la tienda 30 minutos. */
const askSupport = () =>
  ask({
    type: "support.enter",
    timestamp: now(),
    data: {
      account: STORE_ID,
      staff: { userId: PEOPLE.ana.id, name: PEOPLE.ana.name, email: PEOPLE.ana.email },
      minutes: 30,
      reason: "Ver contigo por qué no se ven las fotos del catálogo",
    },
  })
await askSupport()
// Una clienta escribe y Sofi está apagada: la conversación pasa a una persona, con el motivo.
const [conv] = await db.ownerDb
  .insert(conversation)
  .values({ storeId: STORE_ID, channel: "whatsapp", createdBy: rosa.id, customerName: "Carla" })
  .returning({ id: conversation.id })
await db.ownerDb.insert(conversationMessage).values({
  storeId: STORE_ID,
  conversationId: conv!.id,
  author: "customer",
  text: "Hola, ¿tienen sandalias talla 38?",
  actorUserId: rosa.id,
})
const sofi = await answer(
  {
    appDb: db.appDb,
    lockDb: db.ownerDb,
    model: null,
    link: { adapters: defaultLinkAdapters(), secretsKey: null, apiURL: WEB },
  },
  STORE_ID,
  conv!.id,
)
if (sofi.status !== "off") throw new Error(`Sofi debía estar apagada: ${sofi.status}`)
// Lo que Sofi no supo responder en ese chat, como lo anota al pasarlo a una persona (ADR 0234).
await db.ownerDb.insert(agentGap).values({
  storeId: STORE_ID,
  conversationId: conv!.id,
  question: "¿Tienen sandalias talla 38?",
  questionKey: "tienen sandalias talla 38",
  createdBy: "agente:sofi",
})

// Con `E2E_DEMO=1`, también la demo de Calzados Rosa (sus fotos reales en este RustFS) con Rosa de
// Dueño: para mirar la pantalla con la demo y sacar capturas. Sin el pedido de soporte de la demo,
// que dejaría su franja arriba. Los recorridos no la usan.
if (process.env.E2E_DEMO === "1") {
  const { DEMO_STORE_ID, seedDemoStore } = await import("../apps/api/src/seed.js")
  const { seedDemoMedia } = await import("../apps/api/src/seed-media.js")
  // La semilla conecta Mercado Pago y Culqi en modo prueba con la llave de este servidor.
  process.env.GESTORIA_SECRETS_KEY = SECRETS_KEY.toString("base64")
  await seedDemoStore(db.ownerDb, undefined, buckets)
  await db.ownerDb.insert(storeMember).values([
    { storeId: DEMO_STORE_ID, userId: rosa.id, role: "owner", addedBy: "semilla-rosa" },
    // Lucía con Ventas: la ficha como la ve quien no ve costos.
    { storeId: DEMO_STORE_ID, userId: lucia.id, role: "sales", addedBy: "semilla-rosa" },
  ])
  await db.ownerDb.delete(storeSupportAccess).where(eq(storeSupportAccess.storeId, DEMO_STORE_ID))
  Object.assign(process.env, {
    GESTORIA_S3_ENDPOINT: `http://127.0.0.1:${rustfs.getMappedPort(9000)}`,
    GESTORIA_S3_REGION: "us-east-1",
    GESTORIA_S3_ACCESS_KEY: "gestoria",
    GESTORIA_S3_SECRET_KEY: "gestoria-e2e",
    GESTORIA_S3_BUCKET: "gestoria-e2e",
    GESTORIA_S3_ATTACHMENTS_BUCKET: "gestoria-attachments-e2e",
  })
  console.log(`e2e: demo, ${await seedDemoMedia(db.ownerDb, DEMO_STORE_ID)}`)
  // El WhatsApp de la demo, «Conectado» con Facebook y conservando la app (Meta simulado).
  const { sealSecret } = await import("../apps/api/src/secrets.js")
  await db.ownerDb.execute(sql`insert into store_whatsapp
      (store_id, phone_number_id, waba_id, display_number, verified_name, access_token_enc, hint,
       connected_by, connected_at, connected_with, business_app)
    values (${DEMO_STORE_ID}, '1379498931910941', '1120609920548058', '+51 987 654 321',
      'Calzados Rosa', ${sealSecret(SECRETS_KEY, DEMO_STORE_ID, "EAAdemo" + "x".repeat(40))}, 'xxxx',
      ${rosa.id}, now() - interval '3 days', 'facebook', true)
    on conflict (store_id) do nothing`)
  // Todos los chats de la demo llegaron por las cuentas conectadas: se les puede responder desde la
  // Bandeja, como en una tienda real. El hilo es el de cada persona (de ficción) en su canal.
  await db.ownerDb.execute(sql`update conversation set channel_account_id = '1379498931910941',
      external_thread_id = coalesce(external_thread_id, '5199' || lpad((abs(hashtext(id::text)) % 10000000)::text, 7, '0'))
    where store_id = ${DEMO_STORE_ID} and channel = 'whatsapp'`)
  await db.ownerDb.execute(sql`update conversation c set channel_account_id = s.account_id,
      external_thread_id = coalesce(c.external_thread_id, 'demo-' || c.id)
    from social_connection s
    where c.store_id = ${DEMO_STORE_ID} and s.store_id = c.store_id and s.channel = c.channel`)
}

serve({
  fetch: async (req) => {
    const response = await app.fetch(req)
    const path = new URL(req.url).pathname
    if (
      process.env.E2E_ANDROID_TRACE === "1" &&
      (["/api/courier/trip", "/api/courier/trip/status", "/api/courier/location"].includes(path) ||
        (path.startsWith("/api/courier/") && path.endsWith("/delivered")))
    )
      console.info("Android de ensayo", req.method, path, response.status)
    return response
  },
  port: API_PORT,
  hostname: "127.0.0.1",
})

// La cuenta de mentira, con las cabeceras que pide la pantalla (credenciales, su origen).
let current: Who | null = "rosa"
/**
 * Si la sesión pasó el código del personal (lo dice la cuenta en el token, ADR 0219): soporte
 * llega así desde la administración; `POST /__codigo/no` la deja como si entrara directo.
 */
let staffCode = true
/** Quién activó los dos pasos y lo que pidió Mi perfil (para que el recorrido lo compruebe). */
const twoFactorOn = new Set<Who>()
const asked: Array<{ path: string; body: Record<string, unknown> }> = []
/** El token de la cuenta para una persona, como lo firma la cuenta (15 minutos). */
async function tokenOf(who: Who) {
  const p = PEOPLE[who]
  const iat = Math.floor(Date.now() / 1000)
  return new SignJWT({
    email: p.email,
    emailVerified: true,
    name: p.name,
    image: null,
    // Solo Ana es del personal del grupo.
    staffVerified: who === "ana" && staffCode,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "e2e" })
    .setSubject(p.id)
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(pair.privateKey)
}
const readBody = async (request: import("node:http").IncomingMessage) => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>
}
let accountDelay = 0
const account = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", ACCOUNT)
  const headers = {
    "access-control-allow-origin": WEB,
    vary: "Origin",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "content-type": "application/json",
  }
  const json = (status: number, value: unknown) => {
    response.writeHead(status, headers)
    response.end(JSON.stringify(value))
  }
  if (request.method === "OPTIONS") return json(204, {})
  // El ensayo de Android hace esperar a la cuenta para ver la pantalla de carga.
  const slow = /^\/__demora\/(\d+)$/.exec(url.pathname)?.[1]
  if (request.method === "POST" && slow) {
    accountDelay = Math.min(Number(slow), 30_000)
    return json(200, { demora: accountDelay })
  }
  if (accountDelay) await new Promise((resolve) => setTimeout(resolve, accountDelay))
  const actAs = /^\/__como\/(\w+)$/.exec(url.pathname)?.[1]
  if (request.method === "POST" && actAs && (actAs in PEOPLE || actAs === "nadie")) {
    current = actAs === "nadie" ? null : (actAs as Who)
    return json(200, { como: actAs })
  }
  if (request.method === "GET" && url.pathname === "/__cuenta") return json(200, { asked })
  // Cuenta efímera y sin proveedor para recorrer el borrador y el envío desde el navegador.
  if (url.pathname === "/__inbox" && request.method === "POST") {
    const accountId = "inbox-test-page"
    await db.ownerDb.insert(socialConnection).values({
      storeId: STORE_ID,
      channel: "messenger",
      accountId,
      appId: "inbox-test",
      displayName: "Tienda simulada",
      accessTokenEnc: "sin-credencial",
      connectedBy: rosa.id,
    })
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId: STORE_ID,
        channel: "messenger",
        channelAccountId: accountId,
        externalThreadId: "msgr:123",
        handler: "person",
        waitingReason: "Pidió hablar con una persona",
        lastCustomerAt: new Date(),
        createdBy: rosa.id,
        customerName: "Elena de la Bandeja",
      })
      .returning()
    await db.ownerDb.insert(conversationMessage).values({
      storeId: STORE_ID,
      conversationId: chat!.id,
      author: "customer",
      actorUserId: "channel:messenger",
      text: "¿Hay sandalias en mi talla?",
    })
    return json(200, { conversationId: chat!.id })
  }
  if (url.pathname === "/__inbox" && request.method === "DELETE") {
    await db.ownerDb
      .delete(socialConnection)
      .where(eq(socialConnection.accountId, "inbox-test-page"))
    return json(200, { ok: true })
  }
  // Una clienta escribe en un chat de verdad, desde un producto, y Sofi le responde (si está
  // encendida): lo que llegará por el canal.
  if (request.method === "POST" && url.pathname === "/__clienta") {
    const body = (await readBody(request)) as { text?: string; name?: string; productId?: string }
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId: STORE_ID,
        channel: "whatsapp",
        createdBy: rosa.id,
        customerName: body.name ?? null,
      })
      .returning({ id: conversation.id })
    await db.ownerDb.insert(conversationMessage).values({
      storeId: STORE_ID,
      conversationId: chat!.id,
      author: "customer",
      text: body.text ?? "Hola",
      actorUserId: rosa.id,
      detail: body.productId ? { productId: body.productId } : {},
    })
    const result = await answer(sofiDeps, STORE_ID, chat!.id)
    return json(200, { conversationId: chat!.id, status: result.status })
  }
  // Soporte vuelve a pedir mirar la tienda: un recorrido que ya dejó entrar al de la demo (o lo
  // sacó) y otro que necesita el pedido por aceptar no dependen del orden en que corren.
  if (request.method === "POST" && url.pathname === "/__soporte") {
    await askSupport()
    return json(200, { asked: true })
  }
  // Las tiendas de demo que pide la administración (ADR 0254). `POST /__demo/pedir` manda el
  // pedido `demo.build` firmado, como lo manda ella, con quien presenta; `POST /__demo/armar` corre
  // una vuelta del trabajo que la arma (el servidor del recorrido no lo corre solo, sin buckets:
  // las fotos se quedan en la base); `POST /__demo/borrar` manda `demo.delete`.
  if (request.method === "POST" && url.pathname === "/__demo/pedir") {
    const body = (await readBody(request)) as { kind?: string; name?: string; presenter?: Who }
    const presenter = PEOPLE[body.presenter ?? "nora"]
    const storeId = randomUUID()
    await ask({
      type: "demo.build",
      timestamp: now(),
      data: {
        account: storeId,
        name: body.name ?? "Brillo de demo",
        kind: (body.kind ?? "beauty") as "footwear" | "clothing" | "beauty",
        currency: "PEN",
        country: "PE",
        presenter: { userId: presenter.id, name: presenter.name, email: presenter.email },
      },
    })
    return json(200, { storeId })
  }
  if (request.method === "POST" && url.pathname === "/__demo/armar")
    return json(200, await runDemoBuilds(db.ownerDb, { files: null }))
  if (request.method === "POST" && url.pathname === "/__demo/borrar") {
    const body = (await readBody(request)) as { storeId?: string }
    await ask({ type: "demo.delete", timestamp: now(), data: { account: String(body.storeId) } })
    return json(200, { borrada: true })
  }
  const code = /^\/__codigo\/(si|no)$/.exec(url.pathname)?.[1]
  if (request.method === "POST" && code) {
    staffCode = code === "si"
    return json(200, { staffCode })
  }
  // Un reclamo como lo deja Sofi con `anotar_reclamo`: la conversación con lo que escribió la clienta
  // y el tema, con su pedido si lo tiene. Sofi no corre en el recorrido: se escribe en la base.
  if (request.method === "POST" && url.pathname === "/__reclamo") {
    const body = (await readBody(request)) as {
      orderId?: string | null
      customerName?: string
      reason?: string
      said?: string | null
    }
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId: STORE_ID,
        channel: "whatsapp",
        createdBy: rosa.id,
        customerName: body.customerName ?? "Clienta",
      })
      .returning({ id: conversation.id })
    if (!chat) return json(500, { error: "No se creó la conversación" })
    if (body.said)
      await db.ownerDb.insert(conversationMessage).values({
        storeId: STORE_ID,
        conversationId: chat.id,
        author: "customer",
        text: body.said,
        actorUserId: rosa.id,
      })
    const [topic] = await db.ownerDb
      .insert(conversationTopic)
      .values({
        storeId: STORE_ID,
        conversationId: chat.id,
        orderId: body.orderId ?? null,
        reason: body.reason ?? "Un reclamo",
        said: body.said ?? null,
        createdBy: "agente:sofi",
      })
      .returning({ id: conversationTopic.id })
    return topic ? json(201, { id: topic.id }) : json(500, { error: "No se creó el tema" })
  }
  // Entrar con correo y contraseña (la de todas es `KEY`) y cerrar la sesión.
  if (request.method === "POST" && url.pathname === "/api/auth/sign-in/email") {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk as Buffer)
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
      email?: string
      password?: string
    }
    const who = (Object.keys(PEOPLE) as Who[]).find((key) => PEOPLE[key].email === body.email)
    if (!who || body.password !== KEY)
      return json(401, {
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "Invalid email or password",
      })
    current = who
    if (request.headers.origin === ACCOUNT) {
      response.setHeader("set-cookie", `reparto_qa=${who}; Path=/api/auth; HttpOnly; SameSite=Lax`)
    }
    const person = PEOPLE[who]
    return json(200, {
      redirect: false,
      token: `t-${person.id}`,
      user: { id: person.id, email: person.email, name: person.name, emailVerified: true },
    })
  }
  if (request.method === "POST" && url.pathname === "/api/auth/sign-out") {
    current = null
    return json(200, { success: true })
  }
  // El ensayo de Android pide el token de una persona sin cambiar con quién está la app: así la
  // tienda y el repartidor siguen trabajando a la vez aunque pasen los 15 minutos del primero.
  const tokenFor = /^\/__token\/(\w+)$/.exec(url.pathname)?.[1]
  if (request.method === "POST" && tokenFor && tokenFor in PEOPLE)
    return json(200, { token: await tokenOf(tokenFor as Who) })
  // Registrarse y pedir un correo desde la app (tablero 04): la cuenta de mentira no envía nada.
  if (
    request.method === "POST" &&
    [
      "/api/auth/sign-up/email",
      "/api/auth/send-verification-email",
      "/api/auth/access-link/request",
    ].includes(url.pathname)
  )
    return json(200, { status: true })
  // El botón del correo abre la app con su enlace (`adb … VIEW`): la cuenta lo da por confirmado y
  // deja la sesión de Kevin, como Better Auth con `autoSignInAfterVerification`.
  if (request.method === "GET" && url.pathname === "/api/auth/verify-email") {
    current = "kevin"
    if (request.headers.origin === ACCOUNT)
      response.setHeader("set-cookie", "reparto_qa=kevin; Path=/api/auth; HttpOnly; SameSite=Lax")
    const k = PEOPLE.kevin
    return json(200, {
      status: true,
      user: { id: k.id, email: k.email, name: k.name, emailVerified: true },
    })
  }
  // La prueba Android comprueba que la cookie vuelve con la petición de sesión y del token.
  if (
    !current ||
    (request.headers.origin === ACCOUNT &&
      !request.headers.cookie?.split("; ").includes(`reparto_qa=${current}`))
  ) {
    if (url.pathname === "/api/auth/get-session") return json(200, null)
    return json(401, { message: "Sin sesión" })
  }
  const p = PEOPLE[current]
  if (url.pathname === "/api/auth/get-session")
    return json(200, {
      session: {
        id: `s-${p.id}`,
        userId: p.id,
        token: `t-${p.id}`,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
      user: { id: p.id, email: p.email, name: p.name, emailVerified: true, image: null },
    })
  // Mi perfil (ADR 0218): los dos pasos, las sesiones y la contraseña de quien entró.
  if (request.method === "GET" && url.pathname === "/api/account/two-factor")
    return json(200, {
      data: {
        enabled: twoFactorOn.has(current),
        staff: false,
        hasPassword: true,
        requiredBy: [],
        trustedBrowsers: 0,
      },
    })
  if (request.method === "GET" && url.pathname === "/api/auth/list-sessions")
    return json(200, [
      {
        id: `s-${p.id}`,
        token: `t-${p.id}`,
        userAgent: request.headers["user-agent"] ?? null,
        ipAddress: "127.0.0.1",
        updatedAt: new Date().toISOString(),
      },
    ])
  if (request.method === "POST" && url.pathname.startsWith("/api/auth/")) {
    const body = await readBody(request)
    const path = url.pathname.slice("/api/auth".length)
    asked.push({ path, body })
    const user = { id: p.id, email: p.email, name: p.name, emailVerified: true }
    if (path === "/change-password" || path === "/two-factor/enable") {
      const password = path === "/change-password" ? body.currentPassword : body.password
      if (password !== KEY)
        return json(400, { code: "INVALID_PASSWORD", message: "Invalid password" })
      if (path === "/change-password") return json(200, { token: `t-${p.id}`, user })
      return json(200, {
        method: "totp",
        totpURI: `otpauth://totp/gestorIA:${encodeURIComponent(p.email)}?secret=JBSWY3DPEHPK3PXP&issuer=gestorIA`,
        backupCodes: ["aaaa1-bbbb1", "aaaa2-bbbb2", "aaaa3-bbbb3", "aaaa4-bbbb4"],
      })
    }
    if (path === "/two-factor/verify-totp") {
      if (body.code !== TOTP_CODE)
        return json(401, { code: "INVALID_CODE", message: "Invalid code" })
      twoFactorOn.add(current)
      return json(200, { token: `t-${p.id}`, user })
    }
  }
  if (url.pathname === "/api/auth/token") return json(200, { token: await tokenOf(current) })
  return json(404, { message: "No existe en la cuenta de mentira" })
})
account.listen(ACCOUNT_PORT, "127.0.0.1")
console.log(`gestoria-e2e: listo (servidor ${API_PORT}, cuenta ${ACCOUNT_PORT})`)

const stop = async () => {
  account.close()
  mercadoPago.server.close()
  await rustfs.stop().catch(() => undefined)
  await db.stop()
  process.exit(0)
}
process.on("SIGTERM", () => void stop())
process.on("SIGINT", () => void stop())
