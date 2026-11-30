import { Image as MovingImage } from "expo-image"
import { startActivityAsync } from "expo-intent-launcher"
import * as SecureStore from "expo-secure-store"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { ActivityIndicator, Linking, Pressable, ScrollView, TextInput, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg"
import { account, BLOCKED, clearIdentity, getSession, redeemMailLink } from "./client"
import { Action, Bar, Field, Note, T } from "./controls"
import { Icon } from "./icons"
import { type AskedMail, type MailKind, type MailLink, mustConfirm } from "./mail-link"
import { Logo, SofiAttentive, useStill } from "./orders"
import { InkPage, Title, VersionLine } from "./profile"
import { INK, mono, ORANGE, useTheme } from "./theme"

/**
 * Entrar, registrarse y el correo (tablero 04). Ya no se pega ningún enlace: el botón del correo
 * abre la app (ADR 0252) y ella misma canjea el token en la cuenta. Un enlace que llega de fuera
 * nunca deja al repartidor en una cuenta ajena sin preguntar: si la app no pidió ese correo, dice
 * qué cuenta quedó y pide confirmar.
 */

const ASKED = "courier.mail-asked"

async function rememberAsked(asked: AskedMail) {
  await SecureStore.setItemAsync(ASKED, JSON.stringify(asked)).catch(() => undefined)
}
async function askedMail(): Promise<AskedMail | null> {
  try {
    const saved = JSON.parse((await SecureStore.getItemAsync(ASKED)) ?? "null") as AskedMail | null
    return saved?.email && (saved.kind === "verify" || saved.kind === "password") ? saved : null
  } catch {
    return null
  }
}
export async function forgetAsked() {
  await SecureStore.deleteItemAsync(ASKED).catch(() => undefined)
}

/**
 * Un enlace canjeado que todavía no se confirmó como suyo: se anota ANTES de canjear (el canje deja
 * la sesión). Si la app se cierra en «¿Es tu cuenta?», al abrir se vuelve a preguntar.
 */
const CONFIRM = "courier.mail-confirm"
export async function pendingConfirm(): Promise<MailKind | null> {
  const saved = await SecureStore.getItemAsync(CONFIRM).catch(() => null)
  return saved === "verify" || saved === "password" ? saved : null
}
export async function clearConfirm() {
  await SecureStore.deleteItemAsync(CONFIRM).catch(() => undefined)
}

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
/** Lo que se espera para volver a pedir el correo. */
const RESEND_S = 45

type Mode =
  | "login"
  | "register"
  | "recover"
  | "factor"
  | "mail"
  | "password"
  | "checking"
  | "expired"
  | "blocked"
  | "confirm"
  | "welcome"
  | "retry"

/** Pide el correo que abre la app: confirmar la cuenta o elegir la contraseña. */
async function requestMail(kind: MailKind, email: string) {
  if (kind === "verify") await account("/send-verification-email", { email }, true)
  else await account("/access-link/request", { email, timeZone: zone() }, true)
  await rememberAsked({ email, kind })
}

export function Entry({
  onEnter,
  link,
  onLinkUsed,
  confirmAgain,
  onNotMine,
}: {
  onEnter: () => Promise<void>
  /** El enlace del correo que abrió la app, si llegó uno. */
  link: MailLink | null
  onLinkUsed: () => void
  /** Quedó una sesión de un enlace sin confirmar como suya: se pregunta otra vez. */
  confirmAgain: MailKind | null
  /** «No es mía»: cierra esa sesión con el cierre pendiente, que se reintenta sin señal. */
  onNotMine: () => Promise<void>
}) {
  const theme = useTheme()
  const [mode, setMode] = useState<Mode>("login")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [name, setName] = useState("")
  const [code, setCode] = useState("")
  const [backup, setBackup] = useState(false)
  const [accepted, setAccepted] = useState(false)
  const [notice, setNotice] = useState("")
  /** Qué se pidió por correo (o qué trae el enlace): confirmar o elegir contraseña. */
  const [kind, setKind] = useState<MailKind>("verify")
  /** El correo de la cuenta que quedó con el enlace. */
  const [landed, setLanded] = useState("")
  const [firstName, setFirstName] = useState("")
  function go(value: Mode, text = "") {
    setMode(value)
    setPassword("")
    setNotice(text)
    setCode("")
  }

  /** Lo que sigue cuando la cuenta ya es la suya: bienvenida o elegir la contraseña. */
  const proceed = async (which: MailKind) => {
    await forgetAsked()
    await clearConfirm()
    go(which === "password" ? "password" : "welcome")
  }

  /** Con la sesión del enlace: si la app no pidió ese correo, se pregunta antes de seguir. */
  const check = async (which: MailKind) => {
    const session = await getSession()
    const address = session?.user.email ?? ""
    setLanded(address)
    setFirstName((session?.user.name ?? "").split(/\s+/)[0] ?? "")
    if (mustConfirm(await askedMail(), which, address)) go("confirm")
    else await proceed(which)
  }

  /** El enlace en curso: solo en memoria, para volver a intentarlo sin señal. */
  const used = useRef<MailLink | null>(null)
  const redeem = async (current: MailLink) => {
    setKind(current.kind)
    go("checking")
    try {
      const asked = await askedMail()
      if (asked) setEmail(asked.email)
      // Antes de canjear: si se cierra la app en «¿Es tu cuenta?», al abrir se pregunta otra vez.
      await SecureStore.setItemAsync(CONFIRM, current.kind)
      const outcome = await redeemMailLink(current)
      if (outcome === "signed_in") return await check(current.kind)
      if (outcome === "factor") return go("factor", "Tu cuenta tiene verificación en dos pasos.")
      await clearConfirm()
      used.current = outcome === "unavailable" ? current : null
      if (outcome === "unavailable")
        return go("retry", "La cuenta no respondió. Tu enlace sigue sirviendo: vuelve a intentar.")
      if (outcome === "already")
        return go("login", "Tu correo ya estaba confirmado. Entra con tu contraseña.")
      go(outcome)
    } catch (e) {
      // Sin señal o sin respuesta, el enlace no se pierde: se vuelve a intentar con él.
      go("retry", (e as Error).message)
    }
  }
  useEffect(() => {
    if (!link) return
    used.current = link
    onLinkUsed()
    void redeem(link)
  }, [link])
  /** Volver a intentar: si el canje ya dejó la sesión, solo falta confirmar; si no, se canjea. */
  const again = async () => {
    const which = await pendingConfirm()
    if (which && (await getSession())?.user) return await check(which)
    if (used.current) return await redeem(used.current)
    go("login")
  }
  useEffect(() => {
    if (!confirmAgain) return
    setKind(confirmAgain)
    void check(confirmAgain).catch((e: Error) => go("retry", e.message))
  }, [confirmAgain])

  async function submit() {
    if (mode === "password") {
      await account("/access-link/set-password", { newPassword: password, timeZone: zone() })
      setPassword("")
      await onEnter()
      return
    }
    if (mode === "factor") {
      await account(backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp", {
        code: code.trim(),
      })
      clearIdentity()
      // Después del enlace de contraseña: primero el código, luego confirmar la cuenta y elegirla.
      if (kind === "password" && used.current) return await check("password")
      await onEnter()
      return
    }
    const address = email.trim()
    if (!address.includes("@")) throw new Error("Escribe tu correo.")
    if (mode === "recover") {
      await requestMail("password", address)
      setKind("password")
      go("mail")
      return
    }
    if (mode === "register") {
      if (!name.trim() || !accepted) throw new Error("Completa tu nombre y acepta las condiciones.")
      const [first, ...last] = name.trim().split(/\s+/)
      await account(
        "/sign-up/email",
        {
          email: address,
          password,
          name: name.trim(),
          firstName: first,
          lastName: last.join(" "),
          termsVersion: "2026-10-26",
        },
        true,
      )
      await rememberAsked({ email: address, kind: "verify" })
      setKind("verify")
      go("mail")
      return
    }
    const result = await account<{ twoFactorRedirect?: boolean }>("/sign-in/email", {
      email: address,
      password,
      rememberMe: true,
    })
    setPassword("")
    if (result.twoFactorRedirect) {
      used.current = null
      setKind("verify")
      go("factor")
      return
    }
    clearIdentity()
    await onEnter()
  }

  if (mode === "checking")
    return (
      <Plain>
        <ActivityIndicator size="large" color={ORANGE} />
        <T size={17} style={{ textAlign: "center" }} accessibilityLiveRegion="polite">
          Abriendo tu enlace…
        </T>
      </Plain>
    )
  if (mode === "welcome") return <Welcome name={firstName} onNext={onEnter} />
  if (mode === "mail")
    return (
      <MailWait
        email={email.trim()}
        kind={kind}
        onWrong={() => go(kind === "verify" ? "register" : "recover")}
        onLogin={() => go("login")}
      />
    )
  if (mode === "expired")
    return (
      <Plain>
        <Badge text="Enlace vencido" />
        <Title before="Ese enlace ya " word="no sirve" />
        <T size={16}>
          Venció o ya se usó.{kind === "password" ? " El de contraseña dura 30 minutos y sirve una sola vez." : ""}
        </T>
        {email.trim() ? <T size={16}>Podemos mandarte otro a {email.trim()}.</T> : null}
        <View style={{ flex: 1 }} />
        {email.trim() ? (
          <Action
            label="Enviarme otro correo"
            icon="mail"
            onPress={async () => {
              await requestMail(kind, email.trim())
              go("mail")
            }}
          />
        ) : (
          <Action label="Pedir otro correo" icon="mail" onPress={() => go(kind === "password" ? "recover" : "login", kind === "password" ? "" : "Entra con tu correo y tu contraseña.")} />
        )}
        <Action label="Volver a entrar" kind="link" onPress={() => go("login")} />
      </Plain>
    )
  if (mode === "blocked")
    return (
      <Plain>
        <Title before="Tu cuenta está " word="bloqueada" />
        <T size={16}>{BLOCKED}</T>
        <View style={{ flex: 1 }} />
        <Action label="Volver a entrar" kind="link" onPress={() => go("login")} />
      </Plain>
    )
  if (mode === "confirm")
    return (
      <Plain>
        <Title before="¿Es tu " word="cuenta" after="?" />
        <T size={16}>El enlace abrió la cuenta de</T>
        <T size={20} weight={700}>
          {landed || "otra persona"}
        </T>
        <Note tone="warn">
          Este celular no pidió ese correo. Sigue solo si esa cuenta es tuya: si alguien te mandó su
          enlace, sal y entra con la tuya.
        </Note>
        <View style={{ flex: 1 }} />
        <Action label="Sí, es mi cuenta" onPress={() => proceed(kind)} />
        <Action
          label="No es mía: salir"
          kind="outline"
          onPress={async () => {
            used.current = null
            await forgetAsked()
            await clearConfirm()
            // El cierre pendiente: sin señal se reintenta hasta que la cuenta lo confirme.
            await onNotMine()
          }}
        />
      </Plain>
    )
  if (mode === "retry")
    return (
      <Plain>
        <Title before="No pudimos abrir tu " word="enlace" />
        <Note tone="warn" alert>
          {notice || "Sin señal. Tu enlace sigue sirviendo: vuelve a intentar."}
        </Note>
        <View style={{ flex: 1 }} />
        <Action label="Volver a intentar" onPress={again} />
        <Action
          label="Volver a entrar"
          kind="link"
          onPress={async () => {
            // Si el canje ya dejó una sesión sin confirmar, no se entra con ella: se pregunta.
            const which = await pendingConfirm()
            if (which && (await getSession())?.user) return check(which)
            await clearConfirm()
            used.current = null
            go("login")
          }}
        />
      </Plain>
    )

  const heads: Record<string, [string, string]> = {
    login: ["Entra a ", "repartir"],
    register: ["Regístrate como ", "repartidor"],
    recover: ["Recupera tu ", "contraseña"],
    factor: ["Confirma tu ", "identidad"],
    password: ["Elige tu nueva ", "contraseña"],
  }
  const [before, word] = heads[mode] ?? heads.login!
  return (
    <Hero before={before} word={word}>
      {notice ? (
        <Note alert>{notice}</Note>
      ) : null}
      {mode === "recover" ? (
        <T size={16}>
          Te mandamos un correo con un botón. Lo tocas en este celular y eliges tu contraseña nueva
          aquí mismo.
        </T>
      ) : null}
      {mode === "password" && landed ? <T size={16}>Entraste con el correo de {landed}.</T> : null}
      {mode === "register" ? (
        <Field label="Tu nombre" value={name} onChangeText={setName} autoComplete="name" />
      ) : null}
      {["login", "register", "recover"].includes(mode) ? (
        <Field
          label="Correo"
          value={email}
          onChangeText={setEmail}
          autoComplete="email"
          keyboardType="email-address"
          autoCapitalize="none"
        />
      ) : null}
      {mode === "password" ? (
        <>
          <Field
            label="Nueva contraseña"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
          />
          <T size={15} color={theme.muted}>
            Al guardarla se cierran tus otras sesiones y te avisamos por correo.
          </T>
        </>
      ) : null}
      {mode === "login" || mode === "register" ? (
        <Field
          label="Contraseña"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete={mode === "register" ? "new-password" : "current-password"}
        />
      ) : null}
      {mode === "register" ? <Terms accepted={accepted} onChange={setAccepted} /> : null}
      {mode === "factor" ? (
        <>
          <T size={16}>
            {backup
              ? "Escribe uno de tus códigos de respaldo."
              : "Tu cuenta tiene verificación en dos pasos. Escribe el código de 6 dígitos de tu aplicación de códigos."}
          </T>
          {backup ? (
            <Field
              label="Código de respaldo"
              value={code}
              onChangeText={setCode}
              autoComplete="one-time-code"
              autoCapitalize="none"
              big
            />
          ) : (
            <Boxes label="Código de la aplicación" value={code} onChange={setCode} />
          )}
        </>
      ) : null}
      <View style={{ flex: 1, minHeight: 8 }} />
      <Action
        key={mode}
        // Los seis dígitos completos, o el de respaldo escrito: antes, apagado (rayado).
        disabled={mode === "factor" && (backup ? !code.trim() : code.length < 6)}
        label={
          {
            login: "Entrar",
            register: "Crear mi cuenta",
            recover: "Enviar correo",
            factor: "Confirmar código",
            password: "Guardar mi contraseña",
          }[mode as "login"] ?? "Entrar"
        }
        onPress={submit}
      />
      {mode === "login" ? (
        <>
          <Action label="Registrarme como repartidor" kind="outline" compact onPress={() => go("register")} />
          <Action label="¿Olvidaste tu contraseña?" kind="link" onPress={() => go("recover")} />
        </>
      ) : mode === "factor" ? (
        <Action
          label={backup ? "Usar mi aplicación" : "Usar código de respaldo"}
          kind="link"
          onPress={() => setBackup(!backup)}
        />
      ) : mode === "register" ? (
        <Action label="Ya tengo cuenta: entrar" kind="link" onPress={() => go("login")} />
      ) : (
        <Action label="Volver a entrar" kind="link" onPress={() => go("login")} />
      )}
    </Hero>
  )
}

/** La entrada: tinta arriba con el título y Sofi atenta; abajo los campos y la versión. */
function Hero({ before, word, children }: { before: string; word: string; children: ReactNode }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1 }}
    >
      <View
        style={{
          backgroundColor: INK,
          paddingTop: insets.top + 8,
          paddingHorizontal: 20,
          paddingBottom: 26,
          gap: 18,
          borderBottomLeftRadius: 30,
          borderBottomRightRadius: 30,
        }}
      >
        <Bar onInk />
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Logo />
          <T size={13} weight={700} color="#a9a9b2" style={{ letterSpacing: 0.6, textTransform: "uppercase" }}>
            Reparto
          </T>
        </View>
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Title before={before} word={word} color="#ffffff" size={38} wordSize={41} />
          </View>
          <SofiAttentive />
        </View>
      </View>
      <View style={{ flex: 1, padding: 22, paddingTop: 20, gap: 14 }}>{children}</View>
      <View style={{ paddingBottom: insets.bottom + 12, paddingHorizontal: 16 }}>
        <VersionLine />
      </View>
    </ScrollView>
  )
}

/** Una pantalla clara, sin cabecera (el correo, el enlace vencido, confirmar la cuenta). */
function Plain({ children }: { children: ReactNode }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 12,
        paddingHorizontal: 22,
        gap: 14,
      }}
    >
      <Bar />
      {children}
      <VersionLine />
    </ScrollView>
  )
}

function Badge({ text }: { text: string }) {
  const theme = useTheme()
  return (
    <View style={{ alignSelf: "flex-start", flexDirection: "row", gap: 5, alignItems: "center", backgroundColor: theme.amberBg, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 4 }}>
      <Icon name="clock" color={theme.amber} size={16} />
      <T size={15} weight={600} color={theme.amber}>
        {text}
      </T>
    </View>
  )
}

function Terms({ accepted, onChange }: { accepted: boolean; onChange: (on: boolean) => void }) {
  const theme = useTheme()
  const link = (label: string, url: string) => (
    <T
      size={15}
      accessibilityRole="link"
      accessibilityHint="Se abre en el navegador"
      onPress={() => void Linking.openURL(url)}
      style={{ textDecorationLine: "underline" }}
    >
      {label}
    </T>
  )
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56 }}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel="Acepto los términos de uso y la política de privacidad"
        accessibilityState={{ checked: accepted }}
        onPress={() => onChange(!accepted)}
        hitSlop={8}
        style={{ minHeight: 48, minWidth: 48, alignItems: "center", justifyContent: "center" }}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 13,
            borderWidth: accepted ? 3 : 2,
            borderColor: accepted ? theme.chosenLine : theme.muted,
            backgroundColor: accepted ? theme.chosen : "transparent",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {accepted ? <Icon name="ok" color={theme.chosenLine} /> : null}
        </View>
      </Pressable>
      <T size={15} style={{ flex: 1, lineHeight: 20 }} onPress={() => onChange(!accepted)} accessible={false}>
        Acepto los {link("términos de uso", "https://gestoria24.com/terminos")} y la{" "}
        {link("política de privacidad", "https://gestoria24.com/privacidad")}.
      </T>
    </View>
  )
}

/**
 * El código de 6 dígitos en seis casillas (`.pin`), escrito en un solo campo que no se ve: el
 * teclado numérico y el autocompletar del celular siguen funcionando.
 */
function Boxes({ label, value, onChange }: { label: string; value: string; onChange: (code: string) => void }) {
  const theme = useTheme()
  const input = useRef<TextInput>(null)
  const [focused, setFocused] = useState(false)
  const digits = value.replace(/\D/g, "").slice(0, 6)
  return (
    <Pressable accessible={false} onPress={() => input.current?.focus()} style={{ gap: 6 }}>
      <TextInput
        ref={input}
        accessibilityLabel={label}
        value={digits}
        onChangeText={(text) => onChange(text.replace(/\D/g, "").slice(0, 6))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        caretHidden
        style={{ position: "absolute", opacity: 0, width: 1, height: 1 }}
      />
      <View accessible={false} style={{ flexDirection: "row", gap: 8 }}>
        {[0, 1, 2, 3, 4, 5].map((n) => {
          const current = focused && n === Math.min(digits.length, 5)
          return (
            <View
              key={n}
              style={{
                flex: 1,
                height: 62,
                borderRadius: 14,
                borderWidth: 2,
                borderColor: current ? theme.chosenLine : theme.line,
                backgroundColor: theme.card,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <T size={26} style={mono()} maxFontSizeMultiplier={1.2}>
                {digits[n] ?? (current ? "|" : "")}
              </T>
            </View>
          )
        })}
      </View>
    </Pressable>
  )
}

/** Abre la app de correo del celular (la bandeja, no un mensaje nuevo). */
async function openMail() {
  try {
    await startActivityAsync("android.intent.action.MAIN", {
      category: "android.intent.category.APP_EMAIL",
      flags: 268435456,
    })
  } catch {
    throw new Error("No encontramos una app de correo en este celular. Ábrela tú.")
  }
}

/** «Revisa tu correo»: abrirlo, reenviarlo con espera o corregir la dirección. */
function MailWait({
  email,
  kind,
  onWrong,
  onLogin,
}: {
  email: string
  kind: MailKind
  onWrong: () => void
  onLogin: () => void
}) {
  const [until, setUntil] = useState(() => Date.now() + RESEND_S * 1000)
  const [now, setNow] = useState(Date.now)
  const [sent, setSent] = useState("")
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(clock)
  }, [])
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  return (
    <Plain>
      <SofiAttentive size={112} />
      <Title before="Revisa tu " word="correo" />
      <T size={16}>
        Te escribimos a <T size={16} weight={700}>{email}</T> para{" "}
        {kind === "verify" ? "confirmar tu cuenta" : "elegir tu contraseña"}.
      </T>
      <Note icon="mail">
        <T size={15}>
          <T size={15} weight={700}>
            Toca el botón del correo en este celular.
          </T>{" "}
          La app se abre sola: no hay nada que copiar.
        </T>
      </Note>
      {sent ? <Note tone="ok" alert>{sent}</Note> : null}
      <View style={{ flex: 1 }} />
      <Action label="Abrir mi correo" icon="mail" onPress={openMail} />
      <Action
        label={left > 0 ? `Reenviar el correo · en 0:${String(left).padStart(2, "0")}` : "Reenviar el correo"}
        kind="outline"
        compact
        disabled={left > 0}
        onPress={async () => {
          setSent("")
          await requestMail(kind, email)
          setSent("Te mandamos otro. Usa el último que llegó.")
          setUntil(Date.now() + RESEND_S * 1000)
        }}
      />
      <Action label="Me equivoqué de correo" kind="link" onPress={onWrong} />
      <Action label="Volver a entrar" kind="link" onPress={onLogin} />
    </Plain>
  )
}

/** La bienvenida tras confirmar el correo: Sofi llega en su moto (quieta si reduce movimiento). */
function Welcome({ name, onNext }: { name: string; onNext: () => Promise<void> }) {
  const still = useStill()
  return (
    <InkPage>
      <View style={{ flex: 1, justifyContent: "center", gap: 14 }}>
        {/* Un halo claro detrás (`radial-gradient` del lienzo): sobre tinta Sofi se ve luminosa. */}
        <View style={{ marginHorizontal: -14, aspectRatio: 4 / 3 }}>
          <Svg accessible={false} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} width="100%" height="100%">
            <Defs>
              <RadialGradient id="halo" cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor="#ffffff" stopOpacity={0.17} />
                <Stop offset="1" stopColor="#ffffff" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect x={0} y={0} width="100%" height="100%" fill="url(#halo)" />
          </Svg>
          <MovingImage
            source={require("./assets/sofi-moto.webp")}
            autoplay={!still}
            contentFit="contain"
            accessible={false}
            style={{ width: "100%", height: "100%" }}
          />
        </View>
        <Title before={name ? `Listo, ${name}.\nYa estás ` : "Listo.\nYa estás "} word="dentro" color="#ffffff" />
        <T size={16} color="#c9c9d1">
          Tu correo quedó confirmado. Falta un paso para que una tienda te pueda agregar.
        </T>
      </View>
      <Action label="Completar mi perfil" onPress={onNext} />
    </InkPage>
  )
}
