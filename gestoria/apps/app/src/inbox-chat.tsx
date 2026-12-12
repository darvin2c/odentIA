import { cn } from "@shared/ui"
import { Globe } from "lucide-react"

/** Un chat de la lista de la Bandeja, como lo da `GET /api/stores/:id/inbox`. */
export type Chat = {
  explicitlyLinked: boolean
  customerId: string | null
  canReply: boolean
  /** La cuenta del canal sigue conectada: sin poder responder, el chat es solo historial. */
  accountConnected?: boolean
  lastCustomerAt: string | null
  id: string
  channel: "whatsapp" | "instagram" | "messenger" | "web"
  name: string | null
  handler: "sofi" | "person"
  preview: string | null
  updatedAt: string
  assignedToMe: boolean
  assignedTo: string | null
  reason: string | null
  /** Los mensajes de la clienta que esperan a una persona (lo que Sofi le dejó o no supo). */
  marks?: number
  /** Lo que la clienta pagó y espera que alguien lo confirme (céntimos); 0 si nada. */
  pendingPaymentCents?: number
  closedAt: string | null
}

export type Draft = { text: string; id: string; template?: { name: string; language: string } }

export const channels = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  web: "Web",
} as const

export const groups = ["Te esperan", "Sofi atiende", "Cerradas"] as const
export type Group = (typeof groups)[number]

/** Te espera si lo atiende el equipo o si hay un mensaje marcado para una persona, aunque Sofi siga. */
export const groupOf = (chat: Chat): Group =>
  chat.closedAt
    ? "Cerradas"
    : chat.handler === "person" || (chat.marks ?? 0) > 0
      ? "Te esperan"
      : "Sofi atiende"

/** Las 24 horas desde su último mensaje: fuera de ellas solo sale un mensaje aprobado. */
export const outsideWindowOf = (chat: Chat) =>
  !chat.lastCustomerAt || Date.now() - Date.parse(chat.lastCustomerAt) >= 86_400_000

/** «RQ» de «Rosa Quispe»; sin nombre, la inicial del canal. */
export function initials(name: string | null, channel: Chat["channel"]) {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean)
  if (!words.length) return channels[channel].slice(0, 1)
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? (words.at(-1)?.[0] ?? "") : "")).toUpperCase()
}

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** La hora si es de hoy; «ayer»; si no, el día: lo que se lee en la lista de un vistazo. */
export function whenShort(iso: string) {
  const at = new Date(iso)
  const diff = Math.round((day(new Date()) - day(at)) / 86_400_000)
  if (diff <= 0) return at.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })
  if (diff === 1) return "ayer"
  return at.toLocaleDateString("es", { day: "numeric", month: "short" })
}

/** «Hoy», «Ayer» o «lunes 8 de diciembre»: el separador de días de la conversación. */
export function dayWords(iso: string) {
  const at = new Date(iso)
  const diff = Math.round((day(new Date()) - day(at)) / 86_400_000)
  if (diff === 0) return "Hoy"
  if (diff === 1) return "Ayer"
  const words = at.toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" })
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Hasta cuándo se le puede escribir sin mensaje aprobado (24 horas desde su último mensaje), o
 * con `plus` 0 la hora misma, dicha como se dice: «hoy, 5:03 p. m.», «mañana, …».
 */
export function untilWords(iso: string, plus = 86_400_000) {
  const at = new Date(Date.parse(iso) + plus)
  const diff = Math.round((day(at) - day(new Date())) / 86_400_000)
  const time = at.toLocaleTimeString("es", { hour: "numeric", minute: "2-digit" })
  const label =
    diff === 0
      ? "hoy"
      : diff === 1
        ? "mañana"
        : diff === -1
          ? "ayer"
          : at.toLocaleDateString("es", { day: "numeric", month: "long" })
  return `${label}, ${time}`
}

/** El canal como lo reconoce quien vende: su marca, en su color, siempre con su nombre al lado o en `title`. */
export function ChannelIcon({
  channel,
  className,
}: {
  channel: Chat["channel"]
  className?: string
}) {
  const props = {
    viewBox: "0 0 24 24",
    className: cn("size-4 shrink-0", className),
  } as const
  if (channel === "whatsapp")
    return (
      <svg
        {...props}
        aria-hidden="true"
        fill="currentColor"
        className={cn(props.className, "text-[#25d366]")}
      >
        <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 1 1-4.2 15.3l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zM8.5 7.3c-.2 0-.5.1-.7.4-.3.3-1 1-1 2.3s1 2.7 1.2 2.9c.1.2 2 3.1 4.9 4.2 2.4.9 2.9.7 3.4.7.5-.1 1.7-.7 1.9-1.4.2-.6.2-1.2.2-1.3-.1-.1-.3-.2-.6-.4l-1.9-.9c-.3-.1-.5-.1-.7.2l-.9 1.1c-.2.2-.3.2-.6.1-.3-.2-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5.3-.5c.1-.2 0-.4 0-.5L9.6 7.7c-.2-.4-.4-.4-.6-.4h-.5z" />
      </svg>
    )
  if (channel === "instagram")
    return (
      <svg
        aria-hidden="true"
        {...props}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className={cn(props.className, "text-[#e1306c]")}
      >
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
      </svg>
    )
  if (channel === "messenger")
    return (
      <svg
        {...props}
        aria-hidden="true"
        fill="currentColor"
        className={cn(props.className, "text-[#0084ff]")}
      >
        <path d="M12 2C6.4 2 2 6.1 2 11.6c0 2.9 1.2 5.4 3.2 7.1v3.3l3-1.7c1.2.3 2.4.5 3.8.5 5.6 0 10-4.1 10-9.6S17.6 2 12 2zm1 12.9-2.5-2.7-5 2.7 5.5-5.8 2.6 2.7 4.9-2.7-5.5 5.8z" />
      </svg>
    )
  return (
    <Globe {...props} aria-hidden="true" className={cn(props.className, "text-muted-foreground")} />
  )
}
