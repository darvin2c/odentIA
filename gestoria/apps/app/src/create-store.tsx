import {
  Button,
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  cn,
  Input,
} from "@shared/ui"
import {
  clearSubmitErrors,
  ErrorState,
  LoadingState,
  normalizeSearchText,
  SubmitButton,
  setSubmitErrors,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
  WizardSteps,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Check, CircleAlert, CircleCheck, XCircle } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { AccountChrome, useAdminAccess } from "./account-chrome"
import { authClient, forgetToken } from "./lib/account"
import { ApiError, api, type Me, type MyStore } from "./lib/api"
import { LINK_DOMAIN, type LinkCheck, linkFromText, linkShapeProblem } from "./lib/brand"
import {
  buildCountryOptions,
  buildCurrencyOptions,
  clearStoreDraft,
  currencyForCountry,
  currencyWord,
  DEFAULT_COUNTRY,
  DEFAULT_CURRENCY,
  type NamedOption,
  readStoreDraft,
  rememberLastStore,
  saveStoreDraft,
  splitFullName,
  suggestedLinkFromStoreName,
} from "./lib/create-store"
import { useMe } from "./stores"

/**
 * «Crea tu tienda» (lienzo «gestorIA · Crear tu tienda», tableros 01–07):
 * - Página completa sin el menú de la app, con la misma cabecera de odentIA y «‹ Elige tu tienda»
 *   para volver cuando ya tiene tiendas, invitaciones o es del equipo.
 * - Tres pasos cortos: Tienda · Dirección · País. Si la cuenta no tiene nombre
 *   (p. ej. entró con Google), pide «Tu nombre» y «Tus apellidos» en el paso 1.
 * - La tienda se crea recién en el paso 3, junto con su dirección web; lo escrito se guarda en
 *   este navegador por cuenta (`userId`) para retomarlo si cierra a medias.
 */

const WIZARD_STEPS = [
  { id: "name", label: "Tienda" },
  { id: "link", label: "Dirección" },
  { id: "place", label: "País" },
] as const
/**
 * De qué trata cada paso, en el subtítulo. Las etiquetas de la barra van de una palabra, como en
 * el alta de odentIA («Clínica», «Datos», «Sede»): más largas se cortan a 390 px.
 */
const STEP_LABELS = ["el nombre de tu tienda", "su dirección web", "país y moneda"] as const
type StepIndex = 0 | 1 | 2

/** Lo escrito en el asistente (los pasos comparten un solo formulario). */
interface WizardValues {
  firstName: string
  lastName: string
  name: string
  link: string
  country: string
  currency: string
}
type WizardField = keyof WizardValues

/** Espera a que la persona deje de escribir antes de comprobar la dirección en el servidor. */
function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms)
    return () => window.clearTimeout(timer)
  }, [value, ms])
  return settled
}

export function NewStorePage() {
  const me = useMe()
  const admin = useAdminAccess()
  if (me.isPending)
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-4">
        <LoadingState kind="indeterminate" message="Cargando…" className="w-full max-w-sm" />
      </div>
    )
  if (me.isError)
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-4">
        <div className="w-full max-w-md">
          <ErrorState
            error={me.error instanceof Error ? me.error : "No se pudo cargar"}
            onRetry={() => void me.refetch()}
          />
        </div>
      </div>
    )
  const canGoBack =
    me.data.stores.length > 0 || me.data.invitations.length > 0 || admin.data?.staff === true
  return (
    <AccountChrome me={me.data} backToStores={canGoBack}>
      <NewStoreWizard me={me.data} />
    </AccountChrome>
  )
}

export function NewStoreWizard({ me }: { me: Me }) {
  const userId = me.person.userId
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const live = authClient.useSession().data?.user
  const id = useId()

  // Solo si la cuenta no trae nombre (p. ej. entró con Google sin nombre): va en el paso 1.
  const hasName = Boolean(
    (live?.firstName?.trim() && live?.lastName?.trim()) || me.person.name.trim(),
  )
  const needsPersonName = !hasName

  const initialDraft = useMemo(() => readStoreDraft(userId), [userId])
  const initialSplit = splitFullName(live?.name ?? me.person.name ?? "")

  const [resumed, setResumed] = useState<boolean>(initialDraft !== null)
  const [step, setStep] = useState<StepIndex>(initialDraft?.step ?? 0)
  const [visited, setVisited] = useState<number[]>(() => {
    const start = initialDraft?.step ?? 0
    return Array.from({ length: start + 1 }, (_, i) => i)
  })
  const [linkEdited, setLinkEdited] = useState(initialDraft?.linkEdited ?? false)
  const [currencyEdited, setCurrencyEdited] = useState(initialDraft?.currencyEdited ?? false)
  const [stepError, setStepError] = useState<string | null>(null)
  const [takenWhileFinishing, setTakenWhileFinishing] = useState<string | null>(null)
  // Un rechazo que es de un campo de otro paso: se dice en su campo cuando el paso ya está a la vista.
  const [pendingField, setPendingField] = useState<{ name: WizardField; message: string } | null>(
    null,
  )
  const [announcement, setAnnouncement] = useState("")
  const knownTaken = useRef(new Set<string>())
  const stepChanged = useRef(false)
  const creating = useRef(false)

  const countries = useMemo(() => buildCountryOptions(), [])
  const currencies = useMemo(() => buildCurrencyOptions(), [])

  const defaults = (): WizardValues => ({
    firstName: initialDraft?.firstName || live?.firstName || initialSplit.firstName,
    lastName: initialDraft?.lastName || live?.lastName || initialSplit.lastName,
    name: initialDraft?.name ?? "",
    link: initialDraft?.link ?? "",
    country: initialDraft?.country ?? DEFAULT_COUNTRY,
    currency: initialDraft?.currency ?? DEFAULT_CURRENCY,
  })

  // Lo que las validaciones y el envío necesitan saber sin volver a crear el formulario.
  const latest = useRef({
    step,
    needsPersonName,
    linkEdited,
    currentCheck: undefined as LinkCheck | undefined,
  })

  const form = useAppForm({
    defaultValues: defaults(),
    validators: {
      onSubmit: ({ value }) => {
        const problems = problemsOfStep(latest.current.step, value, latest.current)
        return Object.keys(problems).length > 0 ? { fields: problems } : undefined
      },
    },
    onSubmit: async ({ value }) => {
      const { step: current } = latest.current
      if (current === 0) {
        if (!latest.current.linkEdited)
          form.setFieldValue("link", suggestedLinkFromStoreName(value.name))
        goTo(1)
      } else if (current === 1) {
        form.setFieldValue("link", linkFromText(value.link))
        setTakenWhileFinishing(null)
        goTo(2)
      } else {
        await create(value)
      }
    },
  })
  const values = useStore(form.store, (state) => state.values)
  const { firstName, lastName, name, link, country, currency } = values
  const submit = useFormSubmit(form)
  const submitError = useFormSubmitError(form)
  const submitting = useStore(form.store, (state) => state.isSubmitting)

  // Guarda el borrador en este navegador por cuenta (`userId`), sin crear la tienda todavía.
  useEffect(() => {
    saveStoreDraft(userId, {
      step,
      name,
      link,
      linkEdited,
      country,
      currency,
      currencyEdited,
      firstName,
      lastName,
    })
  }, [userId, step, name, link, linkEdited, country, currency, currencyEdited, firstName, lastName])

  // Al cambiar de paso: anuncia el paso nuevo y lleva el foco al primer campo (tablero 06).
  useEffect(() => {
    if (!stepChanged.current) return
    setAnnouncement(`Paso ${step + 1} de 3: ${STEP_LABELS[step]}`)
    const frame = window.requestAnimationFrame(() => {
      const first =
        step === 0 ? (needsPersonName ? "firstName" : "name") : step === 1 ? "link" : "country"
      document.getElementById(`${id}-${first}`)?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [step, needsPersonName, id])

  // El rechazo de un campo de otro paso se dice cuando ese paso ya se pintó.
  useEffect(() => {
    if (!pendingField) return
    setSubmitErrors(form, { fields: { [pendingField.name]: pendingField.message } })
    setPendingField(null)
  }, [pendingField, form])

  const cleanLink = linkFromText(link)
  const settledLink = useSettled(cleanLink, 350)
  const localLinkProblem = cleanLink ? linkShapeProblem(cleanLink) : null
  const settledValid = settledLink.length > 0 && linkShapeProblem(settledLink) === null

  const linkCheck = useQuery({
    queryKey: ["alta-link", settledLink, country],
    queryFn: () =>
      api<{ check: LinkCheck }>(
        `/api/stores/link-check?name=${encodeURIComponent(settledLink)}&country=${encodeURIComponent(country)}`,
      ),
    enabled: step === 1 && settledValid,
    staleTime: 30_000,
    retry: false,
  })

  useEffect(() => {
    const check = linkCheck.data?.check
    if (!check) return
    if (check.state === "taken") knownTaken.current.add(check.name)
    if (check.state === "available") knownTaken.current.delete(check.name)
  }, [linkCheck.data])

  const currentCheck = settledValid && settledLink === cleanLink ? linkCheck.data?.check : undefined
  const checkFailed = settledValid && settledLink === cleanLink && linkCheck.isError
  const isChecking =
    step === 1 &&
    cleanLink.length > 0 &&
    localLinkProblem === null &&
    (settledLink !== cleanLink || linkCheck.isFetching)
  latest.current = { step, needsPersonName, linkEdited, currentCheck }

  /** Lo que falta o no vale en lo que se ve en este paso, por campo. */
  function problemsOfStep(
    at: StepIndex,
    value: WizardValues,
    state: { needsPersonName: boolean; currentCheck: LinkCheck | undefined },
  ): Partial<Record<WizardField, string>> {
    const out: Partial<Record<WizardField, string>> = {}
    if (at === 0) {
      if (state.needsPersonName) {
        if (!value.firstName.trim()) out.firstName = "Escribe tu nombre"
        if (!value.lastName.trim()) out.lastName = "Escribe tus apellidos"
      }
      if (!value.name.trim()) out.name = "Escribe el nombre de tu tienda"
    } else if (at === 1) {
      const trimmed = linkFromText(value.link)
      if (!trimmed) out.link = "Escribe la dirección web de tu tienda"
      else {
        const problem = linkShapeProblem(trimmed)
        if (problem) out.link = problem
        else if (state.currentCheck?.state === "taken" || knownTaken.current.has(trimmed))
          out.link = "Ya la usa otra tienda. Elige otra dirección."
        else if (state.currentCheck?.state === "invalid") out.link = state.currentCheck.message
      }
    }
    return out
  }

  function goTo(next: StepIndex) {
    stepChanged.current = true
    setStepError(null)
    clearSubmitErrors(form)
    setStep(next)
    setVisited((prev) => (prev.includes(next) ? prev : [...prev, next]))
  }

  function resetWizard() {
    clearStoreDraft(userId)
    setResumed(false)
    // El nombre y los apellidos de la persona no son de la tienda: lo que corrigió se queda.
    form.reset({
      firstName: form.state.values.firstName,
      lastName: form.state.values.lastName,
      name: "",
      link: "",
      country: DEFAULT_COUNTRY,
      currency: DEFAULT_CURRENCY,
    })
    setLinkEdited(false)
    setCurrencyEdited(false)
    setTakenWhileFinishing(null)
    setStepError(null)
    clearSubmitErrors(form)
    stepChanged.current = true
    setStep(0)
    setVisited([0])
  }

  async function create(value: WizardValues) {
    if (creating.current) return
    const trimmedName = value.name.trim()
    const trimmedLink = linkFromText(value.link)
    if (!trimmedName) {
      goTo(0)
      setPendingField({ name: "name", message: "Escribe el nombre de tu tienda" })
      return
    }
    const problem = linkShapeProblem(trimmedLink)
    if (!trimmedLink || problem) {
      goTo(1)
      setPendingField({
        name: "link",
        message: problem ?? "Escribe la dirección web de tu tienda",
      })
      return
    }

    creating.current = true
    try {
      if (latest.current.needsPersonName) {
        const full = `${value.firstName.trim()} ${value.lastName.trim()}`.trim()
        const { error: updateErr } = await authClient.updateUser({
          name: full,
          firstName: value.firstName.trim(),
          lastName: value.lastName.trim(),
        })
        if (updateErr) {
          goTo(0)
          setStepError("No pudimos guardar tu nombre. Inténtalo otra vez.")
          return
        }
        forgetToken()
      }

      const { store } = await api<{ store: MyStore }>("/api/stores", {
        method: "POST",
        body: {
          name: trimmedName,
          link: trimmedLink,
          country: value.country,
          currency: value.currency,
        },
      })
      clearStoreDraft(userId)
      rememberLastStore(userId, store.id)
      await queryClient.invalidateQueries({ queryKey: ["yo"] })
      await navigate({
        to: "/s/$id",
        params: { id: store.id },
        search: { created: 1 },
      })
    } catch (error) {
      if (error instanceof ApiError && error.status === 409 && error.code === "LINK_TAKEN") {
        // Estado F: alguien la tomó entre el paso 2 y «Crear mi tienda».
        knownTaken.current.add(trimmedLink)
        setTakenWhileFinishing(trimmedLink)
        void queryClient.invalidateQueries({ queryKey: ["alta-link", trimmedLink] })
        goTo(1)
        return
      }
      if (error instanceof ApiError && error.fields?.link) {
        goTo(1)
        setPendingField({ name: "link", message: error.fields.link })
        return
      }
      if (error instanceof ApiError && error.fields?.name) {
        goTo(0)
        setPendingField({ name: "name", message: error.fields.name })
        return
      }
      throw new Error(
        error instanceof ApiError && error.status < 500
          ? error.message
          : "No se pudo crear tu tienda. Revisa tu internet y prueba otra vez. Lo que escribiste sigue aquí.",
      )
    } finally {
      creating.current = false
    }
  }

  const linkHasProblem =
    Boolean(localLinkProblem && cleanLink.length > 0) ||
    currentCheck?.state === "taken" ||
    currentCheck?.state === "invalid"
  const linkGood = !linkHasProblem && currentCheck?.state === "available"

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-4 py-8 sm:py-12">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Crea tu tienda</h1>
        <p className="text-sm text-muted-foreground">
          Paso {step + 1} de 3: {STEP_LABELS[step]}
        </p>
      </div>

      <WizardSteps
        steps={WIZARD_STEPS}
        current={step}
        visited={visited}
        onGo={(index) => {
          if (index === 0 || index === 1 || index === 2) goTo(index)
        }}
      />

      {resumed && step > 0 ? (
        <div
          role="status"
          className="flex flex-col gap-1.5 rounded-xl border border-primary/30 bg-primary-soft/60 px-4 py-3 text-sm text-foreground"
        >
          <p>
            <strong className="font-semibold">Seguimos donde lo dejaste.</strong>{" "}
            {step === 1
              ? "Ya pusiste el nombre: te falta la dirección web."
              : "Ya pusiste el nombre y la dirección: te falta el país y la moneda."}
          </p>
          <button
            type="button"
            onClick={resetWizard}
            className="self-start font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Empezar de nuevo
          </button>
        </div>
      ) : null}

      <form
        noValidate
        aria-label="Crea tu tienda"
        onSubmit={submit}
        className="flex flex-col gap-5 rounded-2xl border bg-card p-5 sm:p-6"
      >
        {step === 0 ? (
          <>
            {needsPersonName ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <form.AppField name="firstName">
                  {(field) => (
                    <field.TextField
                      id={`${id}-firstName`}
                      label="Tu nombre"
                      autoComplete="given-name"
                    />
                  )}
                </form.AppField>
                <form.AppField name="lastName">
                  {(field) => (
                    <field.TextField
                      id={`${id}-lastName`}
                      label="Tus apellidos"
                      autoComplete="family-name"
                    />
                  )}
                </form.AppField>
              </div>
            ) : null}

            <form.AppField
              name="name"
              listeners={{
                onChange: ({ value }) => {
                  if (!latest.current.linkEdited)
                    form.setFieldValue("link", suggestedLinkFromStoreName(value))
                },
              }}
            >
              {(field) => (
                <field.TextField
                  id={`${id}-name`}
                  label="Nombre de tu tienda"
                  description="Como lo ven tus clientes. Lo puedes cambiar después."
                  maxLength={80}
                  autoFocus={!needsPersonName}
                  placeholder="Por ejemplo, Calzados Rosa"
                />
              )}
            </form.AppField>

            {stepError ? (
              <p role="alert" className="text-sm text-danger">
                {stepError}
              </p>
            ) : null}

            <div className="flex items-center justify-end gap-3 pt-1">
              <Button type="submit" className="min-h-11 px-5">
                Continuar
              </Button>
            </div>
          </>
        ) : null}

        {step === 1 ? (
          <>
            {takenWhileFinishing ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-3 text-sm text-danger"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  <strong className="font-semibold">
                    Alguien tomó «{takenWhileFinishing}» mientras terminabas.
                  </strong>{" "}
                  Elige otra dirección; lo demás sigue como lo dejaste.
                </span>
              </div>
            ) : null}

            <form.AppField name="link">
              {(field) => (
                <field.Control
                  id={`${id}-link`}
                  label="Dirección web de tu tienda"
                  description="Es la dirección de tu vitrina: la que compartes para que vean tus productos. Sin tildes ni espacios."
                >
                  {(control) => (
                    <>
                      <div
                        className={cn(
                          "flex min-w-0 items-stretch overflow-hidden rounded-lg border bg-card transition-colors focus-within:ring-3 focus-within:ring-ring/30",
                          control.invalid || linkHasProblem
                            ? "border-danger focus-within:ring-danger/20"
                            : linkGood
                              ? "border-success"
                              : "border-input-border",
                        )}
                      >
                        <Input
                          {...control.props}
                          aria-describedby={`${control.describedBy ?? ""} ${id}-link-status`.trim()}
                          value={field.state.value}
                          maxLength={63}
                          autoCapitalize="none"
                          autoComplete="off"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder="calzadosrosa"
                          onChange={(event) => {
                            const sanitized = linkFromText(event.target.value, true)
                            field.handleChange(sanitized)
                            // Borrarla entera devuelve la dirección al nombre (tablero 06).
                            setLinkEdited(sanitized !== "")
                            setTakenWhileFinishing(null)
                          }}
                          onBlur={() => {
                            const clean = linkFromText(field.state.value)
                            if (clean !== field.state.value) field.handleChange(clean)
                            control.onBlur()
                          }}
                          className="min-w-0 flex-1 rounded-none border-0 shadow-none focus-visible:ring-0"
                        />
                        <span className="flex shrink-0 items-center border-l bg-muted px-3 text-sm text-muted-foreground">
                          {LINK_DOMAIN}
                        </span>
                      </div>
                      <div
                        id={`${id}-link-status`}
                        aria-live="polite"
                        className="min-h-5 min-w-0 text-sm [overflow-wrap:anywhere]"
                      >
                        {control.invalid ? null : localLinkProblem && cleanLink.length > 0 ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-danger">
                            <XCircle className="size-4 shrink-0" aria-hidden />
                            {localLinkProblem}
                          </span>
                        ) : isChecking ? (
                          <span className="text-muted-foreground">Comprobando…</span>
                        ) : currentCheck?.state === "available" ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-success">
                            <CircleCheck className="size-4 shrink-0" aria-hidden />
                            {cleanLink}
                            {LINK_DOMAIN} está libre.
                          </span>
                        ) : currentCheck?.state === "taken" ? (
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-danger">
                            <span className="inline-flex items-center gap-1.5">
                              <XCircle className="size-4 shrink-0" aria-hidden />
                              Ya la usa otra tienda.
                            </span>
                          </span>
                        ) : currentCheck?.state === "invalid" ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-danger">
                            <XCircle className="size-4 shrink-0" aria-hidden />
                            {currentCheck.message}
                          </span>
                        ) : checkFailed ? (
                          <span className="text-muted-foreground">
                            No pudimos comprobarla ahora. La comprobamos al crear tu tienda.
                          </span>
                        ) : null}
                        {currentCheck?.state === "taken" && currentCheck.suggestion ? (
                          <button
                            type="button"
                            onClick={() => {
                              field.handleChange(currentCheck.suggestion ?? "")
                              setLinkEdited(true)
                              setTakenWhileFinishing(null)
                            }}
                            className="font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            Usar {currentCheck.suggestion}
                          </button>
                        ) : null}
                      </div>
                    </>
                  )}
                </field.Control>
              )}
            </form.AppField>

            <div className="flex items-center justify-between gap-3 pt-1">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 px-4"
                onClick={() => goTo(0)}
              >
                Atrás
              </Button>
              <Button type="submit" className="min-h-11 px-5">
                Continuar
              </Button>
            </div>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <form.AppField name="country">
              {(field) => (
                <field.Control
                  id={`${id}-country`}
                  label="País de tu tienda"
                  description="Con él te cobramos el plan con el impuesto que corresponde."
                >
                  {(control) => (
                    <SearchableSelect
                      id={control.id}
                      options={countries}
                      value={field.state.value}
                      searchPlaceholder="Buscar país…"
                      emptyMessage="No encontramos ese país."
                      ariaLabel="País de tu tienda"
                      onChange={(next) => {
                        field.handleChange(next)
                        if (!currencyEdited) {
                          const suggested = currencyForCountry(next)
                          if (suggested) form.setFieldValue("currency", suggested)
                        }
                      }}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>

            <form.AppField name="currency">
              {(field) => (
                <field.Control
                  id={`${id}-currency`}
                  label="Moneda en que vendes"
                  description={`Todos tus precios y pedidos van en ${currencyWord(field.state.value)}.`}
                >
                  {(control) => (
                    <SearchableSelect
                      id={control.id}
                      options={currencies}
                      value={field.state.value}
                      searchPlaceholder="Buscar moneda…"
                      emptyMessage="No encontramos esa moneda."
                      ariaLabel="Moneda en que vendes"
                      onChange={(next) => {
                        field.handleChange(next)
                        setCurrencyEdited(true)
                      }}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>

            {submitError ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger/10 px-3.5 py-3 text-sm text-danger"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{submitError}</span>
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-3 pt-1">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 px-4"
                disabled={submitting}
                onClick={() => goTo(1)}
              >
                Atrás
              </Button>
              <SubmitButton type="submit" pending={submitting} className="min-h-11 px-5">
                {submitError ? "Reintentar" : "Crear mi tienda"}
              </SubmitButton>
            </div>
          </>
        ) : null}
      </form>

      {step === 2 ? (
        <p className="text-center text-sm text-muted-foreground">
          Tu RUC y tus datos de factura van después, en Datos de la tienda. No hace falta ahora.
        </p>
      ) : null}
    </main>
  )
}

/**
 * Selector en palabras con buscador (decisiones 7 y 8): muestra «Perú» o «Soles (S/)» en el
 * botón y abre el `Combobox` común para buscar en toda la lista, sin códigos de teléfono.
 */
function SearchableSelect({
  id,
  triggerRef,
  options,
  value,
  searchPlaceholder,
  emptyMessage,
  ariaLabel,
  onChange,
}: {
  id: string
  triggerRef?: React.RefObject<HTMLButtonElement | null>
  options: NamedOption[]
  value: string
  searchPlaceholder: string
  emptyMessage: string
  ariaLabel: string
  onChange: (code: string) => void
}) {
  const [query, setQuery] = useState("")
  const selected = options.find((item) => item.code === value) ?? null
  const shown = useMemo(() => {
    const clean = normalizeSearchText(query.trim())
    if (!clean) return options
    return options.filter((item) => item.search.includes(clean))
  }, [options, query])

  return (
    <Combobox<NamedOption>
      items={shown}
      filter={null}
      value={selected}
      inputValue={query}
      itemToStringLabel={(item) => item.label}
      onInputValueChange={(next, details) => {
        if (details.reason === "input-change") setQuery(next)
      }}
      onValueChange={(item) => {
        setQuery("")
        if (item) onChange(item.code)
      }}
      onOpenChange={(open) => {
        if (!open) setQuery("")
      }}
    >
      <ComboboxTrigger
        ref={triggerRef}
        id={id}
        aria-label={ariaLabel}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-input-border bg-card px-3 text-left text-base transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        {/* La flecha la pone ComboboxTrigger: aquí solo el texto, que ocupa el resto. */}
        <span className="min-w-0 flex-1 truncate">{selected?.label ?? value}</span>
      </ComboboxTrigger>
      <ComboboxContent align="start" className="w-(--anchor-width) min-w-64 p-1.5">
        <ComboboxInput
          placeholder={searchPlaceholder}
          showTrigger={false}
          className="mb-1.5"
          autoComplete="off"
        />
        <ComboboxEmpty>{emptyMessage}</ComboboxEmpty>
        <ComboboxList className="max-h-60">
          {(item: NamedOption) => (
            <ComboboxItem key={item.code} value={item} className="justify-between">
              <span className="truncate">{item.label}</span>
              {item.code === value ? (
                <Check className="size-4 shrink-0 text-primary" aria-hidden />
              ) : null}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
