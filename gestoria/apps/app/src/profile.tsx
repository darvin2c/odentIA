import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
  FieldGroup,
  Popover,
  PopoverContent,
  PopoverTrigger,
  toast,
} from "@shared/ui"
import {
  AgentMark,
  DetailField,
  DetailList,
  SubmitButton,
  submitErrorMessage,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import {
  ArrowRight,
  ChevronDown,
  History,
  Lock,
  Pencil,
  UserRoundCheck,
  UserRoundX,
} from "lucide-react"
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { z } from "zod"
import { api } from "./lib/api"
import { CUSTOMER_KEY, type CustomerDetail } from "./lib/customers"
import {
  type BriefLine,
  birthdayParts,
  birthdayProblem,
  birthdayValue,
  type CampaignItem,
  type ConsentNote,
  type CustomerCampaigns,
  type CustomerFactKey,
  type CustomerProfile,
  campaignsSplit,
  channelsWhere,
  consentBadge,
  consentNoteText,
  consentOrigin,
  currentState,
  deadlineText,
  FACT_COLUMNS,
  factOrigin,
  MONTHS,
  PROFILE_CHANNELS,
  type ProfileFact,
  resultBadge,
  sentence,
  shortDate,
  stepText,
  weekText,
} from "./lib/profile"
import { useStoreContext } from "./stores"

/**
 * El perfil de la clienta en su ficha (ADR 0240): «Lo que Argos sabe de ella», cada dato con su
 * fuente y su historial, y «Cuándo se le puede escribir». Argos lo anota solo; lo que corrige una
 * persona queda suyo y Argos no lo vuelve a pisar. La ficha la ve solo quien atiende
 * (`sales.handle`), que es quien puede «Corregir»: soporte no la ve. `canCorrect` queda por si un
 * día la ve alguien con otro permiso.
 */

/** «Lo hizo Argos»: la marca del agente junto a lo que anotó. */
export function FromArgos({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn("flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground", className)}
    >
      <AgentMark size="sm" className="shrink-0" />
      <span className="min-w-0 break-words pt-0.5">{children}</span>
    </span>
  )
}

/**
 * Dónde se dibuja la ficha: en su página, cada apartado es una tarjeta; al lado del chat (la
 * Bandeja), un apartado plegable sin marco, para que la ficha entera quepa en una columna angosta.
 */
export type ProfileLayout = "page" | "panel"
const ProfileLayoutContext = createContext<ProfileLayout>("page")
export const ProfileLayoutProvider = ProfileLayoutContext.Provider
export function useProfileLayout(): ProfileLayout {
  return useContext(ProfileLayoutContext)
}

/**
 * Una tarjeta de la ficha (la tarjeta de página común: `elevated rounded-xl border bg-card`), con su
 * título, la frase que la explica si hace falta y su acción. Al lado del chat es un apartado que se
 * abre con su título (`defaultOpen` lo deja abierto) y su acción va dentro, arriba.
 */
export function ProfileCard({
  title,
  subtitle,
  action,
  className,
  defaultOpen = false,
  children,
}: {
  title: string
  subtitle?: string
  action?: ReactNode
  className?: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const id = useId()
  const layout = useProfileLayout()
  if (layout === "panel")
    return (
      <Collapsible
        defaultOpen={defaultOpen}
        render={<section aria-labelledby={id} />}
        className={cn("flex min-w-0 flex-col border-t", className)}
      >
        <h3 id={id} className="m-0">
          <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 rounded-md text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 sm:min-h-9">
            <span className="min-w-0 flex-1">{title}</span>
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
            />
          </CollapsibleTrigger>
        </h3>
        <CollapsibleContent className="flex min-w-0 flex-col gap-3 pb-3 text-sm">
          {subtitle || action ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {subtitle ? (
                <p className="min-w-0 flex-1 text-xs text-muted-foreground">{subtitle}</p>
              ) : null}
              {action}
            </div>
          ) : null}
          {children}
        </CollapsibleContent>
      </Collapsible>
    )
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "elevated flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5",
        className,
      )}
    >
      <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={id} className="text-base font-semibold">
            {title}
          </h2>
          {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** Guardar un dato corregido: la respuesta trae el perfil entero, y la ficha lo toma. */
function useCorrectFact(customer: CustomerDetail) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { key: CustomerFactKey; value: string }) =>
      api<{ profile: CustomerProfile }>(
        `/api/stores/${store.id}/customers/${customer.id}/details`,
        {
          method: "POST",
          body,
        },
      ),
    onSuccess: ({ profile }) => {
      queryClient.setQueriesData<CustomerDetail>({ queryKey: CUSTOMER_KEY(store.id) }, (old) =>
        old && old.id === customer.id ? { ...old, profile } : old,
      )
      toast.success("Guardado. Argos no lo vuelve a cambiar.")
    },
  })
}

/* ------------------------------------------------------------ lo que Argos sabe */

export function ArgosKnows({
  customer,
  profile,
}: {
  customer: CustomerDetail
  profile: CustomerProfile
}) {
  return (
    <ProfileCard
      title="Lo que Argos sabe de ella"
      subtitle="Lo anota solo, de sus chats y sus pedidos. Si corriges algo, queda tuyo."
      className="@container"
    >
      <div className="grid gap-x-8 @xl:grid-cols-2">
        {FACT_COLUMNS.map((column, index) => (
          <div
            key={column[0]?.key}
            className={cn("flex min-w-0 flex-col", index > 0 && "border-t @xl:border-t-0")}
          >
            {column.map((row) => (
              <FactRow
                key={row.key}
                customer={customer}
                factKey={row.key}
                label={row.label ?? profile.measureLabel}
                fact={profile.facts[row.key]}
                empty={row.empty}
                canCorrect={profile.canCorrect}
              />
            ))}
          </div>
        ))}
      </div>
    </ProfileCard>
  )
}

function FactRow({
  customer,
  factKey,
  label,
  fact,
  empty,
  canCorrect,
}: {
  customer: CustomerDetail
  factKey: CustomerFactKey
  label: string
  fact: ProfileFact | undefined
  empty: string
  canCorrect: boolean
}) {
  const { store } = useStoreContext()
  const [editing, setEditing] = useState(false)
  const correctButton = useRef<HTMLButtonElement>(null)
  const pick = useCorrectFact(customer)
  // Al cerrar «Corregir» (guardado, «Cancelar» o Esc) el foco vuelve a su botón.
  const returnFocus = useRef(false)
  useEffect(() => {
    if (!editing && returnFocus.current) {
      returnFocus.current = false
      correctButton.current?.focus()
    }
  }, [editing])
  const close = () => {
    returnFocus.current = true
    setEditing(false)
  }
  const origin = fact ? factOrigin(fact, store.timeZone) : null
  const lower = label.toLowerCase()

  return (
    <div className="flex min-w-0 flex-col gap-1.5 border-t py-3 first:border-t-0">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {fact && fact.alternatives.length > 0 ? (
          <Badge variant="warning">Por confirmar</Badge>
        ) : null}
        {origin?.byStore ? (
          <Badge variant="secondary" className="gap-1">
            <Lock className="size-3" aria-hidden />
            Lo puso la tienda
          </Badge>
        ) : null}
        <span className="ml-auto flex items-center gap-0.5">
          {fact && fact.history.length > 0 ? (
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="max-md:size-11"
                    aria-label={`Historial de ${lower}`}
                  />
                }
              >
                <History aria-hidden />
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] gap-2">
                <p className="text-sm font-semibold">{label}: historial</p>
                <ol className="flex flex-col gap-2">
                  {fact.history.map((step) => (
                    <li
                      key={`${step.at}-${step.value}`}
                      className="flex flex-col border-t pt-2 text-sm first:border-t-0 first:pt-0"
                    >
                      <span className="font-medium break-words">{step.value}</span>
                      <span className="text-xs break-words text-muted-foreground">
                        {stepText(step, store.timeZone)}
                      </span>
                    </li>
                  ))}
                </ol>
              </PopoverContent>
            </Popover>
          ) : null}
          {canCorrect && !editing ? (
            <Button
              ref={correctButton}
              variant="ghost"
              size="xs"
              className="max-md:min-h-11"
              aria-label={`Corregir ${lower}`}
              onClick={() => setEditing(true)}
            >
              <Pencil aria-hidden />
              Corregir
            </Button>
          ) : null}
        </span>
      </div>
      {editing ? (
        <FactEditor
          customer={customer}
          factKey={factKey}
          label={label}
          fact={fact}
          onClose={close}
        />
      ) : fact ? (
        <>
          <span className="font-medium break-words">{fact.value}</span>
          {origin?.byStore ? (
            <span className="text-xs text-muted-foreground">{origin.text}</span>
          ) : origin ? (
            <FromArgos>{origin.text}</FromArgos>
          ) : null}
          {fact.alternatives.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Usa {fact.value} mientras tanto. ¿Cuál es?
              {canCorrect
                ? fact.alternatives.map((option) => (
                    <SubmitButton
                      key={option.raw}
                      size="xs"
                      variant="outline"
                      className="max-md:min-h-11"
                      pending={pick.isPending && pick.variables?.value === option.raw}
                      disabled={pick.isPending}
                      onClick={() =>
                        pick.mutate(
                          { key: factKey, value: option.raw },
                          // Los botones se van con la duda: el foco queda en «Corregir».
                          { onSuccess: () => correctButton.current?.focus() },
                        )
                      }
                    >
                      {option.value}
                    </SubmitButton>
                  ))
                : fact.alternatives.map((option) => option.value).join(" · ")}
            </span>
          ) : null}
          {pick.isError ? (
            <p role="alert" className="text-xs text-danger">
              {submitErrorMessage(pick.error)}
            </p>
          ) : null}
        </>
      ) : (
        <span className="text-sm text-muted-foreground">{empty}</span>
      )}
    </div>
  )
}

/**
 * «Corregir» en línea: el campo con su error, Guardar y Cancelar. Esc cancela. Cumpleaños es día
 * y mes, sin año (`--MM-DD`); el canal, uno de los chats.
 */
function FactEditor({
  customer,
  factKey,
  label,
  fact,
  onClose,
}: {
  customer: CustomerDetail
  factKey: CustomerFactKey
  label: string
  fact: ProfileFact | undefined
  onClose: () => void
}) {
  const save = useCorrectFact(customer)
  const root = useRef<HTMLFormElement>(null)
  const raw = fact?.raw ?? ""
  const birthday = birthdayParts(raw)
  const form = useAppForm({
    defaultValues: { value: raw, day: birthday.day, month: birthday.month },
    validators: {
      onSubmit: z
        .object({ value: z.string(), day: z.string(), month: z.string() })
        .superRefine((value, ctx) => {
          if (factKey === "birthday") {
            const problem = birthdayProblem(value.day, value.month)
            if (problem)
              ctx.addIssue({
                code: "custom",
                message: problem,
                path: [value.day ? "month" : "day"],
              })
          } else if (!value.value.trim())
            ctx.addIssue({
              code: "custom",
              message: factKey === "channel" ? "Elige el canal." : "Escribe cómo es.",
              path: ["value"],
            })
        }),
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        key: factKey,
        value: factKey === "birthday" ? birthdayValue(value.day, value.month) : value.value.trim(),
      })
      onClose()
    },
  })
  // Lo que el servidor diga del valor, en el campo que se ve.
  const onSubmit = useFormSubmit(form, {
    fieldMap: factKey === "birthday" ? { value: "day" } : undefined,
  })
  const formError = useFormSubmitError(form)
  // Al abrir, el foco va al campo.
  useEffect(() => {
    const scope = root.current
    const control =
      scope?.querySelector<HTMLElement>("[role='combobox']") ??
      scope?.querySelector<HTMLElement>("input:not([type='hidden']):not([aria-hidden='true'])")
    control?.focus()
  }, [])
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    // Esc de una lista abierta (en su propia capa) la cierra a ella, no a «Corregir».
    if (event.key !== "Escape" || !event.currentTarget.contains(event.target as Node)) return
    event.preventDefault()
    onClose()
  }

  return (
    <form
      ref={root}
      noValidate
      onSubmit={onSubmit}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-2"
    >
      <FieldGroup className="gap-3">
        {factKey === "birthday" ? (
          <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
            <form.AppField name="day">
              {(field) => (
                <field.SelectField
                  label="Día"
                  placeholder="Día"
                  options={Array.from({ length: 31 }, (_, i) => ({
                    value: String(i + 1),
                    label: String(i + 1),
                  }))}
                />
              )}
            </form.AppField>
            <form.AppField name="month">
              {(field) => (
                <field.SelectField
                  label="Mes"
                  placeholder="Mes"
                  options={MONTHS.map((name, i) => ({ value: String(i + 1), label: name }))}
                />
              )}
            </form.AppField>
          </div>
        ) : factKey === "channel" ? (
          <form.AppField name="value">
            {(field) => (
              <field.SelectField
                label={label}
                hideLabel
                placeholder="Elige el canal"
                options={Object.entries(PROFILE_CHANNELS).map(([value, name]) => ({
                  value,
                  label: name,
                }))}
              />
            )}
          </form.AppField>
        ) : (
          <form.AppField name="value">
            {(field) => (
              <field.TextField
                label={label}
                hideLabel
                maxLength={120}
                placeholder={factKey === "instagram" ? "@usuario" : undefined}
              />
            )}
          </form.AppField>
        )}
      </FieldGroup>
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton type="submit" size="sm" pending={save.isPending}>
          Guardar
        </SubmitButton>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Cancelar
        </Button>
      </div>
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
    </form>
  )
}

/* ------------------------------------------------------ cuándo se le puede escribir */

export function WhenToWrite({
  profile,
  campaigns,
}: {
  profile: CustomerProfile
  campaigns?: CustomerCampaigns | null
}) {
  const { store } = useStoreContext()
  const badge = consentBadge(profile.consent.state)
  const origin = consentOrigin(profile.consent, store.timeZone)
  return (
    <ProfileCard title="Cuándo se le puede escribir">
      <DetailList columns={1}>
        <DetailField label="Promociones">
          <span className="flex flex-col items-start gap-1">
            <Badge variant={badge.variant}>{badge.label}</Badge>
            {origin ? (
              <span className="text-xs break-words text-muted-foreground">{origin}</span>
            ) : null}
          </span>
        </DetailField>
        <DetailField label="Por dónde">{channelsWhere(profile.channels)}</DetailField>
        {campaigns ? (
          <DetailField label="Esta semana">{weekText(campaigns.week)}</DetailField>
        ) : null}
      </DetailList>
    </ProfileCard>
  )
}

/* ------------------------------------------------------------------- sus campañas */

/**
 * El encargo de Argos a Sofi: la campaña, para quién, por qué salió, qué ofrecer, el plazo y lo que
 * no debe hacer. Lo que el servidor no manda no se dibuja.
 */
export function AssignmentCard({
  title,
  customerName,
  reason,
  offer,
  deadlineAt,
  dont,
  state,
  className,
}: {
  title: string
  customerName: string | null
  reason: string
  offer: string
  deadlineAt?: string | null
  dont?: string[]
  state?: ReactNode
  className?: string
}) {
  const { store } = useStoreContext()
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border border-agent-border bg-agent-soft/50 p-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        <AgentMark size="sm" />
        Argos
        <ArrowRight className="size-3.5" aria-label="le encarga a" />
        <span className="rounded-full bg-primary-soft px-2 py-0.5 text-primary-soft-foreground">
          Sofi
        </span>
        {state ? <span className="ml-auto max-w-full">{state}</span> : null}
      </div>
      <p className="text-[15px] leading-snug font-semibold break-words">
        Campaña «{title}»{customerName ? ` para ${customerName}` : ""}
      </p>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[8.5rem_minmax(0,1fr)]">
        <dt className="text-muted-foreground">Por qué salió</dt>
        <dd className="break-words">{sentence(reason)}</dd>
        {offer ? (
          <>
            <dt className="text-muted-foreground">Qué ofrecer</dt>
            <dd className="break-words">{sentence(offer)}</dd>
          </>
        ) : null}
        {deadlineAt ? (
          <>
            <dt className="text-muted-foreground">Plazo</dt>
            <dd>{deadlineText(deadlineAt, store.timeZone)}</dd>
          </>
        ) : null}
        {dont && dont.length > 0 ? (
          <>
            <dt className="text-muted-foreground">Lo que no debe hacer</dt>
            <dd>
              <ul className="flex list-disc flex-col gap-0.5 pl-4">
                {dont.map((rule) => (
                  <li key={rule} className="break-words">
                    {sentence(rule)}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
      </dl>
      <p className="text-xs text-muted-foreground">
        Desde aquí Sofi escribe, conversa y vende como siempre: una sola oferta con plazo, el
        carrito y «Pagar ahora».
      </p>
    </div>
  )
}

/** Una insignia que puede ser larga («Escrito: sale cuando se conecte WhatsApp»): no se corta. */
function StateBadge({ label, variant }: ReturnType<typeof currentState>) {
  return (
    <Badge variant={variant} className="h-auto max-w-full text-left whitespace-normal">
      {label}
    </Badge>
  )
}

/**
 * «Sus campañas» en la ficha: el encargo abierto como tarjeta y las ya escritas con cómo terminaron.
 * Quien atiende las ve con su motivo; el sí lo da quien decide.
 */
export function CustomerCampaignsCard({
  customerName,
  campaigns,
}: {
  customerName: string
  campaigns: CustomerCampaigns
}) {
  const { store } = useStoreContext()
  const canDecide = store.permissions.includes("argos.decide")
  const { current, done } = campaignsSplit(campaigns.items)
  return (
    <ProfileCard
      title="Sus campañas"
      subtitle="Argos decide la campaña y se la encarga a Sofi. Sofi le escribe, conversa y vende."
    >
      {current.map((item) => (
        <AssignmentCard
          key={item.briefId}
          title={item.title}
          customerName={customerName}
          reason={item.reason}
          offer={item.offer}
          deadlineAt={item.deadlineAt}
          dont={item.dont}
          state={<StateBadge {...currentState(item, canDecide)} />}
        />
      ))}
      {current.length === 0 ? (
        <p className="text-sm text-muted-foreground">{noneText(campaigns.none)}</p>
      ) : null}
      {done.length > 0 ? (
        <ol className="flex flex-col divide-y" aria-label="Las campañas que ya tuvo">
          {done.map((item) => (
            <li key={item.briefId} className="py-3 first:pt-0 last:pb-0">
              <CampaignDone item={item} />
            </li>
          ))}
        </ol>
      ) : null}
    </ProfileCard>
  )
}

/** «Esta semana no le toca ninguna: ya recibió su mensaje de la semana.» */
function noneText(why: string | null | undefined): string {
  const text = why?.trim().replace(/\.$/, "")
  if (!text) return "Esta semana no le toca ninguna."
  return `Esta semana no le toca ninguna: ${text.charAt(0).toLowerCase()}${text.slice(1)}.`
}

/** Una campaña ya escrita: cuál, cuándo, por qué salió y cómo terminó. */
function CampaignDone({ item }: { item: CampaignItem }) {
  const { store } = useStoreContext()
  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-sm">
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-medium break-words">«{item.title}»</span>
        <span className="text-xs text-muted-foreground">{shortDate(item.at, store.timeZone)}</span>
        <span className="ml-auto max-w-full">
          <StateBadge {...resultBadge(item, store.currency)} />
        </span>
      </span>
      <span className="break-words text-muted-foreground">Por qué: {sentence(item.reason)}</span>
      {item.orderNumber ? (
        <span className="text-xs text-muted-foreground">
          Pedido {item.orderNumber} · Venta de la campaña «{item.title}»
        </span>
      ) : null}
    </div>
  )
}

/* ------------------------------------------------------------ el encargo en el chat */

/**
 * Arriba del hilo: por qué Sofi le escribe, con el encargo a la mano («Ver el encargo»). Lo ve todo
 * el equipo que atiende.
 */
export function BriefBar({
  brief,
  customerName,
}: {
  brief: BriefLine
  customerName: string | null
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-agent-border bg-agent-soft/40 px-3 py-2 text-sm">
      <AgentMark size="sm" />
      <span className="min-w-0 flex-1 break-words">
        Sofi le escribe por la campaña <strong>«{brief.title}»</strong> · porque {brief.reason}
      </span>
      <Popover>
        <PopoverTrigger render={<Button variant="ghost" size="xs" />}>
          Ver el encargo
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(30rem,calc(100vw-2rem))] p-0">
          <AssignmentCard
            title={brief.title}
            customerName={customerName}
            reason={brief.reason}
            offer={brief.offer}
            deadlineAt={brief.deadlineAt}
            dont={brief.dont}
            className="border-0"
          />
        </PopoverContent>
      </Popover>
    </div>
  )
}

/* ------------------------------------------------------------- la nota en el chat */

/** En el hilo: Sofi anotó el permiso o la baja en su ficha. */
export function ConsentNoteLine({ note }: { note: ConsentNote }) {
  const { store } = useStoreContext()
  const Icon = note.state === "yes" ? UserRoundCheck : UserRoundX
  return (
    <p
      className={cn(
        "flex max-w-[92%] items-center gap-2 self-center rounded-2xl px-3 py-1.5 text-center text-xs font-medium",
        note.state === "yes"
          ? "bg-success-soft text-success"
          : note.state === "unsubscribed"
            ? "bg-danger-soft text-destructive"
            : "bg-surface-muted text-muted-foreground",
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span>{consentNoteText(note, store.timeZone)}</span>
    </p>
  )
}
