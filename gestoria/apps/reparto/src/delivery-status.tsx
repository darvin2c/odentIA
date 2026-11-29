import { API_URL } from "@gestoria/sign-in/api"
import { useQuery } from "@tanstack/react-query"

export function DeliveryStatus() {
  const key = window.location.hash.slice(1)
  const status = useQuery({
    queryKey: ["delivery-status", key],
    refetchInterval: 20000,
    gcTime: 0,
    queryFn: async () => {
      if (!/^[a-f0-9]{64}$/.test(key)) return null
      const res = await fetch(API_URL + "/api/courier/delivery-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
        credentials: "omit",
        referrerPolicy: "no-referrer",
      })
      if (res.status === 404) return null
      if (!res.ok) throw new Error("No pudimos consultar tu entrega.")
      return (await res.json()) as { name: string; near: boolean }
    },
  })
  return (
    <main className="mx-auto flex max-w-md flex-col gap-3 p-6">
      <h1 className="text-2xl font-semibold">Tu entrega</h1>
      {status.isPending ? (
        <p>Consultando tu pedido…</p>
      ) : status.isError ? (
        <button type="button" onClick={() => void status.refetch()}>
          Sin conexión · Volver a intentar
        </button>
      ) : status.data ? (
        <>
          <p>En camino con {status.data.name}</p>
          {status.data.near && <b>{status.data.name} está cerca</b>}
        </>
      ) : (
        <p>Este enlace ya no tiene una entrega en camino.</p>
      )}
    </main>
  )
}
