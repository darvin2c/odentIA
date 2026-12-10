import type { MyStore } from "./api"
import type { CaseStep } from "./return-cases"
import { CONFIG_PATH } from "./settings"
import type { DeliveryType } from "./store"

/**
 * Lo que la pantalla sabe de Inicio (lienzo «gestorIA como odentIA», tableros 5 y 16): lo arma el
 * servidor (`apps/api/src/home.ts`) con la hora de la tienda y los permisos de quien lo abre.
 * Aquí solo se dice con palabras: ninguna cifra se calcula en la pantalla.
 */

export type ToDoItem =
  | {
      kind: "payment"
      when: "now"
      orderId: string
      number: string
      customer: string
      amountCents: number
      method: string
      byLink: boolean
      at: string
      /** El pago que se confirma: dos capturas del mismo pedido son dos líneas. */
      paymentId: string
      /** El total del pedido y lo ya confirmado, para decir cuánto pide el pedido. */
      totalCents: number
      confirmedCents: number
      /** El repartidor que la mandó desde la puerta (gestorIA Reparto); null si no. */
      atDoor?: string | null
      /** Espera hace más de 30 minutos: se destaca (nunca se anula sola). */
      late?: boolean
      /** Llegó a un pedido de una relámpago que ya venció y se anuló: se decide a mano. */
      expired?: boolean
    }
  /** Lo pagado que falta devolver: un pago doble o de más, o lo de un pedido anulado. */
  | {
      kind: "refund_due"
      when: "today"
      orderId: string
      number: string
      customer: string
      cents: number
      cancelled: boolean
    }
  /** Pagado, pidió factura y nadie la emitió: «Facturar» abre el pedido con sus datos. */
  | {
      kind: "invoice"
      when: "today"
      orderId: string
      number: string
      customer: string
      totalCents: number
    }
  | {
      kind: "not_delivered"
      when: "now"
      orderId: string
      number: string
      customer: string
      reason: string
      missedAt: string
      deliverOn: string | null
    }
  | {
      kind: "same"
      when: "today"
      reason: "telefono" | "nombre"
      a: { id: string; name: string }
      b: { id: string; name: string }
      more: number
    }
  | {
      kind: "cash"
      when: "today"
      courierId: string | null
      /** null: cobrado en la tienda, sin repartidor. */
      courier: string | null
      cents: number
      payments: number
      /** Cuántos pedidos trae de vuelta (no los quiso o no pagó). */
      returns: number
    }
  | { kind: "stock"; when: "today"; orderId: string; number: string; customer: string }
  /** Está «Preparando» y se sabe con quién sale: se empaca en el cajón del pedido. */
  | {
      kind: "pack"
      when: "today"
      orderId: string
      number: string
      customer: string
      deliveryType: DeliveryType
      courier: string | null
      agency: string | null
      slot: string | null
      deliverOn: string | null
    }
  /** Empacado para la agencia: falta dejarlo ahí y anotar su número de envío. */
  | {
      kind: "shipping"
      when: "today"
      orderId: string
      number: string
      customer: string
      agency: string | null
      deliverOn: string | null
    }
  /** Sale hoy en reparto propio y gestorIA no encontró a nadie libre: lo elige una persona. */
  | {
      kind: "courier"
      when: "today"
      orderId: string
      number: string
      customer: string
      zone: string | null
      slot: string | null
      deliverOn: string | null
    }
  /**
   * Sale un día que la tienda marcó como feriado (se anotó antes): «Pasar a otro día», con el
   * primero que reparte ya propuesto (`openDay`, del servidor).
   */
  | {
      kind: "holiday"
      when: "today"
      orderId: string
      number: string
      customer: string
      holiday: string
      deliverOn: string
      openDay: string
    }
  /**
   * Un cambio o una devolución que le toca a quien mira (aprobar, decidir la excepción, «Ya llegó»,
   * revisar o devolver el dinero): abre el cajón del pedido entregado con el caso.
   */
  | {
      kind: "return_case"
      when: "now"
      caseId: string
      /** El pedido entregado. */
      orderId: string
      /** El pedido del cambio, si ya se aprobó. */
      exchangeId: string | null
      /** El número del entregado («0147»). */
      number: string
      customer: string
      step: CaseStep
      /** El texto del botón: «Aprobar», «Decidir», «Ya llegó», «Revisar», «Ya lo devolví»… */
      label: string
      /** «Cambio», «Cambio por falla» o «Devolución». */
      title: string
      /** La línea del caso, ya armada: «Cambio de Andrea: 37 → 38…». */
      text: string
      /** La foto del producto que vuelve. */
      photoId: string | null
      at: string
    }
  /** Un reclamo que Sofi anotó como tema: lo mira una persona y lo cierra con lo que se resolvió. */
  | {
      kind: "topic"
      when: "today"
      topicId: string
      orderId: string | null
      number: string | null
      customer: string | null
      reason: string
      said: string | null
      photoId: string | null
      at: string
    }
  /**
   * Lo que Sofi no supo de un producto (tablero 12): «Responder». Varias iguales son una línea
   * («3 clientas»). Lo que Ventas propuso guardar, para quien cambia la ficha: «Revisar y guardar».
   */
  | {
      kind: "question"
      when: "today"
      productId: string
      product: string
      question: string
      ids: string[]
      people: number
      customer: string | null
      /** Cada persona que la hizo, con su nombre y su canal: siempre se la nombra. */
      askers: {
        conversationId: string
        customer: string | null
        channel: string
        askedAt: string
      }[]
      askedAt: string
      proposed: { id: string; answer: string } | null
    }
  | {
      kind: "restock"
      when: "no_rush"
      productId: string
      product: string
      variant: string
      people: number
    }

/**
 * Lo de Argos en «Te toca», solo para quien decide (`ArgosToDo` de `apps/api/src/argos-view.ts`):
 * las campañas que esperan el sí. null para los demás:
 * Ventas no ve nada de Argos ni de costos.
 */
export interface ArgosToDo {
  waiting: { campaigns: number; briefs: number } | null
}

export type ArgosLine = { kind: "argos_si"; campaigns: number; briefs: number }

/** Las líneas de Argos en «Te toca», en su orden: lo que espera el sí y, luego, el tope. */
export function argosLines(argos: ArgosToDo | null | undefined): ArgosLine[] {
  if (!argos) return []
  const lines: ArgosLine[] = []
  if (argos.waiting && argos.waiting.briefs > 0)
    lines.push({
      kind: "argos_si",
      campaigns: argos.waiting.campaigns,
      briefs: argos.waiting.briefs,
    })
  return lines
}

/** «2 campañas esperan tu sí · 5 clientas». */
export function argosWaitingText(line: Extract<ArgosLine, { kind: "argos_si" }>): string {
  const campaigns = Math.max(line.campaigns, 1)
  return `${plural(campaigns, "campaña espera", "campañas esperan")} tu sí · ${plural(line.briefs, "clienta", "clientas")}. Lo demás sale solo.`
}

/** «Lo que hará» de la pantalla de Argos, donde se da el sí. */
export const ARGOS_PLAN_SEARCH = { view: "planned" } as const

export type SetupStep =
  | "details"
  | "catalog"
  | "payments"
  | "deliveries"
  | "chats"
  | "sofi"
  | "team"
export type SetupStepState = "hecho" | "falta" | "saltado" | "pronto"

export interface SetupFacts {
  country: string | null
  taxRegime: string | null
  productsWithStock: number
  payments: string[]
  deliveries: string[]
  chats: boolean | null
  triedSofi: boolean
  members: number
  invitations: number
}

export interface StoreHome {
  today: string
  figures: {
    /** Null: quien lo ve no ve los totales del día. */
    collected: { cents: number; payments: number } | null
    toConfirm: { payments: number; cents: number | null }
    due: { orders: number; cents: number } | null
    leaves: { orders: number; missed: number }
  }
  toDo: ToDoItem[]
  /**
   * Lo que espera a otras pantallas: los chats, hasta la Bandeja (no se dibujan); lo de Argos, para
   * quien decide.
   */
  waiting: { chats: unknown[]; argos?: ArgosToDo | null }
  /** Null: ya quedó lista, o quien lo ve no configura la tienda. */
  setup: {
    steps: { step: SetupStep; state: SetupStepState; skippable: boolean; sells: boolean }[]
    facts: SetupFacts
  } | null
}

export const HOME_KEY = (storeId: string) => ["inicio", storeId]

/** Lo de «Te toca» que es de un pedido: abre el cajón de ese pedido con lo que toca. */
export type OrderToDo = Extract<ToDoItem, { orderId: string }>

/** Un reclamo de «Te toca»: abre su cajón, con el pedido si tiene. */
export type TopicToDo = Extract<ToDoItem, { kind: "topic" }>

/** Lo de «Te toca» que va en tarjeta y abre el cajón: lo de un pedido y los reclamos. */
export type CardToDo = OrderToDo | TopicToDo

/** Si una línea de «Te toca» va en tarjeta (abre el cajón) o en su línea (Caja, reponer…). */
export const isCard = (item: ToDoItem): item is CardToDo =>
  item.kind === "topic" || "orderId" in item

/** «?from=home»: el apartado que se abrió desde los primeros pasos ofrece volver. */
export const FROM_HOME = { from: "home" } as const

/** «Buenos días», «Buenas tardes» o «Buenas noches», con la hora de la tienda. */
export function greeting(timeZone: string, now = new Date()): string {
  let hour = now.getHours()
  try {
    hour =
      Number(
        new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" })
          .formatToParts(now)
          .find((p) => p.type === "hour")?.value,
      ) % 24
  } catch {
    // Una zona que el navegador no conoce: la hora de este equipo.
  }
  if (hour >= 5 && hour < 12) return "Buenos días"
  if (hour >= 12 && hour < 19) return "Buenas tardes"
  return "Buenas noches"
}

/** «Miércoles 26 de noviembre», del día de la tienda («2026-11-26»). */
export function longDay(day: string): string {
  const date = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)))
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("es-PE", { ...options, timeZone: "UTC" }).format(date)
  const weekday = part({ weekday: "long" })
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${part({ day: "numeric" })} de ${part({ month: "long" }).toLowerCase()}`
}

/** El primer nombre de la persona, para saludarla. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? ""
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** «Yape, Plin y Efectivo al recibir». */
export function listText(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ""
  return `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`
}

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(["es"], { type: "region" }).of(code) ?? code
  } catch {
    return code
  }
}

export interface StepView {
  title: string
  /** Cómo va, con lo que ya está guardado. */
  detail: string
  /** Su botón: abre el apartado donde se hace. Sin él, todavía no se puede. */
  action: { label: string; path: string } | null
}

/** Lo que dice cada paso y a dónde lleva, con lo guardado. */
export function stepView(
  step: SetupStep,
  state: SetupStepState,
  facts: SetupFacts,
  store: Pick<MyStore, "name" | "timeZone">,
): StepView {
  const done = state === "hecho"
  const go = (label: string, path: string) => ({ label: done ? "Revisar" : label, path })
  switch (step) {
    case "details":
      return {
        title: "Datos de la tienda",
        detail: facts.country
          ? `${store.name} · ${countryName(facts.country)} · hora de ${(store.timeZone.split("/").at(-1) ?? store.timeZone).replaceAll("_", " ")}`
          : "El país de tu tienda y su hora, con la que se cuenta «hoy».",
        action: go("Completar", `${CONFIG_PATH}/details`),
      }
    case "catalog":
      return {
        title: "Tu catálogo",
        detail: done
          ? `${plural(facts.productsWithStock, "producto", "productos")} con su stock.`
          : "Tus productos con su stock: Sofi vende lo que tienes. También se suben de una vez con «Subir una hoja».",
        action: go("Agregar productos", "/catalog"),
      }
    case "payments":
      return {
        title: "Medios de pago",
        detail: done
          ? listText(facts.payments)
          : "Cómo te pagan: billetera, transferencia o al recibir.",
        action: go("Agregar un medio", `${CONFIG_PATH}/payment-methods`),
      }
    case "deliveries":
      return {
        title: "Entregas y zonas",
        detail: done
          ? listText(facts.deliveries)
          : "Tu reparto, el recojo en la tienda o la agencia, con su precio por zona.",
        action: go("Agregar una forma", `${CONFIG_PATH}/delivery`),
      }
    case "chats":
      return {
        title: "Conectar los chats",
        detail:
          state === "pronto"
            ? "WhatsApp, Instagram y Messenger en gestorIA. Muy pronto: mientras tanto, vende con tu celular y anota los pedidos aquí."
            : done
              ? "Tus chats llegan a gestorIA."
              : "WhatsApp, Instagram y Messenger en gestorIA.",
        action: null,
      }
    case "sofi":
      return {
        title: "Probar a Sofi",
        detail:
          state === "saltado"
            ? "Lo saltaste: vendes sin Sofi."
            : done
              ? "Ya le escribiste como una clienta."
              : "Escríbele como una clienta y mira cómo vende con tus precios y tu stock.",
        action: go("Probar a Sofi", "/sofi"),
      }
    case "team":
      return {
        title: "Invitar al equipo",
        detail:
          state === "saltado"
            ? "Lo saltaste: atiendes tú."
            : done
              ? facts.members > 1
                ? `${plural(facts.members, "persona", "personas")} en tu equipo${facts.invitations ? `, y ${plural(facts.invitations, "invitación", "invitaciones")} por aceptar` : ""}.`
                : `${plural(facts.invitations, "invitación", "invitaciones")} por aceptar.`
              : "Quien atiende contigo, con su rol. Si trabajas sola, sáltalo.",
        action: go("Invitar", `${CONFIG_PATH}/team`),
      }
  }
}

export const WHEN_TITLES = { now: "Ahora", today: "Hoy", no_rush: "Sin apuro" } as const

/** «Te toca» en sus tres tiempos, en orden, sin los que quedan vacíos. */
export function byWhen(items: ToDoItem[]): { when: ToDoItem["when"]; items: ToDoItem[] }[] {
  return (["now", "today", "no_rush"] as const)
    .map((when) => ({ when, items: items.filter((item) => item.when === when) }))
    .filter((group) => group.items.length > 0)
}

/** La pregunta de «¿Es la misma clienta?», con lo que las parece iguales. */
export function sameText(item: Extract<ToDoItem, { kind: "same" }>): string {
  const more =
    item.more > 0 ? ` Hay ${plural(item.more, "pareja más", "parejas más")} por mirar.` : ""
  return item.reason === "nombre" && item.a.name === item.b.name
    ? `¿Las dos fichas de ${item.a.name} son la misma clienta?${more}`
    : `¿${item.b.name} es la misma clienta que ${item.a.name}? Tienen ${item.reason === "telefono" ? "el mismo teléfono" : "el mismo nombre"}.${more}`
}
