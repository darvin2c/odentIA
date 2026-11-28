// Mapa de la web, enlaces a la aplicación y textos que se repiten en varias páginas.
import { ARM_PATH } from "./arm"
import { GUIDES, GUIDES_PATH, guidePath } from "./guides"
import { giftOf, type Pricing } from "./pricing"
import { DEFAULT_DOMAIN, ofProduct, WORDS } from "./product"

const domain = import.meta.env.VITE_BASE_DOMAIN || DEFAULT_DOMAIN
const port = import.meta.env.VITE_BASE_PORT ? `:${import.meta.env.VITE_BASE_PORT}` : ""

/** El título y la descripción de la portada de cada web; /llms.txt abre con la misma descripción. */
export const HOME_META = ofProduct({
  dental: {
    title: "odentIA · ARM dental: Agentic Relationship Management con IA",
    description:
      "El ARM (Agentic Relationship Management) para clínicas dentales, nacido agéntico: WhatsApp, Instagram, correo y más en una sola ficha por persona, con agentes de IA que agendan, documentan la consulta y traen de vuelta a tus pacientes.",
  },
  medical: {
    title: "latidIA · ARM médico: Agentic Relationship Management con IA",
    description:
      "El ARM (Agentic Relationship Management) para consultorios médicos, nacido agéntico: WhatsApp, Instagram, correo y más en una sola ficha por persona, con agentes de IA que agendan, ordenan la consulta que dictas y traen de vuelta a tus pacientes.",
  },
  optical: {
    title: "vistIA · ARM para ópticas: Agentic Relationship Management con IA",
    description:
      "El ARM (Agentic Relationship Management) para ópticas, nacido agéntico: WhatsApp, Instagram, correo y más en una sola ficha por cliente, con agentes de IA que agendan el examen de la vista, recuerdan los controles y traen de vuelta a tus clientes. Caja e inventario por sede.",
  },
})

/** La cuenta de la clínica vive en el panel; la web solo enlaza a registrarse e ingresar. */
export const registerUrl = `https://app.${domain}${port}/register`
export const loginUrl = `https://app.${domain}${port}/login`
export const contactEmail = `hola@${domain}`
export const privacyEmail = `privacidad@${domain}`
/** Donde la clínica envía sus datos para la carga inicial (carta de bienvenida, `clinic-import-letter.ts`). */
export const supportEmail = `soporte@${domain}`
/**
 * El WhatsApp de ventas del Grupo Sallca, uno para todas las apps (`VITE_SALES_WHATSAPP`, E.164).
 * Sin él, la web no muestra el botón. Abre el chat con el mensaje ya escrito de esta web: por ese
 * texto la administración sabe de qué app le hablan. Es el mismo de `salesWhatsAppText` de los
 * servicios («Hola, quiero información de latidIA»): si cambia uno, cambia el otro (lo vigila
 * `admin-chat-app.test.ts` de los servicios).
 */
export function salesWhatsAppHref(phone: string | undefined, name: string): string | null {
  const digits = (phone ?? "").trim()
  if (!/^\+[1-9][0-9]{6,14}$/.test(digits)) return null
  return `https://wa.me/${digits.slice(1)}?text=${encodeURIComponent(`Hola, quiero información de ${name}`)}`
}
export const salesWhatsApp = salesWhatsAppHref(import.meta.env.VITE_SALES_WHATSAPP, WORDS.name)
/** La solicitud de la lista de espera (Fundadores) va a la ruta pública de la API, en api.<dominio>. */
export const waitlistApiUrl = `https://api.${domain}${port}/api/public/founders/waitlist`
/** El correo que se deja en el aviso de una guía (ADR 0216): la misma ruta pública. */
export const guideContactApiUrl = `https://api.${domain}${port}/api/public/founders/contact`

/**
 * La llamada a la acción de toda la web, con el regalo del plan que se
 * muestra (Fundadores, issue 165). Mientras se entra por invitación lleva a
 * la lista de espera; con el alta abierta, al registro.
 */
export function ctaOf(pricing: Pricing): { href: string; label: string } {
  const gift = giftOf(pricing)
  return pricing.signupMode === "invitacion"
    ? { href: "/solicitar-invitacion", label: gift ? `Pide tus ${gift}` : "Solicita tu invitación" }
    : { href: registerUrl, label: gift ? `Obtén ${gift} de crédito` : "Crear mi cuenta" }
}

export type NavLink = { href: string; label: string }

/** Una fila de un menú desplegable: una línea de lo que hay y, en los agentes, su color (sobre claro). */
export type MenuItem = NavLink & { text: string; color?: string }

/** La página del inventario de cada web: la usan el menú, el pie, los enlaces y `PAGES.inventario`. */
export const inventoryHref = ofProduct({
  dental: "/inventario-dental",
  medical: "/inventario-medico",
  optical: "/inventario-para-opticas",
})

/** Un menú desplegable de la cabecera; `all` lleva a la página que reúne todo (`short`, en el teléfono). */
export type NavMenu = { items: MenuItem[]; all?: NavLink & { short: string }; columns?: 1 | 2 }

/** Una entrada de la cabecera: un enlace o, con `menu`, un desplegable. */
export type NavEntry = NavLink & { menu?: NavMenu }

/** Los agentes de cada web (lienzo del paso 3, tablero 1): su color y lo que hace cada uno. En vistIA
 * son dos: Clío no dicta en una óptica. */
const agentsMenu: NavMenu = ofProduct<NavMenu>({
  dental: {
    items: [
      { href: "/agentes/recepcion", label: "Sofi · recepción", text: "Responde, informa y agenda por todos tus canales, a cualquier hora.", color: "#0e7490" },
      { href: "/agentes/asistente-clinico", label: "Clío · consulta", text: "Dictas la consulta y prepara la nota, el odontograma y el presupuesto.", color: "#1f9d7a" },
      { href: "/agentes/administrador", label: "Argos · administración", text: "Trae de vuelta a tus pacientes y responde lo que le preguntes de tu clínica.", color: "#c98a1c" },
    ],
    all: { href: "/agentes", label: "Los tres juntos, en un caso de principio a fin", short: "Los tres juntos" },
  },
  medical: {
    items: [
      { href: "/agentes/recepcion", label: "Sofi · recepción", text: "Responde a cualquier hora, agenda y reconoce una urgencia.", color: "#0e7490" },
      { href: "/agentes/asistente-clinico", label: "Clío · consulta", text: "Dictas y ordena la consulta: signos vitales, examen, receta y descanso.", color: "#1f9d7a" },
      { href: "/agentes/administrador", label: "Argos · administración", text: "Trae de vuelta a tus pacientes y responde lo que le preguntes.", color: "#c98a1c" },
    ],
    all: { href: "/agentes", label: "Los tres juntos, en una consulta de principio a fin", short: "Los tres juntos" },
  },
  optical: {
    items: [
      { href: "/agentes/recepcion", label: "Sofi · recepción", text: "Responde por todos tus canales, a cualquier hora, y agenda el examen de la vista.", color: "#0e7490" },
      { href: "/agentes/administrador", label: "Argos · administración", text: "Recuerda citas, invita al control y responde lo que le preguntes de tu óptica.", color: "#c98a1c" },
    ],
    all: { href: "/agentes", label: "Los dos juntos, de la primera pregunta al control", short: "Los dos juntos" },
  },
})

/** «El sistema»: lo que tiene la clínica, el consultorio o la óptica, en dos columnas. Todas las webs lo
 * llevan en el mismo lugar de la cabecera, para llegar a cada parte en un toque. */
const systemMenu: NavMenu = ofProduct<NavMenu>({
  dental: {
    columns: 2,
    items: [
      { href: "/historia-clinica-y-odontograma", label: "Historia y odontograma", text: "Odontograma en herradura, periodontograma y cada atención en orden." },
      { href: "/odontograma-digital", label: "Odontograma", text: "Toca la pieza y queda dibujado, de adultos y de niños." },
      { href: "/periodontograma-digital", label: "Periodontograma", text: "Seis sitios por pieza y las cuentas salen solas." },
      { href: "/radiografias-y-tomografia", label: "Radiografías y tomografía", text: "Ábrelas en la ficha: brillo, medidas y comparar. Sin instalar nada." },
      { href: "/buscador", label: "Buscador", text: "Escribe un nombre o lo que buscas y llegas en un toque." },
      { href: "/presupuestos-dentales", label: "Presupuestos", text: "Opciones claras con los precios de tu tarifario." },
      { href: "/agenda-odontologica", label: "Agenda", text: "Por odontólogo y unidad dental, con recordatorios solos." },
      { href: "/caja-y-cobros", label: "Caja y cobros", text: "Cobros, adelantos y el cierre de caja con su hoja." },
      { href: inventoryHref, label: "Inventario", text: "Lotes, vencimientos y compras por sede." },
      { href: "/reportes", label: "Reportes con Argos", text: "Lo que te deja el mes, y pregúntale lo que quieras saber." },
      { href: "/portal-del-paciente", label: "Su enlace", text: "Tu paciente reserva y ve su cita y sus papeles." },
      { href: "/varias-sedes", label: "Varias sedes", text: "Cada sede con su agenda y su caja; tú lo ves todo junto." },
      { href: "/seguridad", label: "Seguridad", text: "Cada rol ve solo lo suyo." },
    ],
  },
  medical: {
    columns: 2,
    items: [
      { href: "/historia-clinica-electronica", label: "Historia clínica y signos vitales", text: "Examen por sistemas, antecedentes y su presión en el tiempo." },
      { href: "/radiografias-y-ecografias", label: "Radiografías y ecografías", text: "Las que trae la persona, en su historia: brillo, zoom y comparar." },
      { href: "/buscador", label: "Buscador", text: "Escribe un nombre o lo que buscas y llegas en un toque." },
      { href: "/receta-y-descanso-medico", label: "Receta y descanso médico", text: "Avisa embarazo y alergias; el descanso, firmado y numerado." },
      { href: "/agenda-medica", label: "Agenda y controles", text: "Por sala y por médico, con controles que se repiten." },
      { href: "/caja-y-cobros", label: "Caja y varias sedes", text: "Cada consulta cobrada, en cada sede." },
      { href: inventoryHref, label: "Inventario", text: "Lotes, vencimientos y compras por sede." },
      { href: "/reportes", label: "Reportes con Argos", text: "Lo que te deja el mes, y pregúntale lo que quieras saber." },
      { href: "/portal-del-paciente", label: "Su enlace", text: "Tu paciente ve su cita, sus datos y sus papeles." },
      { href: "/seguridad", label: "Seguridad y datos de salud", text: "Cada rol ve solo lo suyo." },
    ],
  },
  optical: {
    columns: 2,
    items: [
      { href: "/agenda-para-opticas", label: "Agenda y controles", text: "Por sala de examen y optómetra, con recordatorios y el control que se repite." },
      { href: "/historia-clinica-electronica", label: "Examen, receta e historia", text: "El examen de la vista en pantalla, la receta de lentes y las pruebas del ojo." },
      { href: "/pedidos-de-lentes", label: "Pedidos de lentes", text: "Vendes con adelanto y sigues cada pedido hasta entregarlo, con su aviso." },
      { href: "/caja-y-cobros", label: "Caja y sedes", text: "Cobra el examen y lo que vendes, sede por sede." },
      { href: inventoryHref, label: "Inventario", text: "Lotes, vencimientos y compras por sede." },
      { href: "/reportes", label: "Reportes con Argos", text: "Lo que te deja el mes, y pregúntale lo que quieras saber." },
      { href: "/portal-del-cliente", label: "Su enlace y portal", text: "Tu cliente cambia su cita sin llamar y tiene sus documentos en su portal." },
      { href: "/buscador", label: "Buscador", text: "Escribe un nombre o lo que buscas y llegas en un toque." },
      { href: "/seguridad", label: "Seguridad", text: "Recepción, optómetra, caja, ventas y taller: cada rol ve solo lo suyo." },
    ],
  },
})

/** Adónde lleva «El sistema» al tocarlo: la primera parte de cada producto. */
const systemHref = ofProduct({
  dental: "/historia-clinica-y-odontograma",
  medical: "/historia-clinica-electronica",
  optical: "/agenda-para-opticas",
})

/** La misma cabecera en todas las webs: Agentes, El sistema, Omnicanal y Precios. */
export const mainNav: NavEntry[] = [
  { href: "/agentes", label: "Agentes", menu: agentsMenu },
  { href: systemHref, label: "El sistema", menu: systemMenu },
  { href: "/omnicanal", label: "Omnicanal" },
  { href: "/precios", label: "Precios" },
]

export const footerGroups: { title: string; links: NavLink[] }[] = ofProduct({
  dental: [
    {
      title: "Agentes",
      links: [
        { href: "/agentes", label: "Los tres agentes" },
        { href: ARM_PATH, label: "Compáranos" },
        { href: "/agentes/recepcion", label: "Sofi · recepción" },
        { href: "/agentes/asistente-clinico", label: "Clío · consulta" },
        { href: "/agentes/administrador", label: "Argos · administración" },
      ],
    },
    {
      title: "Omnicanal",
      links: [
        { href: "/omnicanal", label: "Todos los canales" },
        { href: "/whatsapp-para-clinicas-dentales", label: "WhatsApp para clínicas" },
      ],
    },
    {
      title: "El sistema",
      links: [
        { href: "/agenda-odontologica", label: "Agenda" },
        { href: "/historia-clinica-y-odontograma", label: "Historia y odontograma" },
        { href: "/odontograma-digital", label: "Odontograma" },
        { href: "/pe/odontograma-nts-188", label: "Odontograma NTS 188 (Perú)" },
        { href: "/periodontograma-digital", label: "Periodontograma" },
        { href: "/radiografias-y-tomografia", label: "Radiografías y tomografía" },
        { href: "/buscador", label: "Buscador" },
        { href: "/presupuestos-dentales", label: "Presupuestos" },
        { href: "/caja-y-cobros", label: "Caja y cobros" },
        { href: inventoryHref, label: "Inventario" },
        { href: "/portal-del-paciente", label: "Su enlace" },
        { href: "/reportes", label: "Reportes" },
        { href: "/varias-sedes", label: "Varias sedes" },
      ],
    },
    {
      title: "odentIA",
      links: [
        { href: "/precios", label: "Precios" },
        { href: "/seguridad", label: "Seguridad" },
        { href: "/contacto", label: "Habla con nosotros" },
      ],
    },
    // Las guías (ADR 0216), solo en odentIA: latidIA y vistIA no las tienen todavía.
    {
      title: "Guías",
      links: [...GUIDES.map((guide) => ({ href: guidePath(guide), label: guide.menu })), { href: GUIDES_PATH, label: "Todas las guías" }],
    },
  ],
  medical: [
    {
      title: "Agentes",
      links: [
        { href: "/agentes", label: "Los tres agentes" },
        { href: ARM_PATH, label: "Compáranos" },
        { href: "/agentes/recepcion", label: "Sofi · recepción" },
        { href: "/agentes/asistente-clinico", label: "Clío · consulta" },
        { href: "/agentes/administrador", label: "Argos · administración" },
      ],
    },
    {
      title: "El sistema",
      links: [
        { href: "/historia-clinica-electronica", label: "Historia clínica y signos vitales" },
        { href: "/radiografias-y-ecografias", label: "Radiografías y ecografías" },
        { href: "/buscador", label: "Buscador" },
        { href: "/receta-y-descanso-medico", label: "Receta y descanso médico" },
        { href: "/agenda-medica", label: "Agenda y controles" },
        { href: "/caja-y-cobros", label: "Caja y varias sedes" },
        { href: inventoryHref, label: "Inventario" },
        { href: "/reportes", label: "Reportes" },
        { href: "/portal-del-paciente", label: "Su enlace" },
      ],
    },
    {
      title: WORDS.name,
      links: [
        { href: "/omnicanal", label: "Omnicanal y WhatsApp" },
        { href: "/precios", label: "Precios" },
        { href: "/seguridad", label: "Seguridad" },
        { href: "/solicitar-invitacion", label: "Pide tu invitación" },
        { href: "/contacto", label: "Habla con nosotros" },
      ],
    },
  ],
  optical: [
    {
      title: "Agentes",
      links: [
        { href: "/agentes", label: "Los dos agentes" },
        { href: ARM_PATH, label: "Compáranos" },
        { href: "/agentes/recepcion", label: "Sofi · recepción" },
        { href: "/agentes/administrador", label: "Argos · administración" },
      ],
    },
    {
      title: "El sistema",
      links: [
        { href: "/agenda-para-opticas", label: "Agenda y controles" },
        { href: "/historia-clinica-electronica", label: "Examen, receta e historia" },
        { href: "/pedidos-de-lentes", label: "Pedidos de lentes" },
        { href: "/caja-y-cobros", label: "Caja y sedes" },
        { href: inventoryHref, label: "Inventario" },
        { href: "/reportes", label: "Reportes" },
        { href: "/portal-del-cliente", label: "Su enlace y portal" },
        { href: "/buscador", label: "Buscador" },
      ],
    },
    {
      title: WORDS.name,
      links: [
        { href: "/omnicanal", label: "Omnicanal y WhatsApp" },
        { href: "/precios", label: "Precios" },
        { href: "/seguridad", label: "Seguridad" },
        { href: "/solicitar-invitacion", label: "Pide tu invitación" },
        { href: "/contacto", label: "Habla con nosotros" },
      ],
    },
  ],
})

/** Dónde se habla con una persona: la página de contacto de cada web. */
export const contactHref = "/contacto"

export const legalLinks: NavLink[] = [
  { href: "/terminos", label: "Términos" },
  { href: "/privacidad", label: "Privacidad" },
  { href: "/cookies", label: "Cookies" },
  { href: "/encargo-de-tratamiento", label: "Encargo de tratamiento" },
  { href: "/subencargados", label: "Subencargados" },
  { href: "/aviso-legal", label: "Aviso legal" },
  { href: "/pe/libro-de-reclamaciones", label: "Libro de reclamaciones (Perú)" },
]

/** Colores de cada agente: sobre fondo oscuro y sobre fondo claro. */
// `light` es el color del agente como texto sobre claro: pasa 4,5:1 sobre el blanco y el gris de la web
// (el verde #1f9d7a y el ámbar #c98a1c de los dibujos daban 3,2 y 2,8:1).
export const AGENT_COLORS = {
  recepcion: { dark: "#4fc3d7", light: "#0e7490" },
  clinico: { dark: "#a6f0d8", light: "#1f7f63" },
  administrador: { dark: "#f5c46b", light: "#8f6210" },
} as const
