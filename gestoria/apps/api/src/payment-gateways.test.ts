/**
 * Las pasarelas de la tienda en Integraciones (lienzo de pasarelas, tableros 03, 05, 07 y 09), con
 * una base real y Culqi y Mercado Pago controlados: conectar Culqi con sus dos llaves (revisadas al
 * guardar), el pago de prueba cobrado con la llave secreta, «Usar esta», desconectar y «Se cayó»
 * (cobra la otra), los permisos y el aislamiento entre tiendas. No prueba que Culqi responda así:
 * no hay cuenta de prueba de Culqi; lo que falta probar lo dice el PR.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import { store, storeLink, storeMember, storePaymentLink } from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import type { LinkDeps } from "./orders.js"
import type { CulqiAdapter, CulqiChargeInput } from "./payment-culqi.js"
import { checkKeyLinks, linkTokenIn } from "./payment-gateway.js"
import type { IzipayAdapter } from "./payment-izipay.js"
import { mercadoPago } from "./payment-link.js"
import type { NiubizAdapter } from "./payment-niubiz.js"
import { openSecret } from "./secrets.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const KEY = randomBytes(32)
const PK_TEST = "pk_test_91e6abcd1234"
const SK_TEST = "sk_test_77aa99bb5678"
const PK_LIVE = "pk_live_5511ccdd9988"
const SK_LIVE = "sk_live_3344eeff0011"
const MP_KEYS = "APP_USR-6666666666-445566-clavedeproduccion-0077"

/** Culqi de mentira: las llaves secretas que reconoce y los cargos que se le pidieron. */
const culqi = {
  known: new Set([SK_TEST, SK_LIVE]),
  charges: [] as { secretKey: string; input: CulqiChargeInput }[],
  answer: "paid" as "paid" | "declined" | "in_doubt",
  /** Las órdenes que «existen» en Culqi: su estado y lo que se pagó. */
  orders: new Map<
    string,
    { state: string; amountCents: number; currency: string; orderNumber: string }
  >(),
  /** Si Culqi deja anular una orden. */
  deletes: true,
}
const fakeCulqi: CulqiAdapter = {
  async createOrder(_secretKey, input) {
    if ([...culqi.orders.values()].some((o) => o.orderNumber === input.orderNumber))
      return { kind: "rejected", message: "Ese número de orden ya existe." }
    const id = `ord_test_${culqi.orders.size + 1}x`
    culqi.orders.set(id, {
      state: "pending",
      amountCents: input.amountCents,
      currency: input.currency,
      orderNumber: input.orderNumber,
    })
    return { kind: "created", id }
  },
  async order(_secretKey, id) {
    const found = culqi.orders.get(id)
    return found ? { id, ...found } : null
  },
  async deleteOrder(_secretKey, id) {
    const found = culqi.orders.get(id)
    if (!found || !culqi.deletes || found.state !== "pending") return false
    found.state = "deleted"
    return true
  },
  async check(secretKey) {
    return culqi.known.has(secretKey) ? "ok" : "sin_permiso"
  },
  async charge(secretKey, input) {
    culqi.charges.push({ secretKey, input })
    if (culqi.answer === "declined") return { kind: "declined", message: "Tarjeta rechazada." }
    if (culqi.answer === "in_doubt") return { kind: "in_doubt", message: "No respondió." }
    return {
      kind: "paid",
      ref: `chr_test_${culqi.charges.length}`,
      amountCents: input.amountCents,
      currency: input.currency,
    }
  },
}
/** Izipay de mentira: la Clave API que reconoce y las órdenes que «existen». */
const IZI = {
  merchantCode: "4001834",
  apiKey: "VErethUtraQuxas57wuMuquprADrAHAb",
  hashKey: "clave-hash-de-la-tienda-rosa-01",
  publicKey: `-----BEGIN PUBLIC KEY-----${"A".repeat(120)}-----END PUBLIC KEY-----`,
}
const izi = {
  orders: new Map<string, { state: string; amountCents: number; currency: string }>(),
}
const fakeIzipay: IzipayAdapter = {
  async token(credentials, input) {
    if (credentials.apiKey !== IZI.apiKey || credentials.merchantCode !== IZI.merchantCode)
      return { kind: "sin_permiso" }
    return { kind: "ok", token: `permiso-${input.orderNumber}` }
  },
  async order(_credentials, orderNumber) {
    const found = izi.orders.get(orderNumber)
    return found ? { orderNumber, ref: `U${orderNumber}`, ...found } : null
  },
}
/** Niubiz de mentira: el usuario y la contraseña que reconoce y las autorizaciones pedidas. */
const NIU = { merchantId: "456879852", user: "api@calzadosrosa.pe", password: "clave-niubiz-01" }
const niu = {
  authorizations: [] as { transactionToken: string; purchaseNumber: string; amountCents: number }[],
  answer: "authorized" as "authorized" | "declined" | "in_doubt",
  /** Lo que «autoriza» Niubiz; null: lo pedido. */
  amountCents: null as number | null,
}
const fakeNiubiz: NiubizAdapter = {
  async accessToken(credentials) {
    return credentials.user === NIU.user && credentials.password === NIU.password
      ? { kind: "ok", token: "permiso-niubiz" }
      : { kind: "sin_permiso" }
  },
  async session(_credentials, _token, input) {
    return { kind: "ok", sessionKey: `sesion-${input.amountCents}-${"x".repeat(20)}` }
  },
  async authorize(_credentials, _token, input) {
    niu.authorizations.push(input)
    if (niu.answer === "declined") return { kind: "declined", message: "Niubiz no aprobó el pago." }
    if (niu.answer === "in_doubt") return { kind: "in_doubt", message: "No respondió." }
    return {
      kind: "authorized",
      ref: `TX${niu.authorizations.length}`,
      purchaseNumber: input.purchaseNumber,
      amountCents: niu.amountCents ?? input.amountCents,
      currency: input.currency,
    }
  },
}
/** Mercado Pago de mentira: solo reconoce el token de producción de la tienda. */
const fakeMercadoPago: typeof fetch = async (input, init) => {
  const url = new URL(String(input))
  const auth = new Headers(init?.headers).get("authorization")
  if (url.pathname === "/users/me" && auth === `Bearer ${MP_KEYS}`)
    return Response.json({ id: 4242, email: "rosa.quispe@gmail.com" })
  return new Response("{}", { status: 401 })
}

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
let linkDeps: LinkDeps

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const otherStore = randomUUID()
const base = `/api/stores/${storeId}`

async function tokenFor(who: Who) {
  const p = people[who]
  const iat = Math.floor(Date.now() / 1000)
  return new SignJWT({ email: p.email, emailVerified: true, name: p.name, image: null })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject(p.id)
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(privateKey)
}

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

async function call(who: Who, method: string, path: string, body?: unknown) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      origin: WEB,
      authorization: `Bearer ${await tokenFor(who)}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  const json = (response.headers.get("content-type") ?? "").includes("json") && text
  return { status: response.status, json: (json ? JSON.parse(text) : {}) as Json }
}

const culqiKeys = (who: Who, mode: "test" | "live", publicKey: string, secretKey: string) =>
  call(who, "POST", `${base}/payment-gateways/culqi/keys`, { mode, publicKey, secretKey })
const gateways = async () => (await call("rosa", "GET", `${base}/payment-gateways`)).json

beforeAll(async () => {
  db = await startTestDb()
  linkDeps = {
    adapters: {
      mercadopago: mercadoPago(fakeMercadoPago),
      culqi: fakeCulqi,
      izipay: fakeIzipay,
      niubiz: fakeNiubiz,
    },
    secretsKey: KEY,
    apiURL: SERVER,
    app: null,
  }
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    link: linkDeps,
    attachments: memoryBuckets().attachments,
    // Estas pruebas abren muchas veces la página pública en un minuto: sin el tope de visitas.
    showcaseLimits: { perIp: 10_000, perStore: 10_000 },
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" },
    { id: otherStore, name: "Otra tienda", currency: "PEN", createdBy: "u-ajena" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: otherStore, userId: "u-ajena", role: "owner" },
  ])
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("conectar Culqi con sus dos llaves", () => {
  it("solo quien configura; Ventas lo ve pero no lo conecta", async () => {
    expect((await culqiKeys("lucia", "test", PK_TEST, SK_TEST)).status).toBe(403)
    expect((await call("lucia", "GET", `${base}/payment-gateways/culqi`)).status).toBe(200)
  })

  it("otra tienda no ve ni conecta la de esta (ni sabe que existe)", async () => {
    expect((await call("ajena", "GET", `${base}/payment-gateways/culqi`)).status).toBe(404)
    expect((await culqiKeys("ajena", "test", PK_TEST, SK_TEST)).status).toBe(404)
  })

  it("la pública pegada dos veces se corrige en su campo, sin preguntar a Culqi", async () => {
    const wrong = await culqiKeys("rosa", "test", PK_TEST, PK_TEST)
    expect(wrong.status).toBe(400)
    expect(wrong.json.error.fields.secretKey).toMatch(/otra vez la pública/)
  })

  it("una llave secreta que Culqi no reconoce no se guarda", async () => {
    const unknown = await culqiKeys("rosa", "test", PK_TEST, "sk_test_noexiste1234")
    expect(unknown.status).toBe(400)
    expect(unknown.json.error.fields.secretKey).toMatch(/no reconoce/)
    expect((await gateways()).gateways).toHaveLength(0)
  })

  it("con las llaves de prueba queda en modo prueba, cifrada, y se usa sola", async () => {
    const saved = await culqiKeys("rosa", "test", PK_TEST, SK_TEST)
    expect(saved.status).toBe(200)
    const list = await gateways()
    expect(list.inUse).toBe("culqi")
    expect(list.gateways[0]).toMatchObject({
      provider: "culqi",
      mode: "test",
      hint: "5678",
      inUse: true,
      trialPaid: false,
    })
    // Nunca vuelven las llaves: ni en la lista ni en su estado.
    const status = await call("rosa", "GET", `${base}/payment-gateways/culqi`)
    expect(JSON.stringify(status.json)).not.toContain(SK_TEST)
    expect(JSON.stringify(list)).not.toContain(PK_TEST)
    const [row] = await db.ownerDb
      .select()
      .from(storePaymentLink)
      .where(eq(storePaymentLink.storeId, storeId))
    expect(row!.accessTokenEnc).not.toContain(SK_TEST)
    expect(openSecret(KEY, storeId, row!.accessTokenEnc)).toBe(SK_TEST)
    expect(openSecret(KEY, storeId, row!.publicKeyEnc!)).toBe(PK_TEST)
  })
})

describe("el pago de prueba en la ventana de Culqi", () => {
  it("da la llave pública para abrir la ventana, por S/ 1", async () => {
    const started = await call("rosa", "POST", `${base}/payment-gateways/culqi/trial`)
    expect(started.status).toBe(200)
    expect(started.json).toMatchObject({ publicKey: PK_TEST, currency: "PEN" })
    expect(started.json.trial.amountCents).toBe(100)
    // Un doble toque no crea otro.
    const again = await call("rosa", "POST", `${base}/payment-gateways/culqi/trial`)
    expect(again.json.trial.id).toBe(started.json.trial.id)
  })

  it("rechazada no queda pagada; en duda tampoco, y no se cobra otra vez solo", async () => {
    const { trial } = (await call("rosa", "POST", `${base}/payment-gateways/culqi/trial`)).json
    const charge = (sourceId: string) =>
      call("rosa", "POST", `${base}/payment-gateways/culqi/trial/${trial.id}/charge`, {
        sourceId,
        email: "rosa@calzados.test",
      })
    culqi.answer = "declined"
    expect((await charge("tkn_test_uno")).json.kind).toBe("declined")
    culqi.answer = "in_doubt"
    const before = culqi.charges.length
    expect((await charge("tkn_test_dos")).json).toMatchObject({ kind: "in_doubt" })
    expect(culqi.charges.length).toBe(before + 1)
    expect((await gateways()).gateways[0].trialPaid).toBe(false)
  })

  it("entró: se cobra con la llave secreta y queda pagado solo", async () => {
    culqi.answer = "paid"
    const { trial } = (await call("rosa", "POST", `${base}/payment-gateways/culqi/trial`)).json
    const paid = await call(
      "rosa",
      "POST",
      `${base}/payment-gateways/culqi/trial/${trial.id}/charge`,
      { sourceId: "tkn_test_tres", email: "rosa@calzados.test" },
    )
    expect(paid.json.kind).toBe("paid")
    expect(paid.json.trial.paidCents).toBe(100)
    const last = culqi.charges.at(-1)!
    expect(last.secretKey).toBe(SK_TEST)
    expect(last.input).toMatchObject({ amountCents: 100, currency: "PEN" })
    expect(last.input.metadata.gestoria_trial).toBe(trial.id)
    expect((await gateways()).gateways[0].trialPaid).toBe(true)
  })

  it("Ventas no cobra la prueba; otra tienda tampoco", async () => {
    expect((await call("lucia", "POST", `${base}/payment-gateways/culqi/trial`)).status).toBe(403)
    expect((await call("ajena", "POST", `${base}/payment-gateways/culqi/trial`)).status).toBe(404)
  })
})

describe("cobrar de verdad y elegir con cuál", () => {
  it("en modo prueba no se elige para cobrar", async () => {
    const used = await call("rosa", "PUT", `${base}/payment-gateways/in-use`, {
      provider: "culqi",
    })
    expect(used.status).toBe(409)
    expect(used.json.error.code).toBe("LINK_TEST_MODE")
  })

  it("con las llaves de producción cobra de verdad; las de prueba no sirven ahí", async () => {
    expect((await culqiKeys("rosa", "live", PK_TEST, SK_TEST)).status).toBe(400)
    expect((await culqiKeys("rosa", "live", PK_LIVE, SK_LIVE)).status).toBe(200)
    expect((await gateways()).gateways[0]).toMatchObject({ mode: "live", inUse: true })
    // El pago de prueba es solo con las de prueba.
    expect((await call("rosa", "POST", `${base}/payment-gateways/culqi/trial`)).status).toBe(409)
  })

  it("con dos conectadas, «Usar esta» cambia y dice cuál era (para «Deshacer»)", async () => {
    const mp = await call("rosa", "POST", `${base}/payment-link/keys`, {
      mode: "live",
      accessToken: MP_KEYS,
    })
    expect(mp.status).toBe(200)
    // Conectar otra no le quita el uso a la que cobraba.
    expect((await gateways()).inUse).toBe("culqi")
    expect(
      (await call("lucia", "PUT", `${base}/payment-gateways/in-use`, { provider: "mercadopago" }))
        .status,
    ).toBe(403)
    const used = await call("rosa", "PUT", `${base}/payment-gateways/in-use`, {
      provider: "mercadopago",
    })
    expect(used.json).toEqual({ inUse: "mercadopago", before: "culqi" })
    expect((await call("rosa", "GET", `${base}/payment-link`)).json.connection.inUse).toBe(true)
    const undo = await call("rosa", "PUT", `${base}/payment-gateways/in-use`, {
      provider: used.json.before,
    })
    expect(undo.json.inUse).toBe("culqi")
  })

  it("con Culqi cobrando, lo pagado por Mercado Pago se sigue leyendo con su propia llave", async () => {
    // Una devolución o un aviso de Mercado Pago nunca usa la llave de Culqi.
    const sealed = await linkTokenIn(db.ownerDb, storeId, "mercadopago")
    expect(openSecret(KEY, storeId, sealed)).toBe(MP_KEYS)
    expect(openSecret(KEY, storeId, await linkTokenIn(db.ownerDb, storeId))).toBe(SK_LIVE)
  })

  it("otra tienda no cambia con cuál cobra esta", async () => {
    expect(
      (await call("ajena", "PUT", `${base}/payment-gateways/in-use`, { provider: "mercadopago" }))
        .status,
    ).toBe(404)
    expect((await gateways()).inUse).toBe("culqi")
  })
})

describe("cuando una se cae o se desconecta, cobra la otra", () => {
  it("Culqi deja de reconocer la llave: «Se cayó» y cobra Mercado Pago", async () => {
    culqi.known.delete(SK_LIVE)
    const done = await checkKeyLinks(db.ownerDb, linkDeps, new Date(Date.now() + 2 * 86_400_000))
    expect(done.revoked).toBeGreaterThanOrEqual(1)
    const list = await gateways()
    expect(list.inUse).toBe("mercadopago")
    expect(list.gateways.find((g: Json) => g.provider === "culqi").state).toBe("sin_permiso")
  })

  it("al desconectar la que cobra, la base la suelta y cobra la otra", async () => {
    culqi.known.add(SK_LIVE)
    expect((await culqiKeys("rosa", "live", PK_LIVE, SK_LIVE)).status).toBe(200)
    await call("rosa", "PUT", `${base}/payment-gateways/in-use`, { provider: "culqi" })
    expect((await call("lucia", "DELETE", `${base}/payment-gateways/culqi`)).status).toBe(403)
    const gone = await call("rosa", "DELETE", `${base}/payment-gateways/culqi`)
    expect(gone.json.inUse).toBe("mercadopago")
    const list = await gateways()
    expect(list.inUse).toBe("mercadopago")
    expect(list.gateways.map((g: Json) => g.provider)).toEqual(["mercadopago"])
  })

  it("sin ninguna, no cobra ninguna", async () => {
    expect((await call("rosa", "DELETE", `${base}/payment-link`)).status).toBe(204)
    expect((await gateways()).inUse).toBeNull()
  })
})

describe("pagar un pedido con Culqi desde su página (tablero 05 y 09)", () => {
  const ids = { pay: "", ship: "", variant: "" }
  let orderNumber = 0
  /** Un pedido por pagar de S/ 129 + S/ 10 de envío, con su página. */
  const newOrder = async () => {
    orderNumber++
    const made = await call("rosa", "POST", `${base}/orders`, {
      customerName: `Julia Ramos ${orderNumber}`,
      customerPhone: "+51 987 654 321",
      channel: "whatsapp",
      address: "Av. Primavera 123, Surco",
      lines: [{ variantId: ids.variant, quantity: 1 }],
      deliveryMethodId: ids.ship,
      paymentMethodId: ids.pay,
    })
    expect(made.status).toBe(201)
    const id = made.json.order.id as string
    const link = await call("rosa", "POST", `${base}/orders/${id}/link`)
    expect(link.json.url).toMatch(/^https:\/\/calzadosrosa\.gestoria24\.com\/order\//)
    const path = `/public/stores/calzadosrosa/orders/${new URL(link.json.url).pathname.split("/").at(-1)}`
    return { id, path }
  }
  const open = async (path: string) => {
    const response = await app.request(`${SERVER}${path}/payment-attempts`, { method: "POST" })
    return { status: response.status, json: (await response.json()) as Json }
  }
  const pay = async (path: string, attemptId: string, sourceId = "tkn_live_tarjeta1") => {
    const response = await app.request(`${SERVER}${path}/payment-attempts/${attemptId}/culqi`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceId, email: "julia@example.com" }),
    })
    return { status: response.status, json: (await response.json()) as Json }
  }
  const orderOf = async (id: string) => (await call("rosa", "GET", `${base}/orders/${id}`)).json

  beforeAll(async () => {
    await db.ownerDb
      .insert(storeLink)
      .values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
    ids.pay = (
      await call("rosa", "POST", `${base}/payment-methods`, {
        name: "Tarjeta con link",
        typeCode: "48",
        collection: "link",
      })
    ).json.method.id
    ids.ship = (
      await call("rosa", "POST", `${base}/delivery-methods`, {
        name: "Reparto en Lima",
        type: "DeliveryModeOwnFleet",
        cost: "fixed",
        priceCents: 1000,
      })
    ).json.method.id
    const product = await call("rosa", "POST", `${base}/products`, {
      name: "Zapatilla urbana",
      listPriceCents: 12900,
    })
    ids.variant = (
      await call("rosa", "GET", `${base}/products/${product.json.product.id}`)
    ).json.product.variants[0].id
    await call("rosa", "POST", `${base}/variants/${ids.variant}/movements`, {
      kind: "entry",
      quantity: 20,
    })
    culqi.answer = "paid"
    expect((await culqiKeys("rosa", "live", PK_LIVE, SK_LIVE)).status).toBe(200)
    expect((await gateways()).inUse).toBe("culqi")
  })

  it("«Pagar ahora» abre la ventana de Culqi con la llave pública, por lo que se debe", async () => {
    const { path } = await newOrder()
    const before = culqi.charges.length
    const opened = await open(path)
    expect(opened.status).toBe(200)
    expect(opened.json.checkout).toMatchObject({
      provider: "culqi",
      publicKey: PK_LIVE,
      amountCents: 13900,
      currency: "PEN",
    })
    expect(JSON.stringify(opened.json)).not.toContain(SK_LIVE)
    // Abrir no cobra; volver a tocar sigue el mismo intento.
    expect(culqi.charges.length).toBe(before)
    expect((await open(path)).json.checkout.attemptId).toBe(opened.json.checkout.attemptId)
  })

  it("entró: queda pagado solo, con Culqi, y repetirlo no cobra dos veces", async () => {
    const { id, path } = await newOrder()
    const { attemptId } = (await open(path)).json.checkout
    const before = culqi.charges.length
    expect((await pay(path, attemptId)).json.kind).toBe("paid")
    const last = culqi.charges.at(-1)!
    expect(last.secretKey).toBe(SK_LIVE)
    expect(last.input).toMatchObject({
      amountCents: 13900,
      currency: "PEN",
      sourceId: "tkn_live_tarjeta1",
    })
    expect(last.input.metadata.gestoria_attempt).toBe(attemptId)
    const order = await orderOf(id)
    expect(order.order.state).toBe("to_ship")
    expect(
      order.order.payments.some((p: Json) => p.status === "confirmed" && p.amountCents === 13900),
    ).toBe(true)
    expect((await pay(path, attemptId, "tkn_live_otra")).json.kind).toBe("paid")
    expect(culqi.charges.length).toBe(before + 1)
    // Ya pagado: «Pagar ahora» ya no abre otro pago.
    expect((await open(path)).status).toBe(409)
  })

  it("rechazada: no cobró y se puede probar otra tarjeta en el mismo intento", async () => {
    const { id, path } = await newOrder()
    const { attemptId } = (await open(path)).json.checkout
    culqi.answer = "declined"
    expect((await pay(path, attemptId)).json).toMatchObject({ kind: "declined" })
    expect((await orderOf(id)).order.state).toBe("to_pay")
    culqi.answer = "paid"
    expect((await pay(path, attemptId, "tkn_live_tarjeta2")).json.kind).toBe("paid")
  })

  it("no se sabe si entró: no se abre otro pago con ninguna pasarela y la tienda lo ve", async () => {
    const { id, path } = await newOrder()
    const { attemptId } = (await open(path)).json.checkout
    culqi.answer = "in_doubt"
    expect((await pay(path, attemptId)).json.kind).toBe("in_doubt")
    const before = culqi.charges.length
    expect((await pay(path, attemptId, "tkn_live_otra")).json.error.code).toBe("PAYMENT_PENDING")
    expect((await open(path)).json.error.code).toBe("PAYMENT_PENDING")
    expect(culqi.charges.length).toBe(before)
    const order = await orderOf(id)
    expect(order.order.state).toBe("to_pay")
    expect(JSON.stringify(order)).toContain("CulqiPanel")
    expect(order.order.cardInDoubt.attemptId).toBe(attemptId)
    culqi.answer = "paid"
    // Lo revisa quien confirma pagos, con su motivo: «No entró» deja pagar otra vez.
    const settle = (who: Who, body: Json) =>
      call(who, "POST", `${base}/orders/${id}/payment-attempts/${attemptId}/settle`, body)
    expect((await settle("ajena", { outcome: "not_charged", reason: "Lo vi" })).status).toBe(404)
    expect((await settle("rosa", { outcome: "not_charged", reason: "" })).status).toBe(400)
    expect((await settle("rosa", { outcome: "charged", reason: "Lo vi" })).status).toBe(400)
    expect(
      (await settle("rosa", { outcome: "not_charged", reason: "No está en CulqiPanel" })).status,
    ).toBe(200)
    expect((await orderOf(id)).order.cardInDoubt).toBeNull()
    const reopened = await open(path)
    expect(reopened.json.checkout.attemptId).not.toBe(attemptId)
    expect((await pay(path, reopened.json.checkout.attemptId, "tkn_live_tarjeta3")).json.kind).toBe(
      "paid",
    )
  })

  it("en duda pero sí entró: la persona escribe el número del cargo y queda pagado", async () => {
    const { id, path } = await newOrder()
    const { attemptId } = (await open(path)).json.checkout
    culqi.answer = "in_doubt"
    await pay(path, attemptId)
    culqi.answer = "paid"
    const done = await call(
      "rosa",
      "POST",
      `${base}/orders/${id}/payment-attempts/${attemptId}/settle`,
      {
        outcome: "charged",
        chargeRef: "chr_live_visto123",
        reason: "Está en CulqiPanel",
      },
    )
    expect(done.status).toBe(200)
    const order = await orderOf(id)
    expect(order.order.state).toBe("to_ship")
    expect(order.order.cardInDoubt).toBeNull()
  })

  it("el intento de un pedido no sirve con el link de otro", async () => {
    const one = await newOrder()
    const two = await newOrder()
    const { attemptId } = (await open(one.path)).json.checkout
    expect((await pay(two.path, attemptId)).status).toBe(404)
  })

  it("sin la web de la tienda, Culqi no cobra pedidos: Sofi no ofrece el link", async () => {
    await db.ownerDb.delete(storeLink).where(eq(storeLink.storeId, storeId))
    const made = await call("rosa", "POST", `${base}/orders`, {
      customerName: "Sin web",
      customerPhone: "+51 987 654 321",
      channel: "whatsapp",
      address: "Av. Primavera 123, Surco",
      lines: [{ variantId: ids.variant, quantity: 1 }],
      deliveryMethodId: ids.ship,
      paymentMethodId: ids.pay,
    })
    const link = await call("rosa", "POST", `${base}/orders/${made.json.order.id}/link`)
    expect(link.status).toBe(409)
    expect(link.json.error.message).toMatch(/Tu marca/)
    await db.ownerDb
      .insert(storeLink)
      .values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
  })

  describe("con todas sus formas de pago, cada una con su interruptor", () => {
    const methods = (who: Who, list: string[]) =>
      call(who, "PUT", `${base}/payment-gateways/culqi/methods`, { methods: list })
    const order = async (path: string, attemptId: string) => {
      const response = await app.request(
        `${SERVER}${path}/payment-attempts/${attemptId}/culqi-order`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "julia@example.com" }),
        },
      )
      return { status: response.status, json: (await response.json()) as Json }
    }
    const check = async (path: string, attemptId: string) =>
      (await (
        await app.request(`${SERVER}${path}/payment-attempts/${attemptId}/culqi-order/check`, {
          method: "POST",
        })
      ).json()) as Json

    it("cada forma se enciende o apaga; Ventas no, otra tienda no, y queda al menos una", async () => {
      expect((await methods("lucia", ["card", "wallet"])).status).toBe(403)
      expect((await methods("ajena", ["card"])).status).toBe(404)
      expect((await methods("rosa", [])).status).toBe(400)
      expect((await methods("rosa", ["wallet", "card", "yape"])).json.methods).toEqual([
        "card",
        "yape",
        "wallet",
      ])
      expect(
        (await call("rosa", "GET", `${base}/payment-gateways/culqi`)).json.connection.methods,
      ).toEqual(["card", "yape", "wallet"])
    })

    it("«Pagar ahora» ofrece solo las encendidas que valen para el monto", async () => {
      await methods("rosa", ["card", "yape", "wallet", "installments"])
      const { path } = await newOrder()
      // S/ 139: Cuotéalo pide desde S/ 100, billeteras hasta S/ 500.
      expect((await open(path)).json.checkout.methods).toEqual([
        "card",
        "yape",
        "wallet",
        "installments",
      ])
      await methods("rosa", ["card"])
      expect((await open(path)).json.checkout.methods).toEqual(["card"])
    })

    it("billetera: la orden se abre con el número del intento y queda pagada al confirmarla Culqi", async () => {
      await methods("rosa", ["card", "wallet"])
      const { id, path } = await newOrder()
      const { attemptId } = (await open(path)).json.checkout
      const opened = await order(path, attemptId)
      expect(opened.json.orderId).toMatch(/^ord_test_/)
      // Pedirla otra vez devuelve la misma.
      expect((await order(path, attemptId)).json.orderId).toBe(opened.json.orderId)
      const inCulqi = culqi.orders.get(opened.json.orderId)!
      expect(inCulqi).toMatchObject({ amountCents: 13900, currency: "PEN" })
      expect(inCulqi.orderNumber.startsWith(attemptId.replaceAll("-", ""))).toBe(true)
      expect(inCulqi.orderNumber.length).toBeLessThanOrEqual(36)
      // Todavía sin pagar: espera.
      expect((await check(path, attemptId)).state).toBe("pending")
      expect((await orderOf(id)).order.state).toBe("to_pay")
      inCulqi.state = "paid"
      expect((await check(path, attemptId)).state).toBe("paid")
      expect((await check(path, attemptId)).state).toBe("paid")
      const paid = await orderOf(id)
      expect(paid.order.state).toBe("to_ship")
      expect(paid.order.payments.filter((p: Json) => p.status === "confirmed")).toHaveLength(1)
    })

    it("el aviso de Culqi solo dice qué orden mirar: se le pregunta y se anota una vez", async () => {
      const { id, path } = await newOrder()
      const { attemptId } = (await open(path)).json.checkout
      const { orderId } = (await order(path, attemptId)).json
      culqi.orders.get(orderId)!.state = "paid"
      const notice = () =>
        app.request(`${SERVER}/webhooks/payments/culqi/${storeId}`, {
          method: "POST",
          body: JSON.stringify({ type: "order.status.changed", data: { id: orderId } }),
        })
      expect((await notice()).status).toBe(200)
      expect((await notice()).status).toBe(200)
      const paid = await orderOf(id)
      expect(paid.order.state).toBe("to_ship")
      expect(paid.order.payments.filter((p: Json) => p.status === "confirmed")).toHaveLength(1)
      // Un aviso inventado (otra orden, otra tienda) no anota nada y responde igual.
      expect(
        (
          await app.request(`${SERVER}/webhooks/payments/culqi/${otherStore}`, {
            method: "POST",
            body: JSON.stringify({ data: { id: orderId } }),
          })
        ).status,
      ).toBe(200)
    })

    it("una orden pagada por otro monto no deja el pedido pagado: la revisa una persona", async () => {
      const { id, path } = await newOrder()
      const { attemptId } = (await open(path)).json.checkout
      const { orderId } = (await order(path, attemptId)).json
      Object.assign(culqi.orders.get(orderId)!, { state: "paid", amountCents: 5000 })
      await check(path, attemptId)
      const seen = await orderOf(id)
      expect(seen.order.state).toBe("to_confirm")
      expect(seen.order.payments.some((p: Json) => p.status === "to_confirm")).toBe(true)
    })

    it("pagar con tarjeta anula antes la orden abierta; si no se puede anular, no se cobra", async () => {
      const { id, path } = await newOrder()
      const { attemptId } = (await open(path)).json.checkout
      const { orderId } = (await order(path, attemptId)).json
      culqi.deletes = false
      const before = culqi.charges.length
      expect((await pay(path, attemptId, "tkn_live_t9")).json.error.code).toBe("PAYMENT_PENDING")
      expect(culqi.charges.length).toBe(before)
      culqi.deletes = true
      expect((await pay(path, attemptId, "tkn_live_t9")).json.kind).toBe("paid")
      expect(culqi.orders.get(orderId)!.state).toBe("deleted")
      expect((await orderOf(id)).order.state).toBe("to_ship")
    })

    it("tras una tarjeta rechazada se puede abrir otra orden para pagar con billetera", async () => {
      await methods("rosa", ["card", "wallet"])
      const { path } = await newOrder()
      const { attemptId } = (await open(path)).json.checkout
      const first = (await order(path, attemptId)).json.orderId
      culqi.answer = "declined"
      expect((await pay(path, attemptId, "tkn_live_t10")).json.kind).toBe("declined")
      culqi.answer = "paid"
      expect(culqi.orders.get(first)!.state).toBe("deleted")
      const second = await order(path, attemptId)
      expect(second.json.orderId).toMatch(/^ord_test_/)
      expect(second.json.orderId).not.toBe(first)
    })

    it("una orden que Culqi ya no conoce no traba el pedido", async () => {
      const { id, path } = await newOrder()
      const { attemptId } = (await open(path)).json.checkout
      const { orderId } = (await order(path, attemptId)).json
      culqi.orders.delete(orderId)
      expect((await pay(path, attemptId, "tkn_live_t11")).json.kind).toBe("paid")
      expect((await orderOf(id)).order.state).toBe("to_ship")
    })

    it("con la tarjeta apagada, no se cobra con tarjeta", async () => {
      await methods("rosa", ["wallet"])
      const { path } = await newOrder()
      const { attemptId } = (await open(path)).json.checkout
      expect((await pay(path, attemptId, "tkn_live_t12")).status).toBe(409)
      await methods("rosa", ["card", "yape", "wallet"])
    })

    it("Yape se cobra con su código, como la tarjeta", async () => {
      await methods("rosa", ["card", "yape"])
      const { id, path } = await newOrder()
      const { attemptId } = (await open(path)).json.checkout
      expect((await pay(path, attemptId, "ype_live_codigo1")).json.kind).toBe("paid")
      expect(culqi.charges.at(-1)!.input.sourceId).toBe("ype_live_codigo1")
      expect((await orderOf(id)).order.state).toBe("to_ship")
    })
  })
})

describe("Izipay: su ventana en la página del pedido, con todas sus formas de pago", () => {
  const keys = (who: Who, over: Record<string, string> = {}) =>
    call(who, "POST", `${base}/payment-gateways/izipay/keys`, { mode: "live", ...IZI, ...over })
  const pathOf = async () => {
    const product = await call("rosa", "POST", `${base}/products`, {
      name: `Botín ${randomUUID().slice(0, 6)}`,
      listPriceCents: 12900,
    })
    const variant = (await call("rosa", "GET", `${base}/products/${product.json.product.id}`)).json
      .product.variants[0].id
    await call("rosa", "POST", `${base}/variants/${variant}/movements`, {
      kind: "entry",
      quantity: 5,
    })
    const ship = (
      await call("rosa", "POST", `${base}/delivery-methods`, {
        name: `Reparto ${randomUUID().slice(0, 6)}`,
        type: "DeliveryModeOwnFleet",
        cost: "fixed",
        priceCents: 1000,
      })
    ).json.method.id
    const pay = (
      await call("rosa", "POST", `${base}/payment-methods`, {
        name: `Link ${randomUUID().slice(0, 6)}`,
        typeCode: "48",
        collection: "link",
      })
    ).json.method.id
    const made = await call("rosa", "POST", `${base}/orders`, {
      customerName: "Julia Ramos",
      customerPhone: "+51 987 654 321",
      channel: "whatsapp",
      address: "Av. Primavera 123, Surco",
      lines: [{ variantId: variant, quantity: 1 }],
      deliveryMethodId: ship,
      paymentMethodId: pay,
    })
    const id = made.json.order.id as string
    const link = await call("rosa", "POST", `${base}/orders/${id}/link`)
    return {
      id,
      path: `/public/stores/calzadosrosa/orders/${new URL(link.json.url).pathname.split("/").at(-1)}`,
    }
  }
  const open = async (path: string) => {
    const response = await app.request(`${SERVER}${path}/payment-attempts`, { method: "POST" })
    return { status: response.status, json: (await response.json()) as Json }
  }
  const check = async (path: string, attemptId: string) =>
    (await (
      await app.request(`${SERVER}${path}/payment-attempts/${attemptId}/izipay/check`, {
        method: "POST",
      })
    ).json()) as Json
  const orderOf = async (id: string) => (await call("rosa", "GET", `${base}/orders/${id}`)).json
  const notice = (body: unknown, hashKey = IZI.hashKey) => {
    const payloadHttp = JSON.stringify(body)
    const signature = createHmac("sha256", hashKey).update(payloadHttp).digest("base64")
    return app.request(`${SERVER}/webhooks/payments/izipay/${storeId}`, {
      method: "POST",
      body: JSON.stringify({ payloadHttp, signature, response: body }),
    })
  }

  it("se conecta con sus cuatro datos, revisados con Izipay; Ventas y otra tienda no", async () => {
    expect((await keys("lucia")).status).toBe(403)
    expect((await keys("ajena")).status).toBe(404)
    const wrong = await keys("rosa", { merchantCode: "abc" })
    expect(wrong.status).toBe(400)
    expect(wrong.json.error.fields.merchantCode).toBeTruthy()
    const twice = await keys("rosa", { hashKey: IZI.apiKey })
    expect(twice.json.error.fields.hashKey).toMatch(/otra vez la Clave API/)
    expect((await keys("rosa", { apiKey: "OtraClaveQueNoExiste1234" })).status).toBe(400)
    expect((await keys("rosa")).status).toBe(200)
    const status = (await call("rosa", "GET", `${base}/payment-gateways/izipay`)).json
    expect(status.connection).toMatchObject({
      mode: "live",
      merchantCode: "4001834",
      methods: ["card"],
    })
    for (const secret of [IZI.apiKey, IZI.hashKey, IZI.publicKey])
      expect(JSON.stringify(status)).not.toContain(secret)
  })

  it("cada forma de pago con su interruptor; lo que Izipay no tiene no se enciende", async () => {
    const put = (who: Who, methods: string[]) =>
      call(who, "PUT", `${base}/payment-gateways/izipay/methods`, { methods })
    expect((await put("lucia", ["card"])).status).toBe(403)
    expect((await put("rosa", ["agent"])).status).toBe(400)
    expect((await put("rosa", ["plin", "card", "yape", "agent", "wallet"])).json.methods).toEqual([
      "card",
      "yape",
      "wallet",
      "plin",
    ])
  })

  it("«Pagar ahora» abre su ventana con un permiso de un solo uso y las formas encendidas", async () => {
    const used = await call("rosa", "PUT", `${base}/payment-gateways/in-use`, {
      provider: "izipay",
    })
    expect(used.json.inUse).toBe("izipay")
    const { path } = await pathOf()
    const opened = await open(path)
    expect(opened.status).toBe(200)
    expect(opened.json.checkout).toMatchObject({
      provider: "izipay",
      merchantCode: "4001834",
      amount: "139.00",
      currency: "PEN",
      payMethod: "CARD,YAPE_CODE,QR,PAGO_PUSH",
      keyRSA: IZI.publicKey,
    })
    expect(opened.json.checkout.token).toBe(`permiso-${opened.json.checkout.orderNumber}`)
    expect(JSON.stringify(opened.json)).not.toContain(IZI.apiKey)
    expect(JSON.stringify(opened.json)).not.toContain(IZI.hashKey)
  })

  it("queda pagado solo cuando Izipay dice «Autorizado», y una sola vez", async () => {
    const { id, path } = await pathOf()
    const { attemptId, orderNumber } = (await open(path)).json.checkout
    expect((await check(path, attemptId)).state).toBe("pending")
    izi.orders.set(orderNumber, { state: "Denegado", amountCents: 13900, currency: "PEN" })
    expect((await check(path, attemptId)).state).toBe("pending")
    izi.orders.set(orderNumber, { state: "Autorizado", amountCents: 13900, currency: "PEN" })
    expect((await check(path, attemptId)).state).toBe("paid")
    expect((await check(path, attemptId)).state).toBe("paid")
    const paid = await orderOf(id)
    expect(paid.order.state).toBe("to_ship")
    expect(paid.order.payments.filter((p: Json) => p.status === "confirmed")).toHaveLength(1)
  })

  it("el aviso firmado solo dice qué mirar; sin la firma de la tienda no hace nada", async () => {
    const { id, path } = await pathOf()
    const { orderNumber } = (await open(path)).json.checkout
    izi.orders.set(orderNumber, { state: "Autorizado", amountCents: 13900, currency: "PEN" })
    const body = { code: "00", order: [{ orderNumber }] }
    expect((await notice(body, "otra-clave-hash-cualquiera-00")).status).toBe(200)
    expect((await orderOf(id)).order.state).toBe("to_pay")
    expect((await notice(body)).status).toBe(200)
    expect((await notice(body)).status).toBe(200)
    const paid = await orderOf(id)
    expect(paid.order.state).toBe("to_ship")
    expect(paid.order.payments.filter((p: Json) => p.status === "confirmed")).toHaveLength(1)
  })

  it("un pago autorizado por otro monto no deja el pedido pagado: lo revisa una persona", async () => {
    const { id, path } = await pathOf()
    const { attemptId, orderNumber } = (await open(path)).json.checkout
    izi.orders.set(orderNumber, { state: "Autorizado", amountCents: 5000, currency: "PEN" })
    await check(path, attemptId)
    expect((await orderOf(id)).order.state).toBe("to_confirm")
  })

  it("pagó en la ventana vieja y el aviso no llegó: «Ya pagué» la encuentra igual", async () => {
    const { id, path } = await pathOf()
    const first = (await open(path)).json.checkout
    await open(path)
    izi.orders.set(first.orderNumber, { state: "Autorizado", amountCents: 13900, currency: "PEN" })
    expect((await check(path, first.attemptId)).state).toBe("paid")
    expect((await orderOf(id)).order.state).toBe("to_ship")
  })

  it("volver a tocar «Pagar ahora» abre otro número; uno viejo que se pagó igual se anota", async () => {
    const { id, path } = await pathOf()
    const first = (await open(path)).json.checkout
    const second = (await open(path)).json.checkout
    expect(second.attemptId).toBe(first.attemptId)
    expect(second.orderNumber).not.toBe(first.orderNumber)
    izi.orders.set(first.orderNumber, { state: "Autorizado", amountCents: 13900, currency: "PEN" })
    await notice({ order: [{ orderNumber: first.orderNumber }] })
    expect((await orderOf(id)).order.state).toBe("to_ship")
  })
})

describe("Niubiz: su ventana en la página del pedido y lo que no se puede comprobar", () => {
  const keys = (who: Who, over: Record<string, string> = {}) =>
    call(who, "POST", `${base}/payment-gateways/niubiz/keys`, { mode: "live", ...NIU, ...over })
  const pathOf = async () => {
    const product = await call("rosa", "POST", `${base}/products`, {
      name: `Sandalia ${randomUUID().slice(0, 6)}`,
      listPriceCents: 12900,
    })
    const variant = (await call("rosa", "GET", `${base}/products/${product.json.product.id}`)).json
      .product.variants[0].id
    await call("rosa", "POST", `${base}/variants/${variant}/movements`, {
      kind: "entry",
      quantity: 5,
    })
    const ship = (
      await call("rosa", "POST", `${base}/delivery-methods`, {
        name: `Reparto ${randomUUID().slice(0, 6)}`,
        type: "DeliveryModeOwnFleet",
        cost: "fixed",
        priceCents: 1000,
      })
    ).json.method.id
    const pay = (
      await call("rosa", "POST", `${base}/payment-methods`, {
        name: `Link ${randomUUID().slice(0, 6)}`,
        typeCode: "48",
        collection: "link",
      })
    ).json.method.id
    const made = await call("rosa", "POST", `${base}/orders`, {
      customerName: "Julia Ramos",
      customerPhone: "+51 987 654 321",
      channel: "whatsapp",
      address: "Av. Primavera 123, Surco",
      lines: [{ variantId: variant, quantity: 1 }],
      deliveryMethodId: ship,
      paymentMethodId: pay,
    })
    const id = made.json.order.id as string
    const link = await call("rosa", "POST", `${base}/orders/${id}/link`)
    return {
      id,
      path: `/public/stores/calzadosrosa/orders/${new URL(link.json.url).pathname.split("/").at(-1)}`,
    }
  }
  const open = async (path: string) => {
    const response = await app.request(`${SERVER}${path}/payment-attempts`, { method: "POST" })
    return { status: response.status, json: (await response.json()) as Json }
  }
  let tokens = 0
  const pay = async (
    path: string,
    checkout: { attemptId: string; purchaseNumber: string },
    channel = "web",
  ) => {
    tokens++
    const response = await app.request(
      `${SERVER}${path}/payment-attempts/${checkout.attemptId}/niubiz`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          transactionToken: `TOKEN${String(tokens).padStart(27, "0")}`,
          purchaseNumber: checkout.purchaseNumber,
          channel,
        }),
      },
    )
    return { status: response.status, json: (await response.json()) as Json }
  }
  const orderOf = async (id: string) => (await call("rosa", "GET", `${base}/orders/${id}`)).json

  it("se conecta con sus tres datos, revisados con Niubiz; Ventas y otra tienda no", async () => {
    expect((await keys("lucia")).status).toBe(403)
    expect((await keys("ajena")).status).toBe(404)
    const wrong = await keys("rosa", { merchantId: "12345" })
    expect(wrong.status).toBe(400)
    expect(wrong.json.error.fields.merchantId).toBeTruthy()
    const bad = await keys("rosa", { password: "otra-clave" })
    expect(bad.status).toBe(400)
    expect(bad.json.error.fields.password).toMatch(/no reconoce/)
    expect((await keys("rosa")).status).toBe(200)
    const status = (await call("rosa", "GET", `${base}/payment-gateways/niubiz`)).json
    expect(status.connection).toMatchObject({ mode: "live", merchantId: NIU.merchantId })
    // Sin interruptores: cada forma dice si gestorIA la cobra sola.
    expect(status.methods).toContainEqual({ id: "card", state: "works" })
    expect(status.methods).toContainEqual({ id: "pagoefectivo", state: "blocked" })
    expect(JSON.stringify(status)).not.toContain(NIU.password)
    expect((await call("ajena", "GET", `${base}/payment-gateways/niubiz`)).status).toBe(404)
  })

  it("«Pagar ahora» abre su ventana con una sesión por el monto; la contraseña no sale", async () => {
    const used = await call("rosa", "PUT", `${base}/payment-gateways/in-use`, {
      provider: "niubiz",
    })
    expect(used.json.inUse).toBe("niubiz")
    const { path } = await pathOf()
    const opened = await open(path)
    expect(opened.status).toBe(200)
    expect(opened.json.checkout).toMatchObject({
      provider: "niubiz",
      merchantId: NIU.merchantId,
      amount: 139,
      currency: "PEN",
      sessionToken: expect.stringContaining("sesion-13900-"),
    })
    expect(opened.json.checkout.purchaseNumber).toMatch(/^[0-9]{12}$/)
    expect(JSON.stringify(opened.json)).not.toContain(NIU.password)
    expect(JSON.stringify(opened.json)).not.toContain(NIU.user)
  })

  it("autorizado por lo que se pidió: pagado, una sola vez", async () => {
    niu.answer = "authorized"
    const { id, path } = await pathOf()
    const checkout = (await open(path)).json.checkout
    const before = niu.authorizations.length
    expect((await pay(path, checkout)).json.kind).toBe("paid")
    expect((await pay(path, checkout)).json.kind).toBe("paid")
    expect(niu.authorizations.length - before).toBe(1)
    const paid = await orderOf(id)
    expect(paid.order.state).toBe("to_ship")
    expect(paid.order.payments.filter((p: Json) => p.status === "confirmed")).toHaveLength(1)
  })

  it("rechazado: no cobra y se puede pagar otra vez", async () => {
    const { id, path } = await pathOf()
    const checkout = (await open(path)).json.checkout
    niu.answer = "declined"
    expect((await pay(path, checkout)).json.kind).toBe("declined")
    expect((await orderOf(id)).order.state).toBe("to_pay")
    niu.answer = "authorized"
    const again = (await open(path)).json.checkout
    expect((await pay(path, again)).json.kind).toBe("paid")
  })

  it("no se sabe si entró: queda en duda, no se abre otro pago y lo resuelve una persona", async () => {
    const { id, path } = await pathOf()
    const checkout = (await open(path)).json.checkout
    niu.answer = "in_doubt"
    expect((await pay(path, checkout)).json.kind).toBe("in_doubt")
    niu.answer = "authorized"
    const before = niu.authorizations.length
    expect((await pay(path, checkout)).status).toBe(409)
    expect(niu.authorizations.length).toBe(before)
    const blocked = await open(path)
    expect(blocked.status).toBe(409)
    expect(blocked.json.error.code).toBe("PAYMENT_PENDING")
    const doubt = (await orderOf(id)).order.cardInDoubt
    expect(doubt).toMatchObject({ provider: "niubiz", purchaseNumber: checkout.purchaseNumber })
    const settle = (who: Who, body: unknown) =>
      call(who, "POST", `${base}/orders/${id}/payment-attempts/${doubt.attemptId}/settle`, body)
    // El número de Culqi no es uno de Niubiz.
    expect(
      (await settle("rosa", { outcome: "charged", chargeRef: "chr_test_1", reason: "Lo vi" }))
        .status,
    ).toBe(400)
    expect(
      (await settle("rosa", { outcome: "not_charged", reason: "No está en el portal" })).status,
    ).toBe(200)
    expect((await open(path)).status).toBe(200)
  })

  it("«Revisé el pago»: con el número de la transacción de Niubiz queda pagado", async () => {
    const { id, path } = await pathOf()
    const checkout = (await open(path)).json.checkout
    niu.answer = "in_doubt"
    await pay(path, checkout)
    niu.answer = "authorized"
    const doubt = (await orderOf(id)).order.cardInDoubt
    const settled = await call(
      "lucia",
      "POST",
      `${base}/orders/${id}/payment-attempts/${doubt.attemptId}/settle`,
      { outcome: "charged", chargeRef: "993201070000000", reason: "Lo vi en el portal de Niubiz" },
    )
    expect(settled.status).toBe(200)
    expect((await orderOf(id)).order.state).toBe("to_ship")
  })

  it("PagoEfectivo no se da por pagado ni se autoriza: la clienta paga de otra forma", async () => {
    const { id, path } = await pathOf()
    const checkout = (await open(path)).json.checkout
    const before = niu.authorizations.length
    const result = await pay(path, checkout, "pagoefectivo")
    expect(result.json.kind).toBe("blocked")
    expect(niu.authorizations.length).toBe(before)
    expect((await orderOf(id)).order.state).toBe("to_pay")
    expect((await pay(path, checkout)).json.kind).toBe("paid")
  })

  it("un número de compra que no es de ese pago no se autoriza", async () => {
    const { path } = await pathOf()
    const checkout = (await open(path)).json.checkout
    const before = niu.authorizations.length
    const result = await pay(path, { ...checkout, purchaseNumber: "999999999999" })
    expect(result.status).toBe(404)
    expect(niu.authorizations.length).toBe(before)
  })

  it("autorizado por otro monto no deja el pedido pagado: lo revisa una persona", async () => {
    const { id, path } = await pathOf()
    const checkout = (await open(path)).json.checkout
    niu.amountCents = 5000
    await pay(path, checkout)
    niu.amountCents = null
    expect((await orderOf(id)).order.state).toBe("to_confirm")
  })
})
