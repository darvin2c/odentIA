import { nativeBuildVersion } from "expo-application"
import { File } from "expo-file-system"
import { manipulateAsync, SaveFormat } from "expo-image-manipulator"
import * as Picker from "expo-image-picker"
import * as Updates from "expo-updates"
import QRCode from "qrcode"
import { type ReactNode, useEffect, useMemo, useState } from "react"
import { Alert, Image, Pressable, ScrollView, Switch, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import Svg, { Path, Rect } from "react-native-svg"
import type { CourierMe } from "../api/src/courier-view"
import { authHeaders, request } from "./client"
import { Action, Bar, Card, Field, Label, StoreTag, T } from "./controls"
import type { NoticeState } from "./device"
import { Icon, type IconName } from "./icons"
import { InkTop, Logo } from "./orders"
import { INK, mono, ORANGE, serif, useTheme } from "./theme"
import { API } from "./update"
import { versionLabel } from "./version"

/** El número del APK y, si llegó, la actualización por aire que corre (para soporte). */
export function versionText() {
  return versionLabel(nativeBuildVersion, Updates)
}

export function VersionLine({ color }: { color?: string }) {
  const theme = useTheme()
  return (
    <T size={15} color={color ?? theme.muted} style={{ textAlign: "center" }}>
      {versionText()}
    </T>
  )
}

/** Un título con su palabra en la cursiva de la marca (solo al entrar y en la bienvenida). */
export function Title({
  before,
  word,
  after = "",
  color,
  size = 31,
}: {
  before: string
  word: string
  after?: string
  color?: string
  size?: number
}) {
  const theme = useTheme()
  return (
    <T accessibilityRole="header" size={size} weight={700} color={color} style={{ letterSpacing: -1, lineHeight: Math.round(size * 1.12) }}>
      {before}
      <T size={Math.round(size * 1.2)} color={color === "#ffffff" ? "#ff7a3d" : theme.link} style={serif()}>
        {word}
      </T>
      {after}
    </T>
  )
}

/** Una pantalla de tinta a lo alto (Mi QR, bienvenida, cerrar sesión). */
export function InkPage({ children, center }: { children: ReactNode; center?: boolean }) {
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: INK }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: insets.top + 12,
        paddingBottom: insets.bottom + 16,
        paddingHorizontal: 22,
        gap: 14,
        justifyContent: center ? "center" : "flex-start",
      }}
    >
      <Bar onInk />
      {children}
    </ScrollView>
  )
}

type Pairing = { code: string; expiresAt: string }
/** El código vence en 5 minutos (`courier-pairing.ts`): la barra muestra lo que queda. */
const PAIRING_MS = 5 * 60_000

export function MyCode({ onClose }: { onClose: () => void }) {
  const [ticket, setTicket] = useState<Pairing | null>(null)
  const [now, setNow] = useState(Date.now)
  const [error, setError] = useState("")
  const generate = async () => {
    setTicket(null)
    setError("")
    try {
      setTicket(await request<Pairing>("/api/courier/pairing", { method: "POST" }))
      setNow(Date.now())
    } catch (e) {
      setError((e as Error).message)
    }
  }
  useEffect(() => {
    void generate()
    const clock = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(clock)
  }, [])
  const qr = useMemo(() => {
    if (!ticket) return null
    const matrix = QRCode.create(ticket.code).modules
    const margin = 4
    const parts: string[] = []
    for (let y = 0; y < matrix.size; y++) {
      for (let x = 0; x < matrix.size; x++) {
        if (matrix.get(y, x)) parts.push(`M${x + margin} ${y + margin}h1v1h-1z`)
      }
    }
    return { size: matrix.size + 2 * margin, path: parts.join("") }
  }, [ticket])
  const left = ticket ? Math.max(0, Date.parse(ticket.expiresAt) - now) : 0
  const seconds = Math.ceil(left / 1000)
  return (
    <InkPage>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver a Yo"
          onPress={onClose}
          style={{ minHeight: 56, minWidth: 76, flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Icon name="back" color="#ffffff" />
          <T size={16} weight={600} color="#ffffff">
            Yo
          </T>
        </Pressable>
        <Logo />
      </View>
      <View style={{ alignItems: "center", gap: 12 }}>
        <Title before="Mi " word="QR" color="#ffffff" />
        <T size={16} color="#c9c9d1" style={{ textAlign: "center" }}>
          Muéstraselo a la persona que administra la tienda. Te agrega en el momento, sin enlaces.
        </T>
        {qr && seconds > 0 ? (
          <>
            <View
              accessible
              accessibilityLabel="Código QR presencial"
              style={{ backgroundColor: "white", padding: 12, borderRadius: 18 }}
            >
              <Svg width={216} height={216} viewBox={`0 0 ${qr.size} ${qr.size}`}>
                <Rect width={qr.size} height={qr.size} fill="white" />
                <Path d={qr.path} fill="black" />
              </Svg>
            </View>
            {/* El código va junto, sin espacios: así se lee y se escribe igual en la tienda. */}
            <T selectable size={34} color="#ffffff" style={[mono(), { letterSpacing: 5 }]} maxFontSizeMultiplier={1.2}>
              {ticket?.code}
            </T>
            <View style={{ alignSelf: "stretch", height: 6, borderRadius: 3, backgroundColor: "#26262a", overflow: "hidden" }}>
              <View style={{ width: `${Math.min(100, (left / PAIRING_MS) * 100)}%`, height: 6, backgroundColor: ORANGE }} />
            </View>
            <T size={15} color="#c9c9d1">
              Sirve una vez. Vence en {Math.ceil(seconds / 60)} min.
            </T>
          </>
        ) : null}
        {ticket && seconds === 0 ? (
          <T size={16} color="#ffffff">
            El código venció.
          </T>
        ) : null}
        {error ? (
          <T accessibilityRole="alert" size={15} color="#ff8a80">
            {error}
          </T>
        ) : null}
      </View>
      <View style={{ flex: 1 }} />
      <Action label="Generar otro código" kind="onInk" onPress={generate} />
    </InkPage>
  )
}

/** Completar el perfil (la primera vez) o cambiarlo desde «Yo». */
export function ProfileEdit({
  me,
  save,
  onBack,
  signOut,
}: {
  me: CourierMe
  save: (me: CourierMe) => void
  onBack?: () => void
  /** La primera vez no hay «Yo»: se puede salir desde aquí (celular compartido, otra cuenta). */
  signOut?: () => Promise<void>
}) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const [name, setName] = useState(me.profile?.name ?? me.person.name)
  const [vehicle, setVehicle] = useState(me.profile?.vehicle ?? "")
  const [plate, setPlate] = useState(me.profile?.plate ?? "")
  const photo = useProfilePhoto(me)
  async function upload(camera: boolean) {
    if (camera && !(await Picker.requestCameraPermissionsAsync()).granted)
      throw new Error("Permite usar la cámara o elige una foto de tu galería.")
    const result = camera
      ? await Picker.launchCameraAsync({ mediaTypes: ["images"] })
      : await Picker.launchImageLibraryAsync({ mediaTypes: ["images"] })
    if (result.canceled) return
    const asset = result.assets[0]!
    const resized = await manipulateAsync(
      asset.uri,
      [{ resize: asset.width >= asset.height ? { width: 720 } : { height: 720 } }],
      { format: SaveFormat.JPEG, compress: 0.78 },
    )
    const file = new File(resized.uri)
    try {
      save(
        await request<CourierMe>("/api/courier/profile/photo", {
          method: "POST",
          headers: { "Content-Type": "image/jpeg" },
          body: await file.arrayBuffer(),
        }),
      )
      photo.renew()
    } finally {
      file.delete()
    }
  }
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 16, paddingHorizontal: 22, gap: 14 }}
    >
      <Bar />
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Volver a Yo"
          onPress={onBack}
          style={{ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start" }}
        >
          <Icon name="back" color={theme.text} />
          <T size={16} weight={600}>
            Yo
          </T>
        </Pressable>
      ) : null}
      {me.profile ? (
        <T accessibilityRole="header" size={31} weight={700} style={{ letterSpacing: -1 }}>
          Mi perfil
        </T>
      ) : (
        <Title before="Completa tu perfil de " word="repartidor" />
      )}
      <T size={16} color={theme.muted}>
        Lo llenas una vez y vale para todas tus tiendas. Cada tienda ve tu nombre y tu foto antes de
        agregarte.
      </T>
      <T size={15} color={theme.muted}>
        Entraste con {me.person.email}
      </T>
      {me.profile ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          {photo.source ? (
            <Image accessibilityLabel="Mi foto" source={photo.source} style={{ width: 84, height: 84, borderRadius: 42 }} />
          ) : (
            <View style={{ width: 84, height: 84, borderRadius: 42, borderWidth: 2, borderStyle: "dashed", borderColor: theme.muted, alignItems: "center", justifyContent: "center" }}>
              <Icon name="cam" color={theme.muted} size={30} />
            </View>
          )}
          <View style={{ flex: 1, gap: 4 }}>
            <Action label="Tomar foto de perfil" kind="outline" compact onPress={() => upload(true)} />
            <Action label="Elegir de la galería" kind="link" onPress={() => upload(false)} />
          </View>
        </View>
      ) : null}
      <Field label="Tu nombre" value={name} onChangeText={setName} maxLength={80} autoComplete="name" />
      <Field label="Con qué repartes" value={vehicle} onChangeText={setVehicle} maxLength={60} placeholder="Moto Honda Wave" />
      <Field
        label="Placa, si corresponde"
        value={plate}
        onChangeText={setPlate}
        autoCapitalize="characters"
        maxLength={10}
      />
      <View style={{ flex: 1 }} />
      <Action
        label="Guardar perfil"
        disabled={!name.trim()}
        onPress={async () => {
          save(
            await request<CourierMe>("/api/courier/profile", {
              method: "PATCH",
              body: JSON.stringify({
                name: name.trim(),
                vehicle: vehicle.trim(),
                plate: plate.toUpperCase().trim(),
              }),
            }),
          )
          onBack?.()
        }}
      />
      {signOut ? <Action label="Cerrar sesión" kind="link" icon="out" onPress={signOut} /> : null}
    </ScrollView>
  )
}

/** Su foto (pide sesión); `renew` la vuelve a pedir después de cambiarla. */
function useProfilePhoto(me: CourierMe) {
  const [source, setSource] = useState<{ uri: string; headers: Record<string, string> } | null>(null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let keep = true
    if (me.profile?.photo)
      void authHeaders()
        .then((headers) => {
          if (keep) setSource({ uri: API + "/api/courier/profile/photo?v=" + revision, headers })
        })
        .catch(() => {})
    return () => {
      keep = false
    }
  }, [me.profile?.photo, revision])
  return { source, renew: () => setRevision(Date.now()) }
}

function Line({
  icon,
  title,
  sub,
  right,
  onPress,
}: {
  icon: IconName
  title: string
  sub?: string
  right?: ReactNode
  onPress?: () => void
}) {
  const theme = useTheme()
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={onPress ? [title, sub].filter(Boolean).join(", ") : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={{ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 6 }}
    >
      <Icon name={icon} color={theme.text} />
      <View style={{ flex: 1 }}>
        <T size={16} weight={700}>
          {title}
        </T>
        {sub ? (
          <T size={15} color={theme.muted}>
            {sub}
          </T>
        ) : null}
      </View>
      {right ?? (onPress ? <Icon name="go" color={theme.muted} /> : null)}
    </Pressable>
  )
}

/** «Yo»: su perfil, «Mi QR», sus tiendas, avisos, ubicación, versión y cerrar sesión. */
export function MeTab({
  me,
  save,
  showQR,
  edit,
  signOut,
  notices,
  update,
  onUpdate,
}: {
  me: CourierMe
  save: (me: CourierMe) => void
  showQR: () => void
  edit: () => void
  signOut: () => Promise<void>
  notices: NoticeState
  update: "none" | "new" | "old"
  onUpdate: () => Promise<void>
}) {
  const theme = useTheme()
  const photo = useProfilePhoto(me)
  const name = me.profile?.name ?? me.person.name
  const ride = [me.profile?.vehicle, me.profile?.plate].filter(Boolean).join(" · ")
  return (
    <View style={{ flex: 1 }}>
      <InkTop right="Yo">
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          {photo.source ? (
            <Image accessibilityLabel="Mi foto" source={photo.source} style={{ width: 68, height: 68, borderRadius: 34, borderWidth: 2, borderColor: ORANGE }} />
          ) : (
            <View style={{ width: 68, height: 68, borderRadius: 34, backgroundColor: "#26262a", borderWidth: 2, borderColor: ORANGE, alignItems: "center", justifyContent: "center" }}>
              <T size={22} weight={700} color="#ffffff" maxFontSizeMultiplier={1}>
                {initialsOf(name)}
              </T>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <T size={23} weight={700} color="#ffffff" style={{ letterSpacing: -0.5 }}>
              {name}
            </T>
            {ride ? (
              <T size={15} color="#c9c9d1">
                {ride}
              </T>
            ) : null}
            <T size={15} color="#c9c9d1">
              {me.person.email}
            </T>
          </View>
        </View>
      </InkTop>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 10 }}>
        <Action label="Mostrar mi QR" icon="qr" onPress={showQR} />
        <Card style={{ gap: 12 }}>
          <Label>Mis tiendas</Label>
          {me.stores.map((store) => (
            <View key={store.storeId} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <StoreTag name={store.name} color={store.color} />
              {store.team ? (
                <T size={15} color={theme.muted}>
                  Eres de su equipo
                </T>
              ) : (
                <Action
                  label="Salir de la tienda"
                  kind="outline"
                  compact
                  hint={`Dejas de repartir para ${store.name}`}
                  onPress={() =>
                    Alert.alert(
                      "¿Salir de " + store.name + "?",
                      "Tus pedidos quedarán para que la tienda los reasigne.",
                      [
                        { text: "Cancelar" },
                        {
                          text: "Salir",
                          onPress: () =>
                            void request("/api/courier/stores/" + store.storeId + "/leave", {
                              method: "POST",
                            })
                              .then(() => request<CourierMe>("/api/courier/me"))
                              .then(save)
                              .catch((e) => Alert.alert("Reparto", e.message)),
                        },
                      ],
                    )
                  }
                />
              )}
            </View>
          ))}
          {!me.stores.length ? (
            <T size={15}>Todavía no tienes tiendas. Muestra tu QR en la tienda para que te agreguen.</T>
          ) : null}
        </Card>
        <Card style={{ gap: 2 }}>
          <Line icon="yo" title="Editar mi perfil" sub="Foto, nombre, con qué repartes y placa" onPress={edit} />
          {notices.shown ? (
            <Line
              icon="bell"
              title="Avisos de entregas"
              sub={notices.on ? "Activados en este celular" : "Apagados en este celular"}
              right={
                <Switch
                  accessibilityLabel="Avisos de entregas"
                  value={notices.on}
                  onValueChange={(on) => void (on ? notices.enable() : notices.disable())}
                  trackColor={{ true: "#CF3C00" }}
                />
              }
            />
          ) : null}
          {notices.problem ? (
            <T accessibilityRole="alert" size={15} color={theme.bad}>
              {notices.problem}
            </T>
          ) : null}
          <Line icon="pin" title="Ubicación" sub="Solo desde «Salí» hasta tu última entrega" />
          <Line
            icon="down"
            title={versionText()}
            sub={update === "none" ? "Estás al día" : update === "old" ? "Tu app es antigua: actualízala" : "Hay una versión nueva"}
            right={
              update === "none" ? (
                <View style={{ backgroundColor: theme.okBg, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 3 }}>
                  <T size={15} weight={600} color={theme.ok}>
                    Al día
                  </T>
                </View>
              ) : (
                <Action label="Actualizar" compact onPress={onUpdate} />
              )
            }
          />
        </Card>
        <Action label="Cerrar sesión" kind="link" icon="out" onPress={signOut} />
      </ScrollView>
    </View>
  )
}

export const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join("") || "·"
