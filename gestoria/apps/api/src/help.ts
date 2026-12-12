import type { HelpAskAnswer, HelpGuideTopic } from "@shared/contract"
import { can, ROLE_NAMES, type StorePermission, type StoreSeat } from "./permissions.js"

/**
 * La guía de la Ayuda de gestorIA (entrega 7 del lienzo «gestorIA como odentIA», tablero 19; ADR
 * 0227): una pregunta por tarea, con su respuesta y quién puede hacerla. Es la misma idea de la
 * guía de las clínicas (`packages/services/src/help-guide.ts`), sin sus pantallas: las de una
 * tienda son otras. Ariadna, la de todas las apps, responde solo desde aquí: viaja entera en cada
 * pregunta (`helpTopics`) y vuelve en ids de esta guía, que aquí se hacen texto (`helpReplyOf`).
 *
 * - Dice solo lo que gestorIA hace hoy. Lo que todavía no existe no se promete: se suma cuando
 *   llega su pantalla, en el mismo cambio.
 * - Quién puede hacerlo sale de `permissions.ts` (`needs`), nunca del texto: las respuestas no nombran
 *   roles (lo prueba `help.test.ts`).
 * - Cada respuesta lleva a su pantalla, si el rol de quien lee puede abrirla.
 */

/**
 * Las pantallas de la tienda a las que lleva una respuesta: su ruta, lo que hace falta para
 * abrirla y, para Ariadna, para qué sirve y con qué palabras la busca la gente.
 */
export const HELP_SCREENS = {
  inbox: {
    label: "Bandeja",
    path: "/inbox",
    opens: "sales.handle",
    purpose:
      "Leer y contestar los chats de la tienda, ver quién atiende y revisar el pedido junto a la conversación.",
    terms: ["bandeja", "chats", "atender yo", "devolver a sofi"],
  },
  inicio: {
    label: "Inicio",
    path: "/",
    opens: "sales.handle",
    purpose:
      "Lo que toca hacer hoy en la tienda, con las cifras del día, y los primeros pasos de una tienda que empieza.",
    terms: [
      "inicio",
      "hoy",
      "pendientes",
      "qué hago",
      "primeros pasos",
      "empezar",
      "cifras del día",
    ],
  },
  despachos: {
    label: "Despachos",
    path: "/dispatch",
    opens: "deliveries",
    purpose:
      "Lo que sale cada día de la semana, en qué etapa va y quién lo lleva: empacar, pasar a otro día arrastrando, la ruta de cada repartidor, el feriado, la franja llena y el repartidor que no viene.",
    terms: [
      "despachos",
      "entregas",
      "reparto",
      "repartidor",
      "delivery",
      "agencia",
      "número de envío",
      "salió",
      "no se entregó",
      "otro día",
      "semana",
      "arrastrar",
      "etapa",
      "ruta",
      "feriado",
      "cupo",
      "franja llena",
      "no viene",
    ],
  },
  pedidos: {
    label: "Pedidos",
    path: "/orders",
    opens: "sales.handle",
    purpose:
      "Los pedidos de la tienda: la lista por etapa con sus filtros, «Te toca», la página de cada pedido con su seguimiento y el cajón donde se confirma lo que toca (confirmar un pago, empacar, pasar a otro día, corregir, anular).",
    terms: [
      "pedidos",
      "pedido",
      "venta",
      "cobrar",
      "pago",
      "captura",
      "link de pago",
      "anular",
      "cambio",
      "devolución",
      "preparando",
      "por salir",
      "separado",
      "repartidor de siempre",
      "te toca",
      "empacar",
      "seguimiento",
      "filtros",
      "cuánto llegó",
    ],
  },
  clientes: {
    label: "Clientes",
    path: "/customers",
    opens: "sales.handle",
    purpose:
      "Cada clienta con sus compras y lo que Argos sabe de ella (talla, distrito, cumpleaños, canal), con su fuente, para corregirlo, y si acepta promociones.",
    terms: [
      "clientes",
      "clientas",
      "ficha",
      "talla",
      "distrito",
      "cumpleaños",
      "corregir",
      "promociones",
      "baja",
      "Argos",
    ],
  },
  catalogo: {
    label: "Catálogo",
    path: "/catalog",
    opens: "catalog.view",
    purpose:
      "Los productos de la tienda y la ficha de cada uno, que se guarda sola: fotos, colores y tallas con su stock en una cuadrícula, precio, mínimo, margen, promociones, estado, datos del rubro y lo que Sofi no supo.",
    terms: [
      "catálogo",
      "productos",
      "ficha",
      "stock",
      "inventario",
      "kardex",
      "tallas",
      "colores",
      "fotos",
      "video",
      "cargar muchos",
      "excel",
      "precio",
      "margen",
      "promoción",
      "por encargo",
      "preventa",
      "código de barras",
    ],
  },
  promociones: {
    label: "Promociones",
    path: "/promotions",
    opens: "catalog.view",
    purpose:
      "Todas las promociones de la tienda en una lista (activas, programadas y terminadas), con su detalle: crear una con porcentaje, precio especial o «lleva más, paga menos», en varios productos a la vez y con fechas, y la relámpago con contador y unidades contadas. Cada una se puede publicar en Facebook e Instagram, anunciar con tu cuenta de anuncios de Meta y seguir con su balance: cuántas la vieron, entraron, escribieron y compraron, y cuánto vendió por cada sol de anuncio.",
    terms: [
      "promociones",
      "promoción",
      "oferta",
      "descuento",
      "relámpago",
      "contador",
      "cyber",
      "precio especial",
      "rebaja",
      "publicar",
      "facebook",
      "instagram",
      "meta",
      "anuncio",
      "anunciar",
      "publicidad",
      "balance",
      "cuánto gasté",
      "copiar el texto",
      "descargar la imagen",
    ],
  },
  // «Nuevo producto» (antes «Agregar desde fotos», un panel): su propia página, con borrador.
  agregar: {
    label: "Nuevo producto",
    path: "/catalog/new",
    opens: "settings",
    purpose:
      "Crear un producto empezando por sus fotos, en una sola página: la IA llena con borde punteado lo que ve (nombre, categoría, rubro, descripción, colores, material), pregunta lo que no ve y nunca pone el precio; tú decides ahí con ✦ ✓ ✕. «Crear producto» lo crea con todo lo de la pantalla; a la mitad queda como borrador en Catálogo.",
    terms: [
      "nuevo producto",
      "borrador",
      "seguir",
      "seguir sin fotos",
      "lo que falta",
      "por encargo",
      "negrita",
      "agregar desde fotos",
      "subir un producto",
      "producto nuevo",
      "me llegaron",
      "con sus fotos",
      "tomar fotos",
      "cámara",
      "mirar las fotos",
      "la IA propone",
      "aplicar todos",
      "punteado",
    ],
  },
  cargar: {
    label: "Cargar muchos",
    path: "/catalog/import",
    opens: "settings",
    purpose:
      "Cargar muchos productos de una vez desde sus fotos sueltas y la hoja de la tienda: cada foto arma un producto, se juntan, se les pone precio a varios a la vez y nada pasa al catálogo hasta «Crear».",
    terms: [
      "cargar muchos",
      "muchos productos",
      "todas las fotos",
      "fotos sueltas",
      "juntar",
      "juntar con IA",
      "carga",
      "descartar la carga",
      "no crear este",
      "excel",
      "hoja",
    ],
  },
  // La ficha de un producto: su propia pantalla en la Ayuda, con sus preguntas. Su ruta lleva el
  // producto (`$productId`); el enlace de la Ayuda va al Catálogo, donde se elige.
  producto: {
    label: "Ficha del producto",
    path: "/catalog/$productId",
    opens: "catalog.view",
    purpose:
      "La ficha de un producto, que se guarda sola: fotos, colores y tallas con su stock en una cuadrícula (también pegando desde Excel), precio, mínimo, margen, lo que Sofi puede ofrecer, promociones, estado, datos del rubro, lo que Sofi no supo y quién cambió qué.",
    terms: [
      "ficha",
      "producto",
      "cuadrícula",
      "pegar",
      "excel",
      "deshacer",
      "stock",
      "tallas",
      "colores",
      "precio",
      "mínimo",
      "margen",
      "cuánto gano",
      "simulador",
      "cuánto cobraría",
      "estado",
      "rubro",
      "otra pestaña",
    ],
  },
  caja: {
    label: "Caja",
    path: "/cash",
    opens: "cash",
    purpose:
      "El efectivo por recibir de cada repartidor y de la tienda, lo que trae de vuelta, la diferencia si no cuadra, lo cobrado del día por medio de pago y lo que falta cobrar en las entregas del día.",
    terms: [
      "caja",
      "efectivo",
      "recibir",
      "cuadrar",
      "repartidor",
      "cobrado hoy",
      "arqueo",
      "diferencia",
      "trae de vuelta",
    ],
  },
  reportes: {
    label: "Reportes",
    path: "/reports",
    opens: "reports.view",
    purpose:
      "Lo vendido y cobrado, lo que falta cobrar, lo más vendido, lo que se acaba, la tasa de cambios y devoluciones con sus motivos y lo que hicieron Sofi y Argos.",
    terms: [
      "reportes",
      "cuánto vendí",
      "ventas del mes",
      "cifras",
      "estadísticas",
      "Argos",
      "devoluciones",
      "por qué devuelven",
    ],
  },
  argos: {
    label: "Argos",
    path: "/argos",
    opens: "reports.view",
    purpose:
      "Lo que Argos le encargó a Sofi y cómo terminó, lo que hará hoy con lo que espera tu sí, cómo le fue a cada campaña (mensajes, respuestas y ventas) y sus reglas: qué le encarga a Sofi después de una venta (agradecer, avisar lo que volvió, recordar el pago, invitar a volver), el tope por clienta, el horario para escribir primero y si cada campaña sale sola, pide permiso o está en pausa.",
    terms: [
      "Argos",
      "campañas",
      "marketing",
      "promociones",
      "mensajes a clientas",
      "después de la venta",
      "seguimientos",
      "recordar el pago",
      "agradecer",
      "pausar campaña",
      "dar el sí",
      "carrito",
      "cumpleaños",
      "recuperar clientas",
    ],
  },
  // Configuración, al pie del menú: abre en «Lo que falta» y cada apartado lo abre quien puede
  // cambiarlo.
  configuracion: {
    label: "Lo que falta",
    path: "/settings",
    opens: "settings",
    purpose:
      "La entrada de Configuración: lo que falta para vender, cada cosa con su botón, cómo está cada parte y el buscador de Configuración.",
    terms: ["configuración", "lo que falta", "qué me falta", "ajustes", "buscar en configuración"],
  },
  datos: {
    label: "Datos de la tienda",
    path: "/settings/details",
    opens: "settings",
    purpose:
      "El nombre, el país y la hora de la tienda, su RUC y su régimen de impuestos, su moneda, cómo la encuentran sus clientas, su horario de atención, las letras del número de pedido y las horas que separa un pedido por pagar.",
    terms: [
      "datos de la tienda",
      "nombre",
      "hora",
      "zona horaria",
      "país",
      "moneda",
      "ruc",
      "igv",
      "impuestos",
      "régimen",
      "razón social",
      "whatsapp de la tienda",
      "redes",
      "número de pedido",
      "horas de separado",
      "horario de atención",
      "horario",
    ],
  },
  marca: {
    label: "Tu marca",
    path: "/settings/brand",
    opens: "settings",
    purpose: "El logo, el color, la foto de portada y el nombre del link de la tienda.",
    terms: [
      "marca",
      "logo",
      "color",
      "portada",
      "link de la tienda",
      "web de la tienda",
      "mi página",
      "gestoria24.com",
    ],
  },
  equipo: {
    label: "Equipo y repartidores",
    path: "/settings/team",
    opens: "team.manage",
    purpose:
      "Quiénes trabajan en la tienda y con qué rol, sus invitaciones, los repartidores, y si soporte pide mirar la tienda o quién la miró.",
    terms: [
      "equipo",
      "invitar",
      "roles",
      "usuarios",
      "permisos",
      "soporte",
      "repartidores",
      "gestorIA Reparto",
      "app del repartidor",
    ],
  },
  sofi: {
    label: "Sofi",
    path: "/sofi",
    opens: "settings",
    purpose:
      "En el menú, en Tus agentes. Cómo vende Sofi, la vendedora de la tienda: cómo habla, qué ofrece, qué te deja a ti, todo lo que sabe de tu negocio y lo que aprendió, y «Probar a Sofi», que abre la prueba en un panel.",
    terms: ["Sofi", "vendedora", "asistente", "bot", "probar", "lo que sabe", "lo que aprendió"],
  },
  probar: {
    label: "Probar como clienta",
    // Se abre al lado de la ficha y no tiene ruta propia: es la ficha con ese panel abierto (la
    // web lo dice con `#probar-como-clienta`, `helpScreenOf`).
    path: "/catalog/$productId",
    panel: "probar-como-clienta",
    opens: "settings",
    purpose:
      "Lo que vive la clienta con un producto: el chat de WhatsApp con Sofi y la vitrina por link, con el mismo carrito, la oferta con su plazo y el pago de prueba. No es una venta.",
    terms: [
      "probar como clienta",
      "probar",
      "prueba",
      "vitrina",
      "carrito",
      "pagar ahora",
      "pago de prueba",
      "pedido de prueba",
      "qué usó Sofi",
    ],
  },
  pagos: {
    label: "Cobros",
    path: "/settings/payment-methods",
    opens: "payments.view",
    purpose:
      "Las tres formas de cobrar en orden: 1. En línea (se confirma solo, con la pasarela en la vitrina), 2. Con captura (las billeteras, con el nombre que escribe la tienda, y las transferencias a sus datos) y 3. Al recibir (efectivo, POS y las reglas del pago al recibir). «Agregar forma de pago» pregunta primero el tipo. Ventas puede abrir Cobros solo para mirar.",
    terms: [
      "cobros",
      "en línea",
      "medios de pago",
      "agregar forma de pago",
      "billetera",
      "Yape",
      "Plin",
      "transferencia",
      "cuenta bancaria",
      "código interbancario",
      "CCI",
      "alias",
      "Mercado Pago",
      "Culqi",
      "Izipay",
      "pago al recibir",
      "contra entrega",
      "POS",
      "voucher",
      "monto máximo",
      "adelanto",
      "viaje",
    ],
  },
  entregas: {
    label: "Entregas",
    path: "/settings/delivery",
    opens: "settings",
    purpose:
      "Desde dónde despachas, tus zonas en el mapa (por distrito, o por distancia donde no hay distritos), su precio y cuándo llega, el envío gratis, el pago al recibir, el recojo, la agencia y las franjas; probar cuánto le cobras a una dirección y ver lo que dice Sofi.",
    terms: [
      "entregas",
      "envío",
      "delivery",
      "zonas",
      "mapa",
      "distritos",
      "punto de despacho",
      "agencia",
      "recojo",
      "costo de envío",
      "link de Google Maps",
      "ubicación",
      "feriados",
      "franjas",
    ],
  },
  integraciones: {
    label: "Integraciones",
    path: "/settings/integrations",
    opens: "settings",
    purpose:
      "Desde Integraciones se configuran los chats, la pasarela de cobro y, para tiendas de Perú, Boletas y facturas. Ahí se guardan las claves de SUNAT y se elige si el comprobante sale al completar el pago o si lo emite el equipo.",
    terms: [
      "integraciones",
      "WhatsApp",
      "número",
      "conectar",
      "chats",
      "Mercado Pago",
      "claves",
      "prueba",
      "reconectar",
      "Instagram",
      "Messenger",
      "Culqi",
      "Izipay",
      "Niubiz",
      "cambiar a esta",
      "agregar conexión",
      "pasarela",
      "boletas",
      "facturas",
      "SUNAT",
    ],
  },
  culqi: {
    label: "Culqi",
    path: "/settings/integrations/culqi",
    opens: "settings",
    purpose:
      "Conectar Culqi con sus dos llaves (la pública y la secreta), probar con S/ 1 en su ventana, cobrar de verdad, volver a conectar o desconectar.",
    terms: ["Culqi", "llave pública", "llave secreta", "pk_", "sk_", "prueba", "desconectar"],
  },
  izipay: {
    label: "Izipay",
    path: "/settings/integrations/izipay",
    opens: "settings",
    purpose:
      "Conectar Izipay con sus cuatro datos (código de comercio, Clave API, Clave Hash y Clave pública), probar con S/ 1 en su ventana, encender o apagar cada forma de pago, cobrar de verdad, volver a conectar o desconectar.",
    terms: [
      "Izipay",
      "código de comercio",
      "Clave API",
      "Clave Hash",
      "Clave pública",
      "Yape",
      "Plin",
      "QR",
      "Apple Pay",
      "prueba",
      "desconectar",
    ],
  },
  niubiz: {
    label: "Niubiz",
    path: "/settings/integrations/niubiz",
    opens: "settings",
    purpose:
      "Conectar Niubiz con sus tres datos (código de comercio, usuario y contraseña de la API), probar con S/ 1 en su ventana, ver qué formas de pago cobra gestorIA sola y por qué, cobrar de verdad, volver a conectar o desconectar.",
    terms: [
      "Niubiz",
      "código de comercio",
      "usuario de la API",
      "contraseña de la API",
      "PagoEfectivo",
      "Yape",
      "Plin",
      "cuotas",
      "en duda",
      "prueba",
      "desconectar",
    ],
  },
  mercadoPago: {
    label: "Mercado Pago",
    path: "/settings/integrations/mercado-pago",
    opens: "settings",
    purpose:
      "Conectar la cuenta de Mercado Pago, con permiso o claves, probar, cobrar de verdad, reconectar o desconectar. Cobros muestra si ofreces el pago en línea y las demás formas de cobrar.",
    terms: ["Mercado Pago", "claves", "prueba", "real", "reconectar", "desconectar"],
  },
  whatsapp: {
    label: "WhatsApp",
    path: "/settings/integrations/whatsapp",
    opens: "settings",
    purpose:
      "Conectar el número de WhatsApp de la tienda con «Conectar con Facebook»: el WhatsApp Business del celular o «Un número nuevo»; o con tu propia app de Meta. Ver si está conectado o se cayó, volver a conectarlo, cambiar de número, encender o pausar a Sofi, o desconectarlo, y ver sus mensajes de los últimos 7 días.",
    terms: [
      "WhatsApp",
      "número",
      "número nuevo",
      "propia app de Meta",
      "conectar",
      "conectar con Facebook",
      "se cayó",
      "volver a conectar",
      "desconectar",
      "WhatsApp Business",
      "código",
    ],
  },
  instagram: {
    label: "Instagram",
    path: "/settings/integrations/instagram",
    opens: "settings",
    purpose:
      "Conectar el Instagram de la tienda con «Conectar con Instagram», sin página de Facebook; ver si está conectado o se cayó, volver a conectarlo, permitir publicar, encender o pausar a Sofi, o desconectarlo. También con tu propia app de Meta.",
    terms: [
      "Instagram",
      "conectar con Instagram",
      "cuenta profesional",
      "permitir acceso a los mensajes",
      "se cayó",
      "volver a conectar",
      "desconectar",
      "propia app de Meta",
    ],
  },
  messenger: {
    label: "Messenger",
    path: "/settings/integrations/messenger",
    opens: "settings",
    purpose:
      "Conectar la página de Facebook de la tienda con «Conectar con Facebook», elegir cuál es la página, cambiarla, permitir publicar, elegir la cuenta de anuncios, ver si se cayó y volver a conectarla, o desconectarla. También con tu propia app de Meta.",
    terms: [
      "Messenger",
      "página de Facebook",
      "conectar con Facebook",
      "cambiar de página",
      "permitir publicar",
      "cuenta de anuncios",
      "se cayó",
      "volver a conectar",
      "desconectar",
      "propia app de Meta",
    ],
  },
  ownAppWhatsApp: {
    label: "WhatsApp con tu propia app",
    path: "/settings/integrations/whatsapp/own-app",
    opens: "settings",
    purpose:
      "La guía de cuatro pasos para conectar WhatsApp con tu propia app de Meta: crear la app, pegar su identificador y su clave secreta, copiar la dirección de avisos y el código de verificación, y pegar los datos del número.",
    terms: [
      "WhatsApp",
      "propia app de Meta",
      "app propia",
      "clave secreta",
      "identificador de la app",
      "webhook",
      "dirección de avisos",
      "código de verificación",
      "clave que no vence",
    ],
  },
  ownAppInstagram: {
    label: "Instagram con tu propia app",
    path: "/settings/integrations/instagram/own-app",
    opens: "settings",
    purpose:
      "La guía de cuatro pasos para conectar Instagram con tu propia app de Meta: crear la app, pegar su identificador y su clave secreta, copiar la dirección de avisos y el código de verificación, y pegar la clave de la página.",
    terms: [
      "Instagram",
      "propia app de Meta",
      "app propia",
      "clave secreta",
      "identificador de la app",
      "webhook",
      "dirección de avisos",
      "código de verificación",
      "clave que no vence",
    ],
  },
  ownAppMessenger: {
    label: "Messenger con tu propia app",
    path: "/settings/integrations/messenger/own-app",
    opens: "settings",
    purpose:
      "La guía de cuatro pasos para conectar Messenger con tu propia app de Meta: crear la app, pegar su identificador y su clave secreta, copiar la dirección de avisos y el código de verificación, y pegar la clave de la página.",
    terms: [
      "Messenger",
      "página de Facebook",
      "propia app de Meta",
      "app propia",
      "clave secreta",
      "identificador de la app",
      "webhook",
      "dirección de avisos",
      "código de verificación",
      "clave que no vence",
    ],
  },
  whatsappProfile: {
    label: "Perfil y frases",
    path: "/settings/integrations/whatsapp/profile",
    opens: "settings",
    purpose:
      "Ver el perfil que ve la clienta en WhatsApp la primera vez que escribe y elegir las frases para empezar: cambiarlas, quitarlas o no poner ninguna.",
    terms: ["perfil", "frases para empezar", "frases", "primer mensaje", "rompehielos"],
  },
  whatsappNotices: {
    label: "Avisos del pedido",
    path: "/settings/integrations/whatsapp/notices",
    opens: "settings",
    purpose:
      "Ver los cuatro avisos del pedido que salen por WhatsApp pasadas las 24 horas (pedido confirmado, recordar pago, salió el envío y pedido entregado), si WhatsApp los aprobó, ajustar sus palabras o apagar uno.",
    terms: [
      "avisos del pedido",
      "mensaje aprobado",
      "plantilla",
      "recordar pago",
      "apagar aviso",
      "ajustar",
    ],
  },
  avisos: {
    label: "Avisos al celular",
    path: "/settings/notifications",
    opens: "notices.receive",
    purpose:
      "Recibir en el celular los avisos de lo que tu rol puede resolver (pagos por confirmar, chats, entregas), aunque gestorIA esté cerrada, y elegir cuáles.",
    terms: ["avisos", "notificaciones", "celular", "push", "instalar", "alertas"],
  },
  politica: {
    label: "Cambios y devoluciones",
    path: "/settings/returns",
    opens: "settings",
    purpose:
      "La política de cambios y devoluciones de la tienda, como la lee la clienta. Si se arrepiente: el cambio (se lleva otro producto) y la devolución (recupera lo que pagó, como saldo a favor o su dinero), cada uno con su sí o no, cómo lo devuelve y los productos con otra regla. Aparte, la garantía de la tienda, si le llegó fallado. Al final, la nota y el texto de las páginas de la tienda en línea. Sofi la usa desde «Usar esta política».",
    terms: [
      "cambios",
      "devoluciones",
      "política",
      "plazo",
      "garantía",
      "falla",
      "saldo a favor",
      "devolver",
      "cambiar",
      "reembolso",
      "envío del cambio",
      "monto por cambio",
      "otra regla",
      "usar esta política",
    ],
  },
  plan: {
    label: "Plan y pagos",
    path: "/settings/plan",
    opens: "plan",
    purpose: "El plan de la tienda, lo que se le cobró, sus pagos y los comprobantes.",
    terms: ["plan", "cobro", "pagar el plan", "comprobante", "suscripción", "factura"],
  },
} as const satisfies Record<
  string,
  {
    label: string
    path: `/${string}`
    /** Un panel que se abre dentro de esa pantalla, sin ruta propia (la web manda `#<panel>`). */
    panel?: string
    opens: StorePermission
    purpose: string
    terms: readonly string[]
  }
>
export type HelpScreen = keyof typeof HELP_SCREENS

export interface HelpFaq {
  /** Su nombre fijo, único en la guía: es el que vuelve de Ariadna (`faq:<id>`). */
  id: string
  q: string
  /** La respuesta, en párrafos cortos. */
  a: readonly string[]
  /** El permiso para hacer lo que explica: de ahí sale quién puede. */
  needs: StorePermission
  screen: HelpScreen
  /**
   * Se sugiere solo a quien NO tiene `needs`: la pregunta es por qué no puede (como Ventas en
   * Configuración). Su respuesta lleva a quién pedírselo (`restrictionFor`).
   */
  forWhoCannot?: true
}

export interface HelpGroup {
  id: string
  title: string
  faqs: readonly HelpFaq[]
}

export const HELP_GUIDE: readonly HelpGroup[] = [
  {
    id: "inbox",
    title: "Bandeja",
    faqs: [
      {
        id: "search-chats",
        q: "¿Cómo busco un chat en la Bandeja?",
        a: [
          "Escribe en el buscador de arriba: el nombre de la clienta, su teléfono (con o sin +51), una palabra de sus mensajes, un producto que pidió o el número de pedido (CR-0047). No importan las tildes ni las mayúsculas. Busca en las tres listas; si hay resultados en otra, debajo dice cuántos hay y un «Ver» para ir a esa lista.",
        ],
        needs: "sales.handle",
        screen: "inbox",
      },
      {
        id: "customer-history",
        q: "¿Cómo reconoce Sofi a la clienta si escribe por otro canal?",
        a: [
          "Cada chat nace con su clienta desde el primer mensaje, con el nombre que da el canal: si vuelve a escribir por la misma cuenta, es la misma ficha. Si la misma persona escribe por otro canal, gestorIA no las une solo: te lo sugiere en «¿Es la misma clienta?» (en Clientes y en Inicio) y tú decides. Unidas, sus chats y pedidos quedan juntos y Sofi consulta fragmentos del historial cuando los necesita.",
          "Al conectar un canal, los mensajes escritos antes de la conexión quedan en el historial. Para un aviso nuevo se revisan la cuenta, el permiso que corresponda y la ventana del canal al enviarlo.",
        ],
        needs: "sales.handle",
        screen: "inbox",
      },
      {
        id: "whatsapp-chat",
        q: "¿Qué veo en un chat de WhatsApp?",
        a: [
          "Cada cosa se ve como lo que es: el carrusel que mandó Sofi con sus productos y precios, la lista para elegir talla o zona, el botón «Ver mi pedido», «Tocó» con lo que la clienta tocó, su ubicación con «Abrir en el mapa» y el carrito de WhatsApp con sus productos y lo que se agotó. La ubicación queda en su pedido con reparto que todavía no sale, y debajo dice en cuál; el carrito que todavía no es pedido trae «Anotar este carrito».",
          "Encima de la caja tienes atajos, en WhatsApp, Instagram y Messenger: «Enviarle el enlace de su pedido» le manda la página de su pedido (si el chat tiene uno) y «Pedirle el pago» le escribe lo que falta pagar con esa misma página, donde elige entre las formas de cobro que configuraste (solo sale si un pedido del chat debe algo). Solo en WhatsApp está «Pedir ubicación», con el botón para que la clienta la envíe con un toque. Al usarlos, el chat queda a tu cargo. Ahí mismo dice hasta cuándo puedes escribirle sin un mensaje aprobado.",
          "Pasadas 24 horas desde su último mensaje, WhatsApp solo deja escribirle con un mensaje aprobado: toca «Elegir mensaje aprobado», elige uno y llena sus datos viendo «Así le llega»; pasa a la caja para que lo revises y lo envíes. Si lleva el botón del pedido, abre la página del último pedido del chat. Si WhatsApp está desconectado, arriba de la Bandeja lo dice: quien conectó el número lo vuelve a conectar.",
        ],
        needs: "sales.handle",
        screen: "inbox",
      },
      {
        id: "message-action",
        q: "¿Cómo confirmo un pago desde el chat?",
        a: [
          "Debajo de lo que pasó en un mensaje sale su acción, para no buscarla en la ficha. Si la foto de la clienta es la captura anotada en un pago de un pedido de ese chat, sale en ámbar el monto del pago, el pedido y que está por confirmar, con «Confirmar pago» (solo si puedes confirmar pagos): abre la ficha al lado del chat (en el celular, encima) en «Pedidos», con la captura, el medio, el monto, la operación, a nombre de quién está tu medio de pago (para buscarlo en tu app) y si coincide con lo que debe. Ahí eliges «Sí, llegó» o «No coincide»; «Que Sofi le avise» viene marcada y muestra el aviso que le llegará. Mientras WhatsApp no esté conectado, el aviso queda escrito en el pedido, sin enviar. Ya confirmado, sale en gris «Pago confirmado» con quién lo confirmó y a qué hora, y un enlace «Ver pedido». Si Sofi anotó un pedido con su respuesta, sale en gris el número del pedido, su total y que lo anotó Sofi, con el enlace «Ver pedido».",
          "Bajo un carrito de WhatsApp que todavía no es pedido sale cuántos productos trae, con «Anotar este carrito»: abre «Anotarle un pedido» con sus productos ya puestos y el canal del chat. Lo que no está en tu catálogo o ya no se puede vender queda por elegir, a la vista. Al guardarlo, pasa a gris: el número del pedido, «anotado de este carrito» y «Ver pedido». El botón sale si la clienta tiene su ficha y si después no se anotó otro pedido en ese chat.",
          "Cuando la clienta manda su ubicación, gestorIA la agrega sola a la dirección de su pedido con reparto que todavía no sale, si esa dirección no trae ya un punto del mapa. Si la mandó antes de que existiera el pedido, se usa al anotarlo, siempre que sea con reparto propio, de la última semana y posterior a su último pedido. Debajo sale en gris «Ubicación guardada en» ese pedido, con «Ver pedido».",
          "Solo se enlaza lo que ya está unido: la captura se reconoce porque es la misma imagen que se anotó en el pago, el pedido de un carrito porque se anotó desde ese carrito (queda en la historia del pedido) y la ubicación porque gestorIA la guardó en ese pedido; nunca por lo que dice el texto. La captura funciona igual en WhatsApp, Instagram y Messenger; el carrito y la ubicación son de WhatsApp.",
        ],
        needs: "sales.handle",
        screen: "inbox",
      },
      {
        id: "attend-chat",
        q: "¿Cómo atiendo un chat sin que Sofi responda a la vez?",
        a: [
          "En Bandeja, abre el chat y elige «Atender yo». Si escribes una respuesta, el chat también queda a tu cargo. «Devolver a Sofi» le deja atender los siguientes mensajes. Al cambiar de chat, el texto que estabas escribiendo queda como borrador.",
          "En la caja, Enter envía y Mayús+Enter baja de línea. Con el clip adjuntas una foto, un audio o un documento: al responder sale primero el archivo y después el texto. Con el micrófono dictas la respuesta en Chrome. Las fotos y los audios de la clienta se ven y se escuchan en el chat sin abrirlos aparte.",
          "En el celular, abre «Clienta y pedido» para revisar la captura y confirmar el pago o marcar «No coincide». Si un envío figura en duda, revisa el chat en el canal antes de escribir de nuevo.",
        ],
        needs: "sales.handle",
        screen: "inbox",
      },
      {
        id: "sell-from-chat",
        q: "¿Cómo le vendo sin salir del chat?",
        a: [
          "Al lado del chat (en el celular, en «Clienta y pedido») está la ficha de la clienta: arriba, lo que es (su grupo, desde cuándo es clienta y su zona) y lo que debe. Si algún pedido espera algo de ti, sale primero en «Ahora», resaltado, con un solo botón: «Revisar el pago», «Pedirle el pago», «Anotar un pago» o «Elegir repartidor».",
          "Debajo hay una lista: «Pedidos», «Lo que sabemos», «Lo que Argos sabe y calcula», «Todas sus compras», «Cuándo se le puede escribir», «Sus campañas» e «Historia», cada una con lo principal en una línea. Al tocar una se abre en el mismo panel, con «Volver» arriba; nada se despliega hacia abajo. Al cambiar de chat, el panel vuelve a la lista.",
          "«Anotarle un pedido» y, si ya compró, «Repetir el último» están al final de la lista. El pedido nace con el canal del chat ya marcado (WhatsApp, Instagram o Messenger) y queda en «Pedidos» al guardarlo. Si la clienta mandó un carrito de WhatsApp, «Anotar este carrito», debajo de él en el chat, abre el mismo formulario con sus productos ya puestos.",
          "En «Pedidos» están los de este chat y, en «Anteriores», los demás de la clienta. Cada pedido tiene sus botones según cómo va: por pagar, «Pedirle el pago» (le escribe por el chat el monto y cómo pagar con las formas de cobro de tu tienda) y «Anotar un pago»; con una captura por confirmar, el bloque «Pago por confirmar» con la imagen (se abre grande con un toque), el medio, el monto, la operación, cuándo llegó y si coincide con lo que debe, y los botones «Sí, llegó» y «No coincide» (lo ve quien confirma pagos); por salir con tu reparto, «Elegir repartidor» o «Cambiar repartidor», con cuántas entregas lleva cada uno ese día (lo ve quien maneja las entregas); y entregado, «Cambio o devolución» cuando se puede cambiar o devolver.",
          "El pedido y lo que anotas se abren encima, sin achicar el chat ni la ficha: ahí confirmas lo que toca, como en Pedidos.",
        ],
        needs: "sales.handle",
        screen: "inbox",
      },
    ],
  },
  {
    id: "inicio",
    title: "Inicio",
    faqs: [
      {
        id: "te-toca",
        q: "¿Qué me toca hacer hoy?",
        a: [
          "En Inicio, «Te toca», primero: cada pedido que necesita a una persona va en una tarjeta, con lo que toca y su botón: «Ver y confirmar» un Yape o Plin, «Empacar» lo que sale, «Elegir cómo sale» si gestorIA no encontró un repartidor libre, «Pasar a…» lo que no se entregó o anotar el número de envío de la agencia. La tarjeta y su botón abren el pedido con lo que toca, y ahí se confirma.",
          "Debajo, dos fichas que quizá son la misma clienta se miran con «Comparar»; lo que Sofi no supo de un producto, con «Responder»; lo que se acabó y alguien pidió, con «Registrar una entrada», y el efectivo cobrado en la puerta que nadie recibió todavía, con «Ir a Caja» (lo ve quien ve Caja). Lo que gestorIA o Sofi hacen solas no aparece en «Te toca»: lo ves en el seguimiento de cada pedido.",
          "Después van las cifras del día, con la hora de la tienda: «Cobrado hoy», «Por confirmar», «Falta cobrar» y «Sale hoy», que abre Despachos. Lo que está por confirmar no se suma a lo que falta cobrar. Los montos del día los ve quien puede ver Reportes; quien atiende ve lo que le toca, sin los totales.",
        ],
        needs: "sales.handle",
        screen: "inicio",
      },
      {
        id: "primeros-pasos",
        q: "Acabo de crear mi tienda, ¿qué me falta para vender?",
        a: [
          "En computadora lo ves en el menú de la izquierda, en «Lo que falta» (lo puedes comprimir a una línea o volver a abrir cuando quieras); en el celular sale arriba en Inicio, en «Lo que falta para vender». Cada paso abre su apartado con una línea corta arriba que te recuerda qué toca hacer.",
          "Los pasos se marcan solos apenas guardas en cada apartado: nadie los marca a mano. Puedes vender sin terminarlos y, cuando no queda ninguno pendiente, el bloque desaparece y te avisa «Tu tienda está lista para vender».",
        ],
        needs: "settings",
        screen: "inicio",
      },
    ],
  },
  {
    id: "vender",
    title: "Vender",
    faqs: [
      {
        id: "sofi-que-hace",
        q: "¿Quién es Sofi y qué hace sola?",
        a: [
          "Sofi es la vendedora de tu tienda. Responde con tu catálogo y tus precios, recomienda, negocia sin bajar del precio mínimo que pusiste y arma el pedido con lo que el cliente ya vio. Le dice cómo pagar y, si paga por link, el pedido queda pagado solo.",
          "Lo que no está en tu catálogo ni en «Lo que sabe», no lo inventa: si es de un producto, te lo pregunta en «Te toca» y sigue vendiendo; si no, pasa la conversación a una persona y la pregunta aparece en «Lo que aprendió». La pruebas en el menú, en Tus agentes, en Sofi, con el botón «Probar a Sofi» de arriba (eliges el producto), o desde la ficha de un producto con «Probar como clienta»: es lo mismo que vive la clienta, el chat y la vitrina, con el pago de prueba. En «Qué usó Sofi», «Por qué» dice por qué respondió así. La prueba se abre en un panel: al lado en una pantalla ancha y a pantalla completa en el celular. Si la cierras y la vuelves a abrir, la conversación sigue donde quedó (una por producto) hasta que tocas «Empezar de nuevo» o cierras la pestaña. Si tienes un formulario abierto al lado, la prueba se abre encima y, al cerrarla, el formulario sigue como estaba. Esos pedidos son de prueba: no son ventas, no mueven el stock ni entran a Pedidos.",
          "Probarla sirve al ajustarla: por eso la prueba quien cambia la configuración de la tienda.",
        ],
        needs: "settings",
        screen: "sofi",
      },
      {
        id: "sofi-foto-de-la-clienta",
        q: "¿Qué hace Sofi si la clienta le manda una foto?",
        a: [
          "Si es la foto de un producto que quiere comprar, gestorIA busca en tu catálogo el que más se parece, por su nombre, su categoría y sus colores. Sofi le muestra ese producto con su foto y su precio y le pregunta si es ese: nunca arma un pedido por la foto, la clienta confirma el producto, la talla y el color. Si no la reconoce en tu catálogo, Sofi le pregunta qué producto busca o pasa la conversación a alguien del equipo: nunca le dice que no lo tienes.",
          "Si es la captura de un pago y tiene un pedido por pagar, Sofi la anota en ese pedido con la imagen, para que alguien del equipo la confirme. Si la clienta no dijo el monto, anota lo que falta cobrar y se lo dice.",
          "Lo pruebas en «Probar a Sofi» con el botón de la foto. Para que reconozca productos, tus productos necesitan un nombre claro y, si tienen, sus colores.",
        ],
        needs: "settings",
        screen: "sofi",
      },
      {
        id: "sofi-confirma-pagos",
        q: "¿Sofi confirma pagos?",
        a: [
          "No. Si el cliente paga en línea, el pedido pasa a pagado solo. Si manda una captura, Sofi le agradece y le dice que una persona revisa el pago.",
          "El pedido queda en «Pago por confirmar» y lo confirma alguien del equipo que pueda confirmar pagos, después de mirar la cuenta de la tienda.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
      {
        id: "sofi-lo-que-sabe",
        q: "¿Cómo le enseño a Sofi lo que debe saber?",
        a: [
          "En el menú, en Tus agentes, en Sofi, «Lo que sabe» muestra todo lo que Sofi sabe de tu negocio para atender a una clienta, por de dónde sale: cómo entregas (de Entregas), cómo cobras y en qué orden (de Cobros), cambios, devoluciones y garantía (de Cambios y devoluciones), tu tienda y cómo te contactan, con tu horario de atención y si tienes local (de Datos de la tienda), tus productos (de Catálogo), las promociones vigentes, lo que mira de cada clienta (sin mostrar datos de nadie) y lo que tú le enseñaste. Aquí solo se ve: cada grupo tiene su enlace «Cambiar en …» a la página donde se cambia.",
          "Lo que le falta para vender (sin formas de entrega, sin medios de pago, sin horario o sin haber tocado «Usar esta política» en Cambios y devoluciones) sale arriba y en naranja, con lo que pasa mientras falte: Sofi no inventa, te deja el mensaje marcado. No tener local no falta: Sofi dice que venden por internet y envían.",
          "Lo único que se escribe aquí es «Lo que tú le enseñaste»: con «Agregar una pregunta» escribes una pregunta como la haría una clienta y su respuesta. Sofi la lee cuando le preguntan eso y la cuenta así. En «Lo que aprendió» ves lo que clientas preguntaron en tus chats y Sofi no supo: con «Responder» lo guardas ahí. En el celular, si hay preguntas por responder, una línea debajo de las pestañas dice cuántas y te lleva ahí. Nada se agrega solo.",
        ],
        needs: "settings",
        screen: "sofi",
      },
      {
        id: "sofi-como-habla",
        q: "¿Cómo elijo cómo habla Sofi y qué puede ofrecer?",
        a: [
          "En el menú, en Tus agentes, en Sofi, cada parte tiene su «Cambiar». En «Cómo habla» eliges su tono viendo un ejemplo de cada uno (cercana, amable y formal o directa), si trata de tú o de usted, los emojis y cómo se presenta. En «Qué ofrece» marcas lo que puede ofrecer para cerrar: envío gratis, un descuento, un regalo o una rebaja si lleva dos.",
          "En «Cuándo te deja un mensaje» eliges si te deja el mensaje marcado cuando la clienta está molesta o cuando el pedido pasa de un monto (Sofi nunca se calla: sigue contestando lo demás), quién aprueba los cambios dentro de tu política (una persona o Sofi) y qué hace fuera de tu horario de atención: sigue vendiendo o espera a una persona. El horario se cambia en Configuración, en Datos de la tienda. Con «Pausar» deja de atender y tus chats esperan a una persona; en pausa, ese botón dice «Encender» y la vuelve a poner a atender. Guardar un cambio no la enciende ni la pausa. Si otra persona cambió a Sofi mientras tenías un «Cambiar» abierto, al guardar te lo dice: ciérralo y vuelve a abrirlo para ver lo nuevo.",
          "Lo que no se elige: ofrece una sola vez, a cambio de pagar en 24 horas (o en las horas de separado de tu tienda, si son menos), nunca baja del mínimo de cada producto y con pago al recibir no hay oferta.",
        ],
        needs: "settings",
        screen: "sofi",
      },
      {
        id: "politica-de-cambios",
        q: "¿Cómo pongo mi política de cambios y devoluciones?",
        a: [
          "En Configuración, en «Cambios y devoluciones». En «Si se arrepiente» hay dos tarjetas, cada una con su interruptor de sí o no: «Cambio», cuando se lleva otro producto (otra talla, color o modelo), y «Devolución», cuando devuelve el producto y recupera lo que pagó. Debajo, «Cómo lo devuelve» y «Productos con otra regla». Aparte, en «Garantía», la de la tienda, para lo que le llegó fallado. Al final, la «Nota para tu clienta».",
          "Viene la recomendada para lo que vendes. Encender o apagar una tarjeta vale al momento, con lo que tenías elegido, y el aviso dice qué quedó, con «Deshacer». Apagada, «Editar» igual la abre y «Guardar y encender» guarda lo que elijas. En «Cambio» eliges hasta cuándo, cuánto le cuesta a ella y qué pasa si lo nuevo cuesta más o menos; en «Devolución», hasta cuándo, cómo recupera lo que pagó y quién paga el recojo. «Así lo leerá tu clienta» cambia mientras eliges.",
          "Hasta que toques «Usar esta política», Sofi no promete cambios ni devoluciones y tu tienda en línea no muestra nada de cambios. Desde entonces, tu clienta lee lo mismo en tu tienda en línea, el carrito, su pedido y con Sofi. Los cambios ya aprobados no cambian.",
          "«Productos con otra regla»: con «Agregar una regla» eliges a quién (una categoría, un producto o «Lo que se vendió en oferta») y cuál: «Ni cambio ni devolución», «Solo cambio» u «Otro plazo», que vale para el cambio y la devolución que tengas encendidos. Cada regla es una fila con su «Editar», donde también está «Quitar la regla». «✦ Mejorar» ordena tu nota con IA; si la nota promete algo que tu política no da, te avisa y no se muestra.",
          "Revisar lo que volvió y devolver el dinero siempre lo hace una persona. Si tu política deja que ella elija y no dijo qué prefiere, el aviso de aprobación se lo pregunta y, al revisar, anotas si eligió saldo a favor o su dinero: gestorIA no elige por ella.",
        ],
        needs: "settings",
        screen: "politica",
      },
      {
        id: "garantia",
        q: "¿Cómo pongo la garantía?",
        a: [
          "La de la tienda se pone una sola vez en Configuración, en «Cambios y devoluciones», en «Garantía», con «Editar»: Sin garantía, 7 días, 30 días, 3 meses, 6 meses, 1 año u «Otro» (un número en días, meses o años). Con «Qué cubre» (opcional) escribes lo que cubre, como «Fallas de fábrica»: tu clienta y Sofi lo leen con tus palabras. Si le llegó fallado, eliges qué le ofreces: cambiárselo o devolverle su dinero (elige ella), solo cambiárselo, o que lo revise una persona de tu equipo. Vale para todos tus productos, aunque no aceptes cambios ni devoluciones.",
          "Un producto puede tener otra: en su ficha, en «Datos», la línea «Garantía» dice la de la tienda. Tócala para elegir «Otra para este producto» (con su plazo y lo que cubre) o «Sin garantía». Cambiarla queda en «Quién cambió qué».",
          "La garantía que vale para un producto es la suya o, si dice «La de la tienda», la de la tienda: una sola cuenta. Sofi la dice tal cual y nunca promete otra cosa; en tu vitrina sale «Garantía: 18 meses». Mientras no elijas la garantía de la tienda, nada se afirma: la vitrina no muestra la línea, Sofi dice que lo consulta contigo y el pedido no copia ninguna. Cada pedido guarda la garantía con que se vendió: si la cambias después, no cambia lo ya vendido, y un reclamo por falla se revisa con ella.",
        ],
        needs: "settings",
        screen: "politica",
      },
      {
        id: "sofi-despues-de-la-venta",
        q: "¿Dónde elijo los mensajes de después de la venta?",
        a: [
          "En el menú, en Tus agentes, en Argos, pestaña «Reglas», en «Qué le encarga a Sofi después de una venta». Con «Cambiar» enciendes o apagas cada uno: agradecer y preguntar si llegó bien (al día siguiente de la entrega), avisar que volvió lo que alguien pidió agotado, recordar el pago a quien no pagó e invitar a volver a quien dejó de comprar. Cada mensaje sale una vez, con un texto fijo.",
          "Recordar el pago es la campaña «Carrito sin pagar», e invitar a volver son «Recuperar en riesgo» y «Despertar a las dormidas»: su línea dice cómo sale la campaña (sale sola, te pide permiso o en pausa), lo mismo que «Cómo sale cada campaña». Apagarlos las pausa; encenderlos pone a salir sola la que estaba en pausa, y la que te pide permiso lo sigue pidiendo. Si Sofi está en pausa, ninguno sale, y la tarjeta lo dice.",
        ],
        needs: "settings",
        screen: "argos",
      },
      {
        id: "horario-de-atencion",
        q: "¿Dónde pongo el horario de atención?",
        a: [
          "En Configuración, en Datos de la tienda, en «Contacto»: enciende «Horario de atención» y elige los días y las horas. Sofi lo usa para decir cuándo responde una persona, y «Lo que sabe» lo muestra.",
          "Qué hace Sofi fuera de ese horario (sigue vendiendo o espera a una persona) se elige en Tus agentes, en Sofi, «Cuándo te deja un mensaje». No es el horario en que Sofi le escribe primero a una clienta: ese está en Argos, en «Reglas», «Horario para escribir primero».",
        ],
        needs: "settings",
        screen: "datos",
      },
      {
        id: "sofi-cambios",
        q: "¿Sofi hace los cambios y devoluciones sola?",
        a: [
          "Sofi informa tu política y deja cada cambio o devolución armado según ella, como un tema para tu equipo, sin dejar de contestar lo demás. Un reclamo también te llega así.",
          "En el menú, en Tus agentes, en Sofi, «Cuándo te deja un mensaje», el bloque «Lo revisa una persona y Sofi sigue atendiendo» dice quién aprueba los cambios dentro de tu política. Viene «Una persona»: alguien del equipo aprueba cada cambio. Con «Cambiar» eliges «Sofi»: aprueba sola lo que está dentro de tu política, es un cambio con stock y cuesta lo mismo, y su pedido del cambio sale en ese momento; solo te pasa lo demás.",
        ],
        needs: "settings",
        screen: "sofi",
      },
      {
        id: "lo-que-aprende",
        q: "¿Qué aprende gestorIA de los cambios y devoluciones?",
        a: [
          "Cuenta por qué vuelve cada producto. En Reportes, «Cambios y devoluciones» dice, de lo que entregaste en el periodo, cuánto pidió cambio o devolución hasta hoy (por eso nunca pasa de 100 %) y, en «Lo que vuelve, por producto», cada uno con sus motivos. No cuenta lo de prueba ni lo que no se hizo.",
          "Si un producto vuelve seguido porque le queda chico o grande (al menos 3 veces en 60 días, y un tercio de lo entregado), te lo propone en Tus agentes, en Sofi, «Lo que aprendió». Con «Que Sofi lo diga», Sofi lo dice al ofrecerlo con una frase fija que ves ahí mismo; con «Quitar», no lo dice. Nada se agrega solo. Lo que apruebas queda en «Lo que sabe», en «Tus productos», con «Dejar de decirlo».",
        ],
        needs: "settings",
        screen: "sofi",
      },
      {
        id: "pasos-del-pedido",
        q: "¿Qué quiere decir cada paso del pedido?",
        a: [
          "«Por pagar»: espera su pago (uno que se paga al recibir, también, hasta su día). «Pago por confirmar»: llegó una captura y alguien tiene que revisarla. «Pagado»: no debe nada, con todo confirmado, y su día todavía no llega. «Preparando»: su día llegó (o no tiene día) y falta dárselo a quien lo lleva. «Por salir»: ya se lo dieron al repartidor, o está listo para la agencia o para que lo recojan. Después, «En camino» y «Entregado».",
          "«No se entregó» se ve hasta el nuevo día de entrega; ese día vuelve a «Preparando». Lo que falta cobrar se dice aparte: un pedido con algo por cobrar (al recibir, o el resto de un pago en partes) nunca dice «Pagado»; antes de su día dice «Por pagar».",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "gestoria-sola",
        q: "¿Qué hace gestorIA sola con los pedidos?",
        a: [
          "El día de la entrega, desde las 8 a. m., pasa a «Preparando» lo que sale ese día y, si va en tu reparto y no tiene repartidor, le pone al de siempre: el único que tienes o el que más llevó a esa zona. Si no encuentra a nadie, te lo deja en «Te toca».",
          "Si un pedido por pagar no se paga antes de que venza lo separado (24 horas, salvo que la tienda elija otras), libera lo separado y lo anula sola, con su motivo; no lo hace si espera que alguien confirme su captura. Sofi le recuerda el link a la clienta una vez, 3 horas antes de que venza.",
          "Si una captura espera 30 minutos sin que nadie la revise, se lo recuerda a quien confirma pagos con un aviso al celular y «Te toca» la destaca. Nunca la confirma ni anula el pedido sola.",
          "Todo queda en «El seguimiento» de la página del pedido, con quién lo hizo: gestorIA, Sofi, la pasarela o la persona. Los avisos a la clienta quedan escritos ahí y todavía no se envían.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "separado",
        q: "¿El producto queda separado mientras la clienta paga?",
        a: [
          "Sí: un pedido por pagar le separa lo que lleva las horas que eligió la tienda, 24 de entrada (o hasta que vence el precio acordado, si es antes). Mientras tanto no se le vende a otra clienta, ni desde Pedidos ni por Sofi, y el stock del Catálogo no cambia: baja recién al confirmar el pago.",
          "Si vence sin pago, lo separado vuelve a venderse y el pedido se anula solo. Si su captura «No coincide», tiene al menos 24 horas más para mandar otra. Uno que se paga al recibir separa lo suyo desde que se anota hasta que sale, y su stock baja al salir.",
          "Cambiar el pedido no alarga lo separado: sigue la hora de cuando se anotó. Y si la talla o el color nuevo no está libre, no se cambia: el pedido sigue como estaba.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "lista-pedidos",
        q: "¿Cómo encuentro un pedido?",
        a: [
          "En Pedidos, la lista por etapa: «Abiertos», «Por cobrar», «Por preparar», «En camino», «Entregados», «Anulados», «Cambios y devoluciones» y «Todos», cada una con cuántos tiene. Con «Buscar en pedidos» lo encuentras por su número, el nombre o el teléfono.",
          "Los filtros «Día», «Repartidor», «Cobro», «Canal» y «Origen» dicen cuántos verías con cada opción, y lo que eliges queda en la dirección: «Volver a Pedidos», desde un pedido, te devuelve a la lista como estaba. Cada fila dice su etapa, lo que cobra (pagado, al recibir o lo que falta) y cómo sale.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "te-toca-pedidos",
        q: "¿Qué es «Te toca» en Pedidos?",
        a: [
          "En el encabezado de Pedidos, «Te toca» con cuántas cosas te esperan (en el celular, bajo el título). Abre las tarjetas de lo que necesita a una persona; cada una abre el pedido con lo que toca y, al cerrarlo, vuelves a «Te toca» para seguir con la siguiente.",
          "En la lista, el botón de la columna «Te toca» abre lo mismo. Tocar la fila abre la página del pedido.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "pagina-pedido",
        q: "¿Dónde veo todo lo que pasó con un pedido?",
        a: [
          "En su página: toca el pedido en la lista, o «Ver la página del pedido» desde su cajón. Arriba dice qué pasa ahora: lo que te toca, con su botón, o que sigue solo. Debajo, los pasos a lo ancho, con quién hizo cada uno y cuándo, y quién moverá el que falta.",
          "A la izquierda, «El carrito», «El saldo y los pagos» y «La entrega»; a la derecha, «El seguimiento»: cada cosa que pasó con quién la hizo (gestorIA, Sofi, la pasarela o la persona), lo que escribió la clienta en el chat, la captura, cada aviso a la clienta y «Lo que falta». Las correcciones a mano están en el menú ⋯ del encabezado.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "cajon-pedido",
        q: "¿Dónde confirmo lo que toca con un pedido?",
        a: [
          "En su cajón, que abren los botones de Inicio, de Pedidos, de la página del pedido y de Despachos: a la izquierda el pedido y a la derecha lo que toca, con su imagen grande (la captura del pago, lo que va en el paquete). En el celular, primero lo que toca y los botones abajo. Ningún botón cambia algo sin que lo confirmes ahí.",
          "Al confirmar un pago, cambiar el pedido o pasarlo a otro día, «Que Sofi le avise» viene marcada y muestra el texto del aviso; si la desmarcas, a la clienta no le llega nada. Mientras WhatsApp no esté conectado, el aviso queda escrito en el pedido, sin enviar.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "empacar",
        q: "¿Cómo marco que ya empaqué un pedido?",
        a: [
          "Con «Empacar», en «Te toca» o en el pedido: el cajón muestra lo que va en el paquete, con la foto de cada producto. «Listo: se lo di a» y el nombre del repartidor (o listo para la agencia, o para que lo recoja) lo pasa a «Por salir».",
          "El aviso trae «Deshacer», por si te adelantaste: vuelve a «Preparando».",
        ],
        needs: "deliveries",
        screen: "pedidos",
      },
      {
        id: "anotar-pedido",
        q: "¿Cómo anoto una venta que me llegó por otro lado?",
        a: [
          "En Pedidos, «Anotar un pedido»: el cliente, los productos, cómo se entrega y cómo paga. Se arma con los mismos precios y límites que usa Sofi, y ves el total antes de guardarlo.",
          "Si paga al recibir y algo de tu regla no se cumple (la zona, el monto o que sea su primera compra), lo ves al elegir el medio de pago: puedes seguir igual y queda en su historia. Por agencia no se ofrece pagar al recibir. En efectivo, «¿Con cuánto paga? (opcional)» deja el vuelto listo para quien lo entrega.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
    ],
  },
  {
    id: "cobrar",
    title: "Cobrar",
    faqs: [
      {
        id: "pago-en-la-puerta",
        q: "¿Cómo se cobra un pedido que paga al recibir?",
        a: [
          "En el pedido, «En la puerta» dice lo que cobra quien lo lleva y, si la clienta dijo con cuánto paga en efectivo, el vuelto que lleva («Lleva vuelto de»). Si lo dice después, «Anotar con cuánto paga». Si tu regla pide adelantar el envío, la mitad o un porcentaje, eso lo paga antes con su link o su captura y sale cuando entra. Por agencia no hay pago al recibir y no se marca «Enviado» sin el total pagado.",
          "El día de la entrega, desde las 8 a. m., Sofi le recuerda el monto y, si tu link está conectado, le ofrece pagar ya (sin enviar mientras WhatsApp no esté conectado: queda escrito en el pedido). Si paga antes, el pedido dice «Era al recibir y pagó antes en línea.» y ya no se cobra en la puerta.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "perdonar-cargo",
        q: "¿Cómo dejo de cobrar el viaje que no se entregó?",
        a: [
          "En el pedido, en «El saldo y los pagos», junto a «El viaje que no se entregó», «Perdonar el cargo»: escribe por qué (siempre) y confírmalo. Lo hace quien confirma pagos.",
          "Deja de cobrarse, pero no se borra: el cargo queda en el pedido, tachado, con quién lo perdonó, cuándo y por qué, y su historia lo dice. Si ya lo había pagado, lo pagado de más queda a su favor en el saldo.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
      {
        id: "pago-por-confirmar",
        q: "¿Por qué un pedido dice «Pago por confirmar»?",
        a: [
          "Porque llegó la captura de un pago y falta que alguien la revise. Ábrelo con «Ver y confirmar», en «Te toca» o en la lista de Pedidos: la captura grande junto a lo que pide el pedido. Mira tu app y escribe en «¿Cuánto llegó?» lo que entró.",
          "Se confirma lo que llegó. Si no alcanza para el pedido, lo que falta queda en el saldo y Sofi deja el aviso para cobrárselo a la clienta, con su link o por el mismo medio (sin enviar mientras WhatsApp no esté conectado); si el pedido se paga al recibir, se cobra al entregar. Si no entró, «No coincide» con su motivo: el pedido vuelve a «Por pagar» y el motivo queda escrito en el pedido.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
      {
        id: "captura-se-ve-distinto",
        q: "¿Qué quiere decir «En la captura se ve distinto»?",
        a: [
          "Al anotar una captura con su imagen, gestorIA la lee y te avisa si algo no cuadra con lo anotado: el monto, que vaya al titular de tu medio de pago, la fecha, o que no parezca un pago hecho. Si no se ve nada distinto, también lo dice.",
          "Es un aviso, no una confirmación: gestorIA no mira la cuenta de la tienda, y una captura se puede falsificar. El pago se confirma solo cuando está en la cuenta. Si se lee mal o no se puede leer, dice «No se pudo revisar la captura: mírala tú».",
          "Si la misma imagen o el mismo número de operación ya se anotaron en otro pedido, también se avisa, con el número de ese pedido, y confirmarla pide un segundo sí: «Sí llegó, confirmar de nuevo», solo si el pago está en tu cuenta.",
          "Una captura en PDF no se lee: dice «No se pudo revisar la captura: mírala tú».",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
      {
        id: "anular-pagado",
        q: "Anulé un pedido que ya estaba pagado, ¿qué pasa con el dinero?",
        a: [
          "Al tocar «Anular el pedido», el cajón dice cuánto pagó y cuánto falta devolver. Si ya se lo devolviste, elige «Ya se lo devolví» y con qué (Yape, Plin, transferencia o la pasarela, desde su panel): queda anotado. Si no, «Se lo devuelvo después»: queda en «Te toca» con «Anotar la devolución» hasta que lo anotes. gestorIA no mueve el dinero: lo devuelves tú.",
          "Si era al recibir con adelanto y no lo quiso o no pagó, tu regla del adelanto (Configuración, Cobros) dice cuánto te quedas; esta vez puedes «Devolverle todo esta vez». Con «Que Sofi le avise», a la clienta le queda el aviso con lo devuelto. Reportes resta lo devuelto de lo cobrado.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
      {
        id: "pago-de-mas",
        q: "La clienta pagó dos veces o de más, ¿qué hago?",
        a: [
          "El pago se confirma igual (el dinero llegó) y lo que sobra sale en «Te toca» con «Anotar la devolución». Devuélveselo desde tu app y anótalo ahí, con el medio. gestorIA nunca lo deja como saldo a favor de la clienta sin que tú lo decidas.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
      {
        id: "factura-pedido",
        q: "La clienta pide factura, ¿cómo se la doy?",
        a: [
          "En Integraciones, abre «Boletas y facturas» y enciende «Facturas». Necesita tu RUC y un régimen que permita dar factura. En Nuevo RUS el control queda apagado.",
          "En el pedido, en el menú ⋯, «Pide factura»: su RUC (se revisa al escribirlo), la razón social, la dirección fiscal y el correo. Si ya pidió factura antes en tu tienda, lo que dejes vacío se llena con eso. Pagado, el pedido sale en «Te toca» como «Falta facturar»: copia sus datos, factura en tu sistema y toca «Subir factura (PDF)», o «Ya facturé, sin PDF». Antes de facturar puedes «Corregir la factura» o «Volver a boleta».",
          "Si subes el PDF, la clienta lo encuentra en el enlace de su pedido con «Ver mi factura (PDF)».",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "corregir-lo-anotado",
        q: "¿Cómo corrijo el monto que anoté mal?",
        a: [
          "En el pago por confirmar, «Corregir lo anotado»: cambia el monto o el número de operación y «Guardar». El pago sigue por confirmar, a la clienta no le llega ningún aviso y en la historia del pedido queda lo de antes.",
          "Lo corrige quien confirma pagos. Un pago ya confirmado no se corrige: se deshace la confirmación primero.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
      {
        id: "anotar-captura",
        q: "El cliente me mandó la captura, ¿dónde la anoto?",
        a: [
          "En el pedido, en el menú ⋯, «Anotar una captura»: el monto que se ve, el número de operación y la imagen o el PDF, si lo tienes. Queda por confirmar hasta que alguien revise la cuenta de la tienda.",
          "La clienta también puede subirla en la página de su pedido: llega al mismo sitio, por confirmar. Un pago así solo lo confirma una persona.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "link-de-pago",
        q: "¿Cómo le mando un link de pago?",
        a: [
          "En el pedido por pagar, en el menú ⋯, «Copiar enlace del pedido»: es la página de su pedido en tu vitrina, donde paga en línea con tu pasarela. Pégalo en la conversación. Cuando paga, el pedido pasa a pagado solo.",
          "Si no aparece el botón, falta conectar Mercado Pago en Configuración, en Integraciones, o venció el precio acordado.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "cobrar-al-recibir",
        q: "¿Cómo anoto lo que cobré al entregar?",
        a: [
          "En Despachos, «Cobrar y entregar» (en el pedido, en el menú ⋯, también «Cobrar y entregar»): con qué te pagaron (efectivo o el POS de la tienda, pidiendo primero la foto del voucher; si no puedes tomarla, puedes entregar igual y queda marcado «Sin foto del voucher» para revisarlo en Caja) y cuánto. Si pagó una parte con cada medio, «Agregar otro medio».",
          "En efectivo, «Recibí (opcional)» viene lleno con lo que dijo que paga: lo cobrado es lo que faltaba y el vuelto queda en su historia.",
          "Sin pago confirmado no se entrega: lo cobrado tiene que ser todo lo que falta, sin el vuelto. Si pagó con una billetera al número de la tienda, anota su captura en el pedido; si ya la mandó, al entregar ves la captura y «Ver y confirmar» en el mismo cajón. Lo cobrado queda a nombre de quien llevó el pedido y, el efectivo, por recibir en Caja.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "deshacer-pago",
        q: "Confirmé un pago por error, ¿cómo lo deshago?",
        a: [
          "En el pedido, en «El saldo y los pagos», «Deshacer» en ese pago: el cajón muestra su captura y pide el motivo. El pago vuelve a «Por confirmar» y el motivo queda escrito en el pedido. Si era lo único que había pagado y el pedido todavía no sale, el pedido vuelve a esperar su pago y lo que salió del stock vuelve.",
          "Se deshace la confirmación de una captura. Lo que llegó por el link o se cobró en la puerta no se deshace, ni el pago de un pedido entregado.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
    ],
  },
  {
    id: "corregir",
    title: "Corregir",
    faqs: [
      {
        id: "corregir-pedido",
        q: "¿Cómo corrijo un pedido que ya anoté?",
        a: [
          "En el pedido, en el menú ⋯, «Cambiar el pedido»: la talla, el color, la cantidad, otro producto, la entrega, la dirección o el día, y «Guardar cambios». Es el mismo pedido, con su número y sus pagos: antes de guardar ves el total nuevo y lo que falta cobrar, y lo que cambió queda en su historia. Lo que ya salió del stock se mueve solo.",
          "Se cambia mientras no sale. Si la talla nueva no tiene stock, se guarda igual y no sale hasta que entre. Si sobra de lo que pagó, queda anotado para ver si se devuelve.",
          "Si ya no va, en el menú ⋯, «Anular…»: escribe el motivo y «Anular el pedido». Un pedido pagado lo anula solo quien puede confirmar pagos, y la devolución del dinero se hace fuera de gestorIA. Un pedido entregado ya no se anula: si la clienta quiere otra talla o devolverlo, en su menú ⋯, «Pedir un cambio o devolución».",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "cambio-devolucion",
        q: "¿Cómo hago un cambio o una devolución de un pedido entregado?",
        a: [
          "En el pedido entregado, en el menú ⋯, «Pedir un cambio o devolución»: lo que vuelve y por qué, lo que se lleva (otra talla u otro producto) y cómo vuelve (lo recoge el repartidor, lo trae a la tienda o lo manda por una empresa de envíos). Antes de pedirlo ves qué dice tu política, con sus números, y lo que Sofi le diría. «Pedir el cambio» o «Pedir la devolución» lo deja por aprobar; el entregado no cambia su total ni su pago.",
          "Para aprobarlo, «Aprobar el cambio» o «Aprobar la devolución», con el día del recojo: sale un pedido nuevo, enlazado al entregado, y en un cambio el repartidor lleva lo nuevo y recoge lo otro en el mismo viaje. Si está fuera de tu política, «Decidir»: «Sí, esta vez» o «No», siempre con el motivo escrito.",
          "Cuando llega lo que trae a la tienda o por agencia, «Ya llegó» (el recojo lo marca el viaje). Después, revisa cada cosa: «Se puede vender» vuelve a tu stock; «Dañado» y «Garantía con el proveedor» entran y salen en el mismo paso, con su motivo, y no se venden. «Guardar la revisión».",
          "Si vuelve dinero: con Yape, Plin o efectivo, devuélvelo desde tu app y toca «Ya lo devolví»; si pagó por el enlace de pago, «Aprobar la devolución» lo devuelve la pasarela. Si no se sabe si salió, queda en duda: míralo en tu panel y toca «Ya salió», o vuelve a pedirla. Si tu política deja saldo a favor, queda en su ficha y se descuenta solo de su próxima compra.",
          "Cada paso deja un aviso para la clienta con «Que Sofi le avise», marcada y con el texto a la vista: desmárcala si no quieres que le quede. Lo que te toca de cada caso está en «Te toca» de Inicio y de Pedidos, y en la vista «Cambios y devoluciones».",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "anotar-devolucion",
        q: "Le devolví dinero a una clienta, ¿cómo lo anoto?",
        a: [
          "Si pagó de más (por ejemplo, un pago doble), el pedido dice cuánto sobra. Devuélvelo desde tu app y, en el pedido, «Anotar la devolución» con cuánto y con qué medio: queda con tu nombre. gestorIA no mueve ese dinero. Lo de un cambio o una devolución se devuelve en su caso, con «Ya lo devolví».",
          "Lo devuelto deja de contar como vendido en Reportes, y un pedido con dinero devuelto ya no se anula. Lo que la pasarela está devolviendo no cuenta como devuelto hasta que sale, ni como algo que falta devolver.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
      {
        id: "reclamo-tema",
        q: "Sofi me pasó un reclamo, ¿qué hago?",
        a: [
          "Un reclamo que Sofi anota (vino algo mal, no le llegó, la atendieron mal) aparece en «Te toca» con su motivo. Ábrelo: ves lo que dijo, la conversación y su pedido. La conversación sigue con Sofi, y lo que la clienta vuelva a preguntar se suma al reclamo.",
          "Cuando lo resuelvas, «Cerrar el reclamo» con lo que se resolvió: queda con tu nombre. Sofi no cierra reclamos.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
      {
        id: "precio-vencido",
        q: "Dice que el precio acordado venció, ¿qué hago?",
        a: [
          "Un precio negociado vale 24 horas. Si el cliente sigue de acuerdo, en el pedido, «Cambiar» con el precio que acuerden y «Guardar cambios»: vale otras 24 horas.",
        ],
        needs: "sales.handle",
        screen: "pedidos",
      },
    ],
  },
  {
    id: "entregar",
    title: "Entregar",
    faqs: [
      {
        id: "despachos",
        q: "¿Dónde veo qué sale cada día y quién lo lleva?",
        a: [
          "En Despachos: arriba la semana, con cuántas entregas tiene cada día. Desliza de lado, usa las flechas o «Hoy», o toca el día. Cada día va «Por franja», para empacar, o «Por repartidor», para entregar y cerrar; en la computadora también ves «La semana» entera.",
          "En «En la calle» ves el último punto que el repartidor compartió mientras llevaba pedidos de tu tienda. En un equipo antiguo puedes elegir al repartidor en el mapa sencillo o en la lista para ver sus paradas. La lista indica si pausó, perdió señal o no comparte. Puede entregar en cualquiera de esos casos.",
          "Cada entrega dice su etapa, con el mismo nombre que en Pedidos, y aparte su cobro. Hoy trae también lo atrasado y lo que no tiene día; lo que espera su pago sale en su día, para verlo venir.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "despachos-filtros",
        q: "¿Cómo veo solo una etapa, un repartidor o una zona?",
        a: [
          "Arriba del día, la tira de etapas dice cuántas hay en cada una: toca una para ver solo esas y tócala otra vez para quitarla. Repartidor, Cobro y Zona filtran igual que en Pedidos, cada opción con su número, y valen también en la semana.",
          "Al elegir un repartidor aparece «La ruta de» ese repartidor: sus paradas del día en orden, con lo que cobra en cada puerta, el vuelto que lleva a cada una y con cuánto sencillo sale.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "despachos-tarjeta",
        q: "¿Qué hace el botón de cada entrega?",
        a: [
          "Cada entrega es una tarjeta: arriba el pedido, abajo lo que toca. Si te toca algo, tiene su botón («Empacar», «Ver y confirmar», «Elegir cómo sale», «Pasar a otro día»); si no, dice qué sigue solo y quién lo hace.",
          "Tocar la tarjeta o su botón abre el cajón del pedido, donde se confirma: ningún botón cambia algo solo. En la computadora, en «El día», el cajón se abre al lado; en la semana, encima.",
          "Si la clienta paga en efectivo y dijo con cuánto, la tarjeta dice «Lleva vuelto de» y cuánto. Lo que no quiso o no pagó dice «Vuelve a la tienda» con el viaje que va a su saldo, y cuando Caja lo recibe, «De vuelta en la tienda».",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "despachos-recojos",
        q: "¿Cómo veo los cambios y las devoluciones que hay que recoger?",
        a: [
          "Un cambio o una devolución aprobados son una parada más del día, en el orden de su repartidor: la devolución dice «Por recoger» y lo que se recoge; el cambio, «Lleva una y recoge otra». Tócala para ver qué se recoge, por qué, lo que hace en la puerta y lo que lleva.",
          "Para cambiar el día del recojo, arrástrala a otro día o usa «Pasar a…» en su cajón: se mueve el recojo, no la entrega que ya se hizo.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "salio-entregado",
        q: "¿Cómo marco que un pedido salió o llegó?",
        a: [
          "Toca la entrega y, en el cajón, en ⋯: «Salió» lo pasa a «En camino» y «Marcar entregado» lo cierra cuando llega. Si lo recogen en la tienda, va directo a entregado.",
          "Si nadie marcó «Salió», al marcar entregado quedan las dos, con la misma hora.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "repartidor",
        q: "¿Cómo digo quién lleva un pedido?",
        a: [
          "Casi nunca hace falta: el día de la entrega, a las 8 a. m., gestorIA le da cada pedido al repartidor de siempre en esa zona, sin pasar del cupo de cada uno ni dárselo a quien no viene. Si no hay nadie, queda en «Te toca» con «Elegir cómo sale».",
          "Para cambiarlo, en el cajón del pedido, en ⋯, «Cambiar repartidor»: una persona del equipo o, con «Otro: escribe el nombre», alguien de fuera, que queda para la próxima vez. Lo que se cobre en la puerta queda a nombre de quien lo lleva.",
          "En «Por repartidor», bajo las entregas de cada uno, ves lo que cobra en la puerta y, si ves Caja, lo que ya cobró en efectivo y «Recibí» para recibirle la plata: es lo mismo que en Caja, con la misma cifra y, si no cuadra, la diferencia con su motivo.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "agencia",
        q: "¿Cómo anoto un envío por agencia?",
        a: [
          "Al marcar «Salió», elige la agencia (Shalom, Olva Courier, Marvisur u «Otra: escribe cuál») y, si ya lo tienes, su número de envío. El número lo puedes anotar después, en el ⋯ del cajón, «Agencia y N.º de envío».",
          "Se cierra como entregado cuando lo recoge. Con el número, cualquiera lo sigue en la página de la agencia.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "avisar",
        q: "¿Cómo le aviso a la clienta que su pedido sale?",
        a: [
          "En el cajón del pedido, en ⋯, «Avisarle desde tu WhatsApp»: ves el mensaje escrito, con cuándo sale, quién lo lleva y lo que paga al recibir, y lo puedes cambiar. «Abrir WhatsApp con el aviso» abre el WhatsApp de tu celular con ese texto: lo envías tú.",
          "En la historia del pedido queda «enviado por usted»: gestorIA no sabe si le llegó.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "no-se-entrego",
        q: "¿Qué hago si un pedido volvió sin entregar?",
        a: [
          "En el cajón del pedido en camino, en ⋯, «No se entregó»: elige qué pasó, «No estaba», «No quiso recibirlo» o «No pagó en la puerta». Antes de confirmar ves lo que pasa con el pedido y con el viaje; nada se anula y lo pagado sigue pagado.",
          "Si no estaba, eliges por qué, cuándo va, en qué franja y quién lo lleva: el pedido dice «No se entregó» hasta ese día y, ese día, vuelve a «Preparando». Si no lo quiso o no pagó, vuelve a la tienda con quien lo llevaba (puedes anotar lo que dijo): dice «Vuelve a la tienda» y, cuando Caja lo recibe, «De vuelta en la tienda». Si lo quiere otro día, «Pasar a…»; si no, se anula.",
          "Con «Que Sofi le avise», ves el texto antes de confirmar: le dice cuándo va o le pregunta si lo quiere otro día. Si tu regla dice que el viaje lo paga la clienta, queda como un cargo en su saldo, y el aviso lo dice.",
          "Hasta que vuelva a salir, aparece primero en Despachos, en «No se entregó», con su motivo y lo que hay que cobrar.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "pasar-a",
        q: "¿Cómo paso un pedido a otro día?",
        a: [
          "Mantén la entrega medio segundo y suéltala en otro día de la tira, en otra franja o en otro repartidor; con el mouse, arrástrala. Soltarla no mueve nada: se abre su cajón con «Pasar a…» ya lleno y ahí lo confirmas.",
          "Sin arrastrar: toca la entrega y, en ⋯, «Pasar a…». Con el teclado: sobre la entrega, Alt + Intro la levanta, las flechas eligen dónde e Intro la suelta; Escape la deja donde estaba.",
          "«Que Sofi le avise» viene marcada, con el texto a la vista; si no la marcas, a la clienta no le llega nada. Se puede mientras no sale, y no se anula nada.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "feriado",
        q: "¿Cómo marco un feriado?",
        a: [
          "En Configuración › Entregas, en «Feriados»: el día y su nombre. Ese día la tienda no reparte: Sofi no lo ofrece y gestorIA no le asigna repartidor. En Despachos el día dice «Feriado».",
          "Lo que ya salía ese día queda en «Te toca» con «Pasar a otro día», con el primer día que repartes ya propuesto. Nada se mueve solo.",
        ],
        needs: "settings",
        screen: "entregas",
      },
      {
        id: "franja-llena",
        q: "¿Qué pasa si una franja se llena?",
        a: [
          "En Configuración › Equipo y repartidores, cada repartidor puede tener su cupo: cuántas entregas lleva como mucho en una franja. Cuando todos los que salen ese día tienen su cupo, la franja dice «Llena». Sin cupo, no hay aviso.",
          "Avisa, no prohíbe: al pasarle una más, «Pasar a…» te dice cuántas lleva cada uno. gestorIA no le asigna sola a quien ya tiene su cupo.",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "no-viene",
        q: "¿Qué hago si un repartidor no viene?",
        a: [
          "En Despachos, «Por repartidor», en el ⋯ de su nombre: «no viene hoy» (también en el ⋯ del cajón de una de sus entregas). gestorIA reparte sus entregas de hoy: a otro con lugar lo que cabe y lo demás al día siguiente que repartes, en la misma franja, nunca a un feriado.",
          "Revísalo y toca «Hacerlo así»: antes no se mueve nada. «Que Sofi le avise» viene marcada para las que cambian de día. Si al final vino, en el mismo ⋯, «Sí vino».",
        ],
        needs: "deliveries",
        screen: "despachos",
      },
      {
        id: "pagado-sin-stock",
        q: "Está pagado, pero dice que no alcanzaba el stock",
        a: [
          "El pago se confirma igual, pero el pedido no sale hasta que entre lo que falta. Anota la compra en el Catálogo: en el producto, «Movimiento» (o en la pestaña «Inventario»), «Compra», con lo que llegó de cada talla.",
        ],
        needs: "settings",
        screen: "catalogo",
      },
    ],
  },
  {
    id: "clientas",
    title: "Clientas",
    faqs: [
      {
        id: "lo-que-sabe-argos",
        q: "¿De dónde saca Argos lo que sabe de una clienta?",
        a: [
          "En la ficha de cada clienta, «Lo que Argos sabe de ella»: su talla (o como se llame la medida en tu catálogo), su distrito, su cumpleaños, por dónde prefiere escribir, su Instagram y lo que le gusta. Nadie tiene que llenarlo: Argos lo anota solo, de sus compras y de lo que ella escribió en el chat.",
          "Cada dato dice de dónde salió y cuándo: sus compras, la dirección de una entrega o lo que ella dijo, con sus palabras tal cual. Lo que ella no dijo, Argos no lo supone. Lo que no tiene claro, como dos tallas que compra por igual, lo usa igual y lo marca «Por confirmar»: no frena ninguna venta.",
          "Lee cada conversación cuando ella deja de escribir un rato, nunca a media conversación, y no lee las de prueba. Tampoco junta fichas por el teléfono: si dos fichas son la misma clienta, lo decide una persona.",
        ],
        needs: "sales.handle",
        screen: "clientes",
      },
      {
        id: "corregir-dato",
        q: "¿Cómo corrijo un dato de una clienta?",
        a: [
          "En su ficha, en «Lo que Argos sabe de ella», «Corregir» junto al dato. Lo que pones queda «Lo puso la tienda», con tu nombre, y Argos ya no lo cambia aunque ella diga otra cosa después.",
          "Nada se borra: cada dato guarda su historial, con lo que anotó Argos antes y lo que corrigió la tienda. Si un dato está «Por confirmar», al corregirlo eliges el que es.",
        ],
        needs: "sales.handle",
        screen: "clientes",
      },
      {
        id: "grupo-de-una-clienta",
        q: "¿Qué es el grupo de una clienta?",
        a: [
          "En su ficha, «Lo que Argos calcula», «Su grupo» dice dónde está ella según sus compras, con el porqué debajo: «VIP», «Frecuente», «Nueva», «En riesgo», «Dormida», «Perdida» o «Sin compras». En la lista de Clientes va junto a su nombre.",
          "Son cuentas fijas, las mismas para todas, que Argos rehace cada noche: VIP, 5 compras o más en el último año y la última hace 90 días o menos; en riesgo, ya pasó vez y media lo que suele tardar entre compra y compra (o 45 días) sin volver; dormida, de 91 días a un año sin comprar; perdida, más de un año. Con una sola compra reciente es nueva; con dos o más y al día, frecuente.",
          "Lo que gastó cuenta sus compras menos lo que volvió en un cambio. Lo de «Probar a Sofi» y lo anulado no cuentan. Si casi siempre compra con rebaja o con promoción, también lo dice.",
        ],
        needs: "sales.handle",
        screen: "clientes",
      },
      {
        id: "guardar-grupo",
        q: "¿Cómo guardo un grupo de clientas?",
        a: [
          "En Clientes, elige los filtros (su grupo, su talla, lo que compra, su distrito o si acepta promociones) y toca «Guardar como grupo»: le pones un nombre y queda en «Tus grupos». Para volver a ver a todas, «Todas».",
          "El grupo guarda los filtros, no las clientas: cada vez que lo abres trae a las que cumplen hoy, porque Argos lo pone al día solo. Quitar un grupo no cambia a ninguna clienta.",
        ],
        needs: "sales.handle",
        screen: "clientes",
      },
      {
        id: "no-quiere-promociones",
        q: "¿Qué pasa si una clienta dice que no quiere promociones?",
        a: [
          "En su ficha, «Cuándo se le puede escribir» dice lo último que ella contestó sobre las «Promociones»: «Acepta», «Pidió que no le escriban» o «Sin permiso todavía». Sofi se lo pregunta en su primera compra y anota lo que ella responde, con sus palabras.",
          "Si en el chat pide que no le escriban más, Sofi lo anota en ese momento y desde entonces no se le escriben promociones: Argos no le encarga ninguna campaña, y la que estaba en curso se cierra. Lo de sus pedidos, como el pago y la entrega, sigue igual.",
          "A quien todavía no aceptó tampoco se le escribe ninguna promoción; solo el recordatorio de su carrito sin pagar, que es un aviso de su pedido. Nadie del equipo puede decir por ella que sí: solo cambia si ella lo vuelve a escribir.",
        ],
        needs: "sales.handle",
        screen: "clientes",
      },
    ],
  },
  {
    id: "catalogo",
    title: "Catálogo",
    faqs: [
      {
        id: "agregar-producto",
        q: "¿Cómo subo un producto con tallas y stock?",
        a: [
          "En Catálogo, «Nuevo producto»: es una sola página, con fotos o sin ellas. Arriba, las fotos: «Tomar foto» o «Galería»; si no las tienes ahora, sigue con el nombre, el precio y el stock («o complétalo a mano») y créalo igual. La IA mira y llena lo que ve; tú pones el precio, los colores y las tallas («35 a 42») y, en la cuadrícula, el stock de cada color y talla, con «Poner el mismo en todas». Al final, «Crear producto».",
          "Después, en la ficha, cada color es un chip y la cuadrícula de «Variantes» sigue ahí para cambiar el stock. Cambiarlo ahí queda en el kardex como «Cambio manual».",
        ],
        needs: "settings",
        screen: "catalogo",
      },
      {
        id: "agregar-desde-fotos",
        q: "¿Cómo agrego un producto desde sus fotos?",
        a: [
          "En Catálogo, «Nuevo producto»: suelta o elige hasta 12 fotos del producto (de frente, de lado, el detalle, puesto), o en el celular toca «Tomar foto» para abrir la cámara. Las fotos suben de a una y cada una dice cuánto va subido; si una falla, se reintenta sola una vez y, si sigue, «Reintentar». Cuando terminan, la IA espera unos segundos por si agregas otra foto («Mirar ya» la adelanta) y entonces las estudia todas juntas, una sola vez (una línea del color de tu marca las recorre). Cada campo que va a llenar brilla suave con «La IA está escribiendo…» y se llena en orden, apenas llega; mientras tanto ya puedes poner el precio. Si agregas fotos después de que miró, vuelve a mirar sola con la misma espera y solo propone lo que falta o lo nuevo (un color): nunca pisa lo que ya escribiste. «Detener» la corta; si falla, «Intentar de nuevo»; si la detuviste, «Que vuelva a mirar».",
          "La IA llena, con borde punteado, el nombre, la categoría, el tipo (lo ves y lo cambias: al cambiarlo cambian las preguntas), la descripción, los colores y el material si se ve. La frase de venta, «Ideal para» y las palabras de búsqueda no salen en esta pantalla: pasan a la ficha al crear y ahí las cambias. Cada dato lleva ✦ ✓ ✕: ✓ lo acepta, ✕ lo quita y, si escribes encima, queda lo tuyo. «Aceptar todo» acepta todo lo punteado. Lo que no se ve en una foto, como cómo calza, lo pregunta ahí mismo.",
          "El precio lo pones tú: la IA nunca lo propone. Lo punteado que siga en pantalla al tocar «Crear producto» cuenta como aceptado y queda anotado así: nada pasa punteado a la ficha. Si algo falla, no se crea nada.",
        ],
        needs: "settings",
        screen: "agregar",
      },
      {
        id: "que-hace-la-ia",
        q: "¿Qué hace y qué no hace la IA con mis fotos?",
        a: [
          "Mira tus fotos y propone lo que se ve: el nombre, la categoría, el tipo, los colores, los datos que se ven (como la lona de una zapatilla) o se leen en la etiqueta, las palabras con que la buscan y el texto para vender: una frase de venta, una descripción con sus puntos y para qué es ideal (oficina, regalo). Nunca guarda sola: todo queda punteado (✦) hasta que una persona lo usa. En la ficha, «Usar las N» usa lo propuesto de una vez (en «Cargar muchos», «Aplicar todos»).",
          "Estudia todas las fotos juntas. Lo hace sola unos segundos después de la última foto («Mirar ya» la adelanta), en «Nuevo producto» y en la ficha sin texto; si después sumas fotos a la ficha, te pregunta «¿La IA vuelve a mirarlas?» y vuelve a estudiar solo si tocas «Sí, mirar». «Detener» la corta: no propone nada y, si no alcanzó a responder, no sale de tu saldo ni cuenta en las fotos del día.",
          "Si ninguno de tus tipos encaja, propone un tipo nuevo con los nombres de 2 a 4 preguntas. «Crear» lo suma a tus tipos y abre sus preguntas; las respuestas las pones tú. En las preguntas de tus tipos, la IA solo llena lo que está escrito en la etiqueta.",
          "Nunca propone el precio, el peso ni las medidas, ni inventa un material o una cualidad que no se ve: eso lo pregunta. «Mejorar», dentro de cada texto, ordena lo que tú escribiste y la mejora aparece en su lugar, con «Usar», «Descartar» y «Ver el mío». En la ficha y en «Nuevo producto», además, puede usar lo que ya dice tu ficha (si marcaste cuero, puede escribir «de cuero»; también cómo calza, las tallas, los colores y «Ideal para») y te dice cuáles usó: “Usé lo de tu ficha: …”. No suma nada que no esté en tu texto o en tu ficha, ni precio. En la política de cambios, que no tiene ficha, solo ordena lo que escribiste.",
          "Mira un número de fotos por día y sale del saldo de tu plan. Si llega a su tope o no está, lo dice y sigues cargando a mano: nada se frena. En «Cargar muchos», «Juntar con IA» propone qué fotos son del mismo producto y tú confirmas cada grupo.",
        ],
        needs: "settings",
        screen: "agregar",
      },
      {
        id: "subir-hoja",
        q: "¿Puedo subir todo mi catálogo de una vez?",
        a: [
          "Sí, con «Subir una hoja» (en el menú ⋯ del catálogo): una fila por variante, con el producto, sus opciones, el precio y el stock. Sirve tu Excel (.xlsx) o un CSV, con las tallas en filas o una columna por talla. Empieza con «Descargar la hoja de ejemplo» si no tienes una. Antes de crear nada, ves lo que se leyó bien.",
          "Si tienes muchas fotos sueltas, usa «Cargar muchos».",
        ],
        needs: "settings",
        screen: "catalogo",
      },
      {
        id: "cargar-muchos",
        q: "¿Cómo cargo muchos productos con sus fotos de una vez?",
        a: [
          "En el catálogo, «Cargar muchos». Suelta todas tus fotos como salen del celular (o «Elegir fotos»): cada foto arma un producto. Las que son del mismo producto las eliges y tocas «Juntar en uno»; una foto se mueve tocándola, con «Mover a…», o arrastrándola a otro producto.",
          "Ponle nombre y precio a cada uno en la tabla. Para muchos a la vez, elígelos y escribe el precio, las tallas o el stock: «Poner a los» elegidos. Con «Una hoja de Excel» sumas productos de tu hoja; si su columna «Foto» dice el nombre del archivo, la foto se va con su producto.",
          "Nada pasa al catálogo hasta «Crear»: si a alguno le falta el nombre o el precio, no se crea ninguno y se marca qué falta. «Descartar la carga» la cierra sin crear nada.",
        ],
        needs: "settings",
        screen: "cargar",
      },
      {
        id: "cargar-no-crear",
        q: "¿Qué pasa si marco «No crear este» o descarto la carga?",
        a: [
          "«No crear este» lo deja aparte: el aviso trae «Deshacer» y abajo de la tabla sigue con «Volver a incluir». Al «Crear», lo que quedó aparte no pasa al catálogo y sus fotos se borran.",
          "«Descartar la carga» primero te pregunta: si sigues, se borran sus fotos y sus productos por crear, y nada pasa al catálogo. No se puede deshacer.",
          "Una carga que nadie toca en 30 días se descarta sola, igual que al descartarla: arriba dice la fecha. Basta con cambiarle algo (sumar una foto, ponerle un nombre o un precio) para que vuelva a contar.",
        ],
        needs: "settings",
        screen: "cargar",
      },
      {
        id: "cargar-de-quien",
        q: "¿Quién más ve la carga que abrí?",
        a: [
          "La carga abierta es de la tienda: la ve y la puede seguir quien puede cambiar el catálogo. Arriba dice quién la abrió y cuándo; si la abrió otra persona, lo que cambies, crees o descartes cambia también para ella.",
          "Si hay más de una abierta, la lista «Cargas abiertas» dice quién empezó cada una y cuándo: toca la que quieres seguir. Para no pisar la de otra persona, en el menú ⋯, «Empezar otra carga».",
          "«Nuevo producto» también usa una carga de un solo producto, su borrador: si alguien la crea o la descarta desde «Cargar muchos», al crear te dice quién lo hizo.",
        ],
        needs: "settings",
        screen: "cargar",
      },
      {
        id: "juntar-con-ia",
        q: "¿Qué hace «Juntar con IA»?",
        a: [
          "Mira las fotos sueltas de la carga y propone qué fotos son del mismo producto. Cada grupo lo confirmas tú; nada se junta solo.",
          "Si no hay fotos sueltas, o si no encuentra fotos del mismo producto, lo deja escrito junto a la tabla y no cambia nada: júntalas tú con «Juntar en uno» si son del mismo.",
        ],
        needs: "settings",
        screen: "cargar",
      },
      {
        id: "agregar-sin-guardar",
        q: "¿Qué pasa si salgo de «Nuevo producto» a la mitad?",
        a: [
          "Queda como borrador en Catálogo, con «Seguir»: ahí retomas tus fotos y lo escrito. Un borrador no sale en la vitrina ni lo ofrece Sofi, porque todavía no es un producto. Si nadie lo toca, se borra solo con el mismo plazo de «Cargar muchos» (30 días). Lo que miró la IA ya contó para su tope del día.",
        ],
        needs: "settings",
        screen: "agregar",
      },
      {
        id: "nuevo-lo-que-falta",
        q: "¿Qué es «Lo que falta» al crear un producto?",
        a: [
          "Una tarjeta al lado que se marca sola. Tiene tres partes, las mismas de la ficha. «Para venderlo»: fotos, nombre, precio y stock; solo el nombre y el precio son necesarios, y sin stock el producto se crea igual, como agotado. «Para que Sofi no te pregunte»: las tallas (en calzado y ropa), el precio mínimo y lo que el rubro marca como necesario (cómo calza, las medidas…). «Para que venda mejor»: lo que suma, como el material o la tela. Lo que falta se ve siempre y lo que ya está se pliega en «Ya lo sabe». Nada de eso frena crear: lo que Sofi no sabe, lo pregunta a la tienda.",
          "«¿Lo tienes ahora?» es «Sí, tengo stock» o «Por encargo», con los días en que lo consigues. El mínimo (hasta dónde puede bajar Sofi) y el costo son opcionales; el costo solo lo ve quien tiene permiso para ver costos. «Catálogo web» viene encendido y muestra el link que tendrá.",
        ],
        needs: "settings",
        screen: "agregar",
      },
      {
        id: "descripcion-con-formato",
        q: "¿Puedo poner negrita o una lista en la descripción?",
        a: [
          "Sí: la barra de la descripción tiene negrita, cursiva, tachado y lista, hasta 2000 letras (cuentan las que se ven, no las marcas). Nada más: ni títulos, ni enlaces, ni colores.",
          "Al lado (o con «Cómo llega» en el celular) ves cómo le llega a cada lugar: por WhatsApp y en la tienda en línea igual que lo escribiste; por Instagram y Messenger, las mismas palabras sin las marcas y cada punto con «•». El tachado no se manda por Instagram ni Messenger: la ficha lo avisa una vez.",
          "La IA propone una pequeña historia que vende, en el tono que elegiste para Sofi: para quién es, en qué momento la usa y por qué ahora, y cierra invitando a comprar. Solo cuenta lo que se ve en las fotos; lo demás lo agregas tú.",
        ],
        needs: "settings",
        screen: "agregar",
      },
      {
        id: "agregar-preguntas",
        q: "¿Qué hago con lo que la IA pregunta en amarillo?",
        a: [
          "Es lo que no se ve en las fotos, como cómo calza. Respóndelo con sus opciones o escríbelo, o déjalo: nada se frena. Lo que respondes queda en la ficha y en su historial a tu nombre.",
        ],
        needs: "settings",
        screen: "agregar",
      },
      {
        id: "fotos-y-video",
        q: "¿Cómo subo las fotos y un video de un producto?",
        a: [
          "En la ficha, en «Fotos y videos»: suelta las fotos, pégalas con Ctrl+V o toca «Agregar», que es un cuadro más de la fila (en el celular va primero). Sin fotos todavía, el recuadro de inicio trae «Tomar foto» y «Galería». Hasta 12 fotos; la primera es la portada y lleva ★.",
          "Las fotos suben de a una, cada una con lo suyo: en cola, subiendo o «No subió». La que falla se reintenta sola una vez; si sigue, «Reintentar» o «Elegir otra». Si se corta la conexión, siguen al volver.",
          "Con varios colores, arriba hay una pestaña por color: en la de un color, «Agregar» sube las fotos de ese color.",
          "Toca una foto para verla en grande: pasas de una a otra con las flechas o deslizando, y abajo están «Hacer portada», «Cambiar color» y «Quitar». «Quitar» no pregunta: la foto sale de la vista y tienes unos segundos para «Deshacer»; pasados, se borra. Para ordenarlas, arrástralas (también Alt y las flechas), o en la foto en grande, en «Más acciones de la foto», «Mover antes» y «Mover después».",
          "Un video corto (hasta 30 segundos) se sube igual: se prepara solo para que WhatsApp lo acepte y en el menú pones «Qué muestra», como «Puesta, caminando». Sofi lo manda cuando la clienta pide verla puesta. Si el navegador no puede preparar tu video, te avisa y puedes seguir con las fotos.",
        ],
        needs: "settings",
        screen: "catalogo",
      },
      {
        id: "ficha-se-guarda-sola",
        q: "¿Cómo guardo los cambios de un producto?",
        a: [
          "La ficha se guarda sola: arriba dice «Guardando…» y luego «Guardado». Si algo no se pudo guardar, lo dice ahí y en su campo; lo demás sí se guarda. Sin internet, lo escrito se queda y se guarda al volver.",
          "Con «Deshacer» y «Rehacer» (o Ctrl+Z y Ctrl+Mayús+Z) vuelves atrás un cambio, también uno ya guardado: el stock vuelve a lo que había, y si al deshacer baja, pide el motivo. Dentro de un campo, Ctrl+Z deshace lo que escribes en ese campo, y lo escrito se guarda al salir de él o con Enter. En el menú ⋯, «Volver a lo guardado» deja la ficha como estaba y «Quién cambió qué» muestra cada cambio con quién y cuándo.",
          "Si la misma ficha está abierta en otra pestaña o la cambia otra persona, lo de ella no se pisa: lo que cambió en otra cosa ya lo ves, y si cambiaron lo mismo, la ficha dice «Alguien cambió esta ficha» y eliges «Guardar lo mío» o «Quedarme con lo otro». Lo tuyo no se pierde.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "cuadricula",
        q: "¿Cómo lleno el stock de muchas tallas y colores de una vez?",
        a: [
          "En la cuadrícula de «Variantes»: con las flechas te mueves y con Mayúscula y las flechas eliges varias celdas. Escribe un número y Enter: se llena todo lo elegido. Abajo, «Poner» hace lo mismo con un valor para todas.",
          "También pegas desde Excel o Google Sheets: copia la tabla allá, con su fila de colores y su columna de tallas o sin ellas, toca la primera celda y pega con Ctrl+V. Con sus títulos, cada número va a su talla y su color por el nombre, aunque estén en otro orden; sin títulos, se pega desde la celda que elegiste. Lo que no entra se dice («No entró»), y lo pegado queda marcado, con «Deshacer».",
          "Las pestañas «Precio» y «Código de barras» se llenan igual; una celda de precio vacía usa el precio del producto.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "cambiar-stock",
        q: "¿Cómo cambio el stock?",
        a: [
          "El stock solo cambia con un movimiento del kardex. Cambiarlo en la cuadrícula queda como «Cambio manual»; bajarlo pide el motivo (contaste, se dañó…) y queda con tu nombre.",
          "Con «Movimiento» (en la ficha o en Catálogo › Inventario) anotas una «Compra» con lo que llegó y su costo, o un «Ajuste o conteo» cuando contaste y no cuadra: escribes cuántas hay de verdad y el motivo.",
          "En Catálogo › Inventario ves todos los movimientos de la tienda, con filtros por producto, tipo y fechas, y los descargas en CSV. «Ver sus movimientos» en la ficha abre los de ese producto.",
          "Las ventas lo bajan solas cuando se confirma el pago, o cuando el pedido sale si se paga al recibir, y vuelve si se anula.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "color-y-foto",
        q: "¿Cómo pongo el color de cada variante y la foto que manda Sofi?",
        a: [
          "En «Variantes», toca el chip del color: su nombre, el color sacado de sus fotos o escrito como código, con «Cuentagotas» sobre la foto, y si «Es de dos colores».",
          "Sofi manda la primera foto de ese color cuando lo piden: en «Fotos y videos», entra a la pestaña del color y ordénalas. Para marcar de qué color es una foto, ábrela en grande y toca «Cambiar color». El color sale bajo cada foto, y la ★ es solo la portada.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "quitar-fondo",
        q: "¿Cómo le quito el fondo a una foto?",
        a: [
          "En «Fotos y videos», abre la foto en grande y, en «Más acciones de la foto», «Quitar el fondo». Se hace en tu celular o tu computadora y solo cuando lo pides: nunca se quita solo. La primera vez descarga la herramienta. Conviene usar wifi. Si el navegador puede guardarla, la reutiliza la próxima vez.",
          "Queda como propuesta: la foto trae «Sin fondo», y ahí ves las dos y eliges «Usar esta» o «Dejar la original». La original se guarda siempre, y si después cambias de idea, «Volver a la original».",
          "Si el equipo necesita usar el procesador, te avisa porque tarda más. Si el recorte falla, puedes seguir con la foto original.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "precio-minimo",
        q: "¿Cómo dejo que Sofi negocie el precio?",
        a: [
          "En la ficha, «Precio y ofertas de Sofi»: pon el «Mínimo». Es el piso de lo que negocia Sofi: su oferta nunca queda por debajo y lo que cede queda escrito en el pedido. Sin mínimo, ese producto no se negocia.",
          "En «Lo que Sofi puede ofrecer» eliges qué puede dar de este producto: envío gratis, unos soles, precio en la 2.ª unidad o un regalo. Sofi primero dice el precio completo y lo bueno del producto, y ofrece algo solo si después el cliente duda: dice que está caro, que lo va a pensar, que en otra tienda está más barato o pide rebaja. A quien solo pregunta el precio no le rebaja ni le regala el envío. Ofrece una sola vez, con como mucho la mitad de lo que hay entre tu precio y tu mínimo, sin mejorarlo si el cliente insiste, y siempre a cambio de pagar dentro de 24 horas, con la hora exacta. Con pago al recibir no hay rebaja.",
          "En «Precio por cantidad y promociones» van el precio por cantidad, el de revendedora («Por mayor») y las promociones con fecha, que aquí se ven y se crean en Promociones con «Poner en promoción». No se suman: a cada variante le toca la mejor.",
          "Esos precios, y el de una variante en «Variantes», los pones tú y pueden quedar bajo el mínimo: la ficha lo avisa en su fila y se guarda igual. A ese precio vende Sofi, sin rebajar más. Quien ve los costos también ve el aviso si queda bajo el costo.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "margen",
        q: "¿Cuánto gano con cada producto?",
        a: [
          "El costo sale solo del kardex: es el promedio de tus compras de cada talla. Cada compra con costo lo mueve; una compra sin costo entra al costo de ahora, y 0 no vale. Lo que se vende sale al costo promedio de ese momento, y lo que vuelve entra con el costo con que salió. Solo quien ve los costos lo ve, en «Precio y ofertas de Sofi» y en la columna «Costo promedio» del catálogo. En Catálogo › Inventario ves cuánto vale lo que tienes y el costo de cada movimiento.",
          "Si te equivocaste de costo, en la ficha toca «Corregir costo» (o «Movimiento» › «Corregir costo»): escribes el costo correcto, para todas las tallas o por talla, y el motivo. Es un movimiento con cantidad 0: no entra ni sale nada, y lo ya vendido conserva su costo. Sin stock no hay costo que corregir: llega con la próxima compra.",
          "La barra dice cuánto ganas al precio de hoy, cuánto puede ceder Sofi (del precio al mínimo) y cuánto ganas en el mínimo, sin contar el envío. Si el precio de hoy (una promoción, por ejemplo) queda bajo el mínimo o bajo el costo, lo dice ahí. La cuenta la hace gestorIA con lo guardado: se pone al día al guardarse el precio o el mínimo.",
          "Lo que ganas en el peor caso, con el envío que pone la tienda, lo dice «Probar cuánto cobraría Sofi».",
        ],
        needs: "costs.view",
        screen: "producto",
      },
      {
        id: "simulador",
        q: "¿Cuánto cobraría Sofi por un producto?",
        a: [
          "En la ficha, «Probar cuánto cobraría Sofi»: eliges cuántos, la entrega y la variante, y dice lo menos que cobraría, con la misma cuenta de los pedidos. No guarda nada.",
          "Lo que se gana en cada caso lo ve solo quien ve los costos.",
        ],
        needs: "catalog.view",
        screen: "producto",
      },
      {
        id: "estado-producto",
        q: "¿Cómo pongo un producto por encargo, en preventa o que ya no se vende?",
        a: [
          "En la ficha, en «Estado»: disponible y agotado salen solos del stock. Por encargo (con los días), con cupo por día, preventa (con el día que llega), liquidación o ya no se vende los pones tú. Debajo dice cómo lo cuenta Sofi.",
          "Por encargo, con cupo o en preventa se vende sin stock. En liquidación el precio es el final y no se negocia. Lo que ya no se vende no entra a un pedido nuevo.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "datos-rubro",
        q: "¿Qué datos pide cada producto para que Sofi responda?",
        a: [
          "En la ficha, en «Cuéntale a tu clienta», elige su tipo (calzado, ropa…) y responde lo que preguntan sus clientas, como cómo calza o la tela. Esto lo lee tu clienta en la vitrina y lo usa Sofi. Si no corresponde, «No aplica». Nada de esto frena una venta.",
          "Arriba, la línea de Sofi dice qué nivel falta (por ejemplo, ✓ Para venderlo · Para que Sofi no te pregunte: tallas y la foto del negro): «Ver» lo muestra en tres partes («Para venderlo», «Para que Sofi no te pregunte» y «Para que venda mejor»), lo que falta con «Completar» que te lleva a ese dato y lo que ya está plegado en «Ya lo sabe». En el catálogo, la columna «Sofi» dice lo primero que falta.",
          "Con «Agregar o quitar preguntas» ajustas qué pide cada producto de ese tipo en tu tienda: «Dejar de pedirlo», «Volver a pedirlo», las que suelen preguntar con un toque y «Agregar otra con mi nombre». Antes de quitar una, dice de cuántos productos se quita.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "tipo-propio",
        q: "Mi producto no es de ningún tipo de la lista, ¿qué elijo?",
        a: [
          "La lista trae Calzado, Ropa, Cosmética, Tecnología, Hogar, Accesorios de moda, Comida, Bebés y Mascotas, cada uno con lo que suelen preguntar sus clientas. Si el tuyo no está, en «Cuéntale a tu clienta», «Otro tipo: ponle nombre»: escribe el tuyo, como «Velas», y «Usar este tipo». Queda en tu lista de tipos para tus otros productos y eliges qué preguntas lleva, con las que suelen preguntar o «Agregar otra con mi nombre».",
          "Si la IA ve que ninguno encaja, te propone uno («Tipo nuevo», por ejemplo Velas) con los nombres de sus preguntas. «Crear» lo crea y abre «Las preguntas de» ese tipo para que las ajustes.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "frase-de-venta",
        q: "¿Qué es la frase de venta y para qué sirve «Ideal para»?",
        a: [
          "Están en la ficha, en el texto. La frase de venta es una línea que va debajo del nombre en la vitrina, como «El mocasín que te lleva de la oficina a la cena». «Ideal para» son ocasiones cortas (oficina, una cena, regalo), hasta 8, que salen como etiquetas en la vitrina.",
          "Sofi las lee con la descripción y sus puntos para recomendar y armar sus mensajes: no hace falta escribir un texto aparte para WhatsApp. La IA las propone al estudiar las fotos; tú las cambias o las quitas.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "mensaje-marcado",
        q: "¿Qué es un mensaje marcado en la Bandeja y cómo lo respondo?",
        a: [
          "Sofi nunca se calla. Lo que no puede responder ella (la clienta pide hablar con una persona, un reclamo, algo que no sabe o lo que elegiste en «Cuándo te deja un mensaje») queda marcado en ese mensaje de la clienta, y Sofi le dice que eso se lo responde una persona del equipo y sigue contestando lo demás. Un mismo chat puede tener varios mensajes marcados.",
          "El chat pasa a «Te esperan» y en la lista dice «1 mensaje para ti». Al abrirlo, cada mensaje marcado trae su «Responder»: tócalo y escribe. Tu respuesta sale citando ese mensaje (en WhatsApp, Instagram y Messenger la clienta la ve como respuesta a lo que escribió) y el mensaje se desmarca. Si lo marcado es algo que Sofi no supo, y puedes configurar la tienda, la caja trae la casilla «Que Sofi lo sepa para todas» (marcada): además de enviar, tu respuesta queda en Sofi › «Lo que sabe» con la pregunta de la clienta, y ahí la cambias o la quitas; si no la quieres, desmárcala. Responder lo marcado no le quita el chat a Sofi; para atender tú todo el chat está «Atender yo». Si ya lo resolviste por otro lado, «Ya está resuelto» lo desmarca sin escribirle (te pide confirmarlo, por si fue un clic sin querer), y «Cerrar chat» desmarca todo lo del chat.",
          "Lo que Sofi no sabe de un producto se marca igual, pero su «Responder» abre «Respuesta para la ficha»: lo respondes una vez, Sofi se lo dice a cada clienta que lo preguntó, citando su mensaje, y puede quedar en la ficha.",
        ],
        needs: "sales.handle",
        screen: "inbox",
      },
      {
        id: "sofi-no-supo",
        q: "Sofi no supo responder algo de un producto, ¿cómo se lo enseño?",
        a: [
          "Cuando la ficha no dice algo, Sofi no lo inventa: le dice a la clienta que no lo tiene confirmado, que le pregunta a la tienda y le escribe, y sigue vendiendo. Te llega un aviso al celular (si los tienes encendidos) y la pregunta queda marcada en el mensaje de cada persona que la hizo, con «Responder»: en la lista dice «1 mensaje para ti». También sale en Inicio, en «Te toca». Si varias personas preguntan lo mismo, es una sola pregunta y se nombra a todas.",
          "En la Bandeja, abre el chat y toca la pregunta, encima de la caja: la caja cambia a «Respuesta para la ficha» del producto. Con «Responder y guardar en la ficha», Sofi se lo dice a cada persona que preguntó, en su chat, y queda en la ficha del producto (no en la de la persona). Mientras tanto, Sofi sigue atendiendo el chat. Si pasan 2 horas sin respuesta, Sofi le escribe a la clienta, una vez, que aún no le confirman ese dato y que le avisa apenas lo tenga.",
          "Tócala con «Responder»: escribe la respuesta una vez. Con «Que Sofi se lo diga», Sofi se la escribe a cada clienta que preguntó; con «Guardarlo en la ficha», queda en «Preguntas respondidas» y Sofi la usa la próxima vez.",
          "Quien atiende y no cambia la ficha la propone para la ficha; quien cambia la ficha la guarda, también desde la ficha, en «Lo que Sofi no supo», con «Guardar en la ficha». Lo que preguntaste en una prueba queda solo en la ficha.",
        ],
        needs: "sales.handle",
        screen: "producto",
      },
      {
        id: "probar-como-clienta",
        q: "¿Cómo veo lo que vive la clienta con un producto?",
        a: [
          "En la ficha, en la línea de Sofi, «Probar como clienta», o en el menú, en Tus agentes, en Sofi, con «Probar a Sofi», eligiendo el producto. Se abre el celular de la clienta: «WhatsApp» es el chat con Sofi y «Vitrina» es la página del producto por link. Es la misma Sofi de un chat de verdad, con tu ficha de ahora: pregunta, pide la negra, «¿Me haces precio?» o «Lo voy a pensar».",
          "El carrito es el mismo en el chat y en la vitrina, con lo que acordaste con Sofi y hasta cuándo vale, y cuesta lo mismo que el pedido: el precio por cantidad y las promociones los pone gestorIA, no la pantalla. «Pagar ahora» ofrece los medios de pago de tu tienda y simula el pago: dice «Pago de prueba: no se cobra». Después del pago, Sofi te escribe una vez y, si algo combina, te lo ofrece aparte.",
          "Abajo, «Qué usó Sofi» dice de qué dato de la ficha salió cada respuesta, «Por qué» respondió así y lo que todavía no sabe, con «Completar». Con «Empezar de nuevo» arrancas otra.",
        ],
        needs: "settings",
        screen: "probar",
      },
      {
        id: "probar-no-es-venta",
        q: "¿Un pedido de prueba entra a Pedidos o mueve el stock?",
        a: [
          "No. La prueba no es una venta: no se cobra, no mueve el stock, no se entrega y a nadie se le avisa. Su pedido no entra a Pedidos, Despachos, Inicio ni Clientes, y no cuenta en Caja, Reportes ni Argos.",
          "Lleva su propia numeración de prueba: no gasta el número de un pedido de verdad. Lo ves solo en la prueba, en el carrito y en «Sigue tu pedido» de la vitrina.",
        ],
        needs: "settings",
        screen: "probar",
      },
      {
        id: "probar-quien",
        q: "¿Quién puede probar como clienta?",
        a: [
          "Quien cambia la configuración de la tienda, porque probar sirve al ajustar la ficha y a Sofi. Lo que costó cada prueba lo ve quien ve Reportes.",
        ],
        needs: "settings",
        screen: "probar",
      },
      {
        id: "vista-previa",
        q: "¿Cómo se ve mi producto en la vitrina y en la web?",
        a: [
          "En la ficha, «Vista previa», arriba a la derecha. En «Celular» ves la página del producto en la tienda en línea y cómo lo manda Sofi por WhatsApp cuando lo piden; en «Web», la misma página en una computadora, con el color de «Tu marca».",
          "Sale de la ficha de ahora: fotos, colores, tallas que hay, precio y promoción. Debajo del nombre va la frase de venta; los primeros puntos de la descripción salen con su ✓ junto al precio, el resto en «Cómo es», e «Ideal para» como etiquetas. Nunca muestra el mínimo, el costo ni lo que Sofi puede ofrecer. En la web pública solo está si «Se muestra en tu catálogo» está encendido.",
          "Si un color se agota, la clienta ve “Agotado en <color> por ahora” y un botón “Avísame cuando vuelva” que abre el chat con Sofi ya escrito; Sofi anota el aviso. Si un color no tiene foto propia, se muestra la de otro color con el aviso “Foto del color … · Aún no hay foto del color …”.",
        ],
        needs: "catalog.view",
        screen: "producto",
      },
      {
        id: "web-paquete-cruzada",
        q: "¿Dónde pongo el enlace del producto, el peso y las medidas y lo que combina?",
        a: [
          "Al costado de la ficha: en «Catálogo web», si se muestra y «Su nombre en el enlace»; en «Más datos», plegado, el peso y las medidas del paquete (solo tú los ves: hoy nada los usa para cobrar); y en «Venta cruzada», lo que Sofi ofrece junto («Combina con», con su porcentaje si lo lleva junto) o como «Algo más barato».",
          "El código del producto va en «Organización» y el código de barras de cada variante, en la cuadrícula, en «Código de barras».",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "escribir-de-nuevo",
        q: "¿Cómo le pido a la IA que escriba de nuevo mi ficha?",
        a: [
          "En la ficha, «Escribir con IA», arriba, mira tus fotos y propone para toda la ficha; la primera vez, con la ficha sin escribir, mira directo. Cuando ya está escrita, dice «Escribir de nuevo con IA» y al tocarlo se abre «¿Algo que la IA deba saber?», una caja opcional (por ejemplo «cuero legítimo, horma ancha, hecho en Trujillo»): con los botones “+ <dato>” agregas lo que le falta al producto y «Escribir con esto» empieza. Si la dejas vacía, escribe solo con tus fotos. Lo que escribas queda guardado para la próxima vez y cuenta como tuyo: la IA puede proponer con eso los datos del producto y la descripción, y esas propuestas dicen «Lo dijiste tú». El precio, las tallas y el stock nunca los propone, aunque los escribas. Cada propuesta sale junto a lo que ya tienes («Lo tuyo» y «Propuesta»), con «Usar» y «Descartar»; «Usar las N» usa solo las que ves. Nada se guarda hasta que tú lo usas.",
        ],
        needs: "settings",
        screen: "producto",
      },
      {
        id: "crear-promocion",
        q: "¿Cómo creo una promoción?",
        a: [
          "En Promociones, toca «Nueva promoción» (o, en la ficha de un producto, «Poner en promoción»: abre la misma pantalla con ese producto ya elegido). Escribe el nombre, que ve la clienta y dice Sofi, y elige qué productos: «Los que elijo», «Una categoría» o «Todo el catálogo». De un producto puedes elegir solo un color o una talla.",
          "Elige qué promoción: «Un porcentaje menos», «Precio especial» (el precio final que tú pones) o «Lleva más, paga menos» (desde cierta cantidad, cada uno a tu precio). Después, desde y hasta qué día: rige todo ese día, hasta la medianoche. Al terminar, el precio vuelve solo al de siempre.",
          "En cada producto la pantalla dice cuánto te queda por unidad con ese precio; si queda bajo el costo, dice cuánto pierdes, y si falta el costo, lo dice. Solo lo ven quienes ven costos, y es un aviso: la promoción se guarda igual y la decides tú.",
          "Un producto está en una sola promoción por vez. Si ya está en otra en esas fechas, su fila dice en cuál y ofrece «Dejarla fuera» o «Pasarla a esta» (sale de la otra desde ese momento). Con «Una categoría» o «Todo el catálogo», los que ya están en otra quedan fuera y se listan antes de guardar.",
        ],
        needs: "settings",
        screen: "promociones",
      },
      {
        id: "promocion-relampago",
        q: "¿Cómo hago una promoción relámpago?",
        a: [
          "En «Nueva promoción», enciende «Relámpago»: eliges cuándo empieza y cuánto dura (o hasta cuándo), cuántas unidades se venden a ese precio (opcional) y el «Tiempo para pagar después de pedir»: 15 min, 30 min o 1 hora. Puede haber varias relámpago a la vez, cada una con sus productos.",
          "La vitrina muestra el contador, que marca gestorIA y no el celular de la clienta, la hora en que termina y, si hay tope, cuántas quedan a ese precio: es el tope de la oferta, no el stock de la tienda. Si se acaban las unidades o llega la hora, vuelve el precio de siempre.",
          "El precio se gana al pedir: quien pidió a tiempo lo conserva durante su plazo para pagar, aunque la oferta ya haya terminado, y sus pares quedan separados. Si el pedido se anula o vence, sus pares vuelven a la oferta mientras siga corriendo.",
        ],
        needs: "settings",
        screen: "promociones",
      },
      {
        id: "cambiar-terminar-promocion",
        q: "¿Cómo cambio, alargo o termino una promoción?",
        a: [
          "En Promociones, abre la promoción y toca «Cambiar»: puedes ajustar el nombre, el precio, hasta cuándo corre y los productos. Una que ya empezó no cambia su inicio. «Terminar ahora» la termina en este momento; una programada que todavía no empezó se quita.",
          "Lo nuevo vale para los pedidos que lleguen. Los pedidos ya hechos conservan su precio hasta que vence lo separado, y lo que se vendió queda en la promoción con la que salió.",
        ],
        needs: "settings",
        screen: "promociones",
      },
      {
        id: "pago-tarde-relampago",
        q: "¿Qué hago si una clienta paga cuando su pedido de relámpago ya venció?",
        a: [
          "El pedido se anuló al vencer lo separado y el pago llega después: va a «Te toca» como un pago de un pedido que venció. Nada se confirma ni se cobra solo.",
          "Ábrelo y decide: «Aceptarlo a ese precio» revive el pedido si todavía hay stock, y queda pagado a lo que ella pagó. «Devolver» confirma que el dinero llegó y lo deja para devolverle. gestorIA no le cobra la diferencia ni lo acepta sola.",
        ],
        needs: "payments.confirm",
        screen: "pedidos",
      },
    ],
  },
  {
    id: "tienda",
    title: "La tienda",
    faqs: [
      {
        id: "configuracion",
        q: "¿Dónde se ajusta la tienda y por qué hay quien no ve Configuración?",
        a: [
          "En Configuración, al pie del menú, por tareas: «Tu tienda» (los datos de la tienda y Tu marca), «Vender» (Sofi, Cobros y Entregas), «Tu equipo» (Equipo y repartidores), «Para ti» (tus avisos al celular) y «Tu cuenta gestorIA» (el plan). Se ajusta una vez y lo usan las demás pantallas.",
          "Cada apartado lo ve quien puede cambiarlo. Quien atiende sin cambiar la configuración, al abrir Configuración llega directo a sus avisos al celular: no ve el equipo ni «Probar a Sofi», y sigue vendiendo con lo que ahí se puso.",
          "En el celular, Configuración es una lista: cada parte se abre en su pantalla y «Configuración», arriba, vuelve a la lista.",
        ],
        needs: "settings",
        screen: "configuracion",
      },
      {
        id: "lo-que-falta",
        q: "¿Qué me falta para vender y cómo está cada parte?",
        a: [
          "Configuración abre en «Lo que falta»: arriba, lo que falta para vender, cada cosa con su botón para hacerla (como «Probar a Sofi»); lo que ya está lleva su ✓. Se marca solo con lo que guardas en cada parte: nadie lo marca a mano. Aquí está todo lo que conviene revisar; «Lo que falta» del menú (y de Inicio en el celular) lleva solo los pasos básicos para empezar a vender, por eso puede contar distinto.",
          "Debajo, en «Para vender más», lo que ayuda pero no frena la venta, como tu logo o «Conectar pasarela» para cobrar en línea: no se cuenta como falta. Cuando no falta nada, lo dice en una línea.",
          "Debajo, en «Cómo está cada parte», cada parte dice en una línea cómo está, y la que tiene algo pendiente lleva un punto y lo dice, como «Sin probar» o «Por pagar». Toca la línea para abrirla.",
        ],
        needs: "settings",
        screen: "configuracion",
      },
      {
        id: "configuracion-sin-permiso",
        q: "¿Por qué en Configuración solo veo Cobros y mis avisos?",
        a: [
          "En Configuración puedes mirar Cobros (solo lectura, para saber con qué cobra la tienda) y elegir tus avisos al celular.",
          "Los datos de la tienda, Tu marca, Sofi, Cobros, Entregas y el equipo los cambia quien configura la tienda. Tú sigues atendiendo y vendiendo con lo que ahí se puso; si algo hay que cambiar, pídeselo.",
        ],
        needs: "settings",
        screen: "avisos",
        forWhoCannot: true,
      },
      {
        id: "buscar-en-configuracion",
        q: "No encuentro dónde se cambia algo, ¿cómo lo busco?",
        a: [
          "Arriba de la lista de Configuración, en «Buscar en Configuración», escribe con tus palabras: «yape», «shalom», «envío gratis», «horario» o el nombre de alguien de tu equipo. Cada resultado dice en qué parte está; con las flechas eliges y con Enter lo abres.",
        ],
        needs: "settings",
        screen: "configuracion",
      },
      {
        id: "hora-de-la-tienda",
        q: "¿Cómo cambio el nombre o la hora de la tienda?",
        a: [
          "En Configuración, en Datos de la tienda: el nombre, el país y la «Hora de la tienda», con la que se cuentan «hoy», «mañana», los reportes y las promociones para todo el equipo. Lo que cambies se guarda con «Guardar».",
        ],
        needs: "settings",
        screen: "datos",
      },
      {
        id: "ruc-to-sell",
        q: "¿Necesito RUC para vender?",
        a: [
          "No. Puedes vender sin RUC: no cuenta como algo que falte para vender. En Configuración, en Datos de la tienda, en «Impuestos», toca «Todavía no tengo RUC», o «Sí, tengo RUC» y escribe sus 11 cifras: se revisan mientras escribes. Si lo pones, elige también tu régimen y guarda con «Guardar».",
          "La razón social y la dirección fiscal son opcionales: no salen en tu tienda ni se las mostramos a tus clientas. Por ahora gestorIA no emite boletas ni facturas.",
        ],
        needs: "settings",
        screen: "datos",
      },
      {
        id: "which-tax-regime",
        q: "¿Qué régimen elijo y cómo se separa el IGV?",
        a: [
          "El que tienes en SUNAT: míralo en tu constancia de inscripción o pregúntaselo a tu contador. En Datos de la tienda, «¿No sabes cuál es el tuyo?» explica en una línea Nuevo RUS, RER, MYPE Tributario y Régimen General. Una empresa (RUC 20) no puede estar en Nuevo RUS.",
          "Tus precios siempre se muestran con IGV. Con RER, MYPE Tributario o Régimen General, el resumen de cada pedido y Reportes separan el monto sin IGV y el IGV (18 %); en Nuevo RUS o sin RUC no se separa nada. Cada pedido conserva el régimen del día en que se anotó: cambiarlo no reescribe los anteriores. Solo se separa en las tiendas de Perú.",
        ],
        needs: "settings",
        screen: "datos",
      },
      {
        id: "change-currency",
        q: "¿Puedo cambiar la moneda de mi tienda?",
        a: [
          "Sí, mientras la tienda no tenga ventas; los pedidos de prueba no cuentan. En Datos de la tienda, en «Moneda», elige la otra, toca «Guardar» y confirma con «Cambiar moneda». Tus precios no se convierten solos: conservan su cifra, así que revísalos con «Revisar mis precios», y mira también tus envíos y tus cobros. Con precios o envíos ya puestos no se puede pasar a una moneda con otros decimales.",
          "Con un pedido de una clienta (que no se anuló, o que tiene dinero anotado) la moneda queda fija, porque tus reportes y tu caja mezclarían dos monedas. Si de verdad necesitas otra, escríbele a soporte desde esta Ayuda para ver tu caso.",
        ],
        needs: "settings",
        screen: "datos",
      },
      {
        id: "store-contact",
        q: "¿Cómo pongo el WhatsApp, el correo y las redes de mi tienda?",
        a: [
          "En Datos de la tienda, en «Contacto»: tu «WhatsApp de ventas» con su país, tu correo y tus redes (basta tu usuario, como @tutienda). Todo es opcional. Sofi se los da a quien se los pide, y van al pie de la página de cada producto, que ves en «Probar como clienta».",
          "La dirección para el recojo en tienda se cambia en Entregas, y el horario de atención, en Sofi: en Datos de la tienda los ves, con su enlace.",
        ],
        needs: "settings",
        screen: "datos",
      },
      {
        id: "order-letters",
        q: "¿Cómo pongo las letras de mi tienda en el número de pedido?",
        a: [
          "En Datos de la tienda, en «Pedidos», escribe de 2 a 4 letras o usa las iniciales que te propone, y toca «Guardar». Debajo ves cómo se verá «Tu próximo pedido:».",
          "Solo cambian los pedidos nuevos: el número sigue (si pones CR después del 0146, sigue el CR-0147) y cada pedido conserva las letras con que se anotó.",
        ],
        needs: "settings",
        screen: "datos",
      },
      {
        id: "hold-hours",
        q: "¿Cómo cambio las horas de separado de un pedido por pagar?",
        a: [
          "En Datos de la tienda, en «Pedidos», escribe en «Horas de separado» un número de 1 a 72 y toca «Guardar». Vienen 24. Es el tiempo que un pedido por pagar guarda lo que lleva, igual si lo anotas tú o si lo arma Sofi; si no se paga, se anula solo.",
          "Vale para los pedidos nuevos: los que ya tienes conservan su hora. Un precio negociado dura como mucho 24 horas; con más horas de separado, el pedido con ese precio separa hasta que el precio vence.",
        ],
        needs: "settings",
        screen: "datos",
      },
      {
        id: "tu-marca",
        q: "¿Cómo pongo mi logo y el color de mi marca?",
        a: [
          "En Configuración, en Tu marca: suelta tu logo en el recuadro o pégalo con Ctrl + V; si aún no tienes logo, también lo eliges con «Elegir imagen», y si ya tienes uno, lo cambias con «Cambiar». Con «Ajustar» lo recortas. Salen los colores de tu logo: toca uno, o usa «Otro color». Cualquier color vale; si no se lee bien, te lo dice y los botones usan un tono más oscuro.",
          "También pones la portada, el nombre que ve la clienta y tu link, sin tildes ni espacios: al escribirlo te dice si está libre. Al lado (en el celular, «Ver cómo queda») ves cómo lo verá tu clienta. Nada se guarda hasta «Guardar»; si sales antes, te pregunta.",
        ],
        needs: "settings",
        screen: "marca",
      },
      {
        id: "web-de-la-tienda",
        q: "¿Dónde está la web de mi tienda y qué puede hacer ahí la clienta?",
        a: [
          "Tu tienda tiene su web en tu dirección seguida de «.gestoria24.com» (por ejemplo, calzadosrosa.gestoria24.com). La eliges al abrir tu tienda en «Crea tu tienda» y puedes cambiarla cuando quieras en Tu marca, confirmando antes el aviso: tus últimas 3 direcciones anteriores siguen llevando a tu tienda y, si haces un cuarto cambio, la más antigua deja de funcionar y queda bloqueada 90 días para que otra tienda no la tome enseguida.",
          "En esa web salen los productos que tienen encendido «Se muestra en tu catálogo», con tu logo, tu color y tu portada. Ahí la clienta mira, busca y filtra por categoría y talla, abre cada producto y lo agrega al carrito sin crear cuenta. El carrito es donde paga: pone su entrega, ve el envío de tus zonas y, si lo tienes, cuánto le falta para el envío gratis de tus Reglas de entrega. Lo que pide queda separado las horas de separado de Datos de la tienda.",
          "Puede escribirle a Sofi desde la misma web. Cuando Sofi le manda el link de su pedido por WhatsApp, ese link abre su pedido en tu web, con sus datos tapados, para pagarlo. «Pagar ahora» usa Mercado Pago si lo tienes conectado en Integraciones; el pedido se confirma solo cuando Mercado Pago confirma el pago.",
        ],
        needs: "settings",
        screen: "marca",
      },
      {
        id: "cambiar-de-tienda",
        q: "¿Cómo cambio de tienda o creo otra tienda?",
        a: [
          "Toca el nombre de tu tienda arriba del menú y elige «Cambiar de tienda» para abrir «Elige tu tienda». Ahí ves tus tiendas y tus invitaciones pendientes, con sus botones para aceptar o rechazar, y abajo «Crear otra tienda» para abrir una nueva en tres pasos (su nombre, su dirección web, y su país y moneda).",
        ],
        needs: "sales.handle",
        screen: "inicio",
      },
      {
        id: "mis-clinicas",
        q: "¿Puedo abrir mi clínica de odentIA, latidIA o vistIA desde gestorIA?",
        a: [
          "Sí: tu cuenta es la misma en todas las apps. En «Elige tu tienda», debajo de tus tiendas, «También tienes» muestra tus clínicas, consultorios y ópticas, una fila por app; si tienes varios en una app, se abren al tocarla. También están al tocar el nombre de tu tienda, arriba del menú. Se abren en su app con tu misma sesión, sin pedirte la clave. Lo de la clínica se hace allá.",
        ],
        needs: "sales.handle",
        screen: "configuracion",
      },
      {
        id: "medios-de-pago",
        q: "¿Cómo agrego mi billetera (Yape, Plin…) o una cuenta para transferencias?",
        a: [
          "En Configuración, en Cobros, tienes las tres formas de cobrar en orden: «En línea» (se confirma solo), «Con captura» (lo confirma una persona) y «Al recibir» (lo anota quien entrega). Toca «Agregar forma de pago» y elige primero el tipo: «Billetera», «Transferencia», «Efectivo», «Tarjeta con tu POS» u «Otra». La billetera pide su nombre, que escribes tú como lo conocen tus clientas (Yape, Plin o la que uses, en cualquier país), tu celular con el código de su país o tu alias, a nombre de quién está y tu QR (lo sueltas o lo pegas con Ctrl+V). Tu QR queda guardado: Sofi lo enviará cuando el chat por WhatsApp esté conectado. La transferencia pide tu banco, que también escribes, la cuenta y el «Código interbancario (opcional)»: si tu tienda es del Perú es el CCI y se revisa con sus dígitos de control; en otro país se guarda como lo escribes. Para cambiar una, «Editar» en su fila.",
          "Si tu pasarela también cobra esa billetera en línea, Cobros te avisa que Sofi ofrece primero el pago en línea en tu vitrina y tu número queda de respaldo. Quien solo tiene permiso para mirar Cobros ve qué está encendido o apagado, sin cambiarlo.",
        ],
        needs: "settings",
        screen: "pagos",
      },
      {
        id: "pago-al-recibir",
        q: "¿Cómo decido dónde y hasta cuánto se paga al recibir?",
        a: [
          "En Configuración, en Cobros, en el bloque 3 «Al recibir»: enciendes o apagas «Aceptar pago al recibir», eliges «Con qué se paga en la puerta» (efectivo, tarjeta con tu POS y cada billetera del bloque 2, con su nombre y su número; si no tienes ninguna, «Agregar billetera») y tocas «Configurar reglas» para el monto máximo, si pides adelantar antes de salir (el envío, la mitad o «Un porcentaje», en línea o con captura), si es solo para clientas con compras anteriores y qué pasa con el adelanto si no lo recibe o no paga: «Cubre el viaje y le devuelves el resto», «Te lo quedas» o «Se lo devuelves todo».",
          "Las zonas donde se cobra al recibir, el pago al recoger en tienda y quién paga el viaje que no se entregó se cambian en Entregas («Cambiar en Entregas»); por agencia nunca se cobra al recibir. En «Configurar reglas», «Así lo dice Sofi con estas reglas» muestra lo que diría mientras cambias algo. Nada cambia hasta «Guardar reglas».",
          "Con el POS, la app del repartidor y Despachos piden primero la foto del voucher; si no se puede tomar, se entrega igual y Caja ve «Sin foto del voucher» para revisarlo con el POS. Si el viaje lo paga la clienta, cuando no lo recibe o no paga queda como cargo en su saldo; quien confirma pagos puede perdonarlo con su motivo.",
        ],
        needs: "settings",
        screen: "pagos",
      },
      {
        id: "formas-de-entrega",
        q: "¿Cómo pongo el costo del envío por zona?",
        a: [
          "En Configuración, en Entregas. Primero «¿Desde dónde despachas?»: «Usar mi ubicación», tocas el mapa o eliges tu distrito, y «Proponer mis zonas». gestorIA mide la distancia de tu punto a la plaza de cada distrito de tu ciudad y propone cuatro zonas (Cerca, Media, Lejos y Muy lejos) con precios de partida que cambias; lo que queda más lejos va en «No entrego ahí». Revisas y tocas «Confirmar mis zonas». Si en tu ciudad no tenemos los distritos, las zonas son por distancia (hasta cuántos km de tu tienda).",
          "En un equipo antiguo verás un mapa sencillo con tus zonas por color. Si tampoco se puede mostrar, usa la lista de distritos. Después, un distrito se cambia de zona tocándolo en el mapa o en «Distritos» (con el buscador): eliges su zona y el botón dice el precio. Cada zona, tocándola en la lista: su precio, cuándo llega (hoy antes de una hora, al día siguiente o en días fijos) y sus franjas. En «Reglas», desde qué compra es gratis y en qué zonas vale, quién paga si la clienta no está y dónde se paga al recibir. «Ver en el mapa» pinta el mapa por precio, pago al recibir o envío gratis. Un distrito está en una sola zona; «Mover mi punto» vuelve a proponer.",
          "El recojo y la agencia van en sus tarjetas, cada una con «Editar» y su cajón: ahí la enciendes o la apagas. A una clienta de provincia, Sofi le nombra tus agencias, le dice lo que cobras por llevarlo y quién paga el flete, y le pide la ciudad, la agencia de destino y el nombre y DNI de quien recoge. Las franjas, en «Franjas de entrega», «Agregar franja» y en qué zonas vale cada una. Son opcionales: un pedido sin franja sale igual. Cada cajón dice «Así lo dirá Sofi» antes de guardar.",
        ],
        needs: "settings",
        screen: "entregas",
      },
      {
        id: "probar-direccion",
        q: "¿Cómo pruebo una dirección para saber cuánto cobrar el envío?",
        a: [
          "En Configuración, en Entregas, «Probar una dirección»: pegas el link de Google Maps que te mandó la clienta (también los cortos) o sus coordenadas y tocas «Probar». Sale su distrito, la zona, el precio y cuándo llega, con su punto en el mapa: es la misma cuenta que usa Sofi. Si el distrito no es el que ella dice, «¿No es ese distrito?» lo corrige para esa prueba; los límites del mapa son referenciales. «Abrir en Google Maps» es solo un enlace.",
          "En «Así lo dice Sofi» ves lo que respondería a ocho preguntas de entregas (el precio, cuándo llega, el envío gratis, el pago al recibir, si no está, el recojo, la agencia y donde no entregas), o a la que escribas. «Por qué» dice de qué ajuste sale y «Cambiar» lo abre ahí mismo. Es una vista previa: no se envía nada a nadie.",
        ],
        needs: "settings",
        screen: "entregas",
      },
      {
        id: "integraciones",
        q: "¿Dónde veo las cuentas conectadas de mi tienda?",
        a: [
          "En Configuración, en Integraciones. Arriba, «Tus chats con clientas»: WhatsApp, Instagram y Messenger siempre a la vista, cada uno con su estado y un solo botón («Conectar», «Ver» o «Volver a conectar») que lleva a su página. Debajo, la pasarela con que cobras en línea. «Agregar conexión» abre las pasarelas (Mercado Pago, Culqi, Izipay y Niubiz), cada una con los países donde cobra. Instagram se conecta sin página de Facebook. El dueño o un administrador conecta y cambia.",
          "El estado viene de la conexión: Falta un paso (falta el pago de prueba), Modo prueba, Conectado, Revisar conexión o Se cayó. Si no se pudo consultar, reintenta: eso no significa que se haya caído. Las agencias siguen en Entregas y Despachos.",
        ],
        needs: "settings",
        screen: "integraciones",
      },
      {
        id: "pasarela-en-uso",
        q: "¿Con cuál pasarela cobro si tengo dos?",
        a: [
          "Con una sola. La primera que conectas se usa sola. Para cambiar, en Cobros, «Cambiar de pasarela», que abre solo las pasarelas (o en Integraciones, «Agregar conexión»): las otras dicen «Cambiar a esta». Si ya estaba conectada, te pide confirmar y, si te equivocaste, el aviso trae «Deshacer»; si no, la conectas en su página y ahí, cuando cobra de verdad (no en modo prueba), «Cambiar a esta». La que dejas queda guardada sin mostrarse: si vuelves a ella no te pide las claves otra vez.",
          "Si desconectas la que cobra, o deja de funcionar («Se cayó»), cobra la otra que tengas conectada. Si no hay otra, los pedidos se cobran a tu número o al recibir.",
          "Con Culqi, el link que manda Sofi es la página del pedido de tu web: al tocar «Pagar ahora», la clienta paga con tarjeta en la ventana de Culqi y queda pagado solo. Por eso Culqi cobra solo si tu tienda tiene su link en Tu marca; si no, los pedidos se cobran a tu número o al recibir. Lo que falta de un pago en partes se pide por el mismo medio.",
        ],
        needs: "settings",
        screen: "integraciones",
      },
      {
        id: "habilitar-facturas",
        q: "¿Cómo habilito las facturas?",
        a: [
          "En Configuración, entra en Integraciones y abre «Boletas y facturas». En «Qué emites», enciende «Facturas» si tu régimen lo permite.",
          "En «Tus claves de SUNAT», sube el certificado y completa el usuario secundario SOL. Toca «Guardar y revisar». La primera venta nueva confirma las claves.",
        ],
        needs: "settings",
        screen: "integraciones",
      },
      {
        id: "culqi",
        q: "¿Cómo conecto Culqi?",
        a: [
          "En Configuración, en Integraciones, toca «Conectar» en Culqi. En CulqiPanel abre Desarrollo › API Keys y copia dos llaves: la pública (empieza con pk_) y la secreta (toca «Ver» y copia la que empieza con sk_). Las pegas en gestorIA y tocas «Probar y guardar»: gestorIA pregunta a Culqi si la llave secreta sirve y las guarda cifradas. Nunca se vuelven a mostrar enteras.",
          "Prueba o de verdad lo dicen las llaves: las que llevan «test» son de prueba y las que llevan «live», de verdad. Empieza en modo prueba: «Probar con S/ 1» abre la ventana de Culqi, pagas con su tarjeta de prueba y ves cómo queda pagado solo, sin cobrar dinero de verdad. Cuando te guste, «Cobrar de verdad» y pegas las llaves de producción.",
          "Culqi cobra con lo que enciendas en «Formas de pago»: tarjeta, Yape, billeteras con QR (como Plin), banca móvil, agentes y cuotas. Con billeteras, banca móvil, agentes y cuotas la clienta termina el pago en su app o en el agente, y gestorIA le pregunta a Culqi si entró. Si Culqi no responde si un pago entró, no se cobra otra vez: el pedido lo dice en su seguimiento y lo revisas en CulqiPanel. Si queda en duda, en el pedido, en el menú ⋯, toca «Revisé el pago con tarjeta» y di lo que viste en CulqiPanel: si no entró, la clienta puede volver a pagar; si entró, escribe el número del cargo y queda anotado. Lo que cobra Culqi lo ves en su página de tarifas: gestorIA no lo calcula. Si Culqi deja de reconocer tu llave (por ejemplo, la renovaste), la fila dice «Se cayó»: toca «Volver a conectar».",
        ],
        needs: "settings",
        screen: "culqi",
      },
      {
        id: "izipay",
        q: "¿Cómo conecto Izipay?",
        a: [
          "En Configuración, en Integraciones, toca «Conectar» en Izipay. En tu panel de Izipay abre Desarrolladores › Claves y copia cuatro datos: el «Código de comercio», la «Clave API» (la del nuevo botón de pagos), la «Clave Hash» y la «Clave pública». Los pegas en gestorIA y tocas «Probar y guardar»: gestorIA le pregunta a Izipay si sirven y guarda las claves cifradas. Nunca se vuelven a mostrar enteras.",
          "Primero elige «Prueba» y usa el panel de pruebas (sandbox-panel.izipay.pe). «Probar con S/ 1» abre la ventana de Izipay, pagas con su tarjeta de prueba y ves cómo queda pagado solo, sin cobrar dinero de verdad. Cuando te guste, «Cobrar de verdad» y pegas los datos del panel de producción (panel.izipay.pe).",
          "Izipay cobra con lo que enciendas en «Formas de pago»: tarjeta, Yape, QR (billeteras), Plin y Apple Pay. Enciende solo las que tu cuenta de Izipay tiene activadas; siempre queda al menos una encendida.",
          "No hay link de Izipay: la clienta toca «Pagar ahora» en la página de su pedido de tu web y la ventana de Izipay se abre ahí mismo. Por eso Izipay cobra solo si tu tienda tiene su link en Tu marca. Si Izipay deja de reconocer tus claves, la fila dice «Se cayó»: toca «Volver a conectar». Lo que cobra Izipay lo ves en «Ver las tarifas de Izipay»: gestorIA no lo calcula.",
        ],
        needs: "settings",
        screen: "izipay",
      },
      {
        id: "niubiz",
        q: "¿Cómo conecto Niubiz?",
        a: [
          "En Configuración, en Integraciones, toca «Conectar» en Niubiz. Escribe los tres datos que te entregó Niubiz: el código de comercio (9 números), el usuario y la contraseña de la API. Tocas «Probar y guardar»: gestorIA le pregunta a Niubiz si sirven y guarda la contraseña cifrada. Nunca se vuelve a mostrar.",
          "Primero elige «Prueba» con los datos del ambiente de pruebas de Niubiz. «Probar con S/ 1» abre la ventana de Niubiz y pagas con su tarjeta de prueba, sin cobrar dinero de verdad. Cuando te guste, «Cobrar de verdad» con los datos de producción.",
          "Con Niubiz no hay interruptores de formas de pago: las enciende Niubiz en tu contrato. La tarjeta funciona sola: Niubiz responde al cobrar y gestorIA revisa el monto y la moneda. Yape, Plin, el QR y las cuotas aparecen si tu contrato las tiene y pasan por la misma aprobación. PagoEfectivo no funciona con gestorIA: Niubiz no deja comprobar ese pago, así que pídele a Niubiz que lo quite de tu ventana.",
          "Si se corta al cobrar, Niubiz no deja consultar el pago: el pedido queda «en duda» y lo revisas en el portal de Niubiz con «Revisé el pago con tarjeta». No hay link de Niubiz: la clienta toca «Pagar ahora» en la página de su pedido de tu web y la ventana se abre ahí mismo. Lo que cobra Niubiz te lo da en tu contrato: gestorIA no lo calcula.",
        ],
        needs: "settings",
        screen: "niubiz",
      },
      {
        id: "mercado-pago",
        q: "¿Cómo conecto Mercado Pago?",
        a: [
          "En Configuración, en Integraciones, «Agregar conexión» y Mercado Pago (o su fila en «Conectado», si ya la tienes). Si ves «Conectar con Mercado Pago», entras con la cuenta de la tienda y das permiso, sin copiar ninguna clave. Si prefieres usar tus propias claves, toca «¿Prefieres usar tus propias claves?»; si ese botón no está, es «Conectar con mis claves». De las dos formas, el dinero de cada link llega directo a tu cuenta.",
          "Con tus claves: en tu panel de Mercado Pago Developers abres «Tus integraciones», eliges tu aplicación (si no tienes, la creas con el nombre de tu tienda), en «Credenciales» eliges «Prueba» y copias el «Access Token», no la «Public Key». Lo pegas en gestorIA, tocas «Probar» para ver de qué cuenta es y después «Conectar en modo prueba». Se guarda cifrado y no se vuelve a mostrar; no configuras nada más en tu panel.",
          "Empieza en modo prueba: «Probar con S/ 1» crea un link que pagas con la tarjeta de prueba de Mercado Pago, y ves cómo queda pagado solo. En modo prueba ningún pedido se cobra por link. Cuando te guste, «Cobrar de verdad»: entrando a tu cuenta, vuelve a pedir el permiso; con tus claves, pide el «Access Token» de «Producción» (el de prueba no sirve ahí).",
          "Si Mercado Pago deja de reconocer la conexión (quitaste el permiso, cambiaste tus claves o borraste tu aplicación), la página de Mercado Pago dice «Se cayó» y los pedidos se cobran a tu número o al recibir: toca «Volver a conectar». Si lo desconectas, los links ya enviados dejan de confirmarse solos: esos pagos los revisas tú.",
        ],
        needs: "settings",
        screen: "mercadoPago",
      },
      {
        id: "whatsapp",
        q: "¿Cómo conecto el WhatsApp de mi tienda?",
        a: [
          "En Configuración, en Integraciones, abre WhatsApp. Primero eliges qué número conectas: el WhatsApp Business de tu celular (viene marcado) o «Un número nuevo», un chip o un fijo que no usa WhatsApp, al que le llega un código por SMS o llamada. Con el celular, en «Lo que cambia en tu celular» ves que sigues usando tu app con el mismo número, que lo que escribas ahí también se ve en la Bandeja y que tus chats de antes se quedan en tu celular. Si tu número está en el WhatsApp normal, pásalo antes a WhatsApp Business.",
          "Toca «Conectar con Facebook»: se abre la ventana de Meta encima de gestorIA. Entras con tu Facebook, eliges tu negocio y el número de tu tienda, y Meta te guía con lo que sigue. Si cierras la ventana sin querer, «Abrir la ventana otra vez». Al terminar, la página pasa sola a «Conectado» y dice cómo probarlo: escríbele a tu número desde otro celular. gestorIA nunca ve tu contraseña.",
          "Si el botón dice «Muy pronto», Meta aún no lo habilita: usa «Conectar con tu propia app de Meta», abajo.",
          "Conectado, la página dice si Sofi está encendida (se enciende para toda la tienda y responde también a tus clientas de siempre) y «Pausar Sofi» o «Encender Sofi» lo cambia ahí mismo. Pasadas las 24 horas, Meta cobra cada aviso del pedido y pide un medio de pago.",
          "Si Sofi está encendida, responde desde tu número; si no, la conversación espera a una persona. Mientras prepara su respuesta, tu clienta ve que le están escribiendo. Solo escribe dentro de las 24 horas del último mensaje de la clienta: después salen los avisos del pedido aprobados o eliges un mensaje aprobado en la Bandeja.",
          "Si se cae (por ejemplo, si pasan dos semanas sin abrir la app del celular), la página dice «Se cayó» con el motivo, te llega un aviso al celular si lo activaste y la Bandeja lo muestra arriba. «Volver a conectar» son los mismos pasos y no pierdes nada. «Desconectar» deja de recibir y de responder por WhatsApp; las conversaciones que ya llegaron se quedan y tu número no cambia.",
        ],
        needs: "settings",
        screen: "whatsapp",
      },
      {
        id: "instagram",
        q: "¿Cómo conecto el Instagram de mi tienda?",
        a: [
          "En Configuración, en Integraciones, abre Instagram. No necesitas página de Facebook. Antes del botón, revisa en tu Instagram que la cuenta sea profesional (de empresa o de creador; si es personal, se cambia gratis en Configuración › Tipo de cuenta) y que esté encendido «Permitir acceso a los mensajes» (Configuración › Mensajes y respuestas a historias › Controles de mensajes › Herramientas conectadas). Si falta, Instagram conecta pero no manda los mensajes.",
          "Toca «Conectar con Instagram», entra con tu Facebook o tu Instagram, marca solo la cuenta de Instagram de la tienda y permite lo que te pide. Vuelves a la misma página, ya conectada, con cómo probarlo: escríbele desde otra cuenta de Instagram. La conexión no vence. Si algo no se pudo, la página lo dice con el motivo y el siguiente paso.",
          "Si el botón dice «Muy pronto», Meta aún no lo habilita: usa «Conectar con tu propia app de Meta», abajo.",
          "Conectada, también ves quién la conectó y cuándo, si Sofi responde por Instagram («Pausar Sofi» o «Encender Sofi») y «Desconectar», que pide confirmación: lo que ya llegó se queda y puedes volver a conectarla. Si se cae, arriba dice qué pasó y «Volver a conectar».",
        ],
        needs: "settings",
        screen: "instagram",
      },
      {
        id: "messenger",
        q: "¿Cómo conecto la página de Facebook de mi tienda (Messenger)?",
        a: [
          "En Configuración, en Integraciones, abre Messenger. Tienes que ser administradora de la página. Toca «Conectar con Facebook», marca la página de tu tienda y acepta todo lo que te pide: si quitas un permiso, Facebook no conecta nada. ¿No tienes página? No hace falta crearla: puedes vender por WhatsApp e Instagram.",
          "Si el botón dice «Muy pronto», Meta aún no lo habilita: usa «Conectar con tu propia app de Meta», abajo.",
          "Al volver, eliges «¿Cuál es la página de tu tienda?»: una tienda tiene una sola página. Una página que ya está en otra tienda se ve pero no se puede elegir. Si la página tiene un Instagram unido y aún no conectaste el tuyo, viene marcado «Conectar también» con «Recomendado» y puedes desmarcarlo. Toca «Conectar esta página».",
          "Conectada, en «Lo que dejaste hacer a gestorIA» ves qué permisos tiene: recibir mensajes, publicar tus promociones («Permitir publicar» lo pide aparte, y si dices que no, los mensajes siguen igual) y anunciar, donde eliges la cuenta de anuncios de una lista. «Cambiar de página» vuelve a abrir Facebook y «Desconectar» pide confirmación.",
        ],
        needs: "settings",
        screen: "messenger",
      },
      {
        id: "app-propia-whatsapp",
        q: "¿Qué es conectar WhatsApp con mi propia app de Meta?",
        a: [
          "Es otro camino para conectar WhatsApp, aparte del botón: usas tu propia app de Meta, tu cuenta y tus claves, y gestorIA solo recibe y responde los mensajes. Sirve si ya tienes tu app o no puedes esperar a que el botón esté listo. Se llega desde la página de WhatsApp, abajo, con «Conectar con tu propia app de Meta».",
          "Si es tu primera vez en Meta para desarrolladores, Soporte te ayuda a armarla, paso a paso: «Pedir ayuda a Soporte» abre un correo. El dueño o un administrador lo hace.",
        ],
        needs: "settings",
        screen: "ownAppWhatsApp",
      },
      {
        id: "app-propia-whatsapp-pasos",
        q: "¿Cuáles son los pasos para conectar WhatsApp con mi app?",
        a: [
          "Son cuatro, en orden, y cada uno dice «¿Dónde lo encuentro?». 1. Creas tu app en Meta. 2. Pegas el identificador y la clave secreta de tu app (32 letras y números). 3. Copias la dirección de avisos y el código de verificación en tu app y tocas «Verificar y guardar» en Meta: la página se pone al día sola. 4. Pegas el identificador del número, el de la cuenta de WhatsApp Business y una clave que no vence.",
          "Si la clave vence, gestorIA lo dice antes de guardar, con la fecha: genera otra con «Nunca». Un paso guardado queda en verde, y el paso 3 confirma con Meta. «Volver al botón» te devuelve a la página de WhatsApp.",
        ],
        needs: "settings",
        screen: "ownAppWhatsApp",
      },
      {
        id: "app-propia-instagram",
        q: "¿Qué es conectar Instagram con mi propia app de Meta?",
        a: [
          "Es otro camino para conectar Instagram, aparte del botón: usas tu propia app de Meta, tu cuenta y tus claves, y gestorIA solo recibe y responde los mensajes. Sirve si ya tienes tu app o no puedes esperar a que el botón esté listo. Se llega desde la página de Instagram, abajo, con «Conectar con tu propia app de Meta».",
          "Si es tu primera vez en Meta para desarrolladores, Soporte te ayuda a armarla, paso a paso: «Pedir ayuda a Soporte» abre un correo. El dueño o un administrador lo hace. Para que lleguen los mensajes de tus clientas, tu app tiene que estar publicada: mientras está en desarrollo, solo llegan los de personas con un rol en tu app.",
        ],
        needs: "settings",
        screen: "ownAppInstagram",
      },
      {
        id: "app-propia-instagram-pasos",
        q: "¿Cuáles son los pasos para conectar Instagram con mi app?",
        a: [
          "Son cuatro, en orden, y cada uno dice «¿Dónde lo encuentro?». 1. Creas tu app en Meta. 2. Pegas el identificador y la clave secreta de tu app (32 letras y números). 3. Copias la dirección de avisos y el código de verificación en tu app y tocas «Verificar y guardar» en Meta: la página se pone al día sola. 4. Pegas la clave de la página unida a tu Instagram, de las que no vencen: con tu propia app, Instagram usa esa página.",
          "Si la clave vence, gestorIA lo dice antes de guardar, con la fecha: genera otra con «Nunca». Un paso guardado queda en verde, y el paso 3 confirma con Meta. «Volver al botón» te devuelve a la página de Instagram.",
        ],
        needs: "settings",
        screen: "ownAppInstagram",
      },
      {
        id: "app-propia-messenger",
        q: "¿Qué es conectar Messenger con mi propia app de Meta?",
        a: [
          "Es otro camino para conectar Messenger, aparte del botón: usas tu propia app de Meta, tu cuenta y tus claves, y gestorIA solo recibe y responde los mensajes. Sirve si ya tienes tu app o no puedes esperar a que el botón esté listo. Se llega desde la página de Messenger, abajo, con «Conectar con tu propia app de Meta».",
          "Si es tu primera vez en Meta para desarrolladores, Soporte te ayuda a armarla, paso a paso: «Pedir ayuda a Soporte» abre un correo. El dueño o un administrador lo hace. Para que lleguen los mensajes de tus clientas, tu app tiene que estar publicada: mientras está en desarrollo, solo llegan los de personas con un rol en tu app.",
        ],
        needs: "settings",
        screen: "ownAppMessenger",
      },
      {
        id: "app-propia-messenger-pasos",
        q: "¿Cuáles son los pasos para conectar Messenger con mi app?",
        a: [
          "Son cuatro, en orden, y cada uno dice «¿Dónde lo encuentro?». 1. Creas tu app en Meta. 2. Pegas el identificador y la clave secreta de tu app (32 letras y números). 3. Copias la dirección de avisos y el código de verificación en tu app y tocas «Verificar y guardar» en Meta: la página se pone al día sola. 4. Pegas la clave de tu página, de las que no vencen.",
          "Si la clave vence, gestorIA lo dice antes de guardar, con la fecha: genera otra con «Nunca». Un paso guardado queda en verde, y el paso 3 confirma con Meta. «Volver al botón» te devuelve a la página de Messenger.",
        ],
        needs: "settings",
        screen: "ownAppMessenger",
      },
      {
        id: "whatsapp-perfil",
        q: "¿Cómo cambio las frases para empezar de mi WhatsApp?",
        a: [
          "En Integraciones, en WhatsApp, «Perfil y frases para empezar» y «Cambiar». Ves cómo te ve tu clienta la primera vez que te escribe: tu perfil sale de lo que ya guardaste en gestorIA, y las frases para empezar te las proponemos. Tu clienta toca una y te llega como un mensaje suyo.",
          "Puedes quitar las que no quieras, escribir otras (hasta 4) o no poner ninguna: entonces tu clienta ve tu perfil y el chat vacío, y Sofi responde igual. «Guardar» las cambia en tu WhatsApp y «Volver a las sugeridas» deja las que te proponemos. Si WhatsApp no deja cambiarlas desde gestorIA, la página te lo dice y las copias en tu app WhatsApp Business.",
        ],
        needs: "settings",
        screen: "whatsappProfile",
      },
      {
        id: "whatsapp-avisos",
        q: "¿Qué avisos del pedido salen por WhatsApp y cómo los cambio?",
        a: [
          "Son cuatro: pedido confirmado, recordar pago, salió el envío y pedido entregado. Salen solos cuando pasaron 24 horas desde el último mensaje de tu clienta; antes, Sofi y tu equipo escriben normal. Los tres primeros llevan un botón que abre la página del pedido. gestorIA los crea en tu WhatsApp al conectar y WhatsApp revisa cada uno antes de dejarlo salir.",
          "En Integraciones, en WhatsApp, «Avisos del pedido» y «Ver avisos»: ves si cada uno está aprobado, en revisión o rechazado. «Ajustar» cambia sus palabras (no el botón ni los datos del pedido): WhatsApp revisa el texto nuevo y, mientras, sale el sugerido. El interruptor apaga un aviso: deja de salir por WhatsApp y tu clienta sigue viendo su pedido en su página.",
        ],
        needs: "settings",
        screen: "whatsappNotices",
      },
      {
        id: "avisos-al-celular",
        q: "¿Cómo me entero de un pago o de una entrega aunque gestorIA esté cerrada?",
        a: [
          "Instala gestorIA en tu celular y activa los avisos: en Inicio, la tarjeta «Recibe los avisos en este celular» te guía, o en Configuración, en Avisos al celular, «Activar en este celular». No cuesta nada. En iPhone, primero agrégala a la pantalla de inicio desde Safari y ábrela desde ese ícono.",
          "Te llega lo que tu rol puede resolver: los pagos por confirmar, los chats que esperan a una persona, lo que Sofi no supo de un producto, lo que no se entregó, cuando otra persona del equipo agrega a un repartidor (si gestionas el equipo), si el WhatsApp de la tienda se desconecta (si puedes volver a conectarlo) y, si lo eliges, los pedidos que armó Sofi; a quien ve Reportes, también lo de dinero. Cada aviso abre lo que toca resolver, y el siguiente del mismo tipo reemplaza al anterior.",
          "En Avisos al celular eliges qué te llega, y vale en todos tus celulares. «Apagar en este celular» los apaga solo en ese celular; al cerrar sesión también se apagan en él.",
        ],
        needs: "notices.receive",
        screen: "avisos",
      },
      {
        id: "invitar",
        q: "¿Cómo invito a alguien a mi equipo?",
        a: [
          "En Configuración, en Equipo y repartidores, «Invitar»: su nombre, su celular, el correo con el que entrará y su rol; cada rol dice lo que puede hacer. «Crear la invitación» y después «Enviar por WhatsApp»: se abre el WhatsApp de tu celular con el mensaje escrito y lo envías tú. En la lista dice quién la envió por WhatsApp: gestorIA no sabe si le llegó.",
          "Entra solo con la cuenta de ese correo: el link solo no basta. La invitación vence en 7 días; si venció, «Invitar otra vez». Si un dato estaba mal, «Corregir»: se abre con sus datos puestos y, al crear la nueva, la anterior queda anulada. Para que ya no sirva, «Anular» y confírmalo.",
          "Para cambiar el rol de alguien o quitarlo del equipo, tócalo en la lista: cada rol dice lo que puede hacer. A quien tiene el plan solo lo cambia o lo quita alguien con su mismo rol, y la tienda nunca se queda sin quien tiene el plan.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "repartidores",
        q: "¿Cómo sumo a un repartidor y anoto lo que le pago?",
        a: [
          "Con su app, gestorIA Reparto, y en persona: en Configuración, en Equipo y repartidores, «Agregar repartidor» y escanea su QR. Si no usa la app, ahí mismo «Anotar sin app»: su nombre, su celular, «Le pagas por entrega» y qué pasa «Si la clienta no estaba». Desde ese momento lo eliges al despachar, en Despachos. Para anotar o cambiar el pago de quien agregaste con su QR, tócalo en la lista.",
          "Si quieres, su «Cupo por franja»: cuántas entregas lleva como mucho en una franja. Despachos avisa cuando la franja se llena y gestorIA no le asigna sola una más; tú sí puedes, si hace falta.",
          "Lo que le pagas por entrega es para que sepas cuánto le debes: gestorIA no le paga ni lo descuenta de nada. Quien es de tu equipo y ya llevó un pedido también aparece, con su pago si se lo anotas.",
          "Para que deje de repartir, tócalo en la lista y «Sacar»: lo que tenía asignado y todavía no salió queda sin repartidor en Despachos; lo que llevó y cobró sigue con su nombre.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "reparto",
        q: "¿Cómo agrego a un repartidor con gestorIA Reparto y qué ve en su app?",
        a: [
          "Con él delante: en su app toca «Mostrar mi QR». Tú, en Configuración, en Equipo y repartidores, «Agregar repartidor» y «Escanear con la cámara»; sin cámara, escribe el código que sale debajo de su QR. «Ver quién es» muestra su nombre y su foto, y «Agregar» lo suma: él no tiene que aceptar nada. El código vence en pocos minutos y sirve una vez; tras muchos intentos seguidos hay que esperar unos minutos. No se invita por correo, link ni WhatsApp.",
          "Si ya lo tenías anotado sin app, usa «Escanear su QR» en su fila, o elígelo en «¿Ya lo tenías anotado?»: queda con su pago y sus entregas. Le llega el aviso de que lo agregaste, si tiene los avisos activos, y puede salir de tu tienda desde su app. Si lo sacas, deja de ver lo de tu tienda al instante.",
          "En su app ve solo lo que le asignas, de hoy y de mañana, y cada tienda por separado: ninguna sabe para qué otras reparte. Marca cuando sale, cobra en la puerta (con el link de la clienta, en efectivo, con el POS y la foto del voucher, o con una billetera al número de tu tienda, que confirmas en «Te toca» mientras él espera en la puerta) y entrega: sin pago confirmado no puede entregar. Es lo mismo que marcar en Despachos, a su nombre.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "reparto-descarga",
        q: "¿Dónde descarga el repartidor la app gestorIA Reparto?",
        a: [
          "La app es para celulares Android. Se descarga en gestoria24.com/android, sin cuenta; mientras no haya una versión publicada, la página dice que la descarga aún no está disponible.",
          "En su celular abre el archivo descargado, permite la instalación cuando Android lo pregunte y entra con su correo y contraseña. Para iPhone, por ahora, no hay app.",
          "Para confirmar su correo o elegir otra contraseña desde la app, toca el botón del correo en ese mismo celular y se abre gestorIA Reparto: no copia ningún enlace. Si lo abre en una computadora, la página le dice que lo abra en su celular.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "reparto-seguimiento",
        q: "¿Qué ve la clienta mientras su pedido va en camino con mi repartidor?",
        a: [
          "Al salir un pedido con repartidor, el aviso a la clienta lleva un link a su entrega: el logo y el color de tu tienda, el primer nombre de quien reparte y, si está a menos de un kilómetro, que está cerca. No hay mapa ni ve dónde está. Un envío por agencia no lleva este link.",
          "Que está cerca sale solo si el repartidor comparte su ubicación y la dirección del pedido trae el punto del mapa. Al terminar esa entrega, el link dice que ya no tiene una entrega en camino.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "reparto-avisos",
        q: "¿Cómo prendo o apago los avisos?",
        a: [
          "El repartidor, en gestorIA Reparto: la pestaña Yo, abajo, y el interruptor de «Avisos de entregas». La primera vez el celular pregunta si permite los avisos: dice que sí. Con ese mismo interruptor los apaga, y al salir de su cuenta también se apagan en ese celular.",
          "Le avisa cuando le asignas entregas (el aviso dice cuántas y para qué día, y junta las de un mismo día en uno solo), le cambias una o se la quitas. A ti, en tu celular, te avisa con su nombre cuando otra persona del equipo lo agrega: lo prendes o apagas en Configuración, en Avisos al celular, en Repartidores que se unen. Si algún aviso no sale, la entrega queda igual en su lista.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "reparto-recoger",
        q: "¿Cómo recoge un cambio o una devolución el repartidor en su app?",
        a: [
          "Un cambio o una devolución con recojo aparece en su lista como una parada más, con lo que recoge (la foto y la talla de cada cosa) y, si es un cambio, lo que deja. En la puerta toma la foto de cómo está, elige si está sin uso y con su caja, con uso o con falla, y toca «Recogí», abajo. No cobra nada. Si no pudo, arriba tiene «No se pudo recoger».",
          "Es lo mismo que «Ya llegó» en el cambio o la devolución, a su nombre: queda la hora y la foto, y el caso pasa a «Revisar». Si es una devolución, el viaje queda entregado. Lo que decide la revisión sigue siendo tuyo: nada entra al stock hasta entonces.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "reparto-no-entrego",
        q: "¿Qué pasa si el repartidor no pudo entregar y lo marca en su app?",
        a: [
          "En la pantalla de la entrega, arriba a la derecha, toca «No se entregó» (en un recojo, «No se pudo recoger»): elige qué pasó, con los mismos motivos de Despachos (no estaba, no quiso recibirlo, no pagó en la puerta), y puede escribir una nota. Antes de confirmar ve qué pasa: si no estaba, el pedido vuelve a salir mañana; si no lo quiso o no pagó, vuelve a la tienda con él y Caja lo recibe con su plata.",
          "El viaje lo dice tu regla de Cobros: si la paga la clienta, ve el cargo antes de confirmar y queda en el pedido. Es lo mismo que «No se entregó» en Despachos, a su nombre, y de ahí lo pasas a otro día o lo anulas.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "reparto-cobrar-vuelto",
        q: "¿Cómo cobra el repartidor en la puerta, y qué es el vuelto que ve?",
        a: [
          "Si el pedido se paga al recibir, la pantalla de cobro le dice cuánto cobrar: lo que falta por pagar, menos el adelanto que la clienta todavía no pagó con su link. Elige cómo pagó (efectivo, con el POS o con una de las billeteras de la tienda, cada una con su nombre) y, si es efectivo, toca con cuánto le pagó («Justo», dos montos con billetes comunes, u «Otro» para escribirlo) y ve en grande cuánto dar de vuelto. Si Sofi ya supo con cuánto paga, parte de ahí.",
          "Antes de salir, en «Revisar y salir», donde confirma que sale con sus pedidos (marcar cada paquete es opcional), le dice cuánto sencillo llevar para esos vueltos. Cobrar y entregar es la misma operación de Despachos: nada se entrega sin pago confirmado, y lo que no sale de la tienda por agencia nunca se cobra al recibir.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "reparto-mi-plata",
        q: "¿Qué ve el repartidor en su pantalla Mi plata hoy y cómo se relaciona con Caja?",
        a: [
          "En su app, abajo, la pestaña Mi plata: por tienda, lo que le falta entregar (lo cobrado hoy, pedido por pedido, más lo de otros días) y lo que la tienda ya le recibió. Lo cobrado con POS y con billetera lo ve aparte, porque va a la cuenta de la tienda y no se entrega.",
          "Las cifras las cuenta el servidor con las mismas definiciones de Caja: lo que le falta entregar es lo que Caja muestra como lo que trae ese repartidor, y lo entregado es lo que tu equipo anotó con «Recibí», con la diferencia si no cuadró. Su app solo lo muestra: no recibe nada ni cambia cómo lo recibes tú.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "soporte-mira",
        q: "¿Qué ve soporte cuando lo dejo entrar y cómo sé si entró?",
        a: [
          "Soporte de gestorIA entra solo si lo dejan entrar, y por los minutos que pidió, que empiezan cuando lo dejan entrar. Ve tu tienda, tu catálogo sin costos y tu equipo (nombres, correos y roles). No ve tus pedidos ni tus conversaciones, y no cambia nada. Solo el equipo de gestorIA puede pedirlo.",
          "Cuando soporte pide mirar tu tienda, lo ves una sola vez en la franja de arriba, en cualquier pantalla: «Revisar» te lleva a Configuración, en Equipo y repartidores, donde respondes «Dejar entrar» o «No». Mientras mira, la franja lo dice hasta que termina.",
          "En Equipo y repartidores ves también quién miró, desde qué hora, quién lo dejó entrar y cómo terminó. Mientras mira, «Sacar ahora» lo saca al momento.",
        ],
        needs: "team.manage",
        screen: "equipo",
      },
      {
        id: "caja",
        q: "¿Cómo recibo el efectivo que cobró un repartidor?",
        a: [
          "En Caja, en «Efectivo por recibir»: lo que cobró en efectivo cada repartidor (y lo cobrado en la tienda), pedido por pedido, y lo que trae de vuelta porque no lo quisieron recibir o no pagaron. Al recibirlo, «Recibir»: ves lo que cobró en efectivo, con POS y con billetera (esos dos van a la cuenta: no te los entrega), lo que tendría que entregar, lo que le queda por entregar y lo que trae de vuelta.",
          "En «Contaste» escribes lo que te entregó. Si no cuadra, eliges el motivo (o escribes otro): la diferencia (falta o sobra) queda anotada a su nombre, con tu nombre y la hora. Lo que trajo de vuelta queda «De vuelta en la tienda».",
          "Caja también dice lo cobrado del día por medio, la misma cifra de Reportes, y lo que falta cobrar en las entregas del día, lo mismo que dice Despachos.",
        ],
        needs: "cash",
        screen: "caja",
      },
      {
        id: "reportes",
        q: "¿Dónde veo cuánto vendí?",
        a: [
          "En Reportes: lo vendido y cobrado, lo que falta cobrar, quiénes volvieron a comprar, lo más vendido y lo que se acaba, los cambios y devoluciones con sus motivos, lo que dejó cada promoción y lo que hicieron Sofi y Argos. Si tu régimen separa el IGV, también el «IGV de lo vendido y cobrado». Lo de hoy y lo que queda pendiente está en Inicio, en «Te toca».",
        ],
        needs: "reports.view",
        screen: "reportes",
      },
      {
        id: "te-quedo",
        q: "¿Cuánto me quedó de una promoción?",
        a: [
          "En la promoción, «Te quedó» (y, de todas juntas, en Reportes › Promociones): lo vendido de sus pedidos pagados, menos lo que costaron esos productos, menos el anuncio en Meta (si Meta lo da en la moneda de tu tienda) y menos el envío que cubriste con envío gratis. No cuenta los pedidos de prueba, los anulados ni los que no se pagaron. Un pedido devuelto entero sale de lo vendido y de lo que costó; lo devuelto en parte resta de lo vendido.",
          "Cada pedido guarda el costo del producto el día que se hizo: cambiar el costo después no mueve lo que ya quedó. Los pedidos de antes de que se guardara el costo usan el costo de hoy y se dice. Si a un producto le falta el costo, la pantalla lo dice con «Sin costo» y lo que quedó se calcula con los que sí lo tienen: nunca se inventa un costo.",
          "Al lado, «Dejaste de cobrar» (la diferencia con el precio de siempre, que ya está dentro de lo vendido) y un cuadro que compara con el mismo largo de antes («las 3 horas antes», «los 7 días antes»): los mismos productos, justo antes del inicio, sin promoción. En el pedido, la línea de un producto en promoción dice su precio y el nombre de la promoción. No dice que la promoción sea la única causa. «Te quedó» todavía no resta la comisión del cobro: gestorIA no la guarda.",
          "Lo vendido de cada promoción lo ve quien ve Reportes; el costo y lo que quedó, solo quien ve los costos de la tienda.",
        ],
        needs: "costs.view",
        screen: "reportes",
      },
      {
        id: "plan",
        q: "¿Dónde veo mi plan y lo que se me cobró?",
        a: [
          "En Configuración, en «Plan y pagos» (también se abre desde el nombre de la tienda, arriba en el menú): primero, lo que tienes por pagar y cuándo vence, o «Nada por pagar». Si tienes algo por pagar, ahí mismo está «Subir comprobante»; si no aparece, avísanos que pagaste escribiendo a soporte desde la «Ayuda», arriba. Debajo, tu plan, cuánto usaste de tu saldo y cuánto te queda, tu tope y cuándo cierra tu mes. Más abajo, lo que se te cobró y pagaste antes.",
          "Para cambiar tu tope, «Pedir otro tope» (o «Pedir un tope», si no tienes): se abre la Ayuda con tu mensaje a soporte de gestorIA ya escrito, lo completas y lo envías. Para preguntar por un cobro, escribe a soporte desde la «Ayuda», arriba en cualquier pantalla. En «Plan y pagos» ves las respuestas de toda la tienda.",
        ],
        needs: "plan",
        screen: "plan",
      },
    ],
  },
  {
    id: "argos",
    title: "Argos",
    faqs: [
      {
        id: "argos-que-manda",
        q: "¿Cómo decido qué manda Argos?",
        a: [
          "No hace falta decidir cada mensaje: Argos elige solo a quién escribirle y por qué, con cuentas fijas sobre las compras de cada clienta, y se lo encarga a Sofi, que le escribe con su nombre y su talla, conversa y vende. La clienta habla con Sofi.",
          "En Argos, «Lo que hará» muestra cada campaña con a cuántas clientas va, el mensaje de ejemplo y quiénes quedan fuera y por qué; «Lo que hizo», lo que ya quedó escrito, y «Campañas», cómo le fue a cada una.",
          "Cada campaña «Sale solo» de entrada. Si quieres verla antes, elige «Pedirme permiso» y espera tu sí. Para que no salga, «Pausar». Lo que espera va arriba en «Lo que hará», con «Dar el sí» y «Quitar»: quitar a una clienta de un encargo se puede hasta que se escribe, y no vuelve por lo mismo. Dar el sí no lo envía: Sofi le escribe en la próxima vuelta, dentro del horario.",
          "En «Reglas» pones cuántos mensajes recibe cada clienta por semana y por mes (de entrada, 1 y 4, sumando todas las campañas; los avisos de sus pedidos, como el recordatorio de su carrito sin pagar, no cuentan), el horario en que Sofi escribe. Si una clienta entra en dos campañas, va la primera de la lista. A una clienta no se le ofrece lo mismo en dos campañas dentro de 14 días.",
        ],
        needs: "argos.decide",
        screen: "argos",
      },
      {
        id: "argos-como-salen",
        q: "¿Cuándo salen los mensajes de Argos?",
        a: [
          "Argos sigue el horario y los topes de la tienda. Si la clienta escribió en las últimas 24 horas, Sofi puede responder en el chat. Pasadas las 24 horas se necesita una plantilla. Mientras WhatsApp esté desconectado no sale nada, y lo escrito en ese tiempo no se envía al volver a conectar: revisa la Bandeja y escríbele de nuevo.",
        ],
        needs: "reports.view",
        screen: "argos",
      },
    ],
  },
  {
    id: "promociones",
    title: "Promociones en Meta",
    faqs: [
      {
        id: "promocion-publicar-meta",
        q: "¿Cómo publico una promoción en Facebook e Instagram?",
        a: [
          "En la promoción, toca «Publicar». Elige dónde (Facebook, Instagram o las dos), las fotos de sus productos y el texto: gestorIA lo arma con el precio y hasta cuándo, y tú lo cambias. Después «Publicar ahora» o «Programar…» para elegir el día y la hora.",
          "La publicación lleva el link de la promoción en tu vitrina, y con él gestorIA cuenta quién entró, escribió y compró. Sale la primera foto que elijas. En Instagram el texto dice «Link en el perfil», porque ahí los links del texto no se pueden tocar. Una publicación normal no cuesta.",
          "Lo ya publicado no cambia solo si cambias el precio de la promoción, y no se borra cuando la promoción termina: eso se decide en tu página.",
        ],
        needs: "settings",
        screen: "promociones",
      },
      {
        id: "promocion-meta-apagado",
        q: "¿Por qué la promoción dice «Apagado» y no me deja publicar?",
        a: [
          "Publicar y anunciar se encienden según los permisos que le diste a gestorIA al conectar tu página, no con un interruptor. Si tu conexión es solo para mensajes, la promoción lo dice. Entra a Integraciones, a Messenger o Instagram: en «Lo que dejaste hacer a gestorIA» ves qué permisos tiene, «Permitir publicar» lo da aparte y la cuenta de anuncios (en Messenger) se elige de una lista con «Guardar la cuenta».",
          "Mientras tanto, «Copiar el texto» y «Descargar la imagen» sirven siempre: publicas tú y el link de la promoción igual cuenta quién entra y compra.",
        ],
        needs: "settings",
        screen: "promociones",
      },
      {
        id: "promocion-anuncio-meta",
        q: "¿Cómo creo un anuncio de una promoción y quién lo paga?",
        a: [
          "Primero publica la promoción. Luego «Crear un anuncio»: elige qué quieres lograr (que entren a tu vitrina o que te escriban por WhatsApp), el presupuesto total, desde qué día hasta cuál, la edad y a quiénes se muestra. «Enviar a Meta» lo manda; «Guardar sin enviar» lo deja para después.",
          "Meta te cobra a ti, en tu cuenta de anuncios y con el medio de pago que tienes allá. gestorIA no cobra, no recibe ni adelanta ese dinero. Meta revisa el anuncio antes de mostrarlo y puede tardar o rechazarlo; un anuncio rechazado no gasta y se corrige y se envía otra vez.",
          "El anuncio nunca dura más que la promoción. Si la promoción termina o se acaban sus unidades, gestorIA lo pausa solo y anota por qué; con «Pausar» y «Volver a encender» lo manejas tú.",
        ],
        needs: "settings",
        screen: "promociones",
      },
      {
        id: "promocion-balance-meta",
        q: "¿Cómo sé si el anuncio valió la pena?",
        a: [
          "En la promoción está el balance: cuánto gastó, cuántas personas lo vieron y lo tocaron, cuántas escribieron, cuántas compraron y cuánto vendió. Si el gasto viene en la moneda de tu tienda, dice cuánto vendiste por cada sol de anuncio.",
          "Cada número dice de dónde sale: lo de Meta (gasto, lo vieron, lo tocaron) llega con atraso de hasta 48 horas y es aproximado; lo de gestorIA (entraron, escribieron, compraron, vendió) es exacto y sale de tus pedidos pagados.",
        ],
        needs: "reports.view",
        screen: "promociones",
      },
      {
        id: "promocion-meta-duda",
        q: "Dice «No sabemos si se publicó»: ¿qué hago?",
        a: [
          "Meta no respondió a tiempo y gestorIA no vuelve a enviar solo, para no publicar dos veces. Mira tu página o tu Instagram y toca «Sí se publicó» o «No está: publicar otra vez». Con un anuncio pasa igual: míralo en tu cuenta de anuncios y di si está.",
        ],
        needs: "settings",
        screen: "promociones",
      },
    ],
  },
]

/**
 * Las preguntas de la pantalla de Argos (sus campañas), que espera su pantalla: lo que va entre «»
 * es lo que dirá. Entran a `HELP_GUIDE` (y su pantalla a `HELP_SCREENS`) en el mismo cambio que la
 * pantalla; hasta entonces no se sugieren ni viajan a Ariadna, porque la guía dice solo lo que hay.
 */
export const ARGOS_HELP_WAITING: HelpGroup = {
  id: "argos",
  title: "Argos",
  faqs: [
    {
      id: "argos-que-manda",
      q: "¿Cómo decido qué manda Argos?",
      a: [
        "No hace falta decidir cada mensaje: Argos elige solo a quién escribirle y por qué, con cuentas fijas sobre las compras de cada clienta, y se lo encarga a Sofi, que le escribe con su nombre y su talla, conversa y vende. La clienta habla con Sofi.",
        "En Argos, «Lo que hará» muestra cada campaña con a cuántas clientas va, el mensaje de ejemplo y quiénes quedan fuera y por qué; «Lo que hizo», lo que ya quedó escrito, y «Campañas», cómo le fue a cada una.",
        "Cada campaña «Sale solo» de entrada. Si quieres verla antes, elige «Pedirme permiso» y espera tu sí. Para que no salga, «Pausar». También puedes quitar a una clienta de un encargo antes de que se escriba.",
        "En «Reglas» pones cuántos mensajes recibe cada clienta por semana y por mes (de entrada, 1 y 4, sumando todas las campañas; los avisos de sus pedidos, como el recordatorio de su carrito sin pagar, no cuentan), el horario en que Sofi escribe. Si una clienta entra en dos campañas, va la primera de la lista. A una clienta no se le ofrece lo mismo en dos campañas dentro de 14 días.",
      ],
      needs: "argos.decide",
      screen: "reportes",
    },
    {
      id: "argos-como-salen",
      q: "¿Cuándo salen los mensajes de Argos?",
      a: [
        "Argos sigue el horario y los topes de la tienda. Si la clienta escribió en las últimas 24 horas, Sofi puede responder en el chat. Pasadas las 24 horas se necesita una plantilla. Mientras WhatsApp esté desconectado no sale nada, y lo escrito en ese tiempo no se envía al volver a conectar: revisa la Bandeja y escríbele de nuevo.",
      ],
      needs: "reports.view",
      screen: "reportes",
    },
  ],
}

/** Los textos que dirá la pantalla de Argos: lo que la guía que espera pone entre «». */
export const ARGOS_SCREEN_WORDS = [
  "Lo que hizo",
  "Lo que hará",
  "Campañas",
  "Reglas",
  "Pausar",
  "Pedirme permiso",
  "Sale solo",
] as const

/** Los roles del equipo, en el orden en que se nombran. Soporte no es del equipo: no se nombra. */
const TEAM_ROLES = ["owner", "admin", "sales"] as const

/** «Dueño, Administrador y Ventas»: los roles del equipo que tienen ese permiso. */
export function whoCan(permission: StorePermission): string {
  const names = TEAM_ROLES.filter((role) => can(role, permission)).map((role) => ROLE_NAMES[role])
  if (names.length <= 1) return names[0] ?? ""
  return `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`
}

/* ---------- Lo que la Ayuda muestra y lo que Ariadna lee ---------- */

const SCREEN_KEYS = Object.keys(HELP_SCREENS) as HelpScreen[]
const FAQS = HELP_GUIDE.flatMap((group) => group.faqs)

/** Lo que dice cuando no responde. */
export const HELP_WORDS = {
  notInGuide: "Esto no está en la guía, y no quiero inventarlo.",
  cannotSearch: "Ahora no puedo buscar bien en la guía.",
  doubt: "No estoy segura de qué preguntas. ¿Es alguna de estas?",
} as const

/** Una respuesta de la guía como la muestra el panel común (`helpReply` de la Ayuda). */
export interface HelpAnswerText {
  topicId: string
  where: string
  text: string
  /** Su pantalla en la tienda, solo si el rol de quien pregunta la abre. */
  path: string | null
  /** Si su rol no puede hacerlo: a quién pedírselo. */
  restriction: string | null
}

/** Lo que responde la Ayuda, con la forma del panel común (`helpReply` de `@shared/ui-patterns`). */
export interface HelpReplyBody {
  askId: string
  kind: "guia" | "duda" | "nada" | "datos"
  say: string | null
  written: string | null
  answers: HelpAnswerText[]
  blockers: { text: string; where: string | null; path: string | null }[]
  choices: { question: string; where: string }[]
  /** gestorIA no tiene un agente de las cifras en la Ayuda. */
  argos: false
  argosNote: null
  basedOn: string
}

/** Los paneles que la web puede decir que están abiertos (`#<panel>` en la ruta). */
const PANELS = new Set<string>(
  Object.values(HELP_SCREENS).flatMap((screen) => ("panel" in screen ? [screen.panel] : [])),
)

/**
 * La ruta dentro de la tienda, sin lo que va tras `?` o `#`: `/s/<id>/orders` → `/orders`.
 * Un panel de la guía abierto en esa pantalla queda (`/catalog/<id>#probar-como-clienta`).
 */
export function storePath(path: string, storeId: string): string {
  const base = `/s/${storeId}`
  const bare = path.split(/[?#]/, 1)[0] ?? ""
  const panel = path.split("#", 2)[1] ?? ""
  const inside = bare === base || bare.startsWith(`${base}/`) ? bare.slice(base.length) : bare
  const shown = (inside.startsWith("/") ? inside : `/${inside}`).slice(0, 160)
  return PANELS.has(panel) ? `${shown}#${panel}` : shown
}

/** Si la ruta está en la pantalla (`$productId` vale por cualquier parte): ella o algo dentro. */
function within(path: string, screen: string): boolean {
  if (screen === "/") return path === "/"
  const want = screen.split("/")
  const have = path.split("/")
  if (have.length < want.length) return false
  return want.every((part, i) => (part.startsWith("$") ? Boolean(have[i]) : part === have[i]))
}

/**
 * Cuán precisa es una pantalla: primero sus partes fijas y, a igual número, lo largo. Así
 * `/catalog/import` gana a `/catalog/$productId` para la ruta de «Cargar muchos».
 */
function precision(screen: string): number {
  const fixed = screen.split("/").filter((part) => part !== "" && !part.startsWith("$")).length
  return fixed * 1000 + screen.length
}

/**
 * La pantalla de la guía de una ruta dentro de la tienda: la más precisa que la contiene. Con un
 * panel abierto (`#probar-como-clienta`), la del panel.
 */
export function helpScreenOf(path: string): HelpScreen | null {
  const [bare = "", panel = null] = path.split("#", 2)
  let found: HelpScreen | null = null
  for (const key of SCREEN_KEYS) {
    const screen = HELP_SCREENS[key]
    const own = "panel" in screen ? screen.panel : null
    if (own && own !== panel) continue
    if (!within(bare, screen.path)) continue
    // El panel abierto gana a su pantalla; entre iguales, la más precisa.
    const foundPanel = found !== null && "panel" in HELP_SCREENS[found]
    const better =
      !found ||
      (own !== null && !foundPanel) ||
      ((own !== null) === foundPanel &&
        precision(screen.path) > precision(HELP_SCREENS[found].path))
    if (better) found = key
  }
  return found
}

/** El nombre de la pantalla y hasta tres preguntas suyas que el rol de quien la abre puede hacer. */
export function helpScreenView(
  seat: StoreSeat,
  path: string,
): { title: string | null; suggestions: string[] } {
  const screen = helpScreenOf(path)
  if (!screen) return { title: null, suggestions: [] }
  // Las de la misma ruta y el mismo panel: la ficha y «Probar como clienta» tienen las suyas.
  const panelOf = (key: HelpScreen) => {
    const s = HELP_SCREENS[key]
    return "panel" in s ? s.panel : null
  }
  return {
    title: HELP_SCREENS[screen].label,
    suggestions: FAQS.filter(
      (faq) =>
        HELP_SCREENS[faq.screen].path === HELP_SCREENS[screen].path &&
        panelOf(faq.screen) === panelOf(screen) &&
        (faq.forWhoCannot
          ? !can(seat, faq.needs) && can(seat, HELP_SCREENS[screen].opens)
          : can(seat, faq.needs)),
    )
      .slice(0, 3)
      .map((faq) => faq.q),
  }
}

/** La guía entera para Ariadna: un tema por pantalla, con sus preguntas. Nada de la tienda. */
export function helpTopics(): HelpGuideTopic[] {
  return SCREEN_KEYS.map((key) => {
    const screen = HELP_SCREENS[key]
    return {
      id: key,
      path: screen.path,
      title: screen.label,
      // Los apartados de Configuración cuelgan de ella en el menú.
      parent: screen.path.startsWith("/settings") ? "Configuración" : null,
      purpose: screen.purpose,
      terms: [...screen.terms],
      faqs: FAQS.filter((faq) => faq.screen === key).map((faq) => ({
        id: faq.id,
        q: faq.q,
        a: faq.a.join("\n\n"),
      })),
    }
  })
}

/** «Con tu rol (Ventas) no se puede: …», si el rol no tiene el permiso. */
function restrictionFor(seat: StoreSeat, needs: StorePermission): string | null {
  if (can(seat, needs)) return null
  const many = TEAM_ROLES.filter((role) => can(role, needs)).length > 1
  return `Con tu rol (${ROLE_NAMES[seat]}) no se puede: pídeselo a quien sí puede. ${many ? "Lo pueden hacer" : "Lo puede hacer"}: ${whoCan(needs)}.`
}

/**
 * La pantalla en la tienda, si el rol la abre. La de un producto (`$productId`) no tiene un
 * enlace fijo: lleva a donde se elige, la parte de la ruta antes del producto.
 */
function pathFor(seat: StoreSeat, storeId: string, screen: HelpScreen): string | null {
  const { path: full, opens } = HELP_SCREENS[screen]
  if (!can(seat, opens)) return null
  // Una ruta con su parte variable lleva a lo de antes de ella (la ficha, al Catálogo).
  const path = full.split("/$")[0] || "/"
  return `/s/${storeId}${path === "/" ? "" : path}`
}

function isScreen(id: string): id is HelpScreen {
  return Object.hasOwn(HELP_SCREENS, id)
}

/** Lo que la guía dice de un id de Ariadna (`faq:<id>` o `tema:<id>`) para ese rol; nulo si no es de la guía. */
export function helpAnswerFor(
  seat: StoreSeat,
  storeId: string,
  ref: string,
): HelpAnswerText | null {
  const at = ref.indexOf(":")
  const kind = ref.slice(0, at)
  const id = ref.slice(at + 1)
  if (kind === "faq") {
    const faq = FAQS.find((one) => one.id === id)
    if (!faq) return null
    return {
      topicId: faq.screen,
      where: HELP_SCREENS[faq.screen].label,
      text: faq.a.join("\n\n"),
      path: pathFor(seat, storeId, faq.screen),
      restriction: restrictionFor(seat, faq.needs),
    }
  }
  if (kind === "tema" && isScreen(id)) {
    const screen = HELP_SCREENS[id]
    return {
      topicId: id,
      where: screen.label,
      text: screen.purpose,
      path: pathFor(seat, storeId, id),
      restriction: restrictionFor(seat, screen.opens),
    }
  }
  return null
}

/** Una opción de la duda: tocarla pregunta su texto tal cual. */
function choiceFor(ref: string): { question: string; where: string } | null {
  const id = ref.slice(ref.indexOf(":") + 1)
  if (ref.startsWith("faq:")) {
    const faq = FAQS.find((one) => one.id === id)
    return faq ? { question: faq.q, where: HELP_SCREENS[faq.screen].label } : null
  }
  if (ref.startsWith("tema:") && isScreen(id)) {
    const { label } = HELP_SCREENS[id]
    return { question: `¿Para qué sirve ${label}?`, where: label }
  }
  return null
}

function reply(
  kind: HelpReplyBody["kind"],
  parts: Partial<HelpReplyBody> & { askId: string },
): HelpReplyBody {
  return {
    kind,
    say: null,
    written: null,
    answers: [],
    blockers: [],
    choices: [],
    argos: false,
    argosNote: null,
    basedOn: "",
    ...parts,
  }
}

function guideReply(askId: string, answers: HelpAnswerText[], written: string | null) {
  const places = [...new Set(answers.map((answer) => answer.where))]
  return reply("guia", {
    askId,
    written,
    answers,
    basedOn: `La guía de gestorIA: ${places.join(" y ")}.`,
  })
}

/**
 * Lo que respondió Ariadna (solo ids de esta guía) hecho texto para el rol de quien preguntó:
 * cada respuesta con su pantalla, si la abre, y a quién pedírselo, si su rol no puede.
 */
export function helpReplyOf(
  answer: HelpAskAnswer,
  seat: StoreSeat,
  storeId: string,
): HelpReplyBody {
  const { askId } = answer
  if (answer.verdict === "seguro") {
    const answers = answer.shown
      .map((ref) => helpAnswerFor(seat, storeId, ref))
      .filter((one): one is HelpAnswerText => one !== null)
    if (answers.length > 0) return guideReply(askId, answers, answer.written)
  }
  if (answer.verdict === "duda") {
    const choices = answer.offered
      .map(choiceFor)
      .filter((one): one is { question: string; where: string } => one !== null)
    if (choices.length > 0) return reply("duda", { askId, say: HELP_WORDS.doubt, choices })
  }
  if (answer.verdict === "datos") {
    const path = pathFor(seat, storeId, "reportes")
    if (path)
      return reply("datos", {
        askId,
        say: "Eso es de las cifras de tu tienda, y no está en la guía. Las ves en Reportes.",
        answers: [{ topicId: "reportes", where: "Reportes", text: "", path, restriction: null }],
      })
    return reply("datos", {
      askId,
      say: `Eso es de las cifras de tu tienda, y no está en la guía. Pídeselo a quien ve Reportes: ${whoCan("reports.view")}.`,
    })
  }
  return reply("nada", { askId, say: HELP_WORDS.notInGuide })
}

/** Para comparar una pregunta con las de la guía: sin tildes, signos ni mayúsculas. */
function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

/**
 * Sin Ariadna (sin el acuerdo, o la administración no respondió): una pregunta que es
 * exactamente una de la guía se responde tal cual, sin modelo; cualquier otra, no se inventa.
 */
export function helpReplyWithoutAriadna(
  question: string,
  seat: StoreSeat,
  storeId: string,
  askId: string,
): HelpReplyBody {
  const asked = plain(question)
  const faq = FAQS.find((one) => plain(one.q) === asked)
  const answer = faq ? helpAnswerFor(seat, storeId, `faq:${faq.id}`) : null
  if (answer) return guideReply(askId, [answer], null)
  return reply("nada", { askId, say: HELP_WORDS.cannotSearch })
}
