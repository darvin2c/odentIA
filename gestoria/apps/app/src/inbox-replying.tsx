import { Button, Checkbox } from "@shared/ui"
import { useId } from "react"
import { channels } from "./inbox-chat"

/** El mensaje marcado al que se responde: su id para citarlo y lo que dijo, para mostrarlo. */
export type Replying = { messageId: string; text: string }

/**
 * Lo que la respuesta lleva además del texto: la cita del mensaje marcado y, si la casilla
 * está marcada y se puede, que la respuesta quede en lo que sabe Sofi.
 */
export function replyExtras(
  replying: Replying | null,
  teachable: boolean,
  teach: boolean,
): { replyTo?: string; teachSofi?: true } {
  if (!replying) return {}
  return { replyTo: replying.messageId, ...(teachable && teach ? { teachSofi: true } : {}) }
}

/**
 * «Respondes a …» sobre la caja de respuesta. Si es lo que Sofi no supo y la persona puede
 * cambiar a Sofi (Configuración), la casilla «Que Sofi lo sepa para todas», marcada de entrada.
 */
/** Los canales donde la respuesta sale citando el mensaje (WhatsApp `context`, Meta `reply_to`). */
const QUOTES = new Set<string>(["whatsapp", "instagram", "messenger"])

export function ReplyingTo({
  name,
  channel,
  replying,
  teachable,
  teach,
  onTeach,
  onRemove,
}: {
  name: string | null
  channel: keyof typeof channels
  replying: Replying
  teachable: boolean
  teach: boolean
  onTeach: (next: boolean) => void
  onRemove: () => void
}) {
  const teachId = useId()
  return (
    <div className="flex items-start gap-2 rounded-xl border-l-[3px] border-primary/60 bg-primary/5 px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <span className="block text-xs font-semibold text-foreground/80">
          Respondes a {name ?? "la clienta"}
        </span>
        <span className="line-clamp-2 text-muted-foreground">{replying.text}</span>
        {!QUOTES.has(channel) ? (
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {channels[channel]} no muestra la cita: en tu respuesta dile a qué le respondes.
          </span>
        ) : null}
        {teachable ? (
          <label
            htmlFor={teachId}
            className="mt-2 flex cursor-pointer items-start gap-2 text-foreground"
          >
            <Checkbox
              id={teachId}
              checked={teach}
              onCheckedChange={(next) => onTeach(next === true)}
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium">Que Sofi lo sepa para todas</span>
              <span className="block text-xs text-muted-foreground">
                Queda en Sofi › «Lo que sabe», con las preguntas que le enseña la tienda. Ahí se
                cambia o se quita.
              </span>
            </span>
          </label>
        ) : null}
      </div>
      <Button size="sm" variant="ghost" className="min-h-11 shrink-0 sm:min-h-8" onClick={onRemove}>
        Quitar
      </Button>
    </div>
  )
}
