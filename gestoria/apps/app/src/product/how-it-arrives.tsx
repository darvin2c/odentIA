import { readSpans, toPlain } from "@odentia/text-format"
import { Button, cn, FormattedText, Tabs, TabsContent, TabsList, TabsTrigger } from "@odentia/ui"
import { ChevronDown } from "lucide-react"
import { useState } from "react"

/*
 * «Cómo llega» (lienzo «La ficha del producto y la vitrina», tablero 04): un texto, tres llegadas.
 * Por WhatsApp con su formato; por Instagram o Messenger limpio, con «•» y sin lo tachado; en la
 * tienda en línea, con su formato bajo el precio. La tienda no elige nada: escribe una vez.
 */

const CHANNELS = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "instagram", label: "Instagram" },
  { id: "web", label: "Tienda en línea" },
] as const

function Bubble({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn("max-w-[92%] rounded-2xl rounded-tl-sm px-3 py-2 text-sm shadow-xs", className)}
    >
      {children}
    </div>
  )
}

export function HowItArrives({ text, name }: { text: string; name: string }) {
  const empty = !text.trim()
  return (
    <Tabs defaultValue="whatsapp" className="gap-3">
      <TabsList aria-label="Cómo llega" className="w-full">
        {CHANNELS.map((c) => (
          <TabsTrigger key={c.id} value={c.id} className="touch:h-11 min-w-0 flex-1 px-2">
            {c.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="whatsapp" className="rounded-xl bg-muted/60 p-3">
        {empty ? (
          <EmptyNote />
        ) : (
          <Bubble className="bg-card">
            <FormattedText value={text} className="space-y-1.5" />
          </Bubble>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Con negrita, cursiva, tachado y lista, igual que en la ficha.
        </p>
      </TabsContent>
      <TabsContent value="instagram" className="rounded-xl bg-muted/60 p-3">
        {empty ? (
          <EmptyNote />
        ) : (
          <Bubble className="bg-card">
            <p className="whitespace-pre-wrap">{toPlain(text, { dropStrike: true })}</p>
          </Bubble>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          Ahí no existe la negrita: llega limpio, con «•» en cada punto. Lo tachado no se manda. Lo
          mismo en Messenger.
        </p>
      </TabsContent>
      <TabsContent value="web" className="rounded-xl border bg-card p-4">
        <p className="font-semibold">{name || "Tu producto"}</p>
        {empty ? (
          <EmptyNote />
        ) : (
          <FormattedText value={text} className="mt-1 space-y-1.5 text-sm text-muted-foreground" />
        )}
        <p className="mt-2 text-xs text-muted-foreground">Con su formato, debajo del precio.</p>
      </TabsContent>
    </Tabs>
  )
}

function EmptyNote() {
  return (
    <p className="text-sm text-muted-foreground">
      Cuando escribas la descripción, aquí ves cómo le llega.
    </p>
  )
}

/** En una ficha angosta «Cómo llega» se abre debajo, a pedido. */
export function HowItArrivesToggle(props: { text: string; name: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-2 @4xl/ficha:hidden">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="touch:h-11 self-start"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Cómo llega
        <ChevronDown
          aria-hidden
          className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")}
        />
      </Button>
      {open ? <HowItArrives {...props} /> : null}
    </div>
  )
}

/** Si el texto tiene algo tachado. */
export const hasStrike = (text: string) =>
  readSpans(text).some((block) =>
    (block.kind === "paragraph" ? block.lines : block.items).some((line) =>
      line.some((span) => span.strike),
    ),
  )

const STRIKE_SEEN = "gestoria:tachado-visto"

/**
 * Lo tachado no llega por Instagram ni Messenger: se avisa ahí mismo, una sola vez (la constancia
 * de que se vio queda en el navegador). No frena nada.
 */
export function StrikeNotice({ text }: { text: string }) {
  const [seen, setSeen] = useState(() => {
    try {
      return localStorage.getItem(STRIKE_SEEN) === "1"
    } catch {
      return false
    }
  })
  if (seen || !hasStrike(text)) return null
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/40 bg-warning-soft px-3 py-2 text-sm"
    >
      <p className="min-w-0 flex-1">
        Lo tachado no llega por Instagram ni Messenger: ahí se manda sin esa parte.
      </p>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="touch:h-11"
        onClick={() => {
          try {
            localStorage.setItem(STRIKE_SEEN, "1")
          } catch {}
          setSeen(true)
        }}
      >
        Entendido
      </Button>
    </div>
  )
}
