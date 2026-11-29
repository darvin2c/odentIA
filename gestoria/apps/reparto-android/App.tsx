import { bindNotices, disableNotices } from "./notices"
import { nativeApplicationVersion, nativeBuildVersion } from "expo-application"
import * as Location from "expo-location"
import * as Notifications from "expo-notifications"
import { useEffect, useRef, useState } from "react"
import {
  Alert,
  BackHandler,
  Button,
  Linking,
  PermissionsAndroid,
  Platform,
  Text,
  View,
} from "react-native"
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context"
import { WebView } from "react-native-webview"
import {
  clearReminder,
  locationPermission,
  pauseReminder,
  startLocation,
  stopLocation,
} from "./location"
import { API, installUpdate, type Release, SITE } from "./update"

const internal = (url: string) => url === SITE || url.startsWith(SITE + "/")

export default function App() {
  const web = useRef<WebView>(null)
  const history = useRef(false)
  const [failed, setFailed] = useState(false)
  const updating = useRef(false)
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!history.current) return false
      web.current?.goBack()
      return true
    })
    return () => back.remove()
  }, [])
  async function message(raw: string, origin: string) {
    if (!internal(origin) || raw.length > 2048) return
    const data = JSON.parse(raw)
    if (data.type === "camera-permission") {
      const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA)
      web.current?.postMessage(
        JSON.stringify({ type: "camera-ready", granted: result === "granted" }),
      )
    }
    if (data.type === "interrupted") {
      const brand = Platform.OS === "android" ? Platform.constants.Brand : ""
      if (/xiaomi|huawei|oppo|vivo|samsung/i.test(brand))
        Alert.alert(
          `Ubicación en tu ${brand}`,
          "Si se cortó con la pantalla apagada, abre los ajustes de Reparto y revisa Batería. Según el modelo puede aparecer «Sin restricciones» o «Inicio automático».",
          [
            { text: "Cerrar" },
            { text: "Abrir ajustes", onPress: () => void Linking.openSettings() },
          ],
        )
    }
    if (
      data.type === "location-check" &&
      !(await Location.hasStartedLocationUpdatesAsync("courier-location"))
    ) {
      web.current?.postMessage(JSON.stringify({ type: "location-missing" }))
    }
    if (data.type === "location-permission") {
      web.current?.postMessage(
        JSON.stringify({ type: "location-permission", granted: await locationPermission() }),
      )
    }
    if (data.type === "location-start") {
      await clearReminder()
      await startLocation(data).catch(() =>
        web.current?.postMessage(JSON.stringify({ type: "location-failed" })),
      )
    }
    if (data.type === "location-stop") {
      await stopLocation()
      if (data.paused) await pauseReminder()
      else await clearReminder()
    }
    if (data.type === "update" && !updating.current) {
      updating.current = true
      try {
        const res = await fetch(API + "/api/courier/app-version")
        if (!res.ok) throw new Error()
        const release: Release = await res.json()
        if (release.latest > Number(nativeBuildVersion)) await installUpdate(release)
      } finally {
        updating.current = false
      }
    }
    if (data.type === "disable-notices") await disableNotices()
    if (data.type === "bind-notices" && typeof data.device === "string")
      await bindNotices(data.device)
    if (data.type === "enable-notices" || data.type === "refresh-notices") {
      await Notifications.setNotificationChannelAsync("deliveries", {
        name: "Entregas",
        importance: Notifications.AndroidImportance.DEFAULT,
      })
      const permission =
        data.type === "refresh-notices"
          ? await Notifications.getPermissionsAsync()
          : await Notifications.requestPermissionsAsync()
      if (!permission.granted) return
      const token = await Notifications.getDevicePushTokenAsync()
      web.current?.postMessage(JSON.stringify({ type: "notice-token", token: token.data }))
    }
  }
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1 }}>
        {!SITE ? (
          <View style={{ padding: 24, gap: 12 }}>
            <Text accessibilityRole="header">Reparto de prueba</Text>
            <Text>Versión {nativeApplicationVersion}</Text>
            <Text>La instalación está lista. Para ver tus pedidos se necesita una compilación conectada a la tienda de prueba.</Text>
          </View>
        ) : failed ? (
          <View>
            <Text>No pudimos abrir Reparto. Revisa tu conexión.</Text>
            <Button title="Volver a intentar" onPress={() => setFailed(false)} />
          </View>
        ) : (
          <WebView
            ref={web}
            source={{ uri: SITE }}
            originWhitelist={["*"]}
            onNavigationStateChange={(state) => {
              history.current = state.canGoBack
              if (internal(state.url) && new URL(state.url).pathname === "/login") {
                void disableNotices().catch(() => undefined)
                void stopLocation().catch(() => undefined)
              }
            }}
            onError={() => setFailed(true)}
            allowFileAccess={false}
            mixedContentMode="never"
            geolocationEnabled={false}
            setSupportMultipleWindows={false}
            onShouldStartLoadWithRequest={({ url }) => {
              if (internal(url)) return true
              if (/^(https:\/\/|tel:|sms:|geo:)/.test(url))
                void Linking.openURL(url).catch(() => undefined)
              return false
            }}
            onMessage={(event) => {
              void message(event.nativeEvent.data, event.nativeEvent.url).catch(() =>
                Alert.alert(
                  "Reparto",
                  "No pudimos completar la acción. Puedes seguir repartiendo.",
                ),
              )
            }}
            applicationNameForUserAgent={`GestoriaReparto/${nativeBuildVersion ?? 1}`}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  )
}
