import type { OrderToDo } from "./inicio"
import { dayName, type OrderDetail } from "./pedidos"

/**
 * Lo que toca hacer con un pedido, dicho una sola vez para Inicio, «Te toca · N» de Pedidos, la
 * fila de la lista, la página del pedido y su cajón (lienzo de Pedidos, tableros 4 y 6). Qué toca
 * y a quién lo decide el servidor (`toDoIn` y `orderToDoIn` de `apps/api/src/inicio.ts`); aquí
 * solo se dice con palabras y se elige qué abre su botón. Ningún botón actúa: todos abren el
 * cajón «pedido + lo que toca», donde se confirma.
 */

/** Lo que se hace en el cajón del pedido: lo que toca o una corrección del ⋯. */
export type OrderAction =
  | "confirmar"
  | "empacar"
  | "repartidor"
  | "salio"
  | "envio"
  | "entregado"
  | "no_entregado"
  | "pasar"
  | "avisar"
  | "cambiar"
  | "anular"
  | "deshacer"
  | "captura"
  | "link"

export const ORDER_ACTIONS: readonly OrderAction[] = [
  "confirmar",
  "empacar",
  "repartidor",
  "salio",
  "envio",
  "entregado",
  "no_entregado",
  "pasar",
  "avisar",
  "cambiar",
  "anular",
  "deshacer",
  "captura",
  "link",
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

/** Lo que toca hacer con ese pedido, en una frase, con su botón. */
export function taskOf(item: OrderToDo, money: (cents: number) => string, today: string): Task {
  // «mié, 9 dic» sin el punto de la abreviatura: va en medio o al final de una frase («… dic..»).
  const day = (date: string | null) => (date ? dayName(date, today).replace(/\.$/, "") : "hoy")
  switch (item.kind) {
    case "pago": {
      const who = first(item.customer)
      // Si la captura dice justo lo que falta, no se repiten las cifras (como el prototipo); si
      // no, se dicen las dos para mirarlas antes de abrir.
      const exact = item.amountCents === item.totalCents - item.confirmedCents
      return {
        text: item.byLink
          ? `${who} pagó ${money(item.amountCents)} por el link y no coincide con el pedido: revísalo.`
          : exact
            ? `Confirma el ${item.method} de ${who}${item.confirmedCents > 0 ? " por lo que faltaba" : ""}: mira tu app y confirma lo que llegó.`
            : `Confirma el ${item.method} de ${who}: la captura dice ${money(item.amountCents)} y el pedido es ${money(item.totalCents)}${item.confirmedCents > 0 ? `; ya pagó ${money(item.confirmedCents)}` : ""}.`,
        button: "Ver y confirmar",
        action: "confirmar",
      }
    }
    case "empacar":
      return {
        text:
          item.deliveryType === "OnSitePickup"
            ? `Empácalo: ${first(item.customer)} lo recoge en la tienda.`
            : item.deliveryType === "ParcelService"
              ? `Empácalo para ${item.agency ?? "la agencia"}.`
              : `Empácalo: sale ${day(item.deliverOn)}${item.slot ? ` de ${item.slot}` : ""}${item.courier ? ` con ${item.courier}` : ""}.`,
        button: "Empacar",
        action: "empacar",
      }
    case "envio":
      return {
        text: `Déjalo en ${item.agency ?? "la agencia"} y anota su número de envío.`,
        button: `Anotar el N.º de ${shortAgency(item.agency)}`,
        action: "salio",
      }
    case "repartidor":
      return {
        text: `Sale ${day(item.deliverOn)}${item.zone ? ` a ${item.zone}` : ""}${item.slot ? `, ${item.slot}` : ""}, y gestorIA no encontró un repartidor libre: otro repartidor, otra franja u otro día.`,
        button: "Elegir cómo sale",
        action: "repartidor",
      }
    case "no_entregado":
      return {
        text: `No se entregó${item.reason ? ` («${item.reason}»)` : ""}${item.deliverOn ? `: sale ${day(item.deliverOn)}` : ""}. Elige cuándo va.`,
        button: "Pasar a…",
        action: "pasar",
      }
    case "feriado":
      return {
        text: `Quedó en un feriado (${item.holiday}): pásalo a otro día. El primero que repartes es ${day(item.openDay)}.`,
        button: "Pasar a otro día",
        action: "pasar",
      }
    case "stock":
      return {
        text: "Está pagado y no alcanza el stock de lo que lleva: registra la entrada en el Catálogo antes de que salga.",
        button: "Ver el pedido",
        action: null,
      }
  }
}

/**
 * Lo que pasa ahora cuando no le toca a quien mira: lo primero de «Lo que falta», o cómo terminó.
 * «Sigue solo» si lo mueve gestorIA, Sofi, la pasarela, la clienta o el repartidor; si lo mueve
 * otra persona del equipo (un pago que confirma quien puede), «Falta».
 */
export function followText(
  order: Pick<OrderDetail, "step" | "missing" | "cancelReason"> & {
    /** Quién lo entregó, para «Entregado por Kevin». */
    courierName?: string | null
    agency?: string | null
  },
): {
  label: string
  text: string
} {
  if (order.step === "anulado")
    return {
      label: "Sigue solo",
      text: order.cancelReason ? `Anulado: ${order.cancelReason}` : "Anulado.",
    }
  if (order.step === "entregado") {
    const by = order.courierName ?? order.agency
    return { label: "Sigue solo", text: by ? `Entregado por ${by}.` : "Entregado." }
  }
  const next = order.missing[0]
  if (!next) return { label: "Sigue solo", text: "Avanza solo." }
  if (next.actor === "persona") return { label: "Falta", text: `${next.name}: ${next.text}` }
  // Con quién lo hace delante («Kevin marca «Salió»…»), salvo que el texto ya lo diga; lo de
  // gestorIA a una hora, con su hora («el viernes 28 a las 8 a. m., gestorIA pasa a…»).
  const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
  const said = next.text.startsWith(first(next.name))
    ? next.text
    : `${next.name} ${lower(next.text)}`
  const when = next.actor === "gestoria" && next.at ? `${lower(next.when)}, ` : ""
  return { label: "Sigue solo", text: `${when}${said}` }
}

/** El pago de una línea «Ver y confirmar»: el cajón abre esa captura y no otra del pedido. */
export function pagoOf(item: OrderToDo | null): { pago?: string } {
  return item?.kind === "pago" ? { pago: item.paymentId } : {}
}
