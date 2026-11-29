import { beginAndroidSignOut } from "./sign-out"
import { AndroidTools } from "./android-tools"
import { authClient, forgetToken } from "@gestoria/sign-in/account"
import { Button, FieldGroup, toast } from "@odentia/ui"
import {
  ConfirmDialog,
  canOfferInstall,
  ErrorState,
  isAppleMobile,
  isInstalled,
  LoadingState,
  offerInstall,
  PersonAvatar,
  SubmitButton,
  subscribeInstall,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { ArrowLeft, Camera, Download, LogOut, Share } from "lucide-react"
import { useRef, useState, useSyncExternalStore } from "react"
import { z } from "zod"
import {
  type CourierMe,
  type CourierStore,
  forgetImage,
  getMe,
  imageURL,
  leaveStore,
  saveProfile,
  saveProfilePhoto,
} from "./lib/api"
import { device } from "./lib/notices"
import { shrinkPhoto } from "./lib/photos"
import { money } from "./lib/today"
import { NoticesCard } from "./notices"

/**
 * Su perfil en gestorIA Reparto (tablero 23): una vez, para todas sus tiendas. Su foto, su nombre y
 * su moto con placa: lo que la tienda ve de él (y, el día de la entrega, la clienta). Después,
 * «Instalar la app» (sin Play Store) y «Mis tiendas», con lo que cada una le paga por entrega y
 * «Dejar de repartir» para una.
 */

const PHOTO_PATH = "/api/courier/profile/photo"

const schema = z.object({
  name: z.string().trim().min(1, "Escribe tu nombre").max(80, "Máximo 80 caracteres"),
  vehicle: z.string().trim().max(60, "Máximo 60 caracteres"),
  plate: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{0,10}$/, "Escribe la placa con letras, números y guion"),
})

export function ProfilePage() {
  const search = useSearch({ strict: false }) as { first?: string }
  const first = search.first === "1"
  const me = useQuery({ queryKey: ["yo"], queryFn: getMe })
  if (me.isPending) return <LoadingState message="Cargando tu perfil" />
  if (me.isError)
    return <ErrorState error={me.error} onRetry={() => void me.refetch()} className="m-4" />
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-muted/40">
      <header className="flex items-center gap-2 border-b bg-card px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        {first ? null : (
          <Link to="/" className="flex h-11 items-center gap-1 px-2 text-[15px] font-medium">
            <ArrowLeft className="size-4" aria-hidden />
            Volver
          </Link>
        )}
        <h1 className="ml-auto text-sm font-semibold">
          {first ? "Bienvenido a gestorIA Reparto" : "Tu perfil"}
        </h1>
      </header>
      <div className="flex flex-col gap-4 p-4">
        <ProfileForm me={me.data} first={first} />
        <AndroidTools profile />
        {!window.ReactNativeWebView && (
          <>
            <InstallCard />
            <NoticesCard />
          </>
        )}
        <MyStores stores={me.data.stores} />
        {first ? null : <SignOut />}
      </div>
    </div>
  )
}

function ProfileForm({ me, first }: { me: CourierMe; first: boolean }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const profile = me.profile
  const form = useAppForm({
    defaultValues: {
      name: profile?.name ?? me.person.name,
      vehicle: profile?.vehicle ?? "",
      plate: profile?.plate ?? "",
    },
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      const saved = await saveProfile({
        name: value.name.trim(),
        vehicle: value.vehicle.trim(),
        plate: value.plate.trim().toUpperCase(),
      })
      queryClient.setQueryData(["yo"], saved)
      if (first) await navigate({ to: "/", replace: true })
      else toast.success("Guardado")
    },
  })
  const { onSubmit, isSubmitting, error } = useFormSurface(form)
  return (
    <section className="flex flex-col gap-4 rounded-xl border bg-card p-4">
      <span>
        <b className="block text-[15px]">
          {first ? "Primero, tu perfil" : "Lo que ven tus tiendas"}
        </b>
        <span className="text-sm text-muted-foreground">
          Sirve para todas tus tiendas. La clienta ve tu foto, tu nombre y tu moto el día de la
          entrega; nunca tu celular.
        </span>
      </span>
      <PhotoField me={me} />
      <form noValidate onSubmit={onSubmit}>
        <FieldGroup className="gap-4">
          <form.AppField name="name">
            {(field) => <field.TextField label="Tu nombre" autoComplete="name" maxLength={80} />}
          </form.AppField>
          <form.AppField name="vehicle">
            {(field) => (
              <field.TextField
                label="Con qué repartes"
                description="Como lo reconocen: «Moto Honda roja»."
                autoComplete="off"
                maxLength={60}
              />
            )}
          </form.AppField>
          <form.AppField name="plate">
            {(field) => (
              <field.TextField
                label="Placa"
                autoComplete="off"
                autoCapitalize="characters"
                maxLength={10}
              />
            )}
          </form.AppField>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <SubmitButton type="submit" pending={isSubmitting} className="h-12 w-full">
            {first ? "Guardar y ver mis entregas" : "Guardar"}
          </SubmitButton>
        </FieldGroup>
      </form>
    </section>
  )
}

/** Su foto: con la cámara de adelante o de la galería. Se achica antes de subirla. */
function PhotoField({ me }: { me: CourierMe }) {
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const avatar = useQuery({
    queryKey: ["mi-foto"],
    queryFn: () => imageURL(PHOTO_PATH),
    enabled: Boolean(me.profile?.photo),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const upload = useMutation({
    mutationFn: async (file: File) => saveProfilePhoto(await shrinkPhoto(file)),
    onSuccess: async (saved) => {
      forgetImage(PHOTO_PATH)
      queryClient.setQueryData(["yo"], saved)
      await queryClient.invalidateQueries({ queryKey: ["mi-foto"] })
    },
  })
  const hasName = Boolean(me.profile)
  return (
    <div className="flex items-center gap-3">
      <PersonAvatar
        name={me.profile?.name ?? me.person.name}
        src={avatar.data ?? null}
        className="size-16"
      />
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="user"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) upload.mutate(file)
        }}
      />
      <span className="flex flex-col gap-1">
        <Button
          variant="outline"
          className="h-11"
          disabled={!hasName || upload.isPending}
          onClick={() => input.current?.click()}
        >
          <Camera aria-hidden />
          {upload.isPending ? "Subiendo…" : me.profile?.photo ? "Cambiar tu foto" : "Tomar tu foto"}
        </Button>
        {hasName ? null : (
          <span className="text-xs text-muted-foreground">Primero guarda tu nombre.</span>
        )}
        {upload.isError ? (
          <span role="alert" className="text-sm text-destructive">
            {upload.error.message}
          </span>
        ) : null}
      </span>
    </div>
  )
}

/** «Instalar la app»: en Android, un toque; en iPhone, dos. Sin Play Store. */
function InstallCard() {
  const offer = useSyncExternalStore(subscribeInstall, canOfferInstall, () => false)
  if (isInstalled()) return null
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <b className="text-[15px]">Instalar la app</b>
      {offer ? (
        <>
          <span className="text-sm text-muted-foreground">
            Queda en tu pantalla de inicio como cualquier app, sin Play Store.
          </span>
          <Button className="h-12" onClick={() => void offerInstall()}>
            <Download aria-hidden />
            Instalar la app
          </Button>
        </>
      ) : isAppleMobile() ? (
        <span className="flex items-start gap-2 text-sm text-muted-foreground">
          <Share className="mt-0.5 size-4 shrink-0" aria-hidden />
          En Safari, toca «Compartir» y luego «Agregar a inicio».
        </span>
      ) : (
        <span className="text-sm text-muted-foreground">
          Ábrela en tu celular (Chrome en Android, Safari en iPhone) para instalarla.
        </span>
      )}
    </section>
  )
}

/** Mis tiendas: para quién reparte, lo que le paga cada una, y dejar de repartir para una. */
function MyStores({ stores }: { stores: CourierStore[] }) {
  const queryClient = useQueryClient()
  const [leaving, setLeaving] = useState<CourierStore | null>(null)
  const leave = useMutation({
    mutationFn: (store: CourierStore) => leaveStore(store.storeId),
    onSuccess: async (_, store) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["yo"] }),
        queryClient.invalidateQueries({ queryKey: ["hoy"] }),
      ])
      toast.success(`Ya no repartes para ${store.name}.`)
      setLeaving(null)
    },
  })
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <b className="text-[15px]">Mis tiendas · {stores.length}</b>
      {stores.length === 0 ? (
        <span className="text-sm text-muted-foreground">
          Todavía ninguna. Cuando una tienda te invite, abre su link y toca «Aceptar».
        </span>
      ) : (
        <ul className="flex flex-col divide-y">
          {stores.map((store) => (
            <li key={store.storeId} className="flex items-center gap-3 py-2">
              <span
                className="size-3 shrink-0 rounded-full bg-primary"
                style={store.color ? { background: store.color } : undefined}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <b className="block text-[15px]">{store.name}</b>
                <span className="text-sm text-muted-foreground">
                  {store.payCents !== null
                    ? `Te paga ${money(store.payCents, store.currency)} por entrega`
                    : store.team
                      ? "Eres de su equipo"
                      : "Sin pago por entrega anotado"}
                </span>
              </span>
              {store.team ? null : (
                <Button
                  variant="ghost"
                  className="h-11 text-destructive"
                  onClick={() => setLeaving(store)}
                >
                  Dejar
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={leaving !== null}
        title={`¿Dejar de repartir para ${leaving?.name}?`}
        description="Ya no verás sus entregas. Lo que te asignó y todavía no salió queda sin repartidor; lo que llevas encima, entrégalo o devuélvelo a la tienda."
        confirmLabel="Dejar de repartir"
        variant="destructive"
        pending={leave.isPending}
        error={leave.isError ? leave.error.message : null}
        onConfirm={() => leaving && leave.mutate(leaving)}
        onClose={() => {
          setLeaving(null)
          leave.reset()
        }}
      />
    </section>
  )
}

function SignOut() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  return (
    <Button
      variant="ghost"
      className="h-11 self-start"
      onClick={async () => {
        // Este celular deja de recibir los avisos de quien sale.
        if (window.ReactNativeWebView) return beginAndroidSignOut()
        await device.forgetOnSignOut().catch(() => undefined)
        await authClient.signOut().catch(() => undefined)
        forgetToken()
        queryClient.clear()
        await navigate({ to: "/login" })
      }}
    >
      <LogOut aria-hidden />
      Salir de mi cuenta
    </Button>
  )
}
