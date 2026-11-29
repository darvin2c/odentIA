import { cn, toast } from "@odentia/ui"
import { ErrorState, LoadingState, useAppForm, useFormSurface } from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Bot, MessageCircle, Sparkles, UserRound } from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"
import { z } from "zod"
import { refreshOrderViews } from "../deliveries"
import { api } from "../lib/api"
import { firstName } from "../lib/home"
import { TOPIC_KEY, type Topic } from "../lib/return-cases"
import { Photo } from "../parts"
import { useStoreContext } from "../stores"
import { ActionForm, useOrder } from "./drawer"
import { stamp } from "./parts"

/**
 * Un reclamo (lienzo de Pedidos, tablero 10): Sofi lo anota como tema de la conversación
 * (`anotar_reclamo`, `conversation_topic`) y sigue contestando; lo que la clienta pregunta después lo
 * suma al tema. Aquí se ve todo: el motivo, lo que dijo, la foto del producto del pedido (si tiene)
 * y la historia; quien atiende lo cierra con lo que se resolvió, escrito. Sofi no cierra temas. En
 * pantalla es un «reclamo»; en el servidor, un tema (`…/topics`).
 */

/** El reclamo, con su historia. */
export function useTopic(topicId: string) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: TOPIC_KEY(store.id, topicId),
    queryFn: async () =>
      (await api<{ topic: Topic }>(`/api/stores/${store.id}/topics/${topicId}`)).topic,
  })
}

const AUTHOR: Record<
  Topic["messages"][number]["author"],
  { Icon: typeof Bot; tone: string; mine: boolean }
> = {
  cliente: { Icon: MessageCircle, tone: "bg-muted", mine: false },
  sofi: { Icon: Sparkles, tone: "bg-primary-soft text-primary-soft-foreground", mine: true },
  persona: { Icon: UserRound, tone: "bg-secondary text-secondary-foreground", mine: true },
  sistema: { Icon: Bot, tone: "bg-muted text-muted-foreground", mine: true },
}

const closeSchema = z.object({
  resolution: z
    .string()
    .trim()
    .min(3, "Escribe lo que se resolvió, con al menos 3 letras")
    .max(300, "Máximo 300 caracteres"),
})

/** El reclamo a la derecha del cajón (o solo, si no tiene pedido), con «Cerrar el reclamo». */
export function TopicPanel({ topicId }: { topicId: string }) {
  const { store } = useStoreContext()
  const detail = useTopic(topicId)
  const topic = detail.data
  // Recién cerrado aquí: el cajón sigue abierto y lleva la vista a cómo quedó.
  const wasOpen = useRef<boolean | null>(null)
  if (topic && wasOpen.current === null) wasOpen.current = !topic.closed
  const justClosed = Boolean(topic?.closed && wasOpen.current)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (justClosed) heading.current?.focus()
  }, [justClosed])
  if (detail.isError)
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  if (!topic) return <LoadingState message="Cargando el reclamo…" />
  const who = topic.customer ? firstName(topic.customer) : "La clienta"
  const history = (
    <div className="flex flex-col gap-3">
      {topic.order?.photoId ? (
        <TopicPhoto
          orderId={topic.order.id}
          number={topic.order.number}
          photoId={topic.order.photoId}
        />
      ) : null}
      <div className="flex flex-col gap-1.5 rounded-xl border p-3 text-sm">
        <span className="flex flex-wrap items-center gap-2">
          <b>El motivo</b>
          <span className="text-xs text-muted-foreground">
            Lo anotó {topic.createdBy} · {stamp(topic.createdAt, store.timeZone)}
          </span>
        </span>
        <span>{topic.reason}</span>
        {topic.said ? (
          <span className="rounded-lg bg-muted px-3 py-2 text-[13px] [overflow-wrap:anywhere]">
            <span className="sr-only">{who} escribió: </span>«{topic.said}»
          </span>
        ) : null}
      </div>
      {topic.messages.length ? (
        <section aria-label="La historia del reclamo" className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">La historia</h4>
          <ol className="flex flex-col gap-2">
            {topic.messages.map((message) => {
              const author = AUTHOR[message.author]
              const name =
                message.author === "cliente"
                  ? who
                  : message.author === "sofi"
                    ? "Sofi"
                    : message.author === "persona"
                      ? "Tu equipo"
                      : "gestorIA"
              return (
                <li
                  key={message.id}
                  className={cn("flex flex-col gap-1", author.mine ? "items-end" : "items-start")}
                >
                  <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <author.Icon aria-hidden className="size-3.5" />
                    <b className="font-medium text-foreground">{name}</b>
                    {stamp(message.at, store.timeZone)}
                  </span>
                  <span
                    className={cn(
                      "max-w-[85%] rounded-2xl px-3 py-1.5 text-[13px] [overflow-wrap:anywhere]",
                      author.tone,
                      author.mine ? "rounded-tr-sm" : "rounded-tl-sm",
                    )}
                  >
                    {message.text}
                  </span>
                </li>
              )
            })}
          </ol>
        </section>
      ) : null}
    </div>
  )
  if (topic.closed)
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-0.5">
          <h3
            ref={heading}
            tabIndex={-1}
            className="font-heading text-base font-semibold outline-none"
          >
            Reclamo de {who}
          </h3>
          <p className="text-sm text-muted-foreground">
            <b className="font-medium text-foreground">Cerrado por {topic.closed.name}</b> ·{" "}
            {stamp(topic.closed.at, store.timeZone)}
          </p>
        </div>
        <p className="rounded-xl bg-success-soft px-3 py-2 text-sm">
          <b>Lo que se resolvió: </b>
          {topic.closed.resolution}
        </p>
        {history}
      </div>
    )
  if (!store.permissions.includes("ventas.atender"))
    return (
      <div className="flex flex-col gap-4">
        <h3 className="font-heading text-base font-semibold">Reclamo de {who}</h3>
        {history}
      </div>
    )
  return <CloseTopic topic={topic} who={who} history={history} />
}

/**
 * «Cerrar el reclamo», con lo que se resolvió escrito: queda con el nombre de quien lo cierra. El
 * cajón no se cierra: muestra el reclamo cerrado, como las demás acciones dicen lo que sigue.
 */
function CloseTopic({ topic, who, history }: { topic: Topic; who: string; history: ReactNode }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const close = useMutation({
    mutationFn: (resolution: string) =>
      api<{ topic: Topic }>(`/api/stores/${store.id}/topics/${topic.id}/close`, {
        method: "POST",
        body: { resolution },
      }),
    // El reclamo como quedó va a la caché; su pedido (lo que le toca), «Te toca» y la lista se
    // ponen al día detrás.
    onSuccess: ({ topic: closed }) => {
      queryClient.setQueryData(TOPIC_KEY(store.id, closed.id), closed)
      void refreshOrderViews(queryClient, store.id, [closed.order?.id])
    },
  })
  const form = useAppForm({
    defaultValues: { resolution: "" },
    validators: { onSubmit: closeSchema },
    onSubmit: async ({ value }) => {
      await close.mutateAsync(value.resolution.trim())
      toast.success("Reclamo cerrado.")
    },
  })
  const surface = useFormSurface(form)
  return (
    <ActionForm
      {...surface}
      title={`Reclamo de ${who}`}
      description={
        topic.order
          ? `Del pedido ${topic.order.number}. Sofi sigue contestando; lo cierras tú con lo que se resolvió.`
          : "Sofi sigue contestando; lo cierras tú con lo que se resolvió."
      }
      submitLabel="Cerrar el reclamo"
    >
      {history}
      <form.AppField name="resolution">
        {(field) => (
          <field.TextareaField
            label="Lo que se resolvió"
            rows={3}
            maxLength={300}
            placeholder="Por ejemplo: le cambiamos la caja y le pedimos disculpas"
            description="Queda escrito en el reclamo, con tu nombre."
          />
        )}
      </form.AppField>
    </ActionForm>
  )
}

/** La foto del producto del pedido del reclamo, grande, con su nombre al pie. */
function TopicPhoto({
  orderId,
  number,
  photoId,
}: {
  orderId: string
  number: string
  photoId: string
}) {
  const { store } = useStoreContext()
  const order = useOrder(orderId).data
  const line = order?.lines.find((l) => l.photoId === photoId) ?? order?.lines[0]
  const name = line
    ? `${line.productName}${line.variantName === "Única" ? "" : ` · ${line.variantName}`}`
    : `Pedido ${number}`
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      <Photo
        storeId={store.id}
        photoId={photoId}
        alt={`El producto del pedido ${number}`}
        className="aspect-[4/3] w-full rounded-xl"
        expand
      />
      <figcaption className="text-sm">
        <span className="text-xs text-muted-foreground">Del pedido {number}</span>
        <b className="block font-medium [overflow-wrap:anywhere]">{name}</b>
      </figcaption>
    </figure>
  )
}
