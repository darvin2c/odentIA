import { cn } from "@odentia/ui/lib/utils"
import { Lock } from "lucide-react"
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react"
import { initials } from "../lib/storefront"
import "./storefront.css"
import { type SofiMood, SofiOrb } from "./sofi-orb"

export { SofiOrb, type SofiMood }

/**
 * Lo que enmarca la vitrina (prototipo aprobado, `storefront/frames.tsx`): la marca de la tienda,
 * la figura de Sofi, el celular y la ventana del navegador de la vista previa.
 */

/** El color de «Tu marca» para la vitrina; sin color, el de gestorIA. */
export function brandStyle(color: string | null): CSSProperties {
  const brand = color ?? "#ea580c"
  return { "--vv-brand": brand, "--brand": brand } as CSSProperties
}

/** El logo de la tienda; sin él, sus iniciales. */
export function Logo(props: { name: string; size?: number; src?: string | null }) {
  const { name, size = 38, src } = props
  return (
    <span className="logo" style={{ "--s": `${size}px` } as CSSProperties} aria-hidden>
      {src ? <img src={src} alt="" /> : initials(name)}
    </span>
  )
}

/** Sofi, la figura de la vitrina: el globo con ojos, del color de la tienda. */
export function SofiFig({ className, mood }: { className?: string; mood?: SofiMood }) {
  return (
    <span className={cn("sofi", className)}>
      <SofiOrb size={46} mood={mood} />
    </span>
  )
}

export function SofiMini({ size = 18, mood }: { size?: number; mood?: SofiMood }) {
  return <SofiOrb size={size} mood={mood} />
}

/**
 * Un celular: la pantalla de 390 px; si no cabe, se achica entero (como se vería). `bare`: llena
 * su caja (el panel de la prueba, que ya es angosto).
 */
export function PhoneFrame({
  children,
  height = 780,
  className,
  bare,
}: {
  children: ReactNode
  height?: number
  className?: string
  bare?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const el = box.current
    if (!el || bare) return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      setScale(Math.min(1, r.width / 414, r.height / (height + 24)))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [height, bare])
  if (bare)
    return (
      <div
        className={cn(
          "relative mx-auto h-full w-full max-w-[26rem] overflow-hidden rounded-2xl border bg-background shadow-sm",
          className,
        )}
      >
        {children}
      </div>
    )
  return (
    <div
      ref={box}
      className={cn(
        "flex min-h-0 w-full flex-1 items-start justify-center overflow-hidden",
        className,
      )}
    >
      <div style={{ width: 414 * scale, height: (height + 24) * scale }}>
        <div
          style={{
            width: 414,
            height: height + 24,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
          className="rounded-[52px] bg-[#191919] p-3 shadow-[0_40px_90px_-30px_rgb(0_0_0/0.55)]"
        >
          <div className="relative h-full w-full overflow-hidden rounded-[40px]">{children}</div>
        </div>
      </div>
    </div>
  )
}

/** Una ventana de navegador con la dirección: la página se dibuja a 1200 px y se achica. */
export function BrowserFrame({
  url,
  children,
  width = 1200,
}: {
  url: string
  children: ReactNode
  width?: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)
  const [h, setH] = useState(800)
  useEffect(() => {
    const el = box.current
    const page = inner.current
    if (!el || !page) return
    const ro = new ResizeObserver(() => {
      setScale(Math.min(1, el.clientWidth / width))
      setH(page.scrollHeight)
    })
    ro.observe(el)
    ro.observe(page)
    return () => ro.disconnect()
  }, [width])
  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-[0_30px_70px_-34px_rgb(0_0_0/0.45)]">
      <div className="flex items-center gap-3 border-b bg-muted/60 px-4 py-2.5">
        <span className="flex gap-1.5" aria-hidden>
          <i className="size-3 rounded-full bg-[#ff5f57]" />
          <i className="size-3 rounded-full bg-[#febc2e]" />
          <i className="size-3 rounded-full bg-[#28c840]" />
        </span>
        <span className="flex min-w-0 flex-1 items-center justify-center gap-1.5 truncate rounded-full bg-background px-3 py-1 text-xs text-muted-foreground">
          <Lock className="size-3" aria-hidden />
          {url}
        </span>
      </div>
      <div ref={box} style={{ height: h * scale }} className="relative overflow-hidden">
        <div
          ref={inner}
          style={{ width, transform: `scale(${scale})`, transformOrigin: "top left" }}
        >
          {children}
        </div>
      </div>
    </div>
  )
}
