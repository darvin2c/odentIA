import * as SecureStore from "expo-secure-store"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  ActivityIndicator,
  AppState,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native"
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context"
import type { CourierDay, CourierMe, CourierToday } from "../api/src/courier-view"
import { account, authHeaders, clearIdentity, HttpError, request } from "./client"
import { Action, styles } from "./controls"
import { DeviceTools, disableDevice } from "./device"
import { Entry } from "./entry"
import { Orders } from "./orders"
import { MyCode, Profile, VersionLine } from "./profile"
import { useQueue } from "./queue"

type Identity = { id: string; me: CourierMe }
const LOGOUT = "courier.pending-logout"
const DEVICE_OWNER = "courier.session-owner"

export default function App() {
  const [who, setWho] = useState<Identity | null>(null)
  const [state, setState] = useState<"loading" | "entry" | "home" | "retry" | "logout">("loading")
  const [message, setMessage] = useState("")
  const boot = async () => {
    if (await SecureStore.getItemAsync(LOGOUT)) {
      setState("logout")
      return
    }
    const session = await account<{ user: { id: string } } | null>("/get-session")
    const previous = await SecureStore.getItemAsync(DEVICE_OWNER)
    if (previous && previous !== session?.user?.id) {
      // La sesión venció o cambió con la app cerrada. Retira los avisos y la ubicación
      // antes de mostrar otra cuenta en este celular.
      await signOut()
      return
    }
    if (!session?.user) {
      clearIdentity()
      setWho(null)
      setState("entry")
      return
    }
    const me = await request<CourierMe>("/api/courier/me")
    await SecureStore.setItemAsync(DEVICE_OWNER, session.user.id)
    setWho({ id: session.user.id, me })
    setState("home")
  }
  const load = async () => {
    try {
      await boot()
    } catch (e) {
      setMessage((e as Error).message)
      setState("retry")
    }
  }
  const finishLogout = useCallback(async () => {
    await disableDevice()
    try {
      await account("/sign-out", {})
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 401)) throw e
    }
    clearIdentity()
    await SecureStore.deleteItemAsync(DEVICE_OWNER)
    await SecureStore.deleteItemAsync(LOGOUT)
    setMessage("")
    setState("entry")
  }, [])
  useEffect(() => {
    void load()
  }, [])
  useEffect(() => {
    if (state !== "logout") return
    let busy = false
    const retry = async () => {
      if (busy) return
      busy = true
      try {
        await finishLogout()
      } catch (e) {
        setMessage((e as Error).message)
      } finally {
        busy = false
      }
    }
    void retry()
    const timer = setInterval(() => void retry(), 10000)
    return () => clearInterval(timer)
  }, [state, finishLogout])
  async function signOut() {
    await SecureStore.setItemAsync(LOGOUT, "1")
    clearIdentity()
    setWho(null)
    setState("logout")
  }
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: "#f8f6f3" }}>
        {state === "home" && who ? (
          <Work key={who.id} identity={who} signOut={signOut} signedOut={() => void signOut()} />
        ) : (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
            <Text style={styles.heading}>gestorIA Reparto</Text>
            {state === "entry" ? (
              <Entry onEnter={boot} />
            ) : state === "retry" ? (
              <>
                <Text style={styles.error}>{message}</Text>
                <Action label="Volver a intentar" onPress={load} />
              </>
            ) : (
              <>
                <ActivityIndicator />
                <Text>
                  {state === "logout"
                    ? "Cerrando sesión. Si estás sin señal, se completará al reconectar."
                    : "Abriendo Reparto…"}
                </Text>
                {state === "logout" && message ? <Text>{message}</Text> : null}
              </>
            )}
            <VersionLine />
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  )
}

type Tab = "Hoy" | "Mi perfil" | "Mi QR"
function Work({
  identity,
  signOut,
  signedOut,
}: {
  identity: Identity
  signOut: () => Promise<void>
  signedOut: () => void
}) {
  const [me, setMe] = useState(identity.me)
  const [tab, setTab] = useState<Tab>(me.profile ? "Hoy" : "Mi perfil")
  const scroll = useRef<ScrollView>(null)
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false })
  }, [tab])
  const [days, setDays] = useState<CourierDay[]>([])

  const [headers, setHeaders] = useState<Record<string, string>>({})
  const [error, setError] = useState("")
  const [ready, setReady] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [joined, setJoined] = useState("")
  const stores = useRef(new Set(identity.me.stores.map((s) => s.storeId)))
  const alive = useRef(true)
  const loading = useRef(false)
  const refresh = useCallback(async () => {
    if (loading.current || !alive.current) return
    loading.current = true
    try {
      const next = await request<CourierMe>("/api/courier/me")
      if (!alive.current) return
      const added = next.stores.filter((s) => !stores.current.has(s.storeId))
      if (added.length) {
        setJoined(added.map((s) => "Te agregó " + s.name).join(". "))
        setTab("Mi perfil")
      }
      const allowed = new Set(next.stores.map((s) => s.storeId))
      stores.current = allowed
      setMe(next)
      setDays((old) => old.filter((day) => allowed.has(day.store.storeId)))

      const [today, freshHeaders] = await Promise.all([
        request<CourierToday>("/api/courier/today"),
        authHeaders(),
      ])
      if (!alive.current) return
      setDays(today.days)
      setHeaders(freshHeaders)
      setReady(true)
      setError("")
    } catch (e) {
      if (!alive.current) return
      if (e instanceof HttpError && e.status === 401) {
        signedOut()
        return
      }
      setError((e as Error).message)
    } finally {
      loading.current = false
      if (alive.current) setRefreshing(false)
    }
  }, [])
  const { enqueue } = useQueue(identity.id, refresh)
  useEffect(() => {
    alive.current = true
    void refresh()
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void refresh()
    }, 10000)
    const listener = AppState.addEventListener("change", (s) => {
      if (s === "active") void refresh()
    })
    return () => {
      alive.current = false
      clearInterval(timer)
      listener.remove()
    }
  }, [refresh])
  return (
    <ScrollView
      ref={scroll}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.page}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true)
            void refresh()
          }}
        />
      }
    >
      {me.profile && (
        <View accessibilityRole="tablist" style={{ flexDirection: "row", gap: 6 }}>
          {(["Hoy", "Mi perfil"] as const).map((t) => (
            <Pressable
              key={t}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === t }}
              onPress={() => setTab(t)}
              style={{
                flex: 1,
                minHeight: 46,
                alignItems: "center",
                justifyContent: "center",
                borderBottomWidth: tab === t ? 3 : 1,
                borderColor: tab === t ? "#a63e10" : "#ccc",
              }}
            >
              <Text style={styles.fieldLabel}>{t}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {error ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      {joined ? <Text accessibilityLiveRegion="polite">{joined}</Text> : null}
      {tab === "Mi QR" ? (
        <MyCode onClose={() => setTab("Mi perfil")} />
      ) : !me.profile || tab === "Mi perfil" ? (
        <Profile
          me={me}
          save={(value) => {
            setMe(value)
            void refresh()
          }}
          showQR={() => setTab("Mi QR")}
          signOut={signOut}
        />
      ) : (
        <>
          <Text style={styles.title}>Hoy</Text>
          {!me.stores.length ? (
            <View style={styles.card}>
              <Text>
                Todavía no tienes tiendas. Muestra tu código a quien administra la tienda.
              </Text>
              <Action label="Mostrar mi QR" onPress={() => setTab("Mi QR")} />
            </View>
          ) : ready ? (
            <Orders days={days} enqueue={enqueue} photoHeaders={headers} />
          ) : (
            <ActivityIndicator />
          )}
        </>
      )}
      {me.profile && <DeviceTools days={days} />}
    </ScrollView>
  )
}
