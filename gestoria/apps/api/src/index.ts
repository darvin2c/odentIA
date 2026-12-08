import { createAppDb, createOwnerDb, withSessionLock } from "@gestoria/db"
import { serve } from "@hono/node-server"
import { configureMetaGraphVersion } from "@shared/channels"
import { reviewAccountCopies } from "./account.js"
import { photosModelFromEnv } from "./ai-photos.js"
import { RELEASE_FILES, urlSource } from "./android-updates.js"
import { createApp } from "./app.js"
import { runOrderRound, runPromotionMetaRound } from "./automations.js"
import { moveStoredFiles } from "./bucket-move.js"
import { discardStaleLoads } from "./bulk-loads.js"
import {
  queueOrderNotices,
  reviewInterruptedIntake,
  syncCampaignReceipts,
} from "./channel-outbox.js"
import { deliverOutbox, purgeOutbox, refreshStates, reviewStoreTeams } from "./contract.js"
import { cleanTrips } from "./courier-location.js"
import { runCourierPushRound } from "./courier-notices.js"
import { runNightlyProfiles } from "./customer-groups.js"
import { OWNER_POOLS } from "./db-pools.js"
import { runDemoBuilds } from "./demo-store/jobs.js"
import { readEnv } from "./env.js"
import { bucketsFromEnv } from "./files.js"
import { firebaseSender } from "./firebase.js"
import { emptyMediaTrash } from "./media.js"
import { renewMetaTokens } from "./meta-tokens.js"
import { runPushRound, webPushSender } from "./notices.js"
import { configureChats } from "./onboarding.js"
import { checkKeyLinks, renewPaymentLinks } from "./payment-gateway.js"
import { defaultLinkAdapters } from "./payment-link.js"
import { checkReceipts, receiptReaderOf } from "./receipt-check.js"
import { readSecretsKey } from "./secrets.js"
import { sendSocial } from "./social-channels.js"
import { runArgos } from "./sofi/argos.js"
import { jevFromEnv } from "./sofi/jev.js"
import { modelFromEnv } from "./sofi/model.js"
import { checkOpenIzipayAttempts } from "./storefront-izipay.js"
import { checkOpenCulqiOrders } from "./storefront-payment.js"
import { emitayPlatform } from "./tax/emitay.js"
import { queuePaidSales, runTaxDocuments } from "./tax/service.js"
import { runTaxResets } from "./tax/settings.js"
import {
  facebookSignupOf,
  retryRegistrations,
  sendWhatsApp,
  type WhatsAppDeps,
} from "./whatsapp.js"

const env = readEnv()
// Los tamaños suman menos que el `CONNECTION LIMIT` del rol (`db-pools.ts`).
const ownerDb = createOwnerDb(env.GESTORIA_DATABASE_URL, { max: OWNER_POOLS.work })
// Aparte, el de los candados de las conversaciones de Sofi (`AppDeps.lockDb`).
const lockDb = createOwnerDb(env.GESTORIA_DATABASE_URL, { max: OWNER_POOLS.conversations })
// Los candados de trabajo y de chat nunca ocupan las conexiones que ejecutan los envíos.
const workerLocks = createOwnerDb(env.GESTORIA_DATABASE_URL, { max: OWNER_POOLS.workerLocks })
const chatLocks = createOwnerDb(env.GESTORIA_DATABASE_URL, { max: OWNER_POOLS.chatLocks })
const appDb = createAppDb(env.GESTORIA_APP_DATABASE_URL)
const account = { url: env.GESTORIA_ACCOUNT_URL, eventsSecret: env.GESTORIA_ACCOUNT_EVENTS_SECRET }

// El link de pago necesita la llave de las credenciales y la dirección pública del servidor.
const secretsKey = env.GESTORIA_API_URL ? readSecretsKey(env.GESTORIA_SECRETS_KEY) : null
if (!secretsKey)
  console.warn(
    "gestoria-api: sin GESTORIA_SECRETS_KEY y GESTORIA_API_URL no se puede conectar un link de pago.",
  )
// La tienda puede conectar su Mercado Pago entrando a su cuenta, con la aplicación de gestorIA en
// Mercado Pago. Vuelve a la app (`/mercadopago/vuelta`), la misma dirección registrada en la
// aplicación. Sin ella, la tienda conecta con sus propias claves (su Access Token).
const mercadoPagoApp =
  env.GESTORIA_MERCADOPAGO_CLIENT_ID && env.GESTORIA_MERCADOPAGO_CLIENT_SECRET
    ? {
        clientId: env.GESTORIA_MERCADOPAGO_CLIENT_ID,
        clientSecret: env.GESTORIA_MERCADOPAGO_CLIENT_SECRET,
        redirectURL: new URL("/mercadopago/vuelta", env.GESTORIA_WEB_URL).toString(),
      }
    : null
if (!mercadoPagoApp)
  console.warn(
    "gestoria-api: sin GESTORIA_MERCADOPAGO_CLIENT_ID y _CLIENT_SECRET no se entra a la cuenta de Mercado Pago; las tiendas conectan con sus claves.",
  )
const link = {
  adapters: defaultLinkAdapters(),
  secretsKey,
  apiURL: env.GESTORIA_API_URL ?? env.GESTORIA_WEB_URL,
  app: mercadoPagoApp,
}
// El modelo de Sofi (B5). Sin clave, Sofi no responde y la pantalla lo dice.
const model = modelFromEnv({ ...env, NODE_ENV: process.env.NODE_ENV })
if (!model)
  console.warn("gestoria-api: sin GESTORIA_OPENAI_API_KEY Sofi no responde (ni en la prueba).")
// La IA de fotos: el mismo proveedor y la misma clave que Sofi. Sin clave, se carga a mano.
const photosModel = photosModelFromEnv({ ...env, NODE_ENV: process.env.NODE_ENV })
if (!photosModel)
  console.warn("gestoria-api: sin GESTORIA_OPENAI_API_KEY la IA de fotos no propone nada.")
// El acuerdo con la administración (B7): en la misma entrada de la cuenta, con su propio secreto.
const contract = { url: env.GESTORIA_ACCOUNT_URL, secret: env.GESTORIA_CONTRACT_SECRET }
// Los archivos (ADR 0236 y 0246): el bucket de la tienda y el de las clientas, privados.
const buckets = bucketsFromEnv(env)
const storage = buckets?.store ?? null
const attachments = buckets?.attachments ?? null
const tax =
  secretsKey && env.GESTORIA_EMITAY_TEST_KEY
    ? {
        key: secretsKey,
        test: emitayPlatform(`Bearer ${env.GESTORIA_EMITAY_TEST_KEY}`),
        live: env.GESTORIA_EMITAY_LIVE_KEY
          ? emitayPlatform(`Bearer ${env.GESTORIA_EMITAY_LIVE_KEY}`)
          : null,
      }
    : undefined
if (tax) {
  let running = false
  setInterval(() => {
    if (running) return
    running = true
    void runTaxResets(ownerDb, tax)
      .then(() => queuePaidSales(ownerDb))
      .then(() => runTaxDocuments(ownerDb, tax, attachments))
      .catch(() => console.warn("gestoria-api: no se pudo revisar la cola de comprobantes."))
      .finally(() => {
        running = false
      })
  }, 15_000).unref()
}
if (!buckets)
  console.warn("gestoria-api: sin GESTORIA_S3_* no se suben fotos, videos, logos, QR ni capturas.")
// El WhatsApp de las tiendas (B2): con la aplicación de gestorIA en Meta y la llave de las
// credenciales (la clave de cada número va cifrada). Sin ellas, no se ofrece.
const metaApp =
  env.GESTORIA_META_APP_ID && env.GESTORIA_META_APP_SECRET
    ? {
        appId: env.GESTORIA_META_APP_ID,
        appSecret: env.GESTORIA_META_APP_SECRET,
        graphVersion: env.GESTORIA_META_GRAPH_VERSION,
      }
    : null
// Una sola versión del Graph para el adaptador común y para conectar el número.
configureMetaGraphVersion(env.GESTORIA_META_GRAPH_VERSION)
const whatsapp: WhatsAppDeps = {
  chatLocks,
  graphVersion: env.GESTORIA_META_GRAPH_VERSION,
  app: metaApp,
  verifyToken: env.GESTORIA_META_VERIFY_TOKEN,
  signupConfigId: env.GESTORIA_META_CONFIG_ID || null,
  instagramApp:
    env.GESTORIA_INSTAGRAM_APP_ID && env.GESTORIA_INSTAGRAM_APP_SECRET
      ? { appId: env.GESTORIA_INSTAGRAM_APP_ID, appSecret: env.GESTORIA_INSTAGRAM_APP_SECRET }
      : null,
  pagesConfigId: env.GESTORIA_META_PAGES_CONFIG_ID || null,
  instagramConfigId: env.GESTORIA_META_INSTAGRAM_CONFIG_ID || null,
  publishConfigId: env.GESTORIA_META_PUBLISH_CONFIG_ID || null,
  inReview: env.GESTORIA_META_IN_REVIEW,
  secretsKey: readSecretsKey(env.GESTORIA_SECRETS_KEY),
  fetch,
  apiURL: env.GESTORIA_API_URL ?? null,
  storage,
  attachments,
}
// El paso «Conecta tu WhatsApp» y la Bandeja con WhatsApp, cuando una tienda puede conectar sola.
configureChats(Boolean(facebookSignupOf(whatsapp)))
if (!metaApp || !whatsapp.secretsKey)
  console.warn(
    "gestoria-api: sin GESTORIA_META_APP_ID, _APP_SECRET y GESTORIA_SECRETS_KEY no se conecta el WhatsApp de las tiendas.",
  )
// Jev (la versión fija de las clínicas): «¿Tienen esto?» con la foto de la clienta. Sin su clave,
// la foto no se reconoce y Sofi pregunta qué busca.
const jev = jevFromEnv(env)
if (!jev)
  console.warn("gestoria-api: sin GESTORIA_JEV_API_KEY Sofi no reconoce productos en fotos.")
setInterval(() => {
  void cleanTrips(ownerDb).catch(() =>
    console.error("No se pudieron cerrar los viajes terminados."),
  )
}, 60000).unref()
const fcm = firebaseSender(env.GESTORIA_FCM_SERVICE_ACCOUNT)
const app = createApp({
  tax,
  storefrontKey: env.GESTORIA_STOREFRONT_KEY || null,
  firebaseEnabled: Boolean(fcm),
  // La publicación pública del repositorio (ADR 0250): no lleva llave ni variable.
  updates: urlSource(RELEASE_FILES),
  appDb,
  ownerDb,
  lockDb,
  account,
  webURL: env.GESTORIA_WEB_URL,
  link,
  model,
  jev,
  contract,
  vapidPublicKey: env.GESTORIA_VAPID_PUBLIC_KEY,
  whatsapp,
  storage,
  attachments,
  photosModel,
  photosCapPerDay: env.GESTORIA_FOTOS_TOPE_DIA,
})
serve({ fetch: app.fetch, port: env.GESTORIA_PORT }, (info) => {
  console.log(`gestoria-api: escuchando en el puerto ${info.port}`)
})

// La revisión diaria de la copia de las cuentas: cada hora toma las que no se revisaron en el
// día. Sin el secreto de los avisos no hay revisión (lo dice al arrancar).
if (!account.eventsSecret)
  console.warn(
    "gestoria-api: sin GESTORIA_ACCOUNT_EVENTS_SECRET no llegan los avisos de la cuenta ni corre la revisión diaria.",
  )
const HOUR = 3_600_000
async function review() {
  try {
    const run = await reviewAccountCopies(ownerDb, account, new Date(), workerLocks)
    if (run.reviewed > 0 || run.failed)
      console.log(
        `gestoria-api: revisión de cuentas, ${run.reviewed} revisada(s)${run.failed ? "; la cuenta no respondió" : ""}`,
      )
  } catch (error) {
    console.error("gestoria-api: la revisión de cuentas falló", error)
  }
}
setTimeout(() => void review(), 60_000).unref()
setInterval(() => void review(), HOUR).unref()

// La pasarela de cada tienda (Cobros): cada hora renueva los tokens a los que les quedan menos de
// 30 días (el de Mercado Pago dura 180) y revisa las claves pegadas que no se revisan hace un día.
// Un solo servidor a la vez.
async function renewLinks() {
  try {
    // Si renovar falla, las claves se revisan igual: cada parte por su lado.
    const run = await withSessionLock(workerLocks, "gestoria_pasarela", async () => ({
      ...(await renewPaymentLinks(ownerDb, link).catch((error: unknown) => {
        console.error("gestoria-api: la renovación de las pasarelas falló", error)
        return { renewed: 0, failed: 0 }
      })),
      ...(await checkKeyLinks(ownerDb, link)),
    }))
    if (run?.failed)
      console.warn(`gestoria-api: ${run.failed} pasarela(s) no se pudieron renovar; se reintenta`)
    if (run?.revoked)
      console.warn(`gestoria-api: ${run.revoked} pasarela(s) con claves quedaron sin permiso`)
  } catch (error) {
    console.error("gestoria-api: la revisión de las pasarelas falló", error)
  }
}
setTimeout(() => void renewLinks(), 120_000).unref()
setInterval(() => void renewLinks(), HOUR).unref()

// Lo que los pedidos hacen solos (lienzo de Pedidos, tablero 14): cada 5 minutos, en un solo
// servidor a la vez, pasan a «Preparando» los del día (desde las 8 a. m. de cada tienda) con el
// repartidor de siempre, se anula lo separado que venció sin pago, Sofi recuerda los links que
// vencen en 3 horas y cobra lo que falta si se cortó al confirmar. Cada cosa pasa una vez por pedido.
async function orders() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_pedidos", () =>
      runOrderRound(ownerDb, link),
    )
    if (run && (run.prepared || run.cancelled || run.reminded || run.collected || run.exchanges))
      console.log(
        `gestoria-api: pedidos, ${run.prepared} a Preparando (${run.assigned} con repartidor), ${run.cancelled} anulado(s) por vencer, ${run.reminded} recordatorio(s), ${run.collected} cobro(s) de lo que falta, ${run.exchanges} cambio(s) que aprobó Sofi`,
      )
  } catch (error) {
    console.error("gestoria-api: la vuelta de los pedidos falló", error)
  }
}
setTimeout(() => void orders(), 45_000).unref()
setInterval(() => void orders(), 5 * 60_000).unref()

// Publicar y anunciar en Meta (tablero 07): cada 5 minutos publica lo programado, lee los números de
// las publicaciones y los anuncios y pausa el anuncio de una promoción que terminó o se agotó. Un
// solo servidor a la vez; lo que Meta no contesta queda «en duda» y no se repite solo.
async function promotionMeta() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_meta_promociones", () =>
      runPromotionMetaRound(ownerDb, whatsapp),
    )
    if (run && (run.published || run.paused || run.unknown))
      console.log(
        `gestoria-api: Meta, ${run.published} publicación(es) programada(s), ${run.paused} anuncio(s) pausado(s) solos, ${run.unknown} envío(s) en duda`,
      )
  } catch (error) {
    console.error("gestoria-api: la vuelta de Meta falló", error)
  }
}
setTimeout(() => void promotionMeta(), 75_000).unref()
setInterval(() => void promotionMeta(), 5 * 60_000).unref()

// Los pagos de Culqi (sus órdenes) y de Izipay que esperan confirmación (tablero 09): si su aviso no
// llegó, cada 5 minutos se le pregunta a cada pasarela. Un solo servidor a la vez.
async function culqiOrders() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_ordenes_culqi", async () => {
      const culqi = await checkOpenCulqiOrders(ownerDb, link)
      // Izipay: el último número de cada intento abierto (si su aviso no llegó).
      const izipay = await checkOpenIzipayAttempts(ownerDb, link)
      return { paid: culqi.paid + izipay.paid }
    })
    if (run?.paid) console.log(`gestoria-api: ${run.paid} pago(s) de Culqi o Izipay confirmados`)
  } catch (error) {
    console.error("gestoria-api: la revisión de las órdenes de Culqi falló", error)
  }
}
setInterval(() => void culqiOrders(), 5 * 60_000).unref()

// Argos (B5): cada 15 minutos mira las tiendas con Sofi encendida y le encarga los seguimientos.
// Si hay dos servidores, corre en uno solo (candado de la base).
async function argos() {
  try {
    // Con el mismo modelo de Sofi, solo para leer lo que dijo cada clienta (`sofi/profiling.ts`).
    const run = await withSessionLock(workerLocks, "argos", () =>
      runArgos(ownerDb, appDb, new Date(), model),
    )
    if (run?.written)
      console.log(`gestoria-api: Argos le encargó ${run.written} seguimiento(s) a Sofi`)
    // Lo que cuesta leer queda aquí, en el registro de la vuelta: no se le cobra a la tienda.
    if (run?.profiled || run?.profileCostMicros)
      console.log(
        `gestoria-api: Argos anotó ${run.profiled} dato(s) de clientas; leer costó USD ${(run.profileCostMicros / 1e6).toFixed(6)}`,
      )
  } catch (error) {
    console.error("gestoria-api: Argos falló", error)
  }
}
setTimeout(() => void argos(), 90_000).unref()
setInterval(() => void argos(), 15 * 60_000).unref()

// El grupo de cada clienta: cada hora mira las tiendas cuyo día ya pasó las 03:00 en su hora y que
// no se calcularon hoy, y las recalcula enteras con cuentas fijas. Lo escribe solo el dueño de la
// base, en un solo servidor a la vez (candado de la base).
async function nightlyProfiles() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_grupos_de_clientas", () =>
      runNightlyProfiles(ownerDb, new Date()),
    )
    if (run?.stores)
      console.log(
        `gestoria-api: grupos de clientas al día en ${run.stores} tienda(s), ${run.customers} ficha(s)`,
      )
    if (run?.failed)
      console.warn(`gestoria-api: ${run.failed} tienda(s) quedan para la vuelta siguiente`)
  } catch (error) {
    console.error("gestoria-api: los grupos de clientas fallaron", error)
  }
}
setTimeout(() => void nightlyProfiles(), 120_000).unref()
setInterval(() => void nightlyProfiles(), HOUR).unref()

// El acuerdo con la administración (B7): cada 30 segundos envía lo que espera en la bandeja de
// salida (con la misma clave al reintentar) y pregunta el estado de las tiendas a las que les
// toca. Un solo servidor a la vez. Sin el secreto, los avisos se guardan y esperan.
let nextPurge = 0
async function agreement() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_acuerdo", async () => {
      const delivered = await deliverOutbox(ownerDb, contract)
      await refreshStates(ownerDb, contract)
      // Una vez por hora (la primera, al arrancar): lo que ya salió hace más de una semana se borra
      // (la administración ya lo tiene) y el equipo de cada tienda se revisa contra lo último que
      // se le avisó a la cuenta. La primera vuelta tras desplegar es la carga inicial (ADR 0217).
      if (Date.now() >= nextPurge) {
        nextPurge = Date.now() + HOUR
        await purgeOutbox(ownerDb)
        const teams = await reviewStoreTeams(ownerDb)
        if (teams) console.log(`gestoria-api: ${teams} equipo(s) de tienda por avisar a la cuenta`)
      }
      return delivered
    })
    if (run?.failed)
      console.warn(`gestoria-api: ${run.failed} aviso(s) a la administración quedan por reintentar`)
  } catch (error) {
    console.error("gestoria-api: el acuerdo con la administración falló", error)
  }
}
if (contract.secret) setInterval(() => void agreement(), 30_000).unref()
else
  console.warn(
    "gestoria-api: sin GESTORIA_CONTRACT_SECRET no se avisa ni se pregunta nada a la administración.",
  )

// Las tiendas de demo que pide la administración (ADR 0254): cada 10 segundos, en un solo servidor
// a la vez, arma la siguiente por tomar y avisa su avance al momento.
async function demos() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_demos", () =>
      runDemoBuilds(ownerDb, {
        files: buckets,
        ...(contract.secret ? { nudge: () => agreement() } : {}),
      }),
    )
    if (run?.built) console.log("gestoria-api: una tienda de demo quedó lista")
  } catch (error) {
    console.error("gestoria-api: el armado de demos falló", error)
  }
}
setInterval(() => void demos(), 10_000).unref()

// Lo que Sofi no supo y nadie respondió en 2 horas (tablero 08): Sofi le avisa a la clienta que el
// dato sigue pendiente, una vez. Cada 5 minutos, en un solo servidor a la vez.
async function questionWait() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_espera_de_preguntas", () =>
      app.questionWait(),
    )
    if (run?.told)
      console.log(`gestoria-api: Sofi avisó a ${run.told} clienta(s) que el dato sigue pendiente`)
  } catch (error) {
    console.error("gestoria-api: el aviso de la espera falló", error)
  }
}
setInterval(() => void questionWait(), 5 * 60_000).unref()

// Los avisos al celular (tablero 15): cada 20 segundos, en un solo servidor a la vez, anota lo que
// toca y lo envía. Sin las tres claves VAPID no se ofrecen ni se envía nada.
const sender =
  env.GESTORIA_VAPID_PUBLIC_KEY && env.GESTORIA_VAPID_PRIVATE_KEY && env.GESTORIA_VAPID_SUBJECT
    ? webPushSender({
        publicKey: env.GESTORIA_VAPID_PUBLIC_KEY,
        privateKey: env.GESTORIA_VAPID_PRIVATE_KEY,
        subject: env.GESTORIA_VAPID_SUBJECT,
      })
    : null
if (sender) {
  const pushRound = async () => {
    try {
      const run = await withSessionLock(workerLocks, "gestoria_avisos", () =>
        runPushRound(ownerDb, sender),
      )
      if (run?.uncertain)
        console.warn(`gestoria-api: ${run.uncertain} aviso(s) al celular quedaron en duda`)
    } catch (error) {
      console.error("gestoria-api: los avisos al celular fallaron", error)
    }
  }
  setInterval(() => void pushRound(), 20_000).unref()
}
if (sender || fcm) {
  // Los de gestorIA Reparto (a quien le asignan una entrega y «Kevin se unió»), en su propia vuelta.
  const courierPushRound = async () => {
    try {
      const run = await withSessionLock(workerLocks, "gestoria_avisos_reparto", () =>
        runCourierPushRound(ownerDb, sender, new Date(), fcm),
      )
      if (run?.uncertain)
        console.warn(`gestoria-api: ${run.uncertain} aviso(s) de Reparto quedaron en duda`)
    } catch (error) {
      console.error("gestoria-api: los avisos de Reparto fallaron", error)
    }
  }
  setInterval(() => void courierPushRound(), 20_000).unref()
} else console.warn("gestoria-api: sin las claves VAPID, los avisos al celular no se envían.")

// «Cargar muchos»: cada hora, en un solo servidor a la vez, las cargas abiertas que nadie tocó en
// 30 días se descartan solas; sus fotos van a `media_trash` y las borra la vuelta de abajo.
async function staleLoads() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_cargas_vencidas", () =>
      discardStaleLoads(ownerDb),
    )
    if (run?.discarded)
      console.log(`gestoria-api: ${run.discarded} carga(s) sin tocar en 30 días se descartaron`)
  } catch (error) {
    console.error("gestoria-api: descartar las cargas vencidas falló", error)
  }
}
setTimeout(() => void staleLoads(), 150_000).unref()
setInterval(() => void staleLoads(), HOUR).unref()

// La captura revisada (mesa «Imágenes en gestorIA»): cada 30 segundos lee las capturas por
// confirmar que todavía no tienen lectura, con el mismo modelo de Sofi. Fuera del candado del
// pedido: anotar no espera al modelo. Sin modelo quedan «no se pudo revisar». Un servidor a la vez.
const receiptReader = model && model.name !== "fake" ? receiptReaderOf(model) : null
async function receipts() {
  try {
    const run = await withSessionLock(workerLocks, "gestoria_capturas", () =>
      checkReceipts(ownerDb, receiptReader, { files: attachments }),
    )
    if (run?.failed) console.warn(`gestoria-api: ${run.failed} captura(s) no se pudieron leer`)
  } catch (error) {
    console.error("gestoria-api: la revisión de las capturas falló", error)
  }
}
setInterval(() => void receipts(), 30_000).unref()

// WhatsApp (B2): cada 30 segundos, en un solo servidor a la vez, sale lo que quedó por enviar
// (lo de después de un aviso sale enseguida; esto recoge lo que quedó, como lo que escribió una
// persona). Lo que no se sabe si salió nunca se vuelve a enviar.
if (whatsapp.secretsKey) {
  const whatsappRound = async () => {
    try {
      const run = await withSessionLock(workerLocks, "gestoria_whatsapp", async () => {
        await reviewInterruptedIntake(ownerDb)
        await queueOrderNotices(ownerDb)
        await sendSocial(ownerDb, whatsapp)
        const result = await sendWhatsApp(ownerDb, whatsapp)
        await syncCampaignReceipts(ownerDb)
        return result
      })
      if (run?.unsure)
        console.warn(`gestoria-api: ${run.unsure} mensaje(s) de WhatsApp quedaron en duda`)
    } catch (error) {
      console.error("gestoria-api: el envío por WhatsApp falló", error)
    }
  }
  setInterval(() => void whatsappRound(), 30_000).unref()
}

// Las claves de Meta que vencen (Instagram Login y WhatsApp con fecha): cada hora, en un solo
// servidor a la vez, se renuevan las que vencen en menos de 30 días.
if (whatsapp.secretsKey) {
  const metaTokens = async () => {
    try {
      const run = await withSessionLock(workerLocks, "gestoria_meta_claves", async () => ({
        tokens: await renewMetaTokens(ownerDb, whatsapp),
        // Los números nuevos que Meta no confirmó haber registrado: con el PIN guardado.
        numbers: await retryRegistrations(ownerDb, whatsapp),
      }))
      if (run?.tokens.lost || run?.tokens.failed)
        console.warn(
          `gestoria-api: claves de Meta, ${run.tokens.renewed} renovada(s), ${run.tokens.lost} caída(s), ${run.tokens.failed} por reintentar`,
        )
      if (run?.numbers.failed)
        console.warn(`gestoria-api: ${run.numbers.failed} número(s) nuevo(s) sin registrar todavía`)
    } catch (error) {
      console.error("gestoria-api: la renovación de las claves de Meta falló", error)
    }
  }
  setTimeout(() => void metaTokens(), 90_000).unref()
  setInterval(() => void metaTokens(), HOUR).unref()
}

// El almacenamiento (ADR 0236 y 0246): cada minuto, en un solo servidor a la vez, pasa a su bucket
// lo que todavía está en la base (fotos, logos, QR, capturas y fotos de clientas) y borra lo que la
// base anotó para borrar.
if (buckets) {
  const media = async () => {
    try {
      const run = await withSessionLock(workerLocks, "gestoria_medios", async () => {
        const moved = await moveStoredFiles(ownerDb, buckets)
        const trash = await emptyMediaTrash(ownerDb, buckets)
        return { moved, trash }
      })
      if (run?.moved.moved || run?.moved.failed)
        console.log(
          `gestoria-api: ${run.moved.moved} archivo(s) pasaron al almacenamiento${run.moved.failed ? `, ${run.moved.failed} no` : ""}`,
        )
    } catch (error) {
      console.error("gestoria-api: el almacenamiento falló", error)
    }
  }
  setTimeout(() => void media(), 15_000).unref()
  setInterval(() => void media(), 60_000).unref()
}
