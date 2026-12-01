import { Badge, Button, FieldGroup, toast } from "@odentia/ui"
import {
  ErrorState,
  FormDrawer,
  KpiCard,
  LoadingState,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useSearch } from "@tanstack/react-router"
import { CircleCheck } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { z } from "zod"
import { SimilarQueue } from "./customers"
import { api } from "./lib/api"
import { LINK_DOMAIN } from "./lib/brand"
import { fromWhom } from "./lib/cash"
import {
  ARGOS_PLAN_SEARCH,
  type ArgosLine,
  argosLines,
  argosWaitingText,
  byWhen,
  firstName,
  greeting,
  HOME_KEY,
  isCard,
  longDay,
  type StoreHome,
  sameText,
  type ToDoItem,
  WHEN_TITLES,
} from "./lib/home"
import { storeToday } from "./lib/orders"
import { money } from "./lib/store"
import { InstallCard } from "./notices"
import { useOrderDrawer } from "./order/drawer"
import { ToDoCards } from "./orders"
import { PRODUCT_KEY } from "./product/details"
import { MobileSetupChecklist } from "./setup-menu"
import { StoreHeader, useMe, useStoreContext } from "./stores"
import { TaxOwnerNotice } from "./tax-settings"

/**
 * Inicio (lienzo «gestorIA como odentIA», tableros 5 y 16): abro y sé qué me toca. Lo ve todo el
 * equipo que atiende, cada rol con lo suyo; las cifras y las líneas las arma el servidor con la
 * hora de la tienda y la misma cuenta de Reportes (`apps/api/src/home.ts`).
 *
 * - Arriba, los primeros pasos de una tienda nueva, para quien la configura: cada paso abre su
 *   apartado y vuelve («Volver a Inicio»). Nada obliga.
 * - Las cuatro cifras del día; Ventas ve las suyas, sin los totales de dinero.
 * - «Te toca», primero: lo de cada pedido en tarjetas de dos filas que abren su cajón (donde se
 *   confirma); lo demás (Caja, una clienta repetida, reponer), en su línea.
 * - La tarjeta para instalar gestorIA y activar los avisos en este celular (`InstallCard`), que va
 *   en la entrada de la tienda (lienzo «gestorIA · Configuración, de nuevo», tablero 11).
 *
 * «Sale hoy» abre Despachos, que cuenta lo mismo. El efectivo por recibir es una línea de «Te toca»
 * que lleva a Caja. Lo de la Bandeja (los chats que esperan) se suma cuando llegue su pantalla: hoy
 * no se dibuja.
 */
export function HomePage() {
  const { store, meId } = useStoreContext()
  const me = useMe()
  const search = useSearch({ strict: false }) as { created?: number }
  const home = useQuery({
    queryKey: HOME_KEY(store.id),
    queryFn: () => api<StoreHome>(`/api/stores/${store.id}/home`),
    refetchInterval: 60_000,
  })
  const today = home.data?.today ?? storeToday(store.timeZone)
  const name = firstName(me.data?.person.name ?? "")
  const data = home.data
  const argos = argosLines(data?.waiting.argos)
  const quiet =
    data !== undefined &&
    data.setup !== null &&
    data.toDo.length === 0 &&
    argos.length === 0 &&
    !data.figures.collected?.cents &&
    !data.figures.toConfirm.payments &&
    !data.figures.due?.cents &&
    !data.figures.leaves.orders &&
    !data.figures.leaves.missed
  return (
    <>
      <StoreHeader
        title={
          search.created === 1
            ? `Hola${name ? `, ${name}` : ""}. Tu tienda ya está creada`
            : `${greeting(store.timeZone)}${name ? `, ${name}` : ""}`
        }
        subtitle={longDay(today)}
      />
      {search.created === 1 && store.link ? (
        <div
          role="status"
          className="flex items-center gap-2 self-start rounded-xl border border-success/30 bg-success-soft px-3.5 py-2 text-sm font-medium text-success"
        >
          <CircleCheck className="size-4 shrink-0" aria-hidden />
          <span>
            Tu vitrina ya tiene dirección: {store.link}
            {LINK_DOMAIN}
          </span>
        </div>
      ) : null}
      {/* Instalar gestorIA y activar los avisos en este celular (tablero 11): en la entrada. */}
      <InstallCard />
      {home.isPending ? <LoadingState message="Cargando lo de hoy…" /> : null}
      {home.isError ? <ErrorState error={home.error} onRetry={() => void home.refetch()} /> : null}
      {/* «Lo que falta» en celular (decisión B del tablero 09); en computadora vive en el menú. */}
      <MobileSetupChecklist store={store} userId={meId} />
      {/* Una tienda que recién empieza, sin nada todavía, no ve cifras en cero. */}
      <TaxOwnerNotice />
      {/* «Te toca» es lo principal (lienzo de Pedidos, tablero 6): arriba de las cifras. */}
      {data ? <ToDo items={data.toDo} argos={argos} today={data.today} /> : null}
      {data && !quiet ? <Figures figures={data.figures} /> : null}
    </>
  )
}

/* ------------------------------------------------------------------------- las cifras */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function Figures({ figures }: { figures: StoreHome["figures"] }) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, store.currency)
  const { collected, toConfirm, due, leaves } = figures
  const waiting = toConfirm.payments
  return (
    <section aria-label="Las cifras de hoy" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {collected ? (
        <KpiCard
          title="Cobrado hoy"
          value={m(collected.cents)}
          description={
            collected.payments
              ? plural(collected.payments, "pago confirmado", "pagos confirmados")
              : "Todavía sin pagos confirmados"
          }
        />
      ) : null}
      <KpiCard
        title="Por confirmar"
        value={toConfirm.cents !== null ? m(toConfirm.cents) : plural(waiting, "payment", "pagos")}
        description={
          waiting
            ? toConfirm.cents !== null
              ? `${plural(waiting, "payment", "pagos")}: revisa la captura`
              : "Revisa la captura"
            : "Nada por revisar"
        }
      />
      {due ? (
        <KpiCard
          title="Falta cobrar"
          value={m(due.cents)}
          description={due.orders ? plural(due.orders, "pedido", "pedidos") : "Nada por cobrar"}
        />
      ) : null}
      <Link
        to="/s/$id/dispatch"
        params={{ id: store.id }}
        className="rounded-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 [&>div]:transition-colors [&>div]:hover:bg-surface-muted"
      >
        <KpiCard
          title="Sale hoy"
          value={leaves.orders}
          description={
            leaves.missed
              ? `y ${leaves.missed} que no se ${leaves.missed === 1 ? "entregó" : "entregaron"}`
              : leaves.orders
                ? "Ver los de hoy"
                : "Nada para entregar hoy"
          }
        />
      </Link>
    </section>
  )
}

/* --------------------------------------------------------------------------- Te toca */

const TAGS: Record<ToDoItem["kind"], string> = {
  payment: "Pago",
  refund_due: "Devolver",
  invoice: "Factura",
  not_delivered: "No se entregó",
  pack: "Empacar",
  shipping: "Agencia",
  courier: "Repartidor",
  holiday: "Feriado",
  cash: "Efectivo",
  same: "Clienta",
  stock: "Stock",
  question: "Sofi no supo",
  restock: "Reponer",
  return_case: "Cambio",
  topic: "Reclamo",
}

function ToDo({
  items,
  argos,
  today,
}: {
  items: ToDoItem[]
  /** Lo de Argos, solo para quien decide: va primero en «Hoy». */
  argos: ArgosLine[]
  today: string
}) {
  const id = useId()
  const drawer = useOrderDrawer()
  const { store } = useStoreContext()
  const taxAttention = useQuery({
    queryKey: ["tax-attention", store.id],
    enabled: store.country === "PE" && store.permissions.includes("sales.handle"),
    queryFn: () =>
      api<{
        items: Array<{ order_id: string; code: string; state: string; problem: string | null }>
      }>(`/api/stores/${store.id}/home/tax-attention`),
    refetchInterval: 30_000,
  })
  // Lo de un pedido y los reclamos van en tarjetas de dos filas que abren su cajón; lo demás, en su
  // línea.
  const orders = items.filter(isCard)
  const groups = byWhen(items.filter((item) => !isCard(item)))
  if (argos.length > 0 && !groups.some((group) => group.when === "today")) {
    const at = groups.findIndex((group) => group.when === "no_rush")
    groups.splice(at === -1 ? groups.length : at, 0, { when: "today", items: [] })
  }
  const [comparing, setComparing] = useState<string | null>(null)
  const [answering, setAnswering] = useState<Extract<ToDoItem, { kind: "question" }> | null>(null)
  const taxItems = taxAttention.data?.items ?? []
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-bold">
        Te toca
      </h2>
      {orders.length === 0 && groups.length === 0 && taxItems.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-5 text-sm text-muted-foreground">
          Nada por ahora. Cuando lleguen pedidos, aquí verás lo que te toca, con su botón.
        </p>
      ) : null}
      {taxItems.map((item) => (
        <div
          key={item.order_id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
        >
          <div>
            <p className="font-semibold">
              {item.state === "rejected"
                ? "SUNAT rechazó el comprobante"
                : "Comprobante por revisar"}{" "}
              · {item.code}
            </p>
            <p className="text-sm text-muted-foreground">
              {item.problem ?? "Revisa la baja o la nota de crédito del pedido."}
            </p>
          </div>
          <Button variant="outline" onClick={() => drawer.open(item.order_id)}>
            Revisar
          </Button>
        </div>
      ))}
      {orders.length ? (
        <ToDoCards
          items={orders}
          today={today}
          className="md:grid-cols-2 xl:grid-cols-3"
          onOpen={(item, action) => drawer.openItem(item, action)}
        />
      ) : null}
      {groups.map((group) => (
        <div key={group.when} className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-muted-foreground">{WHEN_TITLES[group.when]}</h3>
          <ul className="elevated flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
            {group.when === "today"
              ? argos.map((line) => <ArgosToDoLine key={line.kind} line={line} />)
              : null}
            {group.items.map((item) => (
              <ToDoLine
                key={lineKey(item)}
                item={item}
                onCompare={setComparing}
                onAnswer={setAnswering}
              />
            ))}
          </ul>
        </div>
      ))}
      {comparing ? <SimilarQueue first={comparing} onClose={() => setComparing(null)} /> : null}
      {answering ? (
        <AnswerQuestion
          key={answering.ids.join()}
          item={answering}
          onClose={() => setAnswering(null)}
        />
      ) : null}
    </section>
  )
}

function lineKey(item: ToDoItem): string {
  switch (item.kind) {
    case "cash":
      return `efectivo-${item.courierId ?? "tienda"}`
    case "same":
      return `misma-${item.a.id}-${item.b.id}`
    case "restock":
      return `reponer-${item.productId}-${item.variant}`
    case "topic":
      return `tema-${item.topicId}`
    case "question":
      return `pregunta-${item.ids[0]}`
    default:
      return `${item.kind}-${item.orderId}`
  }
}

/** Lo de «Te toca» que no es de un pedido: el efectivo por recibir, una clienta repetida, reponer. */
function ToDoLine({
  item,
  onCompare,
  onAnswer,
}: {
  item: ToDoItem
  onCompare: (customerId: string) => void
  onAnswer: (item: Extract<ToDoItem, { kind: "question" }>) => void
}) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, store.currency)
  let text: ReactNode
  let action: ReactNode
  switch (item.kind) {
    case "cash":
      text = (
        <>
          <strong className="font-semibold">{fromWhom(item.courier)}</strong>:{" "}
          {item.payments > 0
            ? `${m(item.cents)} en efectivo por recibir · ${plural(item.payments, "cobro en la puerta", "cobros en la puerta")}`
            : ""}
          {item.returns > 0
            ? `${item.payments > 0 ? " · " : ""}trae de vuelta ${plural(item.returns, "pedido", "pedidos")}`
            : ""}
        </>
      )
      action = (
        <Button
          size="sm"
          variant="outline"
          render={<Link to="/s/$id/cash" params={{ id: store.id }} />}
        >
          Ir a Caja
        </Button>
      )
      break
    case "same":
      text = sameText(item)
      action = (
        <Button size="sm" variant="outline" onClick={() => onCompare(item.b.id)}>
          Comparar
        </Button>
      )
      break
    case "question":
      text = item.proposed ? (
        <>
          <strong className="font-semibold">«{item.question}»</strong> · {item.product}. Ventas
          propuso: «{item.proposed.answer}»
        </>
      ) : (
        <>
          <strong className="font-semibold">«{item.question}»</strong> · {item.product}.{" "}
          {item.people > 1
            ? `${item.people} clientas esperan`
            : `${item.customer ?? "Una clienta"} te espera`}{" "}
          · {sinceText(item.askedAt)}
        </>
      )
      action = (
        <Button size="sm" variant="outline" onClick={() => onAnswer(item)}>
          {item.proposed ? "Revisar y guardar" : "Responder"}
        </Button>
      )
      break
    case "restock":
      text = (
        <>
          <strong className="font-semibold">
            {item.product}
            {item.variant ? ` ${item.variant}` : ""}
          </strong>
          : se acabó y{" "}
          {item.people === 1 ? "1 persona la pidió" : `${item.people} personas la pidieron`}. Cuando
          entre, Sofi les avisa sola.
        </>
      )
      action = (
        <Button
          size="sm"
          variant="outline"
          render={
            <Link
              to="/s/$id/catalog/$productId"
              params={{ id: store.id, productId: item.productId }}
            />
          }
        >
          Registrar una entrada
        </Button>
      )
      break
    default:
      return null
  }
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <Badge variant="outline">{TAGS[item.kind]}</Badge>
        <p className="text-sm">{text}</p>
      </div>
      <div className="shrink-0 self-start sm:self-center">{action}</div>
    </li>
  )
}

/** Hace cuánto preguntó: «hace 5 min», «hace 2 h», «ayer». */
function sinceText(iso: string): string {
  const minutes = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `hace ${hours} h`
  return hours < 48 ? "ayer" : `hace ${Math.round(hours / 24)} días`
}

/**
 * Responder lo que Sofi no supo, una vez (lienzo «La ficha del producto», tablero 12): «Que Sofi
 * se lo diga» le escribe a cada clienta que preguntó; «Guardarlo en la ficha» lo deja en el
 * producto para la próxima. Ventas lo propone y lo guarda quien cambia la ficha.
 */
function AnswerQuestion({
  item,
  onClose,
}: {
  item: Extract<ToDoItem, { kind: "question" }>
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const editor = store.permissions.includes("settings")
  const proposal = item.proposed
  const answer = useMutation({
    mutationFn: (body: { answer: string; save: boolean; tell: boolean }) =>
      proposal
        ? api(`/api/stores/${store.id}/questions/${proposal.id}/save`, {
            method: "POST",
            body: { answer: body.answer },
          })
        : api<{ told: number }>(`/api/stores/${store.id}/questions/answer`, {
            method: "POST",
            body: { ...body, ids: item.ids },
          }),
  })
  const who = item.people > 1 ? `las ${item.people} clientas` : (item.customer ?? "la clienta")
  const form = useAppForm({
    defaultValues: { answer: proposal?.answer ?? "", tell: true, save: true },
    validators: {
      onSubmit: z.object({
        answer: z
          .string()
          .trim()
          .min(1, "Escribe la respuesta")
          .max(1000, "Máximo 1000 caracteres"),
        tell: z.boolean(),
        save: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      await answer.mutateAsync({ answer: value.answer.trim(), save: value.save, tell: value.tell })
      await queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) })
      void queryClient.invalidateQueries({ queryKey: PRODUCT_KEY(store.id, item.productId) })
      toast.success(
        proposal
          ? "Guardado en la ficha: Sofi ya lo sabe"
          : value.tell
            ? `Respondido. Sofi se lo escribe a ${who}, si atiende su chat.`
            : "Respondido",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title={proposal ? "Guardar en la ficha" : "Responder lo que Sofi no supo"}
      description={`«${item.question}» · ${item.product}`}
      onClose={onClose}
      submitLabel={proposal ? "Guardar en la ficha" : "Responder"}
    >
      <FieldGroup className="gap-5">
        <form.AppField name="answer">
          {(field) => (
            <field.TextareaField
              label="Tu respuesta"
              rows={3}
              maxLength={1000}
              autoFocus
              description="Escríbela una vez. Sofi se lo dice con sus palabras, sin agregar datos."
            />
          )}
        </form.AppField>
        {proposal ? null : (
          <>
            <form.AppField name="tell">
              {(field) => (
                <field.CheckboxField
                  label="Que Sofi se lo diga"
                  description={`Sofi le escribe la respuesta a ${who} por el mismo chat, si ella lo atiende. Si lo atiende una persona, díselo tú.`}
                />
              )}
            </form.AppField>
            <form.AppField name="save">
              {(field) => (
                <field.CheckboxField
                  label="Guardarlo en la ficha"
                  description={
                    editor
                      ? `Queda en ${item.product} y en su página de la vitrina, en «Lo que más preguntan»: la próxima vez Sofi responde sin esperar.`
                      : "Lo propones: lo guarda el Dueño o un Administrador."
                  }
                />
              )}
            </form.AppField>
          </>
        )}
      </FieldGroup>
    </FormDrawer>
  )
}

/**
 * Lo de Argos que espera a quien decide: cuántas campañas esperan el sí. Su botón abre «Lo que hará», donde se decide.
 */
function ArgosToDoLine({ line }: { line: ArgosLine }) {
  const { store } = useStoreContext()
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <Badge variant="outline">Argos</Badge>
        <p className="text-sm">{argosWaitingText(line)}</p>
      </div>
      <div className="shrink-0 self-start sm:self-center">
        <Button size="sm" render={<Link to={`/s/${store.id}/argos`} search={ARGOS_PLAN_SEARCH} />}>
          Ver lo que hará
        </Button>
      </div>
    </li>
  )
}
