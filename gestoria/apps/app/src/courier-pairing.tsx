import { Button, toast } from "@shared/ui"
import {
  FormDrawer,
  PersonAvatar,
  submitForm,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { ScanLine } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import type { CourierPairingPreview } from "../../api/src/courier-view"
import { api, type MyStore } from "./lib/api"
import { cameraProblem, pairingCodeOf } from "./lib/pairing-code"

interface Found {
  code: string
  courier: CourierPairingPreview
}

/**
 * «Agregar repartidor», en persona: él muestra «Mi QR» en gestorIA Reparto; la tienda lo escanea
 * (o escribe el código), ve su nombre y su foto y toca «Agregar». Sin invitaciones ni un segundo
 * paso de su lado.
 */
export function PairingDrawer({
  store,
  unlinked,
  target,
  onAdded,
  onManual,
  onClose,
}: {
  store: MyStore
  /** Los de fuera anotados sin app: puede ser uno de ellos. */
  unlinked: { id: string; name: string }[]
  /** Se abrió desde la fila de uno anotado: viene elegido. */
  target: { id: string; name: string } | null
  onAdded: () => Promise<unknown>
  /** «Anotar sin app»; sin ella (desde una fila) no se ofrece. */
  onManual?: () => void
  onClose: () => void
}) {
  const [found, setFound] = useState<Found | null>(null)
  return found ? (
    <PairingConfirm
      store={store}
      found={found}
      unlinked={unlinked}
      target={target}
      onAdded={onAdded}
      onBack={() => setFound(null)}
      onClose={onClose}
    />
  ) : (
    <PairingCodeStep
      store={store}
      target={target}
      onFound={setFound}
      onManual={onManual}
      onClose={onClose}
    />
  )
}

const codeSchema = z.object({
  code: z
    .string()
    .refine(
      (text) => pairingCodeOf(text) !== null,
      "Escribe las 8 letras y números que salen debajo de su QR",
    ),
})

function PairingCodeStep({
  store,
  target,
  onFound,
  onManual,
  onClose,
}: {
  store: MyStore
  target: { name: string } | null
  onFound: (found: Found) => void
  onManual?: () => void
  onClose: () => void
}) {
  const form = useAppForm({
    defaultValues: { code: "" },
    validators: { onSubmit: codeSchema },
    onSubmit: async ({ value }) => {
      const code = pairingCodeOf(value.code) as string
      const courier = await api<CourierPairingPreview>(
        `/api/stores/${store.id}/couriers/pairing/preview`,
        { method: "POST", body: { code } },
      )
      onFound({ code, courier })
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title={target ? `Escanear el QR de ${target.name}` : "Agregar repartidor"}
      description="Pídele que abra gestorIA Reparto y toque «Mostrar mi QR». Escanéalo o escribe el código que sale debajo."
      onClose={onClose}
      submitLabel="Ver quién es"
      secondaryAction={onManual ? { label: "Anotar sin app", onClick: onManual } : undefined}
    >
      <QrScanner
        onCode={(code) => {
          form.setFieldValue("code", code)
          void submitForm(form)
        }}
      />
      <form.AppField name="code">
        {(field) => (
          <field.TextField
            label="Código"
            description="Vence en pocos minutos y sirve una sola vez."
            autoComplete="off"
            maxLength={12}
            inputClassName="max-w-48 font-mono uppercase tracking-widest"
          />
        )}
      </form.AppField>
    </FormDrawer>
  )
}

/** La cámara se abre solo si la persona lo pide y se apaga al leer, al cerrar o al detenerla. */
function QrScanner({ onCode }: { onCode: (code: string) => void }) {
  const [on, setOn] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const found = useRef(onCode)
  found.current = onCode

  useEffect(() => {
    if (!on) return
    let stopped = false
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const release = () => {
      for (const track of stream?.getTracks() ?? []) track.stop()
    }
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("sin cámara")
      const { default: readQr } = await import("jsqr")
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      })
      const player = video.current
      // Se cerró mientras el navegador pedía el permiso.
      if (stopped || !player) return release()
      player.srcObject = stream
      await player.play()
      const canvas = document.createElement("canvas")
      const context = canvas.getContext("2d", { willReadFrequently: true })
      if (!context) throw new Error("sin lienzo")
      const look = () => {
        if (stopped) return
        const scale = Math.min(1, 640 / (player.videoWidth || 640))
        canvas.width = Math.round(player.videoWidth * scale)
        canvas.height = Math.round(player.videoHeight * scale)
        if (canvas.width > 0 && canvas.height > 0) {
          context.drawImage(player, 0, 0, canvas.width, canvas.height)
          const image = context.getImageData(0, 0, canvas.width, canvas.height)
          const read = readQr(image.data, image.width, image.height)
          const code = read ? pairingCodeOf(read.data) : null
          if (code) {
            setOn(false)
            found.current(code)
            return
          }
        }
        timer = setTimeout(look, 200)
      }
      look()
    }
    start().catch((error: unknown) => {
      release()
      if (stopped) return
      setProblem(cameraProblem(error))
      setOn(false)
    })
    return () => {
      stopped = true
      clearTimeout(timer)
      release()
    }
  }, [on])

  return (
    <div className="flex flex-col gap-3">
      {on ? (
        <video
          ref={video}
          muted
          playsInline
          aria-label="Cámara para leer el QR"
          className="aspect-square w-full max-w-xs self-center rounded-xl bg-muted object-cover"
        />
      ) : null}
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        onClick={() => {
          setProblem(null)
          setOn(!on)
        }}
      >
        <ScanLine aria-hidden />
        {on ? "Detener la cámara" : "Escanear con la cámara"}
      </Button>
      {problem ? (
        <p role="alert" className="text-sm">
          {problem}
        </p>
      ) : null}
    </div>
  )
}

function PairingConfirm({
  store,
  found,
  unlinked,
  target,
  onAdded,
  onBack,
  onClose,
}: {
  store: MyStore
  found: Found
  unlinked: { id: string; name: string }[]
  target: { id: string; name: string } | null
  onAdded: () => Promise<unknown>
  onBack: () => void
  onClose: () => void
}) {
  const { courier, code } = found
  const form = useAppForm({
    defaultValues: { courierId: courier.previous ? "" : (target?.id ?? "") },
    onSubmit: async ({ value }) => {
      const added = await api<{ courier: { name: string } }>(
        `/api/stores/${store.id}/couriers/pairing`,
        { method: "POST", body: { code, courierId: value.courierId || null } },
      )
      await onAdded()
      toast.success(`Agregaste a ${added.courier.name}. Ya lo puedes elegir en Despachos.`)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Agregar repartidor"
      description="Mira que sea la persona que tienes delante. Verá solo los pedidos que le asignes y lo puedes sacar cuando quieras."
      onClose={onClose}
      submitLabel="Agregar"
      secondaryAction={{ label: "Escanear otro", onClick: onBack }}
    >
      <div className="flex items-center gap-4">
        <PersonAvatar
          name={courier.name}
          src={courier.photo}
          className="size-24"
          fallbackClassName="text-2xl"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="break-words text-lg font-semibold">{courier.name}</p>
          {courier.vehicle ? (
            <p className="text-sm text-muted-foreground">{courier.vehicle}</p>
          ) : null}
        </div>
      </div>
      {courier.previous ? (
        <p className="text-sm">
          Ya repartió para tu tienda como {courier.previous.name}: vuelve con lo que llevó.
        </p>
      ) : unlinked.length > 0 ? (
        <form.AppField name="courierId">
          {(field) => (
            <field.SelectField
              label="¿Ya lo tenías anotado?"
              description="Si es uno de los tuyos sin app, queda con su pago y sus entregas."
              options={[
                { value: "", label: "No, es nuevo" },
                ...unlinked.map((one) => ({ value: one.id, label: one.name })),
              ]}
            />
          )}
        </form.AppField>
      ) : null}
    </FormDrawer>
  )
}
