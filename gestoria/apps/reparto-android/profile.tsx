import { nativeBuildVersion } from "expo-application"
import { File } from "expo-file-system"
import { manipulateAsync, SaveFormat } from "expo-image-manipulator"
import * as Picker from "expo-image-picker"
import * as Updates from "expo-updates"
import QRCode from "qrcode"
import { useEffect, useMemo, useState } from "react"
import { Alert, Image, Text, View } from "react-native"
import Svg, { Path, Rect } from "react-native-svg"
import type { CourierMe } from "../api/src/courier-view"
import { authHeaders, request } from "./client"
import { Action, Field, styles } from "./controls"
import { API } from "./update"
import { versionLabel } from "./version"

/** El número del APK y, si llegó, la actualización por aire que corre (para soporte). */
export function VersionLine() {
  return (
    <Text style={{ color: "#6b5f57", textAlign: "center" }}>
      {versionLabel(nativeBuildVersion, Updates)}
    </Text>
  )
}

type Pairing = { code: string; expiresAt: string }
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
  const seconds = ticket ? Math.max(0, Math.ceil((Date.parse(ticket.expiresAt) - now) / 1000)) : 0
  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Mi QR</Text>
      <Text style={styles.body}>Muéstraselo a la persona que administra la tienda.</Text>
      {qr && seconds > 0 && (
        <>
          <View
            accessible
            accessibilityLabel="Código QR presencial"
            style={{ alignSelf: "center" }}
          >
            <Svg width={203} height={203} viewBox={`0 0 ${qr.size} ${qr.size}`}>
              <Rect width={qr.size} height={qr.size} fill="white" />
              <Path d={qr.path} fill="black" />
            </Svg>
          </View>
          <Text selectable style={[styles.title, { textAlign: "center", letterSpacing: 3 }]}>
            {ticket?.code}
          </Text>
          <Text>Sirve una vez. Vence en {Math.ceil(seconds / 60)} min.</Text>
        </>
      )}
      {ticket && seconds === 0 && <Text>El código venció.</Text>}
      {error ? <Text accessibilityRole="alert">{error}</Text> : null}
      <Action label="Generar otro código" onPress={generate} secondary />
      <Action label="Volver" onPress={onClose} secondary />
    </View>
  )
}

export function Profile({
  me,
  save,
  showQR,
  signOut,
}: {
  me: CourierMe
  save: (me: CourierMe) => void
  showQR: () => void
  signOut: () => Promise<void>
}) {
  const [name, setName] = useState(me.profile?.name ?? me.person.name)
  const [vehicle, setVehicle] = useState(me.profile?.vehicle ?? "")
  const [plate, setPlate] = useState(me.profile?.plate ?? "")
  const [photo, setPhoto] = useState<{ uri: string; headers: Record<string, string> } | null>(null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let keep = true
    if (me.profile?.photo)
      void authHeaders()
        .then((headers) => {
          if (keep) setPhoto({ uri: API + "/api/courier/profile/photo?v=" + revision, headers })
        })
        .catch(() => {})
    return () => {
      keep = false
    }
  }, [me.profile?.photo, revision])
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
      setRevision(Date.now())
    } finally {
      file.delete()
    }
  }
  return (
    <>
      <View style={styles.card}>
        <Text style={styles.title}>
          {me.profile ? "Mi perfil" : "Completa tu perfil de repartidor"}
        </Text>
        <Text>{me.person.email}</Text>
        {photo && (
          <Image
            accessibilityLabel="Mi foto"
            source={photo}
            style={{ height: 80, width: 80, borderRadius: 40 }}
          />
        )}
        <Field label="Tu nombre" value={name} onChangeText={setName} maxLength={80} />
        <Field label="Con qué repartes" value={vehicle} onChangeText={setVehicle} maxLength={60} />
        <Field
          label="Placa, si corresponde"
          value={plate}
          onChangeText={setPlate}
          autoCapitalize="characters"
          maxLength={10}
        />
        <Action
          label="Guardar perfil"
          disabled={!name.trim()}
          onPress={async () =>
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
          }
        />
        {me.profile && (
          <>
            <Action label="Tomar foto de perfil" onPress={() => upload(true)} secondary />
            <Action label="Elegir foto de la galería" onPress={() => upload(false)} secondary />
          </>
        )}
      </View>
      {me.profile && (
        <View style={styles.card}>
          <Text style={styles.heading}>Mis tiendas</Text>
          {me.stores.map((store) => (
            <View key={store.storeId}>
              <Text style={styles.body}>{store.name}</Text>
              {!store.team && (
                <Action
                  label={"Salir de " + store.name}
                  secondary
                  onPress={() => {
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
                  }}
                />
              )}
            </View>
          ))}
          {!me.stores.length && (
            <Text>Todavía no tienes tiendas. Muestra tu QR en la tienda para que te agreguen.</Text>
          )}
          <Action label="Mostrar mi QR" onPress={showQR} />
        </View>
      )}
      <Action label="Cerrar sesión" onPress={signOut} secondary />
      <VersionLine />
    </>
  )
}
