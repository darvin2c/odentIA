// Lo que dice la página del inventario de cada web (odentIA, latidIA y vistIA), con sus palabras y su
// ejemplo; /llms.txt se arma con lo mismo. El título y las preguntas están en `PAGES.inventario`
// (lib/pages-data.ts).
//
// Solo lo que la app hace hoy: packages/services/src/inventory*.ts, service-materials.ts, payments.ts
// (la venta) y job-orders.ts; los permisos de packages/auth/src/permissions.ts; y las palabras de las
// pantallas (packages/clinic-app/src/components/inventory). Las fechas del ejemplo se dicen contadas
// desde hoy («vence en 12 días») para que nunca se vea un lote vencido que sale. El proveedor y los
// montos son inventados.
import { ofProduct } from "../../lib/product"

/** El estado de un producto, con las palabras de la app (`stateBadge`); sin él, el producto está bien. */
export type StockBadge = { label: string; tone: "warn" | "bad" | "soft" }

export type StockRow = {
  name: string
  hay: string
  badge?: StockBadge
  action?: "Pedir" | "Dar de baja"
}

export type Lot = { code: string; expires: string; quantity: number }

/** El recorrido de «Pruébalo aquí»: lo que hay en cada paso y lo que falta salen de estas cifras
 *  (InventoryJourney); `says`, `order` y los textos de la consulta se escriben a mano y las dicen igual. */
export type Journey = {
  title: string
  lead: string
  /** La sede del ejemplo. */
  sede: string
  /** Los cinco pasos de la barra. */
  steps: [string, string, string, string, string]
  desk: {
    label: string
    who: string
    uses: string
    action: string
    done: string
    doneText: string
    doneNote: string
    shortAsk: string
    shortTitle: string
    shortText: string
  }
  product: string
  unit: { one: string; many: string }
  /** La unidad de compra y cuántas unidades de uso trae. */
  buyUnit: { one: string; many: string; factor: number }
  minimum: number
  /** Cuánto sale en el primer paso, siempre del primer lote (el que vence antes). */
  used: number
  /** El que vence primero va primero. */
  lots: [Lot, Lot]
  newLot: { code: string; expires: string }
  /** El proveedor y los montos del ejemplo: el último precio de una unidad de compra y el total del pedido. */
  order: { number: string; supplier: string; price: string; total: string; usage: string }
  /** Lo que se anuncia en cada paso; el 0 es antes de empezar y el 6, pagado. */
  says: [string, string, string, string, string, string, string]
}

export type Feature = { title: string; short: string; items: string[] }

export type InventoryContent = {
  hero: { title: string; accent: string; lead: string; leadMore: string }
  stock: { sede: string; before: StockRow; after: StockRow; rows: StockRow[]; note: string }
  stats: Array<[string, string]>
  /** Qué es, con las palabras con que se busca: bajo «Todo lo que hace» y en /llms.txt. */
  intro: string
  journey: Journey
  features: Feature[]
  roles: { title: string; list: Array<{ who: string; what: string }> }
  argos: { text: string; asks: string[] }
}

export const HERO_CHIPS = [
  "Lotes y vencimientos",
  "Varias sedes y almacenes",
  "Compras y proveedores",
  "Incluido en el sistema",
]

// ——— Lo que es igual en todas ———

const LOTS: Feature = {
  title: "Lotes y vencimientos",
  short: "Sale primero lo que vence antes",
  items: [
    "Sale primero lo que vence antes.",
    "Lo vencido nunca sale ni se traslada.",
    "«Por vencer» te muestra lo que vence en los próximos 30 días.",
    "«Dar de baja» lo vencido con un toque.",
  ],
}
const SITES: Feature = {
  title: "Varias sedes y almacenes",
  short: "Y traslados entre sedes",
  items: [
    "Cada sede con su inventario y su mínimo.",
    "Un almacén principal en cada sede, y otros si los necesitas.",
    "«Trasladar» de una sede a otra, del lote que vence primero.",
  ],
}
const REORDER: Feature = {
  title: "«Pedir lo que falta»",
  short: "Cuánto pedir y a quién",
  items: [
    "Calcula cuánto pedir para llegar al mínimo, en la unidad en que compras.",
    "Descuenta lo que ya viene en camino.",
    "Te dice a quién le compraste y a qué precio.",
    "Arma un borrador por proveedor con lo que ya compraste. Nada se pide solo.",
    "Lo que compras por primera vez te pregunta a quién pedirlo.",
  ],
}
const PURCHASES: Feature = {
  title: "Compras",
  short: "Llega en partes, cada una con su lote",
  items: [
    "«La voy a pedir» o «Ya la tengo».",
    "Llega en partes y cada parte con su lote.",
    "«Precio de la factura» si cambió.",
    "«Copiar el pedido» para mandarlo por WhatsApp o correo.",
  ],
}
const SUPPLIERS: Feature = {
  title: "Proveedores y pagos",
  short: "Por pagar, a favor o al día",
  items: [
    "Pagos en partes, adelantos y saldo a favor.",
    "Solo el efectivo sale de la caja.",
    "Cuenta como gasto de Materiales en tus reportes.",
    "En la moneda de tu negocio, o en la segunda si la usas.",
  ],
}
const search = (code: string): Feature => ({
  title: "Todo se encuentra",
  short: "Productos, compras y proveedores",
  items: [
    "El buscador encuentra productos, compras como «OC-0015» y proveedores.",
    `Cada producto con su código, que se arma solo («${code}»).`,
    "Código de barras, marca, modelo, color y medidas si los necesitas.",
  ],
})
const COUNT: Feature = {
  title: "Contar y movimientos",
  short: "Cada movimiento con su motivo",
  items: [
    "«Contar» a fin de mes: la diferencia se guarda con su motivo.",
    "Puedes dejar el conteo a medias y seguir después en el mismo equipo.",
    "Cada movimiento con quién, cuándo y por qué: llegó, usado, vendido, trasladado.",
    "No se borran: se corrigen con un ajuste.",
  ],
}
const IMPORT: Feature = {
  title: "Empieza con tu Excel",
  short: "«Pegar mi lista», hasta 500",
  items: [
    "«Pegar mi lista»: hasta 500 productos de una vez, con lo que hay de cada uno.",
    "Entiende «caja de 100».",
    "Te avisa si un producto ya está o se parece a otro.",
  ],
}
const HOME: Feature = {
  title: "Te avisa en Inicio",
  short: "Qué falta y qué venció",
  items: [
    "«Te espera» le muestra a la dirección qué falta y qué venció en cada sede.",
    "Desde ahí, «Pedir lo que falta» arma los borradores.",
    "Se va cuando repones lo que falta y das de baja lo vencido.",
  ],
}
const SERVICE_COST: Feature = {
  title: "Cuánto te cuesta cada servicio",
  short: "«Cuesta en materiales»",
  items: [
    "«Cuesta en materiales»: el costo por vez y qué parte del precio es.",
    "Con tus últimos precios de compra.",
    "«Empieza por estos 5»: servicios que haces seguido y aún no tienen materiales.",
  ],
}

/** Caja no tiene el inventario, pero paga las compras desde Finanzas (packages/auth: `finance.write`). */
const CASHIER =
  "Vende en el cobro sin ver lo que costó cada producto. En Finanzas ve el total de cada compra y la paga."
/** Odontólogos, médicos: los materiales salen al firmar. `twice` es el ejemplo de «cada vez». */
const careDiscount = (twice: string): Feature => ({
  title: "Se descuenta solo al firmar",
  short: "Por servicio, en la sede de la atención",
  items: [
    `Le dices una vez a cada servicio qué usa: ${twice}.`,
    "Sale de la sede donde se atendió, del lote que vence primero.",
    "«Corregir» desde la atención firmada; lo firmado no cambia.",
    "Si dictas «usé una mascarilla», Clío lo propone y tú lo confirmas.",
    "Si se acabó, la atención se firma igual: la próxima compra lo cubre primero.",
  ],
})
const CARE_SELL: Feature = {
  title: "Vender en el cobro",
  short: "Con lector de código de barras",
  items: [
    "«Agregar producto» en Cobrar y «Venta de mostrador».",
    "En la venta de mostrador, con lector de código de barras.",
    "Si lo devuelven en buen estado, vuelve al stock.",
    "Al cobrar, caja no ve lo que costó cada producto.",
  ],
}
const careFeatures = (twice: string, code: string): Feature[] => [
  careDiscount(twice),
  LOTS,
  SITES,
  REORDER,
  PURCHASES,
  SUPPLIERS,
  search(code),
  COUNT,
  CARE_SELL,
  IMPORT,
  SERVICE_COST,
  HOME,
]
const careRoles = (clinicians: string): InventoryContent["roles"] => ({
  title: "Los precios, según el rol.",
  list: [
    {
      who: "Dirección y administración",
      what: "Todo: productos, compras, pagos, conteos y precios.",
    },
    {
      who: "Recepción",
      what: "Ve lo que hay, sin precios. Recibe lo que llega y registra lo usado.",
    },
    { who: clinicians, what: "Corrigen los materiales de su atención. No ven el inventario." },
    { who: "Caja", what: CASHIER },
  ],
})
// Las preguntas que Argos contesta (packages/agent/eval/argos-owner.json), comprobadas en la demo.
const CARE_ASKS = [
  "¿Qué productos están por agotarse?",
  "¿Cuáles son los 10 insumos más utilizados?",
  "¿Qué insumos consumimos más este mes?",
  "¿Qué productos llevan más tiempo sin venderse?",
]
const CARE_ARGOS =
  "Argos contesta con los datos de tu inventario: qué se acaba, qué usas más y qué no se vende."
const CARE_STATS: Array<[string, string]> = [
  ["500", "productos de tu Excel de una sola vez, con «Pegar mi lista»"],
  ["30 días", "antes de vencer, ya lo ves «Por vencer»"],
  ["1 toque", "y lo que ya compraste queda en un borrador por proveedor"],
  ["0 cuadernos", "lo usado sale solo al firmar la atención"],
]
const CARE_HERO = {
  accent: "que se descuenta solo.",
  lead: "Los insumos salen al firmar la atención, primero los que vencen antes.",
  leadMore:
    "Ves qué falta en cada sede, armas la compra con un toque y sabes cuánto le debes a cada proveedor.",
}
const CARE_STEPS: Journey["steps"] = ["Firmas", "Te avisa", "Pides", "Llega", "Pagas"]
const careDesk = {
  label: "Tu consulta",
  action: "Firmar la atención",
  done: "Materiales usados",
  doneNote: "«Corregir» si fueron más: lo firmado no cambia.",
  shortAsk: "¿Y si se acaba en plena atención?",
}
const CARE_NOTE = "Se mueve sola: un material baja al firmar y el estado cambia."
const ORDER_NUMBER = "OC-0015"
const SUPPLIER = "Distribuidora Luna"

export const INVENTORY: InventoryContent = ofProduct<InventoryContent>({
  dental: {
    hero: { title: "Inventario dental por lotes y por sede,", ...CARE_HERO },
    stock: {
      sede: "San Isidro",
      before: { name: "Guantes de nitrilo", hay: "Hay 101 guantes · Mínimo 100" },
      after: {
        name: "Guantes de nitrilo",
        hay: "Hay 99 guantes · Mínimo 100",
        badge: { label: "Hace falta 1", tone: "warn" },
        action: "Pedir",
      },
      rows: [
        {
          name: "Lidocaína 2%",
          hay: "Hay 18 cartuchos",
          badge: { label: "Vencen 6 en 12 días", tone: "soft" },
        },
        {
          name: "Resina A2",
          hay: "Hay −1 jeringa",
          badge: { label: "Falta 1 · se usó sin haber", tone: "bad" },
          action: "Pedir",
        },
        {
          name: "Anestesia tópica",
          hay: "Hay 2 frascos",
          badge: { label: "Venció hace 8 días · 2", tone: "bad" },
          action: "Dar de baja",
        },
        { name: "Pasta profiláctica", hay: "Hay 22 sobres" },
      ],
      note: CARE_NOTE,
    },
    stats: CARE_STATS,
    intro:
      "Es el control de inventario del software dental odentIA, para tu clínica dental: insumos odontológicos, stock mínimo, lotes y vencimientos, orden de compra y proveedores, en cada sede.",
    journey: {
      title: "De la limpieza de Ana a la caja de guantes pagada, sin cuaderno.",
      lead: "Firma la atención, mira cómo baja el stock del lote que vence primero, pide lo que falta, recíbelo con su lote y págalo.",
      sede: "Miraflores",
      steps: CARE_STEPS,
      desk: {
        ...careDesk,
        who: "Ana Torres · Limpieza dental",
        uses: "Materiales de este servicio: 2 guantes y 1 sobre de pasta profiláctica, cada vez.",
        doneText: "Salieron de Miraflores: 2 guantes de nitrilo, 1 sobre de pasta.",
        shortTitle: "Si en otra atención se usa una resina que no había",
        shortText:
          "La atención se firma igual. Queda «Falta 1 · se usó sin haber» y la próxima compra lo cubre primero.",
      },
      product: "Guantes de nitrilo",
      unit: { one: "guante", many: "guantes" },
      buyUnit: { one: "caja", many: "cajas", factor: 100 },
      minimum: 100,
      used: 2,
      lots: [
        { code: "L-0311", expires: "Vence en 12 días", quantity: 39 },
        { code: "L-0402", expires: "Vence en 3 meses", quantity: 62 },
      ],
      newLot: { code: "L-1203", expires: "vence en 1 año" },
      order: {
        number: ORDER_NUMBER,
        supplier: SUPPLIER,
        price: "S/ 28.00",
        total: "S/ 28.00",
        usage: "usas cerca de 1.8 cajas al mes",
      },
      says: [
        "Toca «Firmar la atención». Los materiales de la limpieza salen solos.",
        "Salieron 2 guantes del lote L-0311, el que vence primero. Quedan 99: bajó del mínimo.",
        "En Inicio, «Te espera» te avisa. Toca «Pedir lo que falta».",
        "Quedó un borrador para Distribuidora Luna: 1 caja de 100, al último precio. Nada se pide solo.",
        "Pedido confirmado. Cuando llegue, toca «Registrar lo que llegó».",
        "Llegó completa, con su lote y su vencimiento. Queda por pagar.",
        "Pagado. Cuenta como gasto de Materiales y el proveedor queda al día.",
      ],
    },
    features: careFeatures("tres sellantes descuentan tres veces", "GUA-NIT"),
    roles: careRoles("Odontólogos"),
    argos: { text: CARE_ARGOS, asks: CARE_ASKS },
  },
  medical: {
    hero: { title: "Inventario médico por lotes y por sede,", ...CARE_HERO },
    stock: {
      sede: "San Isidro",
      before: { name: "Jeringa de 5 ml", hay: "Hay 50 jeringas · Mínimo 50" },
      after: {
        name: "Jeringa de 5 ml",
        hay: "Hay 49 jeringas · Mínimo 50",
        badge: { label: "Hace falta 1", tone: "warn" },
        action: "Pedir",
      },
      rows: [
        {
          name: "Suero fisiológico",
          hay: "Hay 18 ampollas",
          badge: { label: "Vencen 6 en 12 días", tone: "soft" },
        },
        {
          name: "Gasas estériles",
          hay: "Hay −1 sobre",
          badge: { label: "Falta 1 · se usó sin haber", tone: "bad" },
          action: "Pedir",
        },
        {
          name: "Tiras reactivas de glucosa",
          hay: "Hay 2 tiras",
          badge: { label: "Venció hace 8 días · 2", tone: "bad" },
          action: "Dar de baja",
        },
        { name: "Guantes de nitrilo", hay: "Hay 340 guantes" },
      ],
      note: CARE_NOTE,
    },
    stats: CARE_STATS,
    intro:
      "Es el control de inventario del software médico latidIA, para tu consultorio: insumos médicos, stock mínimo, lotes y vencimientos, orden de compra y proveedores, en cada sede.",
    journey: {
      title: "De la inyección de Julia a la caja de jeringas pagada, sin cuaderno.",
      lead: "Firma la atención, mira cómo baja el stock del lote que vence primero, pide lo que falta, recíbelo con su lote y págalo.",
      sede: "Miraflores",
      steps: CARE_STEPS,
      desk: {
        ...careDesk,
        who: "Julia Rojas · Inyectable intramuscular",
        uses: "Materiales de este servicio: 2 guantes, 1 jeringa de 5 ml y 1 torunda, cada vez.",
        doneText: "Salieron de Miraflores: 2 guantes de nitrilo, 1 jeringa de 5 ml, 1 torunda.",
        shortTitle: "Si en otra atención se usa una gasa que no había",
        shortText:
          "La atención se firma igual. Queda «Falta 1 · se usó sin haber» y la próxima compra lo cubre primero.",
      },
      product: "Jeringa de 5 ml",
      unit: { one: "jeringa", many: "jeringas" },
      buyUnit: { one: "caja", many: "cajas", factor: 100 },
      minimum: 50,
      used: 1,
      lots: [
        { code: "L-0311", expires: "Vence en 2 meses", quantity: 20 },
        { code: "L-0402", expires: "Vence en 8 meses", quantity: 30 },
      ],
      newLot: { code: "L-1203", expires: "vence en 2 años" },
      order: {
        number: ORDER_NUMBER,
        supplier: SUPPLIER,
        price: "S/ 45.00",
        total: "S/ 45.00",
        usage: "usas cerca de 1.2 cajas al mes",
      },
      says: [
        "Toca «Firmar la atención». Los materiales del inyectable salen solos.",
        "Salió 1 jeringa del lote L-0311, el que vence primero. Quedan 49: bajó del mínimo.",
        "En Inicio, «Te espera» te avisa. Toca «Pedir lo que falta».",
        "Quedó un borrador para Distribuidora Luna: 1 caja de 100, al último precio. Nada se pide solo.",
        "Pedido confirmado. Cuando llegue, toca «Registrar lo que llegó».",
        "Llegó completa, con su lote y su vencimiento. Queda por pagar.",
        "Pagado. Cuenta como gasto de Materiales y el proveedor queda al día.",
      ],
    },
    features: careFeatures("dos nebulizaciones descuentan dos veces", "GUA-NIT"),
    roles: careRoles("Médicos"),
    argos: { text: CARE_ARGOS, asks: CARE_ASKS },
  },
  optical: {
    hero: {
      title: "Inventario para ópticas por lotes y por sede,",
      accent: "que se descuenta al vender.",
      lead: "Lo que vendes de tu inventario sale del stock de la sede, primero lo que vence antes.",
      leadMore:
        "Ves qué falta en cada sede, armas la compra con un toque y sabes cuánto le debes a cada proveedor.",
    },
    stock: {
      sede: "Lucero Norte",
      before: { name: "Montura de acetato", hay: "Hay 10 monturas · Mínimo 10" },
      after: {
        name: "Montura de acetato",
        hay: "Hay 9 monturas · Mínimo 10",
        badge: { label: "Hace falta 1", tone: "warn" },
        action: "Pedir",
      },
      rows: [
        {
          name: "Lentes de contacto de colores",
          hay: "Hay 8 pares",
          badge: { label: "Vencen 2 en 12 días", tone: "soft" },
        },
        {
          name: "Estuche rígido",
          hay: "Hay −1 estuche",
          badge: { label: "Falta 1 · se usó sin haber", tone: "bad" },
          action: "Pedir",
        },
        {
          name: "Gotas lubricantes 10 ml",
          hay: "Hay 2 frascos",
          badge: { label: "Venció hace 8 días · 2", tone: "bad" },
          action: "Dar de baja",
        },
        { name: "Lentes de sol", hay: "Hay 22 unidades" },
      ],
      note: "Se mueve sola: una montura baja al venderla y el estado cambia.",
    },
    stats: [
      ...CARE_STATS.slice(0, 3),
      ["0 cuadernos", "lo que vendes de tu inventario sale solo del stock"],
    ],
    intro:
      "Es el control de inventario del software para ópticas vistIA: monturas y lentes de contacto, stock mínimo, lotes y vencimientos, orden de compra y proveedores, en cada sede.",
    journey: {
      title: "De la venta a Rosa a la compra de sus lentes de contacto pagada, sin cuaderno.",
      lead: "Cobra la venta, mira cómo baja el stock del lote que vence primero, pide lo que falta, recíbelo con su lote y págalo.",
      sede: "Miraflores",
      steps: ["Vendes", "Te avisa", "Pides", "Llega", "Pagas"],
      desk: {
        label: "Tu mostrador",
        who: "Rosa Quispe · Lentes de contacto",
        uses: "Se lleva 2 cajas de lentes de contacto mensuales.",
        action: "Cobrar la venta",
        done: "Venta cobrada",
        doneText: "Salieron de Miraflores: 2 cajas de lentes de contacto mensuales.",
        doneNote: "Si lo devuelven en buen estado, vuelve al stock.",
        shortAsk: "¿Y si vendes algo que no está en el stock?",
        shortTitle: "Si en otra venta sale un estuche que no había",
        shortText:
          "La venta se hace igual. Queda «Falta 1 · se usó sin haber» y la próxima compra lo cubre primero.",
      },
      product: "Lentes de contacto mensuales",
      unit: { one: "caja", many: "cajas" },
      buyUnit: { one: "caja", many: "cajas", factor: 1 },
      minimum: 6,
      used: 2,
      lots: [
        { code: "L-0311", expires: "Vence en 3 meses", quantity: 3 },
        { code: "L-0402", expires: "Vence en 1 año", quantity: 3 },
      ],
      newLot: { code: "L-1203", expires: "vence en 2 años" },
      order: {
        number: ORDER_NUMBER,
        supplier: SUPPLIER,
        price: "S/ 55.00",
        total: "S/ 110.00",
        usage: "usas cerca de 8 cajas al mes",
      },
      says: [
        "Toca «Cobrar la venta». Lo vendido sale solo del stock.",
        "Salieron 2 cajas del lote L-0311, el que vence primero. Quedan 4: bajó del mínimo.",
        "En Inicio, «Te espera» te avisa. Toca «Pedir lo que falta».",
        "Quedó un borrador para Distribuidora Luna: 2 cajas, al último precio. Nada se pide solo.",
        "Pedido confirmado. Cuando llegue, toca «Registrar lo que llegó».",
        "Llegó completa, con su lote y su vencimiento. Queda por pagar.",
        "Pagado. Cuenta como gasto de Materiales y el proveedor queda al día.",
      ],
    },
    features: [
      {
        title: "Se descuenta al vender",
        short: "De la sede donde se vende",
        items: [
          "«Vender lentes»: la montura y los lentes de contacto salen de tu inventario.",
          "Sale de la sede donde se vende, del lote que vence primero.",
          "Si anulas lo que no tiene pagos, vuelve al inventario.",
          "Lo que usas en un examen sale al firmarlo, si le dices al servicio qué usa.",
          "Si no había, la venta se hace igual: la próxima compra lo cubre primero.",
        ],
      },
      LOTS,
      SITES,
      REORDER,
      PURCHASES,
      SUPPLIERS,
      search("MON-ACE"),
      COUNT,
      {
        title: "Vender en el mostrador",
        short: "Con lector de código de barras",
        items: [
          "«Venta de mostrador», sin abrir una ficha, y «Agregar producto» en Cobrar.",
          "En la venta de mostrador y en «Vender lentes», con lector de código de barras.",
          "Si lo devuelven en buen estado, vuelve al stock.",
          "Al cobrar, caja no ve lo que costó cada producto.",
        ],
      },
      IMPORT,
      SERVICE_COST,
      HOME,
    ],
    roles: {
      title: "Los precios, según el rol.",
      list: [
        {
          who: "Dirección y administración",
          what: "Todo: productos, compras, pagos, conteos y precios.",
        },
        {
          who: "Ventas",
          what: "Ve el inventario con precios, vende, recibe lo que llega y registra pagos a proveedores. No crea compras.",
        },
        {
          who: "Recepción",
          what: "Ve lo que hay, sin precios. Recibe lo que llega y registra lo usado.",
        },
        {
          who: "Optómetras",
          what: "Corrigen los materiales de su atención. No ven el inventario.",
        },
        { who: "Caja", what: CASHIER },
      ],
    },
    argos: {
      text: "Argos contesta con los datos de tu inventario: qué se acaba, qué vendes más y qué no se vende.",
      // Comprobadas en la demo de la óptica.
      asks: [
        "¿Qué productos están por agotarse?",
        "¿Qué productos vendimos más este mes?",
        "¿Qué productos llevan más tiempo sin venderse?",
      ],
    },
  },
})
