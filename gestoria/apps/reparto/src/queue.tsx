import { useQueryClient } from "@tanstack/react-query"
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { sendAction } from "./lib/api"
import {
  ACTION_ROUTES,
  type ActionKind,
  deviceQueue,
  flush,
  newKey,
  type Pending,
  type QueueStore,
  UNDO_MS,
} from "./lib/queue"

/**
 * La cola de lo marcado, para toda la app (`lib/queue.ts`): lo guarda en el celular, lo envía a los
 * pocos segundos (mientras, «Deshacer») y, sin señal, al volver. Al salir, «Hoy» se pide otra vez.
 */
interface Queue {
  /** Lo que espera enviarse o que el servidor rechazó. */
  items: Pending[]
  /** Hay algo esperando señal (o el servidor no respondió). */
  offline: boolean
  add: (action: {
    kind: ActionKind
    storeId: string
    orderId: string
    data?: Record<string, unknown>
    photo?: Blob | null
    label: string
  }) => Promise<Pending>
  /** «Deshacer»: solo lo que todavía no salió. */
  undo: (keys: string[]) => Promise<void>
  /** «Entendido» de lo que rechazó el servidor. */
  dismiss: (key: string) => Promise<void>
}

const QueueContext = createContext<Queue | null>(null)

export function useQueue(): Queue {
  const queue = useContext(QueueContext)
  if (!queue) throw new Error("useQueue fuera de QueueProvider")
  return queue
}

export function QueueProvider({ who, children }: { who: string; children: ReactNode }) {
  const store = useRef<QueueStore>(deviceQueue()).current
  const queryClient = useQueryClient()
  const [items, setItems] = useState<Pending[]>([])
  const [offline, setOffline] = useState(false)
  const running = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = useCallback(async () => {
    const all = await store.all()
    setItems(all.filter((item) => item.who === who).sort((a, b) => a.at - b.at))
  }, [store, who])

  const run = useCallback(async () => {
    if (running.current) return
    running.current = true
    try {
      const result = await flush(
        store,
        (item) =>
          sendAction({
            key: item.key,
            storeId: item.storeId,
            orderId: item.orderId,
            path: ACTION_ROUTES[item.kind].path,
            field: ACTION_ROUTES[item.kind].field,
            data: item.data,
            photo: item.photo,
          }),
        who,
      )
      setOffline(result.waiting && (await store.all()).some((item) => item.tries > 0))
      if (result.sent.length > 0 || result.rejected.length > 0)
        await queryClient.invalidateQueries({ queryKey: ["hoy"] })
      await queryClient.invalidateQueries({ queryKey: ["cash"] })
    } finally {
      running.current = false
      await refresh()
    }
    // Lo que todavía se puede deshacer sale cuando vence su espera.
    const next = (await store.all())
      .filter((item) => item.who === who && item.rejected === null)
      .map((item) => item.at + UNDO_MS - Date.now())
      .filter((wait) => wait > 0)
    if (timer.current) clearTimeout(timer.current)
    if (next.length > 0) timer.current = setTimeout(() => void run(), Math.min(...next) + 50)
  }, [queryClient, refresh, store, who])

  useEffect(() => {
    void refresh().then(run)
    const again = () => void run()
    window.addEventListener("online", again)
    document.addEventListener("visibilitychange", again)
    // Con la app abierta, cada 20 segundos: la señal vuelve sin avisar.
    const every = setInterval(again, 20_000)
    return () => {
      window.removeEventListener("online", again)
      document.removeEventListener("visibilitychange", again)
      clearInterval(every)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [refresh, run])

  const queue = useMemo<Queue>(
    () => ({
      items,
      offline,
      add: async (action) => {
        const item: Pending = {
          key: newKey(),
          kind: action.kind,
          who,
          storeId: action.storeId,
          orderId: action.orderId,
          data: action.data ?? {},
          photo: action.photo ?? null,
          at: Date.now(),
          label: action.label,
          tries: 0,
          rejected: null,
        }
        await store.put(item)
        await refresh()
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => void run(), UNDO_MS + 50)
        return item
      },
      undo: async (keys) => {
        // Solo lo que no se envió todavía: lo enviado ya está en la tienda.
        const now = Date.now()
        for (const item of await store.all())
          if (keys.includes(item.key) && item.rejected === null && now - item.at < UNDO_MS)
            await store.remove(item.key)
        await refresh()
      },
      dismiss: async (key) => {
        await store.remove(key)
        await refresh()
      },
    }),
    [items, offline, refresh, run, store, who],
  )
  return <QueueContext.Provider value={queue}>{children}</QueueContext.Provider>
}
