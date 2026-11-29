import { API_URL } from "@gestoria/sign-in/api"
import { useQuery } from "@tanstack/react-query"

export function AndroidPage() {
  const release = useQuery({
    queryKey: ["android-release"],
    queryFn: async () => {
      const result = await fetch(`${API_URL}/api/courier/app-version`)
      if (!result.ok) throw new Error("No pudimos consultar la versión.")
      return (await result.json()) as { url: string | null; latest: number }
    },
    staleTime: 0,
  })
  return (
    <main className="mx-auto flex max-w-md flex-col gap-5 p-6">
      <h1 className="text-2xl font-semibold">gestorIA Reparto para Android</h1>
      {release.data?.url ? (
        <>
          <a
            className="rounded-lg bg-primary p-3 text-center text-primary-foreground"
            href={release.data.url}
          >
            Descargar la app
          </a>
          <p>
            Abre el enlace en Chrome. Cuando Android te pregunte, toca «Permitir de esta fuente» e
            instala la app. Entra con tu correo y contraseña.
          </p>
        </>
      ) : (
        <p>
          {release.isPending
            ? "Consultando la versión…"
            : release.isError
              ? "No pudimos consultar la descarga."
              : "La descarga aún no está disponible."}
        </p>
      )}
      <a className="underline" href="/">
        Usar Reparto en la web
      </a>
    </main>
  )
}
