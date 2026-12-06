import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
  FieldGroup,
  toast,
} from "@shared/ui"
import {
  addSubmitErrors,
  clearSubmitErrors,
  DetailField,
  DetailList,
  ErrorState,
  LoadingState,
  RadioChips,
  submitForm,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronDown, Plus, RotateCcw, ScrollText, Sparkles, Trash2 } from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { z } from "zod"
import { DayField, refreshOrderViews, usePaymentMethodsFor } from "../deliveries"
import { ApiError, api } from "../lib/api"
import { firstName } from "../lib/home"
import {
  itemText,
  joinLines,
  type OrderDetail,
  type SellableVariant,
  sellableLabel,
  stockWord,
  storeToday,
} from "../lib/orders"
import {
  afterReviewText,
  CASE_KEY,
  type CaseKind,
  type CaseMotive,
  type CaseOutcome,
  type CasePreview,
  type CaseStep,
  type CaseToDo,
  type CaseWay,
  caseName,
  caseRows,
  faultKindOptions,
  KIND_OPTIONS,
  MOTIVE_OPTIONS,
  OUTCOME_OPTIONS,
  OUTCOMES,
  previewBody,
  type ReturnCase,
  refundText,
  requestBody,
  viaOf,
  WANTS_OPTIONS,
  warrantyWords,
  WAY_OPTIONS,
} from "../lib/return-cases"
import { NOT_EXCHANGED_OPTIONS } from "../lib/return-policy"
import { sectionById, seesSection } from "../lib/settings"
import { money } from "../lib/store"
import { CaseBadge, ImageFileField, Photo, shrinkPhoto } from "../parts"
import { useStoreContext } from "../stores"
import { ActionForm, useInDrawer, useOrder, useOrderDrawer } from "./drawer"
import { type CaseNoticeAsk, NoticeField, useNoticePreview } from "./notice"
import { PathCells, stamp } from "./parts"

/**
 * El cambio o la devolución en el cajón del pedido (lienzo de Pedidos, tableros 10 y 11; como
 * `vuelta-ui.tsx` del prototipo). A la izquierda, con el pedido, el caso: sus cinco pasos con quién y
 * cuándo, por qué, la política, lo que vuelve y lo que sale, el dinero y cómo vuelve. A la derecha,
 * lo que toca: pedirlo, aprobarlo con el día del recojo, decidir la excepción, «Ya llegó», revisar
 * lo que volvió y devolver el dinero, cada uno con su imagen grande, «Según tu política…» y «Que
 * Sofi le avise». Todo lo evalúa el servidor con la política (`apps/api/src/return-cases.ts`): aquí no
 * se calcula nada.
 */

/** El caso, con su evaluación, sus pasos y lo que le toca a quien lo mira. */
export function useCase(caseId: string, options: { enabled?: boolean } = {}) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: CASE_KEY(store.id, caseId),
    queryFn: async () =>
      (await api<{ case: ReturnCase }>(`/api/stores/${store.id}/returns/${caseId}`)).case,
    enabled: options.enabled ?? true,
  })
}

/**
 * Un paso del caso en el servidor. Lo que vuelve es el caso como quedó: va a la caché tal cual, y se
 * ponen al día sus dos pedidos (el entregado y el del cambio), las listas e Inicio.
 */
function useCaseAction(caseId: string) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      api<{ case: ReturnCase }>(`/api/stores/${store.id}/returns/${caseId}/${path}`, {
        method: "POST",
        body,
      }),
    onSuccess: ({ case: kase }) => {
      queryClient.setQueryData(CASE_KEY(store.id, kase.id), kase)
      void refreshOrderViews(queryClient, store.id, [kase.order.id, kase.exchange?.id])
    },
  })
}

/** Sube una foto del caso (la de la falla o la de cómo llegó), achicada antes. */
async function uploadCasePhoto(
  storeId: string,
  caseId: string,
  kind: "fault" | "pickup",
  file: File,
) {
  const blob = await shrinkPhoto(file)
  return (
    await api<{ case: ReturnCase }>(
      `/api/stores/${storeId}/returns/${caseId}/photos?type=${kind === "pickup" ? "pickup" : "fault"}`,
      {
        method: "POST",
        raw: { type: blob.type, data: blob },
      },
    )
  ).case
}

/**
 * El valor cuando dejó de cambiar un rato (lo que se elige, para pedir su vista previa), y si el de
 * ahora ya es ese. Se compara por su texto, una vez por dibujo.
 */
function useSettled<T>(value: T, ms = 350): { value: T; settled: boolean } {
  const key = JSON.stringify(value)
  const [last, setLast] = useState({ key, value })
  // biome-ignore lint/correctness/useExhaustiveDependencies: se compara por su texto.
  useEffect(() => {
    const timer = setTimeout(() => setLast({ key, value }), ms)
    return () => clearTimeout(timer)
  }, [key, ms])
  return { value: last.value, settled: last.key === key }
}

/* ----------------------------------------------------------------------- las piezas */

/** «Según tu política…»: las líneas de la política de la tienda y, para quien la cambia, su pantalla. */
export function PolicyNote({ lines }: { lines: string[] }) {
  const { store } = useStoreContext()
  const section = sectionById("politica")
  const canSee = seesSection(store, section)
  if (lines.length === 0 && !canSee) return null
  return (
    <Collapsible className="rounded-xl border px-3 py-1.5 text-sm">
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 rounded-md text-left font-medium focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 sm:min-h-9">
        <ScrollText aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">Según tu política de cambios y devoluciones</span>
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="ml-5 flex list-disc flex-col gap-1 pt-1 pb-2 text-muted-foreground">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {canSee ? (
          <Link
            to={`/s/${store.id}${section.path}`}
            className="mb-2 inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline sm:min-h-0"
          >
            Ver o cambiar la política
          </Link>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Una imagen grande con su pie («Vuelve · dorado · 37»). */
function Figure({
  caption,
  label,
  children,
}: {
  caption?: string
  label: string
  children: ReactNode
}) {
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      {children}
      <figcaption className="text-sm">
        {caption ? <span className="text-xs text-muted-foreground">{caption}</span> : null}
        <b className="block font-medium [overflow-wrap:anywhere]">{label}</b>
      </figcaption>
    </figure>
  )
}

/**
 * La imagen que importa en el caso, too_big: la foto de la falla y, al revisar y después (`recojo`),
 * la de cómo llegó, lado a lado y cada una con su pie («Al recoger · Kevin · Mié 26 · 3:40 p. m.»),
 * o a todo el ancho si hay una sola; si no hay fotos, lo que vuelve y lo que sale, del catálogo.
 */
function CaseImages({ kase, recojo = false }: { kase: ReturnCase; recojo?: boolean }) {
  const { store } = useStoreContext()
  const n = firstName(kase.customer.name)
  const path = (id: string) => `/api/stores/${store.id}/returns/${kase.id}/photos/${id}`
  const fault = kase.photos.findLast((p) => p.kind === "fault")
  const arrived = recojo ? kase.photos.findLast((p) => p.kind === "pickup") : undefined
  if (fault || arrived) {
    // Quién lo recogió o lo recibió: el paso «vuelve» del caso.
    const back = kase.path.find((p) => p.step === "returning")?.done
    const who = back?.name ?? kase.pickup.courierName
    const both = Boolean(fault && arrived)
    const box = both ? "aspect-square w-full rounded-xl" : "aspect-[4/3] w-full rounded-xl"
    return (
      <div className={cn("grid gap-3", both ? "grid-cols-2" : "grid-cols-1")}>
        {fault ? (
          <Figure caption="La falla" label={`En la foto de ${n}`}>
            <Photo
              storeId={store.id}
              photoId={fault.id}
              path={path(fault.id)}
              alt={`La falla, en la foto de ${n}`}
              className={box}
              expand
            />
          </Figure>
        ) : null}
        {arrived ? (
          <Figure
            caption={kase.way === "pickup" ? "Al recoger" : "Cómo llegó"}
            label={[who, stamp(arrived.at, store.timeZone)].filter(Boolean).join(" · ")}
          >
            <Photo
              storeId={store.id}
              photoId={arrived.id}
              path={path(arrived.id)}
              alt="Cómo llegó lo que vuelve"
              className={box}
              expand
            />
          </Figure>
        ) : null}
      </div>
    )
  }
  const back = kase.returns[0]
  if (!back) return null
  const take = kase.takes[0]
  const box = take ? "aspect-square w-full rounded-xl" : "aspect-[4/3] w-full rounded-xl"
  return (
    <div className={cn("grid gap-3", take ? "grid-cols-2" : "grid-cols-1")}>
      <Figure caption="Vuelve" label={back.name}>
        <Photo
          storeId={store.id}
          photoId={back.photoId}
          alt={`Vuelve: ${back.name}`}
          className={box}
          expand
        />
      </Figure>
      {take ? (
        <Figure caption="Sale" label={take.name}>
          <Photo
            storeId={store.id}
            photoId={take.photoId}
            alt={`Sale: ${take.name}`}
            className={box}
            expand
          />
        </Figure>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------- el caso, a la izquierda */

/** Los cambios y devoluciones de un pedido: el del entregado, o el del que salió este pedido. */
export function CaseBlocks({ order }: { order: OrderDetail }) {
  return order.cases.map((c) => <CaseBlock key={c.id} caseId={c.id} orderId={order.id} />)
}

/**
 * El caso, como `VueltaBloque` del prototipo: su nombre y cómo va, el otro pedido, los cinco pasos
 * con quién y cuándo, y sus filas. En el entregado lleva al pedido del cambio; en el del cambio, a
 * de dónde salió.
 */
function CaseBlock({ caseId, orderId }: { caseId: string; orderId: string }) {
  const { store } = useStoreContext()
  const id = useId()
  const detail = useCase(caseId)
  const kase = detail.data
  if (detail.isError)
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  if (!kase)
    return (
      <section className="elevated rounded-xl border bg-card p-4">
        <LoadingState message="Cargando el cambio o la devolución…" />
      </section>
    )
  const m = (cents: number) => money(cents, store.currency)
  const rows = caseRows(kase, m, storeToday(store.timeZone), store.timeZone)
  const section = sectionById("politica")
  const link = (to: string, text: string) => (
    <Link
      to="/s/$id/orders/$orderId"
      params={{ id: store.id, orderId: to }}
      className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline sm:min-h-0"
    >
      {text}
    </Link>
  )
  const bySofi = kase.path[0]?.done?.name === "Sofi"
  return (
    <section
      aria-labelledby={id}
      className="elevated flex min-w-0 flex-col gap-3 rounded-xl border border-primary/40 bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <RotateCcw aria-hidden className="size-4 text-primary" />
        <h2 id={id} className="font-heading text-base font-semibold">
          {caseName(kase)}
        </h2>
        <CaseBadge stage={kase.stage} state={kase.state} />
        {kase.exchange && kase.exchange.id !== orderId
          ? link(
              kase.exchange.id,
              `Pedido ${kase.kind === "exchange" ? "del cambio" : "de la devolución"} ${kase.exchange.number}`,
            )
          : null}
        {kase.order.id !== orderId ? link(kase.order.id, `Del pedido ${kase.order.number}`) : null}
      </div>
      <PathCells
        label={kase.kind === "exchange" ? "Pasos del cambio" : "Pasos de la devolución"}
        // Lo que dijo la clienta va en «Por qué», una vez: no en el paso «Solicitado».
        cells={kase.path.map((p) => ({
          ...p,
          key: p.step,
          done: p.done && p.step === "requested" ? { ...p.done, text: null } : p.done,
        }))}
      />
      <DetailList columns={1} className="rounded-xl border p-3">
        {rows.map(([label, value]) => (
          <DetailField key={label} label={label}>
            {value}
          </DetailField>
        ))}
      </DetailList>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Sparkles aria-hidden className="size-3.5 text-primary" />
        {bySofi ? "Sofi lo armó según tu política." : "Se evalúa con tu política."}
        {seesSection(store, section) ? (
          <Link
            to={`/s/${store.id}${section.path}`}
            className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline sm:min-h-0"
          >
            Según tu política de cambios y devoluciones
          </Link>
        ) : null}
      </p>
    </section>
  )
}

/* ------------------------------------------------------------ lo que toca, a la derecha */

/**
 * Lo que toca en el caso: aprobar, decidir la excepción, «Ya llegó», revisar o devolver el dinero,
 * siempre en el cajón del pedido entregado (si se llegó desde el pedido del cambio, se pasa a él).
 * Lo que toca se decide al abrir: si ya no le toca a quien lo mira (otro lo resolvió), lo dice; al
 * terminar de aprobar, decidir o devolver, el cajón sigue abierto con lo que sigue (`CaseFollow`).
 */
export function CaseAction({
  order,
  caseId,
  action,
}: {
  order: OrderDetail
  caseId: string
  action: CaseStep
}) {
  const detail = useCase(caseId)
  const kase = detail.data
  const drawer = useOrderDrawer()
  const elsewhere = kase !== undefined && kase.order.id !== order.id
  // biome-ignore lint/correctness/useExhaustiveDependencies: se pasa una vez, al saber del caso.
  useEffect(() => {
    if (kase && elsewhere) drawer.switchTo(kase.order.id, action, { case: kase.id })
  }, [elsewhere])
  const opened = useRef<CaseToDo | null | undefined>(undefined)
  const [finished, setFinished] = useState(false)
  if (detail.isError)
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  if (!kase || elsewhere) return <LoadingState message="Cargando el cambio o la devolución…" />
  if (finished) return <CaseFollow kase={kase} order={order} />
  if (opened.current === undefined) opened.current = kase.toDo?.kind === action ? kase.toDo : null
  const toDo = opened.current
  if (!toDo)
    return (
      <p className="text-sm text-muted-foreground">
        Esto ya no te toca: {kase.stage.charAt(0).toLowerCase()}
        {kase.stage.slice(1)}.
      </p>
    )
  const done = () => setFinished(true)
  switch (toDo.kind) {
    case "approve":
      return <Approve kase={kase} onDone={done} />
    case "decide":
      return <Decide kase={kase} onDone={done} />
    case "receive":
      return <Receive kase={kase} />
    case "review":
      return <Review kase={kase} />
    case "refund":
      return <Refund kase={kase} order={order} toDo={toDo} onDone={done} />
  }
}

const theCase = (kase: Pick<ReturnCase, "kind">) =>
  kase.kind === "exchange" ? "el cambio" : "la devolución"

/** El día del recojo, en un cambio o una devolución que recoge el repartidor. */
function pickupDefault(kase: ReturnCase, today: string) {
  return kase.pickup.on && kase.pickup.on >= today ? kase.pickup.on : ""
}

/** Lo que no deja evaluar el caso (lo que vuelve ya no está, falta stock…), si algo. */
function Problems({ kase }: { kase: ReturnCase }) {
  const list = Object.values(kase.problems ?? {})
  if (list.length === 0) return null
  return (
    <p role="note" className="rounded-xl bg-warning-soft px-3 py-2 text-sm">
      {list.join(" ")}
    </p>
  )
}

/**
 * Aprobar lo que Sofi dejó listo (o lo que se pidió desde el pedido), con el día del recojo: sale el
 * pedido del cambio y, si lo recoge el repartidor, lo nuevo va en el mismo viaje.
 */
function Approve({ kase, onDone }: { kase: ReturnCase; onDone: () => void }) {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const act = useCaseAction(kase.id)
  const pickup = kase.way === "pickup"
  const form = useAppForm({
    defaultValues: { pickupOn: pickupDefault(kase, today), notify: true },
    validators: { onSubmit: z.object({ pickupOn: z.string(), notify: z.boolean() }) },
    onSubmit: async ({ value }) => {
      await act.mutateAsync({
        path: "approve",
        body: { pickupOn: pickup ? value.pickupOn || null : null, notify: value.notify },
      })
      toast.success(
        kase.kind === "exchange"
          ? "Cambio aprobado. Sigue solo."
          : "Devolución aprobada. Sigue sola.",
      )
      onDone()
    },
  })
  const surface = useFormSurface(form)
  const pickupOn = useStore(form.store, (s) => s.values.pickupOn)
  const preview = useNoticePreview(
    { caseId: kase.id },
    { action: "approve", pickupOn: pickup ? pickupOn || null : null },
  )
  const fault = kase.check?.fault && kase.photos.some((p) => p.kind === "fault")
  const approveLabel = kase.kind === "exchange" ? "Aprobar el cambio" : "Aprobar la devolución"
  const sameTrip = pickup && kase.takes.length > 0
  return (
    <ActionForm
      {...surface}
      title={approveLabel}
      description={
        kase.path[0]?.done?.name === "Sofi" ? "Sofi lo dejó listo según tu política." : undefined
      }
      submitLabel={approveLabel}
    >
      <CaseImages kase={kase} />
      <Problems kase={kase} />
      {sameTrip ? (
        <p className="text-sm">
          {fault ? "Es una falla con su foto: " : ""}
          {kase.pickup.courierName ?? "El repartidor"} lleva lo nuevo y recoge lo que vuelve en el
          mismo viaje.
        </p>
      ) : null}
      <FieldGroup>
        {pickup ? (
          <form.AppField name="pickupOn">
            {() => <DayField today={today} legend="Día del recojo" />}
          </form.AppField>
        ) : null}
        <form.AppField name="notify">
          {(field) => <NoticeField field={field} preview={preview} />}
        </form.AppField>
      </FieldGroup>
      <PolicyNote lines={kase.policy} />
    </ActionForm>
  )
}

const decideSchema = z.object({
  decision: z.enum(["", "yes", "no"]).refine((v) => v !== "", "Elige sí o no"),
  note: z
    .string()
    .trim()
    .min(3, "Escribe el motivo, con al menos 3 letras")
    .max(300, "Máximo 300 caracteres"),
  pickupOn: z.string(),
  notify: z.boolean(),
})

/** Fuera de la política y la clienta insiste: una persona decide, con su motivo escrito. */
function Decide({ kase, onDone }: { kase: ReturnCase; onDone: () => void }) {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const act = useCaseAction(kase.id)
  const n = firstName(kase.customer.name)
  const pickup = kase.way === "pickup"
  const form = useAppForm({
    defaultValues: {
      decision: "" as "" | "yes" | "no",
      note: "",
      pickupOn: pickupDefault(kase, today),
      notify: true,
    },
    validators: { onSubmit: decideSchema },
    onSubmit: async ({ value }) => {
      const yes = value.decision === "yes"
      await act.mutateAsync({
        path: "decide",
        body: {
          decision: value.decision,
          note: value.note.trim(),
          pickupOn: yes && pickup ? value.pickupOn || null : null,
          notify: value.notify,
        },
      })
      toast.success(yes ? "Excepción aprobada. Sigue solo." : `Listo: no se hace ${theCase(kase)}.`)
      onDone()
    },
  })
  const surface = useFormSurface(form)
  const decision = useStore(form.store, (s) => s.values.decision)
  const noted = useStore(form.store, (s) => s.values.note.trim() !== "")
  // El aviso no dice el motivo: con «Sí» basta saber si hay motivo; con «No», nada más.
  const ask: CaseNoticeAsk | null =
    decision === "yes"
      ? { action: "decide", decision, note: noted ? "x" : "" }
      : decision === "no"
        ? { action: "decide", decision }
        : null
  const preview = useNoticePreview({ caseId: kase.id }, ask)
  const outside = kase.check?.outside?.text
  return (
    <ActionForm
      {...surface}
      title={`Fuera de tu política · ${kase.order.number}`}
      description={[
        outside ? `${outside.replace(/\.$/, "")}.` : null,
        kase.insists ? `Sofi ya se lo explicó a ${n} y siguió atendiéndola; ${n} insiste.` : null,
      ]
        .filter(Boolean)
        .join(" ")}
      submitLabel={decision === "no" ? "No hacer la excepción" : "Aprobar la excepción"}
    >
      <CaseImages kase={kase} />
      <FieldGroup>
        <form.AppField name="decision">
          {(field) => (
            <field.Group legend="¿Haces una excepción?">
              {(control) => (
                <RadioChips
                  id={control.id}
                  aria-label="¿Haces una excepción?"
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
                  value={field.state.value || null}
                  options={[
                    { value: "yes", label: "Sí, esta vez" },
                    { value: "no", label: "No" },
                  ]}
                  onChange={(next) => field.handleChange(next as "yes" | "no")}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.AppField name="note">
          {(field) => (
            <field.TextareaField
              label="El motivo"
              rows={2}
              maxLength={300}
              placeholder={
                decision === "no"
                  ? "Por ejemplo: pasó el plazo y ya tuvo uso"
                  : "Por ejemplo: clienta frecuente; solo las usó en casa"
              }
              description="Queda anotado en el pedido, con tu nombre."
            />
          )}
        </form.AppField>
        {pickup && decision === "yes" ? (
          <form.AppField name="pickupOn">
            {() => <DayField today={today} legend="Día del recojo" />}
          </form.AppField>
        ) : null}
        {decision ? (
          <form.AppField name="notify">
            {(field) => <NoticeField field={field} preview={preview} />}
          </form.AppField>
        ) : null}
      </FieldGroup>
      <PolicyNote lines={kase.policy} />
    </ActionForm>
  )
}

/** «Ya llegó»: lo trajo a la tienda o llegó por una empresa de envíos. Todavía no entra al stock: eso es revisar. */
function Receive({ kase }: { kase: ReturnCase }) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  const queryClient = useQueryClient()
  const act = useCaseAction(kase.id)
  const n = firstName(kase.customer.name)
  const agency = kase.way === "agency"
  const form = useAppForm({
    defaultValues: {
      note: "",
      tracking: kase.tracking ?? "",
      photo: null as File | null,
      notify: true,
    },
    validators: {
      onSubmit: z.object({
        note: z.string().max(300, "Máximo 300 caracteres"),
        tracking: z.string().max(80, "Máximo 80 caracteres"),
        photo: z.custom<File | null>(),
        notify: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      // La foto va primero: si no se sube, no se anotó nada todavía y se puede volver a intentar.
      if (value.photo) {
        const kept = await uploadCasePhoto(store.id, kase.id, "pickup", value.photo)
        queryClient.setQueryData(CASE_KEY(store.id, kase.id), kept)
      }
      await act.mutateAsync({
        path: "received",
        body: {
          note: value.note.trim() || null,
          tracking: agency ? value.tracking.trim() || null : null,
          notify: value.notify,
        },
      })
      toast.success("Anotado: ya está en la tienda. Falta revisarlo.")
      drawer.done()
    },
  })
  const surface = useFormSurface(form)
  const preview = useNoticePreview({ caseId: kase.id }, { action: "received" })
  return (
    <ActionForm
      {...surface}
      title={
        agency
          ? `Llegó por ${kase.agency ?? "la empresa de envíos"}`
          : kase.way === "store"
            ? `${n} lo trajo a la tienda`
            : "Ya llegó"
      }
      description="Anótalo cuando lo tengas en la mano. Todavía no entra al stock: eso se decide al revisarlo."
      submitLabel="Ya llegó"
    >
      <CaseImages kase={kase} />
      <FieldGroup>
        {agency ? (
          <form.AppField name="tracking">
            {(field) => <field.TextField label="N.º de envío" maxLength={80} autoComplete="off" />}
          </form.AppField>
        ) : null}
        <form.AppField name="note">
          {(field) => (
            <field.TextareaField
              label="Cómo llegó (opcional)"
              rows={2}
              maxLength={300}
              placeholder="Por ejemplo: con su caja, sin uso"
            />
          )}
        </form.AppField>
        <form.AppField name="photo">
          {(field) => (
            <field.Control
              label="Foto de cómo llegó (opcional)"
              description="Queda con el cambio, para revisarlo."
            >
              {(control) => (
                <ImageFileField
                  control={control}
                  value={field.state.value}
                  onChange={field.handleChange}
                  alt="La foto de cómo llegó"
                />
              )}
            </field.Control>
          )}
        </form.AppField>
        <form.AppField name="notify">
          {(field) => <NoticeField field={field} preview={preview} />}
        </form.AppField>
      </FieldGroup>
      <PolicyNote lines={kase.policy} />
    </ActionForm>
  )
}

/** El campo de cada línea de la revisión, para lo que el servidor señala («lines.0.note»). */
function reviewField(key: string): string | undefined {
  const row = /^lines\.(\d+)\.(\w+)$/.exec(key)
  return row ? `lines[${row[1]}].${row[2]}` : undefined
}

/**
 * Revisar lo que volvió (siempre una persona): cada cosa, si se puede vender, está dañada o va a
 * garantía con el proveedor, con su motivo si no se vende. La foto del recojo, grande.
 */
function Review({ kase }: { kase: ReturnCase }) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  const act = useCaseAction(kase.id)
  const fault = Boolean(kase.check?.fault)
  const m = (cents: number) => money(cents, store.currency)
  // Una variante que volvió en dos filas (dos líneas del pedido) se revisa una vez.
  const reviewed = joinLines(kase.returns)
  // «Ella elige» y no respondió: aquí se anota lo que eligió; gestorIA no elige por ella.
  const choose = Boolean(kase.check?.moneyChoice && kase.check.moneyCents > 0)
  const form = useAppForm({
    defaultValues: {
      // Lo que vino con falla lo elige la persona: no se propone nada.
      lines: reviewed.map((r) => ({
        variantId: r.variantId,
        outcome: (r.outcome ?? (fault ? "" : "sellable")) as "" | CaseOutcome,
        note: r.outcomeNote ?? "",
      })),
      wants: "" as "" | "store_credit" | "original_method",
      notify: true,
    },
    validators: {
      onSubmit: z
        .object({
          lines: z.array(
            z.object({
              variantId: z.string(),
              outcome: z.enum(["", "sellable", "damaged", "warranty"]),
              note: z.string(),
            }),
          ),
          wants: z.enum(["", "store_credit", "original_method"]),
          notify: z.boolean(),
        })
        .superRefine((value, ctx) => {
          if (choose && !value.wants)
            ctx.addIssue({
              code: "custom",
              path: ["wants"],
              message: "Elige lo que ella eligió: saldo a favor o su dinero",
            })
          value.lines.forEach((line, i) => {
            if (!line.outcome)
              ctx.addIssue({
                code: "custom",
                path: ["lines", i, "outcome"],
                message: "Elige cómo está",
              })
            else if (line.outcome !== "sellable" && line.note.trim().length < 3)
              ctx.addIssue({
                code: "custom",
                path: ["lines", i, "note"],
                message: "Escribe el motivo: queda en el kardex",
              })
          })
        }),
    },
    onSubmit: async ({ value }) => {
      await act.mutateAsync({
        path: "review",
        body: {
          lines: value.lines.map((line) => ({
            variantId: line.variantId,
            outcome: line.outcome,
            ...(line.outcome !== "sellable" ? { note: line.note.trim() } : {}),
          })),
          ...(choose && value.wants ? { wants: value.wants } : {}),
          notify: value.notify,
        },
      })
      toast.success("Revisión guardada.")
      drawer.done()
    },
  })
  const surface = useFormSurface(form, { fieldMap: reviewField })
  const wants = useStore(form.store, (s) => s.values.wants)
  const preview = useNoticePreview(
    { caseId: kase.id },
    { action: "review", ...(choose && wants ? { wants } : {}) },
  )
  const many = reviewed.length > 1
  return (
    <ActionForm
      {...surface}
      title={`Revisar lo que volvió · ${kase.order.number}`}
      description={`Lo que se puede vender vuelve al stock. Lo dañado o en garantía no vuelve.${fault ? " Vino con falla: tú decides si es «Garantía con el proveedor», «Dañado» o se puede vender." : ""}`}
      submitLabel="Guardar la revisión"
    >
      <CaseImages kase={kase} recojo />
      <FieldGroup>
        <form.AppField name="lines" mode="array">
          {(list) =>
            list.state.value.map((line, i) => {
              const back = reviewed[i]
              if (!back) return null
              const legend = many ? `¿Cómo está ${back.name}?` : "¿Cómo está?"
              return (
                <div key={line.variantId} className="flex flex-col gap-3 rounded-xl border p-3">
                  <span className="flex items-center gap-3 text-sm">
                    <Photo storeId={store.id} photoId={back.photoId} alt="" className="size-11" />
                    <span className="min-w-0 flex-1">
                      <b className="font-medium">{back.name}</b>
                      {back.quantity > 1 ? ` × ${back.quantity}` : ""}
                      <span className="block text-xs text-muted-foreground">
                        {kase.motiveText}
                        {kase.receivedNote ? ` · llegó: ${kase.receivedNote}` : ""}
                      </span>
                    </span>
                  </span>
                  <form.AppField name={`lines[${i}].outcome`}>
                    {(field) => (
                      <field.Group
                        legend={legend}
                        description={
                          field.state.value
                            ? OUTCOMES[field.state.value as CaseOutcome].kardex
                            : undefined
                        }
                      >
                        {(control) => (
                          <RadioChips
                            id={control.id}
                            aria-label={legend}
                            aria-describedby={control.describedBy}
                            invalid={control.invalid}
                            onBlur={control.onBlur}
                            value={(field.state.value || null) as CaseOutcome | null}
                            options={OUTCOME_OPTIONS}
                            onChange={(next) => field.handleChange(next)}
                          />
                        )}
                      </field.Group>
                    )}
                  </form.AppField>
                  {line.outcome && line.outcome !== "sellable" ? (
                    <form.AppField name={`lines[${i}].note`}>
                      {(field) => (
                        <field.TextareaField
                          label="El motivo"
                          rows={2}
                          maxLength={300}
                          placeholder="Por ejemplo: suela despegada en el talón"
                          description="Queda en el kardex y en el pedido."
                        />
                      )}
                    </form.AppField>
                  ) : null}
                </div>
              )
            })
          }
        </form.AppField>
        {choose ? (
          <form.AppField name="wants">
            {(field) => (
              <field.Group
                legend="¿Cómo recupera lo que pagó?"
                description={`${firstName(kase.customer.name)} elige: tu política le deja escoger. Anota lo que eligió.`}
              >
                {(control) => (
                  <RadioChips
                    id={control.id}
                    aria-label="¿Cómo recupera lo que pagó?"
                    aria-describedby={control.describedBy}
                    invalid={control.invalid}
                    onBlur={control.onBlur}
                    value={field.state.value || null}
                    options={WANTS_OPTIONS}
                    onChange={(next) => field.handleChange(next)}
                  />
                )}
              </field.Group>
            )}
          </form.AppField>
        ) : null}
        <p className="rounded-xl bg-muted px-3 py-2 text-sm">
          {afterReviewText(kase, m, choose ? wants || null : undefined)}
        </p>
        <form.AppField name="notify">
          {(field) => <NoticeField field={field} preview={preview} />}
        </form.AppField>
      </FieldGroup>
      <PolicyNote lines={kase.policy} />
    </ActionForm>
  )
}

/**
 * Devolver el dinero, cuando la política dice y solo si sobra: «Ya lo devolví» (la persona lo
 * devolvió desde su app) o «Aprobar la devolución» por la pasarela. Si la pasarela no respondió,
 * queda en duda: «Ya salió» si en su panel se ve que salió, o «Pedirla otra vez» con la misma clave
 * (no devuelve dos veces).
 */
function Refund({
  kase,
  order,
  toDo,
  onDone,
}: {
  kase: ReturnCase
  order: OrderDetail
  toDo: Extract<CaseToDo, { kind: "refund" }>
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const act = useCaseAction(kase.id)
  const m = (cents: number) => money(cents, store.currency)
  const n = firstName(kase.customer.name)
  const via = toDo.viaPasarela ? "gateway" : "original_method"
  const refund = kase.refund
  const attempt = refund?.attempt ?? null
  const cents = refund?.cents ?? kase.check?.moneyCents ?? order.balance.overCents
  // «Pedirla otra vez» (en duda): no es «Ya salió».
  const again = useRef(false)
  const { methods, proposed, isPending } = usePaymentMethodsFor(kase, "refund")
  const form = useAppForm({
    defaultValues: { methodId: "", notify: true },
    validators: { onSubmit: z.object({ methodId: z.string(), notify: z.boolean() }) },
    onSubmit: async ({ value }) => {
      const confirmed = attempt === "in_doubt" && !again.current
      again.current = false
      const result = await act.mutateAsync({
        path: "refund",
        body: {
          via,
          methodId: via === "original_method" ? value.methodId || proposed?.id || null : null,
          ...(confirmed ? { confirmed: true } : {}),
          notify: value.notify,
        },
      })
      const left = result.case.refund
      // Lo que no se sabe si salió queda a la vista, en duda: no se pide otra vez solo.
      if (left) toast.warning(refundText(left, m))
      else {
        toast.success(`Listo: ${m(cents)} devueltos a ${n}.`)
        onDone()
      }
    },
  })
  const surface = useFormSurface(form)
  const methodId = useStore(form.store, (s) => s.values.methodId)
  // El medio elegido (o el que se propone): el mismo en la frase de arriba y en el aviso.
  const chosen = methods.find((x) => x.id === methodId) ?? proposed
  const preview = useNoticePreview(
    { caseId: kase.id },
    via === "original_method"
      ? { action: "refund", via, methodId: chosen?.id ?? null }
      : { action: "refund", via },
  )
  const say =
    via === "original_method"
      ? `Devuélvele ${m(cents)} a ${n} ${viaOf(chosen?.name ?? kase.paymentName)} desde tu app y toca «Ya lo devolví».`
      : refund
        ? refundText(refund, m)
        : `Al aprobarla, la pasarela le devuelve ${m(cents)} a ${n} por el mismo medio con que pagó. Puede tardar unos días en verse.`
  return (
    <ActionForm
      {...surface}
      title={toDo.label}
      description={`Lo que volvió ya se revisó. Son ${m(cents)}.`}
      submitLabel={attempt === "in_doubt" ? "Ya salió" : toDo.label}
      submitDisabled={attempt === "sending"}
      isLoading={via === "original_method" && isPending}
      secondaryAction={
        attempt === "in_doubt"
          ? {
              label: "Pedirla otra vez",
              onClick: () => {
                again.current = true
                void submitForm(form)
              },
            }
          : undefined
      }
    >
      <CaseImages kase={kase} recojo />
      <p
        className={cn(
          "rounded-xl border p-3 text-sm",
          attempt && attempt !== "sending" && "border-warning/50 bg-warning-soft",
        )}
      >
        {say}
        {attempt === "in_doubt" && refund?.note ? (
          <span className="mt-1 block text-muted-foreground">{refund.note}</span>
        ) : null}
      </p>
      <FieldGroup>
        {via === "original_method" && methods.length > 1 ? (
          <form.AppField name="methodId">
            {(field) => (
              <field.SelectField
                label="Con qué lo devolviste"
                placeholder={proposed?.name}
                options={methods.map((x) => ({ value: x.id, label: x.name }))}
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="notify">
          {(field) => <NoticeField field={field} preview={preview} />}
        </form.AppField>
      </FieldGroup>
      <PolicyNote lines={kase.policy} />
    </ActionForm>
  )
}

/* ----------------------------------------------------------- pedir un cambio o devolución */

interface RequestValues {
  kind: CaseKind
  /** Cada línea del pedido que todavía puede volver, en su orden. */
  back: { variantId: string; checked: boolean; quantity: string }[]
  motive: CaseMotive | ""
  said: string
  /** «no»: no es de lo que no se cambia. */
  notChangeable: string
  takes: { key: number; variantId: string; quantity: string }[]
  way: CaseWay
  agency: string
  agencyCity: string
  wants: string
  pickupOn: string
  photo: File | null
}

/** Lo que falta para pedirlo, con el campo donde se dice. */
function missingOf(v: RequestValues): { path: string; message: string }[] {
  const missing: { path: string; message: string }[] = []
  if (!v.back.some((b) => b.checked)) missing.push({ path: "back", message: "Marca lo que vuelve" })
  if (!v.motive) missing.push({ path: "motive", message: "Elige por qué vuelve" })
  if (v.kind === "exchange" && !v.takes.some((t) => t.variantId))
    missing.push({ path: "takes", message: "Elige lo que se lleva" })
  return missing
}

const requestSchema = z.custom<RequestValues>().superRefine((v, ctx) => {
  for (const { path, message } of missingOf(v))
    ctx.addIssue({ code: "custom", path: [path], message })
})

/**
 * El campo de la pantalla para lo que el servidor señala por su nombre en el cuerpo: lo que vuelve y
 * lo que se lleva van solo con lo marcado, así que su número es el de lo marcado.
 */
function requestField(v: RequestValues, key: string): string | undefined {
  if (key === "returns") return "back"
  const row = /^(returns|takes)\.(\d+)\.(\w+)$/.exec(key)
  if (!row) return undefined
  const returns = row[1] === "returns"
  const rows = returns
    ? v.back.flatMap((b, i) => (b.checked ? [i] : []))
    : v.takes.flatMap((t, i) => (t.variantId ? [i] : []))
  const index = rows[Number(row[2])]
  if (index === undefined) return returns ? "back" : "takes"
  return `${returns ? "back" : "takes"}[${index}].${row[3]}`
}

/**
 * «Pedir un cambio o devolución» de un pedido entregado (el ⋯): qué vuelve y por qué, qué se lleva
 * y cómo vuelve. Mientras se elige, el servidor dice cómo queda con la política, sin guardar
 * (`…/returns/preview`). Al pedirlo queda el caso, enlazado al entregado, y sigue lo que toca:
 * aprobarlo o, si queda fuera, decidir la excepción.
 */
export function RequestCase({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const m = (cents: number) => money(cents, cur)
  const drawer = useInDrawer()
  const queryClient = useQueryClient()
  const today = storeToday(store.timeZone)
  const sellable = useQuery({
    queryKey: ["para-vender", store.id],
    queryFn: () => api<{ variants: SellableVariant[] }>(`/api/stores/${store.id}/orders/sellable`),
  })
  const variants = sellable.data?.variants ?? []
  const left = new Map(order.returnable.map((r) => [r.variantId, r.quantity]))
  // Una variante en dos líneas (a precios distintos) se elige junta; el servidor reparte lo que
  // vuelve entre sus líneas, de la más nueva a la más vieja.
  const returnable = joinLines(order.lines).filter((l) => left.has(l.variantId))
  const nextKey = useRef(1)
  const defaultValues: RequestValues = {
    kind: "exchange",
    back: returnable.map((l) => ({
      variantId: l.variantId,
      // Si es lo único que llevó, ya va marcado.
      checked: returnable.length === 1,
      quantity: String(left.get(l.variantId) ?? 1),
    })),
    motive: "",
    said: "",
    notChangeable: "no",
    takes: [{ key: 0, variantId: "", quantity: "1" }],
    way: order.deliveryType === "ParcelService" ? "agency" : "pickup",
    agency: order.deliveryType === "ParcelService" ? (order.agency ?? "") : "",
    agencyCity: "",
    wants: "",
    pickupOn: "",
    photo: null,
  }
  const form = useAppForm({
    defaultValues,
    validators: { onSubmit: requestSchema },
    onSubmit: async ({ value }) => {
      const body = requestBody({ ...value, motive: value.motive as CaseMotive })
      let kase = (
        await api<{ case: ReturnCase }>(`/api/stores/${store.id}/orders/${order.id}/returns`, {
          method: "POST",
          body,
        })
      ).case
      // El caso ya quedó: si la foto no sube, se dice y se sigue (pedirlo otra vez lo repetiría).
      if (value.photo)
        try {
          kase = await uploadCasePhoto(store.id, kase.id, "fault", value.photo)
        } catch {
          toast.error("La foto de la falla no se subió. Lo demás quedó anotado.")
        }
      queryClient.setQueryData(CASE_KEY(store.id, kase.id), kase)
      void refreshOrderViews(queryClient, store.id, [order.id])
      toast.success(value.kind === "exchange" ? "Cambio pedido." : "Devolución pedida.")
      const next = kase.toDo
      if (next?.kind === "approve" || next?.kind === "decide")
        drawer.go(next.kind, { case: kase.id })
      else drawer.done()
    },
  })
  const values = useStore(form.store, (s) => s.values)
  const surface = useFormSurface(form, {
    fieldMap: (key) => requestField(form.state.values, key),
  })
  const ready = missingOf(values).length === 0
  // Lo que dijo y desde dónde manda no cambian la evaluación: no van en la vista previa.
  const body = ready
    ? previewBody(requestBody({ ...values, motive: values.motive as CaseMotive }))
    : null
  const settled = useSettled(body, 300)
  const preview = useQuery({
    queryKey: ["vuelta-vista", store.id, order.id, settled.value],
    queryFn: async () =>
      (
        await api<{ preview: CasePreview }>(
          `/api/stores/${store.id}/orders/${order.id}/returns/preview`,
          { method: "POST", body: settled.value },
        )
      ).preview,
    enabled: ready && settled.settled,
    placeholderData: keepPreviousData,
  })
  const shown = ready ? preview.data : undefined
  const check = shown?.check ?? null
  // «Vino fallado» se pide por garantía: se dice qué se le da, no «cambio o devolución». Sin garantía
  // en ese producto, sigue el pedido de siempre (y la excepción con su motivo).
  const byWarranty = values.motive === "fault" && check?.outside?.code !== "no_warranty"
  const faultOffer = shown?.faultOffer
  // Si la tienda solo cambia lo fallado, la devolución ya no es de las opciones: queda el cambio.
  useEffect(() => {
    if (byWarranty && faultOffer === "exchange_only" && form.state.values.kind === "return")
      form.setFieldValue("kind", "exchange")
  }, [byWarranty, faultOffer, form])

  // Lo que la vista previa no pudo evaluar se dice en su campo, como al pedir; se va al corregirlo.
  const previewed = useRef(new Set<string>())
  const problems = ready ? shown?.problems : undefined
  const [loose, setLoose] = useState<string[]>([])
  useEffect(() => {
    const before = previewed.current
    if (before.size > 0) clearSubmitErrors(form, (name) => before.has(name))
    const mounted = form.fieldInfo as Record<string, { instance: unknown } | undefined>
    const inFields: Record<string, string> = {}
    const elsewhere: string[] = []
    for (const [serverKey, message] of Object.entries(problems ?? {})) {
      const name = requestField(form.state.values, serverKey) ?? serverKey
      if (mounted[name]?.instance) inFields[name] ??= message
      else elsewhere.push(message)
    }
    previewed.current = new Set(Object.keys(inFields))
    if (previewed.current.size > 0) addSubmitErrors(form, inFields)
    setLoose(elsewhere)
  }, [problems, form])

  const variantLabel = (v: SellableVariant) => sellableLabel(v, m(v.autoUnitCents))
  // Lo del mismo producto que vuelve va primero: otra talla u otro color.
  const backProducts = new Set(
    order.lines
      .filter((l) => values.back.some((b) => b.checked && b.variantId === l.variantId))
      .map((l) => l.productName),
  )
  const options = [
    ...variants.filter((v) => backProducts.has(v.productName)),
    ...variants.filter((v) => !backProducts.has(v.productName)),
  ].map((v) => ({ value: v.id, label: variantLabel(v) }))
  const chips = <T extends string>(
    name: "kind" | "motive" | "way" | "wants",
    legend: string,
    list: ReadonlyArray<{ value: T; label: string }>,
    clearable = false,
  ) => (
    <form.AppField name={name}>
      {(field) => (
        <field.Group legend={legend}>
          {(control) => (
            <RadioChips
              id={control.id}
              aria-label={legend}
              aria-describedby={control.describedBy}
              invalid={control.invalid}
              onBlur={control.onBlur}
              value={(field.state.value || null) as T | null}
              options={list}
              onChange={(next) => field.handleChange(next as never)}
              onClear={clearable ? () => field.handleChange("" as never) : undefined}
            />
          )}
        </field.Group>
      )}
    </form.AppField>
  )
  const previewError =
    ready && preview.isError
      ? preview.error instanceof ApiError
        ? preview.error.message
        : "Ahora no se pudo revisar con tu política."
      : null
  return (
    <ActionForm
      {...surface}
      isLoading={sellable.isPending && values.kind === "exchange"}
      title="Pedir un cambio o devolución"
      description={`Del pedido entregado ${order.number}: no se toca. Lo que se lleva va en un pedido nuevo, enlazado a este.`}
      submitLabel={
        byWarranty
          ? "Pedir por garantía"
          : values.kind === "exchange"
            ? "Pedir el cambio"
            : "Pedir la devolución"
      }
    >
      {sellable.isError ? (
        <ErrorState error={sellable.error} onRetry={() => void sellable.refetch()} />
      ) : null}
      <FieldGroup>
        <form.AppField name="back" mode="array">
          {(list) => (
            <list.Group legend="¿Qué vuelve?">
              {() =>
                returnable.map((line, i) => {
                  const most = left.get(line.variantId) ?? 1
                  return (
                    <div
                      key={line.variantId}
                      className="flex flex-col gap-2 rounded-xl border p-3 text-sm"
                    >
                      <div className="flex items-center gap-3">
                        <Photo
                          storeId={store.id}
                          photoId={line.photoId}
                          alt=""
                          className="size-10"
                        />
                        <form.AppField name={`back[${i}].checked`}>
                          {(field) => (
                            <field.CheckboxField
                              className="min-w-0 flex-1"
                              label={`${itemText({ ...line, quantity: most })} · ${line.gift ? "de regalo" : line.parts > 1 ? "a precios distintos: se devuelve lo último que se añadió primero" : `${m(line.unitCents)} c/u`}`}
                            />
                          )}
                        </form.AppField>
                      </div>
                      {list.state.value[i]?.checked && most > 1 ? (
                        <form.AppField name={`back[${i}].quantity`}>
                          {(field) => (
                            <field.TextField
                              className="max-w-32"
                              label="Cuántas vuelven"
                              inputMode="numeric"
                            />
                          )}
                        </form.AppField>
                      ) : null}
                    </div>
                  )
                })
              }
            </list.Group>
          )}
        </form.AppField>
        {chips("motive", "¿Por qué?", MOTIVE_OPTIONS)}
        {byWarranty
          ? chips("kind", "Por garantía, ¿qué le das?", faultKindOptions(faultOffer))
          : chips("kind", "¿Qué pide?", KIND_OPTIONS)}
        <form.AppField name="said">
          {(field) => (
            <field.TextareaField
              label="Lo que dijo (opcional)"
              rows={2}
              maxLength={500}
              placeholder="Por ejemplo: me quedó chica, ¿la puedo cambiar por una talla más?"
            />
          )}
        </form.AppField>
        {values.motive === "fault" ? (
          <form.AppField name="photo">
            {(field) => (
              <field.Control
                label="La foto de la falla (opcional)"
                description="La que te mandó. Queda con el cambio."
              >
                {(control) => (
                  <ImageFileField
                    control={control}
                    value={field.state.value}
                    onChange={field.handleChange}
                    alt="La foto de la falla"
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
        ) : values.motive ? (
          <form.AppField name="notChangeable">
            {(field) => (
              <field.SelectField
                label="¿Es de lo que no se cambia?"
                options={[{ value: "no", label: "No" }, ...NOT_EXCHANGED_OPTIONS]}
              />
            )}
          </form.AppField>
        ) : null}
        {values.kind === "exchange" ? (
          <form.AppField name="takes" mode="array">
            {(list) => (
              <list.Group legend="¿Qué se lleva?">
                {() => (
                  <div className="flex flex-col gap-3">
                    {list.state.value.map((take, i) => {
                      const v = variants.find((x) => x.id === take.variantId)
                      const many = list.state.value.length > 1
                      return (
                        <div key={take.key} className="flex flex-col gap-3 rounded-xl border p-3">
                          <div className="flex items-start gap-2">
                            <form.AppField name={`takes[${i}].variantId`}>
                              {(field) => (
                                <field.SelectField
                                  className="min-w-0 flex-1"
                                  label={many ? `Se lleva ${i + 1}` : "Se lleva"}
                                  placeholder={
                                    sellable.isPending
                                      ? "Cargando el catálogo…"
                                      : "Elige la talla o el producto"
                                  }
                                  options={options}
                                />
                              )}
                            </form.AppField>
                            {many ? (
                              <Button
                                variant="ghost"
                                size="icon"
                                type="button"
                                className="mt-6 touch:size-11"
                                aria-label={`Quitar lo que se lleva ${i + 1}`}
                                onClick={() => list.removeValue(i)}
                              >
                                <Trash2 aria-hidden />
                              </Button>
                            ) : null}
                          </div>
                          {v ? (
                            <div className="grid gap-3 sm:grid-cols-[6rem_minmax(0,1fr)]">
                              <form.AppField name={`takes[${i}].quantity`}>
                                {(field) => (
                                  <field.TextField label="Cantidad" inputMode="numeric" />
                                )}
                              </form.AppField>
                              <p className="self-end pb-2 text-sm text-muted-foreground">
                                {v.stock === 0
                                  ? `${v.sellsWithoutStock ? `Sin stock, ${stockWord(v)}` : "Agotada"}: Sofi ofrece lo que dice tu política.`
                                  : `De ${v.variantName === "Única" ? "este producto" : `la ${v.variantName}`} quedan ${v.stock}.`}
                              </p>
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                    <Button
                      variant="outline"
                      type="button"
                      className="self-start touch:min-h-11"
                      onClick={() =>
                        list.pushValue({ key: nextKey.current++, variantId: "", quantity: "1" })
                      }
                    >
                      <Plus aria-hidden />
                      Agregar otro producto
                    </Button>
                  </div>
                )}
              </list.Group>
            )}
          </form.AppField>
        ) : null}
        {chips("way", "¿Cómo vuelve?", WAY_OPTIONS)}
        {values.way === "agency" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <form.AppField name="agency">
              {(field) => (
                <field.TextField
                  label="Empresa de envíos"
                  maxLength={60}
                  placeholder="Shalom, Olva…"
                />
              )}
            </form.AppField>
            <form.AppField name="agencyCity">
              {(field) => <field.TextField label="Desde dónde" maxLength={80} />}
            </form.AppField>
          </div>
        ) : null}
        {values.way === "pickup" ? (
          <form.AppField name="pickupOn">
            {() => <DayField today={today} legend="Día del recojo (opcional)" />}
          </form.AppField>
        ) : null}
        {check?.moneyChoice || values.wants
          ? chips("wants", "¿Cómo recupera lo que pagó?", WANTS_OPTIONS, true)
          : null}
      </FieldGroup>
      <section
        aria-live="polite"
        aria-label="Cómo queda con tu política"
        className="flex flex-col gap-2 rounded-xl bg-surface-muted px-4 py-3 text-sm"
      >
        {!ready ? (
          <p className="text-muted-foreground">
            Marca lo que vuelve, por qué y, si es un cambio, lo que se lleva: aquí ves cómo queda
            con tu política.
          </p>
        ) : previewError ? (
          <p className="text-warning">{previewError}</p>
        ) : !shown || !settled.settled ? (
          <p className="text-muted-foreground">Revisando con tu política…</p>
        ) : (
          <>
            {check ? (
              <span className="flex flex-wrap items-center gap-2">
                <Badge variant={check.inside ? "success" : "outline"}>
                  {check.fault && check.inside
                    ? "Dentro de la garantía"
                    : check.inside
                      ? "Dentro de tu política"
                      : check.outside?.code === "past_deadline" && check.fault
                        ? "Fuera de la garantía"
                        : "Fuera de tu política"}
                </Badge>
                {check.outside ? <span>{check.outside.text}</span> : null}
              </span>
            ) : null}
            {check?.fault && check.inside ? (
              <p>
                {[...backProducts].join(", ")} · garantía de {warrantyWords(check.limitDays)}, va en
                el día {check.days}.
              </p>
            ) : null}
            {shown.card ? <p>{shown.card}</p> : null}
            {loose.length ? <p className="text-warning">{loose.join(" ")}</p> : null}
            {check ? (
              <p className="text-muted-foreground">
                {check.inside
                  ? "Al pedirlo, lo apruebas en el siguiente paso, con el día del recojo."
                  : "Para hacerlo, decides la excepción con su motivo en el siguiente paso."}
              </p>
            ) : null}
          </>
        )}
      </section>
      {shown?.policy.length ? <PolicyNote lines={shown.policy} /> : null}
    </ActionForm>
  )
}

/* ------------------------------------------------------------------------- lo que sigue */

/** Los pasos del caso que da una persona (o Sofi al aprobar): tras ellos queda su aviso. */
const PERSON_STEPS = new Set([
  "requested",
  "approved",
  "rejected",
  "received",
  "reviewed",
  "money_refunded",
  "refund_requested",
  "refund_rejected",
  "refund_in_doubt",
])

/**
 * El caso abierto o el último del pedido, para decir lo que sigue sin abrirlo: «Kevin lo recoge el
 * dom 29 nov…». Sin caso, nada.
 */
export function useFollowCase(order: Pick<OrderDetail, "cases"> | undefined) {
  const caseId = order?.cases[0]?.id
  return useCase(caseId ?? "", { enabled: Boolean(caseId) }).data
}

/** Lo que sigue con el caso del pedido, en el cajón sin nada que hacer. */
export function CaseFollowOf({ caseId, order }: { caseId: string; order: OrderDetail }) {
  const detail = useCase(caseId)
  if (detail.isError)
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  if (!detail.data) return <LoadingState message="Cargando el cambio o la devolución…" />
  return <CaseFollow kase={detail.data} order={order} />
}

/**
 * Lo que sigue con el caso cuando no le toca nada a quien lo mira (y al terminar de aprobar, decidir
 * o devolver): qué pasa ahora y quién lo mueve, lo que ya se hizo con quién y cuándo, el dinero
 * devuelto y por qué medio, si quedó el aviso de Sofi (sin enviar) o no, y sus fotos.
 */
export function CaseFollow({ kase, order }: { kase: ReturnCase; order: OrderDetail }) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, store.currency)
  const n = firstName(kase.customer.name)
  const at = (iso: string) => stamp(iso, store.timeZone)
  // El dinero devuelto vive en el pedido del cambio o de la devolución.
  const exchange = useOrder(kase.exchange?.id ?? "", { enabled: Boolean(kase.exchange) }).data
  const now = kase.path.find((p) => p.status === "current")
  const refunds = exchange?.refunds ?? []
  // Lo devuelto ya dice quién y cuándo: el paso del dinero no se repite.
  const last = kase.path.findLast((p) => p.done && !(p.step === "final" && refunds.length > 0))
  // El aviso del último paso que dio una persona (aprobar, decidir, recibir, revisar, devolver): va
  // después de ese paso en la historia del entregado; lo que gestorIA anota sola después (el cierre,
  // el saldo, el pedido armado) no cuenta.
  const steps = order.id === kase.order.id ? order.events : []
  const lastStep = steps.findLastIndex(
    (e) =>
      e.action === "return_case" &&
      (e.detail as { caseId?: string }).caseId === kase.id &&
      PERSON_STEPS.has(String((e.detail as { step?: string }).step)),
  )
  const notice =
    lastStep >= 0
      ? steps
          .slice(lastStep + 1)
          .find(
            (e) => e.action === "notice" && (e.detail as { kind?: string }).kind === "return_case",
          )
      : undefined
  return (
    <section aria-label="Lo que sigue" className="flex flex-col gap-4">
      <h3 className="font-heading text-base font-semibold">
        {kase.state === "closed"
          ? `${kase.kind === "exchange" ? "El cambio" : "La devolución"} terminó`
          : kase.state === "rejected"
            ? "No se hizo"
            : "Lo que sigue"}
      </h3>
      <DetailList columns={1} className="rounded-xl border p-3">
        {now?.next ? (
          <DetailField label={`Ahora · ${now.label}`}>
            {now.next.name} · {now.next.when}
          </DetailField>
        ) : null}
        {last?.done ? (
          <DetailField label={last.label}>
            {[last.done.name, at(last.done.at), last.done.text].filter(Boolean).join(" · ")}
          </DetailField>
        ) : null}
        {refunds.map((r) => (
          <DetailField key={r.id} label={r.status === "in_progress" ? "Devolviendo" : "Devuelto"}>
            {[
              `${m(r.amountCents)} por ${r.methodName}`,
              r.createdByName,
              r.status === "done" ? at(r.createdAt) : "la pasarela todavía no responde",
            ]
              .filter(Boolean)
              .join(" · ")}
          </DetailField>
        ))}
        {kase.credit ? (
          <DetailField label="A su favor">
            {m(kase.credit.cents)} para su próxima compra
          </DetailField>
        ) : null}
        {kase.refund ? (
          <DetailField label="El dinero">{refundText(kase.refund, m)}</DetailField>
        ) : null}
        <DetailField label={`Aviso a ${n}`}>
          {notice
            ? `«${String((notice.detail as { text?: string }).text ?? "")}» · sin enviar: WhatsApp todavía no está conectado`
            : `No se le avisó a ${n}.`}
        </DetailField>
      </DetailList>
      <CaseImages kase={kase} recojo />
      <PolicyNote lines={kase.policy} />
    </section>
  )
}
