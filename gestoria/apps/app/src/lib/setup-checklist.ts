import { TAX_COUNTRY } from "../../../api/src/store-rules"
import type { MyStore } from "./api"
import type { SetupFacts } from "./home"
import { CONFIG_PATH } from "./settings"

/**
 * «Lo que falta» en el menú de la tienda (tablero 09 del lienzo «gestorIA · Crear tu tienda»,
 * decisiones A, B y C):
 * - A: los 5 pasos esenciales («Crear tu tienda», «Sube tu primer producto», «Cómo cobras y
 *   entregas», «Conecta tu WhatsApp» y «Tu RUC, o dime que aún no»). «Tu marca» no frena ventas y
 *   sigue en Configuración.
 * - B: en computadora vive solo en el espacio libre del menú lateral; en el celular, arriba en
 *   Inicio.
 * - C: «Conecta tu WhatsApp» solo aparece cuando la conexión con WhatsApp esté lista
 *   (`facts.chats !== null`); mientras tanto son 4 pasos en Perú (3 fuera del Perú, donde no se
 *   pide RUC).
 * - Todo se tacha solo con lo que el sistema ya guardó; nunca se marca a mano.
 */

export type ChecklistStepId = "store" | "catalog" | "sell" | "whatsapp" | "ruc"

export interface ChecklistItem {
  id: ChecklistStepId
  label: string
  done: boolean
  /** Ruta dentro de la tienda (`/catalog`, `/settings/payment-methods`…); null para «Crear tu tienda». */
  path: string | null
  /** Rutas donde este paso se resalta como activo en el menú. */
  activePaths: readonly string[]
  /** Línea de ayuda que se muestra al llegar desde «Lo que falta». */
  hint: string
}

export function buildSetupChecklist(
  facts: SetupFacts,
  store: Pick<MyStore, "country">,
): ChecklistItem[] {
  const items: ChecklistItem[] = [
    {
      id: "store",
      label: "Crear tu tienda",
      done: true,
      path: null,
      activePaths: [],
      hint: "",
    },
    {
      id: "catalog",
      label: "Sube tu primer producto",
      done: facts.productsWithStock > 0,
      path: "/catalog",
      activePaths: ["/catalog"],
      hint: "con un producto con foto, precio y tallas, Sofi ya puede venderlo.",
    },
    {
      id: "sell",
      label: "Cómo cobras y entregas",
      done: facts.payments.length > 0 && facts.deliveries.length > 0,
      path:
        facts.payments.length === 0
          ? `${CONFIG_PATH}/payment-methods`
          : `${CONFIG_PATH}/delivery`,
      activePaths: [`${CONFIG_PATH}/payment-methods`, `${CONFIG_PATH}/delivery`],
      hint:
        facts.payments.length === 0
          ? "elige cómo te pagan (Yape, Plin, transferencia o al recibir) y tus formas de entrega."
          : "elige cómo entregas tus pedidos (reparto propio, recojo en tienda o agencia).",
    },
  ]

  // Decisión C: solo se muestra cuando la conexión de WhatsApp esté lista (`CHATS_READY`).
  if (facts.chats !== null) {
    items.push({
      id: "whatsapp",
      label: "Conecta tu WhatsApp",
      done: facts.chats === true,
      path: `${CONFIG_PATH}/integrations/whatsapp`,
      activePaths: [`${CONFIG_PATH}/integrations/whatsapp`, `${CONFIG_PATH}/integrations`],
      hint: "conecta el número de tu tienda para que tus chats lleguen a la Bandeja.",
    })
  }

  // El RUC es solo de Perú (tablero 06: fuera del Perú no se pide).
  const country = facts.country ?? store.country
  if (country === TAX_COUNTRY) {
    items.push({
      id: "ruc",
      label: "Tu RUC, o dime que aún no",
      done: facts.taxRegime !== null,
      path: `${CONFIG_PATH}/details`,
      activePaths: [`${CONFIG_PATH}/details`],
      hint: "no frena tus ventas. Con él, tus reportes separan el IGV si tu régimen lo cobra.",
    })
  }

  return items
}

export function checklistProgress(items: readonly ChecklistItem[]): {
  done: number
  total: number
  complete: boolean
} {
  const done = items.filter((item) => item.done).length
  return { done, total: items.length, complete: items.length > 0 && done === items.length }
}

/** Comprueba si la ruta actual dentro de la tienda (`/catalog`, `/settings/details`) corresponde al paso. */
export function isChecklistItemActive(item: ChecklistItem, insidePath: string): boolean {
  if (item.done || item.activePaths.length === 0) return false
  return item.activePaths.some(
    (prefix) => insidePath === prefix || insidePath.startsWith(`${prefix}/`),
  )
}

/* ------------------------------------------- Preferencia de comprimido/abierto por persona */

const COLLAPSED_PREFIX = "gestoria.lo-que-falta.comprimido"
const READY_TOAST_PREFIX = "gestoria.lo-que-falta.lista-vista"

export function readChecklistCollapsed(userId: string): boolean {
  try {
    return window.localStorage.getItem(`${COLLAPSED_PREFIX}.${userId}`) === "1"
  } catch {
    return false
  }
}

export function saveChecklistCollapsed(userId: string, collapsed: boolean): void {
  try {
    window.localStorage.setItem(`${COLLAPSED_PREFIX}.${userId}`, collapsed ? "1" : "0")
  } catch {
    // Sin almacenamiento, sigue funcionando en memoria.
  }
}

export function wasReadyToastShown(userId: string, storeId: string): boolean {
  try {
    return window.localStorage.getItem(`${READY_TOAST_PREFIX}.${userId}.${storeId}`) === "1"
  } catch {
    return false
  }
}

export function markReadyToastShown(userId: string, storeId: string): void {
  try {
    window.localStorage.setItem(`${READY_TOAST_PREFIX}.${userId}.${storeId}`, "1")
  } catch {
    // Nada que guardar.
  }
}
