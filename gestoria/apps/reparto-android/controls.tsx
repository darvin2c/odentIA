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

export type Kind = "primary" | "outline" | "ink" | "link" | "onInk"

function looks(kind: Kind, theme: Palette, off: boolean) {
  if (off) return { box: { backgroundColor: theme.off }, text: theme.offText }
  switch (kind) {
    case "primary":
      return { box: { backgroundColor: ORANGE }, text: INK }
    case "ink":
      return { box: { backgroundColor: theme.solid }, text: theme.onSolid }
    case "outline":
      return { box: { borderWidth: 2, borderColor: theme.text }, text: theme.text }
    case "onInk":
      return { box: { borderWidth: 2, borderColor: "#6b6b73" }, text: "#ffffff" }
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
  style?: StyleProp<ViewStyle>
  hint?: string
}) {
  const theme = useTheme()
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const as = secondary ? "outline" : kind
  const look = looks(as, theme, Boolean(disabled))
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
        style={({ pressed }) => [
          {
            minHeight: as === "link" ? 48 : compact ? 56 : 60,
            borderRadius: compact ? 16 : 18,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            paddingHorizontal: 14,
            paddingVertical: 6,
          },
          look.box,
          pressed && { opacity: 0.7 },
        ]}
      >
        {busy ? (
          <ActivityIndicator color={look.text} />
        ) : (
          <>
            {icon ? <Icon name={icon} color={look.text} /> : null}
            <T
              size={as === "link" ? 16 : compact ? 16 : 18}
              weight={as === "link" ? 600 : 700}
              color={look.text}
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

export function Field({
  label,
  big,
  error,
  ...props
}: TextInputProps & { label: string; big?: boolean; error?: string }) {
  const theme = useTheme()
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ gap: 6 }}>
      <T size={15} weight={600}>
        {label}
      </T>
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
          {
            minHeight: 56,
            borderRadius: 15,
            borderWidth: 2,
            borderColor: error ? theme.bad : focused ? theme.chosenLine : theme.line,
            backgroundColor: theme.card,
            paddingHorizontal: 14,
            color: theme.text,
            fontSize: big ? 26 : 17,
          },
          font(big ? 700 : 400),
        ]}
        {...props}
      />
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
        padding: 12,
        flexDirection: "row",
        gap: 10,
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
          width: 22,
          height: 22,
          borderRadius: 6,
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
      <T size={Math.round(size * 0.37)} weight={600} color={theme.muted} maxFontSizeMultiplier={1.2}>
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
                width: 24,
                height: 24,
                borderRadius: 12,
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
}: {
  label: string
  value: V | null
  options: readonly { value: V; label: string; small?: string; icon?: IconName }[]
  onChange: (value: V) => void
  columns?: number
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
              minHeight: 58,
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
            <T size={15} weight={option.small ? 700 : 600} color={color} style={{ textAlign: "center" }}>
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
}: {
  visible: boolean
  title: string
  text?: string
  onClose: () => void
  children: ReactNode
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
