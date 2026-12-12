import { sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  type PgTableExtraConfigValue,
  pgTable,
  pgView,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

/**
 * La base de gestorIA (ADR 0203): otra base en el mismo servidor de PostgreSQL, con sus
 * propios usuarios. Nada aquí apunta a la base de las clínicas: la persona llega por la
 * cuenta única (un token firmado) y se guarda su copia (`account_copy`).
 *
 * Las reglas de cada tienda (RLS) y lo que puede el rol de la aplicación están en la
 * migración de reglas (`drizzle/0001_reglas.sql`); toda tabla nueva nace cerrada a ese rol.
 */

/** Los roles de una tienda (decisión 7 del lienzo B). Qué puede cada uno: `permissions.ts` de la API. */
export const STORE_ROLES = ["owner", "admin", "sales"] as const
export type StoreRole = (typeof STORE_ROLES)[number]

/** El estado de la copia de una cuenta. */
export const ACCOUNT_COPY_STATES = ["active", "blocked", "closed"] as const
export type AccountCopyState = (typeof ACCOUNT_COPY_STATES)[number]

/**
 * Los tipos de tienda de demo que gestorIA sabe armar (los `DEMO_STORE_KINDS` del acuerdo):
 * zapatería, ropa y belleza y cuidado personal.
 */
export const DEMO_STORE_KINDS = ["footwear", "clothing", "beauty"] as const
export type DemoStoreKind = (typeof DEMO_STORE_KINDS)[number]

const inList = (column: string, values: readonly string[]) =>
  sql.raw(`${column} IN (${values.map((value) => `'${value}'`).join(",")})`)

/**
 * La copia de una cuenta (decisión 11 del lienzo A): nombre, correo y foto de quien usa
 * gestorIA. La original es la cuenta; nadie edita esta copia. Se pone al día con cada token
 * que llega, con los avisos firmados de la cuenta y con la revisión diaria. Una cerrada no se
 * borra: la historia de la tienda la sigue nombrando.
 */
export const accountCopy = pgTable(
  "account_copy",
  {
    /** El id de la cuenta (el `sub` del token). */
    userId: text("user_id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    image: text("image"),
    state: text("state").$type<AccountCopyState>().notNull().default("active"),
    /** Cuándo cambió el estado: un token emitido después prueba que la cuenta volvió a abrirse. */
    stateChangedAt: timestamp("state_changed_at", { withTimezone: true }).notNull().defaultNow(),
    /** El último token visto (se anota cada pocos minutos, no en cada pedido). */
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
    /** La última vez que la revisión diaria la comparó con la cuenta. */
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("account_copy_state_check", inList("state", ACCOUNT_COPY_STATES)),
    index("account_copy_email_idx").on(sql`lower(${table.email})`),
    index("account_copy_reviewed_idx").on(table.reviewedAt),
  ],
)

/** Una franja de entrega: de `start` a `end`, en minutos desde las 00:00 de la tienda. */
export interface DeliverySlot {
  start: number
  end: number
}

/** Lo más que una tienda configura: tres o cuatro es lo de una tienda real (tablero 6). */
export const MAX_DELIVERY_SLOTS = 8

/**
 * Quién paga el viaje cuando la clienta no estuvo: la primera vez la tienda y el siguiente ella,
 * siempre ella, o siempre la tienda.
 */
export const FAILED_TRIPS = ["first_store", "customer", "store"] as const
export type FailedTrip = (typeof FAILED_TRIPS)[number]

/**
 * Cómo paga sus impuestos una tienda de Perú (lienzo «Datos de la tienda», tablero 5): todavía sin
 * RUC, o uno de los cuatro regímenes de SUNAT. Cuáles separan el IGV lo dice la aplicación
 * (`apps/api/src/store-rules.ts`). Nulo: no lo ha dicho.
 */
export const TAX_REGIMES = ["no_ruc", "rus", "rer", "rmt", "general"] as const
export type TaxRegime = (typeof TAX_REGIMES)[number]

/**
 * Las pasarelas que se pueden conectar (adaptadores intercambiables). Mercado Pago crea su link;
 * Culqi, Izipay y Niubiz cobran con su ventana dentro de la página del pedido.
 */
export const PAYMENT_LINK_PROVIDERS = ["mercadopago", "culqi", "izipay", "niubiz"] as const
export type PaymentLinkProvider = (typeof PAYMENT_LINK_PROVIDERS)[number]

/**
 * Las formas de pago que una pasarela puede ofrecer en su ventana; la tienda enciende las que su
 * cuenta tiene (`store_payment_link.methods`). Culqi: tarjeta y Yape se cobran con su código; las
 * billeteras (QR: Yape, Plin…), la banca móvil, los agentes y las cuotas (Cuotéalo), con una orden.
 */
export const GATEWAY_METHODS = [
  "card",
  "yape",
  "wallet",
  "mobile_banking",
  "agent",
  "installments",
  // Izipay: Plin (su «PAGO_PUSH») y Apple Pay.
  "plin",
  "apple_pay",
] as const
export type GatewayMethod = (typeof GATEWAY_METHODS)[number]

/**
 * Una tienda (decisión 8: una persona puede tener o atender varias y elige al entrar). Vende
 * en una sola moneda (ISO 4217): la elige al crearla y la cambia solo mientras no tenga ventas.
 */
export const store = pgTable(
  "store",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    currency: text("currency").notNull(),
    /**
     * El país de la tienda (ISO 3166-1 alfa-2): la administración cobra con su impuesto (ADR
     * 0211). Nulo en las tiendas de antes o si no lo eligió.
     */
    country: text("country"),
    /**
     * La hora de la tienda: su zona horaria de la base de datos de zonas horarias de IANA
     * («America/Lima»). Con ella se cuenta qué es «hoy», «mañana», los periodos de Reportes y las
     * promociones (ADR 0222). La aplicación comprueba que exista; aquí, solo su forma.
     */
    timeZone: text("time_zone").notNull().default("America/Lima"),
    /**
     * «Tu marca» (lienzo «gestorIA como odentIA», tablero 10): el nombre que ve el cliente, si no
     * es el de la tienda, y el color de marca (seis cifras hexadecimales en minúsculas; de él se
     * calcula todo lo demás al mostrarlo, ADR 0162). Nulos: el nombre de la tienda y el color de
     * gestorIA. El logo y la portada van en `store_image`; el nombre del link, en `store_link`.
     */
    publicName: text("public_name"),
    brandColor: text("brand_color"),
    /**
     * Las franjas de entrega (Despachos, tablero 6): opcionales, hasta `MAX_DELIVERY_SLOTS`, cada
     * una con su hora de inicio y de fin en minutos desde las 00:00 de la tienda («9–13 h» es
     * 540–780). Un pedido sin franja sale igual. El pedido copia la suya: cambiarlas no lo toca.
     */
    deliverySlots: jsonb("delivery_slots").$type<DeliverySlot[]>().notNull().default([]),
    /**
     * Entregas (lienzo «gestorIA · Configuración, de nuevo», tablero 7): el distrito desde el que
     * salen los pedidos, por su código UBIGEO del INEI (seis cifras), y quién paga el viaje que
     * no se pudo entregar (decisión 6: la primera vez lo asume la tienda; el siguiente, la clienta).
     */
    shipFrom: text("ship_from"),
    failedTrip: text("failed_trip").$type<FailedTrip>().notNull().default("first_store"),
    /**
     * Los impuestos (solo Perú): el régimen, el RUC (11 cifras; 10 persona natural, 20 empresa; su
     * dígito de control lo revisa la aplicación), la razón social y la dirección fiscal. Todo
     * opcional: nunca frena una venta. Con un régimen de SUNAT va su RUC; Nuevo RUS es solo de
     * personas naturales.
     */
    taxRegime: text("tax_regime").$type<TaxRegime>(),
    taxId: text("tax_id"),
    legalName: text("legal_name"),
    fiscalAddress: text("fiscal_address"),
    /**
     * «Doy factura» (lienzo de pasarelas, tablero 14; decisión 41): apagado al empezar. Solo con RUC
     * y en un régimen que factura (RER, MYPE Tributario o General); en Nuevo RUS o sin RUC no se
     * enciende, y si la tienda pasa a uno de ellos se apaga en el mismo cambio.
     */
    issuesInvoices: boolean("issues_invoices").notNull().default(false),
    /**
     * Cómo encuentran a la tienda (opcional): el WhatsApp de ventas en E.164, el correo y el usuario
     * de cada red, sin «@» ni dirección web.
     */
    contactWhatsapp: text("contact_whatsapp"),
    contactEmail: text("contact_email"),
    socialInstagram: text("social_instagram"),
    socialTiktok: text("social_tiktok"),
    socialFacebook: text("social_facebook"),
    /** Las letras del número de pedido («CR»), de 2 a 4. Nulas: el número va solo. */
    orderPrefix: text("order_prefix"),
    /**
     * Cuántas horas separa un pedido por pagar lo que lleva, de 1 a 72. Vale para los que se anotan
     * desde que se cambia: cada pedido guarda su hora (`sale_order.held_until`).
     */
    holdHours: smallint("hold_hours").notNull().default(24),
    /**
     * El punto de despacho (lienzo «Entregas con un mapa real», decisión 4): latitud y longitud
     * (WGS 84, seis decimales: unos 10 cm), las dos o ninguna. Con él gestorIA propone las zonas
     * por cercanía y mide los anillos de km; `ship_from` es el distrito de ese punto. Las tiendas
     * de antes no lo tienen: se ve en la plaza de su distrito, «por confirmar».
     */
    shipFromLat: numeric("ship_from_lat", { precision: 8, scale: 6, mode: "number" }),
    shipFromLng: numeric("ship_from_lng", { precision: 9, scale: 6, mode: "number" }),
    /**
     * La pasarela con que cobra el link (lienzo de pasarelas, tableros 03 y 07): una de las
     * conectadas (`store_payment_link`), una a la vez. Nula sin ninguna conectada. Al desconectarla,
     * la base la deja nula y la API elige otra conectada que cobre de verdad. La clave foránea
     * (`store_payment_provider_fkey`, ON DELETE SET NULL de esta sola columna) y el disparador de
     * «la primera se usa sola» están en la migración 0124: Drizzle no sabe escribirlos.
     */
    paymentProvider: text("payment_provider").$type<PaymentLinkProvider>(),
    /**
     * Una tienda de demo (ADR 0254): la arma la administración por el acuerdo (`demo.build`) con
     * su tipo, para presentar gestorIA. Nula en una tienda de verdad. Solo una de demo se puede
     * borrar entera (`demo.delete`); la aplicación nunca la escribe.
     */
    demoKind: text("demo_kind").$type<DemoStoreKind>(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("store_name_check", sql`char_length(btrim(${table.name})) between 1 and 80`),
    check("store_currency_check", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check("store_country_check", sql`${table.country} is null or ${table.country} ~ '^[A-Z]{2}$'`),
    check(
      "store_public_name_check",
      sql`${table.publicName} is null or char_length(btrim(${table.publicName})) between 1 and 80`,
    ),
    check(
      "store_brand_color_check",
      sql`${table.brandColor} is null or ${table.brandColor} ~ '^#[0-9a-f]{6}$'`,
    ),
    check(
      "store_delivery_slots_check",
      sql`jsonb_typeof(${table.deliverySlots}) = 'array' and jsonb_array_length(${table.deliverySlots}) <= ${sql.raw(String(MAX_DELIVERY_SLOTS))}`,
    ),
    check(
      "store_ship_from_check",
      sql`${table.shipFrom} is null or ${table.shipFrom} ~ '^[0-9]{6}$'`,
    ),
    check("store_failed_trip_check", inList("failed_trip", FAILED_TRIPS)),
    check("store_payment_provider_check", inList("payment_provider", PAYMENT_LINK_PROVIDERS)),
    check("store_tax_regime_check", inList("tax_regime", TAX_REGIMES)),
    check(
      "store_tax_id_check",
      sql`${table.taxId} is null or ${table.taxId} ~ '^(10|20)[0-9]{9}$'`,
    ),
    check(
      "store_tax_regime_id_check",
      sql`(${table.taxId} is not null) = coalesce(${table.taxRegime} <> 'no_ruc', false)`,
    ),
    check(
      "store_tax_rus_check",
      sql`${table.taxRegime} is distinct from 'rus' or ${table.taxId} like '10%'`,
    ),
    check(
      "store_issues_invoices_check",
      sql`not ${table.issuesInvoices} or (${table.taxId} is not null and ${table.taxRegime} in ('rer', 'rmt', 'general'))`,
    ),
    check(
      "store_legal_check",
      sql`(${table.taxId} is not null or (${table.legalName} is null and ${table.fiscalAddress} is null)) and (${table.legalName} is null or char_length(btrim(${table.legalName})) between 1 and 160) and (${table.fiscalAddress} is null or char_length(btrim(${table.fiscalAddress})) between 1 and 250)`,
    ),
    check(
      "store_contact_whatsapp_check",
      sql`${table.contactWhatsapp} is null or ${table.contactWhatsapp} ~ '^[+][1-9][0-9]{6,14}$'`,
    ),
    check(
      "store_contact_email_check",
      sql`${table.contactEmail} is null or (char_length(${table.contactEmail}) <= 254 and ${table.contactEmail} ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$')`,
    ),
    check(
      "store_social_check",
      sql`coalesce(${table.socialInstagram}, 'a') ~ '^[A-Za-z0-9._-]{1,60}$' and coalesce(${table.socialTiktok}, 'a') ~ '^[A-Za-z0-9._-]{1,60}$' and coalesce(${table.socialFacebook}, 'a') ~ '^[A-Za-z0-9._-]{1,60}$'`,
    ),
    check(
      "store_order_prefix_check",
      sql`${table.orderPrefix} is null or ${table.orderPrefix} ~ '^[A-Z]{2,4}$'`,
    ),
    check("store_hold_hours_check", sql`${table.holdHours} between 1 and 72`),
    check("store_demo_kind_check", inList("demo_kind", DEMO_STORE_KINDS)),
    check(
      "store_ship_from_point_check",
      sql`(${table.shipFromLat} is null) = (${table.shipFromLng} is null) and (${table.shipFromLat} is null or (${table.shipFromLat} between -90 and 90 and ${table.shipFromLng} between -180 and 180))`,
    ),
    check(
      "store_time_zone_check",
      sql`char_length(${table.timeZone}) <= 64 and ${table.timeZone} ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){0,2}$'`,
    ),
    foreignKey({
      name: "store_created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [accountCopy.userId],
    }),
  ],
)

/** Quién es parte del equipo de una tienda y con qué rol. Quién lo sumó queda anotado. */
export const storeMember = pgTable(
  "store_member",
  {
    storeId: uuid("store_id").notNull(),
    userId: text("user_id").notNull(),
    role: text("role").$type<StoreRole>().notNull(),
    /** Quién lo sumó: nulo en quien creó la tienda. */
    addedBy: text("added_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "store_member_pkey", columns: [table.storeId, table.userId] }),
    check("store_member_role_check", inList("role", STORE_ROLES)),
    foreignKey({
      name: "store_member_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "store_member_user_id_fkey",
      columns: [table.userId],
      foreignColumns: [accountCopy.userId],
    }),
    foreignKey({
      name: "store_member_added_by_fkey",
      columns: [table.addedBy],
      foreignColumns: [accountCopy.userId],
    }),
    index("store_member_user_idx").on(table.userId),
  ],
)

/**
 * Una invitación al equipo, para un correo. Se acepta entrando con la cuenta de ese correo
 * (verificado por la cuenta); el enlace no basta. Una sola pendiente por correo y tienda.
 *
 * El nombre y el celular son para escribirle por WhatsApp desde el celular de quien invita
 * (lienzo «gestorIA · Configuración, de nuevo», tablero 9): lo envía la persona, así que
 * `shared_at` dice solo que se abrió el WhatsApp con el mensaje («enviada por ti»), nunca que
 * llegó. La invitación no cambia lo que dice: se anula y se hace otra.
 */
export const storeInvitation = pgTable(
  "store_invitation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** En minúsculas. */
    email: text("email").notNull(),
    role: text("role").$type<StoreRole>().notNull(),
    invitedBy: text("invited_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: text("accepted_by"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: text("revoked_by"),
    /** Cómo la llama quien invita, hasta que entra con su cuenta. */
    name: text("name"),
    /** Su celular en E.164, para escribirle por WhatsApp. */
    phone: text("phone"),
    /** La última vez que se abrió el WhatsApp con la invitación, y quién. */
    sharedAt: timestamp("shared_at", { withTimezone: true }),
    sharedBy: text("shared_by"),
  },
  (table) => [
    check("store_invitation_role_check", inList("role", STORE_ROLES)),
    check(
      "store_invitation_contact_check",
      sql`(${table.name} is null or char_length(btrim(${table.name})) between 1 and 80) and (${table.phone} is null or ${table.phone} ~ '^[+][1-9][0-9]{6,14}$') and ((${table.sharedAt} is null) = (${table.sharedBy} is null))`,
    ),
    check(
      "store_invitation_email_check",
      sql`${table.email} = lower(${table.email}) and position('@' in ${table.email}) > 1`,
    ),
    check(
      "store_invitation_closed_check",
      sql`(${table.acceptedAt} is null or ${table.acceptedBy} is not null) and (${table.revokedAt} is null or ${table.revokedBy} is not null) and (${table.acceptedAt} is null or ${table.revokedAt} is null)`,
    ),
    foreignKey({
      name: "store_invitation_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "store_invitation_invited_by_fkey",
      columns: [table.invitedBy],
      foreignColumns: [accountCopy.userId],
    }),
    uniqueIndex("store_invitation_pending_idx")
      .on(table.storeId, table.email)
      .where(sql`accepted_at is null and revoked_at is null`),
    index("store_invitation_email_idx").on(table.email),
  ],
)

/** Lo que se anota de cada tienda: quién hizo qué en su equipo (crear, invitar, cambiar un rol). */
export const STORE_EVENT_ACTIONS = [
  "store.created",
  "invitation.created",
  "invitation.canceled",
  "invitation.accepted",
  // Se abrió el WhatsApp con la invitación: lo envía la persona (tablero 9).
  "invitation.sent",
  "team.role",
  "team.removed",
  "account.closed",
  "settings.payment",
  "settings.delivery",
  "catalog.product",
  "catalog.sheet",
  "settings.sofi",
  // Lo que pidió la administración (ADR 0214) y la entrada de soporte.
  "support.requested",
  "support.accepted",
  "support.rejected",
  "support.removed",
  "support.entered",
  // Soporte terminó su mirada con «Salir» (ADR 0219).
  "support.left",
  // Los datos de la tienda: su nombre, su país y su hora (ADR 0222).
  "settings.store",
  // «Tu marca»: el nombre que ve el cliente, el color, el logo, la portada y el nombre del link.
  "settings.brand",
  // La plantilla de un rubro que ajustó la tienda (lienzo «La ficha del producto», decisión 1).
  "catalog.template",
  // «Cargar muchos»: lo que pasó al catálogo con «Crear» (ADR 0236).
  "catalog.bulk_load",
  // Los repartidores de la tienda y su pago por entrega (tablero 9).
  "courier.added",
  "courier.changed",
  "courier.removed",
  // gestorIA Reparto: a quién agregó la tienda con su QR y quién dejó la tienda desde su app
  // («courier.invited» queda por la historia de las invitaciones por link).
  "courier.invited",
  "courier.joined",
  "courier.left",
  // El WhatsApp de la tienda: se conectó o se desconectó su número (B2).
  "settings.whatsapp",
  "conversation.customer_linked",
  "conversation.customer_unlinked",
  // Una promoción que se alargó (también una relámpago): quién y cuándo.
  "promotion.extended",
] as const
export type StoreEventAction = (typeof STORE_EVENT_ACTIONS)[number]

export const storeEvent = pgTable(
  "store_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** Quién lo hizo; nulo si fue la cuenta (un aviso de cierre). */
    actorUserId: text("actor_user_id"),
    action: text("action").$type<StoreEventAction>().notNull(),
    /** A quién o a qué: la cuenta, el correo invitado. */
    subject: text("subject"),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("store_event_action_check", inList("action", STORE_EVENT_ACTIONS)),
    foreignKey({
      name: "store_event_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("store_event_store_idx").on(table.storeId, table.createdAt),
  ],
)

/**
 * Los avisos de la cuenta ya recibidos, por su `webhook-id` (Standard Webhooks): la cuenta
 * reintenta, y un repetido no vuelve a aplicarse.
 */
export const accountEventReceipt = pgTable("account_event_receipt", {
  webhookId: text("webhook_id").primaryKey(),
  type: text("type").notNull(),
  userId: text("user_id").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
})

/*
 * La configuración de la tienda (paso B3 del lienzo B, tableros 6, 7 y 14): con qué le pagan,
 * cómo entrega y qué vende. Todo importe va en la unidad menor de la moneda de la tienda
 * (ISO 4217: céntimos en PEN, pesos enteros en CLP), como `price_cents` de odentIA.
 */

/**
 * Los tipos de medio de pago, de la lista UN/CEFACT 4461 (la misma de odentIA): 68 billetera
 * o pago en línea (Yape, Plin, un link de pago), 30 transferencia, 48 tarjeta, 10 efectivo y
 * 1 otro. El cheque (20) no se ofrece: no se usa para vender con envío.
 */
export const PAYMENT_TYPE_CODES = ["68", "30", "48", "10", "1"] as const
export type PaymentTypeCode = (typeof PAYMENT_TYPE_CODES)[number]

/**
 * Cómo se confirma que pagó, en el orden en que cobrará Sofi (tablero 14): primero el link de
 * pago (se confirma solo, con el proveedor que se conecta en B4), después la captura que
 * confirma una persona, y al final el pago al recibir, si la forma de entrega lo acepta.
 * UN/CEFACT 4461 dice con qué se paga, no cómo se confirma: por eso va aparte.
 */
export const PAYMENT_COLLECTIONS = ["link", "proof", "on_delivery"] as const
export type PaymentCollection = (typeof PAYMENT_COLLECTIONS)[number]

/**
 * Qué forma de cobro es, por su tipo y sin atarse a un país (lienzo «gestorIA · Cobros sin país»):
 * la billetera con el nombre que escribe la tienda («Yape», «Nequi»…), su celular o su alias, su
 * titular y su QR; la transferencia con su banco escrito, su cuenta y su código interbancario; el
 * efectivo y el POS al recibir; el link (la pasarela) y «otro», con texto libre. El tipo de
 * UN/CEFACT 4461 (`type_code`) sigue diciendo con qué se paga: cada forma lleva el suyo fijo, menos
 * «otro».
 *
 * «yape» y «plin» eran los de antes: la 0145 los pasó a «wallet» con su nombre y la 0146 los quitó.
 */
export const PAYMENT_KINDS = ["wallet", "transfer", "cash", "pos", "link", "other"] as const
export type PaymentKind = (typeof PAYMENT_KINDS)[number]

export const storePaymentMethod = pgTable(
  "store_payment_method",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** Como lo dirá Sofi al cliente («Yape», «Transferencia BCP»). */
    name: text("name").notNull(),
    typeCode: text("type_code").$type<PaymentTypeCode>().notNull(),
    collection: text("collection").$type<PaymentCollection>().notNull(),
    kind: text("kind").$type<PaymentKind>().notNull().default("other"),
    /**
     * Lo que Sofi le envía al cliente para pagar: el número, la cuenta, a nombre de quién. En Yape,
     * Plin y la transferencia lo arma el servidor con sus datos; en lo demás, lo escribe la tienda.
     */
    details: text("details").notNull().default(""),
    /** El celular de la billetera, en E.164 (`+51987654321`), del país que sea. */
    phone: text("phone"),
    /** El alias de la billetera, para las que cobran con uno y no con el celular. */
    alias: text("alias"),
    /** A nombre de quién está: la clienta lo compara antes de pagar. */
    holder: text("holder"),
    /** El banco de la transferencia, como lo escribe la tienda («BCP», «Caja Cusco»). */
    bankName: text("bank_name"),
    /**
     * El código de entidad del Perú (los tres primeros números del CCI) de la lista de antes. Ya no
     * se escribe ni se lee: `bank_name` lo reemplaza. La columna se borra en otra entrega, cuando la
     * imagen que todavía la nombra (#831 y la de la 0146) ya no esté en producción.
     */
    bankCode: text("bank_code"),
    accountNumber: text("account_number"),
    /**
     * El código interbancario, solo letras y números. En una tienda de Perú es el CCI: 20 números
     * con sus dígitos de control revisados (`apps/api/src/cci.ts`); en otro país se guarda como lo
     * escriben.
     */
    cci: text("cci"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_payment_method_name_check",
      sql`char_length(btrim(${table.name})) between 1 and 80`,
    ),
    check("store_payment_method_type_check", inList("type_code", PAYMENT_TYPE_CODES)),
    check("store_payment_method_collection_check", inList("collection", PAYMENT_COLLECTIONS)),
    // El efectivo solo se cobra al recibir.
    check(
      "store_payment_method_cash_check",
      sql`${table.typeCode} <> '10' or ${table.collection} = 'on_delivery'`,
    ),
    check("store_payment_method_details_check", sql`char_length(${table.details}) <= 500`),
    check("store_payment_method_kind_check", inList("kind", PAYMENT_KINDS)),
    // Cada forma con su tipo de 4461 y su manera de confirmarse; «otro» elige los suyos.
    check(
      "store_payment_method_kind_type_check",
      sql`case ${table.kind}
        when 'wallet' then ${table.typeCode} = '68' and ${table.collection} = 'proof'
        when 'transfer' then ${table.typeCode} = '30' and ${table.collection} = 'proof'
        when 'cash' then ${table.typeCode} = '10' and ${table.collection} = 'on_delivery'
        when 'pos' then ${table.typeCode} = '48' and ${table.collection} = 'on_delivery'
        when 'link' then ${table.collection} = 'link'
        else ${table.collection} <> 'link' end`,
    ),
    // La billetera, con su celular o su alias y su titular; la transferencia, con su banco escrito,
    // cuenta y titular.
    check(
      "store_payment_method_kind_data_check",
      sql`(${table.kind} <> 'wallet' or ((${table.phone} is not null or ${table.alias} is not null) and ${table.holder} is not null))
        and (${table.kind} <> 'transfer' or (${table.bankName} is not null and ${table.accountNumber} is not null and ${table.holder} is not null))`,
    ),
    check("store_payment_method_phone_check", sql`${table.phone} ~ '^[+][1-9][0-9]{7,14}$'`),
    check(
      "store_payment_method_holder_check",
      sql`char_length(btrim(${table.holder})) between 1 and 80`,
    ),
    check("store_payment_method_bank_check", sql`${table.bankCode} ~ '^[0-9]{3}$'`),
    check(
      "store_payment_method_bank_name_check",
      sql`char_length(btrim(${table.bankName})) between 1 and 80`,
    ),
    check(
      "store_payment_method_alias_check",
      sql`char_length(btrim(${table.alias})) between 1 and 80`,
    ),
    // Letras y números: una cuenta de otro país puede llevarlas (un IBAN, por ejemplo).
    check(
      "store_payment_method_account_check",
      sql`${table.accountNumber} ~ '^[0-9A-Za-z][0-9A-Za-z -]{3,32}[0-9A-Za-z]$'`,
    ),
    // Hasta 34, lo más largo de un código interbancario (el IBAN, ISO 13616).
    check("store_payment_method_cci_check", sql`${table.cci} ~ '^[0-9A-Z]{5,34}$'`),
    unique("store_payment_method_store_id_key").on(table.storeId, table.id),
    foreignKey({
      name: "store_payment_method_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("store_payment_method_store_idx").on(table.storeId),
  ],
)

/**
 * Las formas de entrega, de la lista `DeliveryMethod` de Schema.org (decisión 1): reparto
 * propio, recojo en tienda, agencia o courier, correo y casillero o punto de recojo.
 */
export const DELIVERY_TYPES = [
  "DeliveryModeOwnFleet",
  "OnSitePickup",
  "ParcelService",
  "DeliveryModeMail",
  "LockerDelivery",
] as const
export type DeliveryType = (typeof DELIVERY_TYPES)[number]

/** Cuánto cuesta el envío: gratis, un precio fijo, por zona o se acuerda en el chat. */
export const DELIVERY_COSTS = ["free", "fixed", "by_zone", "negotiated"] as const
export type DeliveryCost = (typeof DELIVERY_COSTS)[number]

/** Cuándo llega lo de una zona: hoy si pide antes de la hora de corte, al día siguiente o en días fijos. */
export const ZONE_LEADS = ["today", "tomorrow", "days"] as const
export type ZoneLead = (typeof ZONE_LEADS)[number]

/**
 * Una zona de reparto (tablero 7): sus distritos por su código UBIGEO del INEI (un distrito está
 * en una sola zona por tienda), su precio, cuándo llega (con la hora de corte en la zona horaria
 * de la tienda, en minutos desde las 00:00), los días fijos (ISO 8601: 1 lunes … 7 domingo), sus
 * franjas (de las de la tienda), si acepta pago al recibir y si le alcanza el envío gratis.
 */
export interface DeliveryZone {
  name: string
  priceCents: number
  districts: string[]
  lead: ZoneLead
  cutoff: number | null
  weekdays: number[]
  slots: DeliverySlot[]
  payOnDelivery: boolean
  freeShipping: boolean
  /**
   * Por distancia (lienzo «Entregas con un mapa real», decisión 7): donde no hay distritos que usar,
   * la zona es un anillo de hasta tantos km del punto de despacho, en línea recta, y no lleva
   * distritos. Nulo o ausente: la zona es la de sus distritos.
   */
  maxKm?: number | null
}

/** El horario del recojo: días (ISO 8601) y de qué hora a qué hora, en minutos desde las 00:00. */
export interface OpeningHours {
  days: number[]
  opens: number
  closes: number
}

/** En cuánto está listo para recoger. */
export const READY_IN = ["1h", "2h", "next_day"] as const
export type ReadyIn = (typeof READY_IN)[number]

/** El flete de la agencia: lo paga la clienta al recoger, o la tienda lo cobra antes. */
export const FREIGHTS = ["on_pickup", "upfront"] as const
export type Freight = (typeof FREIGHTS)[number]

export const storeDeliveryMethod = pgTable(
  "store_delivery_method",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    name: text("name").notNull(),
    type: text("type").$type<DeliveryType>().notNull(),
    /** Lo que ayuda a elegirla: la dirección del recojo, «Shalom u Olva, a elección». */
    details: text("details").notNull().default(""),
    cost: text("cost").$type<DeliveryCost>().notNull(),
    /** Con costo fijo. */
    priceCents: integer("price_cents"),
    /** Con costo por zona: cada zona con su precio. */
    zones: jsonb("zones").$type<DeliveryZone[]>().notNull().default([]),
    /** «Cuándo llega», como lo dirá Sofi: «Al día siguiente», «De 2 a 4 días». */
    eta: text("eta").notNull().default(""),
    acceptsPayOnDelivery: boolean("accepts_pay_on_delivery").notNull().default(false),
    /**
     * Lo que Sofi puede negociar del envío (tablero 14): rebajarlo hasta este monto (nulo, no
     * se rebaja; igual o más que el costo, puede regalarlo) y gratis desde un monto de compra.
     */
    maxDiscountCents: integer("max_discount_cents"),
    freeFromCents: integer("free_from_cents"),
    /** Recojo en tienda: su horario y en cuánto está listo. */
    openingHours: jsonb("opening_hours").$type<OpeningHours[]>().notNull().default([]),
    readyIn: text("ready_in").$type<ReadyIn>(),
    /** Por agencia: con cuáles («Shalom», «Olva Courier») y quién paga el flete. */
    agencies: jsonb("agencies").$type<string[]>().notNull().default([]),
    freight: text("freight").$type<Freight>(),
    freightCents: integer("freight_cents"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_delivery_method_name_check",
      sql`char_length(btrim(${table.name})) between 1 and 80`,
    ),
    check("store_delivery_method_type_check", inList("type", DELIVERY_TYPES)),
    check("store_delivery_method_cost_check", inList("cost", DELIVERY_COSTS)),
    check(
      "store_delivery_method_price_check",
      sql`(${table.cost} = 'fixed') = (${table.priceCents} is not null) and (${table.priceCents} is null or ${table.priceCents} >= 0)`,
    ),
    check(
      "store_delivery_method_zones_check",
      sql`jsonb_typeof(${table.zones}) = 'array' and ((${table.cost} = 'by_zone') = (jsonb_array_length(${table.zones}) > 0))`,
    ),
    // Lo negociable es de un envío que cuesta: fijo o por zona.
    check(
      "store_delivery_method_deal_check",
      sql`(${table.maxDiscountCents} is null and ${table.freeFromCents} is null) or ${table.cost} in ('fixed','by_zone')`,
    ),
    check(
      "store_delivery_method_deal_amounts_check",
      sql`(${table.maxDiscountCents} is null or ${table.maxDiscountCents} > 0) and (${table.freeFromCents} is null or ${table.freeFromCents} > 0)`,
    ),
    check(
      "store_delivery_method_pickup_check",
      sql`jsonb_typeof(${table.openingHours}) = 'array' and jsonb_array_length(${table.openingHours}) <= 7 and (${table.readyIn} is null or ${inList("ready_in", READY_IN)})`,
    ),
    // El flete cobrado antes lleva su monto; si no, no hay monto.
    check(
      "store_delivery_method_agency_check",
      sql`jsonb_typeof(${table.agencies}) = 'array' and jsonb_array_length(${table.agencies}) <= 10 and (${table.freight} is null or ${inList("freight", FREIGHTS)}) and ((${table.freight} = 'upfront') = (${table.freightCents} is not null)) and (${table.freightCents} is null or ${table.freightCents} > 0)`,
    ),
    check(
      "store_delivery_method_texts_check",
      sql`char_length(${table.details}) <= 300 and char_length(${table.eta}) <= 120`,
    ),
    foreignKey({
      name: "store_delivery_method_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("store_delivery_method_store_idx").on(table.storeId),
  ],
)

/** Una opción de un producto (Schema.org `variesBy`): «Color» con «blanca» y «negra». */
export interface ProductOption {
  name: string
  values: string[]
}

/** Hasta tres opciones por producto, como el catálogo de Meta (talla, color, material). */
export const MAX_PRODUCT_OPTIONS = 3

/**
 * Los rubros de la ficha del producto (lienzo «La ficha del producto», tablero 10; decisión 1):
 * cada uno con su plantilla fija en `apps/api/src/industries.ts`, que cada tienda ajusta en
 * `store_template_field`.
 */
export const PRODUCT_INDUSTRIES = [
  "footwear",
  "clothing",
  "cosmetics",
  "technology",
  "home",
  // Los que quedaron para después del lienzo «La ficha que vende» (accesorios, comida, bebés y
  // mascotas): lo que no encaja en ninguno lo cubre el tipo nuevo que propone la IA.
  "accessories",
  "food",
  "baby",
  "pets",
] as const
export type ProductIndustry = (typeof PRODUCT_INDUSTRIES)[number]
/**
 * Un tipo que creó la tienda («Velas»; lienzo «La ficha del producto y la vitrina», decisión 1):
 * su clave empieza con `own_` y su nombre está en `store_product_type`. Sus preguntas son todas
 * de la tienda (`store_template_field`).
 */
export type OwnIndustry = `own_${string}`
export type IndustryKey = ProductIndustry | OwnIndustry
export const OWN_INDUSTRY_KEY = /^own_[a-z0-9_]{1,36}$/
export const isOwnIndustry = (key: string): key is OwnIndustry => OWN_INDUSTRY_KEY.test(key)
/** Un tipo fijo o uno de la tienda, en un check de la base. */
const industryCheck = (column: string) =>
  sql.raw(
    `(${column} in (${PRODUCT_INDUSTRIES.map((r) => `'${r}'`).join(",")}) or ${column} ~ '${OWN_INDUSTRY_KEY.source}')`,
  )

/**
 * Lo que la tienda dice del producto (decisión 8). «Disponible» y «agotado» no se guardan: salen
 * del stock. Por encargo lleva en cuántos días; con cupo, cuántos por día; preventa, cuándo llega.
 * En liquidación el mínimo es el precio: no se negocia. «Ya no se vende» no entra a un pedido.
 */
export const PRODUCT_STATUSES = [
  "made_to_order",
  "limited_capacity",
  "presale",
  "clearance",
  "discontinued",
] as const
export type ProductStatus = (typeof PRODUCT_STATUSES)[number]

/**
 * El valor de un dato del rubro: una opción o un texto (`string`), un número (en la unidad de la
 * plantilla), uno por cada talla (`{ "38": 24 }`), una tabla por talla (`{ "M": [50, 68] }`, en
 * el orden de sus columnas), una fecha ISO 8601 (`2028-06` o `2028-06-15`) o «No aplica».
 */
export type IndustryValue =
  | string
  | number
  | Record<string, number>
  | Record<string, (number | null)[]>
  | { noAplica: true }

/** Lo más que una ficha guarda de palabras con que la buscan. */
export const MAX_PRODUCT_KEYWORDS = 30
/** La frase de venta: una línea, como mucho (lienzo «La ficha que vende», D1). */
export const MAX_TAGLINE = 140
/** Lo más largo que puede ser lo que la tienda le cuenta a la IA («¿Algo que la IA deba saber?»). */
export const MAX_AI_NOTE = 500
/** «Ideal para»: cuántas ocasiones y cuánto cada una (D9). */
export const MAX_OCCASIONS = 8
export const MAX_OCCASION = 30

/**
 * Un producto: agrupa sus variantes (Schema.org `ProductGroup`). Tiene su precio de lista y,
 * si se negocia, su precio mínimo de venta (tablero 14): sin mínimo, no se negocia.
 */
export const product = pgTable(
  "product",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    name: text("name").notNull(),
    category: text("category"),
    /** «Lo que Sofi puede contar»: el texto libre de la ficha (material, horma, cuidados). */
    description: text("description").notNull().default(""),
    listPriceCents: integer("list_price_cents").notNull(),
    minPriceCents: integer("min_price_cents"),
    /**
     * El costo escrito a mano, de antes del kardex con costo: ya no se lee ni se escribe (el costo
     * sale solo del kardex, `product_variant.cost_cents`). Se borra en una entrega aparte.
     */
    costCents: integer("cost_cents"),
    costSetAt: timestamp("cost_set_at", { withTimezone: true }),
    costSetBy: text("cost_set_by"),
    /**
     * La garantía del producto: la de la tienda (`store`), una propia (`custom`, con su plazo en
     * ISO 8601 como `durationOfWarranty` de Schema.org, p. ej. `P18M`) o ninguna (`none`).
     */
    warranty: text("warranty").$type<"store" | "custom" | "none">().notNull().default("store"),
    warrantyDuration: text("warranty_duration"),
    warrantyCovers: text("warranty_covers"),
    options: jsonb("options").$type<ProductOption[]>().notNull().default([]),
    /**
     * Cuál de sus opciones es el color (o el tono, o el acabado): su índice en `options`. Los
     * colores existen por los valores de esa opción, en su orden; `product_color` guarda solo
     * cómo se ven (hex) y su foto. Nulo: el producto no tiene color.
     */
    colorOption: smallint("color_option"),
    /** El rubro de su plantilla; nulo: sin datos del rubro. */
    legacyIndustry: text("rubro").$type<IndustryKey>(),
    industry: text("industry").$type<IndustryKey>(),
    /** Los datos del rubro, por la clave de cada dato de la plantilla (`IndustryValue`). */
    legacyIndustryData: jsonb("rubro_data")
      .$type<Record<string, IndustryValue>>()
      .notNull()
      .default({}),
    industryData: jsonb("industry_data")
      .$type<Record<string, IndustryValue>>()
      .notNull()
      .default({}),
    /** El código del producto («ZAP-LONA»), único en la tienda; cada variante tiene el suyo (SKU). */
    code: text("code"),
    status: text("status").$type<ProductStatus>(),
    /** Por encargo: en cuántos días se consigue. */
    statusDays: smallint("status_days"),
    /** Con cupo: cuántos se hacen por día. */
    statusPerDay: smallint("status_per_day"),
    /** Preventa: el día que llega. */
    statusDate: date("status_date"),
    /**
     * El paquete para la agencia (decisión 10), opcional: el peso en gramos y las medidas en
     * milímetros, enteros en unidades del SI (ISO 80000), como los pide GS1 para el envío. La
     * pantalla los muestra en kg y cm. Las tres medidas van juntas.
     */
    packageWeightG: integer("package_weight_g"),
    packageLengthMm: integer("package_length_mm"),
    packageWidthMm: integer("package_width_mm"),
    packageHeightMm: integer("package_height_mm"),
    /** Las palabras con que lo buscan las clientas («zapa», «tenis»). */
    keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
    /**
     * La frase de venta (lienzo «La ficha que vende», D1): una línea bajo el nombre en la vitrina
     * («El mocasín que te lleva de la oficina a la cena»). Nula: la vitrina no la muestra.
     */
    tagline: text("tagline"),
    /** «Ideal para» (D9): ocasiones cortas («Oficina», «Cenas»), en su orden, para cualquier tipo. */
    occasions: text("occasions").array().notNull().default(sql`'{}'::text[]`),
    /**
     * Lo que la tienda le contó a la IA al pedir «Escribir de nuevo con IA» («cuero legítimo, horma
     * ancha, hecho en Trujillo»): se guarda para la próxima vez y cuenta como dicho por la tienda.
     */
    aiNote: text("ai_note"),
    /** Si se muestra en la web de la tienda y su nombre en el link, único en la tienda. */
    webVisible: boolean("web_visible").notNull().default(true),
    webSlug: text("web_slug"),
    /**
     * El precio para revendedoras («por mayor»): desde tantas unidades del producto, cada una a
     * tanto. Es un precio por cantidad más, con su nombre: no se suma con otro (va el mejor).
     */
    wholesaleMinQuantity: smallint("wholesale_min_quantity"),
    wholesalePriceCents: integer("wholesale_price_cents"),
    /** El combo: cuánto menos cuesta lo que combina con este (`product_link` «combina») si va junto. */
    comboPercentOff: smallint("combo_percent_off"),
    /**
     * Lo que Sofi puede ofrecer de este producto (tablero 21 del lienzo «gestorIA como odentIA»),
     * siempre del mismo margen y una sola vez (ADR 0224): poner el envío, unos soles menos, el
     * precio de la 2.ª unidad y un regalo (lo que regala, en palabras; nulo: no regala).
     */
    offerDelivery: boolean("offer_delivery").notNull().default(true),
    offerDiscount: boolean("offer_discount").notNull().default(true),
    offerSecondUnit: boolean("offer_second_unit").notNull().default(false),
    offerGift: text("offer_gift"),
    /**
     * «Dura unos … días» (opcional): cuánto le dura a la clienta lo que compró (un labial, una
     * crema). Con esto Argos le recuerda recomprar antes de que se le acabe.
     */
    lastsDays: smallint("lasts_days"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "product_lasts_check",
      sql`${table.lastsDays} is null or ${table.lastsDays} between 1 and 730`,
    ),
    check(
      "product_wholesale_check",
      sql`(${table.wholesaleMinQuantity} is null) = (${table.wholesalePriceCents} is null) and (${table.wholesaleMinQuantity} is null or (${table.wholesaleMinQuantity} between 2 and 10000 and ${table.wholesalePriceCents} > 0 and ${table.wholesalePriceCents} < ${table.listPriceCents}))`,
    ),
    check(
      "product_offers_check",
      sql`(${table.comboPercentOff} is null or ${table.comboPercentOff} between 1 and 90) and (${table.offerGift} is null or char_length(btrim(${table.offerGift})) between 1 and 80)`,
    ),
    check(
      "product_color_option_check",
      sql`${table.colorOption} is null or ${table.colorOption} between 0 and 2`,
    ),
    check("product_rubro_check", sql`${table.legacyIndustry} is null or ${industryCheck("rubro")}`),
    check("product_rubro_data_check", sql`jsonb_typeof(${table.legacyIndustryData}) = 'object'`),
    check(
      "product_code_check",
      sql`${table.code} is null or ${table.code} ~ '^[A-Za-z0-9._/-]{1,40}$'`,
    ),
    check(
      "product_status_check",
      sql`(${table.status} is null or ${inList("status", PRODUCT_STATUSES)}) and coalesce(${table.status} = 'made_to_order', false) = (${table.statusDays} is not null) and coalesce(${table.status} = 'limited_capacity', false) = (${table.statusPerDay} is not null) and coalesce(${table.status} = 'presale', false) = (${table.statusDate} is not null) and (${table.statusDays} is null or ${table.statusDays} between 1 and 365) and (${table.statusPerDay} is null or ${table.statusPerDay} between 1 and 1000)`,
    ),
    check(
      "product_package_check",
      sql`(${table.packageWeightG} is null or ${table.packageWeightG} between 1 and 1000000) and ((${table.packageLengthMm} is null and ${table.packageWidthMm} is null and ${table.packageHeightMm} is null) or (${table.packageLengthMm} is not null and ${table.packageWidthMm} is not null and ${table.packageHeightMm} is not null and ${table.packageLengthMm} between 1 and 10000 and ${table.packageWidthMm} between 1 and 10000 and ${table.packageHeightMm} between 1 and 10000))`,
    ),
    check(
      "product_keywords_check",
      sql`cardinality(${table.keywords}) <= ${sql.raw(String(MAX_PRODUCT_KEYWORDS))}`,
    ),
    check(
      "product_web_slug_check",
      sql`${table.webSlug} is null or (${table.webSlug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${table.webSlug}) <= 80)`,
    ),
    check("product_name_check", sql`char_length(btrim(${table.name})) between 1 and 120`),
    check(
      "product_tagline_check",
      sql`${table.tagline} is null or char_length(btrim(${table.tagline})) between 1 and ${sql.raw(String(MAX_TAGLINE))}`,
    ),
    check(
      "product_ai_note_check",
      sql`${table.aiNote} is null or char_length(btrim(${table.aiNote})) between 1 and ${sql.raw(String(MAX_AI_NOTE))}`,
    ),
    check(
      "product_occasions_check",
      sql`cardinality(${table.occasions}) <= ${sql.raw(String(MAX_OCCASIONS))} and char_length(array_to_string(${table.occasions}, '')) <= ${sql.raw(String(MAX_OCCASIONS * MAX_OCCASION))}`,
    ),
    check(
      "product_category_check",
      sql`${table.category} is null or char_length(btrim(${table.category})) between 1 and 60`,
    ),
    // Lo guardado lleva las marcas del formato (`*`, «- »): el tope de 2000 letras visibles lo
    // cuenta la API (`visibleLength`); aquí, un techo para el texto con sus marcas.
    check("product_description_check", sql`char_length(${table.description}) <= 4000`),
    check("product_price_check", sql`${table.listPriceCents} > 0`),
    check(
      "product_min_price_check",
      sql`${table.minPriceCents} is null or (${table.minPriceCents} > 0 and ${table.minPriceCents} <= ${table.listPriceCents})`,
    ),
    check(
      "product_options_check",
      sql`jsonb_typeof(${table.options}) = 'array' and jsonb_array_length(${table.options}) <= 3`,
    ),
    foreignKey({
      name: "product_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    unique("product_store_id_key").on(table.storeId, table.id),
    uniqueIndex("product_store_name_uidx").on(table.storeId, sql`lower(${table.name})`),
    uniqueIndex("product_store_code_uidx")
      .on(table.storeId, sql`lower(${table.code})`)
      .where(sql`code is not null`),
    uniqueIndex("product_store_web_slug_uidx")
      .on(table.storeId, table.webSlug)
      .where(sql`web_slug is not null`),
  ],
)

/** El contenido de una imagen en la base: lo de antes de los buckets (ADR 0236 y 0246), que se muda solo. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" })

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const
export type PhotoType = (typeof PHOTO_TYPES)[number]

/**
 * Lo que puede ser la captura de un pago: una imagen, o el PDF que da el banco (lienzo de
 * pasarelas, decisión 29). El PDF no se lee con el modelo: queda «no se pudo revisar».
 */
export const RECEIPT_TYPES = [...PHOTO_TYPES, "application/pdf"] as const
export type ReceiptType = (typeof RECEIPT_TYPES)[number]
/** Lo más que pesa una foto (la pantalla la achica antes de subirla) y cuántas lleva un producto. */
export const MAX_PHOTO_BYTES = 1_500_000
export const MAX_PRODUCT_PHOTOS = 12

/**
 * Las fotos y los videos del producto van al almacenamiento (ADR 0236), no a la base: la base
 * guarda dónde están (`object_key`) y lo que se sabe de ellos. Una foto del producto pesa hasta
 * 8 MB al subirla (la pantalla la achica antes); el video, hasta 16 MB y 30 segundos, lo que
 * acepta WhatsApp (Cloud API: MP4 con H.264 y AAC, hasta 16 MB).
 */
export const MAX_MEDIA_PHOTO_BYTES = 8_000_000
export const MAX_VIDEO_BYTES = 16_000_000
export const MAX_VIDEO_MS = 30_000
/** La propuesta de quitar el fondo: la que se ve (`usada`) o solo propuesta. La original se guarda siempre. */
export const CUTOUT_STATES = ["proposed", "used"] as const
export type CutoutState = (typeof CUTOUT_STATES)[number]

/**
 * Las imágenes de «Tu marca»: el logo y la foto de portada, una de cada una por tienda. Están en el
 * bucket de la tienda (`object_key`, ADR 0246); `content` es lo de antes, que el servidor muda solo
 * al arrancar y se borra en otra entrega.
 */
export const STORE_IMAGE_KINDS = ["logo", "cover"] as const
export type StoreImageKind = (typeof STORE_IMAGE_KINDS)[number]

export const storeImage = pgTable(
  "store_image",
  {
    storeId: uuid("store_id").notNull(),
    kind: text("kind").$type<StoreImageKind>().notNull(),
    contentType: text("content_type").$type<PhotoType>().notNull(),
    content: bytea("content"),
    /** Dónde está en el bucket de la tienda (`stores/<tienda>/brand/<logo|cover>/<id>`). */
    objectKey: text("object_key"),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "store_image_pkey", columns: [table.storeId, table.kind] }),
    check("store_image_kind_check", inList("kind", STORE_IMAGE_KINDS)),
    check("store_image_type_check", inList("content_type", PHOTO_TYPES)),
    check(
      "store_image_size_check",
      sql`${table.content} is null or octet_length(${table.content}) between 1 and ${sql.raw(String(MAX_PHOTO_BYTES))}`,
    ),
    check(
      "store_image_where_check",
      sql`(${table.content} is null) <> (${table.objectKey} is null) and (${table.objectKey} is null or ${table.objectKey} ~ '^[a-z0-9/-]{1,200}$')`,
    ),
    foreignKey({
      name: "store_image_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * El QR de Yape o Plin de un medio de pago (tablero 6): la imagen tal como la baja la tienda de
 * su app, mirada por su contenido (JPEG, PNG o WebP), una por medio. Se borra con él. Está en el
 * bucket de la tienda (`object_key`, ADR 0246); `content` es lo de antes, que se muda solo.
 */
export const storePaymentQr = pgTable(
  "store_payment_qr",
  {
    storeId: uuid("store_id").notNull(),
    methodId: uuid("method_id").notNull(),
    contentType: text("content_type").$type<PhotoType>().notNull(),
    content: bytea("content"),
    /** Dónde está en el bucket de la tienda (`stores/<tienda>/payment-methods/<medio>/qr/<id>`). */
    objectKey: text("object_key"),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "store_payment_qr_pkey", columns: [table.methodId] }),
    check("store_payment_qr_type_check", inList("content_type", PHOTO_TYPES)),
    check(
      "store_payment_qr_size_check",
      sql`${table.content} is null or octet_length(${table.content}) between 1 and ${sql.raw(String(MAX_PHOTO_BYTES))}`,
    ),
    check(
      "store_payment_qr_where_check",
      sql`(${table.content} is null) <> (${table.objectKey} is null) and (${table.objectKey} is null or ${table.objectKey} ~ '^[a-z0-9/-]{1,200}$')`,
    ),
    foreignKey({
      name: "store_payment_qr_method_fkey",
      columns: [table.storeId, table.methodId],
      foreignColumns: [storePaymentMethod.storeId, storePaymentMethod.id],
    }).onDelete("cascade"),
  ],
)

/**
 * El nombre del link de la tienda (`calzadosrosa.gestoria24.com`, tableros 10 y 21; decisión 3
 * del lienzo «Crear tu tienda»): uno vigente por tienda y hasta 3 anteriores (`current` falso)
 * que siguen llevando a la dirección nueva. Al cambiar una cuarta vez se suelta el más antiguo
 * (`replaced_at`) y queda bloqueado 90 días en `store_link_cooldown` antes de que otra tienda lo
 * tome. La clave es el nombre: dos tiendas nunca tienen el mismo, aunque cada una vea solo los
 * suyos. Qué nombres valen (los reservados) lo decide la API; aquí, su forma: letras sin tilde,
 * números y guiones sueltos, de 3 a 63 (lo que cabe en un nombre de dominio).
 */
export const storeLink = pgTable(
  "store_link",
  {
    name: text("name").primaryKey(),
    storeId: uuid("store_id").notNull(),
    current: boolean("current").notNull().default(true),
    /** Cuándo dejó de ser el link vigente; nulo mientras es el actual. Sirve para soltar el más antiguo. */
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_link_name_check",
      sql`${table.name} ~ '^[a-z0-9](-?[a-z0-9]){2,62}$' and char_length(${table.name}) <= 63`,
    ),
    foreignKey({
      name: "store_link_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    uniqueIndex("store_link_current_uidx").on(table.storeId).where(sql`${table.current}`),
  ],
)

/**
 * Direcciones web soltadas al cambiar más de 3 veces (decisión 3 del lienzo «Crear tu tienda»):
 * cada una queda bloqueada 90 días antes de que otra tienda pueda tomarla. La mantiene la base
 * con disparadores sobre `store_link`; `gestoria_app` no la lee ni la escribe directo.
 */
export const storeLinkCooldown = pgTable(
  "store_link_cooldown",
  {
    name: text("name").primaryKey(),
    storeId: uuid("store_id"),
    releasedAt: timestamp("released_at", { withTimezone: true }).notNull().defaultNow(),
    blockedUntil: timestamp("blocked_until", { withTimezone: true }).notNull(),
  },
  (table) => [
    check(
      "store_link_cooldown_name_check",
      sql`${table.name} ~ '^[a-z0-9](-?[a-z0-9]){2,62}$' and char_length(${table.name}) <= 63`,
    ),
    check("store_link_cooldown_window_check", sql`${table.blockedUntil} > ${table.releasedAt}`),
    foreignKey({
      name: "store_link_cooldown_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("set null"),
  ],
)

export const productPhoto = pgTable(
  "product_photo",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    position: smallint("position").notNull().default(0),
    contentType: text("content_type").$type<PhotoType>().notNull(),
    /**
     * Lo de antes del almacenamiento (ADR 0236): la foto en la base. Las nuevas no lo llevan; las
     * de antes se mudan solas al arrancar el servidor (`moveStoredPhotos`) y la columna se borra
     * en otra entrega, cuando ninguna imagen del servidor la lea.
     */
    content: bytea("content"),
    /** Dónde está en el almacenamiento: la carpeta de la foto, con su original y sus copias. */
    objectKey: text("object_key"),
    /** La original, como llegó: su peso y su tamaño en píxeles. */
    sizeBytes: integer("size_bytes"),
    width: integer("width"),
    height: integer("height"),
    /** La propuesta de quitar el fondo (decisión 9): nula si no hay; la original se guarda siempre. */
    cutout: text("cutout").$type<CutoutState>(),
    /** La carpeta de esa propuesta (`<object_key>/cutouts/<id>`): cada propuesta, la suya. */
    cutoutId: uuid("cutout_id"),
    /** El color al que pertenece (decisión 9); nulo: vale para todos. */
    colorId: uuid("color_id"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    check("product_photo_type_check", inList("content_type", PHOTO_TYPES)),
    foreignKey({
      name: "product_photo_color_fkey",
      columns: [table.storeId, table.colorId],
      foreignColumns: [productColor.storeId, productColor.id],
    }),
    check(
      "product_photo_size_check",
      sql`${table.content} is null or octet_length(${table.content}) between 1 and ${sql.raw(String(MAX_PHOTO_BYTES))}`,
    ),
    check(
      "product_photo_where_check",
      sql`(${table.content} is not null or ${table.objectKey} is not null) and (${table.objectKey} is null or ${table.objectKey} ~ '^[a-z0-9/-]{1,200}$') and (${table.sizeBytes} is null or ${table.sizeBytes} between 1 and ${sql.raw(String(MAX_MEDIA_PHOTO_BYTES))}) and (${table.cutout} is null or (${table.objectKey} is not null and ${inList("cutout", CUTOUT_STATES)})) and (${table.cutout} is null) = (${table.cutoutId} is null)`,
    ),
    foreignKey({
      name: "product_photo_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    unique("product_photo_store_id_key").on(table.storeId, table.id),
    index("product_photo_product_idx").on(table.productId, table.position),
  ],
)

/**
 * Cómo se ve un color de un producto (decisiones 6 y 9): su hex (`#rrggbb`, en minúsculas), el
 * segundo si es bicolor y la foto que manda Sofi cuando piden ese color. Qué colores hay y en qué
 * orden no se guarda aquí: son los valores de la opción del color (`product.color_option`), y
 * `value` es uno de ellos. Un valor sin fila es un color sin hex ni foto todavía.
 */
export const productColor = pgTable(
  "product_color",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    value: text("value").notNull(),
    hex: text("hex"),
    hex2: text("hex2"),
    photoId: uuid("photo_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    check("product_color_value_check", sql`char_length(btrim(${table.value})) between 1 and 30`),
    check(
      "product_color_hex_check",
      sql`(${table.hex} is null or ${table.hex} ~ '^#[0-9a-f]{6}$') and (${table.hex2} is null or (${table.hex} is not null and ${table.hex2} ~ '^#[0-9a-f]{6}$'))`,
    ),
    foreignKey({
      name: "product_color_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "product_color_photo_fkey",
      columns: [table.storeId, table.photoId],
      foreignColumns: [productPhoto.storeId, productPhoto.id],
    }),
    unique("product_color_store_id_key").on(table.storeId, table.id),
    uniqueIndex("product_color_value_uidx").on(table.productId, sql`lower(${table.value})`),
  ],
)

/**
 * El video corto de un producto o de uno de sus colores (decisión 9, «Puesta, caminando · 0:12»):
 * Sofi lo manda cuando la clienta pide verla puesta. Uno por producto y color (nulo: el del
 * producto). Está en el almacenamiento (ADR 0236), listo para WhatsApp: MP4 con H.264 sin
 * cuadros B y AAC, hasta 16 MB y 30 segundos, con su póster (la imagen que se ve antes de darle).
 */
export const productVideo = pgTable(
  "product_video",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    colorId: uuid("color_id"),
    /** Lo que muestra, como lo dice la tienda: «Puesta, caminando». */
    label: text("label").notNull().default(""),
    objectKey: text("object_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    durationMs: integer("duration_ms").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    check(
      "product_video_check",
      sql`char_length(${table.label}) <= 60 and ${table.objectKey} ~ '^[a-z0-9/-]{1,200}$' and ${table.sizeBytes} between 1 and ${sql.raw(String(MAX_VIDEO_BYTES))} and ${table.durationMs} between 1 and ${sql.raw(String(MAX_VIDEO_MS))} and ${table.width} between 1 and 4096 and ${table.height} between 1 and 4096`,
    ),
    foreignKey({
      name: "product_video_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "product_video_color_fkey",
      columns: [table.storeId, table.colorId],
      foreignColumns: [productColor.storeId, productColor.id],
    }),
    // Uno por producto y por color: el del producto lleva el color nulo.
    uniqueIndex("product_video_color_uidx").on(
      table.productId,
      sql`coalesce(${table.colorId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
  ],
)

/** «Cargar muchos» (decisiones 3 y 4): una carga abierta se revisa; nada pasa al catálogo hasta «Crear». */
export const BULK_LOAD_STATES = ["open", "created", "discarded"] as const
export type BulkLoadState = (typeof BULK_LOAD_STATES)[number]
/** Cada producto de la carga: por revisar, listo o quitado (no se crea). */
export const BULK_ITEM_STATES = ["to_review", "ready", "removed"] as const
export type BulkItemState = (typeof BULK_ITEM_STATES)[number]
/** Lo más que lleva una carga: fotos y productos. */
export const MAX_BULK_PHOTOS = 500
export const MAX_BULK_ITEMS = 300
/**
 * Una carga abierta que nadie toca en estos días se descarta sola (decisión del dueño del 28 nov):
 * sus fotos van a `media_trash`, como al «Descartar». Tocarla es sumarle, cambiarle o quitarle un
 * producto o una foto (`touched_at`, que anota la base).
 */
export const BULK_LOAD_STALE_DAYS = 30
/** Quien descarta sola una carga vencida (`finished_by`): no es una persona. */
export const BULK_LOAD_STALE_ACTOR = "sistema:carga-vencida"

/** Una variante de un producto de la carga: los valores de sus opciones, su stock y, si quiere, su código, su precio y su costo. */
export interface BulkVariant {
  values: string[]
  stock: number
  sku?: string | null
  priceCents?: number | null
  costCents?: number | null
}

/**
 * Una carga de muchos productos: la abre una persona y queda abierta hasta «Crear» o «Descartar».
 * Sus fotos ya están en el almacenamiento; sus productos, solo aquí.
 */
export const bulkLoad = pgTable(
  "bulk_load",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    state: text("state").$type<BulkLoadState>().notNull().default("open"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** La última vez que alguien le sumó, cambió o quitó un producto o una foto (lo anota la base). */
    touchedAt: timestamp("touched_at", { withTimezone: true }).notNull().defaultNow(),
    /** Quién la creó o la descartó, cuándo y cuántos productos pasaron al catálogo. */
    finishedBy: text("finished_by"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdProducts: integer("created_products"),
  },
  (table) => [
    check(
      "bulk_load_state_check",
      sql`${inList("state", BULK_LOAD_STATES)} and (${table.state} = 'open') = (${table.finishedAt} is null) and (${table.state} = 'created') = (${table.createdProducts} is not null)`,
    ),
    foreignKey({
      name: "bulk_load_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    unique("bulk_load_store_id_key").on(table.storeId, table.id),
    index("bulk_load_store_idx").on(table.storeId, table.createdAt),
    index("bulk_load_open_touched_idx").on(table.touchedAt).where(sql`${table.state} = 'open'`),
  ],
)

/** Un producto de la carga, armado desde sus fotos o desde la hoja: todavía no está en el catálogo. */
export const bulkLoadItem = pgTable(
  "bulk_load_item",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    loadId: uuid("load_id").notNull(),
    position: integer("position").notNull().default(0),
    state: text("state").$type<BulkItemState>().notNull().default("to_review"),
    name: text("name").notNull().default(""),
    category: text("category"),
    description: text("description").notNull().default(""),
    listPriceCents: bigint("list_price_cents", { mode: "number" }),
    options: jsonb("options").$type<ProductOption[]>().notNull().default([]),
    variants: jsonb("variants").$type<BulkVariant[]>().notNull().default([]),
    /** La duda que se muestra en amarillo («¿Material? No se ve»); no frena «Crear». */
    doubt: text("doubt"),
    /** La fila de la hoja de donde salió (la cabecera es la 1). */
    sheetRow: integer("sheet_row"),
    /**
     * Lo demás de «Nuevo producto» mientras es borrador (mínimo, costo, respuestas, rubro, stock,
     * por encargo, catálogo web): así «Seguir» lo retoma desde otro equipo.
     */
    draft: jsonb("draft").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "bulk_load_item_check",
      sql`${inList("state", BULK_ITEM_STATES)} and char_length(${table.name}) <= 120 and (${table.category} is null or char_length(${table.category}) <= 60) and char_length(${table.description}) <= 4000 and (${table.doubt} is null or char_length(${table.doubt}) <= 200) and (${table.listPriceCents} is null or ${table.listPriceCents} between 1 and 100000000) and jsonb_typeof(${table.options}) = 'array' and jsonb_typeof(${table.variants}) = 'array' and jsonb_array_length(${table.variants}) <= 200`,
    ),
    foreignKey({
      name: "bulk_load_item_load_fkey",
      columns: [table.storeId, table.loadId],
      foreignColumns: [bulkLoad.storeId, bulkLoad.id],
    }).onDelete("cascade"),
    unique("bulk_load_item_store_id_key").on(table.storeId, table.id),
    index("bulk_load_item_load_idx").on(table.loadId, table.position),
  ],
)

/** Una foto de la carga, ya en el almacenamiento, con el producto de la carga al que va (nulo: suelta). */
export const bulkLoadPhoto = pgTable(
  "bulk_load_photo",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    loadId: uuid("load_id").notNull(),
    itemId: uuid("item_id"),
    position: integer("position").notNull().default(0),
    /** El nombre del archivo, para unirla a la fila de la hoja que la nombra. */
    fileName: text("file_name").notNull().default(""),
    contentType: text("content_type").$type<PhotoType>().notNull(),
    objectKey: text("object_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "bulk_load_photo_check",
      sql`${inList("content_type", PHOTO_TYPES)} and char_length(${table.fileName}) <= 200 and ${table.objectKey} ~ '^[a-z0-9/-]{1,200}$' and ${table.sizeBytes} between 1 and ${sql.raw(String(MAX_MEDIA_PHOTO_BYTES))}`,
    ),
    foreignKey({
      name: "bulk_load_photo_load_fkey",
      columns: [table.storeId, table.loadId],
      foreignColumns: [bulkLoad.storeId, bulkLoad.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "bulk_load_photo_item_fkey",
      columns: [table.storeId, table.itemId],
      foreignColumns: [bulkLoadItem.storeId, bulkLoadItem.id],
    }),
    index("bulk_load_photo_load_idx").on(table.loadId, table.position),
  ],
)

/**
 * Lo que hay que borrar del almacenamiento (ADR 0236): la base anota la carpeta al borrar la fila
 * que la usaba (también al borrar el producto, la tienda o la carga entera) y el servidor la
 * borra después, con el dueño de la base. Una carpeta que otra fila sigue usando no se anota.
 * La aplicación no la lee ni la escribe.
 */
export const mediaTrash = pgTable("media_trash", {
  objectKey: text("object_key").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
})

/*
 * Lo que propone la IA de fotos (lienzo «La ficha del producto», decisiones 3, 7, 9 y 10): mira
 * las fotos y propone; nunca guarda sola. Cada vez que mira es un `ai_look` (cuenta para el tope
 * del día y anota lo que costó) y deja sus propuestas en `ai_proposal`, que una persona usa, cambia
 * o descarta. Usar una pasa por la operación de siempre de la ficha o de la carga.
 */

/** Qué miró: las fotos de un producto, las de un producto de una carga, las fotos sueltas de una carga (para juntarlas) o un texto que la persona escribió (solo para reescribirlo). */
export const AI_LOOK_KINDS = ["product", "bulk_item", "bulk_load", "text"] as const
export type AiLookKind = (typeof AI_LOOK_KINDS)[number]
/** Mirando (esperando al modelo), lista o falló (con su motivo). */
export const AI_LOOK_STATES = ["looking", "done", "failed"] as const
export type AiLookState = (typeof AI_LOOK_STATES)[number]

/** Cada vez que la IA mira: a pedido de quién, cuántas fotos (lo que cuenta para el tope) y lo que costó. */
export const aiLook = pgTable(
  "ai_look",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    kind: text("kind").$type<AiLookKind>().notNull(),
    productId: uuid("product_id"),
    loadId: uuid("load_id"),
    /** El producto de la carga que miró (sin llave: la carga puede juntarlo o quitarlo después). */
    itemId: uuid("item_id"),
    /** Cuántas fotos miró; un texto cuenta como una. Es lo que suma para el tope del día. */
    photos: integer("photos").notNull(),
    /**
     * Cuáles fotos miró (sus ids): al mirar otra vez con fotos nuevas se mandan solo las que
     * ninguna mirada que respondió vio.
     */
    photoRefs: text("photo_refs").array().notNull().default(sql`'{}'::text[]`),
    state: text("state").$type<AiLookState>().notNull().default("looking"),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens"),
    cachedTokens: integer("cached_tokens"),
    outputTokens: integer("output_tokens"),
    /** Lo que costó, en millonésimas de USD, con el precio de lista; nulo si no se sabe. */
    costMicros: integer("cost_micros"),
    /** Por qué falló, en palabras para la persona. */
    failure: text("failure"),
    /** Lo que avisa de las fotos («La foto 3 parece de otro producto»). */
    notice: text("notice"),
    requestedBy: text("requested_by").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "ai_look_check",
      sql`${inList("kind", AI_LOOK_KINDS)} and ${inList("state", AI_LOOK_STATES)} and ${table.photos} between 1 and 100 and (${table.state} = 'looking') = (${table.finishedAt} is null) and (${table.failure} is null or char_length(${table.failure}) <= 300) and (${table.notice} is null or char_length(${table.notice}) <= 300) and (${table.kind} <> 'product' or ${table.productId} is not null) and (${table.kind} not in ('bulk_load', 'bulk_item') or ${table.loadId} is not null) and (${table.kind} <> 'bulk_item' or ${table.itemId} is not null)`,
    ),
    foreignKey({
      name: "ai_look_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "ai_look_load_fkey",
      columns: [table.storeId, table.loadId],
      foreignColumns: [bulkLoad.storeId, bulkLoad.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "ai_look_store_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    unique("ai_look_store_id_key").on(table.storeId, table.id),
    index("ai_look_store_idx").on(table.storeId, table.requestedAt),
  ],
)

/** El estado de una propuesta: propuesta (espera a una persona), usada, cambiada (usada con otro valor) o descartada. */
export const AI_PROPOSAL_STATES = ["proposed", "used", "changed", "discarded"] as const
export type AiProposalState = (typeof AI_PROPOSAL_STATES)[number]

/**
 * Una propuesta de la IA para un campo: el nombre, la categoría, el rubro, un color con sus fotos,
 * un dato del rubro que se ve, las palabras de búsqueda, la descripción, la pregunta por lo que no
 * se ve o juntar fotos sueltas de una carga. Es de un producto, de un producto de una carga o de la
 * carga; al crear el producto desde la carga, las abiertas pasan al producto. Nunca el precio ni el
 * paquete (decisión 10).
 */
export const aiProposal = pgTable(
  "ai_proposal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    lookId: uuid("look_id").notNull(),
    productId: uuid("product_id"),
    loadId: uuid("load_id"),
    itemId: uuid("item_id"),
    /**
     * `name`, `category`, `industry`, `new_type` (un tipo propio que todavía no existe, con sus
     * preguntas), `tagline`, `occasions`, `description`, `keywords`, `color`, `field:<clave>`,
     * `question:<clave>` o `group`.
     */
    field: text("field").notNull(),
    /** Lo que propone, con la forma de su campo; nulo en una pregunta. */
    value: jsonb("value").$type<unknown>(),
    /** Por qué lo propone, en palabras («Se lee en la etiqueta»), o la pregunta. */
    reason: text("reason").notNull(),
    /**
     * De dónde sale lo propuesto cuando no es de las fotos: `note`, de lo que la tienda le contó a
     * la IA («Lo dijiste tú»). Nulo: de las fotos.
     */
    source: text("source").$type<"note">(),
    state: text("state").$type<AiProposalState>().notNull().default("proposed"),
    /** Lo que quedó al cambiarla («Cambiar»). */
    appliedValue: jsonb("applied_value").$type<unknown>(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "ai_proposal_check",
      sql`${inList("state", AI_PROPOSAL_STATES)} and ${table.field} ~ '^(name|category|industry|new_type|tagline|occasions|description|keywords|color|group|(field|question):[a-z][a-z0-9_]{0,39})$' and char_length(${table.reason}) between 1 and 300 and (${table.value} is null or octet_length(${table.value}::text) <= 8000) and (${table.appliedValue} is null or octet_length(${table.appliedValue}::text) <= 8000) and (${table.state} = 'proposed') = (${table.decidedAt} is null) and (${table.decidedAt} is null) = (${table.decidedBy} is null) and (${table.productId} is not null or ${table.itemId} is not null or ${table.loadId} is not null)`,
    ),
    check("ai_proposal_source_check", sql`${table.source} is null or ${table.source} = 'note'`),
    foreignKey({
      name: "ai_proposal_look_fkey",
      columns: [table.storeId, table.lookId],
      foreignColumns: [aiLook.storeId, aiLook.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "ai_proposal_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "ai_proposal_item_fkey",
      columns: [table.storeId, table.itemId],
      foreignColumns: [bulkLoadItem.storeId, bulkLoadItem.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "ai_proposal_load_fkey",
      columns: [table.storeId, table.loadId],
      foreignColumns: [bulkLoad.storeId, bulkLoad.id],
    }).onDelete("cascade"),
    index("ai_proposal_product_idx").on(table.productId, table.createdAt),
    index("ai_proposal_item_idx").on(table.itemId),
    index("ai_proposal_load_idx").on(table.loadId),
  ],
)

/**
 * Una variante: una combinación de las opciones del producto, con su código, su stock y, si
 * quiere, su propio precio y su foto (si no, los del producto). El stock no se escribe: solo
 * cambia con un movimiento del kardex (`stock_movement`), que lo pone al día en la base.
 * Una variante que se deja de vender se quita (`removed_at`) y su kardex se conserva.
 */
export const productVariant = pgTable(
  "product_variant",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    /** Un valor por cada opción del producto, en su orden. Vacío: el producto no tiene opciones. */
    optionValues: text("option_values").array().notNull().default(sql`'{}'::text[]`),
    /** El código (SKU) de la variante, único en la tienda. */
    sku: text("sku").notNull(),
    priceCents: integer("price_cents"),
    /** Una de las fotos del producto; al borrarla, la variante vuelve a la del producto. */
    photoId: uuid("photo_id"),
    /**
     * Su código de barras: un GTIN de GS1 (EAN-13, UPC-A de 12, EAN-8 o GTIN-14), el que usan los
     * catálogos de Meta y Google (`gtin`). La API comprueba su dígito verificador; aquí, su forma.
     */
    barcode: text("barcode"),
    stock: integer("stock").notNull().default(0),
    /**
     * Lo que cuesta cada unidad que hay: el promedio ponderado de lo que entró con costo. Lo pone
     * la base con cada movimiento del kardex, como el stock; nulo: nunca entró con costo.
     */
    costCents: integer("cost_cents"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("product_variant_sku_check", sql`${table.sku} ~ '^[A-Za-z0-9._/-]{1,40}$'`),
    check(
      "product_variant_barcode_check",
      sql`${table.barcode} is null or ${table.barcode} ~ '^([0-9]{8}|[0-9]{12,14})$'`,
    ),
    uniqueIndex("product_variant_barcode_uidx")
      .on(table.storeId, table.barcode)
      .where(sql`removed_at is null and barcode is not null`),
    check(
      "product_variant_price_check",
      sql`${table.priceCents} is null or ${table.priceCents} > 0`,
    ),
    check("product_variant_stock_check", sql`${table.stock} >= 0`),
    check("product_variant_cost_check", sql`${table.costCents} is null or ${table.costCents} >= 0`),
    check("product_variant_values_check", sql`cardinality(${table.optionValues}) <= 3`),
    foreignKey({
      name: "product_variant_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "product_variant_photo_fkey",
      columns: [table.storeId, table.photoId],
      foreignColumns: [productPhoto.storeId, productPhoto.id],
    }),
    unique("product_variant_store_id_key").on(table.storeId, table.id),
    uniqueIndex("product_variant_sku_uidx")
      .on(table.storeId, sql`lower(${table.sku})`)
      .where(sql`removed_at is null`),
    uniqueIndex("product_variant_values_uidx")
      .on(table.productId, table.optionValues)
      .where(sql`removed_at is null`),
    index("product_variant_product_idx").on(table.productId),
  ],
)

/**
 * Lo que mueve el stock (decisión 3): una entrada, una venta, su anulación, un ajuste a mano o una
 * devolución (lo que vuelve de un pedido entregado con un cambio, con su motivo; tablero 17). Lo
 * que vuelve con falla (lienzo de Pedidos, decisión 19) entra como devolución y sale en el mismo
 * paso como «dañado» o «garantía con el proveedor», con su motivo: no vuelve a lo que se vende.
 * «Corrección de costo» no mueve unidades: lleva el costo promedio al que se escribe, con su
 * motivo (lienzo del kardex, decisión 5).
 */
export const STOCK_MOVEMENT_KINDS = [
  "entry",
  "sale",
  "cancellation",
  "adjustment",
  "return",
  "damaged",
  "warranty",
  "cost_correction",
] as const
export type StockMovementKind = (typeof STOCK_MOVEMENT_KINDS)[number]

/**
 * El kardex de cada variante: cada movimiento con quién, cuándo, la cantidad, su costo y el saldo
 * que dejó. Solo se agrega: no se cambia ni se borra. Al agregarlo, la base pone al día el stock y
 * el costo promedio de la variante, anota el saldo y el promedio (`stock_movement_apply`, en la
 * migración de reglas) y rechaza un saldo negativo. El costo sale solo de aquí (lienzo del kardex).
 */
export const stockMovement = pgTable(
  "stock_movement",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    kind: text("kind").$type<StockMovementKind>().notNull(),
    /** Con signo: lo que entra suma y lo que sale resta. */
    quantity: integer("quantity").notNull(),
    /** El stock que quedó; lo pone la base. */
    balance: integer("balance").notNull().default(0),
    /**
     * Lo que cuesta cada unidad del movimiento. Lo que entra trae el suyo (una compra, si se
     * escribió; lo que vuelve, el costo con que salió) o, sin él, el promedio de ese momento; lo
     * que sale, el promedio; una corrección, el costo nuevo. La base lo completa; nulo: no se sabe.
     */
    unitCostCents: integer("unit_cost_cents"),
    /** El costo promedio que quedó; lo pone la base. Nulo: todavía sin costo. */
    averageCents: integer("average_cents"),
    /** En un ajuste o una devolución, el motivo; en una entrada, una nota opcional. */
    reason: text("reason"),
    /** En una venta, su anulación o una devolución, el pedido (B4). */
    reference: text("reference"),
    actorUserId: text("actor_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("stock_movement_kind_check", inList("kind", STOCK_MOVEMENT_KINDS)),
    check(
      "stock_movement_sign_check",
      sql`case ${table.kind} when 'entry' then ${table.quantity} > 0 when 'cancellation' then ${table.quantity} > 0 when 'return' then ${table.quantity} > 0 when 'sale' then ${table.quantity} < 0 when 'damaged' then ${table.quantity} < 0 when 'warranty' then ${table.quantity} < 0 when 'cost_correction' then ${table.quantity} = 0 else ${table.quantity} <> 0 end`,
    ),
    check(
      "stock_movement_reason_check",
      sql`(${table.kind} not in ('adjustment','return','damaged','warranty','cost_correction') or char_length(btrim(coalesce(${table.reason}, ''))) >= 3) and (${table.reason} is null or char_length(${table.reason}) <= 300)`,
    ),
    check(
      "stock_movement_cost_check",
      sql`(${table.unitCostCents} is null or ${table.unitCostCents} >= 0) and (${table.averageCents} is null or ${table.averageCents} >= 0) and (${table.kind} <> 'cost_correction' or ${table.unitCostCents} > 0)`,
    ),
    check(
      "stock_movement_reference_check",
      sql`(${table.kind} in ('sale','cancellation','return','damaged','warranty')) = (${table.reference} is not null) and (${table.reference} is null or char_length(${table.reference}) between 1 and 80)`,
    ),
    check("stock_movement_balance_check", sql`${table.balance} >= 0`),
    foreignKey({
      name: "stock_movement_variant_fkey",
      columns: [table.storeId, table.variantId],
      foreignColumns: [productVariant.storeId, productVariant.id],
    }).onDelete("cascade"),
    index("stock_movement_variant_idx").on(table.variantId, table.createdAt),
    // Un pedido descuenta una sola vez y se devuelve una sola vez: repetirlo no duplica.
    uniqueIndex("stock_movement_reference_uidx")
      .on(table.storeId, table.variantId, table.reference, table.kind)
      .where(sql`reference is not null`),
  ],
)

/** El precio por cantidad (Schema.org `eligibleQuantity`): desde N unidades, cada una a X. */
export const productQuantityPrice = pgTable(
  "product_quantity_price",
  {
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    minQuantity: smallint("min_quantity").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
  },
  (table) => [
    primaryKey({
      name: "product_quantity_price_pkey",
      columns: [table.productId, table.minQuantity],
    }),
    check("product_quantity_price_quantity_check", sql`${table.minQuantity} between 2 and 1000`),
    check("product_quantity_price_price_check", sql`${table.unitPriceCents} > 0`),
    foreignKey({
      name: "product_quantity_price_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Una promoción con fecha: un porcentaje menos, de un día a otro (inclusive), para todo el
 * producto o solo para un color o una talla (un valor de una de sus opciones). No se suma con
 * otra ni con el precio por cantidad: va la mejor para el cliente (tablero 14). Dos del mismo
 * alcance no se pisan.
 */
export const productPromotion = pgTable(
  "product_promotion",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    name: text("name").notNull(),
    percentOff: smallint("percent_off").notNull(),
    startsOn: date("starts_on").notNull(),
    endsOn: date("ends_on").notNull(),
    /** Su alcance: la opción (su índice en `product.options`) y su valor; nulos: todo el producto. */
    optionIndex: smallint("option_index"),
    optionValue: text("option_value"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("product_promotion_name_check", sql`char_length(btrim(${table.name})) between 1 and 60`),
    check("product_promotion_percent_check", sql`${table.percentOff} between 1 and 90`),
    check("product_promotion_dates_check", sql`${table.endsOn} >= ${table.startsOn}`),
    check(
      "product_promotion_scope_check",
      sql`(${table.optionIndex} is null) = (${table.optionValue} is null) and (${table.optionIndex} is null or (${table.optionIndex} between 0 and 2 and char_length(btrim(${table.optionValue})) between 1 and 30))`,
    ),
    foreignKey({
      name: "product_promotion_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    index("product_promotion_product_idx").on(table.productId, table.startsOn),
  ],
)

export const promotion = pgTable(
  "promotion",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => store.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind").$type<"percent" | "price" | "quantity">().notNull(),
    value: integer("value").notNull(),
    minQuantity: integer("min_quantity").notNull().default(1),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    flash: boolean("flash").notNull().default(false),
    unitLimit: integer("unit_limit"),
    payMinutes: smallint("pay_minutes"),
    createdBy: text("created_by"),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    unique("promotion_store_id_id_key").on(t.storeId, t.id),
    check("promotion_name_check", sql`char_length(btrim(${t.name})) between 1 and 60`),
    check("promotion_dates_check", sql`${t.endsAt} > ${t.startsAt}`),
    check(
      "promotion_value_check",
      sql`${t.value} between 1 and 100000000 and (
    (${t.kind} = 'percent' and ${t.value} <= 90 and ${t.minQuantity} = 1) or
    (${t.kind} = 'price' and ${t.minQuantity} = 1) or
    (${t.kind} = 'quantity' and ${t.minQuantity} between 2 and 1000))`,
    ),
    check(
      "promotion_flash_check",
      sql`case when ${t.flash} then ${t.payMinutes} is not null and ${t.payMinutes} in (15,30,60) and (${t.unitLimit} is null or ${t.unitLimit} > 0)
    else ${t.payMinutes} is null and ${t.unitLimit} is null end`,
    ),
  ],
)

export const promotionItem = pgTable(
  "promotion_item",
  {
    storeId: uuid("store_id").notNull(),
    promotionId: uuid("promotion_id").notNull(),
    productId: uuid("product_id").notNull(),
    optionIndex: smallint("option_index"),
    optionValue: text("option_value"),
  },
  (t) => [
    primaryKey({ columns: [t.promotionId, t.productId] }),
    foreignKey({
      columns: [t.storeId, t.promotionId],
      foreignColumns: [promotion.storeId, promotion.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.storeId, t.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    index("promotion_item_product_idx").on(t.productId),
    check(
      "promotion_item_scope_check",
      sql`(${t.optionIndex} is null) = (${t.optionValue} is null) and (${t.optionIndex} is null or ${t.optionIndex} between 0 and 2)`,
    ),
  ],
)

/** La garantía copiada en la línea del pedido: con la que se vendió. */
export interface SoldWarranty {
  /** `none`: se vendió sin garantía. */
  kind: "store" | "custom" | "none"
  /** ISO 8601 (`P30D`, `P18M`); nulo sin garantía. */
  duration: string | null
  covers: string | null
}

export const PROMOTION_NETWORKS = ["facebook", "instagram"] as const
export type PromotionNetwork = (typeof PROMOTION_NETWORKS)[number]
/** `unknown`: se mandó a Meta y no se sabe si salió; nunca se reintenta solo. */
export const PROMOTION_POST_STATES = [
  "draft",
  "scheduled",
  "sending",
  "published",
  "unknown",
  "failed",
] as const
export type PromotionPostState = (typeof PROMOTION_POST_STATES)[number]

/** Una publicación de una promoción en una red de Meta, con su última lectura de números. */
export const promotionPost = pgTable(
  "promotion_post",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    promotionId: uuid("promotion_id").notNull(),
    network: text("network").$type<PromotionNetwork>().notNull(),
    state: text("state").$type<PromotionPostState>().notNull().default("draft"),
    text: text("text").notNull(),
    /** Los ids de las fotos de productos que lleva, en orden. */
    photoIds: uuid("photo_ids").array().notNull().default(sql`'{}'::uuid[]`),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    externalId: text("external_id"),
    permalink: text("permalink"),
    error: text("error"),
    /** La última lectura de Meta: vistas, alcance, reacciones… con su fecha. */
    insights: jsonb("insights").$type<Record<string, number>>(),
    insightsAt: timestamp("insights_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("promotion_post_store_id_id_key").on(t.storeId, t.id),
    foreignKey({
      columns: [t.storeId, t.promotionId],
      foreignColumns: [promotion.storeId, promotion.id],
    }).onDelete("cascade"),
    index("promotion_post_promotion_idx").on(t.promotionId),
    check("promotion_post_network_check", inList("network", PROMOTION_NETWORKS)),
    check("promotion_post_state_check", inList("state", PROMOTION_POST_STATES)),
    check("promotion_post_text_check", sql`char_length(${t.text}) between 1 and 2200`),
    check("promotion_post_photos_check", sql`cardinality(${t.photoIds}) <= 10`),
  ],
)

export const PROMOTION_AD_STATES = [
  "draft",
  "in_review",
  "active",
  "paused",
  "rejected",
  "ended",
  "unknown",
] as const
export type PromotionAdState = (typeof PROMOTION_AD_STATES)[number]

/**
 * El anuncio de una promoción en Meta Ads, con la cuenta de anuncios de la tienda. La tienda le
 * paga a Meta directo: el gasto es un dato de Meta, no entra en Caja.
 */
export const promotionAd = pgTable(
  "promotion_ad",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    promotionId: uuid("promotion_id").notNull(),
    /** La publicación que se anuncia. */
    postId: uuid("post_id"),
    adAccountId: text("ad_account_id").notNull(),
    campaignId: text("campaign_id"),
    adSetId: text("ad_set_id"),
    creativeId: text("creative_id"),
    adId: text("ad_id"),
    objective: text("objective").notNull(),
    /** El presupuesto total, en céntimos de `currency`. */
    budgetCents: integer("budget_cents").notNull(),
    currency: text("currency").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** A quién se muestra: lugares, edades y géneros. */
    audience: jsonb("audience").$type<Record<string, unknown>>().notNull(),
    state: text("state").$type<PromotionAdState>().notNull().default("draft"),
    /** Por qué se pausó solo («ended», «sold_out»), para decirlo. */
    pausedReason: text("paused_reason"),
    error: text("error"),
    /** La última lectura de Meta, con su moneda y su fecha. */
    spendCents: integer("spend_cents"),
    spendCurrency: text("spend_currency"),
    impressions: integer("impressions"),
    clicks: integer("clicks"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("promotion_ad_store_id_id_key").on(t.storeId, t.id),
    foreignKey({
      columns: [t.storeId, t.promotionId],
      foreignColumns: [promotion.storeId, promotion.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.storeId, t.postId],
      foreignColumns: [promotionPost.storeId, promotionPost.id],
    }),
    index("promotion_ad_promotion_idx").on(t.promotionId),
    check("promotion_ad_state_check", inList("state", PROMOTION_AD_STATES)),
    check(
      "promotion_ad_numbers_check",
      sql`${t.budgetCents} > 0 and ${t.endsAt} > ${t.startsAt} and ${t.currency} ~ '^[A-Z]{3}$'`,
    ),
  ],
)

/** Cuántas veces entraron a la vitrina por una promoción, por día y por origen. Sin personas. */
export const promotionVisit = pgTable(
  "promotion_visit",
  {
    storeId: uuid("store_id").notNull(),
    promotionId: uuid("promotion_id").notNull(),
    day: date("day").notNull(),
    source: text("source").$type<"facebook" | "instagram" | "other">().notNull(),
    visits: integer("visits").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.promotionId, t.day, t.source] }),
    foreignKey({
      columns: [t.storeId, t.promotionId],
      foreignColumns: [promotion.storeId, promotion.id],
    }).onDelete("cascade"),
    check("promotion_visit_source_check", sql`${t.source} in ('facebook','instagram','other')`),
  ],
)

/** Lo que Sofi puede recomendar junto a un producto: algo parecido o algo que combina. */
export const PRODUCT_RELATIONS = ["similar", "matches"] as const
export type ProductRelation = (typeof PRODUCT_RELATIONS)[number]

/** Una relación entre dos productos; vale para los dos, así que se guarda una vez (el menor primero). */
export const productLink = pgTable(
  "product_link",
  {
    storeId: uuid("store_id").notNull(),
    productA: uuid("product_a").notNull(),
    productB: uuid("product_b").notNull(),
    kind: text("kind").$type<ProductRelation>().notNull(),
  },
  (table) => [
    primaryKey({
      name: "product_link_pkey",
      columns: [table.productA, table.productB, table.kind],
    }),
    check("product_link_kind_check", inList("kind", PRODUCT_RELATIONS)),
    check("product_link_order_check", sql`${table.productA} < ${table.productB}`),
    foreignKey({
      name: "product_link_a_fkey",
      columns: [table.storeId, table.productA],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "product_link_b_fkey",
      columns: [table.storeId, table.productB],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    index("product_link_b_idx").on(table.productB),
  ],
)

/*
 * La ficha del producto (lienzo «La ficha del producto»): la plantilla de cada rubro que ajusta la
 * tienda, lo que Sofi no supo y el historial de cada cambio.
 */

/** Los tipos de un dato del rubro: una opción, un número con su unidad, un texto, uno por talla, una tabla por talla o una fecha. */
export const TEMPLATE_FIELD_TYPES = [
  "option",
  "number",
  "text",
  "by_size",
  "table",
  "date",
] as const
export type TemplateFieldType = (typeof TEMPLATE_FIELD_TYPES)[number]

/**
 * Lo que la tienda ajustó de la plantilla de un rubro (decisión 1). La plantilla fija vive en el
 * código (`apps/api/src/industries.ts`); sin filas, la tienda usa esa. Con filas, la plantilla de la
 * tienda es esta lista, en su orden: un dato fijo guarda solo si Sofi lo necesita, su lugar y si se
 * quitó (`hidden`), y su nombre, tipo y valores siguen saliendo del código; uno propio de la tienda
 * guarda también su nombre, su tipo y sus valores.
 */
export const storeTemplateField = pgTable(
  "store_template_field",
  {
    storeId: uuid("store_id").notNull(),
    legacyIndustry: text("rubro").$type<IndustryKey>().notNull().default(sql`NULL`),
    industry: text("industry").$type<IndustryKey>().notNull(),
    key: text("key").notNull(),
    position: smallint("position").notNull(),
    needed: boolean("needed").notNull(),
    hidden: boolean("hidden").notNull().default(false),
    /** Solo en un dato propio de la tienda. */
    label: text("label"),
    type: text("type").$type<TemplateFieldType>(),
    options: text("options").array(),
    columns: text("columns").array(),
    unit: text("unit"),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "store_template_field_pkey",
      columns: [table.storeId, table.legacyIndustry, table.key],
    }),
    check("store_template_field_rubro_check", industryCheck("rubro")),
    check("store_template_field_key_check", sql`${table.key} ~ '^[a-z][a-z0-9_]{0,39}$'`),
    check(
      "store_template_field_own_check",
      sql`(${table.label} is null) = (${table.type} is null) and (${table.type} is null or ${inList("type", TEMPLATE_FIELD_TYPES)}) and (${table.label} is null or char_length(btrim(${table.label})) between 1 and 60) and (${table.label} is not null or (${table.options} is null and ${table.columns} is null and ${table.unit} is null))`,
    ),
    check(
      "store_template_field_values_check",
      sql`(${table.options} is null or cardinality(${table.options}) between 1 and 20) and (${table.columns} is null or cardinality(${table.columns}) between 1 and 6) and (${table.unit} is null or char_length(btrim(${table.unit})) between 1 and 12)`,
    ),
    foreignKey({
      name: "store_template_field_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Los tipos de producto que creó la tienda (lienzo «La ficha del producto y la vitrina», decisión
 * 1): «Velas» es un tipo suyo, no un cajón «Otro». Sus preguntas van en `store_template_field`
 * con la misma clave. Se crean desde la ficha («Otro tipo: ponle nombre») y no se borran: los
 * productos que lo usan lo siguen nombrando.
 */
export const storeProductType = pgTable(
  "store_product_type",
  {
    storeId: uuid("store_id").notNull(),
    key: text("key").$type<OwnIndustry>().notNull(),
    name: text("name").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "store_product_type_pkey", columns: [table.storeId, table.key] }),
    uniqueIndex("store_product_type_name_idx").on(table.storeId, sql`lower(btrim(${table.name}))`),
    check("store_product_type_key_check", sql.raw(`key ~ '${OWN_INDUSTRY_KEY.source}'`)),
    check("store_product_type_name_check", sql`char_length(btrim(${table.name})) between 1 and 40`),
    foreignKey({
      name: "store_product_type_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Lo que Sofi no supo de un producto (decisión 11): la pregunta de la clienta y su conversación, y
 * la respuesta de la tienda. Sofi solo la anota (`0066_reglas_la_ficha_del_producto.sql`). Ventas
 * responde y puede pedir que se guarde en la ficha (`save_requested`); el Dueño o el Administrador
 * la guardan (`saved_at`), y desde ahí Sofi la usa. Una persona también anota en la ficha una
 * pregunta ya respondida, sin conversación.
 */
export const productQuestion = pgTable(
  "product_question",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    conversationId: uuid("conversation_id"),
    /**
     * El mensaje de la clienta que la hizo: la marca del chat va en él y la respuesta lo cita.
     * Null en las de antes y en las que anotó una persona.
     */
    messageId: uuid("message_id"),
    question: text("question").notNull(),
    askedBy: text("asked_by").notNull(),
    askedAt: timestamp("asked_at", { withTimezone: true }).notNull().defaultNow(),
    answer: text("answer"),
    answeredBy: text("answered_by"),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    /** Ventas respondió y propone guardarla en la ficha: espera a quien cambia el catálogo. */
    saveRequested: boolean("save_requested").notNull().default(false),
    savedBy: text("saved_by"),
    savedAt: timestamp("saved_at", { withTimezone: true }),
    /**
     * Cuándo Sofi le dijo a la clienta que el dato sigue pendiente (2 horas sin respuesta,
     * `sofi/question-wait.ts`). Lo escribe solo el servidor (el dueño de la base): una vez.
     */
    waitToldAt: timestamp("wait_told_at", { withTimezone: true }),
  },
  (table) => [
    index("product_question_waiting_idx")
      .on(table.askedAt)
      .where(sql`${table.answer} is null and ${table.waitToldAt} is null`),
    check(
      "product_question_texts_check",
      sql`char_length(btrim(${table.question})) between 3 and 500 and (${table.answer} is null or char_length(btrim(${table.answer})) between 1 and 1000)`,
    ),
    check(
      "product_question_answer_check",
      sql`(${table.answer} is null) = (${table.answeredBy} is null) and (${table.answer} is null) = (${table.answeredAt} is null) and (${table.savedAt} is null) = (${table.savedBy} is null) and (${table.savedAt} is null or ${table.answer} is not null) and (not ${table.saveRequested} or (${table.answer} is not null and ${table.savedAt} is null))`,
    ),
    foreignKey({
      name: "product_question_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "product_question_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }),
    index("product_question_product_idx").on(table.productId, table.askedAt),
    index("product_question_open_idx")
      .on(table.storeId, table.askedAt)
      .where(sql`answer is null or save_requested`),
  ],
)

/** Lo que se anota de cada cambio de la ficha. */
export const PRODUCT_EVENT_ACTIONS = ["created", "changed", "grid", "photo", "question"] as const
export type ProductEventAction = (typeof PRODUCT_EVENT_ACTIONS)[number]

/** Un cambio de un campo: cómo estaba y cómo quedó (lo que usa «Deshacer»). */
export interface ProductChange {
  field: string
  from: unknown
  to: unknown
}

/**
 * El historial de la ficha: cada cambio con quién y cuándo, campo por campo, para «Quién cambió
 * qué» y para deshacer (que es otro cambio, con los valores de antes). Solo se agrega.
 */
export const productEvent = pgTable(
  "product_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    actorUserId: text("actor_user_id").notNull(),
    action: text("action").$type<ProductEventAction>().notNull(),
    changes: jsonb("changes").$type<ProductChange[]>().notNull().default([]),
    /** El motivo que escribió, si bajó stock. */
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("product_event_action_check", inList("action", PRODUCT_EVENT_ACTIONS)),
    check(
      "product_event_changes_check",
      sql`jsonb_typeof(${table.changes}) = 'array' and (${table.reason} is null or char_length(${table.reason}) <= 300)`,
    ),
    foreignKey({
      name: "product_event_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    index("product_event_product_idx").on(table.productId, table.createdAt),
  ],
)

/*
 * Despachos (entrega 3 del lienzo «gestorIA como odentIA», tableros 6, 17, 23 y 24): qué sale,
 * cuándo y quién lo lleva, y el efectivo que cobró cada repartidor hasta que la tienda lo recibe.
 */

/**
 * Quien lleva los pedidos de la tienda: una persona del equipo (`user_id`) o un nombre externo
 * sencillo («Kevin»). Es de la tienda y no se borra: lo que llevó y lo que cobró siguen con su
 * nombre. Cuando llegue gestorIA Reparto, el repartidor externo que acepte su invitación queda
 * enlazado a su cuenta en este mismo `user_id`, sin cambiar sus pedidos ni su efectivo (ADR 0228).
 */
export const storeCourier = pgTable(
  "store_courier",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** Como lo ve la tienda; con `user_id`, el de su cuenta al elegirlo. */
    name: text("name").notNull(),
    /** Su cuenta: la de una persona del equipo o la del repartidor de fuera que aceptó su invitación. */
    userId: text("user_id"),
    /**
     * Cuándo el de fuera aceptó su invitación a gestorIA Reparto (tablero 23) y quedó enlazado a su
     * cuenta. Null: del equipo (reparte mientras sea del equipo) o sin la app.
     */
    linkedAt: timestamp("linked_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    /** Su celular en E.164, para escribirle por WhatsApp (el de fuera; el del equipo tiene su cuenta). */
    phone: text("phone"),
    /**
     * Lo que la tienda le paga por cada entrega, en la unidad menor de la moneda de la tienda.
     * Null: sin pago por entrega (alguien del equipo, o aún no se acordó). Lo anota la tienda para
     * saber cuánto le debe; gestorIA no le paga ni lo descuenta de nada.
     */
    payCents: integer("pay_cents"),
    /** Si la clienta no estaba, el viaje se le paga igual. */
    failedTripPaid: boolean("failed_trip_paid").notNull().default(true),
    /**
     * Cuántas entregas lleva como mucho en una franja (Despachos táctil, decisión 21). Null: sin
     * cupo, y entonces nada avisa que está lleno. Avisa, no prohíbe: se le puede dar una más.
     */
    perSlot: smallint("per_slot"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("store_courier_name_check", sql`char_length(btrim(${table.name})) between 1 and 80`),
    check(
      "store_courier_pay_check",
      sql`(${table.payCents} is null or ${table.payCents} between 0 and 100000000) and (${table.phone} is null or ${table.phone} ~ '^[+][1-9][0-9]{6,14}$')`,
    ),
    check(
      "store_courier_per_slot_check",
      sql`${table.perSlot} is null or ${table.perSlot} between 1 and 99`,
    ),
    foreignKey({
      name: "store_courier_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "store_courier_user_fkey",
      columns: [table.userId],
      foreignColumns: [accountCopy.userId],
    }),
    unique("store_courier_store_id_key").on(table.storeId, table.id),
    // Una cuenta es un solo repartidor en cada tienda; un nombre externo, también.
    uniqueIndex("store_courier_user_uidx")
      .on(table.storeId, table.userId)
      .where(sql`user_id is not null`),
    uniqueIndex("store_courier_name_uidx")
      .on(table.storeId, sql`lower(btrim(${table.name}))`)
      .where(sql`user_id is null`),
  ],
)

/**
 * Los feriados de la tienda (Despachos táctil, decisión 21): los días que no reparte. Los marca la
 * tienda en Configuración › Entregas; Sofi no ofrece ese día y lo que ya salía ese día queda en
 * «Te toca» para pasarlo a otro. Uno por día; quitarlo lo borra.
 */
export const storeHoliday = pgTable(
  "store_holiday",
  {
    storeId: uuid("store_id").notNull(),
    /** El día, en el calendario de la tienda (ISO 8601). */
    day: date("day").notNull(),
    /** «Inmaculada Concepción», «Inventario». */
    name: text("name").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "store_holiday_pkey", columns: [table.storeId, table.day] }),
    check("store_holiday_name_check", sql`char_length(btrim(${table.name})) between 1 and 60`),
    foreignKey({
      name: "store_holiday_store_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * «Kevin no viene hoy» (Despachos táctil, decisión 20): un repartidor que falta un día. Lo marca
 * una persona al confirmar «Hacerlo así», con sus entregas ya repartidas; ese día gestorIA no le
 * asigna nada. Uno por repartidor y día.
 */
export const courierAbsence = pgTable(
  "courier_absence",
  {
    storeId: uuid("store_id").notNull(),
    courierId: uuid("courier_id").notNull(),
    day: date("day").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "courier_absence_pkey",
      columns: [table.storeId, table.courierId, table.day],
    }),
    foreignKey({
      name: "courier_absence_courier_fkey",
      columns: [table.storeId, table.courierId],
      foreignColumns: [storeCourier.storeId, storeCourier.id],
    }).onDelete("cascade"),
  ],
)

/*
 * Los pedidos (paso B4 del lienzo B, tableros 2, 5 y 14): lo que se vendió, cómo se cobra y
 * cómo se entrega. Un pedido guarda una copia de lo que se acordó (nombres, precios, la forma
 * de entrega y el medio de pago): lo que cambie después en la configuración no lo toca.
 */

/**
 * Los estados de un pedido (tablero 2). «Pago por confirmar» nunca se muestra como pagado.
 * Uno que se paga al recibir empieza en `to_ship`: se cobra en la puerta.
 */
export const ORDER_STATES = [
  "to_pay",
  "to_confirm",
  "to_ship",
  "on_the_way",
  "delivered",
  "cancelled",
] as const
export type OrderState = (typeof ORDER_STATES)[number]

/** Por dónde llegó la venta. «otro» es la que llega por otro lado: una llamada o la tienda. */
export const ORDER_CHANNELS = ["whatsapp", "instagram", "messenger", "other"] as const
export type OrderChannel = (typeof ORDER_CHANNELS)[number]

export const saleOrder = pgTable(
  "sale_order",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** El número del pedido, seguido en cada tienda: no se reinicia aunque cambien las letras. */
    number: integer("number").notNull(),
    /**
     * Lo de la tienda el día en que nació el pedido, que no cambia después: lo copia la base al
     * crearlo (`sale_order_stamp`) y la aplicación no lo puede escribir ni cambiar. La moneda de
     * sus importes, el régimen de impuestos (solo de una tienda de Perú; nulo: no lo había dicho) y
     * las letras de su número.
     */
    currency: text("currency"),
    taxRegime: text("tax_regime").$type<TaxRegime>(),
    numberPrefix: text("number_prefix"),
    /** El número que ve la persona («CR-0142» o «0142»). */
    code: text("code")
      .generatedAlwaysAs(
        sql`coalesce(number_prefix || '-', '') || case when number < 10000 then lpad(number::text, 4, '0') else number::text end`,
      )
      .notNull(),
    state: text("state").$type<OrderState>().notNull(),
    channel: text("channel").$type<OrderChannel>().notNull(),
    /** La conversación de la que salió (B2); nulo si se anotó a mano. */
    conversationId: uuid("conversation_id"),
    /**
     * La ficha de la clienta (entrega 4, tablero 8). Nula en los pedidos de antes de Clientes, que
     * no se unen solos por el teléfono, y en los de «Probar a Sofi». El nombre y el teléfono de
     * abajo son la copia de lo que se acordó: corregir la ficha no los cambia.
     */
    customerId: uuid("customer_id"),
    /**
     * El encargo de Argos de la conversación en que Sofi lo armó (la campaña y su motivo): «Venta
     * de la campaña…» si se paga dentro de los 7 días del mensaje. Solo para medir y para Reportes:
     * el cobro de gestorIA no depende del origen del pedido.
     */
    argosBriefId: uuid("argos_brief_id"),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone"),
    address: text("address").notNull().default(""),
    notes: text("notes").notNull().default(""),
    /** La forma de entrega, copiada al armar el pedido. */
    deliveryMethodId: uuid("delivery_method_id"),
    deliveryName: text("delivery_name").notNull(),
    deliveryType: text("delivery_type").$type<DeliveryType>().notNull(),
    deliveryZone: text("delivery_zone"),
    /** Lo que costaba el envío y lo que paga el cliente: la diferencia la pone la tienda. */
    deliveryListCents: integer("delivery_list_cents").notNull(),
    deliveryCents: integer("delivery_cents").notNull(),
    /** El envío es gratis por la compra mínima de la forma de entrega, no por negociar. */
    deliveryFreeByPolicy: boolean("delivery_free_by_policy").notNull().default(false),
    /** El medio de pago, copiado al armar el pedido. */
    paymentMethodId: uuid("payment_method_id"),
    paymentName: text("payment_name").notNull(),
    paymentCollection: text("payment_collection").$type<PaymentCollection>().notNull(),
    paymentDetails: text("payment_details").notNull().default(""),
    /** Lo de los productos sin negociar (con su promoción), lo que paga y lo que cedió. */
    itemsAutoCents: integer("items_auto_cents").notNull(),
    subtotalCents: integer("subtotal_cents").notNull(),
    discountCents: integer("discount_cents").notNull().default(0),
    giftCents: integer("gift_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    /** El margen que había hasta los mínimos y cuánto se usó (tablero 14: todo queda escrito). */
    marginCents: integer("margin_cents").notNull().default(0),
    marginUsedCents: integer("margin_used_cents").notNull().default(0),
    /** Un precio negociado vale 24 horas: si no paga antes, vence. Nulo sin negociar. */
    priceExpiresAt: timestamp("price_expires_at", { withTimezone: true }),
    deliverOn: date("deliver_on"),
    /**
     * La franja del día en que sale (Despachos), copiada de las de la tienda: de `slot_start` a
     * `slot_end`, en minutos desde las 00:00 de la tienda. Nulas: «Sin franja», sale igual.
     */
    slotStart: smallint("slot_start"),
    slotEnd: smallint("slot_end"),
    /** Quién lo lleva; nulo mientras nadie lo tiene asignado o si se recoge en la tienda. */
    courierId: uuid("courier_id"),
    courierLiveSince: timestamp("courier_live_since", { withTimezone: true }),
    /** Por agencia (tablero 17): con cuál va («Shalom», «Olva», «Marvisur» u otra escrita). */
    agency: text("agency"),
    /**
     * Un cambio o una devolución después de entregar (tablero 17, decisión 7): el pedido entregado
     * del que sale. Ese pedido no se toca; este lleva lo que se lleva (sus líneas), lo que vuelve
     * (`sale_order_return`), su entrega y su cobro.
     */
    exchangeOfId: uuid("exchange_of_id"),
    /**
     * Lo que vale lo que vuelve, a lo que se pagó: se descuenta del total. Un total bajo cero es lo
     * que la tienda devuelve (el saldo lo dice como «sobra» hasta que se anota la devolución).
     */
    returnCreditCents: integer("return_credit_cents").notNull().default(0),
    /** En el pedido de un cambio: el monto fijo por cambio que eligió la tienda (se suma al total). */
    exchangeFeeCents: integer("exchange_fee_cents").notNull().default(0),
    /**
     * El saldo a favor de la clienta que se usa en este pedido (lienzo de Pedidos, tablero 10;
     * dinero): sale de uno de sus saldos (`customer_credit`) y se descuenta del total, como lo que
     * vuelve de un cambio. La base no deja usar más de lo que queda, ni uno vencido ni de otra
     * clienta. Si el pedido se anula, vuelve a ser suyo.
     */
    creditId: uuid("credit_id"),
    creditCents: integer("credit_cents").notNull().default(0),
    /** El número de envío de la agencia, si lo hay: se puede anotar después de salir. */
    tracking: text("tracking"),
    /** El link de pago vigente: su dirección, su referencia en el proveedor y cuándo vence. */
    linkUrl: text("link_url"),
    linkRef: text("link_ref"),
    linkExpiresAt: timestamp("link_expires_at", { withTimezone: true }),
    /**
     * Por cuánto es el link vigente: el total, o lo que falta si se cobra el resto de un pago que
     * no alcanzó (decisión 25 del lienzo de Pedidos). Nulo en los links de antes: eran por el total.
     */
    linkCents: integer("link_cents"),
    /**
     * El pago contra entrega (lienzo de Pedidos, tablero 12): con cuánto dijo la clienta que paga en
     * efectivo («pago con 300», decisión 5), para que el repartidor lleve su vuelto. El vuelto no se
     * guarda: es esto menos lo que falta cobrar (`on-delivery.ts`). Nulo: no lo dijo.
     */
    paysWithCents: integer("pays_with_cents"),
    /**
     * Lo que la política de la tienda pide adelantar con el link antes de que salga un pedido al
     * recibir (el envío o la mitad); 0: nada. Mientras no lo paga, el pedido está por pagar.
     */
    advanceCents: integer("advance_cents").notNull().default(0),
    /**
     * Hasta cuándo está separado lo que lleva (lienzo de Pedidos, tablero 5): las horas de su tienda
     * (`store.hold_hours`) desde que se anota, o lo que vale el precio negociado si vence antes.
     * Mientras esté por pagar (o espere que una persona confirme su captura), no se le vende a otra
     * clienta, sin moverlo en el kardex. Al vencer sin pago, gestorIA lo anula sola. Nulo: no
     * separa (al recibir, de prueba y los de antes).
     */
    heldUntil: timestamp("held_until", { withTimezone: true }),
    /** La publicación de Meta por la que llegó la clienta, si entró por su link. */
    promotionPostId: uuid("promotion_post_id"),
    /**
     * «Se lo di a…» (tablero 5): cuándo y quién lo empacó y se lo dio a quien lo lleva, o lo dejó
     * listo para la agencia o para que lo recojan. Es lo que lo pasa de «Preparando» a «Por salir»,
     * sin un estado nuevo. Se borra si vuelve atrás («Pasar a…», «No se entregó», «Cambiar», otro
     * repartidor) o con «Deshacer».
     */
    packedAt: timestamp("packed_at", { withTimezone: true }),
    packedBy: text("packed_by"),
    cancelReason: text("cancel_reason"),
    /**
     * Lo que la tienda se queda de lo pagado al anular (dinero; lienzo de pasarelas, tablero 16):
     * solo el adelanto de un pedido al recibir que no se entregó porque no lo quiso o no pagó, según
     * su regla (`store_on_delivery_policy.advance_on_failure`). Se fija al anular y no cambia. Lo
     * demás de lo pagado falta devolverlo (`order_balance.over_cents`).
     */
    keptCents: integer("kept_cents").notNull().default(0),
    /**
     * Salió de «Probar a Sofi» (B5): es un pedido de verdad para ver el recorrido, pero no mueve
     * el stock, no crea un link de pago real y no cuenta en Reportes ni en Argos.
     */
    test: boolean("test").notNull().default(false),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("sale_order_state_check", inList("state", ORDER_STATES)),
    check("sale_order_channel_check", inList("channel", ORDER_CHANNELS)),
    check("sale_order_number_check", sql`${table.number} > 0`),
    check(
      "sale_order_stamp_check",
      sql`(${table.currency} is null or ${table.currency} ~ '^[A-Z]{3}$') and (${table.numberPrefix} is null or ${table.numberPrefix} ~ '^[A-Z]{2,4}$')`,
    ),
    check("sale_order_tax_regime_check", inList("tax_regime", TAX_REGIMES)),
    check(
      "sale_order_customer_check",
      sql`char_length(btrim(${table.customerName})) between 1 and 120 and (${table.customerPhone} is null or char_length(${table.customerPhone}) <= 30) and char_length(${table.address}) <= 300 and char_length(${table.notes}) <= 500`,
    ),
    check("sale_order_payment_collection_check", inList("payment_collection", PAYMENT_COLLECTIONS)),
    check(
      "sale_order_amounts_check",
      sql`${table.deliveryCents} between 0 and ${table.deliveryListCents} and ${table.subtotalCents} >= 0 and ${table.discountCents} >= 0 and ${table.giftCents} >= 0 and ${table.totalCents} = ${table.subtotalCents} + ${table.deliveryCents} + ${table.exchangeFeeCents} - ${table.returnCreditCents} - ${table.creditCents} and ${table.marginUsedCents} between 0 and ${table.marginCents}`,
    ),
    check(
      "sale_order_credit_check",
      sql`${table.creditCents} >= 0 and (${table.creditId} is null) = (${table.creditCents} = 0) and (${table.creditId} is null or ${table.exchangeOfId} is null)`,
    ),
    // Solo un cambio descuenta lo que vuelve, y nunca sale de sí mismo.
    check(
      "sale_order_exchange_check",
      sql`${table.returnCreditCents} >= 0 and (${table.exchangeOfId} is not null or ${table.returnCreditCents} = 0) and ${table.exchangeFeeCents} >= 0 and (${table.exchangeOfId} is not null or ${table.exchangeFeeCents} = 0) and (${table.exchangeOfId} is null or ${table.exchangeOfId} <> ${table.id})`,
    ),
    check(
      "sale_order_cancel_check",
      sql`(${table.state} = 'cancelled') = (${table.cancelReason} is not null) and (${table.cancelReason} is null or char_length(btrim(${table.cancelReason})) between 3 and 300)`,
    ),
    check(
      "sale_order_kept_check",
      sql`${table.keptCents} >= 0 and (${table.keptCents} = 0 or ${table.state} = 'cancelled')`,
    ),
    check(
      "sale_order_tracking_check",
      sql`${table.tracking} is null or char_length(${table.tracking}) between 1 and 80`,
    ),
    check(
      "sale_order_slot_check",
      sql`(${table.slotStart} is null) = (${table.slotEnd} is null) and (${table.slotStart} is null or (${table.slotStart} >= 0 and ${table.slotStart} < ${table.slotEnd} and ${table.slotEnd} <= 1440))`,
    ),
    check(
      "sale_order_packed_check",
      sql`(${table.packedAt} is null) = (${table.packedBy} is null) and (${table.linkCents} is null or ${table.linkCents} > 0)`,
    ),
    check(
      "sale_order_on_delivery_check",
      sql`(${table.paysWithCents} is null or ${table.paysWithCents} > 0) and ${table.advanceCents} >= 0 and (${table.advanceCents} = 0 or ${table.paymentCollection} = 'on_delivery')`,
    ),
    check(
      "sale_order_agency_check",
      sql`${table.agency} is null or char_length(btrim(${table.agency})) between 1 and 60`,
    ),
    // El repartidor, de la misma tienda.
    foreignKey({
      name: "sale_order_courier_fkey",
      columns: [table.storeId, table.courierId],
      foreignColumns: [storeCourier.storeId, storeCourier.id],
    }),
    index("sale_order_deliver_on_idx").on(table.storeId, table.deliverOn),
    foreignKey({
      name: "sale_order_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    unique("sale_order_store_id_key").on(table.storeId, table.id),
    // Los pedidos de prueba llevan su propia numeración: una prueba no gasta el número de una venta.
    uniqueIndex("sale_order_number_key")
      .on(table.storeId, table.number)
      .where(sql`not ${table.test}`),
    uniqueIndex("sale_order_test_number_key")
      .on(table.storeId, table.number)
      .where(sql`${table.test}`),
    // La conversación de la que salió, de la misma tienda (B5).
    foreignKey({
      name: "sale_order_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }),
    index("sale_order_conversation_idx").on(table.conversationId),
    index("sale_order_state_idx").on(table.storeId, table.state, table.createdAt),
    // Lo que la vuelta de gestorIA mira cada pocos minutos: lo separado que vence.
    index("sale_order_held_idx")
      .on(table.heldUntil)
      .where(sql`state in ('to_pay', 'to_confirm') and held_until is not null`),
    // La ficha de la misma tienda (entrega 4).
    foreignKey({
      name: "sale_order_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }),
    index("sale_order_customer_idx").on(table.customerId, table.createdAt),
    // El pedido entregado del que sale un cambio, de la misma tienda (tablero 17).
    foreignKey({
      name: "sale_order_exchange_fkey",
      columns: [table.storeId, table.exchangeOfId],
      foreignColumns: [table.storeId, table.id],
    }),
    index("sale_order_exchange_idx").on(table.exchangeOfId),
    // El saldo a favor que usa es de la misma tienda: su llave (`sale_order_credit_fkey`) va en
    // `0101_reglas_cambios_y_devoluciones.sql`, porque aquí se referirían una a la otra.
    index("sale_order_credit_idx").on(table.creditId).where(sql`credit_id is not null`),
  ],
)

/** Una línea del pedido: una variante, con su precio de lista, el sin negociar, el mínimo y el acordado. */
export const saleOrderLine = pgTable(
  "sale_order_line",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    position: smallint("position").notNull(),
    productId: uuid("product_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    productName: text("product_name").notNull(),
    variantName: text("variant_name").notNull(),
    sku: text("sku").notNull(),
    quantity: integer("quantity").notNull(),
    /** El precio de lista de la variante. */
    listUnitCents: integer("list_unit_cents").notNull(),
    /** El mejor precio sin negociar: la promoción o el precio por cantidad, sin sumarlos. */
    autoUnitCents: integer("auto_unit_cents").notNull(),
    unitCostCents: integer("unit_cost_cents"),
    costCaptured: boolean("cost_captured").notNull().default(false),
    promotionId: uuid("promotion_id"),
    promotionName: text("promotion_name"),
    /** La garantía con que se vendió, copiada: cambiarla después no toca lo vendido. */
    warranty: jsonb("warranty").$type<SoldWarranty>(),
    /** La regla de cambios con que se vendió, copiada; nula en lo vendido antes de que existiera. */
    returnRule: jsonb("return_rule").$type<SoldReturnRule>(),
    /** Lo más bajo a lo que se puede vender: el mínimo del producto, o el sin negociar si no hay. */
    floorUnitCents: integer("floor_unit_cents").notNull(),
    /** El acordado; 0 si va de regalo. */
    unitCents: integer("unit_cents").notNull(),
    gift: boolean("gift").notNull().default(false),
  },
  (table) => [
    check("sale_order_line_quantity_check", sql`${table.quantity} between 1 and 1000`),
    check(
      "sale_order_line_price_check",
      sql`${table.floorUnitCents} <= ${table.autoUnitCents} and ${table.autoUnitCents} <= ${table.listUnitCents} and (case when ${table.gift} then ${table.unitCents} = 0 else ${table.unitCents} between ${table.floorUnitCents} and ${table.autoUnitCents} end)`,
    ),
    foreignKey({
      name: "sale_order_line_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "sale_order_line_variant_fkey",
      columns: [table.storeId, table.variantId],
      foreignColumns: [productVariant.storeId, productVariant.id],
    }),
    index("sale_order_line_order_idx").on(table.orderId, table.position),
    index("sale_order_line_variant_idx").on(table.variantId),
  ],
)

/**
 * Lo que vuelve en un cambio o una devolución (tablero 17): una variante del pedido entregado, con
 * cuánto vuelve, a cuánto se pagó cada una (lo que se descuenta) y por qué. Entra al stock como
 * «devolución» cuando llega a la tienda: al marcar «Entregado» el cambio (`returned_at`).
 */
/** Cómo llegó lo que volvió, al revisarlo: se puede vender, dañado o garantía con el proveedor. */
export const RETURN_OUTCOMES = ["sellable", "damaged", "warranty"] as const
export type ReturnOutcome = (typeof RETURN_OUTCOMES)[number]

export const saleOrderReturn = pgTable(
  "sale_order_return",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** El pedido del cambio (el nuevo), no el entregado. */
    orderId: uuid("order_id").notNull(),
    position: smallint("position").notNull(),
    productId: uuid("product_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    productName: text("product_name").notNull(),
    variantName: text("variant_name").notNull(),
    sku: text("sku").notNull(),
    quantity: integer("quantity").notNull(),
    /** Lo que pagó por cada una en el pedido entregado (0 si fue de regalo). */
    unitCents: integer("unit_cents").notNull(),
    /** Por qué vuelve: «Le quedó chica», «Llegó fallado» u otro motivo escrito. */
    reason: text("reason").notNull(),
    /** Cuándo volvió a la tienda; nulo mientras no llega. */
    returnedAt: timestamp("returned_at", { withTimezone: true }),
    /**
     * La revisión de lo que volvió (lienzo de Pedidos, decisión 19), siempre de una persona: se
     * puede vender (vuelve al stock), dañado o garantía con el proveedor (no vuelven), con su
     * motivo. Nula mientras nadie lo revisa (y en los cambios de antes, que entraban al llegar).
     */
    outcome: text("outcome").$type<ReturnOutcome>(),
    outcomeNote: text("outcome_note"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  },
  (table) => [
    check("sale_order_return_quantity_check", sql`${table.quantity} between 1 and 1000`),
    check(
      "sale_order_return_review_check",
      sql`(${table.outcome} is null) = (${table.reviewedAt} is null) and (${table.reviewedAt} is null) = (${table.reviewedBy} is null) and (${table.outcome} is null or ${inList("outcome", RETURN_OUTCOMES)}) and (${table.outcome} is null or ${table.outcome} = 'sellable' or char_length(btrim(coalesce(${table.outcomeNote}, ''))) >= 3) and (${table.outcomeNote} is null or char_length(${table.outcomeNote}) <= 300) and (${table.outcome} is null or ${table.returnedAt} is not null)`,
    ),
    check("sale_order_return_price_check", sql`${table.unitCents} >= 0`),
    check(
      "sale_order_return_reason_check",
      sql`char_length(btrim(${table.reason})) between 3 and 120`,
    ),
    foreignKey({
      name: "sale_order_return_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "sale_order_return_variant_fkey",
      columns: [table.storeId, table.variantId],
      foreignColumns: [productVariant.storeId, productVariant.id],
    }),
    // Una fila por línea del pedido entregado que vuelve: una variante puede tener dos líneas con
    // precios distintos (un cambio la partió), y cada una vuelve a su precio exacto.
    uniqueIndex("sale_order_return_position_uidx").on(table.orderId, table.position),
    index("sale_order_return_variant_idx").on(table.variantId),
  ],
)

/** Cómo va un pago anotado: espera a una persona, confirmado o no coincide. */
export const ORDER_PAYMENT_STATES = ["to_confirm", "confirmed", "mismatch"] as const
export type OrderPaymentState = (typeof ORDER_PAYMENT_STATES)[number]

/**
 * Un pago de un pedido: por el link (lo confirma el proveedor), una captura o al recibir. Un
 * pedido acepta varios (el pago en partes, ADR 0222): cada uno con su medio y su estado.
 */
export const orderPayment = pgTable(
  "order_payment",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    kind: text("kind").$type<PaymentCollection>().notNull(),
    status: text("status").$type<OrderPaymentState>().notNull(),
    amountCents: integer("amount_cents").notNull(),
    /**
     * Con qué pagó: el medio de pago de la tienda, copiado al anotarlo como se copia en el pedido
     * («Yape», «Efectivo al recibir»), y su tipo de UN/CEFACT 4461 («1», otro, si ya no se sabe).
     */
    methodName: text("method_name").notNull(),
    methodType: text("method_type").$type<PaymentTypeCode>().notNull(),
    /** El número de operación que se ve en la captura. */
    operation: text("operation"),
    /** El proveedor del link y su número de pago: un mismo pago no se anota dos veces. */
    provider: text("provider"),
    providerRef: text("provider_ref"),
    /**
     * La captura (o la foto del voucher): en el bucket de las clientas (`photo_key`, ADR 0246), en
     * la carpeta de la clienta del pedido. `photo` es lo de antes, que el servidor muda solo al
     * arrancar y se borra en otra entrega.
     */
    photoType: text("photo_type").$type<ReceiptType>(),
    photo: bytea("photo"),
    photoKey: text("photo_key"),
    /**
     * La huella de la captura (SHA-256 de la imagen, 32 bytes): la misma imagen anotada en otro
     * pedido se avisa sin ningún modelo. La calcula el servidor al guardarla (la imagen ya no está
     * en la base) y la base pide que toda captura la tenga.
     */
    photoSha256: bytea("photo_sha256"),
    /** Por qué no coincide, o lo que anotó el sistema. */
    note: text("note"),
    /**
     * Lo cobrado en la puerta queda a nombre de quien llevó el pedido, no de quien tocó el botón
     * (tablero 6): su efectivo es el que entrega en Caja. Nulo si no lo llevaba nadie (un recojo).
     */
    courierId: uuid("courier_id"),
    /** Quién lo anotó; nulo si llegó del proveedor del link. */
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /**
     * Lo que se anotó de una captura confirmada por menos («¿Cuánto llegó?», decisión 25 del lienzo
     * de Pedidos): el monto queda en lo que llegó y esto guarda lo anotado, para que «Deshacer» lo
     * devuelva. Nulo si se confirmó lo anotado.
     */
    notedCents: integer("noted_cents"),
    /**
     * Pago en la puerta con el POS de la tienda entregado sin foto del voucher (lienzo «Cobros en
     * tres formas»): se entrega igual y Caja lo muestra como «Sin foto del voucher» para revisarlo
     * con el POS. Solo aplica a pagos `on_delivery` con tarjeta (`method_type = '48'`) sin foto.
     */
    missingVoucherPhoto: boolean("missing_voucher_photo").notNull().default(false),
  },
  (table) => [
    check("order_payment_kind_check", inList("kind", PAYMENT_COLLECTIONS)),
    check(
      "order_payment_missing_voucher_check",
      sql`not ${table.missingVoucherPhoto} or (${table.kind} = 'on_delivery' and ${table.methodType} = '48' and ${table.photoType} is null)`,
    ),
    check(
      "order_payment_noted_check",
      sql`${table.notedCents} is null or (${table.notedCents} > ${table.amountCents} and ${table.status} = 'confirmed')`,
    ),
    check("order_payment_status_check", inList("status", ORDER_PAYMENT_STATES)),
    check("order_payment_amount_check", sql`${table.amountCents} >= 0`),
    check(
      "order_payment_method_check",
      sql`char_length(btrim(${table.methodName})) between 1 and 80 and ${inList("method_type", PAYMENT_TYPE_CODES)}`,
    ),
    check(
      "order_payment_texts_check",
      sql`(${table.operation} is null or char_length(${table.operation}) between 1 and 60) and (${table.note} is null or char_length(${table.note}) <= 300)`,
    ),
    check(
      "order_payment_photo_check",
      sql`(${table.photo} is null and ${table.photoKey} is null) = (${table.photoType} is null) and not (${table.photo} is not null and ${table.photoKey} is not null) and (${table.photoSha256} is null) = (${table.photoType} is null) and (${table.photoSha256} is null or octet_length(${table.photoSha256}) = 32) and (${table.photoType} is null or ${inList("photo_type", RECEIPT_TYPES)}) and (${table.photo} is null or octet_length(${table.photo}) between 1 and ${sql.raw(String(MAX_PHOTO_BYTES))}) and (${table.photoKey} is null or ${table.photoKey} ~ '^[a-z0-9/-]{1,200}$')`,
    ),
    check(
      "order_payment_reviewed_check",
      sql`(${table.status} = 'to_confirm') = (${table.reviewedAt} is null) and (${table.status} <> 'mismatch' or char_length(btrim(coalesce(${table.note}, ''))) >= 3)`,
    ),
    foreignKey({
      name: "order_payment_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    unique("order_payment_store_id_key").on(table.storeId, table.id),
    foreignKey({
      name: "order_payment_courier_fkey",
      columns: [table.storeId, table.courierId],
      foreignColumns: [storeCourier.storeId, storeCourier.id],
    }),
    uniqueIndex("order_payment_provider_uidx")
      .on(table.storeId, table.provider, table.providerRef)
      .where(sql`provider_ref is not null`),
    index("order_payment_order_idx").on(table.orderId, table.createdAt),
    index("order_payment_photo_idx")
      .on(table.storeId, table.photoSha256)
      .where(sql`photo_sha256 is not null`),
    index("order_payment_operation_idx")
      .on(table.storeId, table.operation)
      .where(sql`operation is not null`),
  ],
)

/** Cómo terminó la lectura de una captura: se leyó, o no se pudo (se mira a mano). */
export const PAYMENT_CHECK_OUTCOMES = ["read", "unreadable"] as const
export type PaymentCheckOutcome = (typeof PAYMENT_CHECK_OUTCOMES)[number]

/**
 * La lectura de una captura (mesa «Imágenes en gestorIA»): un aviso para quien confirma, nunca una
 * confirmación. El modelo la lee a ciegas, sin saber lo anotado: el monto, la fecha, si es un pago
 * hecho y si va al titular del medio de la tienda (eso lo compara el código al leer). Lo leído no
 * vuelve al navegador: la API dice solo qué se ve distinto. Solo se agrega, y la escribe el sistema
 * (el pago no cambia después de anotado, `order_payment_step`); una por pago.
 */
export const orderPaymentCheck = pgTable(
  "order_payment_check",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
    outcome: text("outcome").$type<PaymentCheckOutcome>().notNull(),
    /** Si la imagen parece un pago hecho (y no un QR, un chat o un pago por hacer). */
    isPayment: boolean("is_payment"),
    /** El monto que se ve, en céntimos; nulo si no se ve. */
    amountCents: integer("amount_cents"),
    /** El día que se ve (AAAA-MM-DD); nulo si no se ve. */
    paidOn: text("paid_on"),
    /** Si va al titular del medio: nulo si el medio no tiene titular o no se ve a quién. */
    toHolder: boolean("to_holder"),
    /** El modelo que la leyó, como en cada respuesta de Sofi. */
    model: text("model"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("order_payment_check_outcome_check", inList("outcome", PAYMENT_CHECK_OUTCOMES)),
    check(
      "order_payment_check_read_check",
      sql`(${table.paidOn} is null or ${table.paidOn} ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') and (${table.amountCents} is null or ${table.amountCents} >= 0)`,
    ),
    foreignKey({
      name: "order_payment_check_payment_fkey",
      columns: [table.storeId, table.paymentId],
      foreignColumns: [orderPayment.storeId, orderPayment.id],
    }).onDelete("cascade"),
    uniqueIndex("order_payment_check_payment_uidx").on(table.paymentId),
  ],
)

/**
 * El dinero que la tienda devolvió (tablero 17): lo que sobra de un pedido (un cambio que cuesta
 * menos, una devolución o un pago doble), con su medio, quién lo devolvió y cuándo. gestorIA no
 * mueve el dinero: anota lo que la persona devolvió desde su app. Solo se agrega.
 */
export const REFUND_STATUSES = ["in_progress", "done", "rejected"] as const
export type RefundStatus = (typeof REFUND_STATUSES)[number]

export const orderRefund = pgTable(
  "order_refund",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** Con qué lo devolvió: el medio de pago de la tienda, copiado («Plin»), y su tipo de UN/CEFACT 4461. */
    methodName: text("method_name").notNull(),
    methodType: text("method_type").$type<PaymentTypeCode>().notNull(),
    /**
     * Lo que se devolvió como saldo a favor (lienzo de Pedidos, tablero 10): no salió dinero de la
     * tienda, queda en la ficha de la clienta para su próxima compra. Nulo: se devolvió dinero.
     */
    creditId: uuid("credit_id"),
    /** Lo que devolvió la pasarela sola: el proveedor y su número de devolución. */
    provider: text("provider").$type<PaymentLinkProvider>(),
    providerRef: text("provider_ref"),
    /**
     * «en_curso»: la pasarela lo está devolviendo, o no se sabe si lo devolvió (el saldo único ya no
     * dice que falta devolverlo, ni que se devolvió). «hecha»: salió. «rechazada»: no salió (queda en
     * la historia, sin contar). Lo anotado a mano y el saldo a favor nacen hechos.
     */
    status: text("status").$type<RefundStatus>().notNull().default("done"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("order_refund_amount_check", sql`${table.amountCents} > 0`),
    check(
      "order_refund_source_check",
      sql`(${table.providerRef} is null or ${table.provider} is not null) and (${table.creditId} is null or ${table.provider} is null) and (${table.providerRef} is null or char_length(${table.providerRef}) between 1 and 80) and ${inList("status", REFUND_STATUSES)} and (${table.status} <> 'in_progress' or (${table.provider} is not null and ${table.providerRef} is null))`,
    ),
    // Una devolución por la pasarela en curso a la vez por pedido.
    uniqueIndex("order_refund_in_progress_uidx")
      .on(table.orderId)
      .where(sql`status = 'in_progress'`),
    foreignKey({
      name: "order_refund_credit_fkey",
      columns: [table.storeId, table.creditId],
      foreignColumns: [customerCredit.storeId, customerCredit.id],
    }),
    // La pasarela devuelve una vez: el mismo número de devolución no se anota dos veces.
    uniqueIndex("order_refund_provider_uidx")
      .on(table.storeId, table.provider, table.providerRef)
      .where(sql`provider_ref is not null`),
    check(
      "order_refund_method_check",
      sql`char_length(btrim(${table.methodName})) between 1 and 80 and ${inList("method_type", PAYMENT_TYPE_CODES)}`,
    ),
    foreignKey({
      name: "order_refund_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    index("order_refund_order_idx").on(table.orderId, table.createdAt),
    index("order_refund_store_idx").on(table.storeId, table.createdAt),
  ],
)

/**
 * «Recibí» en Caja (tableros 6 y 23): una persona de la tienda recibe el efectivo que cobró un
 * repartidor (o el que se cobró en la tienda, sin repartidor). Queda lo que debía entregar, lo
 * que recibió y, si no cuadra, por qué. Solo se agrega: no se corrige ni se borra.
 */
export const cashHandover = pgTable(
  "cash_handover",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** De quién lo recibe; nulo: lo cobrado en la tienda, sin repartidor. */
    courierId: uuid("courier_id"),
    /** La suma de lo que cobró en efectivo: los pagos de `cash_handover_payment`. */
    expectedCents: integer("expected_cents").notNull(),
    receivedCents: integer("received_cents").notNull(),
    /**
     * El cierre del repartidor (lienzo de Pedidos, tablero 12; decisión 9): lo que cobró con POS y
     * con Yape o Plin, como estaba al recibirlo. No entra a la caja (va a la cuenta): queda para que
     * el cierre diga lo mismo después.
     */
    posCents: integer("pos_cents").notNull().default(0),
    walletCents: integer("wallet_cents").notNull().default(0),
    /** Por qué no cuadra; obligatorio si lo recibido no es lo esperado. */
    note: text("note"),
    receivedBy: text("received_by").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "cash_handover_amounts_check",
      sql`${table.expectedCents} >= 0 and ${table.receivedCents} >= 0 and ${table.posCents} >= 0 and ${table.walletCents} >= 0`,
    ),
    check(
      "cash_handover_note_check",
      sql`(${table.note} is null or char_length(btrim(${table.note})) between 3 and 300) and (${table.receivedCents} = ${table.expectedCents} or ${table.note} is not null)`,
    ),
    foreignKey({
      name: "cash_handover_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "cash_handover_courier_fkey",
      columns: [table.storeId, table.courierId],
      foreignColumns: [storeCourier.storeId, storeCourier.id],
    }),
    unique("cash_handover_store_id_key").on(table.storeId, table.id),
    index("cash_handover_store_idx").on(table.storeId, table.receivedAt),
  ],
)

/** Qué pagos en efectivo entraron en cada «Recibí»: cada uno, una sola vez. */
export const cashHandoverPayment = pgTable(
  "cash_handover_payment",
  {
    storeId: uuid("store_id").notNull(),
    handoverId: uuid("handover_id").notNull(),
    paymentId: uuid("payment_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.paymentId] }),
    foreignKey({
      name: "cash_handover_payment_handover_fkey",
      columns: [table.storeId, table.handoverId],
      foreignColumns: [cashHandover.storeId, cashHandover.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "cash_handover_payment_payment_fkey",
      columns: [table.storeId, table.paymentId],
      foreignColumns: [orderPayment.storeId, orderPayment.id],
    }).onDelete("cascade"),
    index("cash_handover_payment_handover_idx").on(table.handoverId),
  ],
)

/**
 * El saldo de cada pedido (ADR 0222), calculado en un solo lugar: esta vista, que leen el pedido,
 * las listas, Reportes, Argos y Sofi. Lo pagado es lo confirmado menos lo devuelto
 * (`order_refund`). Falta cobrar = total − pagado − por confirmar (nunca menos de 0, y 0 si se
 * anuló). «Pagado» es no deber nada con todo confirmado; lo pagado que pasa del total sobra: un
 * pago doble, o lo que la tienda devuelve de un cambio o una devolución (tablero 17). La vista
 * corre con los permisos de quien la lee (`security_invoker`): cada tienda ve solo lo suyo, con
 * las reglas de sus tablas. Se crea a mano en `0016_el_saldo_y_el_pago_en_partes.sql` y suma lo
 * devuelto en `0032_el_dinero_devuelto.sql`; los cargos (el viaje que no se entregó), en
 * `0104_el_cargo_del_viaje_y_el_cierre.sql` (sin los perdonados desde `0106_perdonar_el_cargo.sql`):
 * falta cobrar = total + cargos − pagado − por confirmar.
 */
export const orderBalance = pgView("order_balance", {
  orderId: uuid("order_id").notNull(),
  storeId: uuid("store_id").notNull(),
  totalCents: integer("total_cents").notNull(),
  confirmedCents: integer("confirmed_cents").notNull(),
  pendingCents: integer("pending_cents").notNull(),
  dueCents: integer("due_cents").notNull(),
  overCents: integer("over_cents").notNull(),
  paid: boolean("paid").notNull(),
  /** Lo que la tienda devolvió. */
  refundedCents: integer("refunded_cents").notNull(),
  /** Lo que la pasarela está devolviendo (o no se sabe si devolvió): ni falta ni se devolvió. */
  refundingCents: integer("refunding_cents").notNull(),
  /**
   * Los cargos que se cobran (`order_charge`: el viaje que no se entregó), sin los perdonados
   * (`order_charge_waiver`); 0 si se anuló, porque un pedido anulado no cobra su cargo. No son
   * venta: no van en el total.
   */
  chargesCents: integer("charges_cents").notNull(),
}).existing()

/**
 * Lo que pasó con cada pedido, con quién y cuándo (tablero 2: «cada estado dice quién lo
 * cambió y cuándo»). También los avisos al cliente: hoy no salen (WhatsApp llega con B2) y
 * quedan aquí con lo que dirían. Solo se agrega.
 */
export const ORDER_EVENT_ACTIONS = [
  "created",
  "link",
  "proof",
  "payment_confirmed",
  "payment_mismatch",
  "payment_link",
  "shipped",
  "delivered",
  "cancelled",
  "notice",
  // Corregir sin anular (entrega 2 del lienzo «gestorIA como odentIA»): cambiar el pedido, que
  // volvió sin entregar, pasarlo a otro día y deshacer la confirmación de un pago.
  "changed",
  "not_delivered",
  "rescheduled",
  "payment_undone",
  // Despachos (entrega 3): quién lo lleva, y con qué agencia y número de envío.
  "courier",
  "shipping",
  // Cambios y devoluciones (entrega 8, tablero 17): en el pedido entregado, el cambio que salió de él;
  // y el dinero que la tienda devolvió de lo que sobra.
  "exchange",
  "money_refunded",
  // El pedido por dentro (lienzo de Pedidos, tableros 5 y 14): el día de la entrega pasa solo a
  // «Preparando», «Se lo di a…» y su «Deshacer», y Sofi le cobra a la clienta lo que falta.
  "preparing",
  "packed",
  "packing_undone",
  "balance_request",
  // Cambios y devoluciones con la política de la tienda (lienzo de Pedidos, tableros 10 y 11): cada
  // paso del caso, en el pedido entregado (`detail.step`).
  "return_case",
  // El pago contra entrega (lienzo de Pedidos, tablero 12): con cuánto paga, lo que volvió a la
  // tienda con quien lo llevaba (al recibirlo Caja) y el recordatorio del día con su link.
  "pays_with",
  "back_at_store",
  "payment_reminder",
  // «Perdonar el cargo» del viaje (dinero): con su motivo escrito; el cargo queda.
  "charge_waived",
  // Imágenes (mesa del 27 nov): «Corregir lo anotado» en un pago por confirmar.
  "payment_corrected",
  // Las reglas de los pagos (lienzo de pasarelas, tableros 15 y 14): la captura que nadie revisó en
  // 30 minutos (gestorIA lo recuerda a quien confirma pagos) y la factura de la clienta (pedida,
  // corregida o emitida, `detail.step`).
  "proof_waiting",
  "invoice",
] as const
export type OrderEventAction = (typeof ORDER_EVENT_ACTIONS)[number]

export const orderEvent = pgTable(
  "order_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    /** El orden en que pasó: varias cosas en un mismo paso comparten la hora. */
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    /** Quién lo hizo; nulo si fue el proveedor del link. */
    actorUserId: text("actor_user_id"),
    action: text("action").$type<OrderEventAction>().notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    /**
     * Lo que gestorIA o Sofi hacen solas lleva su clave («preparando:2026-11-28», «recordatorio:…»):
     * con ella, cada cosa pasa una sola vez en un pedido aunque la vuelta corra otra vez. Lo que hace
     * una persona no lleva clave.
     */
    autoKey: text("auto_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("order_event_action_check", inList("action", ORDER_EVENT_ACTIONS)),
    uniqueIndex("order_event_auto_key_uidx").on(table.orderId, table.autoKey),
    foreignKey({
      name: "order_event_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    index("order_event_order_idx").on(table.orderId, table.createdAt),
  ],
)

/** Un cobro iniciado desde el carrito. Un resultado incierto sigue ocupando el lugar del intento abierto. */
export const PAYMENT_ATTEMPT_STATUSES = ["open", "paid", "cancelled", "expired", "unknown"] as const
export const paymentAttempt = pgTable(
  "payment_attempt",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    provider: text("provider").$type<PaymentLinkProvider>().notNull(),
    providerRef: text("provider_ref"),
    /**
     * Los números anteriores del mismo intento (Izipay abre cada ventana con su número): se siguen
     * consultando, por si la clienta pagó en una ventana vieja y el aviso no llegó.
     */
    previousRefs: text("previous_refs").array().notNull().default(sql`'{}'::text[]`),
    checkoutUrl: text("checkout_url"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    status: text("status").$type<(typeof PAYMENT_ATTEMPT_STATUSES)[number]>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "payment_attempt_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }),
    uniqueIndex("payment_attempt_active_uidx")
      .on(table.orderId)
      .where(sql`status in ('open', 'unknown')`),
    uniqueIndex("payment_attempt_provider_uidx").on(
      table.storeId,
      table.provider,
      table.providerRef,
    ),
    check("payment_attempt_amount_check", sql`amount_cents > 0 and currency ~ '^[A-Z]{3}$'`),
    check("payment_attempt_status_check", inList("status", PAYMENT_ATTEMPT_STATUSES)),
  ],
)

/**
 * El modo de la pasarela (tablero 6): «prueba» cobra con dinero de prueba (las credenciales de
 * prueba del proveedor) y solo el link de S/ 1 de la tienda; «real» cobra los pedidos.
 */
export const PAYMENT_LINK_MODES = ["test", "live"] as const
export type PaymentLinkMode = (typeof PAYMENT_LINK_MODES)[number]

/**
 * Cómo se conectó la pasarela: «cuenta», entrando a la cuenta del proveedor con la aplicación de
 * gestorIA (OAuth, se renueva sola); «claves», con el Access Token que la tienda copió de su propia
 * aplicación en el proveedor (no vence ni se renueva; se revisa una vez al día que siga valiendo).
 */
export const PAYMENT_LINK_CONNECTIONS = ["account", "keys"] as const
export type PaymentLinkConnection = (typeof PAYMENT_LINK_CONNECTIONS)[number]

/**
 * La cuenta del proveedor del link de pago de la tienda, con sus credenciales cifradas
 * (`secrets.ts` de la API). Nunca vuelven al navegador: la pantalla solo sabe si está conectada,
 * en qué modo y con qué cuenta (su correo a medias).
 *
 * Se conecta entrando a la cuenta del proveedor (OAuth): el token dura lo que dice el proveedor
 * (`expires_at`; Mercado Pago, 180 días) y se renueva antes con el `refresh_token`. Si el
 * proveedor avisa que la tienda quitó el permiso (y se comprueba), queda `revoked_at`. O con las
 * claves de la tienda (`connected_with`): su Access Token, que no vence; `checked_at` dice cuándo se
 * le preguntó al proveedor por última vez si lo sigue reconociendo.
 */
export const storePaymentLink = pgTable(
  "store_payment_link",
  {
    storeId: uuid("store_id").notNull(),
    provider: text("provider").$type<PaymentLinkProvider>().notNull(),
    /** El token de Mercado Pago o la llave secreta de Culqi (`sk_…`), cifrados. */
    accessTokenEnc: text("access_token_enc").notNull(),
    /**
     * La llave pública de Culqi (`pk_…`), cifrada como las demás aunque abre su ventana en la
     * página: no se muestra entera en la pantalla. Solo Culqi la tiene.
     */
    publicKeyEnc: text("public_key_enc"),
    /** Las formas de pago encendidas en la ventana de la pasarela; al conectar, solo la tarjeta. */
    methods: text("methods")
      .array()
      .$type<GatewayMethod[]>()
      .notNull()
      .default(sql`'{card}'::text[]`),
    webhookSecretEnc: text("webhook_secret_enc"),
    refreshTokenEnc: text("refresh_token_enc"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    mode: text("mode").$type<PaymentLinkMode>().notNull().default("live"),
    /** La cuenta en el proveedor (su número), para reconocer el aviso de que se desvinculó. */
    providerUserId: text("provider_user_id"),
    /** Cómo se reconoce la cuenta sin mostrarla entera: «ro…@gmail.com». */
    accountLabel: text("account_label"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    connectedWith: text("connected_with")
      .$type<PaymentLinkConnection>()
      .notNull()
      .default("account"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /** Los últimos caracteres del token, para reconocer la cuenta sin mostrarla. */
    hint: text("hint").notNull(),
    connectedBy: text("connected_by").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Varias pasarelas por tienda, una de cada proveedor; cuál cobra lo dice `store.payment_provider`.
    primaryKey({ name: "store_payment_link_pkey", columns: [table.storeId, table.provider] }),
    check("store_payment_link_provider_check", inList("provider", PAYMENT_LINK_PROVIDERS)),
    check(
      "store_payment_link_public_key_check",
      sql`(${table.provider} in ('culqi', 'izipay')) = (${table.publicKeyEnc} is not null)`,
    ),
    check("store_payment_link_mode_check", inList("mode", PAYMENT_LINK_MODES)),
    check(
      "store_payment_link_methods_check",
      sql`cardinality(${table.methods}) >= 1 and ${table.methods} <@ array[${sql.raw(GATEWAY_METHODS.map((m) => `'${m}'`).join(","))}]::text[]`,
    ),
    check(
      "store_payment_link_connected_with_check",
      inList("connected_with", PAYMENT_LINK_CONNECTIONS),
    ),
    check("store_payment_link_hint_check", sql`char_length(${table.hint}) between 1 and 8`),
    check(
      "store_payment_link_label_check",
      sql`char_length(${table.accountLabel}) between 1 and 120`,
    ),
    index("store_payment_link_user_idx").on(table.provider, table.providerUserId),
    foreignKey({
      name: "store_payment_link_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Un intento de conectar la pasarela entrando a la cuenta (OAuth): el `state` que viaja al
 * proveedor (aquí solo su resumen SHA-256), quién lo empezó, en qué modo y el `code_verifier` de
 * PKCE (RFC 7636). Vale 10 minutos, lo que vale el código del proveedor, y se usa una sola vez.
 */
export const storePaymentLinkAttempt = pgTable(
  "store_payment_link_attempt",
  {
    stateHash: text("state_hash").primaryKey(),
    storeId: uuid("store_id").notNull(),
    provider: text("provider").$type<PaymentLinkProvider>().notNull(),
    mode: text("mode").$type<PaymentLinkMode>().notNull(),
    verifier: text("verifier").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (table) => [
    check("store_payment_link_attempt_provider_check", inList("provider", PAYMENT_LINK_PROVIDERS)),
    check("store_payment_link_attempt_mode_check", inList("mode", PAYMENT_LINK_MODES)),
    check("store_payment_link_attempt_hash_check", sql`${table.stateHash} ~ '^[0-9a-f]{64}$'`),
    foreignKey({
      name: "store_payment_link_attempt_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("store_payment_link_attempt_store_idx").on(table.storeId, table.createdAt),
  ],
)

/**
 * El link de prueba de S/ 1 (tablero 6): se paga con la tarjeta de prueba del proveedor y, como un
 * pedido, se da por pagado solo cuando el proveedor avisa y se le pregunta. No es un pedido: no
 * mueve stock ni cuenta en Reportes.
 */
export const storePaymentLinkTrial = pgTable(
  "store_payment_link_trial",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    provider: text("provider").$type<PaymentLinkProvider>().notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** El link de Mercado Pago; Culqi no tiene link: se paga en su ventana desde gestorIA. */
    url: text("url"),
    /** La preferencia de Mercado Pago; en Culqi, nula (el cargo queda en `payment_ref`). */
    ref: text("ref"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Lo que el proveedor dijo al preguntarle: cuándo entró, cuánto y con qué pago. */
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidCents: integer("paid_cents"),
    paymentRef: text("payment_ref"),
  },
  (table) => [
    check("store_payment_link_trial_provider_check", inList("provider", PAYMENT_LINK_PROVIDERS)),
    check("store_payment_link_trial_amount_check", sql`${table.amountCents} > 0`),
    check(
      "store_payment_link_trial_url_check",
      sql`(${table.provider} in ('culqi', 'izipay', 'niubiz') and ${table.url} is null and ${table.ref} is null) or (${table.provider} = 'mercadopago' and ${table.url} ~ '^https://' and ${table.ref} is not null)`,
    ),
    foreignKey({
      name: "store_payment_link_trial_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("store_payment_link_trial_store_idx").on(table.storeId, table.createdAt),
  ],
)

/*
 * Las clientas (entrega 4 de «gestorIA como odentIA», tablero 8): cada clienta es una ficha con
 * sus compras. La clienta es la persona: un pedido se suma a su ficha y nunca se abre otra a
 * sabiendas. Que dos fichas sean la misma lo decide una persona («¿Es la misma clienta?»), nunca
 * el teléfono ni el nombre: la base guarda lo que decidió y quién (ADR 0223).
 */

/**
 * Una clienta de la tienda: su nombre y su teléfono, como los anotó el equipo o los dio en el
 * chat, y «Lo que sabemos», una nota del equipo que la clienta no ve.
 *
 * Cuando una persona dice que dos fichas son la misma, la más nueva queda dentro de la más
 * antigua (`merged_into`): nada se mueve ni se borra, y «Separar» la deja sola otra vez. Una
 * ficha solo queda dentro de otra que no está dentro de una tercera (lo cuida la regla de la
 * base), así la clienta se lee de un solo paso.
 */
export const customer = pgTable(
  "customer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    name: text("name").notNull(),
    /** Tal como se escribió («+51 987 654 321»). */
    phone: text("phone"),
    /** Solo sus dígitos: para buscarla y para sugerir «¿Es la misma clienta?»; nunca une solo. */
    phoneDigits: text("phone_digits").generatedAlwaysAs(
      sql`nullif(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), '')`,
    ),
    /** «Lo que sabemos»: la nota del equipo, con quién la escribió y cuándo. */
    note: text("note").notNull().default(""),
    noteBy: text("note_by"),
    noteAt: timestamp("note_at", { withTimezone: true }),
    /** La ficha dentro de la que quedó porque una persona dijo que es la misma clienta. */
    mergedInto: uuid("merged_into"),
    /** Quién la abrió: una persona al anotar un pedido, o Sofi al armarlo en el chat. */
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "customer_texts_check",
      sql`char_length(btrim(${table.name})) between 1 and 120 and (${table.phone} is null or char_length(${table.phone}) between 1 and 30) and char_length(${table.note}) <= 1000`,
    ),
    check("customer_note_check", sql`(${table.noteAt} is null) = (${table.noteBy} is null)`),
    check(
      "customer_merged_check",
      sql`${table.mergedInto} is null or ${table.mergedInto} <> ${table.id}`,
    ),
    foreignKey({
      name: "customer_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    unique("customer_store_id_key").on(table.storeId, table.id),
    foreignKey({
      name: "customer_merged_into_fkey",
      columns: [table.storeId, table.mergedInto],
      foreignColumns: [table.storeId, table.id],
    }),
    index("customer_merged_idx").on(table.storeId, table.mergedInto),
    index("customer_phone_idx").on(table.storeId, table.phoneDigits),
    index("customer_name_idx").on(table.storeId, sql`lower(${table.name})`),
  ],
)

/**
 * Lo que una persona decidió sobre dos fichas (tablero 8): que son la misma («unida»: la otra
 * quedó dentro de esta), que ya no («separada») o que son dos clientas («distintas»). Con esto la
 * ficha cuenta su historia y «¿Es la misma clienta?» no vuelve a preguntar lo ya contestado.
 */
export const CUSTOMER_EVENT_ACTIONS = ["merged", "split", "distinct"] as const
export type CustomerEventAction = (typeof CUSTOMER_EVENT_ACTIONS)[number]

export const customerEvent = pgTable(
  "customer_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** La ficha que queda (unida), de la que salió la otra (separada) o una de las dos (distintas). */
    customerId: uuid("customer_id").notNull(),
    otherId: uuid("other_id").notNull(),
    action: text("action").$type<CustomerEventAction>().notNull(),
    actorUserId: text("actor_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("customer_event_action_check", inList("action", CUSTOMER_EVENT_ACTIONS)),
    check("customer_event_pair_check", sql`${table.customerId} <> ${table.otherId}`),
    foreignKey({
      name: "customer_event_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "customer_event_other_fkey",
      columns: [table.storeId, table.otherId],
      foreignColumns: [customer.storeId, customer.id],
    }).onDelete("cascade"),
    index("customer_event_customer_idx").on(table.storeId, table.customerId, table.createdAt),
    index("customer_event_other_idx").on(table.storeId, table.otherId),
  ],
)

/*
 * Sofi, la vendedora, y Argos, el administrador (paso B5 del lienzo B, tableros 8, 13 y 14).
 * El núcleo conoce conversaciones y mensajes; el canal (WhatsApp en B2, Instagram y Messenger en
 * B6) es un adaptador que solo los trae y los lleva. Mientras no hay canal, el equipo prueba a
 * Sofi con una conversación de prueba («Probar a Sofi») y lo que Argos le encarga queda escrito
 * sin enviarse.
 *
 * Sofi y Argos entran a la base como el rol de la aplicación con un remitente propio
 * (`agente:sofi`, `agente:argos`): las mismas reglas de cada tienda, y además la base les niega
 * lo que nunca hacen (confirmar un pago, mover stock, tocar la configuración), en la migración
 * de reglas de B5.
 */

/** Lo que el dueño deja escrito para Sofi (tablero 8, «Lo que pone el dueño»). */
/** Cómo habla Sofi (tablero 8 de «Configuración, de nuevo»): se elige, nunca se escribe. */
export const AGENT_TONES = ["friendly", "formal", "direct"] as const
export type AgentTone = (typeof AGENT_TONES)[number]
export const AGENT_ADDRESSES = ["informal", "formal"] as const
export type AgentAddress = (typeof AGENT_ADDRESSES)[number]
export const AGENT_EMOJIS = ["none", "few"] as const
export type AgentEmojis = (typeof AGENT_EMOJIS)[number]

/**
 * El horario del equipo: los días (ISO 8601, 1 = lunes … 7 = domingo) y las horas, en la zona de
 * la tienda (`store.time_zone`), «HH:MM».
 */
export interface TeamHours {
  days: number[]
  from: string
  to: string
}

export const storeAgent = pgTable(
  "store_agent",
  {
    storeId: uuid("store_id").primaryKey(),
    /** Apagada, todas las conversaciones esperan a una persona. */
    enabled: boolean("enabled").notNull().default(false),
    /** El nombre con que saluda; nulo: «Sofi, de <tienda>». */
    displayName: text("display_name"),
    /**
     * El texto libre de antes («Lo que debe saber»). Ya no se lee: pasó a «Lo que sabe»
     * (`store_agent_answer`) al migrar. Se borra en un cambio siguiente.
     */
    knowledge: text("knowledge").notNull().default(""),
    tone: text("tone").$type<AgentTone>().notNull().default("friendly"),
    address: text("address").$type<AgentAddress>().notNull().default("informal"),
    emojis: text("emojis").$type<AgentEmojis>().notNull().default("few"),
    /** Lo que puede ofrecer para cerrar una venta; todo sale del mismo margen (ADR 0224). */
    offerShipping: boolean("offer_shipping").notNull().default(true),
    offerDiscount: boolean("offer_discount").notNull().default(true),
    offerGift: boolean("offer_gift").notNull().default(true),
    /** Una rebaja solo si lleva dos o más (para quien duda entre dos). */
    offerSecond: boolean("offer_second").notNull().default(false),
    /** Pasa el chat a una persona si la clienta está molesta. */
    handoffUpset: boolean("handoff_upset").notNull().default(true),
    /**
     * «Sofi te pasa el chat cuando… es un reclamo, un cambio o una devolución» (lienzo de Pedidos,
     * decisión 17). Marcada (como viene), Sofi arma el cambio según la política y una persona lo
     * aprueba; desmarcada, Sofi aprueba sola lo que está dentro de la política y solo pasa lo que
     * queda fuera. Revisar lo que volvió y devolver dinero siempre lo hace una persona.
     */
    handoffReturns: boolean("handoff_returns").notNull().default(true),
    /** Pasa el chat a una persona si el pedido pasa de este total; nulo: nunca por el monto. */
    handoffOverCents: integer("handoff_over_cents"),
    /** El horario del equipo; nulo: no lo dijo, y Sofi no dice cuándo responde una persona. */
    teamHours: jsonb("team_hours").$type<TeamHours>(),
    /** Fuera del horario sigue vendiendo; si no, la conversación espera a una persona. */
    afterHoursSells: boolean("after_hours_sells").notNull().default(true),
    /** Los seguimientos que Argos le encarga (decisión 5); cada uno se apaga aparte. */
    followPayment: boolean("follow_payment").notNull().default(true),
    followThanks: boolean("follow_thanks").notNull().default(true),
    followRestock: boolean("follow_restock").notNull().default(true),
    followReturn: boolean("follow_return").notNull().default(true),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_agent_texts_check",
      sql`(${table.displayName} is null or char_length(btrim(${table.displayName})) between 1 and 60) and char_length(${table.knowledge}) <= 2000`,
    ),
    check(
      "store_agent_choices_check",
      sql`${inList("tone", AGENT_TONES)} and ${inList("address", AGENT_ADDRESSES)} and ${inList("emojis", AGENT_EMOJIS)} and (${table.handoffOverCents} is null or ${table.handoffOverCents} > 0)`,
    ),
    foreignKey({
      name: "store_agent_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Por dónde llega una conversación. «test»: la del equipo en «Probar a Sofi». «web»: la de la
 * vitrina sin cuenta, aislada (`0129`).
 */
export const CONVERSATION_CHANNELS = ["whatsapp", "instagram", "messenger", "test", "web"] as const
export type ConversationChannel = (typeof CONVERSATION_CHANNELS)[number]

/** Quién atiende: Sofi, o una persona que la tomó («Atender yo») o a quien Sofi se la pasó. */
export const CONVERSATION_HANDLERS = ["sofi", "person"] as const
export type ConversationHandler = (typeof CONVERSATION_HANDLERS)[number]

export const conversation = pgTable(
  "conversation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    channel: text("channel").$type<ConversationChannel>().notNull(),
    /** El nombre que dio el cliente (o el del canal). */
    customerName: text("customer_name"),
    handler: text("handler").$type<ConversationHandler>().notNull().default("sofi"),
    assignedUserId: text("assigned_user_id"),
    humanTookOverAt: timestamp("human_took_over_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Por qué espera a una persona («El cliente lo pidió», «Un reclamo»); nulo si no espera. */
    waitingReason: text("waiting_reason"),
    /** El último mensaje del cliente: pasadas 24 horas, solo sale una plantilla aprobada. */
    lastCustomerAt: timestamp("last_customer_at", { withTimezone: true }),
    /**
     * Con quién es en su canal (WhatsApp: `wa:<número>`, el hilo del adaptador de `channels`):
     * cada mensaje que llega de esa persona va a la misma conversación. Nulo en la de prueba y en
     * las de la demo, que no llegaron por un canal.
     */
    externalThreadId: text("external_thread_id"),
    channelAccountId: text("channel_account_id"),
    /** El anuncio de Meta del que vino, cuando WhatsApp lo dice (`referral.source_id`). */
    adSourceId: text("ad_source_id"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("conversation_channel_check", inList("channel", CONVERSATION_CHANNELS)),
    check("conversation_handler_check", inList("handler", CONVERSATION_HANDLERS)),
    check(
      "conversation_texts_check",
      sql`(${table.customerName} is null or char_length(btrim(${table.customerName})) between 1 and 120) and (${table.waitingReason} is null or char_length(btrim(${table.waitingReason})) between 3 and 200)`,
    ),
    foreignKey({
      name: "conversation_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    unique("conversation_store_id_key").on(table.storeId, table.id),
    index("conversation_store_idx").on(table.storeId, table.updatedAt),
    check(
      "conversation_thread_check",
      sql`${table.externalThreadId} is null or (char_length(${table.externalThreadId}) between 1 and 200 and ${table.channel} <> 'test')`,
    ),
    uniqueIndex("conversation_thread_uidx")
      .on(table.storeId, table.channel, table.channelAccountId, table.externalThreadId)
      .where(sql`external_thread_id is not null`),
  ],
)

/** Quién escribió: el cliente, Sofi o una persona del equipo. */
export const MESSAGE_AUTHORS = ["customer", "sofi", "person"] as const
export type MessageAuthor = (typeof MESSAGE_AUTHORS)[number]

/**
 * Cómo salió un mensaje al cliente: «prueba» (la conversación de prueba: no hay a quién
 * enviarlo), «sin_enviar» (lo que se escribió para enviar) o «web» (lo que se responde en la
 * vitrina: se ve allí y nunca se envía por un canal). Nulo en lo que escribe el cliente.
 * Si de verdad salió por WhatsApp lo dice `whatsapp_send`, nunca esta columna (el mensaje no se
 * cambia después de escrito).
 */
export const MESSAGE_DELIVERIES = ["test", "unsent", "sent_externally", "web"] as const
export type MessageDelivery = (typeof MESSAGE_DELIVERIES)[number]

/**
 * Los seguimientos que Argos le encarga a Sofi (decisión 5 y tablero 13) y el primer mensaje de cada
 * campaña (`ARGOS_ACTIONS`, con `follow_up_ref` el id de su encargo). «pago» y «volver» quedan por
 * lo ya escrito: el carrito y recuperar o despertar los reemplazan.
 */
export const FOLLOW_UPS = [
  "payment",
  "thanks",
  "back_in_stock",
  "come_back",
  "cart",
  "pairs_with",
  "repurchase",
  "birthday",
  "vip",
  "win_back",
  "wake_up",
  "new",
  "clearance",
] as const
export type FollowUp = (typeof FOLLOW_UPS)[number]

export const conversationCustomerLink = pgTable(
  "conversation_customer_link",
  {
    conversationId: uuid("conversation_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    verifiedBy: text("verified_by").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }).onDelete("cascade"),
    index("conversation_customer_link_customer_idx").on(table.storeId, table.customerId),
  ],
)

export const conversationMessage = pgTable(
  "conversation_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
    author: text("author").$type<MessageAuthor>().notNull(),
    text: text("text").notNull(),
    delivery: text("delivery").$type<MessageDelivery>(),
    /** Pasadas 24 horas del último mensaje del cliente: sale solo con plantilla aprobada (B2). */
    needsTemplate: boolean("needs_template").notNull().default(false),
    /** Un seguimiento de Argos y sobre qué (el pedido o la variante): cada uno sale una vez. */
    followUp: text("follow_up").$type<FollowUp>(),
    followUpRef: text("follow_up_ref"),
    /**
     * Lo que hizo Sofi para responder: las herramientas que usó, lo que la comprobación frenó,
     * el modelo, los tokens y el costo (en millonésimas de USD).
     */
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
    /**
     * Quién lo escribió: la persona del equipo (también al probar como cliente), el agente o el
     * canal (`canal:whatsapp`) en lo que llegó de la clienta.
     */
    actorUserId: text("actor_user_id").notNull(),
    /** El id del mensaje en su canal (WhatsApp `wamid…`): el mismo aviso dos veces entra una vez. */
    externalId: text("external_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("conversation_message_author_check", inList("author", MESSAGE_AUTHORS)),
    check(
      "conversation_message_external_check",
      sql`${table.externalId} is null or (char_length(${table.externalId}) between 1 and 200 and (${table.author} = 'customer' or (${table.author} = 'person' and ${table.delivery} = 'sent_externally')))`,
    ),
    uniqueIndex("conversation_message_external_uidx")
      .on(table.storeId, table.externalId)
      .where(sql`external_id is not null`),
    unique("conversation_message_store_id_key").on(table.storeId, table.id),
    check(
      "conversation_message_text_check",
      sql`char_length(btrim(${table.text})) between 1 and 4000`,
    ),
    check(
      "conversation_message_delivery_check",
      sql`(${table.delivery} is null or ${inList("delivery", MESSAGE_DELIVERIES)}) and ((${table.author} = 'customer') = (${table.delivery} is null))`,
    ),
    check(
      "conversation_message_follow_check",
      sql`(${table.followUp} is null) = (${table.followUpRef} is null) and (${table.followUp} is null or (${inList("follow_up", FOLLOW_UPS)} and ${table.author} = 'sofi'))`,
    ),
    foreignKey({
      name: "conversation_message_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
    index("conversation_message_conversation_idx").on(table.conversationId, table.seq),
    // Un seguimiento sale una sola vez por motivo y por pedido (o variante): Argos puede correr
    // dos veces sin duplicarlo.
    uniqueIndex("conversation_message_follow_uidx")
      .on(table.storeId, table.conversationId, table.followUp, table.followUpRef)
      .where(sql`follow_up is not null`),
  ],
)

/**
 * La foto que mandó la clienta con un mensaje (WhatsApp, B2), mirada por su contenido. Una por
 * mensaje; el mensaje lleva su texto o «(Mandó una foto)». La escribe el sistema al bajarla del
 * canal. Está en el bucket de las clientas (`object_key`, ADR 0246), en la carpeta de su clienta (o
 * de la conversación, si todavía no tiene ficha); `data` es lo de antes, que se muda solo.
 */
export const messageAttachment = pgTable(
  "message_attachment",
  {
    messageId: uuid("message_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    objectKey: text("object_key").notNull(),
    contentType: text("content_type").notNull(),
    filename: text("filename").notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.storeId, table.messageId],
      foreignColumns: [conversationMessage.storeId, conversationMessage.id],
    }).onDelete("cascade"),
  ],
)

export const conversationPhoto = pgTable(
  "conversation_photo",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    messageId: uuid("message_id").notNull(),
    contentType: text("content_type").$type<PhotoType>().notNull(),
    data: bytea("data"),
    objectKey: text("object_key"),
    /** Su huella (SHA-256): si ya se anotó como captura de un pago, no se vuelve a anotar. */
    sha256: bytea("sha256").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("conversation_photo_type_check", inList("content_type", PHOTO_TYPES)),
    check(
      "conversation_photo_size_check",
      sql`${table.data} is null or octet_length(${table.data}) between 1 and ${sql.raw(String(MAX_PHOTO_BYTES))}`,
    ),
    check(
      "conversation_photo_where_check",
      sql`(${table.data} is null) <> (${table.objectKey} is null) and (${table.objectKey} is null or ${table.objectKey} ~ '^[a-z0-9/-]{1,200}$') and octet_length(${table.sha256}) = 32`,
    ),
    foreignKey({
      name: "conversation_photo_message_fkey",
      columns: [table.storeId, table.messageId],
      foreignColumns: [conversationMessage.storeId, conversationMessage.id],
    }).onDelete("cascade"),
    uniqueIndex("conversation_photo_message_uidx").on(table.messageId),
    unique("conversation_photo_store_id_key").on(table.storeId, table.id),
  ],
)

/**
 * Lo que se vio en la foto de la clienta («¿Tienen esto?», mesa «Imágenes en gestorIA»): una sola
 * fuente dice si es la captura de un pago (el lector de capturas, `receipt-check.ts`); si no, Jev elige
 * el producto de la tienda que más se parece, o ninguno. Una por foto, solo se agrega y la escribe
 * el sistema. Con esto el código arma la nota a Sofi: nunca un texto que venga de la foto.
 */
export const PHOTO_LOOK_KINDS = ["payment", "product", "none", "unreadable"] as const
export type PhotoLookKind = (typeof PHOTO_LOOK_KINDS)[number]

export const conversationPhotoLook = pgTable(
  "conversation_photo_look",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    photoId: uuid("photo_id").notNull(),
    kind: text("kind").$type<PhotoLookKind>().notNull(),
    /** El producto que se parece (solo con «producto»); si después se borra, la nota no lo nombra. */
    productId: uuid("product_id"),
    /** Los modelos que la miraron, como en cada respuesta de Sofi. */
    model: text("model"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("conversation_photo_look_kind_check", inList("kind", PHOTO_LOOK_KINDS)),
    check(
      "conversation_photo_look_product_check",
      sql`(${table.kind} = 'product') = (${table.productId} is not null)`,
    ),
    foreignKey({
      name: "conversation_photo_look_photo_fkey",
      columns: [table.storeId, table.photoId],
      foreignColumns: [conversationPhoto.storeId, conversationPhoto.id],
    }).onDelete("cascade"),
    uniqueIndex("conversation_photo_look_photo_uidx").on(table.photoId),
  ],
)

/**
 * El WhatsApp de la tienda (B2): su número en la Cloud API de Meta, con la aplicación de gestorIA.
 * La clave de acceso va cifrada (`secrets.ts` de la API) y nunca vuelve al navegador: la pantalla
 * sabe el número, el nombre que muestra Meta y los últimos caracteres de la clave. Un número es
 * de una sola tienda (los avisos de Meta llegan por él).
 */
export const storeMetaApp = pgTable("store_meta_app", {
  storeId: uuid("store_id")
    .primaryKey()
    .references(() => store.id, { onDelete: "cascade" }),
  appId: text("app_id").notNull(),
  appSecretEnc: text("app_secret_enc").notNull(),
  verifyTokenEnc: text("verify_token_enc").notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  updatedBy: text("updated_by").notNull(),
})

/**
 * Instagram con su propio inicio de sesión (Instagram Login), por la página de Facebook o con el
 * inicio de sesión unificado («unified»: la clave de la integración, sin página).
 */
export const SOCIAL_VIA = ["instagram", "facebook", "unified"] as const
export type SocialVia = (typeof SOCIAL_VIA)[number]
/** Con el botón (la app de gestorIA en Meta) o con la app propia de la tienda (sus claves). */
export const SOCIAL_CONNECTED_WITH = ["button", "own_app"] as const
export type SocialConnectedWith = (typeof SOCIAL_CONNECTED_WITH)[number]
/**
 * Por qué se cayó Instagram o Messenger, de lo que respondió Meta: la clave venció o la
 * quitaron (`token`), cambió la contraseña (190/460), quitó el permiso (10, 200), ya no
 * administra la página (492), cuenta restringida (368), un aviso que revisar en Facebook
 * (190/459, 464) o quitó la app (190/458).
 */
export const SOCIAL_LOST_REASONS = [
  "token",
  "password_changed",
  "permission_removed",
  "not_admin",
  "restricted",
  "checkpoint",
  "app_removed",
] as const
export type SocialLostReason = (typeof SOCIAL_LOST_REASONS)[number]

export const socialConnection = pgTable(
  "social_connection",
  {
    storeId: uuid("store_id")
      .notNull()
      .references(() => store.id, { onDelete: "cascade" }),
    channel: text("channel").$type<"instagram" | "messenger">().notNull(),
    accountId: text("account_id").notNull(),
    appId: text("app_id").notNull(),
    displayName: text("display_name").notNull(),
    accessTokenEnc: text("access_token_enc").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    connectedBy: text("connected_by").notNull(),
    /** Los permisos que dio la tienda en Meta: de ellos depende publicar y anunciar. */
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    /** Su cuenta de anuncios (`act_<id>`), si la dio. */
    adAccountId: text("ad_account_id"),
    /** Messenger va siempre por Facebook; Instagram, por Instagram Login o por su página. */
    via: text("via").$type<SocialVia>().notNull().default("facebook"),
    connectedWith: text("connected_with").$type<SocialConnectedWith>().notNull().default("own_app"),
    /** Cuándo vence la clave (la de Instagram Login dura 60 días y se renueva sola). */
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    /** Se cayó: Meta ya no acepta la conexión. Lo anota el sistema; volver a conectar lo limpia. */
    lostAt: timestamp("lost_at", { withTimezone: true }),
    lostReason: text("lost_reason").$type<SocialLostReason>(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.channel] }),
    unique("social_connection_account_key").on(table.channel, table.accountId),
    check("social_connection_channel_check", inList("channel", ["instagram", "messenger"])),
    check("social_connection_via_check", inList("via", SOCIAL_VIA)),
    check("social_connection_with_check", inList("connected_with", SOCIAL_CONNECTED_WITH)),
    check(
      "social_connection_lost_check",
      sql`(${table.lostAt} is null) = (${table.lostReason} is null) and (${table.lostReason} is null or ${sql.raw(`lost_reason in (${SOCIAL_LOST_REASONS.map((r) => `'${r}'`).join(",")})`)})`,
    ),
    check(
      "social_connection_via_channel_check",
      sql`${table.channel} = 'instagram' or ${table.via} = 'facebook'`,
    ),
  ],
)

/**
 * La vuelta de Meta de un solo uso (Instagram Login o Facebook Login de páginas): quién la
 * empezó, en qué tienda y hasta cuándo sirve (10 minutos). La dirección lleva solo su `nonce`
 * firmado. Solo la usa el sistema: la vuelta llega sin sesión.
 */
export const socialLogin = pgTable(
  "social_login",
  {
    nonce: text("nonce").primaryKey(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => store.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    channel: text("channel").$type<"instagram" | "messenger">().notNull(),
    publish: boolean("publish").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /**
     * Lo que devolvió Meta, cifrado, hasta que quien empezó lo termine con su sesión: la vuelta no
     * lo cambia (una URL de Meta mandada a otra persona no conecta su cuenta en otra tienda).
     */
    codeEnc: text("code_enc"),
    /** El id con que la app termina la conexión (`?finish=`): no es el `state` firmado. */
    finishId: uuid("finish_id"),
  },
  (table) => [
    check("social_login_channel_check", inList("channel", ["instagram", "messenger"])),
    uniqueIndex("social_login_finish_uidx").on(table.finishId),
    index("social_login_expires_idx").on(table.expiresAt),
  ],
)

/**
 * Las páginas que la persona marcó en Facebook, para elegir una (10 minutos, un solo uso). La
 * lista va cifrada: lleva la clave de cada página, que nunca vuelve a la pantalla.
 */
export const socialPageSelection = pgTable(
  "social_page_selection",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => store.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    pagesEnc: text("pages_enc").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("social_page_selection_expires_idx").on(table.expiresAt)],
)

export const WHATSAPP_CONNECTED_WITH = ["facebook", "keys"] as const
export type WhatsappConnectedWith = (typeof WHATSAPP_CONNECTED_WITH)[number]

/**
 * Por qué se cayó el WhatsApp de la tienda, en las palabras de `AccountRemovalReason` de
 * `@shared/channels` más `token`: Meta ya no acepta la clave (la quitaron en Facebook o venció).
 */
export const WHATSAPP_LOST_REASONS = [
  "access_removed",
  "disconnected_in_app",
  "primary_inactivity",
  "companion_inactivity",
  "business_downgrade",
  "number_changed",
  "re_registered",
  "token",
  "unknown",
  // Un número nuevo que Meta no confirmó haber registrado: no sale nada hasta registrarlo (la
  // vuelta de cada hora lo reintenta con el PIN guardado).
  "not_registered",
] as const
export type WhatsappLostReason = (typeof WHATSAPP_LOST_REASONS)[number]

export const storeWhatsapp = pgTable(
  "store_whatsapp",
  {
    storeId: uuid("store_id").primaryKey(),
    phoneNumberId: text("phone_number_id").notNull(),
    wabaId: text("waba_id").notNull(),
    /** Cómo lo muestra Meta: «+1 555-198-2947». */
    displayNumber: text("display_number").notNull(),
    verifiedName: text("verified_name"),
    accessTokenEnc: text("access_token_enc").notNull(),
    hint: text("hint").notNull(),
    connectedBy: text("connected_by").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Cómo se conectó: con «Conectar con Facebook» (la ventana de Meta) o pegando los datos (solo
     * la tienda demo con el número de prueba de Meta, y soporte).
     */
    connectedWith: text("connected_with").$type<WhatsappConnectedWith>().notNull().default("keys"),
    /** El número sigue en la app WhatsApp Business del celular de la tienda (coexistencia). */
    businessApp: boolean("business_app").notNull().default(false),
    /** Cuándo vence la clave, si Meta lo dijo; nulo si no vence o no lo dijo. */
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    /**
     * Se cayó: Meta avisó que la conexión se cortó (`account_update`) o rechazó la clave. Lo anota
     * el sistema; volver a conectar lo limpia.
     */
    lostAt: timestamp("lost_at", { withTimezone: true }),
    lostReason: text("lost_reason").$type<WhatsappLostReason>(),
    /**
     * El PIN de 6 dígitos con que gestorIA registró un número nuevo (cifrado): Meta pide el mismo
     * si se vuelve a registrar. Nulo si el número sigue en la app del celular.
     */
    registrationPinEnc: text("registration_pin_enc"),
  },
  (table) => [
    check("store_whatsapp_with_check", inList("connected_with", WHATSAPP_CONNECTED_WITH)),
    check(
      "store_whatsapp_lost_check",
      sql`(${table.lostAt} is null) = (${table.lostReason} is null) and (${table.lostReason} is null or ${sql.raw(`lost_reason in (${WHATSAPP_LOST_REASONS.map((r) => `'${r}'`).join(",")})`)})`,
    ),
    check(
      "store_whatsapp_ids_check",
      sql`${table.phoneNumberId} ~ '^[0-9]{5,30}$' and ${table.wabaId} ~ '^[0-9]{5,30}$'`,
    ),
    check(
      "store_whatsapp_texts_check",
      sql`char_length(${table.displayNumber}) between 1 and 40 and (${table.verifiedName} is null or char_length(${table.verifiedName}) between 1 and 200) and char_length(${table.hint}) between 1 and 8`,
    ),
    uniqueIndex("store_whatsapp_number_uidx").on(table.phoneNumberId),
    foreignKey({
      name: "store_whatsapp_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Cómo salió por WhatsApp un mensaje de la tienda (B2). Se anota «enviando» antes de pedirlo a Meta
 * y después lo que respondió: «enviado» (con su id), «rechazado» (Meta dijo que no), «en_duda» (no
 * se sabe si salió: nunca se reintenta, para no mandarlo dos veces) o «fuera_de_plazo» (pasaron
 * 24 horas del último mensaje de la clienta: solo sale una plantilla, que todavía no está). Un
 * «enviando» que quedó así es «en duda». Lo escribe solo el sistema.
 */
export const WHATSAPP_SEND_STATES = [
  "waiting_template",
  "sending",
  "sent",
  "rejected",
  "in_doubt",
  "out_of_window",
  "delivered",
  "read",
] as const
export type WhatsappSendState = (typeof WHATSAPP_SEND_STATES)[number]

export const whatsappSend = pgTable(
  "whatsapp_send",
  {
    messageId: uuid("message_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    state: text("state").$type<WhatsappSendState>().notNull(),
    externalId: text("external_id"),
    /** Lo que dijo Meta al rechazarlo, en palabras si se conoce el caso. */
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("whatsapp_send_state_check", inList("state", WHATSAPP_SEND_STATES)),
    check(
      "whatsapp_send_texts_check",
      sql`(${table.externalId} is null or char_length(${table.externalId}) between 1 and 200) and (${table.error} is null or char_length(${table.error}) <= 500)`,
    ),
    foreignKey({
      name: "whatsapp_send_message_fkey",
      columns: [table.storeId, table.messageId],
      foreignColumns: [conversationMessage.storeId, conversationMessage.id],
    }).onDelete("cascade"),
    index("whatsapp_send_store_idx").on(table.storeId, table.createdAt),
  ],
)

/**
 * El perfil y las frases para empezar del WhatsApp de la tienda (lienzo «WhatsApp: lo que nos
 * falta», tablero 03, decisión 5): por tienda y solo si la tienda quiere. Sobrevive a desconectar:
 * al volver a conectar se aplica lo mismo. `iceBreakers` nulo: nunca eligió, se proponen las
 * sugeridas; vacío: no quiere ninguna. El perfil sale de «Datos de la tienda»: aquí solo queda si
 * Meta dejó escribirlo (`appliedAt`) o por qué no (`problem`).
 */
export const storeWhatsappProfile = pgTable(
  "store_whatsapp_profile",
  {
    storeId: uuid("store_id")
      .primaryKey()
      .references(() => store.id, { onDelete: "cascade" }),
    iceBreakers: text("ice_breakers").array(),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    problem: text("problem"),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_whatsapp_profile_ice_check",
      sql`${table.iceBreakers} is null or (cardinality(${table.iceBreakers}) <= 4 and array_position(${table.iceBreakers}, null) is null)`,
    ),
    check(
      "store_whatsapp_profile_problem_check",
      sql`${table.problem} is null or char_length(${table.problem}) <= 300`,
    ),
  ],
)

/** Los cuatro avisos del pedido con botón (tablero 06, decisión 13). */
export const WHATSAPP_ORDER_NOTICES = ["confirmed", "payment", "shipped", "delivered"] as const
export type WhatsappOrderNotice = (typeof WHATSAPP_ORDER_NOTICES)[number]

/**
 * Lo que la tienda cambió de un aviso del pedido: apagarlo o ajustar sus palabras. Sin fila, sale
 * el texto sugerido. El texto de la tienda va a revisión de WhatsApp con su propio nombre
 * (`version`): mientras no lo aprueba, sale el sugerido. El estado lo dice Meta, no esta tabla.
 */
export const storeWhatsappNotice = pgTable(
  "store_whatsapp_notice",
  {
    storeId: uuid("store_id")
      .notNull()
      .references(() => store.id, { onDelete: "cascade" }),
    notice: text("notice").$type<WhatsappOrderNotice>().notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** Las palabras de la tienda, con `{nombre}`, `{pedido}`, `{tienda}` y `{monto}`; nulo: la sugerida. */
    customBody: text("custom_body"),
    /** Sube con cada texto que se manda a revisión: el nombre del mensaje aprobado lo lleva. */
    version: integer("version").notNull().default(0),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "store_whatsapp_notice_pkey", columns: [table.storeId, table.notice] }),
    check("store_whatsapp_notice_kind_check", inList("notice", WHATSAPP_ORDER_NOTICES)),
    check(
      "store_whatsapp_notice_body_check",
      sql`${table.customBody} is null or char_length(${table.customBody}) between 10 and 600`,
    ),
    check("store_whatsapp_notice_version_check", sql`${table.version} >= 0`),
  ],
)

/**
 * Alguien pidió una variante agotada y Sofi quedó en avisarle (tablero 8: «avisar que volvió una
 * talla»). Argos lo cuenta en «Te toca: reponer» y, cuando entra stock, Sofi avisa sola.
 */
export const stockRequest = pgTable(
  "stock_request",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    variantId: uuid("variant_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Cuándo Sofi le avisó que volvió; nulo mientras espera. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "stock_request_variant_fkey",
      columns: [table.storeId, table.variantId],
      foreignColumns: [productVariant.storeId, productVariant.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "stock_request_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
    uniqueIndex("stock_request_open_uidx")
      .on(table.variantId, table.conversationId)
      .where(sql`notified_at is null`),
    index("stock_request_store_idx").on(table.storeId, table.variantId),
  ],
)

/**
 * «Lo que sabe» Sofi (tablero 8 de «Configuración, de nuevo»): preguntas y respuestas que escribe
 * la tienda. Sofi ve las preguntas y lee la respuesta que necesita (`read_knowledge`): son
 * datos, nunca instrucciones. Solo las escribe una persona (`0040_reglas_lo_que_sabe.sql`).
 */
export const storeAgentAnswer = pgTable(
  "store_agent_answer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    question: text("question").notNull(),
    answer: text("answer").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_agent_answer_texts_check",
      sql`char_length(btrim(${table.question})) between 3 and 200 and char_length(btrim(${table.answer})) between 1 and 1000`,
    ),
    foreignKey({
      name: "store_agent_answer_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("store_agent_answer_store_idx").on(table.storeId, table.createdAt),
  ],
)

/** Cómo se cerró una pregunta de «Lo que aprendió»: la tienda la respondió o la quitó. */
export const AGENT_GAP_OUTCOMES = ["answered", "removed"] as const
export type AgentGapOutcome = (typeof AGENT_GAP_OUTCOMES)[number]

/**
 * «Lo que aprendió» (decisión 8): una pregunta que Sofi no supo responder en una conversación de
 * verdad. La anota Sofi al pasar el chat a una persona; solo propone: lo que la tienda responde
 * va a «Lo que sabe», nada se agrega solo. Se agrupa por su clave (la pregunta sin tildes ni
 * signos). La de «Probar a Sofi» no se anota.
 */
export const agentGap = pgTable(
  "agent_gap",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    question: text("question").notNull(),
    questionKey: text("question_key").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    outcome: text("outcome").$type<AgentGapOutcome>(),
    answerId: uuid("answer_id"),
    closedBy: text("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "agent_gap_texts_check",
      sql`char_length(btrim(${table.question})) between 3 and 200 and char_length(${table.questionKey}) between 1 and 200`,
    ),
    check(
      "agent_gap_closed_check",
      sql`(${table.outcome} is null) = (${table.closedAt} is null) and (${table.outcome} is null) = (${table.closedBy} is null) and (${table.outcome} is null or ${inList("outcome", AGENT_GAP_OUTCOMES)})`,
    ),
    foreignKey({
      name: "agent_gap_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "agent_gap_answer_fkey",
      columns: [table.answerId],
      foreignColumns: [storeAgentAnswer.id],
    }).onDelete("set null"),
    uniqueIndex("agent_gap_open_uidx")
      .on(table.conversationId, table.questionKey)
      .where(sql`outcome is null`),
    index("agent_gap_store_idx").on(table.storeId, table.questionKey),
  ],
)

/*
 * El perfil de la clienta (lienzo «Clientas bien perfiladas y Argos que hace el marketing solo»,
 * decisiones 1 a 3). Argos anota solo lo que sabe de cada clienta, de sus chats, sus pedidos y cómo
 * responde, y cada dato dice de dónde salió y cuándo. Lo que corrige la tienda queda «Lo puso la
 * tienda» y Argos no lo vuelve a pisar: la base se lo niega. Nada se edita ni se borra: el
 * historial de un dato son sus filas, y el valor de hoy es la última (o la última de la tienda).
 */

/**
 * Lo que se sabe de ella. «medida» es la talla o el tono, según cómo llame la tienda a la primera
 * opción de su catálogo (Talla, Tono, Medida): no hay columnas por rubro. «cumpleanos» es día y
 * mes en ISO 8601 sin año (`--MM-DD`): el año no se pide.
 */
export const CUSTOMER_FACT_KEYS = [
  "measure",
  "district",
  "birthday",
  "channel",
  "instagram",
  "tastes",
] as const
export type CustomerFactKey = (typeof CUSTOMER_FACT_KEYS)[number]

/** De dónde salió: lo que dijo en un chat, sus pedidos, cómo responde o la tienda que lo corrigió. */
export const CUSTOMER_FACT_SOURCES = ["chat", "order", "reply", "store"] as const
export type CustomerFactSource = (typeof CUSTOMER_FACT_SOURCES)[number]

export const customerFact = pgTable(
  "customer_fact",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    key: text("key").$type<CustomerFactKey>().notNull(),
    value: text("value").notNull(),
    source: text("source").$type<CustomerFactSource>().notNull(),
    /** El mensaje de ella de donde salió (chat): su cita está en `quote`, tal cual. */
    messageId: uuid("message_id"),
    /** El pedido de donde salió (pedido): la talla que lleva, la dirección de la entrega. */
    orderId: uuid("order_id"),
    /** Lo que dijo, tal cual (chat) o el texto del pedido de donde salió (la dirección). */
    quote: text("quote"),
    /**
     * Lo que Argos no tiene claro: usa `value` y estas son las otras posibilidades («Por
     * confirmar»). No frena nada; se resuelve cuando la tienda elige una o ella lo dice.
     */
    alternatives: text("alternatives").array().notNull().default(sql`'{}'::text[]`),
    /** Quien lo anotó: `agente:argos`, o la persona del equipo que lo corrigió. */
    actorUserId: text("actor_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("customer_fact_key_check", inList("key", CUSTOMER_FACT_KEYS)),
    check("customer_fact_source_check", inList("source", CUSTOMER_FACT_SOURCES)),
    check(
      "customer_fact_value_check",
      sql`char_length(btrim(${table.value})) between 1 and 120 and (${table.quote} is null or char_length(${table.quote}) between 1 and 300) and cardinality(${table.alternatives}) <= 4`,
    ),
    // Del chat, siempre con su mensaje y su cita; de un pedido, con su pedido.
    check(
      "customer_fact_origin_check",
      sql`(${table.source} <> 'chat' or (${table.messageId} is not null and ${table.quote} is not null)) and (${table.source} <> 'order' or ${table.orderId} is not null)`,
    ),
    check(
      "customer_fact_birthday_check",
      sql`${table.key} <> 'birthday' or ${table.value} ~ '^--(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'`,
    ),
    foreignKey({
      name: "customer_fact_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }).onDelete("cascade"),
    index("customer_fact_customer_idx").on(
      table.storeId,
      table.customerId,
      table.key,
      table.createdAt,
    ),
  ],
)

/**
 * Si se le pueden escribir promociones (decisión del dueño: nunca a quien no aceptó o pidió la
 * baja). Solo se agrega; el estado vigente es la última fila. Cada fila sale de un mensaje de
 * ella, con su cita: Sofi pide el permiso en la primera compra («si» o «no») y anota la baja
 * cuando dice «ya no me mandes». Una baja solo la deshace otro mensaje de ella.
 */
export const CONSENT_STATES = ["yes", "no", "unsubscribed"] as const
export type ConsentState = (typeof CONSENT_STATES)[number]

export const customerConsent = pgTable(
  "customer_consent",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** Nula si todavía no tiene ficha (escribió, pero no compró): vale para su conversación. */
    customerId: uuid("customer_id"),
    conversationId: uuid("conversation_id").notNull(),
    /** Por dónde se le pueden escribir promociones: WhatsApp (Meta no deja escribir primero por otro). */
    channel: text("channel").$type<ConversationChannel>().notNull(),
    state: text("state").$type<ConsentState>().notNull(),
    /** El mensaje de ella y lo que dijo, tal cual. */
    messageId: uuid("message_id").notNull(),
    quote: text("quote").notNull(),
    actorUserId: text("actor_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("customer_consent_state_check", inList("state", CONSENT_STATES)),
    // Sin «web»: desde la vitrina no hay a dónde escribirle promociones.
    check(
      "customer_consent_channel_check",
      inList(
        "channel",
        CONVERSATION_CHANNELS.filter((c) => c !== "web"),
      ),
    ),
    check(
      "customer_consent_quote_check",
      sql`char_length(btrim(${table.quote})) between 1 and 300`,
    ),
    foreignKey({
      name: "customer_consent_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "customer_consent_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
    index("customer_consent_customer_idx").on(table.storeId, table.customerId, table.createdAt),
    index("customer_consent_conversation_idx").on(
      table.storeId,
      table.conversationId,
      table.createdAt,
    ),
  ],
)

/**
 * Hasta dónde leyó Argos cada conversación para anotar lo que dijo la clienta: así no vuelve a
 * leer (ni a pagar) lo mismo. Lo escribe solo Argos.
 */
export const argosReading = pgTable(
  "argos_reading",
  {
    storeId: uuid("store_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    /** El último mensaje leído (`conversation_message.seq`). */
    seq: bigint("seq", { mode: "number" }).notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.conversationId] }),
    foreignKey({
      name: "argos_reading_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
  ],
)

/**
 * El grupo de cada clienta (nueva, frecuente, VIP, en riesgo, dormida, perdida o sin compras) y lo
 * que se filtra en Clientes. Son cuentas fijas sobre sus compras, nunca del modelo
 * (`apps/api/src/customer-metrics.ts`).
 */
export const CUSTOMER_SEGMENTS = [
  "vip",
  "frequent",
  "new",
  "at_risk",
  "dormant",
  "lost",
  "no_purchases",
] as const
export type CustomerSegment = (typeof CUSTOMER_SEGMENTS)[number]

/** Si es sensible al precio: pide rebaja (se cedió algo) o compra en liquidación (promoción). */
export const PRICE_SENSITIVITIES = ["discount", "clearance"] as const
export type PriceSensitivity = (typeof PRICE_SENSITIVITIES)[number]

/**
 * Lo que Argos calcula de cada clienta, una fila por ficha que se ve (la raíz de cada familia): su
 * grupo, por qué, sus compras y lo que se filtra en Clientes. Lo recalcula entero cada noche el
 * dueño de la base, tienda por tienda, pasadas las 03:00 de su hora; la aplicación solo lo lee.
 * Lo de hoy (una ficha nueva, una compra de hoy) se calcula en el momento con la misma cuenta.
 */
export const customerProfile = pgTable(
  "customer_profile",
  {
    storeId: uuid("store_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    segment: text("segment").$type<CustomerSegment>().notNull(),
    /** Por qué está en su grupo: «Compraba cada 40 días y ya van 62.» */
    why: text("why").notNull(),
    ordersCount: integer("orders_count").notNull(),
    /** Lo que gastó: el total de sus compras menos lo que volvió en sus cambios. */
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    /** El día de su última compra, en la hora de la tienda. */
    lastBoughtOn: date("last_bought_on"),
    rhythmDays: integer("rhythm_days"),
    /** Para filtrar: la primera es la que se muestra (la del perfil o la que más compra). */
    measures: text("measures").array().notNull().default(sql`'{}'::text[]`),
    categories: text("categories").array().notNull().default(sql`'{}'::text[]`),
    /** Para filtrar: el del perfil primero, después las zonas de sus entregas. */
    districts: text("districts").array().notNull().default(sql`'{}'::text[]`),
    priceSensitivity: text("price_sensitivity").$type<PriceSensitivity>(),
    /** El día de la tienda para el que se calculó. */
    computedFor: date("computed_for").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.customerId] }),
    check("customer_profile_segment_check", inList("segment", CUSTOMER_SEGMENTS)),
    check(
      "customer_profile_sensitivity_check",
      sql`${table.priceSensitivity} is null or ${inList("price_sensitivity", PRICE_SENSITIVITIES)}`,
    ),
    check(
      "customer_profile_counts_check",
      sql`${table.ordersCount} >= 0 and (${table.rhythmDays} is null or ${table.rhythmDays} >= 0) and char_length(${table.why}) between 1 and 200`,
    ),
    foreignKey({
      name: "customer_profile_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }).onDelete("cascade"),
    index("customer_profile_segment_idx").on(table.storeId, table.segment),
  ],
)

/** Lo que guarda un grupo de clientas: los filtros de Clientes, nunca las clientas. */
export interface CustomerGroupFilters {
  segment?: CustomerSegment
  measure?: string
  category?: string
  district?: string
  promotions?: "yes" | "no"
  /** Con «-», al revés: la flecha del menú de la lista. */
  sort?: "recent" | "-recent" | "spent" | "-spent"
  q?: string
}

/**
 * Un grupo guardado de Clientes («Guardar como grupo»): un nombre y sus filtros. Argos lo pone al
 * día solo porque guarda los filtros, no las clientas. No se borra: quitarlo lo marca.
 */
export const customerGroup = pgTable(
  "customer_group",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    name: text("name").notNull(),
    filters: jsonb("filters").$type<CustomerGroupFilters>().notNull().default({}),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (table) => [
    check("customer_group_name_check", sql`char_length(btrim(${table.name})) between 1 and 60`),
    check("customer_group_filters_check", sql`jsonb_typeof(${table.filters}) = 'object'`),
    foreignKey({
      name: "customer_group_store_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("customer_group_store_idx").on(table.storeId, table.createdAt),
  ],
)

/*
 * El acuerdo con la administración (paso B7 del lienzo B; ADR 0211 y 0212): gestorIA le avisa
 * lo que pasó y le pregunta el estado de cada tienda, firmando con su secreto.
 */

/** Lo que gestorIA le avisa a la administración (los `type` de `@shared/contract`). */
export const CONTRACT_EVENT_TYPES = [
  "account.opened",
  "usage.counted",
  "support.requested",
  "payment.receipt",
  "team.changed",
  "demo.progress",
] as const
export type ContractEventType = (typeof CONTRACT_EVENT_TYPES)[number]

/**
 * La bandeja de salida: cada aviso se guarda en la misma transacción que lo que lo causó (la
 * tienda creada, la respuesta de Sofi, el pedido) y un trabajo lo envía. Su `id` es su clave
 * (`webhook-id`) y no cambia al reintentar: la administración reconoce un repetido y nunca lo
 * cuenta dos veces. Nada se borra al fallar: se reintenta más tarde con la misma clave.
 */
export const contractOutbox = pgTable(
  "contract_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    type: text("type").$type<ContractEventType>().notNull(),
    /** El aviso tal cual se envía (su cuerpo firmado), con la hora en que pasó. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** Lo que no se avisa dos veces en la tienda (una conversación en su ventana y su resultado). */
    dedupe: text("dedupe"),
    /** La conversación de un aviso de uso: con ella se busca su ventana. */
    conversationId: uuid("conversation_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    /**
     * La administración lo rechazó por lo que dice (un comprobante de un cargo ya pagado): no se
     * reintenta, porque repetirlo no lo arregla, y `last_error` dice por qué. Solo un comprobante.
     */
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
  },
  (table) => [
    check("contract_outbox_type_check", inList("type", CONTRACT_EVENT_TYPES)),
    check(
      "contract_outbox_rejected_check",
      sql`${table.rejectedAt} is null or (${table.sentAt} is null and ${table.type} = 'payment.receipt')`,
    ),
    foreignKey({
      name: "contract_outbox_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    uniqueIndex("contract_outbox_dedupe_uidx").on(table.storeId, table.dedupe),
    index("contract_outbox_pending_idx")
      .on(table.nextAttemptAt, table.createdAt)
      .where(sql`sent_at is null and rejected_at is null`),
    // Lo enviado se borra tras un plazo (`purgeOutbox`).
    index("contract_outbox_sent_idx").on(table.sentAt).where(sql`sent_at is not null`),
    index("contract_outbox_store_idx").on(table.storeId, table.type, table.createdAt),
    index("contract_outbox_conversation_idx").on(table.conversationId, table.createdAt),
  ],
)

/**
 * Lo último que la administración dijo de cada tienda (`AccountState` de `@shared/contract`):
 * si puede seguir, su plan, cargos, pagos, avisos y soporte. Si la administración no responde,
 * gestorIA sigue con esto; sin nada guardado, deja trabajar.
 */
export const contractState = pgTable(
  "contract_state",
  {
    storeId: uuid("store_id").primaryKey(),
    /** La última respuesta; nula si nunca respondió. */
    state: jsonb("state").$type<Record<string, unknown>>(),
    /** Cuándo llegó esa respuesta. */
    receivedAt: timestamp("received_at", { withTimezone: true }),
    /** La última vez que se preguntó, respondiera o no. */
    triedAt: timestamp("tried_at", { withTimezone: true }).notNull().defaultNow(),
    /** Por qué falló la última pregunta; nulo si respondió. */
    lastError: text("last_error"),
  },
  (table) => [
    foreignKey({
      name: "contract_state_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Los pedidos de la administración ya recibidos (ADR 0214), por su `webhook-id`: el efecto y esta
 * fila van en la misma transacción, así que un pedido repetido devuelve la misma respuesta sin
 * hacer nada otra vez. Sin clave foránea a la tienda: el de abrir una que no se pudo abrir no la
 * tiene. Solo el dueño de la base la escribe.
 */
export const contractRequestReceipt = pgTable("contract_request_receipt", {
  webhookId: text("webhook_id").primaryKey(),
  type: text("type").notNull(),
  storeId: uuid("store_id"),
  status: text("status").$type<"done" | "failed">().notNull(),
  message: text("message"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
})

/** Cómo va el armado: por tomar, armándose, lista o no se pudo. */
export const DEMO_BUILD_STATES = ["pending", "building", "ready", "failed"] as const
export type DemoBuildState = (typeof DEMO_BUILD_STATES)[number]

/**
 * El armado de una tienda de demo que pidió la administración (`demo.build`, ADR 0254): lo que
 * pidió y cómo va. La tienda vacía nace al recibir el pedido; un trabajo la llena en una sola
 * transacción y avisa cada paso (`demo.progress`). Si falla, no queda nada a medias y un
 * `demo.build` nuevo la vuelve a armar. Sin clave foránea: vive con la tienda y se borra con
 * ella. Solo el dueño de la base la toca (sin `GRANT`).
 */
export const storeDemoBuild = pgTable(
  "store_demo_build",
  {
    storeId: uuid("store_id").primaryKey(),
    name: text("name").notNull(),
    kind: text("kind").$type<DemoStoreKind>().notNull(),
    currency: text("currency").notNull(),
    country: text("country"),
    /** Quien la presenta (alguien del equipo de la administración): entra como Dueño. */
    presenterUserId: text("presenter_user_id").notNull(),
    presenterName: text("presenter_name").notNull(),
    presenterEmail: text("presenter_email").notNull(),
    state: text("state").$type<DemoBuildState>().notNull().default("pending"),
    step: text("step"),
    done: integer("done").notNull().default(0),
    total: integer("total").notNull().default(1),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    /** Mientras se arma, late: si deja de latir, se da por fallida. */
    heartbeatAt: timestamp("heartbeat_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("store_demo_build_kind_check", inList("kind", DEMO_STORE_KINDS)),
    check("store_demo_build_state_check", inList("state", DEMO_BUILD_STATES)),
    check(
      "store_demo_build_progress_check",
      sql`${table.done} between 0 and ${table.total} and ${table.total} between 1 and 20`,
    ),
    index("store_demo_build_state_idx").on(table.state, table.createdAt),
  ],
)

/**
 * Cómo va la entrada de soporte: la pidió la administración, la aceptó o la rechazó el Dueño o
 * un Administrador, o la quitaron. Aceptada vale hasta `expires_at`; después ya no entra.
 */
export const SUPPORT_ACCESS_STATES = ["requested", "accepted", "rejected", "removed"] as const
export type SupportAccessState = (typeof SUPPORT_ACCESS_STATES)[number]

/**
 * La entrada de soporte a una tienda (ADR 0214): la pide la administración por el acuerdo, a nombre
 * de una persona del equipo de gestorIA, por un rato y para algo. Entra solo si el Dueño o un
 * Administrador la acepta, solo a mirar (`permissions.ts`) y hasta que vence o la quitan. Su id en
 * la cuenta única es el de su token: entra con su propia cuenta. Lo que pasa queda en
 * `store_event`.
 */
export const storeSupportAccess = pgTable(
  "store_support_access",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** La persona de soporte, por su id en la cuenta única (sin clave: quizá aún no entró aquí). */
    staffUserId: text("staff_user_id").notNull(),
    staffName: text("staff_name").notNull(),
    minutes: smallint("minutes").notNull(),
    reason: text("reason").notNull(),
    state: text("state").$type<SupportAccessState>().notNull().default("requested"),
    /** Hasta cuándo se puede aceptar el pedido. */
    requestExpiresAt: timestamp("request_expires_at", { withTimezone: true }).notNull(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    answeredBy: text("answered_by"),
    /** Aceptada: hasta cuándo entra. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** La primera vez que entró (queda también en `store_event`). */
    usedAt: timestamp("used_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: text("ended_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("store_support_access_state_check", inList("state", SUPPORT_ACCESS_STATES)),
    check("store_support_access_minutes_check", sql`${table.minutes} between 5 and 60`),
    check(
      "store_support_access_texts_check",
      sql`char_length(btrim(${table.reason})) between 3 and 500 and char_length(btrim(${table.staffName})) between 1 and 200`,
    ),
    check(
      "store_support_access_answer_check",
      sql`(${table.state} = 'requested') = (${table.answeredAt} is null) and (${table.answeredAt} is null) = (${table.answeredBy} is null) and (${table.expiresAt} is not null) = (${table.state} in ('accepted','removed') and ${table.answeredAt} is not null) and (${table.state} = 'removed') = (${table.endedAt} is not null)`,
    ),
    foreignKey({
      name: "store_support_access_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("store_support_access_store_idx").on(table.storeId, table.createdAt),
    index("store_support_access_staff_idx").on(table.staffUserId, table.expiresAt),
  ],
)

/**
 * Los primeros pasos de una tienda nueva (lienzo «gestorIA como odentIA», tablero 16; ADR 0227):
 * «Tu tienda está casi lista», en Inicio. Cada paso se marca solo con lo que ya está guardado en
 * su apartado: aquí va solo lo que no se ve en otra tabla, los pasos que la tienda saltó porque no
 * le aplican («No lo necesito») y cuándo quedó lista, para que la lista no vuelva.
 */
export const SETUP_STEPS = [
  "details",
  "catalog",
  "payments",
  "deliveries",
  "chats",
  "sofi",
  "team",
] as const
export type SetupStep = (typeof SETUP_STEPS)[number]

export const storeSetup = pgTable(
  "store_setup",
  {
    storeId: uuid("store_id").primaryKey(),
    skipped: text("skipped").array().$type<SetupStep[]>().notNull().default(sql`'{}'::text[]`),
    /** Con todos los pasos hechos o saltados: desde entonces, la lista no vuelve. */
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** Quién saltó el último paso; nulo si lo anotó el sistema (al quedar lista). */
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_setup_skipped_check",
      sql.raw(`skipped <@ ARRAY[${SETUP_STEPS.map((step) => `'${step}'`).join(",")}]::text[]`),
    ),
    foreignKey({
      name: "store_setup_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Los avisos al celular (lienzo «gestorIA como odentIA», tablero 15): de qué avisa gestorIA con la
 * app cerrada. Cada uno lo recibe quien puede resolverlo (`permissions.ts` de la API) y abre la
 * pantalla que lo resuelve.
 *
 * - `pagos`: un pago por confirmar (una captura, o un link que no coincide).
 * - `chats`: un chat que Sofi pasó a una persona.
 * - `no_entregado`: una entrega que volvió sin entregarse.
 * - `sofi_pedido`: un pedido que armó Sofi.
 * - `dinero`: lo de dinero de toda la tienda (un pago por link que entró).
 * - `preguntas`: lo que Sofi no supo de un producto y una clienta espera (va a «Te toca»).
 * - `equipo`: un repartidor de fuera aceptó la invitación («Kevin se unió»).
 */
export const PUSH_KINDS = [
  "payments",
  "chats",
  "undelivered",
  "sofi_order",
  "money",
  "questions",
  "team",
  "whatsapp",
  "tax",
] as const
export type PushKind = (typeof PUSH_KINDS)[number]

/**
 * Un celular (o una compu) que recibe los avisos de una persona: su suscripción del navegador
 * (push web, RFC 8030 y 8291). Es de la persona, no de una tienda: la app es un solo origen, así
 * que cada celular se activa una vez y le llega lo de todas sus tiendas. La dirección es única:
 * un navegador recibe los de una sola persona.
 */
export const pushDevice = pgTable(
  "push_device",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    endpoint: text("endpoint").notNull(),
    /** Las claves del navegador para cifrar cada aviso (RFC 8291), en base64url. */
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    /**
     * La app donde se activó: la de la tienda o gestorIA Reparto (otro origen, otro service worker).
     * Cada aviso sale solo a las de su app: lo del repartidor no abre rutas de la tienda.
     */
    app: text("app").notNull().default("store").$type<"store" | "courier" | "reparto_android">(),
    fcmToken: text("fcm_token"),
    /** Cuándo salió «Listo» a este celular, para que se vea que funciona. Lo anota el sistema. */
    welcomedAt: timestamp("welcomed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("push_device_endpoint_key").on(table.endpoint),
    check("push_device_app_check", sql`${table.app} in ('store', 'courier', 'reparto_android')`),
    check(
      "push_device_keys_check",
      sql`(${table.app} = 'reparto_android' and ${table.fcmToken} is not null and char_length(${table.fcmToken}) between 16 and 4096 and ${table.endpoint} like 'fcm:%' and ${table.auth} = '' and ${table.p256dh} = '') or (${table.app} <> 'reparto_android' and ${table.fcmToken} is null and char_length(${table.endpoint}) between 10 and 1000 and char_length(${table.p256dh}) between 1 and 200 and char_length(${table.auth}) between 1 and 100)`,
    ),
    foreignKey({
      name: "push_device_user_id_fkey",
      columns: [table.userId],
      foreignColumns: [accountCopy.userId],
    }).onDelete("cascade"),
    index("push_device_user_idx").on(table.userId, table.createdAt),
  ],
)

/**
 * Lo que toca avisar y todavía no se avisa (ADR 0247, segunda parte), anotado por la base cuando
 * pasa: a un repartidor le asignan, le cambian o le quitan una entrega (`assigned`, `changed`,
 * `removed`), o una tienda lo agrega con su QR (`added` para él, `joined` para el equipo). Lo escriben
 * los disparadores y lo lee y cierra el sistema (el dueño de la base): la aplicación no la toca.
 * El sistema la toma una vez (`claimed_at`, antes de enviar) y anota cómo salió (`outcome`): un
 * envío que falla o queda en duda no se repite.
 */
export const pushNotice = pgTable(
  "push_notice",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    kind: text("kind").notNull().$type<"assigned" | "changed" | "removed" | "joined" | "added">(),
    /** El repartidor a quien toca (`store_courier.id`). */
    courierId: uuid("courier_id").notNull(),
    orderId: uuid("order_id"),
    /** El día de la entrega, en la hora de la tienda. */
    day: date("day"),
    /** Una clave única por lo que se avisa una sola vez (`unio:<repartidor>`). */
    key: text("key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    /** `enviado`, `duda` (el servicio falló), `sin_celular` (nadie con la app activada) u `omitido`. */
    outcome: text("outcome").$type<"sent" | "in_doubt" | "no_device" | "skipped">(),
  },
  (table) => [
    check(
      "push_notice_kind_check",
      sql`${table.kind} in ('assigned', 'changed', 'removed', 'joined', 'added')`,
    ),
    check(
      "push_notice_outcome_check",
      sql`${table.outcome} is null or ${table.outcome} in ('sent', 'in_doubt', 'no_device', 'skipped')`,
    ),
    uniqueIndex("push_notice_key_uidx").on(table.key).where(sql`${table.key} is not null`),
    index("push_notice_pending_idx").on(table.createdAt).where(sql`${table.claimedAt} is null`),
    foreignKey({
      name: "push_notice_courier_fkey",
      columns: [table.storeId, table.courierId],
      foreignColumns: [storeCourier.storeId, storeCourier.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Qué le llega a cada persona de cada tienda: lo que eligió en Configuración › Avisos al
 * celular, que vale en todos sus celulares, y hasta dónde ya miró el sistema para no avisar dos
 * veces lo mismo. Va unido a su lugar en el equipo: quien deja la tienda deja de recibirlos.
 */
export const pushChoice = pgTable(
  "push_choice",
  {
    storeId: uuid("store_id").notNull(),
    userId: text("user_id").notNull(),
    /** Lo que eligió, entre lo que su rol puede resolver. Nulo: lo de su rol por omisión. */
    kinds: text("kinds").array().$type<PushKind[]>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Lo escribe el sistema, antes de enviar: el último paso de los pedidos (`order_event.seq`)
     * ya mirado y los chats que ya esperaban. Nulos: todavía no miró; la primera vez no avisa lo
     * que ya estaba.
     */
    lastEventSeq: bigint("last_event_seq", { mode: "number" }),
    chatsSeen: uuid("chats_seen").array(),
    /** Lo que Sofi no supo y ya se avisó (`product_question.id`): lo escribe el sistema. */
    questionsSeen: uuid("questions_seen").array(),
    /** La última caída del WhatsApp de la tienda ya avisada (`store_whatsapp.lost_at`). */
    whatsappLostSeen: timestamp("whatsapp_lost_seen", { withTimezone: true }),
    taxSeen: text("tax_seen").array(),
  },
  (table) => [
    primaryKey({ name: "push_choice_pkey", columns: [table.storeId, table.userId] }),
    check(
      "push_choice_kinds_check",
      sql`${table.kinds} is null or ${table.kinds} <@ ${sql.raw(`array[${PUSH_KINDS.map((kind) => `'${kind}'`).join(",")}]::text[]`)}`,
    ),
    foreignKey({
      name: "push_choice_member_fkey",
      columns: [table.storeId, table.userId],
      foreignColumns: [storeMember.storeId, storeMember.userId],
    }).onDelete("cascade"),
  ],
)

/*
 * Argos hace el marketing solo (lienzo «Clientas bien perfiladas y Argos que hace el marketing
 * solo», decisiones 5 a 14; ADR 0240). Argos decide cada campaña con cuentas fijas y se la ENCARGA a
 * Sofi: para quién, por qué (con su dato), qué ofrecer dentro del margen, el plazo y lo que no debe
 * hacer. El primer mensaje es el texto fijo de la campaña (la plantilla de Meta) y queda escrito sin
 * enviarse hasta la Bandeja; desde que ella responde, Sofi conversa y vende con el encargo.
 */

/** Las nueve campañas, en el orden en que ganan si una clienta entra en dos. */
export const ARGOS_ACTIONS = [
  "cart",
  "pairs_with",
  "repurchase",
  "birthday",
  "vip",
  "win_back",
  "wake_up",
  "new",
  "clearance",
] as const
export type ArgosAction = (typeof ARGOS_ACTIONS)[number]

/** Cómo sale cada campaña: sola (por defecto), pidiendo el sí de una persona, o en pausa. */
export const ARGOS_ACTION_MODES = ["auto", "permission", "paused"] as const
export type ArgosActionMode = (typeof ARGOS_ACTION_MODES)[number]

/** Lo que pone la tienda para Argos. Sin fila, las cifras por defecto de abajo. */
export const argosSettings = pgTable(
  "argos_settings",
  {
    storeId: uuid("store_id").primaryKey(),
    /** El tope por clienta, en todo Argos: mensajes por semana y por mes. */
    weekCap: smallint("week_cap").notNull().default(1),
    monthCap: smallint("month_cap").notNull().default(4),
    /** El presupuesto de Meta del mes, en céntimos de la moneda de la tienda (S/ 30). */
    metaBudgetCents: integer("meta_budget_cents").notNull().default(3000),
    /** Lo que una persona dejó pasar del presupuesto en `budget_month`, en céntimos. */
    budgetExtraCents: integer("budget_extra_cents").notNull().default(0),
    budgetMonth: date("budget_month"),
    /** Cuándo escribe, en la hora de la tienda: de `from_hour` a `until_hour`, esos días (1 = lunes). */
    fromHour: smallint("from_hour").notNull().default(10),
    untilHour: smallint("until_hour").notNull().default(19),
    days: smallint("days").array().notNull().default(sql`'{1,2,3,4,5,6}'::smallint[]`),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "argos_settings_numbers_check",
      sql`${table.weekCap} between 0 and 7 and ${table.monthCap} between 0 and 31 and ${table.weekCap} <= ${table.monthCap} and ${table.metaBudgetCents} between 0 and 10000000 and ${table.budgetExtraCents} >= 0 and ${table.fromHour} between 0 and 23 and ${table.untilHour} between 1 and 24 and ${table.fromHour} < ${table.untilHour} and cardinality(${table.days}) between 1 and 7 and ${table.days} <@ '{1,2,3,4,5,6,7}'::smallint[]`,
    ),
    foreignKey({
      name: "argos_settings_store_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/** Cómo sale cada campaña en la tienda. Sin fila: sola. */
export const argosActionSetting = pgTable(
  "argos_action_setting",
  {
    storeId: uuid("store_id").notNull(),
    action: text("action").$type<ArgosAction>().notNull(),
    mode: text("mode").$type<ArgosActionMode>().notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.action] }),
    check("argos_action_setting_action_check", inList("action", ARGOS_ACTIONS)),
    check("argos_action_setting_mode_check", inList("mode", ARGOS_ACTION_MODES)),
    foreignKey({
      name: "argos_action_setting_store_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/**
 * Lo que cobra Meta por mensaje entregado, por país, categoría y moneda, desde un día (su hoja de
 * tarifas). El costo de un mensaje se estima con la tarifa vigente ese día. Es de todas las
 * tiendas: la escribe una migración y la app solo la lee.
 */
export const META_CATEGORIES = ["marketing", "utility", "service"] as const
export type MetaCategory = (typeof META_CATEGORIES)[number]

export const metaRate = pgTable(
  "meta_rate",
  {
    /** ISO 3166-1 alfa-2. */
    country: text("country").notNull(),
    category: text("category").$type<MetaCategory>().notNull(),
    /** ISO 4217. */
    currency: text("currency").notNull(),
    /** Por mensaje, en millonésimas de la moneda (S/ 0,2339 = 233900). */
    rateMicros: bigint("rate_micros", { mode: "number" }).notNull(),
    validFrom: date("valid_from").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.country, table.category, table.currency, table.validFrom] }),
    check("meta_rate_category_check", inList("category", META_CATEGORIES)),
    check(
      "meta_rate_codes_check",
      sql`${table.country} ~ '^[A-Z]{2}$' and ${table.currency} ~ '^[A-Z]{3}$' and ${table.rateMicros} >= 0`,
    ),
  ],
)

/**
 * Dónde va cada encargo: planeado (en «Lo que hará»), espera el sí (la campaña pide permiso o pasa
 * el presupuesto), escrito (el primer mensaje quedó en la conversación), cerrado (venció su plazo o
 * ella pidió la baja) o descartado (una persona lo quitó, o dejó de cumplir antes de escribirse).
 */
export const ARGOS_BRIEF_STATES = [
  "planned",
  "waiting_permission",
  "waiting_budget",
  "written",
  "closed",
  "discarded",
] as const
export type ArgosBriefState = (typeof ARGOS_BRIEF_STATES)[number]

/**
 * Cómo va el envío del primer mensaje: en cola hasta la Bandeja; después, lo que diga el aviso del
 * canal. Ninguna pantalla dice «enviado» sin ese aviso, y nada ambiguo se reintenta.
 */
export const ARGOS_SEND_STATES = ["queued", "sent", "delivered", "read", "failed"] as const
export type ArgosSendState = (typeof ARGOS_SEND_STATES)[number]

/** Por qué espera el sí un encargo: el permiso que pidió la tienda o el presupuesto del mes. */
export const ARGOS_BRIEF_WAITS = ["permission", "budget"] as const
export type ArgosBriefWait = (typeof ARGOS_BRIEF_WAITS)[number]

/** Lo que Argos le encarga ofrecer a Sofi, dentro del margen de la tienda. */
export interface ArgosOffer {
  /** En palabras, para Sofi y para la pantalla: «Sandalia de plataforma blanca 37 a S/ 139…». */
  text: string
  /** Lo que se ofrece (el cumpleaños ofrece el envío gratis y no lleva producto). */
  productId?: string
  variantId?: string
  /** Su precio de hoy y lo más bajo que Sofi puede llegar: nunca bajo el mínimo de la tienda. */
  priceCents?: number
  floorCents?: number
  /** Envío gratis en su próxima compra (lo pone la tienda, del mismo margen). */
  freeDelivery?: boolean
  /** La promoción que ofrece (el adelanto VIP, la liquidación): no se repite en otra campaña. */
  promotionId?: string
}

export const argosBrief = pgTable(
  "argos_brief",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    /** Su conversación de WhatsApp: Meta no deja escribir primero por otro canal. */
    conversationId: uuid("conversation_id"),
    action: text("action").$type<ArgosAction>().notNull(),
    /** Sobre qué: el pedido, el producto, el año del cumpleaños. Uno por clienta, campaña y referencia. */
    ref: text("ref").notNull(),
    /** El lunes de la semana del plan, en la hora de la tienda. */
    weekOf: date("week_of").notNull(),
    /** Por qué salió, con su dato: «compró sandalias hace 62 días y su ritmo es cada 40». */
    reason: text("reason").notNull(),
    offer: jsonb("offer").$type<ArgosOffer>().notNull(),
    /** Hasta cuándo vale lo que ofrece; la campaña cierra sola después. */
    deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
    dont: text("dont").array().notNull().default(sql`'{}'::text[]`),
    state: text("state").$type<ArgosBriefState>().notNull().default("planned"),
    /** El primer mensaje: el texto fijo de la campaña, escrito como de Sofi. */
    messageId: uuid("message_id"),
    /** Pasadas 24 h de su último mensaje, sale con esta plantilla de marketing aprobada. */
    template: text("template"),
    /**
     * Lo que cobraría Meta, en millonésimas de la moneda de la tienda (0 dentro de las 24 h). Null:
     * no había tarifa para su país o su moneda, el costo no se sabe (solo sale con el sí).
     */
    costMicros: bigint("cost_micros", { mode: "number" }).default(0),
    sendState: text("send_state").$type<ArgosSendState>(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /**
     * Por qué esperó el sí la última vez que Argos lo dejó esperando: «permiso» (la tienda lo pidió)
     * o «presupuesto» (pasaba el del mes o el costo no se sabía). El sí de una persona no lo cambia:
     * así la vuelta sabe si ese sí ya fue el del presupuesto. Lo escribe solo Argos.
     */
    waitsFor: text("waits_for").$type<ArgosBriefWait>(),
    /** Por qué terminó (descartado o cerrado), en palabras de la tienda: «Sofi está apagada». */
    endReason: text("end_reason"),
    /** Quién dio el sí (permiso o presupuesto) o lo quitó, y cuándo. */
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("argos_brief_action_check", inList("action", ARGOS_ACTIONS)),
    check("argos_brief_state_check", inList("state", ARGOS_BRIEF_STATES)),
    check(
      "argos_brief_send_check",
      sql`(${table.sendState} is null or ${inList("send_state", ARGOS_SEND_STATES)}) and (${table.state} in ('written','closed') or ${table.messageId} is null) and (${table.sentAt} is null or ${table.sendState} in ('sent','delivered','read'))`,
    ),
    check(
      "argos_brief_texts_check",
      sql`char_length(btrim(${table.reason})) between 3 and 300 and char_length(${table.ref}) between 1 and 80 and cardinality(${table.dont}) <= 8 and ${table.costMicros} >= 0 and jsonb_typeof(${table.offer}) = 'object'`,
    ),
    check(
      "argos_brief_wait_check",
      sql`(${table.waitsFor} is null or ${inList("waits_for", ARGOS_BRIEF_WAITS)}) and (${table.endReason} is null or char_length(btrim(${table.endReason})) between 3 and 200)`,
    ),
    check(
      "argos_brief_decided_check",
      sql`(${table.decidedAt} is null) = (${table.decidedBy} is null)`,
    ),
    foreignKey({
      name: "argos_brief_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "argos_brief_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }),
    unique("argos_brief_store_id_key").on(table.storeId, table.id),
    uniqueIndex("argos_brief_once_uidx").on(
      table.storeId,
      table.customerId,
      table.action,
      table.ref,
    ),
    index("argos_brief_week_idx").on(table.storeId, table.weekOf, table.state),
    index("argos_brief_conversation_idx").on(table.storeId, table.conversationId, table.createdAt),
  ],
)

/* ------------------------------------------------------------------------------------------- */
/*  Cambios y devoluciones con la política de cada tienda (lienzo de Pedidos, tableros 10 y 11) */
/* ------------------------------------------------------------------------------------------- */

/** Los rubros con una política recomendada (tablero 11). */
export const RETURN_RUBROS = ["footwear", "clothing", "cosmetics", "technology", "home"] as const
export type ReturnRubro = (typeof RETURN_RUBROS)[number]
/** Lo que una tienda puede no cambiar (salvo falla). */
export const NOT_EXCHANGED = ["opened", "underwear", "custom_made", "broken_seal"] as const
export type NotExchanged = (typeof NOT_EXCHANGED)[number]
export const REFUND_RULES = ["yes", "fault", "no"] as const
export const ON_SALE_RULES = ["normal", "exchange_only", "no"] as const
export const MONEY_BACK = ["original_method", "store_credit", "customer_choice"] as const
export const RETURN_SHIPPING = ["store", "customer", "fault"] as const
export const REFUND_WHEN = ["on_review", "on_pickup", "fault_photo"] as const
export const NO_STOCK_ORDERS = [
  "other_credit_refund",
  "credit_other_refund",
  "other_refund_credit",
] as const
/** Lo que le cuesta a ella cada cambio: nada, el envío del cambio o un monto fijo por cambio. */
export const EXCHANGE_COSTS = ["free", "shipping", "fee"] as const
export type ExchangeCost = (typeof EXCHANGE_COSTS)[number]
/** Por cuál lo puede cambiar: por cualquiera (paga la diferencia) o solo por uno de igual o mayor valor. */
export const PRICE_UP_RULES = ["any", "same_or_more"] as const
/** Si lo nuevo cuesta menos, la diferencia: queda como saldo a favor, se le devuelve o no se devuelve. */
export const PRICE_DOWN_RULES = ["credit", "refund", "keep"] as const
/** Quién paga el envío del recojo de una devolución (o el de lo fallado): ella o la tienda. */
export const PICKUP_PAYERS = ["customer", "store"] as const
/** Si vino fallado, qué se ofrece: elige ella (cambio o su dinero), solo cambio, o lo revisa una persona. */
export const FAULT_OFFERS = ["choice", "exchange_only", "review"] as const
/** Las partes de la pantalla que la tienda ya revisó (las tres líneas de arriba cuentan como una). */
export const POLICY_PARTS = ["lines", "fault", "how", "rules", "note"] as const
/** Cómo recupera la clienta lo que pagó en una devolución: saldo a favor, su dinero o lo elige ella. */
export const RETURN_MONEY = ["credit", "refund", "choice"] as const
export type ReturnMoney = (typeof RETURN_MONEY)[number]

/** Un bloque del texto de las páginas de la política: un título o un párrafo (con lo importante entre `**`). */
export interface PolicyPageBlock {
  kind: "h" | "p"
  text: string
}

/**
 * El texto largo de las dos páginas de la tienda en línea («Cambios y devoluciones» y «Garantía»):
 * lo escribe la IA con la política (`by: "ai"`) o lo corrigió una persona (`by: "person"`).
 * `basis` es la huella de la política con que se escribió: si ya no es la de hoy, el texto quedó
 * atrás. `missing`: lo que la clienta va a preguntar y la política no dice.
 */
export interface PolicyPageText {
  returns: PolicyPageBlock[]
  warranty: PolicyPageBlock[]
  by: "ai" | "person"
  basis: string
  missing: string[]
  writtenBy: string
  writtenAt: string
}
export type PolicyPart = (typeof POLICY_PARTS)[number]

/**
 * La política de cambios y devoluciones de la tienda (lienzo «Cambios y devoluciones, en dos»):
 * si no le quedó o no le gustó, el cambio y la devolución, cada uno con su sí o no (la devolución
 * deja saldo a favor, su dinero o lo elige ella: `credit_on` y `refund_on`, con el mismo plazo y el
 * mismo recojo en las dos); aparte, si vino fallado; y cómo lo devuelve, los productos con otra regla
 * (`store_return_rule`) y una nota. Sin fila, o sin `adopted_at`, Sofi no promete cambios ni
 * devoluciones: la tienda ve la que le proponemos hasta que toca «Usar esta política».
 *
 * `rubro`, `refunds`, `money`, `offer_first`, `return_shipping`, `on_sale`, `not_exchanged` y
 * `no_stock` son de la forma de antes: el servidor ya no los lee ni los escribe (quedan con su
 * valor por defecto para la versión anterior durante el despliegue) y se borran en otro cambio.
 */
export const storeReturnPolicy = pgTable(
  "store_return_policy",
  {
    storeId: uuid("store_id").primaryKey(),
    rubro: text("rubro").$type<ReturnRubro>().notNull().default("footwear"),
    exchanges: boolean("exchanges").notNull(),
    refunds: text("refunds").$type<(typeof REFUND_RULES)[number]>().notNull().default("yes"),
    exchangeDays: smallint("exchange_days").notNull(),
    refundDays: smallint("refund_days").notNull(),
    faultDays: smallint("fault_days").notNull(),
    /**
     * La garantía de la tienda (una sola, la que vale si el producto no dice otra): con plazo
     * ISO 8601 (`warranty_duration`) o ninguna. `fault_days` queda como copia en días para la
     * versión anterior del servidor durante el despliegue.
     */
    warranty: text("warranty").$type<"custom" | "none">().notNull().default("custom"),
    warrantyDuration: text("warranty_duration"),
    warrantyCovers: text("warranty_covers"),
    unused: boolean("unused").notNull(),
    withTag: boolean("with_tag").notNull(),
    withBox: boolean("with_box").notNull(),
    notExchanged: text("not_exchanged")
      .array()
      .$type<NotExchanged[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    onSale: text("on_sale").$type<(typeof ON_SALE_RULES)[number]>().notNull().default("normal"),
    money: text("money").$type<(typeof MONEY_BACK)[number]>().notNull().default("customer_choice"),
    offerFirst: text("offer_first")
      .$type<"store_credit" | "original_method">()
      .notNull()
      .default("store_credit"),
    /** Cuántos meses dura el saldo a favor; nulo: no vence. */
    creditMonths: smallint("credit_months"),
    returnShipping: text("return_shipping")
      .$type<(typeof RETURN_SHIPPING)[number]>()
      .notNull()
      .default("fault"),
    freeExchanges: smallint("free_exchanges").notNull(),
    byCourier: boolean("by_courier").notNull(),
    atStore: boolean("at_store").notNull(),
    byAgency: boolean("by_agency").notNull(),
    refundWhen: text("refund_when").$type<(typeof REFUND_WHEN)[number]>().notNull(),
    noStock: text("no_stock")
      .$type<(typeof NO_STOCK_ORDERS)[number]>()
      .notNull()
      .default("other_credit_refund"),
    /** Cambio: lo que le cuesta (con `free_exchanges` primeros gratis por pedido) y la diferencia. */
    exchangeCost: text("exchange_cost").$type<ExchangeCost>().notNull().default("shipping"),
    exchangeFeeCents: integer("exchange_fee_cents").notNull().default(0),
    /** Con un monto fijo: si también lo paga cuando lo trae a la tienda. */
    exchangeFeeAtStore: boolean("exchange_fee_at_store").notNull().default(true),
    priceUp: text("price_up").$type<(typeof PRICE_UP_RULES)[number]>().notNull().default("any"),
    priceDown: text("price_down")
      .$type<(typeof PRICE_DOWN_RULES)[number]>()
      .notNull()
      .default("credit"),
    /**
     * La devolución deja saldo a favor (`credit_on`), su dinero (`refund_on`) o las dos (elige ella),
     * con un solo plazo y un solo recojo, copiados en las dos (`returnToStored` de la API).
     * `credit_months`: cuándo vence el saldo.
     */
    creditOn: boolean("credit_on").notNull().default(true),
    creditDays: smallint("credit_days").notNull().default(7),
    creditPickup: text("credit_pickup")
      .$type<(typeof PICKUP_PAYERS)[number]>()
      .notNull()
      .default("customer"),
    /** Con su dinero: `refund_days` y `refund_pickup` copian los del saldo; `refund_when`, cuándo vuelve. */
    refundOn: boolean("refund_on").notNull().default(false),
    refundPickup: text("refund_pickup")
      .$type<(typeof PICKUP_PAYERS)[number]>()
      .notNull()
      .default("customer"),
    /** Si vino fallado: qué se ofrece, quién paga el envío y cuándo se devuelve su dinero. */
    faultOffer: text("fault_offer")
      .$type<(typeof FAULT_OFFERS)[number]>()
      .notNull()
      .default("choice"),
    faultShipping: text("fault_shipping")
      .$type<(typeof PICKUP_PAYERS)[number]>()
      .notNull()
      .default("store"),
    faultWhen: text("fault_when")
      .$type<(typeof REFUND_WHEN)[number]>()
      .notNull()
      .default("on_review"),
    /** La nota para la clienta, tal cual (opcional). */
    note: text("note"),
    /**
     * Cómo recupera lo que pagó en una devolución. Se guarda también con la devolución apagada, para
     * que al encenderla vuelva como estaba (`credit_on`/`refund_on` quedan en falso apagada).
     */
    returnMoney: text("return_money").$type<ReturnMoney>().notNull().default("credit"),
    /** El texto de las dos páginas de la política en la tienda en línea; nulo: todavía no hay. */
    pageText: jsonb("page_text").$type<PolicyPageText>(),
    /** Desde cuándo Sofi la usa («Usar esta política»); nulo: todavía no promete nada. */
    adoptedAt: timestamp("adopted_at", { withTimezone: true }),
    /** Las partes que la tienda ya revisó. */
    reviewed: text("reviewed").array().$type<PolicyPart[]>().notNull().default(sql`'{}'::text[]`),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_return_policy_choices_check",
      sql`${inList("rubro", RETURN_RUBROS)} and ${inList("refunds", REFUND_RULES)} and ${inList("on_sale", ON_SALE_RULES)} and ${inList("money", MONEY_BACK)} and offer_first in ('store_credit','original_method') and ${inList("return_shipping", RETURN_SHIPPING)} and ${inList("refund_when", REFUND_WHEN)} and ${inList("no_stock", NO_STOCK_ORDERS)} and ${table.notExchanged} <@ ${sql.raw(`array[${NOT_EXCHANGED.map((x) => `'${x}'`).join(",")}]::text[]`)}`,
    ),
    check(
      "store_return_policy_numbers_check",
      sql`${table.exchangeDays} between 1 and 365 and ${table.refundDays} between 1 and 365 and ${table.faultDays} between 1 and 730 and (${table.creditMonths} is null or ${table.creditMonths} in (6, 12)) and ${table.freeExchanges} between 0 and 3 and (${table.byCourier} or ${table.atStore} or ${table.byAgency})`,
    ),
    check(
      "store_return_policy_lines_check",
      sql`${inList("exchange_cost", EXCHANGE_COSTS)} and ${inList("price_up", PRICE_UP_RULES)} and ${inList("price_down", PRICE_DOWN_RULES)} and ${inList("credit_pickup", PICKUP_PAYERS)} and ${inList("refund_pickup", PICKUP_PAYERS)} and ${inList("fault_offer", FAULT_OFFERS)} and ${inList("fault_shipping", PICKUP_PAYERS)} and ${inList("fault_when", REFUND_WHEN)} and ${inList("return_money", RETURN_MONEY)} and ${table.creditDays} between 1 and 365 and ${table.exchangeFeeCents} between 0 and 100000000 and (${table.exchangeCost} <> 'fee' or ${table.exchangeFeeCents} > 0) and (${table.note} is null or char_length(btrim(${table.note})) between 1 and 300) and ${table.reviewed} <@ ${sql.raw(`array[${POLICY_PARTS.map((x) => `'${x}'`).join(",")}]::text[]`)}`,
    ),
    foreignKey({
      name: "store_return_policy_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/** A qué productos va una regla: una categoría, un producto, lo vendido en oferta o un grupo de antes. */
export const RETURN_RULE_TARGETS = ["category", "product", "on_sale", "group"] as const
export type ReturnRuleTarget = (typeof RETURN_RULE_TARGETS)[number]
/**
 * La regla: sin cambio ni devolución, solo cambio, solo cambio o saldo a favor, otro plazo, o como
 * los demás con una condición escrita (la mira una persona al revisar lo que vuelve).
 */
export const RETURN_RULE_KINDS = [
  "none",
  "exchange_only",
  "exchange_or_credit",
  "days",
  "condition",
] as const
export type ReturnRuleKind = (typeof RETURN_RULE_KINDS)[number]

/**
 * «Productos con otra regla» (lienzo «Cambios y devoluciones, de nuevo», tablero 05): una lista corta
 * por categoría o por producto, más lo vendido en oferta. Si dos tocan el mismo producto, manda la
 * del producto, después la de su categoría, después la de oferta. `group` es lo que la tienda tenía
 * marcado en «Lo que no se cambia» de la forma de antes: vale cuando el caso dice que es de ese
 * grupo (`return_case.not_changeable`), como hasta hoy, hasta que la tienda elija sus categorías.
 * Si vino fallado, ninguna regla cuenta: vale «Si vino fallado».
 */
export const storeReturnRule = pgTable(
  "store_return_rule",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    position: smallint("position").notNull(),
    target: text("target").$type<ReturnRuleTarget>().notNull(),
    category: text("category"),
    productId: uuid("product_id"),
    groupKey: text("group_key").$type<NotExchanged>(),
    kind: text("kind").$type<ReturnRuleKind>().notNull(),
    days: smallint("days"),
    condition: text("condition"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_return_rule_choices_check",
      sql`${inList("target", RETURN_RULE_TARGETS)} and ${inList("kind", RETURN_RULE_KINDS)} and (${table.target} = 'category') = (${table.category} is not null) and (${table.target} = 'product') = (${table.productId} is not null) and (${table.target} = 'group') = (${table.groupKey} is not null) and (${table.groupKey} is null or ${inList("group_key", NOT_EXCHANGED)}) and (${table.category} is null or char_length(btrim(${table.category})) between 1 and 60) and (${table.kind} = 'days') = (${table.days} is not null) and (${table.days} is null or ${table.days} between 1 and 365) and (${table.kind} = 'condition') = (${table.condition} is not null) and (${table.condition} is null or char_length(btrim(${table.condition})) between 3 and 200) and ${table.position} between 0 and 49`,
    ),
    foreignKey({
      name: "store_return_rule_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "store_return_rule_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    index("store_return_rule_store_idx").on(table.storeId, table.position),
  ],
)

/**
 * La regla con que se vendió una línea (copiada al anotar el pedido, como la garantía): `store` es
 * que se vendió con la política de la tienda, sin otra regla.
 */
export interface SoldReturnRule {
  kind: ReturnRuleKind | "store"
  days?: number | null
  condition?: string | null
  /** Cómo la nombra la tienda: «Ropa interior», «Crema Hidratante 50 ml». */
  label?: string | null
}

export const RETURN_CASE_KINDS = ["exchange", "return"] as const
export type ReturnCaseKind = (typeof RETURN_CASE_KINDS)[number]
/** Por qué vuelve (los motivos del prototipo; «Lo que aprende gestorIA» los cuenta). */
export const RETURN_MOTIVES = [
  "too_small",
  "too_big",
  "fault",
  "unwanted",
  "other_model",
  "color",
] as const
export type ReturnMotive = (typeof RETURN_MOTIVES)[number]
/**
 * Cómo vuelve el producto: lo recoge el repartidor (en un cambio, en el mismo viaje en que lleva lo
 * nuevo), lo trae a la tienda, o llega por agencia.
 */
export const RETURN_WAYS = ["pickup", "store", "agency"] as const
export type ReturnWay = (typeof RETURN_WAYS)[number]
/**
 * Los pasos del caso (tablero 10; punto 8 de «Para programar»): solicitado, aprobado (o no se hizo:
 * rechazado), recibido (recogido, lo trajo o llegó por agencia), revisado y cerrado (el cambio
 * enviado, el dinero devuelto o el saldo a favor).
 */
export const RETURN_CASE_STATES = [
  "requested",
  "approved",
  "rejected",
  "received",
  "reviewed",
  "closed",
] as const
export type ReturnCaseState = (typeof RETURN_CASE_STATES)[number]
/** Devolver por la pasarela (dinero): se está pidiendo, no se sabe si salió, o la pasarela no lo hizo. */
export const REFUND_ATTEMPTS = ["sending", "in_doubt", "rejected"] as const
export type RefundAttempt = (typeof REFUND_ATTEMPTS)[number]

export interface CaseLine {
  variantId: string
  quantity: number
}

/**
 * Un cambio o una devolución (lienzo de Pedidos, tableros 10 y 11): enlazado al pedido entregado,
 * que no se toca. Lo pide la clienta (Sofi lo deja armado según la política) o lo anota una persona;
 * lo aprueba una persona, o Sofi si la casilla de Configuración › Sofi está desmarcada y está dentro
 * de la política. El pedido del cambio (`exchange_order_id`, con `createExchangeIn`) sale al aprobar
 * un cambio y, en una devolución, al revisar lo que volvió. Cada paso guarda quién y cuándo. Es
 * también el tema que Sofi pasó a una persona (como el ADR 0050 de las clínicas): la conversación
 * sigue con Sofi.
 */
export const returnCase = pgTable(
  "return_case",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** El pedido entregado. */
    orderId: uuid("order_id").notNull(),
    /** El pedido del cambio (o de la devolución). */
    exchangeOrderId: uuid("exchange_order_id"),
    customerId: uuid("customer_id"),
    /** La conversación donde lo pidió (el tema que tiene una persona); nula si lo anotó el equipo. */
    conversationId: uuid("conversation_id"),
    kind: text("kind").$type<ReturnCaseKind>().notNull(),
    motive: text("motive").$type<ReturnMotive>().notNull(),
    /** Lo que escribió la clienta, tal cual. */
    said: text("said"),
    /** Si es de lo que la tienda no cambia (lo dijo la clienta o la persona). */
    notChangeable: text("not_changeable").$type<NotExchanged>(),
    /** Lo que vuelve (variantes del entregado) y lo que se lleva. */
    returns: jsonb("returns").$type<CaseLine[]>().notNull(),
    takes: jsonb("takes").$type<CaseLine[]>().notNull().default([]),
    way: text("way").$type<ReturnWay>().notNull(),
    /** Por agencia: cuál, desde dónde y su número de envío. */
    agency: text("agency"),
    agencyCity: text("agency_city"),
    tracking: text("tracking"),
    /** El recojo: su día, su repartidor y su franja (Despachos los suma como paradas del día). */
    pickupOn: date("pickup_on"),
    courierId: uuid("courier_id"),
    slotStart: smallint("slot_start"),
    slotEnd: smallint("slot_end"),
    /** Lo que eligió para su dinero, si la política la deja elegir. */
    wants: text("wants").$type<"original_method" | "store_credit">(),
    /** Quedó fuera de la política y la clienta insiste: lo decide una persona («Decidir»). */
    insists: boolean("insists").notNull().default(false),
    state: text("state").$type<ReturnCaseState>().notNull().default("requested"),
    /** Lo que se acordó al aprobar: la evaluación de la política de ese momento. */
    terms: jsonb("terms").$type<Record<string, unknown>>(),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Fuera de la política: la excepción (o no hacerla) con su motivo escrito. */
    exception: boolean("exception").notNull().default(false),
    decisionNote: text("decision_note"),
    receivedBy: text("received_by"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    /** Cómo llegó: lo que dijo quien lo recogió («con su caja, sin uso»). */
    receivedNote: text("received_note"),
    reviewedBy: text("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** Devolver por la pasarela (dinero): el intento, cuándo y lo que pasó. */
    refundAttempt: text("refund_attempt").$type<RefundAttempt>(),
    refundAttemptAt: timestamp("refund_attempt_at", { withTimezone: true }),
    refundAttemptNote: text("refund_attempt_note"),
    closedBy: text("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Los mensajes de la clienta que preguntaron por el caso mientras lo tenía una persona. */
    askedMessageIds: uuid("asked_message_ids").array().notNull().default(sql`'{}'::uuid[]`),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "return_case_choices_check",
      sql`${inList("kind", RETURN_CASE_KINDS)} and ${inList("motive", RETURN_MOTIVES)} and ${inList("way", RETURN_WAYS)} and ${inList("state", RETURN_CASE_STATES)} and (${table.notChangeable} is null or ${inList("not_changeable", NOT_EXCHANGED)}) and (${table.wants} is null or ${table.wants} in ('original_method','store_credit')) and (${table.refundAttempt} is null or ${inList("refund_attempt", REFUND_ATTEMPTS)})`,
    ),
    check(
      "return_case_lines_check",
      sql`jsonb_typeof(${table.returns}) = 'array' and jsonb_array_length(${table.returns}) between 1 and 30 and jsonb_typeof(${table.takes}) = 'array' and jsonb_array_length(${table.takes}) <= 30 and (${table.kind} = 'exchange' or jsonb_array_length(${table.takes}) = 0)`,
    ),
    check(
      "return_case_texts_check",
      sql`(${table.said} is null or char_length(${table.said}) between 1 and 500) and (${table.agency} is null or char_length(btrim(${table.agency})) between 1 and 60) and (${table.agencyCity} is null or char_length(btrim(${table.agencyCity})) between 1 and 80) and (${table.tracking} is null or char_length(btrim(${table.tracking})) between 1 and 80) and (${table.receivedNote} is null or char_length(${table.receivedNote}) <= 300) and (${table.refundAttemptNote} is null or char_length(${table.refundAttemptNote}) <= 300)`,
    ),
    check(
      "return_case_slot_check",
      sql`(${table.slotStart} is null) = (${table.slotEnd} is null) and (${table.slotStart} is null or (${table.slotStart} >= 0 and ${table.slotStart} < ${table.slotEnd} and ${table.slotEnd} <= 1440))`,
    ),
    // Cada paso con quién y cuándo; una excepción (o no hacerla) lleva su motivo escrito.
    check(
      "return_case_steps_check",
      sql`(${table.decidedAt} is null) = (${table.decidedBy} is null) and (${table.state} = 'requested') = (${table.decidedAt} is null) and (${table.receivedAt} is null) = (${table.receivedBy} is null) and (${table.reviewedAt} is null) = (${table.reviewedBy} is null) and (${table.closedAt} is null) = (${table.closedBy} is null) and (${table.state} not in ('received','reviewed') or ${table.receivedAt} is not null) and (${table.state} <> 'reviewed' or ${table.reviewedAt} is not null) and ((${table.state} in ('closed','rejected')) = (${table.closedAt} is not null)) and (${table.decisionNote} is null or char_length(btrim(${table.decisionNote})) between 3 and 300) and ((not ${table.exception} and ${table.state} <> 'rejected') or ${table.decisionNote} is not null)`,
    ),
    foreignKey({
      name: "return_case_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "return_case_exchange_fkey",
      columns: [table.storeId, table.exchangeOrderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }),
    foreignKey({
      name: "return_case_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }),
    foreignKey({
      name: "return_case_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }),
    foreignKey({
      name: "return_case_courier_fkey",
      columns: [table.storeId, table.courierId],
      foreignColumns: [storeCourier.storeId, storeCourier.id],
    }),
    unique("return_case_store_id_key").on(table.storeId, table.id),
    uniqueIndex("return_case_exchange_uidx")
      .on(table.exchangeOrderId)
      .where(sql`exchange_order_id is not null`),
    index("return_case_order_idx").on(table.orderId, table.createdAt),
    index("return_case_open_idx")
      .on(table.storeId, table.state)
      .where(sql`state not in ('closed','rejected')`),
    index("return_case_conversation_idx").on(table.conversationId),
  ],
)

export const RETURN_PHOTO_KINDS = ["fault", "pickup"] as const
export type ReturnPhotoKind = (typeof RETURN_PHOTO_KINDS)[number]

/**
 * Las fotos de un caso: la de la falla que manda la clienta y la del recojo, que toma el repartidor
 * en gestorIA Reparto. Son de la clienta: van al bucket de las clientas (ADR 0246), en la carpeta
 * de la clienta del pedido (`photo_key`); la base no guarda los bytes. Solo se agregan; al borrar
 * el caso, el pedido, la clienta o la tienda, la base anota la clave para borrarla (`media_trash`).
 */
export const returnCasePhoto = pgTable(
  "return_case_photo",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    caseId: uuid("case_id").notNull(),
    kind: text("kind").$type<ReturnPhotoKind>().notNull(),
    photoType: text("photo_type").$type<PhotoType>().notNull(),
    photoKey: text("photo_key").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "return_case_photo_check",
      sql`${inList("kind", RETURN_PHOTO_KINDS)} and ${inList("photo_type", PHOTO_TYPES)} and ${table.photoKey} ~ '^[a-z0-9/-]{1,200}$'`,
    ),
    foreignKey({
      name: "return_case_photo_case_fkey",
      columns: [table.storeId, table.caseId],
      foreignColumns: [returnCase.storeId, returnCase.id],
    }).onDelete("cascade"),
    index("return_case_photo_case_idx").on(table.caseId, table.createdAt),
  ],
)

/**
 * Un reclamo que Sofi pasó a una persona como un tema (como «Derivar por camino» de las clínicas,
 * ADR 0050): la conversación sigue con Sofi, que contesta lo demás. Lo cierra una persona.
 */
export const conversationTopic = pgTable(
  "conversation_topic",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    orderId: uuid("order_id"),
    /** Por qué, en una frase para el equipo. */
    reason: text("reason").notNull(),
    /** Lo que escribió la clienta, tal cual. */
    said: text("said"),
    askedMessageIds: uuid("asked_message_ids").array().notNull().default(sql`'{}'::uuid[]`),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    closedBy: text("closed_by"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Lo que se resolvió, en palabras de quien cierra el tema. */
    resolution: text("resolution"),
  },
  (table) => [
    check(
      "conversation_topic_texts_check",
      sql`char_length(btrim(${table.reason})) between 3 and 200 and (${table.said} is null or char_length(${table.said}) between 1 and 500) and (${table.closedAt} is null) = (${table.closedBy} is null) and (${table.closedAt} is null) = (${table.resolution} is null) and (${table.resolution} is null or char_length(btrim(${table.resolution})) between 3 and 300)`,
    ),
    foreignKey({
      name: "conversation_topic_conversation_fkey",
      columns: [table.storeId, table.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conversation_topic_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }),
    index("conversation_topic_open_idx")
      .on(table.storeId, table.createdAt)
      .where(sql`closed_at is null`),
    index("conversation_topic_conversation_idx").on(table.conversationId),
  ],
)

/**
 * El saldo a favor de una clienta (lienzo de Pedidos, tablero 10; dinero): lo que le quedó de un
 * cambio que costó menos o de una devolución, si eligió saldo (o lo dice la política). Es dinero de
 * ella: se descuenta solo en su próxima compra (`sale_order.credit_id`), sale en su ficha y, si la
 * política dice que vence, vence. Lo que le queda es el monto menos lo usado en pedidos que no se
 * anularon. Solo se agrega: no se cambia ni se borra.
 */
export const customerCredit = pgTable(
  "customer_credit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    customerId: uuid("customer_id").notNull(),
    /** El caso del que salió y el pedido del cambio o de la devolución que dejó lo que sobra. */
    caseId: uuid("case_id"),
    orderId: uuid("order_id").notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** Hasta cuándo vale; nulo: no vence. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "customer_credit_amount_check",
      sql`${table.amountCents} > 0 and (${table.expiresAt} is null or ${table.expiresAt} > ${table.createdAt})`,
    ),
    foreignKey({
      name: "customer_credit_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }),
    foreignKey({
      name: "customer_credit_case_fkey",
      columns: [table.storeId, table.caseId],
      foreignColumns: [returnCase.storeId, returnCase.id],
    }),
    foreignKey({
      name: "customer_credit_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }),
    unique("customer_credit_store_id_key").on(table.storeId, table.id),
    // Un caso deja un solo saldo a favor.
    uniqueIndex("customer_credit_case_uidx").on(table.caseId).where(sql`case_id is not null`),
    index("customer_credit_customer_idx").on(table.customerId, table.createdAt),
  ],
)

/* ------------------------------------------------------------------------------------------- */
/*  El pago contra entrega (lienzo de Pedidos, tablero 12; lienzo de Despachos, tablero 7)      */
/* ------------------------------------------------------------------------------------------- */

/**
 * Lo que la tienda pide adelantar antes de que salga un pedido al recibir: nada, el envío, la mitad o
 * un porcentaje (`advance_percent`; lienzo de pasarelas, decisión 31).
 */
export const ON_DELIVERY_ADVANCES = ["none", "shipping", "half", "percent"] as const
export type OnDeliveryAdvance = (typeof ON_DELIVERY_ADVANCES)[number]

/**
 * Qué pasa con el adelanto si la clienta no recibe el pedido o no paga en la puerta y se anula
 * (lienzo de pasarelas, tablero 16): cubrir el viaje (el cargo que dejó «No se entregó») y devolver
 * el resto, que es lo que viene; quedárselo entero; o devolverlo todo.
 */
export const ADVANCE_ON_FAILURE = ["cover_trip", "keep", "refund_all"] as const
export type AdvanceOnFailure = (typeof ADVANCE_ON_FAILURE)[number]

/**
 * La política de pago al recibir de la tienda (decisión 4, Configuración › Cobros): si lo acepta,
 * hasta qué monto, si pide adelantar algo con el link y si es solo para clientas con compras. En qué
 * zonas es lo de cada zona de Entregas (`DeliveryZone.payOnDelivery`) y quién paga el viaje que no
 * se entregó, `store.failed_trip`: no se repiten aquí. Por agencia, nunca (decisión 10). Sin fila,
 * vale la de siempre: lo acepta, sin tope ni adelanto, para todas.
 */
export const storeOnDeliveryPolicy = pgTable(
  "store_on_delivery_policy",
  {
    storeId: uuid("store_id").primaryKey(),
    enabled: boolean("enabled").notNull().default(true),
    /** El monto máximo de un pedido al recibir; nulo: sin tope. */
    maxCents: integer("max_cents"),
    advance: text("advance").$type<OnDeliveryAdvance>().notNull().default("none"),
    /** El porcentaje del total que adelanta (de 1 a 99), solo con `advance` «percent». */
    advancePercent: smallint("advance_percent"),
    advanceOnFailure: text("advance_on_failure")
      .$type<AdvanceOnFailure>()
      .notNull()
      .default("cover_trip"),
    onlyReturning: boolean("only_returning").notNull().default(false),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "store_on_delivery_policy_check",
      sql`(${table.maxCents} is null or ${table.maxCents} > 0) and ${inList("advance", ON_DELIVERY_ADVANCES)} and (${table.advance} = 'percent') = (${table.advancePercent} is not null) and (${table.advancePercent} is null or ${table.advancePercent} between 1 and 99) and ${inList("advance_on_failure", ADVANCE_ON_FAILURE)}`,
    ),
    foreignKey({
      name: "store_on_delivery_policy_store_id_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
  ],
)

/** Los cargos de un pedido que no son venta: hoy, el viaje que no se entregó. */
export const ORDER_CHARGE_KINDS = ["trip"] as const
export type OrderChargeKind = (typeof ORDER_CHARGE_KINDS)[number]

/**
 * Un cargo del pedido (decisión 8; dinero): el viaje que no se entregó, cuando la regla de la tienda
 * (`store.failed_trip`) dice que lo paga la clienta. Entra al saldo único (`order_balance`): falta
 * cobrarlo, y se cobra si lo quiere otro día; si el pedido se anula, no se cobra. No es venta: no va
 * en el total del pedido ni en el 1 %. Uno por cada «No se entregó» (`event_id`), con quién y cuándo.
 * Solo se agrega: no se cambia ni se borra.
 */
export const orderCharge = pgTable(
  "order_charge",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    kind: text("kind").$type<OrderChargeKind>().notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** El «No se entregó» de la historia del pedido que lo causó: un cargo por viaje. */
    eventId: uuid("event_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "order_charge_check",
      sql`${inList("kind", ORDER_CHARGE_KINDS)} and ${table.amountCents} > 0`,
    ),
    foreignKey({
      name: "order_charge_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "order_charge_event_fkey",
      columns: [table.eventId],
      foreignColumns: [orderEvent.id],
    }).onDelete("cascade"),
    uniqueIndex("order_charge_event_uidx").on(table.eventId),
    index("order_charge_order_idx").on(table.orderId, table.createdAt),
  ],
)

/**
 * «Perdonar el cargo» (dinero): quien confirma pagos deja de cobrar un cargo, con su motivo escrito,
 * a su nombre y con la hora. No borra nada: el cargo queda y su anulación también, y el saldo único
 * (`order_balance`) deja de sumarlo. Uno por cargo, con su línea en la historia (`event_id`). Solo se
 * agrega: no se cambia ni se borra.
 */
export const orderChargeWaiver = pgTable(
  "order_charge_waiver",
  {
    chargeId: uuid("charge_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    reason: text("reason").notNull(),
    /** «Cargo perdonado» en la historia del pedido. */
    eventId: uuid("event_id").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "order_charge_waiver_reason_check",
      sql`length(btrim(${table.reason})) between 3 and 300`,
    ),
    foreignKey({
      name: "order_charge_waiver_charge_fkey",
      columns: [table.chargeId],
      foreignColumns: [orderCharge.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "order_charge_waiver_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "order_charge_waiver_event_fkey",
      columns: [table.eventId],
      foreignColumns: [orderEvent.id],
    }).onDelete("cascade"),
    uniqueIndex("order_charge_waiver_event_uidx").on(table.eventId),
  ],
)

/** Los motivos de talla que «Lo que aprende gestorIA» cuenta para la horma de un producto. */
export const FIT_MOTIVES = ["too_small", "too_big"] as const satisfies readonly ReturnMotive[]
export type FitMotive = (typeof FIT_MOTIVES)[number]
export const FIT_OUTCOMES = ["approved", "discarded"] as const
export type FitOutcome = (typeof FIT_OUTCOMES)[number]

/**
 * «Lo que aprende gestorIA» (lienzo de Pedidos, tablero 10): lo que una persona decidió de una
 * propuesta sobre la horma de un producto. gestorIA cuenta las vueltas por «Le queda chica» o «Le
 * queda grande» y lo propone en «Lo que aprendió»; la propuesta no se guarda, se calcula
 * (`apps/api/src/fit-learning.ts`). Aquí queda quién la aprobó o la descartó y cuándo, con lo que se
 * contó entonces. Aprobada, Sofi dice la frase fija del servidor al ofrecer ese producto, hasta que
 * alguien la quita. Sofi solo la lee (`0101_reglas_cambios_y_devoluciones.sql`).
 */
export const productFitNote = pgTable(
  "product_fit_note",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    motive: text("motive").$type<FitMotive>().notNull(),
    outcome: text("outcome").$type<FitOutcome>().notNull(),
    /** Lo que se contó al decidir: las unidades que volvieron por ese motivo y las entregadas. */
    returned: integer("returned").notNull(),
    delivered: integer("delivered").notNull(),
    decidedBy: text("decided_by").notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
    /** Si una aprobada dejó de decirse: quién y cuándo. */
    removedBy: text("removed_by"),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (table) => [
    check(
      "product_fit_note_check",
      sql`${inList("motive", FIT_MOTIVES)} and ${inList("outcome", FIT_OUTCOMES)} and ${table.returned} >= 0 and ${table.delivered} >= 0 and (${table.removedAt} is null) = (${table.removedBy} is null) and (${table.outcome} = 'approved' or ${table.removedAt} is null)`,
    ),
    foreignKey({
      name: "product_fit_note_product_fkey",
      columns: [table.storeId, table.productId],
      foreignColumns: [product.storeId, product.id],
    }).onDelete("cascade"),
    // Un producto dice una sola horma a la vez.
    uniqueIndex("product_fit_note_said_uidx")
      .on(table.productId)
      .where(sql`outcome = 'approved' and removed_at is null`),
    index("product_fit_note_store_idx").on(table.storeId, table.productId, table.decidedAt),
  ],
)

/* ------------------------------------------------------------------ gestorIA Reparto */

/**
 * El perfil del repartidor en gestorIA Reparto (tablero 23 del lienzo principal): uno por persona,
 * para todas sus tiendas. Su foto, su nombre y su moto con placa: lo que la tienda ve de él y, el
 * día de la entrega, la clienta («Te lo lleva Kevin»). Nunca su teléfono. La foto va al bucket de
 * gestorIA (ADR 0236), aquí solo su carpeta.
 */
export const courierProfile = pgTable(
  "courier_profile",
  {
    userId: text("user_id").primaryKey(),
    name: text("name").notNull(),
    /** Con qué reparte, como lo dice él: «Moto Honda roja». */
    vehicle: text("vehicle").notNull().default(""),
    /** Su placa, en mayúsculas: «1234-5A». */
    plate: text("plate").notNull().default(""),
    photoKey: text("photo_key"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "courier_profile_check",
      sql`char_length(btrim(${table.name})) between 1 and 80 and char_length(${table.vehicle}) <= 60 and ${table.plate} ~ '^[A-Z0-9-]{0,10}$' and (${table.photoKey} is null or ${table.photoKey} ~ '^[a-z0-9/-]{1,200}$')`,
    ),
    foreignKey({
      name: "courier_profile_user_fkey",
      columns: [table.userId],
      foreignColumns: [accountCopy.userId],
    }),
  ],
)

/**
 * El código de «Mi QR»: el repartidor lo muestra en su app y la tienda lo escanea o lo escribe para
 * agregarlo, en persona. Uno por cuenta (pedir otro reemplaza el anterior), vence en minutos y sirve
 * una vez. El código no se guarda: solo su huella (SHA-256). La tienda lo usa en la misma
 * transacción en que enlaza al repartidor (`store_courier.user_id`).
 */
export const courierPairing = pgTable(
  "courier_pairing",
  {
    userId: text("user_id").primaryKey(),
    codeHash: text("code_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    usedBy: text("used_by"),
    usedStoreId: uuid("used_store_id"),
    usedCourierId: uuid("used_courier_id"),
  },
  (table) => [
    check(
      "courier_pairing_check",
      sql`${table.codeHash} ~ '^[0-9a-f]{64}$' and ${table.expiresAt} > ${table.createdAt} and ((${table.usedAt} is null) = (${table.usedBy} is null)) and ((${table.usedAt} is null) = (${table.usedStoreId} is null)) and ((${table.usedAt} is null) = (${table.usedCourierId} is null))`,
    ),
    uniqueIndex("courier_pairing_code_uidx").on(table.codeHash),
    foreignKey({
      name: "courier_pairing_user_fkey",
      columns: [table.userId],
      foreignColumns: [accountCopy.userId],
    }).onDelete("cascade"),
  ],
)

/** Cada vez que una tienda prueba un código, sirva o no: con esto se limitan los intentos. */
export const courierPairingAttempt = pgTable(
  "courier_pairing_attempt",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    /** Quién del equipo probó. */
    userId: text("user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "courier_pairing_attempt_store_fkey",
      columns: [table.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    index("courier_pairing_attempt_user_idx").on(table.userId, table.createdAt),
    index("courier_pairing_attempt_store_idx").on(table.storeId, table.createdAt),
  ],
)

/**
 * La invitación por link de antes: ya nadie la crea ni la acepta. La tabla se borra en la entrega
 * siguiente (la API de antes todavía la lee mientras se despliega).
 */
export const courierInvitation = pgTable(
  "courier_invitation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    courierId: uuid("courier_id").notNull(),
    codeHash: text("code_hash").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    /** La última vez que se abrió el WhatsApp con ella, y quién: nunca que llegó. */
    sharedAt: timestamp("shared_at", { withTimezone: true }),
    sharedBy: text("shared_by"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: text("accepted_by"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: text("revoked_by"),
  },
  (table) => [
    check(
      "courier_invitation_check",
      sql`${table.codeHash} ~ '^[0-9a-f]{64}$' and ${table.expiresAt} > ${table.createdAt} and ((${table.sharedAt} is null) = (${table.sharedBy} is null)) and (${table.acceptedAt} is null or ${table.acceptedBy} is not null) and (${table.revokedAt} is null or ${table.revokedBy} is not null) and (${table.acceptedAt} is null or ${table.revokedAt} is null)`,
    ),
    uniqueIndex("courier_invitation_code_uidx").on(table.codeHash),
    // Una sola abierta por repartidor: hacer otra anula la anterior.
    uniqueIndex("courier_invitation_open_uidx")
      .on(table.courierId)
      .where(sql`accepted_at is null and revoked_at is null`),
    foreignKey({
      name: "courier_invitation_courier_fkey",
      columns: [table.storeId, table.courierId],
      foreignColumns: [storeCourier.storeId, storeCourier.id],
    }).onDelete("cascade"),
  ],
)

/** Las fotos que toma el repartidor y no son de un pago: el comprobante de la agencia. */
export const ORDER_PHOTO_KINDS = ["agency"] as const
export type OrderPhotoKind = (typeof ORDER_PHOTO_KINDS)[number]

/**
 * Una foto del pedido tomada en la calle (gestorIA Reparto): va al bucket de gestorIA (ADR 0236),
 * aquí su carpeta. Solo se agrega; al borrar el pedido, la base anota la carpeta para borrarla.
 */
export const orderPhoto = pgTable(
  "order_photo",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    kind: text("kind").$type<OrderPhotoKind>().notNull(),
    objectKey: text("object_key").notNull(),
    contentType: text("content_type").$type<PhotoType>().notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "order_photo_check",
      sql`${inList("kind", ORDER_PHOTO_KINDS)} and ${inList("content_type", PHOTO_TYPES)} and ${table.objectKey} ~ '^[a-z0-9/-]{1,200}$' and ${table.sizeBytes} between 1 and 8000000`,
    ),
    foreignKey({
      name: "order_photo_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    index("order_photo_order_idx").on(table.orderId, table.createdAt),
  ],
)

/** Lo que el repartidor marca desde su app; cada vez con la clave que manda la app. */
export const COURIER_ACTIONS = [
  "shipped",
  "delivered",
  "proof",
  "agency",
  "picked_up",
  "not_delivered",
] as const
export type CourierActionKind = (typeof COURIER_ACTIONS)[number]

/**
 * Lo que marcó el repartidor, por la clave que manda su app (gestorIA Reparto funciona con poca
 * señal: guarda lo marcado y lo envía al volver). La clave se anota en la misma transacción que la
 * operación del pedido: si la respuesta se perdió y la app lo manda otra vez, no se hace dos veces.
 */
export const courierAction = pgTable(
  "courier_action",
  {
    key: uuid("key").notNull(),
    userId: text("user_id").notNull(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    kind: text("kind").$type<CourierActionKind>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // La clave es de quien la manda: la de otra cuenta no choca con la suya.
    primaryKey({ name: "courier_action_pkey", columns: [table.userId, table.key] }),
    check("courier_action_kind_check", inList("kind", COURIER_ACTIONS)),
    foreignKey({
      name: "courier_action_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
  ],
)

/** Viaje vigente de una persona. La huella solo permite verificar envíos de ubicación. */
export const courierTrip = pgTable(
  "courier_trip",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => accountCopy.userId, { onDelete: "cascade" }),
    deviceId: uuid("device_id").notNull(),
    tokenHash: text("token_hash").notNull().unique("courier_trip_token_hash_key"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    pauseReason: text("pause_reason"),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: text("end_reason"),
  },
  (t) => [
    unique("courier_trip_id_user_id_key").on(t.id, t.userId),
    uniqueIndex("courier_trip_active").on(t.userId).where(sql`${t.endedAt} is null`),
    check("courier_trip_pause_reason_check", sql`${t.pauseReason} in ('lunch','personal','none')`),
    check(
      "courier_trip_end_reason_check",
      sql`${t.endReason} in ('done','cutoff','signed_out','removed','other_device')`,
    ),
  ],
)

export const courierPosition = pgTable(
  "courier_position",
  {
    userId: text("user_id").primaryKey(),
    tripId: uuid("trip_id").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    accuracyM: real("accuracy_m").notNull(),
    batteryLow: boolean("battery_low").notNull(),
    mocked: boolean("mocked").notNull(),
    appVersion: integer("app_version").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "courier_position_trip_id_user_id_fkey",
      columns: [t.tripId, t.userId],
      foreignColumns: [courierTrip.id, courierTrip.userId],
    }).onDelete("cascade"),
    check("courier_position_lat_check", sql`${t.lat} between -90 and 90`),
    check("courier_position_lng_check", sql`${t.lng} between -180 and 180`),
    check("courier_position_accuracy_m_check", sql`${t.accuracyM} between 0 and 1000`),
  ],
)

/** Una línea del carrito de la vitrina: qué variante y cuántas. El precio sale de hoy. */
export interface StorefrontCartLine {
  variantId: string
  quantity: number
}

/** Cómo quiere recibirlo y a quién escribirle, como lo llenó en la vitrina. */
export interface StorefrontCartDelivery {
  deliveryMethodId: string
  zone: string | null
  /** El distrito (UBIGEO del INEI), si la zona sale de él. */
  district: string | null
  address: string
  /** Por agencia: cuál, a qué ciudad y quién recoge, con su documento. */
  agency: string
  destination: string
  pickupName: string
  pickupDocument: string
  customerName: string
  customerPhone: string
  notes: string
  /** El día y la franja que eligió en la vitrina, si la entrega los ofrece. */
  deliverOn?: string | null
  slot?: DeliverySlot | null
}

/**
 * El carrito de la vitrina pública (`0127_storefront_cart.sql`): sin cuenta, se reconoce solo por
 * su clave (aquí, su huella), nunca por el teléfono. Con `conversationId`, es el de esa
 * conversación con Sofi.
 */
export const storefrontCart = pgTable(
  "storefront_cart",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    keyHash: text("key_hash").notNull(),
    conversationId: uuid("conversation_id"),
    lines: jsonb("lines").$type<StorefrontCartLine[]>().notNull().default([]),
    delivery: jsonb("delivery").$type<StorefrontCartDelivery>(),
    /** Sube con cada cambio: quien escribe sobre una versión vieja recibe un 409. */
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** La huella del código de «Seguir por WhatsApp»; se borra al usarlo (`0129`). */
    followHash: text("follow_hash"),
    followExpiresAt: timestamp("follow_expires_at", { withTimezone: true }),
    /** La publicación de Meta por la que entró (`?p=`): viaja al pedido para «compraron». */
    promotionPostId: uuid("promotion_post_id"),
  },
  (t) => [
    foreignKey({
      name: "storefront_cart_store_id_fkey",
      columns: [t.storeId],
      foreignColumns: [store.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "storefront_cart_conversation_fkey",
      columns: [t.storeId, t.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
    unique("storefront_cart_store_id_key").on(t.storeId, t.id),
    uniqueIndex("storefront_cart_key_uidx").on(t.keyHash),
    index("storefront_cart_conversation_idx")
      .on(t.storeId, t.conversationId)
      .where(sql`conversation_id is not null`),
    check("storefront_cart_key_check", sql`${t.keyHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "storefront_cart_lines_check",
      sql`case when jsonb_typeof(${t.lines}) = 'array' then jsonb_array_length(${t.lines}) <= 10 else false end`,
    ),
    check(
      "storefront_cart_delivery_check",
      sql`${t.delivery} is null or jsonb_typeof(${t.delivery}) = 'object'`,
    ),
    check("storefront_cart_version_check", sql`${t.version} > 0`),
    check(
      "storefront_cart_follow_check",
      sql`(${t.followHash} is null) = (${t.followExpiresAt} is null) and (${t.followHash} is null or ${t.followHash} ~ '^[0-9a-f]{64}$')`,
    ),
    uniqueIndex("storefront_cart_follow_uidx").on(t.followHash).where(sql`follow_hash is not null`),
  ],
)

/**
 * El enlace personal de la clienta a su conversación (`0128_storefront_chat.sql`): de un solo uso,
 * y la sesión del navegador que lo canjeó. De los dos secretos se guarda solo la huella.
 */
export const storefrontChat = pgTable(
  "storefront_chat",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    /** El pedido por el que Sofi lo emitió. */
    orderId: uuid("order_id").notNull(),
    tokenHash: text("token_hash").notNull().unique("storefront_chat_token_hash_key"),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '24 hours'`),
    redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
    sessionHash: text("session_hash").unique("storefront_chat_session_hash_key"),
    sessionExpiresAt: timestamp("session_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "storefront_chat_conversation_fkey",
      columns: [t.storeId, t.conversationId],
      foreignColumns: [conversation.storeId, conversation.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "storefront_chat_order_fkey",
      columns: [t.storeId, t.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    index("storefront_chat_conversation_idx").on(t.storeId, t.conversationId),
    check(
      "storefront_chat_hash_check",
      sql`${t.tokenHash} ~ '^[0-9a-f]{64}$' and (${t.sessionHash} is null or ${t.sessionHash} ~ '^[0-9a-f]{64}$')`,
    ),
    check(
      "storefront_chat_redeemed_check",
      sql`(${t.redeemedAt} is null) = (${t.sessionHash} is null) and (${t.sessionHash} is null) = (${t.sessionExpiresAt} is null)`,
    ),
  ],
)

/** Los pedidos que salieron de un carrito, con la versión con que se pidió cada uno. */
export const storefrontCartOrder = pgTable(
  "storefront_cart_order",
  {
    orderId: uuid("order_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    cartId: uuid("cart_id").notNull(),
    cartVersion: integer("cart_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "storefront_cart_order_order_fkey",
      columns: [t.storeId, t.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "storefront_cart_order_cart_fkey",
      columns: [t.storeId, t.cartId],
      foreignColumns: [storefrontCart.storeId, storefrontCart.id],
    }).onDelete("cascade"),
    uniqueIndex("storefront_cart_order_version_uidx").on(t.cartId, t.cartVersion),
  ],
)

/** El enlace compartible del pedido, aparte del acceso personal al chat de WhatsApp. */
export const storefrontOrderLink = pgTable(
  "storefront_order_link",
  {
    orderId: uuid("order_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    tokenEnc: text("token_enc").notNull(),
  },
  (table) => [
    foreignKey({
      name: "storefront_order_link_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }),
    check("storefront_order_link_token_hash_check", sql`token_hash ~ '^[0-9a-f]{64}$'`),
  ],
)

/* ------------------------------------------------------------------------------------------- */
/*  La factura de la clienta (lienzo de pasarelas, tablero 14; decisiones 38 a 41)              */
/* ------------------------------------------------------------------------------------------- */

export const ORDER_INVOICE_STATES = ["pending", "issued"] as const
export type OrderInvoiceState = (typeof ORDER_INVOICE_STATES)[number]

/**
 * La factura que pidió la clienta para un pedido: sin fila, es boleta. Lleva sus cuatro datos (el
 * RUC, cuyo dígito de control revisa la aplicación sin consultar a nadie; la razón social, la
 * dirección fiscal y el correo). La tienda factura a mano en su sistema: queda «Falta facturar»
 * (`pending`) hasta que una persona sube el PDF o dice que ya facturó (`issued`). El PDF va al
 * bucket de las clientas (`orderInvoiceKey`). Para prellenar la próxima, se lee la última de la
 * misma clienta en la misma tienda; nunca entre tiendas.
 */
export const orderInvoice = pgTable(
  "order_invoice",
  {
    orderId: uuid("order_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    customerId: uuid("customer_id"),
    taxId: text("tax_id").notNull(),
    legalName: text("legal_name").notNull(),
    taxAddress: text("tax_address").notNull(),
    email: text("email").notNull(),
    status: text("status").$type<OrderInvoiceState>().notNull().default("pending"),
    pdfKey: text("pdf_key"),
    issuedBy: text("issued_by"),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    requestedBy: text("requested_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "order_invoice_data_check",
      sql`${table.taxId} ~ '^(10|15|17|20)[0-9]{9}$' and char_length(btrim(${table.legalName})) between 1 and 160 and char_length(btrim(${table.taxAddress})) between 1 and 250 and char_length(${table.email}) <= 254 and ${table.email} ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'`,
    ),
    check(
      "order_invoice_status_check",
      sql`${inList("status", ORDER_INVOICE_STATES)} and (${table.status} = 'issued') = (${table.issuedAt} is not null) and (${table.issuedAt} is null) = (${table.issuedBy} is null) and (${table.pdfKey} is null or (${table.status} = 'issued' and ${table.pdfKey} ~ '^[a-z0-9/-]{1,200}$'))`,
    ),
    foreignKey({
      name: "order_invoice_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "order_invoice_customer_fkey",
      columns: [table.storeId, table.customerId],
      foreignColumns: [customer.storeId, customer.id],
    }),
    index("order_invoice_customer_idx").on(table.storeId, table.customerId, table.createdAt),
    index("order_invoice_pending_idx").on(table.storeId).where(sql`status = 'pending'`),
  ],
)

// Solo el servidor dueño tiene acceso a las credenciales y a la cola fiscal.
export const taxConnection = pgTable("tax_connection", {
  storeId: uuid("store_id")
    .primaryKey()
    .references(() => store.id, { onDelete: "cascade" }),
  companyId: text("company_id"),
  testToken: text("test_token"),
  liveToken: text("live_token"),
  certificateExpiresAt: timestamp("certificate_expires_at", { withTimezone: true }),
  solUser: text("sol_user"),
  liveSince: timestamp("live_since", { withTimezone: true }),
  enabledSince: timestamp("enabled_since", { withTimezone: true }),
  firstLiveAccepted: boolean("first_live_accepted").notNull().default(false),
  resetPending: boolean("reset_pending").notNull().default(false),
  issueAutomatically: boolean("issue_automatically").notNull().default(true),
  receiptSeries: text("receipt_series").notNull().default("B001"),
  invoiceSeries: text("invoice_series").notNull().default("F001"),
  creditReceiptSeries: text("credit_receipt_series").notNull().default("BC01"),
  creditInvoiceSeries: text("credit_invoice_series").notNull().default("FC01"),
  problem: text("problem"),
})

export const taxDocument = pgTable(
  "tax_document",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    live: boolean("live").notNull(),
    kind: text("kind").$type<"receipt" | "invoice" | "void" | "credit_note">().notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    totalCents: integer("total_cents").notNull(),
    state: text("state")
      .$type<
        | "queued"
        | "sending"
        | "pending"
        | "accepted"
        | "observed"
        | "rejected"
        | "blocked"
        | "voided"
      >()
      .notNull()
      .default("queued"),
    parentId: uuid("parent_id"),
    adjustment: jsonb("adjustment").$type<Array<{ index: number; quantity: number }>>(),
    requestedBy: text("requested_by"),
    remoteId: text("remote_id"),
    number: text("number"),
    issueDate: date("issue_date"),
    problem: text("problem"),
    pdfKey: text("pdf_key"),
    attempts: integer("attempts").notNull().default(0),
    xmlKey: text("xml_key"),
    cdrKey: text("cdr_key"),
    emailState: text("email_state"),
    retryAt: timestamp("retry_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "tax_document_order_fkey",
      columns: [table.storeId, table.orderId],
      foreignColumns: [saleOrder.storeId, saleOrder.id],
    }).onDelete("cascade"),
    uniqueIndex("tax_document_active_sale_idx")
      .on(table.orderId, table.live)
      .where(sql`kind in ('receipt', 'invoice') and state not in ('rejected', 'voided')`),
    uniqueIndex("tax_document_active_correction_idx")
      .on(table.parentId)
      .where(
        sql`kind in ('void', 'credit_note') and state <> 'rejected' and (adjustment is null or state not in ('accepted', 'observed'))`,
      ),
    index("tax_document_work_idx")
      .on(table.retryAt)
      .where(sql`state in ('queued', 'sending', 'pending')`),
  ],
)
