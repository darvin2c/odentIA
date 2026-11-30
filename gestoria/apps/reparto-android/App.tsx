import { Geist_400Regular } from "@expo-google-fonts/geist/400Regular"
import { Geist_500Medium } from "@expo-google-fonts/geist/500Medium"
import { Geist_600SemiBold } from "@expo-google-fonts/geist/600SemiBold"
import { Geist_700Bold } from "@expo-google-fonts/geist/700Bold"
import { Geist_800ExtraBold } from "@expo-google-fonts/geist/800ExtraBold"
import { GeistMono_600SemiBold } from "@expo-google-fonts/geist-mono/600SemiBold"
import { InstrumentSerif_400Regular_Italic } from "@expo-google-fonts/instrument-serif/400Regular_Italic"
import { useFonts } from "expo-font"
import * as Linking from "expo-linking"
import * as SecureStore from "expo-secure-store"
import { useCallback, useEffect, useRef, useState } from "react"
import { AppState, Pressable, View } from "react-native"
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context"
import { type CourierDay, type CourierMe, type CourierToday, dayTitle } from "../api/src/courier-view"
import {
  account,
  authHeaders,
  cancelPending,
  clearIdentity,
  getSession,
  HttpError,
  request,
  requireCheck,
} from "./client"
import { Action, Sheet, StoreTag, T } from "./controls"
import { MoneyTab } from "./cash"
import {
  BUILD,
  disableDevice,
  getRelease,
  openDevice,
  updateState,
  useNotices,
  useRelease,
  useTrip,
} from "./device"
import { dismissAll } from "./ask"
import { Asks } from "./asks"
import { clearConfirm, Entry, pendingConfirm } from "./entry"
import { Icon, type IconName } from "./icons"
import { type MailKind, type MailLink, readMailLink, withSession } from "./mail-link"
import { Today } from "./orders"
import { InkPage, initialsOf, MeTab, MyCode, ProfileEdit, Title, VersionLine } from "./profile"
import { useQueue } from "./queue"
import { forgetDays, type Opening, rememberDays, remembered, rememberIdentity } from "./startup"
import { wipeVault } from "./vault"
import { NoSignal, Waiting } from "./waiting"
import { ORANGE, setFontsReady, useTheme } from "./theme"
import { installUpdate, SITE } from "./update"

const LOGOUT = "courier.pending-logout"
const DEVICE_OWNER = "courier.session-owner"
/** Siempre la misma lista vacía: una nueva en cada dibujo repetiría lo de la ubicación. */
const NO_DAYS: CourierDay[] = []

/** Los enlaces ya atendidos: al volver a montar no se canjean otra vez. */
const handled = new Set<string>()

export default function App() {
  const [loaded, failed] = useFonts({
    "Geist-400": Geist_400Regular,
    "Geist-500": Geist_500Medium,
    "Geist-600": Geist_600SemiBold,
    "Geist-700": Geist_700Bold,
    "Geist-800": Geist_800ExtraBold,
    "GeistMono-600": GeistMono_600SemiBold,
    "Serif-Italic": InstrumentSerif_400Regular_Italic,
  })
  // Sin las letras, la app sigue con las del sistema: nunca se queda en blanco.
  if (failed) setFontsReady(false)
  if (!loaded && !failed) return null
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  )
}

function Root() {
  const theme = useTheme()
  const [who, setWho] = useState<Opening | null>(null)
  const [state, setState] = useState<"loading" | "entry" | "home" | "retry" | "logout">("loading")
  const [message, setMessage] = useState("")
  /** No abrió porque no hay conexión. */
  const [unreachable, setUnreachable] = useState(false)
  const attempt = useRef(0)
  const opening = useRef(false)
  /** El enlace del correo que abrió la app, mientras se decide qué hacer con él. */
  const [link, setLink] = useState<MailLink | null>(null)
  /** Llegó con una sesión abierta: no se usa sin preguntar. */
  const [asking, setAsking] = useState<MailLink | null>(null)
  const [confirmAgain, setConfirmAgain] = useState<MailKind | null>(null)
  const stateRef = useRef(state)
  stateRef.current = state
  const whoRef = useRef(who)
  whoRef.current = who

  const boot = async () => {
    requireCheck(null)
    if (await SecureStore.getItemAsync(LOGOUT)) {
      setState("logout")
      return
    }
    const session = await getSession()
    const previous = await SecureStore.getItemAsync(DEVICE_OWNER)
    if (previous && previous !== session?.user?.id) {
      // La sesión venció o cambió con la app cerrada. Retira los avisos y la ubicación
      // antes de mostrar otra cuenta en este celular.
      await signOut()
      return
    }
    // Un enlace canjeado y todavía sin confirmar como suyo: no se entra con esa sesión.
    const unconfirmed = await pendingConfirm()
    if (unconfirmed && session?.user) {
      clearIdentity()
      setWho(null)
      setConfirmAgain(unconfirmed)
      setState("entry")
      return
    }
    if (unconfirmed) await clearConfirm()
    if (!session?.user) {
      clearIdentity()
      setWho(null)
      setState("entry")
      return
    }
    const me = await request<CourierMe>("/api/courier/me")
    await SecureStore.setItemAsync(DEVICE_OWNER, session.user.id)
    void rememberIdentity({ id: session.user.id, me })
    setWho({ id: session.user.id, me })
    setState("home")
  }
  /**
   * Abre al instante con la cuenta y la lista de la última vez, y comprueba por detrás que la
   * sesión sigue siendo de esa cuenta antes de pedir nada. Sin nada guardado, o con un cierre o un
   * enlace pendiente, se abre esperando al servidor.
   */
  const openRemembered = async () => {
    if (await SecureStore.getItemAsync(LOGOUT)) return false
    const owner = await SecureStore.getItemAsync(DEVICE_OWNER)
    if (!owner || (await pendingConfirm())) return false
    const found = await remembered(owner)
    if (!found) return false
    requireCheck(async () => {
      let same = false
      try {
        same = (await getSession())?.user?.id === owner
      } catch (e) {
        // Sin señal o con el servidor caído se comprueba después; lo guardado sigue a la vista.
        if (!(e instanceof HttpError && (e.status === 401 || e.status === 403))) throw e
      }
      if (same) return
      // Venció, se bloqueó o cambió con la app cerrada: se sale sin usar esa sesión.
      requireCheck(null)
      await signOut()
    })
    setWho(found)
    setState("home")
    return true
  }
  /** Con `again` corta lo que seguía esperando; sin él, no se pisa un intento en camino. */
  const load = async (again = false) => {
    if (opening.current && !again) return
    if (again) cancelPending()
    const turn = ++attempt.current
    opening.current = true
    try {
      if (!(await openRemembered())) await boot()
    } catch (e) {
      if (turn !== attempt.current) return
      setMessage((e as Error).message)
      setUnreachable(e instanceof HttpError && e.status === 0)
      setState("retry")
    } finally {
      if (turn === attempt.current) opening.current = false
    }
  }
  const finishLogout = useCallback(async () => {
    // «account»: la cuenta de un enlace ajeno, que nunca entró a trabajar en este celular; no hay
    // ubicación ni avisos que retirar.
    if ((await SecureStore.getItemAsync(LOGOUT)) !== "account") await disableDevice()
    try {
      await account("/sign-out", {})
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 401)) throw e
    }
    clearIdentity()
    await wipeVault()
    await SecureStore.deleteItemAsync(DEVICE_OWNER)
    await SecureStore.deleteItemAsync(LOGOUT)
    setMessage("")
    setConfirmAgain(null)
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
    requireCheck(null)
    clearIdentity()
    await wipeVault()
    setWho(null)
    setState("logout")
  }
  /** «No es mía»: sale de la cuenta del enlace con el mismo cierre pendiente, que se reintenta. */
  async function leaveForeign() {
    await SecureStore.setItemAsync(LOGOUT, "account")
    requireCheck(null)
    clearIdentity()
    await wipeVault()
    setWho(null)
    setState("logout")
  }

  // Con la app cerrada el enlace llega antes de saber si hay sesión: si la hay, se pregunta y el
  // enlace no queda guardado para canjearse solo más tarde.
  useEffect(() => {
    if (state === "home" && link) {
      setAsking(link)
      setLink(null)
    }
  }, [state, link])

  // El correo abre la app (App Link), cerrada o abierta: se lee el enlace y se decide.
  useEffect(() => {
    // El enlace con que se abrió la app se atiende una vez; volver a tocar el botón del correo
    // (por ejemplo, tras fallar sin señal) siempre se atiende.
    const take = (url: string | null, initial = false) => {
      if (!url || (initial && handled.has(url))) return
      const found = readMailLink(url, SITE)
      if (!found) return
      if (initial) handled.add(url)
      const current = whoRef.current
      if (stateRef.current === "home" && current) {
        // Con una sesión abierta nunca se cambia de cuenta en silencio.
        setAsking(found)
      } else setLink(found)
    }
    void Linking.getInitialURL()
      .then((url) => take(url, true))
      .catch(() => undefined)
    const sub = Linking.addEventListener("url", ({ url }) => take(url))
    return () => sub.remove()
  }, [])

  const sameAccount = asking && who ? withSession(asking, who.me.person.email) === "same" : false
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {state === "home" && who ? (
        <Work key={who.id} identity={who} signOut={signOut} signedOut={() => void signOut()} />
      ) : state === "entry" ? (
        <Entry
          onEnter={boot}
          link={link}
          onLinkUsed={() => setLink(null)}
          confirmAgain={confirmAgain}
          onNotMine={leaveForeign}
        />
      ) : state === "retry" ? (
        <InkPage center>
          <NoSignal
            title={unreachable ? "No hay conexión" : "No pudimos abrir Reparto"}
            text={unreachable ? "Revisa tus datos o el wifi. Vuelvo a probar sola." : message}
            onRetry={() => load(true)}
            onAuto={() => load()}
          />
          <VersionLine color="#c9c9d1" />
        </InkPage>
      ) : (
        <InkPage center>
          {state === "logout" ? (
            <>
              <Title before="Cerrando " word="sesión" color="#ffffff" />
              <T size={16} color="#c9c9d1">
                Si estás sin señal, se completará al reconectar. Tu ubicación y tus avisos ya se
                apagaron en este celular.
              </T>
              {message ? (
                <T size={15} color="#c9c9d1">
                  {message}
                </T>
              ) : null}
            </>
          ) : (
            <Waiting onRetry={() => void load(true)} />
          )}
          <VersionLine color="#c9c9d1" />
        </InkPage>
      )}
      <Sheet
        visible={Boolean(asking)}
        onClose={() => setAsking(null)}
        title={sameAccount ? "Tu correo ya está confirmado" : "Ya estás dentro"}
        text={
          sameAccount
            ? "No hace falta usar ese enlace: ya entraste con esta cuenta."
            : `Entraste como ${who?.me.person.email ?? ""}. Ese enlace es de otra cuenta o para elegir otra contraseña: no cambiamos de cuenta sin preguntarte.`
        }
      >
        {sameAccount ? (
          <Action label="Entendido" onPress={() => setAsking(null)} />
        ) : (
          <>
            <Action label={`Seguir como ${who?.me.person.email ?? "ahora"}`} onPress={() => setAsking(null)} />
            <Action
              label="Cerrar sesión y usar el enlace"
              kind="outline"
              onPress={async () => {
                const next = asking
                setAsking(null)
                // Primero sale (ya no está «dentro»); después queda el enlace para la entrada.
                await signOut()
                setLink(next)
              }}
            />
          </>
        )}
      </Sheet>
    </View>
  )
}

type Tab = "today" | "money" | "me"
type Over = "qr" | "edit" | null

function Work({
  identity,
  signOut,
  signedOut,
}: {
  identity: Opening
  signOut: () => Promise<void>
  signedOut: () => void
}) {
  // Antes que los efectos de adentro: con la pantalla de nuevo abierta, vuelve a funcionar.
  useState(() => openDevice())
  // Al salir de la pantalla de trabajo (cerrar sesión), ninguna explicación queda esperando.
  useEffect(() => dismissAll, [])
  const [me, setMe] = useState(identity.me)
  const [tab, setTab] = useState<Tab>("today")
  const [over, setOver] = useState<Over>(null)
  const [days, setDays] = useState<CourierDay[]>(identity.saved?.days ?? [])
  /** De cuándo es la lista guardada que se ve mientras no llega la del servidor. */
  const [savedAt, setSavedAt] = useState(identity.saved?.savedAt ?? null)
  const [headers, setHeaders] = useState<Record<string, string>>({})
  const [error, setError] = useState("")
  /** El error es la falta de señal (y no otro): así se dice. */
  const [offline, setOffline] = useState(false)
  const [ready, setReady] = useState(Boolean(identity.saved))
  const [refreshing, setRefreshing] = useState(false)
  const [joined, setJoined] = useState<CourierMe["stores"]>([])
  const [laterUpdate, setLaterUpdate] = useState(false)
  const stores = useRef(new Set(identity.me.stores.map((s) => s.storeId)))
  const alive = useRef(true)
  const loading = useRef(false)
  const asked = useRef(0)
  const refresh = useCallback(async () => {
    if (loading.current || !alive.current) return
    loading.current = true
    const turn = ++asked.current
    // Lo de un intento que ya se dejó de esperar no cambia la pantalla.
    const gone = () => !alive.current || turn !== asked.current
    try {
      const next = await request<CourierMe>("/api/courier/me")
      if (gone()) return
      const added = next.stores.filter((s) => !stores.current.has(s.storeId))
      // «Te agregó…» se ve enseguida, también si estaba mostrando su QR.
      if (added.length) {
        setJoined(added)
        setOver(null)
      }
      const allowed = new Set(next.stores.map((s) => s.storeId))
      // Dejó de repartir para una tienda: lo guardado de ella se va ya.
      if ([...stores.current].some((id) => !allowed.has(id))) forgetDays()
      void rememberIdentity({ id: identity.id, me: next })
      stores.current = allowed
      setMe(next)
      setDays((old) => old.filter((day) => allowed.has(day.store.storeId)))

      const [today, freshHeaders] = await Promise.all([
        request<CourierToday>("/api/courier/today"),
        authHeaders(),
      ])
      if (gone()) return
      setDays(today.days)
      setSavedAt(null)
      void rememberDays(identity.id, today.days)
      setHeaders(freshHeaders)
      setReady(true)
      setError("")
      setOffline(false)
    } catch (e) {
      if (gone()) return
      if (e instanceof HttpError && e.status === 401) {
        signedOut()
        return
      }
      setError((e as Error).message)
      setOffline(e instanceof HttpError && e.status === 0)
    } finally {
      if (turn === asked.current) {
        loading.current = false
        if (alive.current) setRefreshing(false)
      }
    }
  }, [])
  const retry = async () => {
    cancelPending()
    loading.current = false
    await refresh()
  }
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

  // Siempre montado, se vea la pestaña que se vea: la ubicación, los avisos y la versión.
  // La ubicación se decide solo con la lista del servidor, nunca con la guardada.
  const trip = useTrip(savedAt === null ? days : NO_DAYS)
  const release = useRelease()
  const notices = useNotices(Boolean(release?.notices))
  const update = updateState(release)
  const install = async () => {
    const latest = await getRelease()
    if (latest.latest > BUILD) await installUpdate(latest)
  }
  const play = process.env.EXPO_PUBLIC_DISTRIBUTION === "play"
  const initials = initialsOf(me.profile?.name ?? me.person.name)
  const save = (value: CourierMe) => {
    setMe(value)
    void refresh()
  }

  // Las explicaciones de los permisos van encima de cualquier pantalla de trabajo: quitarlas
  // al cambiar de pantalla respondería «Ahora no» por la persona.
  if (!me.profile)
    return (
      <>
        <ProfileEdit me={me} save={save} signOut={signOut} />
        <Asks />
      </>
    )
  if (over === "qr")
    return (
      <>
        <MyCode onClose={() => setOver(null)} />
        <Asks />
      </>
    )
  if (over === "edit")
    return (
      <>
        <ProfileEdit me={me} save={save} onBack={() => setOver(null)} />
        <Asks />
      </>
    )
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        {tab === "today" ? (
          <Today
            days={days}
            ready={ready}
            error={error}
            offline={offline}
            savedAt={savedAt}
            enqueue={enqueue}
            photoHeaders={headers}
            trip={trip}
            outdated={update === "old"}
            onUpdate={install}
            initials={initials}
            hasStores={me.stores.length > 0}
            onShowQR={() => setOver("qr")}
            onRetry={retry}
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true)
              void refresh()
            }}
          />
        ) : tab === "money" ? (
          <MoneyTab initials={initials} day={days[0] ? dayTitle(days[0].today) : "Hoy"} />
        ) : (
          <MeTab
            me={me}
            save={save}
            showQR={() => setOver("qr")}
            edit={() => setOver("edit")}
            signOut={signOut}
            notices={notices}
            update={play ? "none" : update}
            onUpdate={install}
          />
        )}
      </View>
      <Tabs tab={tab} onTab={setTab} />
      <Asks />
      <Sheet
        visible={joined.length > 0}
        onClose={() => setJoined([])}
        title={`Te agregó ${joined.map((s) => s.name).join(" y ")}`}
        top={
          // Las iniciales y el color de cada tienda, como en «Hoy» (tablero 05, paso 3).
          <View style={{ gap: 6 }}>
            {joined.map((s) => (
              <StoreTag key={s.storeId} name={s.name} color={s.color} />
            ))}
          </View>
        }
        text="Ya puedes recibir sus entregas. Si no vas a repartir para esta tienda, sal de ella en «Yo»."
      >
        <Action
          label="Ver mis entregas"
          onPress={() => {
            setJoined([])
            setTab("today")
          }}
        />
      </Sheet>
      <Sheet
        visible={update === "new" && !laterUpdate && !play}
        onClose={() => setLaterUpdate(true)}
        title="Hay una versión nueva de Reparto"
        text={`${release?.notes ? release.notes + " " : ""}Se descarga, se comprueba y Android te pide instalarla.`}
      >
        <Action label="Actualizar" icon="down" onPress={install} />
        <Action label="Ahora no" kind="link" onPress={() => setLaterUpdate(true)} />
      </Sheet>
    </View>
  )
}

const TABS: { tab: Tab; label: string; icon: IconName }[] = [
  { tab: "today", label: "Hoy", icon: "hoy" },
  { tab: "money", label: "Mi plata", icon: "plata" },
  { tab: "me", label: "Yo", icon: "yo" },
]

/** Tres pestañas abajo: Hoy, Mi plata y Yo. */
function Tabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        backgroundColor: theme.card,
        borderTopWidth: 1,
        borderColor: theme.line,
        paddingHorizontal: 10,
        paddingBottom: insets.bottom,
      }}
    >
      {TABS.map((one) => {
        const on = one.tab === tab
        const color = on ? theme.text : theme.muted
        return (
          <Pressable
            key={one.tab}
            accessibilityRole="tab"
            accessibilityLabel={one.label}
            accessibilityState={{ selected: on }}
            onPress={() => onTab(one.tab)}
            style={{ flex: 1, minHeight: 64, alignItems: "center", justifyContent: "center", gap: 3 }}
          >
            {on ? (
              <View style={{ position: "absolute", top: 0, width: 36, height: 4, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: ORANGE }} />
            ) : null}
            <Icon name={one.icon} color={color} />
            <T size={14} weight={600} color={color} maxFontSizeMultiplier={1.3}>
              {one.label}
            </T>
          </Pressable>
        )
      })}
    </View>
  )
}
