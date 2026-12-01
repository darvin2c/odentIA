import { type CardToDo, firstName } from "./home"
import { dayName, type OrderDetail } from "./orders"
import type { ReturnCase } from "./return-cases"

/**
 * Lo que toca hacer con un pedido, dicho una sola vez para Inicio, «Te toca · N» de Pedidos, la
 * fila de la lista, la página del pedido y su cajón (lienzo de Pedidos, tableros 4 y 6). Qué toca
 * y a quién lo decide el servidor (`toDoIn` y `orderToDoIn` de `apps/api/src/inicio.ts`); aquí
 * solo se dice con palabras y se elige qué abre su botón. Ningún botón actúa: todos abren el
 * cajón «pedido + lo que toca», donde se confirma.
 */

/** Lo que se hace en el cajón del pedido: lo que toca o una corrección del ⋯. */
export type OrderAction =
  | "confirm"
  | "pack"
  | "courier"
  | "shipped"
  | "shipping"
  | "delivered"
  | "not_delivered"
  | "reschedule"
  | "notify"
  | "change"
  | "cancel"
  | "undo"
  | "proof"
  | "link"
  /** Pedir un cambio o una devolución de un pedido entregado (el ⋯). */
  | "request_return"
  /** Lo que toca en un cambio o una devolución (`?case=`): el mismo nombre que su paso. */
  | "approve"
  | "decide"
  | "receive"
  | "review"
  | "refund"
  /** «Anotar la devolución»: el dinero que sobra de un pedido sin caso (un pago doble). */
  | "money_refund"
  /** La factura de la clienta: copiar sus datos, subir el PDF o corregirla. */
  | "invoice"
  /** «Pide factura» (el ⋯): anotar los datos de la factura que pidió. */
  | "invoice_request"
  /** «Volver a boleta»: se quita la factura anotada (el ⋯). */
  | "invoice_drop"
  /** Un reclamo (`?topic=`): su historia y «Cerrar el tema». */
  | "topic"
  /** El pago contra entrega: con cuánto paga (el vuelto) y perdonar el cargo del viaje. */
  | "pays_with"
  | "waive"
  /** «Revisé el pago con tarjeta»: lo que se vio en CulqiPanel de un cobro en duda (el ⋯). */
  | "settle_card"

export const ORDER_ACTIONS: readonly OrderAction[] = [
  "confirm",
  "pack",
  "courier",
  "shipped",
  "shipping",
  "delivered",
  "not_delivered",
  "reschedule",
  "notify",
  "change",
  "cancel",
  "undo",
  "proof",
  "link",
  "request_return",
  "approve",
  "decide",
  "receive",
  "review",
  "refund",
  "money_refund",
  "invoice",
  "invoice_request",
  "invoice_drop",
  "topic",
  "pays_with",
  "waive",
  "settle_card",
]

export interface Task {
  /** La frase de «Te toca: …», entera. */
  text: string
  /** El texto de su único botón. */
  button: string
  /** Lo que abre el botón en el cajón; null: solo abre el pedido (no hay nada que confirmar). */
  action: OrderAction | null
}

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** «Olva» de «Olva Courier»: el nombre corto de la agencia, para el botón. */
const shortAgency = (agency: string | null) => agency?.trim().split(/\s+/)[0] ?? "la agencia"

/** Lo que toca hacer con ese pedido (o ese reclamo), en una frase, con su botón. */
export function taskOf(item: CardToDo, money: (cents: number) => string, today: string): Task {
  // «mié, 9 dic» sin el punto de la abreviatura: va en medio o al final de una frase («… dic..»).
  const day = (date: string | null) => (date ? dayName(date, today).replace(/\.$/, "") : "hoy")
  switch (item.kind) {
    case "payment": {
      const who = first(item.customer)
      // Si la captura dice justo lo que falta, no se repiten las cifras (como el prototipo); si
      // no, se dicen las dos para mirarlas antes de abrir.
      const exact = item.amountCents === item.totalCents - item.confirmedCents
      // Lo que espera hace más de 30 minutos se dice primero: nadie lo revisó todavía.
      const late = item.late && !item.atDoor ? "Espera hace más de 30 minutos. " : ""
      // D15: pagó a un precio de relámpago cuando el pedido ya venció. Nada se acepta ni se cobra solo.
      if (item.expired)
        return {
          text:
            late +
            `${who} pagó ${money(item.amountCents)} por un pedido que venció: acéptalo a ese precio o devuélvelo.`,
          button: "Ver y decidir",
          action: "confirm",
        }
      return {
        text:
          late +
          (item.byLink
            ? `${who} pagó ${money(item.amountCents)} por el link y no coincide con el pedido: revísalo.`
            : item.atDoor
              ? `${first(item.atDoor)} está en la puerta de ${who}: confirma el ${item.method} de ${money(item.amountCents)}.`
              : exact
                ? `Confirma el ${item.method} de ${who}${item.confirmedCents > 0 ? " por lo que faltaba" : ""}: mira tu app y confirma lo que llegó.`
                : `Confirma el ${item.method} de ${who}: la captura dice ${money(item.amountCents)} y el pedido es ${money(item.totalCents)}${item.confirmedCents > 0 ? `; ya pagó ${money(item.confirmedCents)}` : ""}.`),
        button: "Ver y confirmar",
        action: "confirm",
      }
    }
    case "pack":
      return {
        text:
          item.deliveryType === "OnSitePickup"
            ? `Empácalo: ${first(item.customer)} lo recoge en la tienda.`
            : item.deliveryType === "ParcelService"
              ? `Empácalo para ${item.agency ?? "la agencia"}.`
              : `Empácalo: sale ${day(item.deliverOn)}${item.slot ? ` de ${item.slot}` : ""}${item.courier ? ` con ${item.courier}` : ""}.`,
        button: "Empacar",
        action: "pack",
      }
    case "shipping":
      return {
        text: `Déjalo en ${item.agency ?? "la agencia"} y anota su número de envío.`,
        button: `Anotar el N.º de ${shortAgency(item.agency)}`,
        action: "shipped",
      }
    case "courier":
      return {
        text: `Sale ${day(item.deliverOn)}${item.zone ? ` a ${item.zone}` : ""}${item.slot ? `, ${item.slot}` : ""}, y gestorIA no encontró un repartidor libre: otro repartidor, otra franja u otro día.`,
        button: "Elegir cómo sale",
        action: "courier",
      }
    case "not_delivered":
      return {
        text: `No se entregó${item.reason ? ` («${item.reason}»)` : ""}${item.deliverOn ? `: sale ${day(item.deliverOn)}` : ""}. Elige cuándo va.`,
        button: "Pasar a…",
        action: "reschedule",
      }
    case "holiday":
      return {
        text: `Quedó en un feriado (${item.holiday}): pásalo a otro día. El primero que repartes es ${day(item.openDay)}.`,
        button: "Pasar a otro día",
        action: "reschedule",
      }
    case "refund_due":
      return {
        text: item.cancelled
          ? `Se anuló con ${money(item.cents)} pagado: devuélveselo a ${first(item.customer)} y anota con qué.`
          : `${first(item.customer)} pagó ${money(item.cents)} de más: devuélveselo y anota con qué.`,
        button: "Anotar la devolución",
        action: "money_refund",
      }
    case "invoice":
      return {
        text: "Falta facturar: copia sus datos, factura en tu sistema y sube el PDF.",
        button: "Facturar",
        action: "invoice",
      }
    case "stock":
      return {
        text: "Está pagado y no alcanza el stock de lo que lleva: registra la entrada en el Catálogo antes de que salga.",
        button: "Ver el pedido",
        action: null,
      }
    // La línea del caso la arma el servidor con la política (`cardText`); su botón, también.
    case "return_case":
      return { text: item.text, button: item.label, action: item.step }
    case "topic":
      return {
        text: `Reclamo${item.customer ? ` de ${first(item.customer)}` : ""}${item.number ? ` (pedido ${item.number})` : ""}: ${item.reason.replace(/\.$/, "")}.${item.said ? ` «${item.said}»` : ""} Míralo y ciérralo con lo que se resolvió.`,
        button: "Ver el reclamo",
        action: "topic",
      }
  }
}

/**
 * Lo que pasa ahora cuando no le toca a quien mira: lo primero de «Lo que falta», o cómo terminó.
 * «Sigue solo» si lo mueve gestorIA, Sofi, la pasarela, la clienta o el repartidor; si lo mueve
 * otra persona del equipo (un pago que confirma quien puede), «Falta».
 */
export function followText(
  order: Pick<OrderDetail, "step" | "missing" | "cancelReason"> &
    Partial<Pick<OrderDetail, "cases">> & {
      /** Quién lo entregó, para «Entregado por Kevin». */
      courierName?: string | null
      agency?: string | null
      /** Su franja, para «Kevin lo recoge de 14–18 h». */
      slot?: { label: string } | null
    },
  /** El caso del pedido, si ya se leyó: dice su paso siguiente con quién y cuándo. */
  kase?: Pick<ReturnCase, "id" | "state" | "way" | "path" | "agency" | "customer">,
): {
  label: string
  text: string
} {
  if (order.step === "cancelled")
    return {
      label: "Sigue solo",
      text: order.cancelReason ? `Anulado: ${order.cancelReason}` : "Anulado.",
    }
  // Un entregado con su cambio o devolución dice cómo va: lo que espera a una persona es «Falta»;
  // el recojo y lo terminado siguen solos.
  const open = order.cases?.[0]
  if (order.step === "delivered" && open) {
    const what = open.kind === "exchange" ? "el cambio" : "la devolución"
    if (open.state === "closed") return { label: "Sigue solo", text: `${what} terminó.` }
    if (open.state === "rejected") return { label: "Sigue solo", text: `${what} no se hizo.` }
    const next = kase?.id === open.id ? caseNextText(kase) : null
    return {
      label: open.state === "approved" ? "Sigue solo" : "Falta",
      text: next ?? `${open.stage}.`,
    }
  }
  if (order.step === "delivered") {
    const by = order.courierName ?? order.agency
    return { label: "Sigue solo", text: by ? `Entregado por ${by}.` : "Entregado." }
  }
  // Un recojo (lienzo de Despachos, decisión 17): lo hace quien lo lleva, en la puerta.
  if (order.step === "to_pick_up")
    return {
      label: "Sigue solo",
      text: `${order.courierName ?? "Quien lo lleve"} lo recoge${order.slot ? ` de ${order.slot.label}` : ""} y le toma una foto.`,
    }
  const next = order.missing[0]
  if (!next) return { label: "Sigue solo", text: "Avanza solo." }
  if (next.actor === "person") return { label: "Falta", text: `${next.name}: ${next.text}` }
  // Con quién lo hace delante («Kevin marca «Salió»…»), salvo que el texto ya lo diga; lo de
  // gestorIA a una hora, con su hora («el viernes 28 a las 8 a. m., gestorIA pasa a…»).
  const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
  const said = next.text.startsWith(first(next.name))
    ? next.text
    : `${next.name} ${lower(next.text)}`
  const when = next.actor === "gestoria" && next.at ? `${lower(next.when)}, ` : ""
  return { label: "Sigue solo", text: `${when}${said}` }
}

/**
 * El paso siguiente del caso, con quién y cuándo (`path`): «Kevin lo recoge el dom 29 nov; al
 * llegar, pasa a «Te toca» para revisarlo.». Null si no hay uno por hacer.
 */
export function caseNextText(
  kase: Pick<ReturnCase, "way" | "path" | "agency" | "customer">,
): string | null {
  const now = kase.path.find((p) => p.status === "current")
  const next = now?.next
  if (!now || !next) return null
  if (now.step === "returning") {
    if (kase.way === "store")
      return `${firstName(kase.customer.name)} lo trae a la tienda; al llegar, se anota con «Ya llegó».`
    if (kase.way === "agency")
      return `Vuelve por ${next.name} (${next.when.charAt(0).toLowerCase()}${next.when.slice(1)}); al llegar, se anota con «Ya llegó».`
    const when = next.when === "Su día" ? "su día" : `el ${next.when}`
    return `${next.name} lo recoge ${when}; al llegar, pasa a «Te toca» para revisarlo.`
  }
  return `${now.label}: ${next.name}, ${next.when.charAt(0).toLowerCase()}${next.when.slice(1)}.`
}
