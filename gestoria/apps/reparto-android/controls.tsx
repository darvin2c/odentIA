import { type ReactNode, useRef, useState } from "react"
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StatusBar,
  type StyleProp,
  Text,
  TextInput,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native"
import Svg, { Defs, Pattern, Rect } from "react-native-svg"
import { Icon, type IconName } from "./icons"
import { font, initials, BRAND, type Palette, useTheme, INK, ORANGE } from "./theme"

/**
 * Las piezas de Reparto (tablero 12): en la calle todo se toca con el pulgar (56 o más), el texto
 * empieza en 15 y respeta el tamaño de letra del celular hasta donde la pantalla aguanta.
 */

/** Hasta cuánto crece la letra con el ajuste del celular sin romper la pantalla. */
const GROW = 1.5

export function T({
  size = 16,
  weight = 400,
  color,
  style,
  ...props
}: TextProps & {
  size?: number
  weight?: 400 | 500 | 600 | 700 | 800
  color?: string
  style?: StyleProp<TextStyle>
}) {
  const theme = useTheme()
  return (
    <Text
      maxFontSizeMultiplier={GROW}
      {...props}
      style={[
        { fontSize: size, lineHeight: Math.round(size * 1.35), color: color ?? theme.text },
        font(weight),
        style,
      ]}
    />
  )
}

export type Kind = "primary" | "outline" | "ink" | "link" | "onInk" | "soft"

function looks(kind: Kind, theme: Palette, off: boolean, line = 2) {
  // Un botón con borde apagado se ve igual, a media luz («Reenviar el correo · en 0:42»).
  if (off && kind === "outline")
    return { box: { borderWidth: line, borderColor: theme.text, opacity: 0.5 }, text: theme.text }
  // El principal apagado va rayado (lo dibuja `Stripes` encima de este fondo).
  if (off) return { box: { backgroundColor: theme.off }, text: theme.offText }
  switch (kind) {
    case "primary":
      return { box: { backgroundColor: ORANGE }, text: INK }
    case "ink":
      return { box: { backgroundColor: theme.solid }, text: theme.onSolid }
    case "outline":
      return { box: { borderWidth: line, borderColor: theme.text }, text: theme.text }
    case "onInk":
      // Sobre tinta el borde es claro: «No se entregó», «Generar otro código».
      return { box: { borderWidth: line, borderColor: "#e4e4e7" }, text: "#ffffff" }
    case "soft":
      // El enlace con caja del lienzo (`.lnk`): «Salir de la tienda».
      return { box: { borderWidth: 2, borderColor: theme.line }, text: theme.text }
    case "link":
      return { box: {}, text: theme.text }
  }
}

/**
 * Un botón: no repite el toque mientras trabaja y, si falla, dice por qué debajo. Apagado, se
 * anuncia como tal (y abajo se dice qué falta).
 */
export function Action({
  label,
  onPress,
  kind = "primary",
  secondary,
  disabled,
  icon,
  compact,
  small,
  tight,
  style,
  hint,
}: {
  label: string
  onPress: () => void | Promise<void>
  kind?: Kind
  /** El de siempre de antes: con borde. */
  secondary?: boolean
  disabled?: boolean
  icon?: IconName
  compact?: boolean
  /**
   * El botón chico del lienzo con su alto (44 «Deshacer»; 46 «No se entregó»; 48 «Salir de la
   * tienda»): borde de 1,5 y letra de 14 a 15. El toque sigue siendo de 48 (`hitSlop`).
   */
  small?: number
  /** Relleno de 8 a los lados: «Abrir el mapa» en una línea, también a 360 o con letra grande. */
  tight?: boolean
  style?: StyleProp<ViewStyle>
  hint?: string
}) {
  const theme = useTheme()
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const as = secondary ? "outline" : kind
  const look = looks(as, theme, Boolean(disabled), small ? 1.5 : 2)
  const slop = small ? Math.max(0, Math.ceil((48 - small) / 2)) : 0
  const textSize = small
    ? small < 46 || as === "soft"
      ? 15
      : 14
    : as === "link" || compact
      ? 16
      : 18
  async function run() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError("")
    try {
      await onPress()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Vuelve a intentarlo.")
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return (
    <View style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{ disabled: Boolean(disabled), busy }}
        disabled={disabled || busy}
        onPress={() => void run()}
        hitSlop={slop ? { top: slop, bottom: slop } : undefined}
        style={({ pressed }) => [
          {
            minHeight: small ?? (as === "link" ? 48 : compact ? 56 : 60),
            borderRadius: small ? (small < 46 ? 11 : small > 46 ? 13 : 14) : compact ? 16 : 18,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: tight ? 6 : 8,
            paddingHorizontal: tight ? 8 : small ? (small < 46 ? 14 : 12) : 16,
            paddingVertical: small ? 0 : 6,
            overflow: "hidden",
          },
          look.box,
          pressed && { opacity: 0.7 },
        ]}
      >
        {disabled && as !== "link" && as !== "outline" ? <Stripes dark={theme.dark} /> : null}
        {busy ? (
          <ActivityIndicator color={look.text} />
        ) : (
          <>
            {icon ? <Icon name={icon} color={look.text} size={small ? 18 : 22} /> : null}
            <T
              size={textSize}
              weight={as === "link" || as === "soft" ? 600 : 700}
              color={look.text}
              // Chico o justo, en una línea: con letra grande se achica en vez de partirse.
              numberOfLines={small || tight ? 1 : undefined}
              adjustsFontSizeToFit={Boolean(small || tight)}
              minimumFontScale={0.6}
              style={[
                { textAlign: "center", flexShrink: 1 },
                as === "link" && { textDecorationLine: "underline" },
              ]}
            >
              {label}
            </T>
          </>
        )}
      </Pressable>
      {error ? (
        <T accessibilityRole="alert" size={15} color={theme.bad} style={{ marginTop: 6 }}>
          {error}
        </T>
      ) : null}
    </View>
  )
}

/**
 * El botón apagado, rayado como en el lienzo (`.B.off`: franjas de 10 a 135°), detrás del texto.
 * No se anuncia: el botón ya dice que está apagado.
 */
export function Stripes({ dark }: { dark: boolean }) {
  const [a, b] = dark ? ["#26262a", "#2e2e33"] : ["#e4e4e7", "#ededf0"]
  return (
    <Svg
      accessible={false}
      pointerEvents="none"
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
      width="100%"
      height="100%"
    >
      <Defs>
        <Pattern
          id="off"
          patternUnits="userSpaceOnUse"
          width={20}
          height={20}
          patternTransform="rotate(45)"
        >
          <Rect x={0} y={0} width={10} height={20} fill={a} />
          <Rect x={10} y={0} width={10} height={20} fill={b} />
        </Pattern>
      </Defs>
      <Rect x={0} y={0} width="100%" height="100%" fill="url(#off)" />
    </Svg>
  )
}

export function Field({
  label,
  big,
  error,
  bare,
  prefix,
  ...props
}: TextInputProps & {
  label: string
  big?: boolean
  error?: string
  /** Sin la etiqueta a la vista (la pregunta ya va encima); se sigue anunciando. */
  bare?: boolean
  /** Lo que va antes de la cifra, dentro de la caja («S/»). */
  prefix?: string
}) {
  const theme = useTheme()
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ gap: 6 }}>
      {bare ? null : (
        <T size={15} weight={600}>
          {label}
        </T>
      )}
      <View
        style={{
          minHeight: 56,
          borderRadius: 15,
          borderWidth: 2,
          borderColor: error ? theme.bad : focused ? theme.chosenLine : theme.line,
          backgroundColor: theme.card,
          paddingHorizontal: 14,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        {prefix ? (
          <T size={big ? 26 : 17} weight={big ? 700 : 400} maxFontSizeMultiplier={1.2} accessible={false}>
            {prefix}
          </T>
        ) : null}
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={theme.muted}
          maxFontSizeMultiplier={GROW}
          onFocus={(e) => {
            setFocused(true)
            props.onFocus?.(e)
          }}
          onBlur={(e) => {
            setFocused(false)
            props.onBlur?.(e)
          }}
          style={[
            { flex: 1, minHeight: 52, padding: 0, color: theme.text, fontSize: big ? 26 : 17 },
            font(big ? 700 : 400),
          ]}
          {...props}
        />
      </View>
      {error ? (
        <T size={15} color={theme.bad}>
          {error}
        </T>
      ) : null}
    </View>
  )
}

/** Una etiqueta de sección: «COBRA», «DESPUÉS, DE CALZADOS ROSA · 2». */
export function Label({ children, color }: { children: ReactNode; color?: string }) {
  const theme = useTheme()
  return (
    <T
      size={13}
      weight={700}
      color={color ?? theme.muted}
      accessibilityRole="header"
      style={{ letterSpacing: 0.6, textTransform: "uppercase" }}
    >
      {children}
    </T>
  )
}

export type Tone = "info" | "warn" | "bad" | "ok" | "ink"

export function Note({
  tone = "info",
  icon,
  children,
  alert,
}: {
  tone?: Tone
  icon?: IconName
  children: ReactNode
  alert?: boolean
}) {
  const theme = useTheme()
  const colors = {
    info: { bg: theme.card, fg: theme.text, line: theme.line },
    warn: { bg: theme.amberBg, fg: theme.amber, line: "transparent" },
    bad: { bg: theme.badBg, fg: theme.bad, line: "transparent" },
    ok: { bg: theme.okBg, fg: theme.ok, line: "transparent" },
    ink: { bg: INK, fg: "#ffffff", line: "transparent" },
  }[tone]
  return (
    <View
      accessibilityRole={alert ? "alert" : undefined}
      accessibilityLiveRegion={alert ? "polite" : undefined}
      style={{
        backgroundColor: colors.bg,
        borderColor: colors.line,
        borderWidth: 1,
        borderRadius: 14,
        paddingVertical: 11,
        paddingHorizontal: 13,
        flexDirection: "row",
        gap: 9,
        alignItems: "flex-start",
      }}
    >
      <Icon name={icon ?? (tone === "ok" ? "ok" : tone === "bad" ? "x" : "info")} color={colors.fg} />
      <View style={{ flex: 1, gap: 8 }}>
        {typeof children === "string" ? (
          <T size={15} weight={500} color={colors.fg}>
            {children}
          </T>
        ) : (
          children
        )}
      </View>
    </View>
  )
}

/** Lo que falta (o lo que está listo) justo encima del botón que confirma. */
export function Missing({ text, ready }: { text: string; ready?: boolean }) {
  const theme = useTheme()
  const color = ready ? theme.ok : theme.muted
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", gap: 7, alignItems: "flex-start" }}
    >
      <Icon name={ready ? "ok" : "info"} color={color} size={18} />
      <T size={15} weight={500} color={color} style={{ flex: 1 }}>
        {text}
      </T>
    </View>
  )
}

/** Una etiqueta corta (`.chip`): «No cobras nada», «Cobra S/ 152», «Eres de su equipo». */
export function Chip({
  text,
  tone = "plain",
  icon,
}: {
  text: string
  tone?: "plain" | "ok" | "warn" | "orange" | "bare"
  icon?: IconName
}) {
  const theme = useTheme()
  const look = {
    plain: { bg: theme.bg, fg: theme.text },
    ok: { bg: theme.okBg, fg: theme.ok },
    warn: { bg: theme.amberBg, fg: theme.amber },
    orange: { bg: theme.chosen, fg: theme.link },
    bare: { bg: "transparent", fg: theme.text },
  }[tone]
  return (
    <View
      style={{
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        minHeight: 28,
        paddingHorizontal: tone === "bare" ? 0 : 9,
        borderRadius: 8,
        backgroundColor: look.bg,
      }}
    >
      {icon ? <Icon name={icon} color={look.fg} size={14} /> : null}
      <T size={15} weight={600} color={look.fg} style={{ flexShrink: 1 }}>
        {text}
      </T>
    </View>
  )
}

/** El color de la tienda con sus iniciales y su nombre. */
export function StoreTag({
  name,
  color,
  light,
  size = 15,
}: {
  name: string
  color: string | null
  light?: boolean
  size?: number
}) {
  const theme = useTheme()
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 5,
          backgroundColor: color ?? BRAND,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text
          allowFontScaling={false}
          style={[{ fontSize: 10, color: "#ffffff" }, font(800)]}
          accessible={false}
        >
          {initials(name)}
        </Text>
      </View>
      <T size={size} weight={600} color={light ? "#ffffff" : theme.text} numberOfLines={1} style={{ flexShrink: 1 }}>
        {name}
      </T>
    </View>
  )
}

/** La cifra que se cobra: lo más grande de la pantalla. */
export function Amount({
  symbol,
  value,
  size = 60,
  color,
}: {
  symbol: string
  value: string
  size?: number
  color?: string
}) {
  const theme = useTheme()
  return (
    <View
      accessible
      accessibilityLabel={`${symbol} ${value}`}
      style={{ flexDirection: "row", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}
    >
      {/* «S/» a 22 junto a la cifra de 60 o de 42 (`.amt small`). */}
      <T
        size={size >= 40 ? 22 : Math.round(size * 0.37)}
        weight={600}
        color={theme.muted}
        maxFontSizeMultiplier={1.2}
        style={{ letterSpacing: -0.4 }}
      >
        {symbol}
      </T>
      <T
        size={size}
        weight={800}
        color={color}
        maxFontSizeMultiplier={1.2}
        style={{ lineHeight: Math.round(size * 1.08), letterSpacing: -size * 0.04, fontVariant: ["tabular-nums"] }}
      >
        {value}
      </T>
    </View>
  )
}

/** Una de pocas opciones, a un dedo: una fila con su círculo. */
export function Choices<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: V | null
  options: readonly { value: V; label: string; detail?: string }[]
  onChange: (value: V) => void
}) {
  const theme = useTheme()
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ gap: 8 }}>
      <Label>{label}</Label>
      {options.map((option) => {
        const on = value === option.value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: on }}
            onPress={() => onChange(option.value)}
            style={{
              minHeight: 58,
              borderRadius: 16,
              borderWidth: on ? 3 : 2,
              borderColor: on ? theme.chosenLine : theme.line,
              backgroundColor: on ? theme.chosen : theme.card,
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingHorizontal: 14,
              paddingVertical: 8,
            }}
          >
            <View style={{ flex: 1 }}>
              <T size={16} weight={600} color={on ? theme.chosenText : theme.text}>
                {option.label}
              </T>
              {option.detail ? (
                <T size={15} color={theme.muted}>
                  {option.detail}
                </T>
              ) : null}
            </View>
            <View
              style={{
                width: 22,
                height: 22,
                borderRadius: 11,
                borderWidth: on ? 7 : 2,
                borderColor: on ? ORANGE : theme.muted,
              }}
            />
          </Pressable>
        )
      })}
    </View>
  )
}

/** Botones de igual ancho para elegir uno (formas de pago, cómo está, montos). */
export function Segments<V extends string>({
  label,
  value,
  options,
  onChange,
  columns,
  height = 62,
}: {
  label: string
  value: V | null
  options: readonly { value: V; label: string; small?: string; icon?: IconName }[]
  onChange: (value: V) => void
  columns?: number
  /** 62 las formas de pago y «cómo está» (`.seg span`); 56 los montos rápidos (`.quick span`). */
  height?: number
}) {
  const theme = useTheme()
  const per = columns ?? options.length
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
    >
      {options.map((option) => {
        const on = value === option.value
        const color = on ? theme.chosenText : theme.text
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.small ? `${option.small} ${option.label}` : option.label}
            accessibilityState={{ checked: on }}
            onPress={() => onChange(option.value)}
            style={{
              flexBasis: `${Math.floor(100 / per) - 2}%`,
              flexGrow: 1,
              minHeight: height,
              borderRadius: 14,
              borderWidth: on ? 3 : 2,
              borderColor: on ? theme.chosenLine : theme.line,
              backgroundColor: on ? theme.chosen : theme.card,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 2,
              paddingVertical: 4,
              gap: 2,
            }}
          >
            {option.icon ? <Icon name={option.icon} color={color} size={18} /> : null}
            {option.small ? (
              <T size={13} weight={500} color={on ? color : theme.muted}>
                {option.small}
              </T>
            ) : null}
            <T
              size={height < 60 ? 16 : 15}
              weight={height < 60 ? 700 : 600}
              color={color}
              style={{ textAlign: "center" }}
            >
              {option.label}
            </T>
          </Pressable>
        )
      })}
    </View>
  )
}

/** Una hoja que sube desde abajo (pausa, versión nueva, «Te agregó…»). «Atrás» la cierra. */
export function Sheet({
  visible,
  title,
  text,
  onClose,
  children,
  top,
}: {
  visible: boolean
  title: string
  text?: string
  onClose: () => void
  children: ReactNode
  /** Lo que va sobre el título (la tienda de «Te agregó…»). */
  top?: ReactNode
}) {
  const theme = useTheme()
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(10,10,12,0.6)" }}>
        <View
          style={{
            backgroundColor: theme.card,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            paddingHorizontal: 18,
            paddingTop: 10,
            paddingBottom: 26,
            gap: 12,
          }}
        >
          <View
            style={{ width: 44, height: 5, borderRadius: 3, backgroundColor: theme.line, alignSelf: "center" }}
          />
          {top}
          <T accessibilityRole="header" size={22} weight={700}>
            {title}
          </T>
          {text ? (
            <T size={15} color={theme.muted}>
              {text}
            </T>
          ) : null}
          {children}
        </View>
      </View>
    </Modal>
  )
}

/** Los íconos de arriba: claros sobre tinta, y del color del texto sobre el fondo. */
export function Bar({ onInk }: { onInk?: boolean }) {
  const theme = useTheme()
  return <StatusBar barStyle={onInk || theme.dark ? "light-content" : "dark-content"} />
}

/** Una tarjeta blanca con borde suave. */
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme()
  return (
    <View
      style={[
        {
          backgroundColor: theme.card,
          borderColor: theme.line,
          borderWidth: 1,
          borderRadius: 20,
          padding: 14,
          gap: 10,
        },
        style,
      ]}
    >
      {children}
    </View>
  )
}
