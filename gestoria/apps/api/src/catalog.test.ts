/**
 * La configuración de la tienda (paso B3 del lienzo B), contra una base real y un token firmado
 * como el de la cuenta: medios de pago, formas de entrega, el catálogo con variantes, el stock
 * con su kardex, el aviso del costo, la hoja y lo que puede cada rol.
 */
import { randomUUID } from "node:crypto"
import {
  enterStore,
  productVariant,
  store,
  storeMember,
  storePaymentMethod,
  withPerson,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { memoryStorage } from "./files.js"
import { cancelSale, recordSale } from "./stock.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let jwk: JWK
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  mario: { id: "u-mario", email: "mario@calzados.test", name: "Mario Huamán" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
}
type Who = keyof typeof people
const storeId = randomUUID()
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

async function call(
  who: Who,
  method: string,
  path: string,
  body?: unknown,
  raw?: { type: string; data: string | Buffer },
) {
  const response = await app.request(`https://servidor.gestoria.test${path}`, {
    method,
    headers: {
      origin: WEB,
      authorization: `Bearer ${await tokenFor(who)}`,
      "content-type": raw?.type ?? "application/json",
    },
    ...(raw ? { body: raw.data } : body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const type = response.headers.get("content-type") ?? ""
  if (!type.includes("json"))
    return { status: response.status, json: {} as Record<string, any>, response }
  const text = await response.text()
  // biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
  return {
    status: response.status,
    json: text ? (JSON.parse(text) as Record<string, any>) : {},
    response,
  }
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    storage: memoryStorage(),
  })
  // Cada persona entra una vez (queda su copia) y se arma el equipo de Calzados Rosa.
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-mario", role: "admin", addedBy: "u-rosa" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
})

afterAll(async () => {
  await db?.stop()
})

describe("medios de pago (tablero 6)", () => {
  it("el Dueño y el Administrador los arman; Ventas los ve sin cambiarlos", async () => {
    const yape = await call("rosa", "POST", `${base}/payment-methods`, {
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "987 654 321 · Rosa Díaz",
    })
    expect(yape.status).toBe(201)
    const link = await call("mario", "POST", `${base}/payment-methods`, {
      name: "Tarjeta con enlace",
      typeCode: "48",
      collection: "link",
      isActive: false,
    })
    expect(link.status).toBe(201)
    await call("rosa", "POST", `${base}/payment-methods`, {
      name: "Efectivo al recibir",
      typeCode: "10",
      collection: "on_delivery",
    })
    // Ventas ve la lista, en el orden en que cobra Sofi: link, captura, al recibir.
    const seen = await call("lucia", "GET", `${base}/payments-and-delivery`)
    expect(seen.json.payments.map((m: { name: string }) => m.name)).toEqual([
      "Tarjeta con enlace",
      "Yape",
      "Efectivo al recibir",
    ])
    expect(
      (
        await call("lucia", "POST", `${base}/payment-methods`, {
          name: "X",
          typeCode: "68",
          collection: "proof",
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await call("lucia", "PATCH", `${base}/payment-methods/${yape.json.method.id}`, {
          isActive: false,
        })
      ).status,
    ).toBe(403)
    expect(
      (await call("lucia", "DELETE", `${base}/payment-methods/${yape.json.method.id}`)).status,
    ).toBe(403)
  })

  it("un cambio con un dato inválido no se guarda a medias y dice qué campo", async () => {
    const list = await call("rosa", "GET", `${base}/payments-and-delivery`)
    const yape = list.json.payments.find((m: { name: string }) => m.name === "Yape")
    const bad = await call("rosa", "PATCH", `${base}/payment-methods/${yape.id}`, {
      name: "",
      typeCode: "68",
      collection: "proof",
      isActive: false,
    })
    expect(bad.status).toBe(400)
    expect(bad.json.error.fields).toHaveProperty("name")
    const still = await call("rosa", "GET", `${base}/payments-and-delivery`)
    expect(still.json.payments.find((m: { id: string }) => m.id === yape.id).isActive).toBe(true)
  })

  it("el efectivo se cobra al recibir; apagar un medio guarda solo eso", async () => {
    const cash = await call("rosa", "POST", `${base}/payment-methods`, {
      name: "Efectivo",
      typeCode: "10",
      collection: "proof",
    })
    expect(cash.status).toBe(400)
    expect(cash.json.error.fields).toHaveProperty("collection")
    const list = await call("rosa", "GET", `${base}/payments-and-delivery`)
    const yape = list.json.payments.find((m: { name: string }) => m.name === "Yape")
    const off = await call("rosa", "PATCH", `${base}/payment-methods/${yape.id}`, {
      isActive: false,
    })
    expect(off.json.method).toMatchObject({
      name: "Yape",
      isActive: false,
      details: "987 654 321 · Rosa Díaz",
    })
  })
})

describe("cada forma de cobro con sus datos (Cobros, tablero 6)", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  )
  let yape = ""

  it("la billetera lleva el nombre que escribe la tienda, su celular de cualquier país o su alias, y su titular", async () => {
    const bad = await call("rosa", "POST", `${base}/payment-methods`, {
      kind: "wallet",
      name: "",
      phone: "+5198",
      holder: "",
    })
    expect(bad.status).toBe(400)
    expect(bad.json.error.fields).toHaveProperty("name")
    expect(bad.json.error.fields).toHaveProperty("phone")
    expect(bad.json.error.fields).toHaveProperty("holder")
    // Sin celular ni alias no se puede pagar.
    const nothing = await call("rosa", "POST", `${base}/payment-methods`, {
      kind: "wallet",
      name: "Yape",
      holder: "Rosa",
    })
    expect(nothing.json.error.fields).toHaveProperty("phone")
    const ok = await call("rosa", "POST", `${base}/payment-methods`, {
      kind: "wallet",
      name: "Yape",
      phone: "+51987654321",
      holder: "Rosa Quispe M.",
      // Lo que no es de una billetera no se guarda: el tipo y cómo se confirma son los suyos.
      typeCode: "48",
      collection: "link",
    })
    expect(ok.status).toBe(201)
    expect(ok.json.method).toMatchObject({
      kind: "wallet",
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      phone: "+51987654321",
      details: "Yape al 987 654 321 a nombre de Rosa Quispe M.",
    })
    yape = ok.json.method.id
    // Otra billetera, de otro país y con alias: el mismo campo, sin listas.
    const nequi = await call("rosa", "POST", `${base}/payment-methods`, {
      kind: "wallet",
      name: "Nequi",
      phone: "+573001234567",
      alias: "rosa.tienda",
      holder: "Rosa",
    })
    expect(nequi.json.method.details).toBe(
      "Nequi al +573001234567 (alias rosa.tienda) a nombre de Rosa",
    )
    const bizum = await call("rosa", "POST", `${base}/payment-methods`, {
      kind: "wallet",
      name: "Bizum",
      alias: "rosa.tienda",
      holder: "Rosa",
    })
    expect(bizum.json.method).toMatchObject({ phone: null, alias: "rosa.tienda" })
    expect(bizum.json.method.details).toBe("Bizum, alias rosa.tienda a nombre de Rosa")
    // «yape» ya no es un tipo: la billetera lleva su nombre.
    const old = await call("rosa", "POST", `${base}/payment-methods`, {
      kind: "plin",
      phone: "+51987654321",
      holder: "Rosa",
    })
    expect(old.status).toBe(400)
    for (const id of [nequi.json.method.id, bizum.json.method.id])
      await call("rosa", "DELETE", `${base}/payment-methods/${id}`)
  })

  it("la transferencia: banco escrito, cuenta y, en el Perú, el CCI con sus dígitos de control", async () => {
    const transfer = (cci: string, bankName = "BCP") =>
      call("rosa", "POST", `${base}/payment-methods`, {
        kind: "transfer",
        bankName,
        accountNumber: "191-2345678-0-12",
        cci,
        holder: "Rosa Quispe Mamani",
      })
    // La tienda no tiene país y vende en soles: su CCI se revisa como en el Perú.
    const wrongDigit = await transfer("002 191 002345678012 55")
    expect(wrongDigit.status).toBe(400)
    expect(wrongDigit.json.error.fields.cci).toContain("dígitos de control")
    const short = await transfer("0021910023456780125")
    expect(short.json.error.fields.cci).toContain("20 números")
    const noBank = await transfer("", "")
    expect(noBank.json.error.fields).toHaveProperty("bankName")
    // Cualquier banco escrito vale: ninguna lista lo rechaza.
    const caja = await transfer("", "Caja Cusco")
    expect(caja.json.method).toMatchObject({
      name: "Transferencia Caja Cusco",
      bankName: "Caja Cusco",
    })
    await call("rosa", "DELETE", `${base}/payment-methods/${caja.json.method.id}`)
    const ok = await transfer("002-191-002345678012-53")
    expect(ok.status).toBe(201)
    expect(ok.json.method).toMatchObject({
      name: "Transferencia BCP",
      typeCode: "30",
      cci: "00219100234567801253",
      details:
        "BCP · cuenta 191-2345678-0-12 · CCI 002 191 002345678012 53 · a nombre de Rosa Quispe Mamani",
    })
    // En otro país no se revisa: se guarda como lo escriben, con letras si las lleva.
    await db.ownerDb.update(store).set({ country: "ES" }).where(eq(store.id, storeId))
    try {
      const iban = await call("rosa", "POST", `${base}/payment-methods`, {
        kind: "transfer",
        bankName: "Santander",
        accountNumber: "ES91 2100 0418 4502 0005 1332",
        cci: "es91 2100 0418 4502 0005 1332",
        holder: "Rosa",
      })
      expect(iban.status).toBe(201)
      expect(iban.json.method.cci).toBe("ES9121000418450200051332")
      expect(iban.json.method.details).toContain("código interbancario ES9121000418450200051332")
      const loose = await call("rosa", "POST", `${base}/payment-methods`, {
        kind: "transfer",
        bankName: "BCP",
        accountNumber: "191-2345678-0-12",
        cci: "00219100234567801255",
        holder: "Rosa",
      })
      expect(loose.status).toBe(201)
      for (const id of [iban.json.method.id, loose.json.method.id])
        await call("rosa", "DELETE", `${base}/payment-methods/${id}`)
    } finally {
      await db.ownerDb.update(store).set({ country: null }).where(eq(store.id, storeId))
    }
  })

  it("el POS se cobra al recibir con tarjeta (48), con su nota", async () => {
    const pos = await call("mario", "POST", `${base}/payment-methods`, {
      kind: "pos",
      details: "Kevin lleva el POS",
    })
    expect(pos.json.method).toMatchObject({
      name: "Tarjeta con tu POS",
      typeCode: "48",
      collection: "on_delivery",
      details: "Kevin lleva el POS",
    })
  })

  it("el QR de la billetera se sube por su contenido, solo a una billetera, y Ventas lo ve sin cambiarlo", async () => {
    const qr = `${base}/payment-methods/${yape}/qr`
    const fake = await call("rosa", "POST", qr, undefined, {
      type: "image/png",
      data: Buffer.from("<svg onload=alert(1)>"),
    })
    expect(fake.status).toBe(400)
    expect(
      (await call("lucia", "POST", qr, undefined, { type: "image/png", data: png })).status,
    ).toBe(403)
    const up = await call("rosa", "POST", qr, undefined, { type: "image/png", data: png })
    expect(up.status).toBe(200)
    expect(up.json.qrAt).toBeTruthy()
    const seen = await call("lucia", "GET", qr)
    expect(seen.response.headers.get("content-type")).toBe("image/png")
    expect(seen.response.headers.get("x-content-type-options")).toBe("nosniff")
    expect(Buffer.from(await seen.response.arrayBuffer())).toEqual(png)
    expect((await call("ajena", "GET", qr)).status).toBe(404)
    const list = await call("lucia", "GET", `${base}/payments-and-delivery`)
    const listed = list.json.payments.find((m: { id: string }) => m.id === yape)
    expect(listed.qrAt).toBeTruthy()
    expect(JSON.stringify(list.json)).not.toContain(png.toString("base64"))
    // Al efectivo no se le sube un QR.
    const cash = list.json.payments.find((m: { kind: string }) => m.kind === "pos")
    const notWallet = await call(
      "rosa",
      "POST",
      `${base}/payment-methods/${cash.id}/qr`,
      undefined,
      { type: "image/png", data: png },
    )
    expect(notWallet.json.error.code).toBe("NOT_A_WALLET")
    // Si la billetera pasa a ser otra cosa, su QR se va.
    await call("rosa", "PATCH", `${base}/payment-methods/${yape}`, {
      kind: "other",
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "Al 987 654 321",
    })
    expect((await call("rosa", "GET", qr)).status).toBe(404)
  })

  it("la base guarda la forma con su tipo de 4461, aunque alguien se salte la API", async () => {
    await expect(
      db.ownerDb.insert(storePaymentMethod).values({
        storeId,
        kind: "wallet",
        name: "Yape",
        typeCode: "30",
        collection: "proof",
        phone: "+51987654321",
        holder: "Rosa",
      }),
    ).rejects.toThrow()
    await expect(
      db.ownerDb.insert(storePaymentMethod).values({
        storeId,
        kind: "transfer",
        name: "Transferencia",
        typeCode: "30",
        collection: "proof",
        bankName: "BCP",
        accountNumber: "191-2",
        holder: "Rosa",
        cci: "0021",
      }),
    ).rejects.toThrow()
  })
})

describe("formas de entrega (tablero 6 y decisión 1)", () => {
  it("cada una con su costo, cuándo llega, pago al recibir y lo que Sofi puede negociar", async () => {
    const reparto = await call("rosa", "POST", `${base}/delivery-methods`, {
      name: "Reparto en Lima",
      type: "DeliveryModeOwnFleet",
      cost: "by_zone",
      zones: [
        { name: "Surco y Miraflores", priceCents: 1000 },
        { name: "Callao", priceCents: 1500 },
      ],
      eta: "Al día siguiente",
      acceptsPayOnDelivery: true,
      maxDiscountCents: 1000,
      freeFromCents: 25000,
    })
    expect(reparto.status).toBe(201)
    expect(reparto.json.method).toMatchObject({
      cost: "by_zone",
      maxDiscountCents: 1000,
      freeFromCents: 25000,
    })
    // Gratis no se negocia; precio fijo pide el precio; un tipo fuera de la lista, no.
    for (const bad of [
      { cost: "free", maxDiscountCents: 500 },
      { cost: "fixed" },
      { cost: "by_zone", zones: [] },
      { cost: "free", type: "Drone" },
    ])
      expect(
        (
          await call("rosa", "POST", `${base}/delivery-methods`, {
            name: "X",
            type: "OnSitePickup",
            ...bad,
          })
        ).status,
        JSON.stringify(bad),
      ).toBe(400)
    const pickup = await call("rosa", "POST", `${base}/delivery-methods`, {
      name: "Recojo en la tienda",
      type: "OnSitePickup",
      cost: "free",
      details: "Jr. Gamarra 650",
      priceCents: 999,
    })
    // Lo que no aplica al costo elegido no se guarda.
    expect(pickup.json.method).toMatchObject({ priceCents: null, zones: [] })
    expect(
      (
        await call("lucia", "POST", `${base}/delivery-methods`, {
          name: "X",
          type: "OnSitePickup",
          cost: "free",
        })
      ).status,
    ).toBe(403)
  })
})

let zapatilla = ""
const variantOf = (
  product: { variants: { id: string; optionValues: string[] }[] },
  ...values: string[]
) => product.variants.find((v) => v.optionValues.join("/") === values.join("/"))!.id

describe("el catálogo con variantes (tablero 7)", () => {
  it("un producto arma todas las combinaciones de sus opciones, cada una con su código y stock 0", async () => {
    const created = await call("mario", "POST", `${base}/products`, {
      name: "Zapatilla urbana",
      category: "Zapatillas",
      description: "Cuero sintético, planta de goma.",
      listPriceCents: 12900,
      options: [
        { name: "Color", values: ["blanca", "negra"] },
        { name: "Talla", values: ["38", "39"] },
      ],
    })
    expect(created.status).toBe(201)
    zapatilla = created.json.product.id
    const detail = await call("lucia", "GET", `${base}/products/${zapatilla}`)
    expect(detail.json.product.variants).toHaveLength(4)
    expect(detail.json.product.variants[0]).toMatchObject({
      sku: "ZAPATILLAU-BLANCA-38",
      stock: 0,
      priceCents: null,
    })
    // El mismo nombre, dos veces no; Ventas no crea.
    expect(
      (
        await call("rosa", "POST", `${base}/products`, {
          name: "zapatilla URBANA",
          listPriceCents: 100,
        })
      ).status,
    ).toBe(409)
    expect(
      (await call("lucia", "POST", `${base}/products`, { name: "Otro", listPriceCents: 100 }))
        .status,
    ).toBe(403)
    // Más de tres opciones o una combinación de más, no.
    expect(
      (
        await call("rosa", "POST", `${base}/products`, {
          name: "Raro",
          listPriceCents: 100,
          options: ["a", "b", "c", "d"].map((name) => ({ name, values: ["1"] })),
        })
      ).status,
    ).toBe(400)
  })

  it("la variante puede tener su propio precio y entonces Sofi dice «desde»", async () => {
    const detail = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    const negra38 = variantOf(detail, "negra", "38")
    const changed = await call("rosa", "PATCH", `${base}/variants/${negra38}`, {
      priceCents: 8900,
    })
    expect(changed.json.product).toMatchObject({ fromCents: 8900, toCents: 12900 })
    expect(
      (await call("lucia", "PATCH", `${base}/variants/${negra38}`, { priceCents: 100 })).status,
    ).toBe(403)
    // Un código ya usado, no.
    const blanca38 = variantOf(detail, "blanca", "38")
    expect(
      (await call("rosa", "PATCH", `${base}/variants/${negra38}`, { sku: "zapatillau-blanca-38" }))
        .status,
    ).toBe(409)
    expect(blanca38).toBeTruthy()
  })
})

describe("el stock y su kardex (decisión 3)", () => {
  it("cada entrada y cada ajuste quedan con quién, cuándo, la cantidad y el saldo", async () => {
    const detail = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    const blanca38 = variantOf(detail, "blanca", "38")
    const entry = await call("mario", "POST", `${base}/variants/${blanca38}/movements`, {
      kind: "entry",
      quantity: 4,
      unitCostCents: 6800,
    })
    expect(entry.status).toBe(201)
    expect(entry.json.movement).toMatchObject({ balance: 4, quantity: 4 })
    // Un ajuste pide motivo escrito y se hace con lo que se contó.
    const noReason = await call("rosa", "POST", `${base}/variants/${blanca38}/movements`, {
      kind: "adjustment",
      counted: 3,
      reason: "",
    })
    expect(noReason.status).toBe(400)
    expect(noReason.json.error.fields).toHaveProperty("reason")
    const ajuste = await call("rosa", "POST", `${base}/variants/${blanca38}/movements`, {
      kind: "adjustment",
      counted: 3,
      reason: "par dañado",
    })
    expect(ajuste.json.movement).toMatchObject({ kind: "adjustment", quantity: -1, balance: 3 })
    expect(
      (
        await call("rosa", "POST", `${base}/variants/${blanca38}/movements`, {
          kind: "adjustment",
          counted: 3,
          reason: "conteo",
        })
      ).status,
    ).toBe(409)
    // Ventas ve el kardex sin lo que costó, y no mueve el stock a mano.
    const own = await call("rosa", "GET", `${base}/variants/${blanca38}/kardex`)
    expect(own.json.movements[1]).toMatchObject({ kind: "entry", unitCostCents: 6800 })
    const seen = await call("lucia", "GET", `${base}/variants/${blanca38}/kardex`)
    expect(seen.json.stock).toBe(3)
    expect(seen.json.movements).toEqual([
      expect.objectContaining({
        kind: "adjustment",
        quantity: -1,
        balance: 3,
        reason: "par dañado",
        actorName: "Rosa Quispe",
      }),
      expect.objectContaining({
        kind: "entry",
        quantity: 4,
        balance: 4,
        unitCostCents: null,
        actorName: "Mario Huamán",
      }),
    ])
    expect(
      (
        await call("lucia", "POST", `${base}/variants/${blanca38}/movements`, {
          kind: "entry",
          quantity: 9,
        })
      ).status,
    ).toBe(403)
  })

  it("una venta descuenta una vez por pedido y al anularla vuelve una vez; si no alcanza, no descuenta nada", async () => {
    const detail = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    const blanca38 = variantOf(detail, "blanca", "38")
    const blanca39 = variantOf(detail, "blanca", "39")
    const person = { userId: "u-lucia", email: "lucia@calzados.test", storeId }
    const inStoreTx = <T>(fn: Parameters<typeof withPerson<T>>[2]) =>
      withPerson(db.appDb, person, async (tx) => {
        await enterStore(tx, storeId)
        return fn(tx)
      })
    const stock = async (id: string) =>
      (
        await db.ownerDb
          .select({ s: productVariant.stock })
          .from(productVariant)
          .where(eq(productVariant.id, id))
      )[0]!.s
    await inStoreTx((tx) =>
      recordSale(tx, storeId, "u-lucia", "0142", [{ variantId: blanca38, quantity: 1 }]),
    )
    await inStoreTx((tx) =>
      recordSale(tx, storeId, "u-lucia", "0142", [{ variantId: blanca38, quantity: 1 }]),
    )
    expect(await stock(blanca38)).toBe(2)
    // La 39 no tiene stock: el pedido entero no descuenta.
    await expect(
      inStoreTx((tx) =>
        recordSale(tx, storeId, "u-lucia", "0143", [
          { variantId: blanca38, quantity: 1 },
          { variantId: blanca39, quantity: 1 },
        ]),
      ),
    ).rejects.toMatchObject({ code: "NOT_ENOUGH_STOCK" })
    expect(await stock(blanca38)).toBe(2)
    expect(await inStoreTx((tx) => cancelSale(tx, storeId, "u-lucia", "0142"))).toBe(1)
    expect(await inStoreTx((tx) => cancelSale(tx, storeId, "u-lucia", "0142"))).toBe(0)
    expect(await stock(blanca38)).toBe(3)
    const kinds = (
      await call("rosa", "GET", `${base}/variants/${blanca38}/kardex`)
    ).json.movements.map(
      (m: { kind: string; reference: string | null }) => `${m.kind}:${m.reference ?? ""}`,
    )
    expect(kinds.slice(0, 2)).toEqual(["cancellation:0142", "sale:0142"])
  })

  it("una variante con stock no se quita, ni cambiando las opciones; sin stock, sí", async () => {
    const detail = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    const blanca38 = variantOf(detail, "blanca", "38")
    expect((await call("rosa", "DELETE", `${base}/variants/${blanca38}`)).status).toBe(409)
    const dropWhite = await call("rosa", "PATCH", `${base}/products/${zapatilla}`, {
      options: [
        { name: "Color", values: ["negra"] },
        { name: "Talla", values: ["38", "39"] },
      ],
    })
    expect(dropWhite.status).toBe(409)
    expect(dropWhite.json.error.message).toContain("blanca 38 (3)")
    // Sumar una talla crea sus combinaciones; quitar la 39 (sin stock) las quita.
    const changed = await call("rosa", "PATCH", `${base}/products/${zapatilla}`, {
      options: [
        { name: "Color", values: ["blanca", "negra"] },
        { name: "Talla", values: ["38", "40"] },
      ],
    })
    expect(changed.status).toBe(200)
    expect(
      changed.json.product.variants
        .map((v: { optionValues: string[] }) => v.optionValues.join(" "))
        .sort(),
    ).toEqual(["blanca 38", "blanca 40", "negra 38", "negra 40"])
    const negra40 = variantOf(changed.json.product, "negra", "40")
    const removed = await call("rosa", "DELETE", `${base}/variants/${negra40}`)
    expect(removed.json.product.variants).toHaveLength(3)
    // Guardar las mismas opciones no la trae de vuelta: solo un valor nuevo crea combinaciones.
    const again = await call("rosa", "PATCH", `${base}/products/${zapatilla}`, {
      options: removed.json.product.options,
    })
    expect(again.json.product.variants).toHaveLength(3)
    // Vender una variante quitada se rechaza con un error que se entiende.
    await expect(
      withPerson(
        db.appDb,
        { userId: "u-rosa", email: "rosa@calzados.test", storeId },
        async (tx) => {
          await enterStore(tx, storeId)
          await recordSale(tx, storeId, "u-rosa", "0999", [{ variantId: negra40, quantity: 1 }])
        },
      ),
    ).rejects.toMatchObject({ code: "VARIANT_REMOVED" })
  })

  it("quitar la última variante de un valor lo saca de las opciones", async () => {
    const detail = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    const blanca40 = variantOf(detail, "blanca", "40")
    const after = await call("rosa", "DELETE", `${base}/variants/${blanca40}`)
    expect(after.json.product.options).toEqual([
      { name: "Color", values: ["blanca", "negra"] },
      { name: "Talla", values: ["38"] },
    ])
  })
})

describe("el precio mínimo y el aviso del costo (tablero 14)", () => {
  it("avisa si queda cerca o bajo el costo promedio del kardex, y deja guardar igual", async () => {
    const created = await call("rosa", "POST", `${base}/products`, {
      name: "Bota de lluvia",
      listPriceCents: 12900,
    })
    const url = `${base}/products/${created.json.product.id}`
    const variantId = (await call("rosa", "GET", url)).json.product.variants[0].id as string
    // El costo es el promedio de lo que entró: 2 a S/ 60 y 2 a S/ 76 cuestan S/ 68 cada una.
    for (const unitCostCents of [6000, 7600])
      await call("rosa", "POST", `${url}/movements`, {
        kind: "entry",
        lines: [{ variantId, quantity: 2, unitCostCents }],
      })
    expect((await call("rosa", "GET", url)).json.product).toMatchObject({
      costCents: 6800,
      cost: { fromCents: 6800, toCents: 6800 },
    })
    // El costo ya no se escribe en la ficha: lo que se mande no lo cambia.
    await call("rosa", "PATCH", url, { unitCostCents: 100 })
    expect((await call("rosa", "GET", url)).json.product.costCents).toBe(6800)
    const near = await call("rosa", "PATCH", url, { minPriceCents: 7000 })
    expect(near.status).toBe(200)
    expect(near.json.product).toMatchObject({
      minPriceCents: 7000,
      costCents: 6800,
      costWarning: { kind: "cerca", marginCents: 200 },
    })
    // Ventas ve el producto con su precio y su mínimo, pero no lo que costó ni el aviso.
    const forSales = await call("lucia", "GET", url)
    expect(forSales.json.product).toMatchObject({
      minPriceCents: 7000,
      costCents: null,
      cost: null,
      costWarning: null,
    })
    expect(forSales.json.product.variants[0].costCents).toBeNull()
    expect(JSON.stringify(forSales.json)).not.toContain("6800")
    const loss = await call("rosa", "PATCH", url, { minPriceCents: 6000 })
    expect(loss.json.product.costWarning).toEqual({
      kind: "perdida",
      costCents: 6800,
      lossCents: 800,
    })
    const fine = await call("rosa", "PATCH", url, { minPriceCents: 10000 })
    expect(fine.json.product.costWarning).toBeNull()
    expect((await call("rosa", "PATCH", url, { minPriceCents: 13000 })).status).toBe(400)
    // Ventas no cambia precios ni el mínimo.
    expect((await call("lucia", "PATCH", url, { minPriceCents: 5000 })).status).toBe(403)
  })

  it("el costo sale solo del kardex: se corrige con un movimiento de cantidad 0 y solo lo ve quien ve costos", async () => {
    const created = await call("rosa", "POST", `${base}/products`, {
      name: "Alpargata",
      listPriceCents: 15900,
    })
    const url = `${base}/products/${created.json.product.id}`
    const variantId = (await call("rosa", "GET", url)).json.product.variants[0].id as string
    // Sin stock no hay costo que corregir: llega con la próxima compra.
    const empty = await call("rosa", "POST", `${url}/movements`, {
      kind: "cost_correction",
      reason: "escribí mal la compra",
      lines: [{ variantId, unitCostCents: 7000 }],
    })
    expect(empty.status).toBe(409)
    expect(empty.json.error.code).toBe("NO_STOCK_TO_CORRECT")
    // 0 no vale: si no se sabe, se deja vacío.
    const zero = await call("rosa", "POST", `${url}/movements`, {
      kind: "entry",
      lines: [{ variantId, quantity: 4, unitCostCents: 0 }],
    })
    expect(zero.status).toBe(400)
    await call("mario", "POST", `${url}/movements`, {
      kind: "entry",
      lines: [{ variantId, quantity: 4, unitCostCents: 6000 }],
    })
    // Corregir pide motivo escrito; no mueve unidades y lleva el promedio al costo nuevo.
    const noReason = await call("rosa", "POST", `${url}/movements`, {
      kind: "cost_correction",
      reason: "",
      lines: [{ variantId, unitCostCents: 6500 }],
    })
    expect(noReason.status).toBe(400)
    const fixed = await call("rosa", "POST", `${url}/movements`, {
      kind: "cost_correction",
      reason: "escribí mal la compra",
      lines: [{ variantId, unitCostCents: 6500 }],
    })
    expect(fixed.status).toBe(201)
    expect(fixed.json.movements[0]).toMatchObject({
      kind: "cost_correction",
      quantity: 0,
      balance: 4,
      unitCostCents: 6500,
      averageCents: 6500,
    })
    // Repetir el mismo costo no anota nada.
    const same = await call("rosa", "POST", `${url}/movements`, {
      kind: "cost_correction",
      reason: "otra vez",
      lines: [{ variantId, unitCostCents: 6500 }],
    })
    expect(same.status).toBe(409)
    // Una compra sin costo entra al promedio de ese momento y no lo cambia.
    const noCost = await call("rosa", "POST", `${url}/movements`, {
      kind: "entry",
      lines: [{ variantId, quantity: 2, unitCostCents: null }],
    })
    expect(noCost.json.movements[0]).toMatchObject({ unitCostCents: 6500, averageCents: 6500 })
    // Contar solo mueve unidades, al promedio.
    const counted = await call("rosa", "POST", `${url}/movements`, {
      kind: "adjustment",
      reason: "conteo de fin de mes",
      lines: [{ variantId, counted: 5 }],
    })
    expect(counted.json.movements[0]).toMatchObject({
      kind: "adjustment",
      quantity: -1,
      balance: 5,
      unitCostCents: 6500,
    })
    // Ventas no mueve stock ni pone costos, y ve el kardex sin ellos.
    expect(
      (
        await call("lucia", "POST", `${url}/movements`, {
          kind: "entry",
          lines: [{ variantId, quantity: 1, unitCostCents: null }],
        })
      ).status,
    ).toBe(403)
    // Catálogo › Inventario: todos los movimientos, lo que vale lo que hay y la corrección «de → a».
    const own = await call("rosa", "GET", `${base}/movements?productId=${created.json.product.id}`)
    expect(own.json.movements.map((m: { kind: string }) => m.kind)).toEqual([
      "adjustment",
      "entry",
      "cost_correction",
      "entry",
    ])
    expect(own.json.movements[2]).toMatchObject({
      productName: "Alpargata",
      previousAverageCents: 6000,
      averageCents: 6500,
      reason: "escribí mal la compra",
    })
    expect(own.json.valueCents).toBeGreaterThanOrEqual(5 * 6500)
    const corrections = await call("rosa", "GET", `${base}/movements?kind=cost_correction`)
    expect(
      corrections.json.movements.every((m: { kind: string }) => m.kind === "cost_correction"),
    ).toBe(true)
    const forSales = await call(
      "lucia",
      "GET",
      `${base}/movements?productId=${created.json.product.id}`,
    )
    expect(forSales.json.valueCents).toBeNull()
    // Ventas no ve las correcciones de costo (no mueven unidades) ni costos en lo demás.
    expect(forSales.json.movements.map((m: { kind: string }) => m.kind)).toEqual([
      "adjustment",
      "entry",
      "entry",
    ])
    expect(forSales.json.movements[1]).toMatchObject({
      unitCostCents: null,
      averageCents: null,
      previousAverageCents: null,
    })
    // La descarga en CSV: con costos para quien los ve, sin ellos para Ventas.
    const csv = await call(
      "rosa",
      "GET",
      `${base}/movements.csv?productId=${created.json.product.id}`,
    )
    const csvText = await csv.response.text()
    expect(csvText).toContain("Corrección de costo")
    expect(csvText).toContain("Costo promedio")
    expect(csvText).toContain("65.00")
    const salesCsv = await call(
      "lucia",
      "GET",
      `${base}/movements.csv?productId=${created.json.product.id}`,
    )
    const salesText = await salesCsv.response.text()
    expect(salesText).not.toContain("Costo promedio")
    expect(salesText).not.toContain("65.00")
    // El catálogo dice de cuánto a cuánto cuesta cada producto, solo a quien ve costos.
    const list = await call("rosa", "GET", `${base}/catalog`)
    const row = list.json.products.find((p: { name: string }) => p.name === "Alpargata")
    expect(row.cost).toEqual({ fromCents: 6500, toCents: 6500 })
    const listForSales = await call("lucia", "GET", `${base}/catalog`)
    expect(
      listForSales.json.products.find((p: { name: string }) => p.name === "Alpargata").cost,
    ).toBeNull()
  })

  it("precio por cantidad y promociones que no se pisan; lo parecido y lo que combina", async () => {
    const sandalia = await call("rosa", "POST", `${base}/products`, {
      name: "Sandalia",
      listPriceCents: 8900,
    })
    const saved = await call("rosa", "PATCH", `${base}/products/${zapatilla}`, {
      quantityPrices: [{ minQuantity: 2, unitPriceCents: 11000 }],
      promotions: [{ name: "Cyber", percentOff: 15, startsOn: "2026-11-20", endsOn: "2026-11-23" }],
      links: [{ productId: sandalia.json.product.id, kind: "matches" }],
    })
    expect(saved.json.product).toMatchObject({
      quantityPrices: [{ minQuantity: 2, unitPriceCents: 11000 }],
      promotions: [{ name: "Cyber", percentOff: 15, startsOn: "2026-11-20", endsOn: "2026-11-23" }],
      links: [{ name: "Sandalia", kind: "matches" }],
    })
    // Desde la sandalia también se ve.
    const fromSandalia = await call("lucia", "GET", `${base}/products/${sandalia.json.product.id}`)
    expect(fromSandalia.json.product.links).toEqual([
      expect.objectContaining({ productId: zapatilla, kind: "matches" }),
    ])
    const overlap = await call("rosa", "PATCH", `${base}/products/${zapatilla}`, {
      promotions: [
        { name: "Cyber", percentOff: 15, startsOn: "2026-11-20", endsOn: "2026-11-23" },
        { name: "Fin de mes", percentOff: 10, startsOn: "2026-11-23", endsOn: "2026-11-30" },
      ],
    })
    expect(overlap.status).toBe(400)
    expect(
      (
        await call("rosa", "PATCH", `${base}/products/${zapatilla}`, {
          quantityPrices: [{ minQuantity: 2, unitPriceCents: 13000 }],
        })
      ).status,
    ).toBe(400)
  })

  it("un producto que ya movió stock no se borra; uno recién creado, sí", async () => {
    expect((await call("rosa", "DELETE", `${base}/products/${zapatilla}`)).status).toBe(409)
    const nuevo = await call("rosa", "POST", `${base}/products`, {
      name: "Por error",
      listPriceCents: 100,
    })
    expect(
      (await call("lucia", "DELETE", `${base}/products/${nuevo.json.product.id}`)).status,
    ).toBe(403)
    expect((await call("rosa", "DELETE", `${base}/products/${nuevo.json.product.id}`)).status).toBe(
      204,
    )
  })
})

describe("las fotos", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  )
  it("se suben por su contenido (no por lo que dice el nombre) y solo el equipo las ve", async () => {
    const up = await call("rosa", "POST", `${base}/products/${zapatilla}/photos`, undefined, {
      type: "image/png",
      data: png,
    })
    expect(up.status).toBe(201)
    const fake = await call("rosa", "POST", `${base}/products/${zapatilla}/photos`, undefined, {
      type: "image/png",
      data: Buffer.from("<svg onload=alert(1)>"),
    })
    expect(fake.status).toBe(400)
    expect(
      (
        await call("lucia", "POST", `${base}/products/${zapatilla}/photos`, undefined, {
          type: "image/png",
          data: png,
        })
      ).status,
    ).toBe(403)
    // Lo que se ve es su copia para la ficha (ADR 0236), armada en el servidor.
    const seen = await call("lucia", "GET", `${base}/photos/${up.json.photo.id}`)
    expect(seen.status).toBe(200)
    expect(seen.response.headers.get("content-type")).toBe("image/webp")
    expect(seen.response.headers.get("x-content-type-options")).toBe("nosniff")
    const webp = Buffer.from(await seen.response.arrayBuffer())
    expect(webp.subarray(8, 12).toString("ascii")).toBe("WEBP")
    expect((await call("ajena", "GET", `${base}/photos/${up.json.photo.id}`)).status).toBe(404)
    // Una variante la usa; al borrarla, vuelve a la del producto.
    const detail = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    const blanca38 = variantOf(detail, "blanca", "38")
    await call("rosa", "PATCH", `${base}/variants/${blanca38}`, { photoId: up.json.photo.id })
    expect((await call("rosa", "DELETE", `${base}/photos/${up.json.photo.id}`)).status).toBe(204)
    const after = (await call("rosa", "GET", `${base}/products/${zapatilla}`)).json.product
    expect(after.photos).toEqual([])
    expect(after.variants.find((v: { id: string }) => v.id === blanca38).photoId).toBeNull()
  })
})

describe("subir una hoja (decisión 10)", () => {
  const csv = (rows: string[]) =>
    [
      "Producto;Categoría;Opción 1;Valor 1;Opción 2;Valor 2;Código;Precio;Stock;Costo",
      ...rows,
    ].join("\n")
  const sheet = (who: Who, text: string, confirm: boolean) =>
    call(who, "POST", `${base}/catalog/sheet${confirm ? "?confirm=1" : ""}`, undefined, {
      type: "text/csv",
      data: text,
    })

  it("muestra qué se va a crear y cada error con su fila, sin guardar nada", async () => {
    const preview = await sheet(
      "rosa",
      csv([
        "Botín;Botines;Talla;39;;;;219;2;150",
        "Botín;Botines;Talla;40;;;;219;;150",
        "Botín;Botines;Talla;39;;;;219;1;",
        "Sandalia;;;;;;;89;5;",
        "Mocasín;;Color;azul;Talla;38;;149,50;0;",
      ]),
      true,
    )
    expect(preview.json.saved).toBe(false)
    expect(preview.json.errors).toEqual([
      { row: 3, message: expect.stringContaining("stock") },
      { row: 4, message: expect.stringContaining("ya está en otra fila") },
      { row: 5, message: expect.stringContaining("ya está en tu catálogo") },
    ])
    expect(
      (await call("rosa", "GET", `${base}/catalog`)).json.products.map(
        (p: { name: string }) => p.name,
      ),
    ).not.toContain("Botín")
  })

  it("sin errores, crea los productos con sus variantes y el stock entra al kardex", async () => {
    const text = csv([
      "Botín de cuero;Botines;Talla;39;;;BOT-39;219;2;150",
      "Botín de cuero;Botines;Talla;40;;;;219;1;150",
      "Mocasín azul;;Color;azul;Talla;38;;149.50;0;",
      "Mocasín azul;;Color;azul;Talla;39;;159;3;",
    ])
    const preview = await sheet("rosa", text, false)
    expect(preview.json).toMatchObject({
      saved: false,
      errors: [],
      products: [
        { name: "Botín de cuero", variants: 2, stock: 3 },
        { name: "Mocasín azul", variants: 2, stock: 3, fromCents: 14950, toCents: 15900 },
      ],
    })
    expect((await sheet("lucia", text, true)).status).toBe(403)
    const saved = await sheet("mario", text, true)
    expect(saved.json.saved).toBe(true)
    const list = (await call("rosa", "GET", `${base}/catalog`)).json.products
    const botin = list.find((p: { name: string }) => p.name === "Botín de cuero")
    expect(botin).toMatchObject({ variantCount: 2, stock: 3, category: "Botines" })
    const detail = (await call("rosa", "GET", `${base}/products/${botin.id}`)).json.product
    expect(detail.variants.map((v: { sku: string }) => v.sku)).toContain("BOT-39")
    expect(detail.costCents).toBe(15000)
    const kardexOf = await call("rosa", "GET", `${base}/variants/${detail.variants[0].id}/kardex`)
    expect(kardexOf.json.movements).toEqual([
      expect.objectContaining({
        kind: "entry",
        quantity: 2,
        reason: "Inventario inicial",
        actorName: "Mario Huamán",
      }),
    ])
    // La misma hoja otra vez no duplica: los productos ya están.
    expect((await sheet("mario", text, true)).json.saved).toBe(false)
  })

  it("una hoja sin UTF-8 o con un precio fuera de rango se rechaza antes de guardar", async () => {
    const latin = await sheet("rosa", csv(["Zapatilla ni�o;;;;;;;89;1;"]), true)
    expect(latin.json.errors[0].message).toContain("UTF-8")
    const huge = await sheet("rosa", csv(["Carísimo;;;;;;;30000000;1;"]), true)
    expect(huge.json).toMatchObject({ saved: false, errors: [{ row: 2 }] })
  })

  it("la hoja de ejemplo trae las columnas que se leen", async () => {
    const example = await call("rosa", "GET", `${base}/catalog/sample-sheet`)
    const text = await example.response.text()
    expect(text.split("\r\n")[0]).toContain("Producto;Categoría;Opción 1;Valor 1")
  })
})

describe("cada tienda, lo suyo", () => {
  it("quien no es del equipo no ve ni toca el catálogo ni la configuración", async () => {
    for (const path of ["/catalog", "/pagos-y-entregas", `/productos/${zapatilla}`])
      expect((await call("ajena", "GET", `${base}${path}`)).status).toBe(404)
    expect(
      (await call("ajena", "POST", `${base}/products`, { name: "X", listPriceCents: 1 })).status,
    ).toBe(404)
  })
})
