import { AGENTS, type DayEvent } from "@odentia/brand-scene"
import { FieldGroup, Separator } from "@odentia/ui"
import {
  AuthAside,
  AuthSplit,
  type PasswordRequirement,
  SubmitButton,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
  usePasswordRequirements,
} from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router"
import { Check } from "lucide-react"
import { useEffect, useState } from "react"
import { z } from "zod"
import { API_URL, authClient } from "../lib/auth-client"
import { authError, authFailureOf, authFormMessage } from "../lib/auth-error"
import { AuthAlert, AuthLegal } from "../lib/auth-screens"
import { creditText } from "../lib/credit"
import { forgetInvitation, invitationQuery, rememberInvitation } from "../lib/invitation"
import { GoogleAuthButton } from "../lib/google-auth"
import { webUrl } from "../lib/host"

export const Route = createFileRoute("/register")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.email === "string" ? { email: search.email } : {}),
    ...(typeof search.invitationId === "string" ? { invitationId: search.invitationId } : {}),
    // Invitación interna: el enlace que manda el equipo de ventas con el plan negociado.
    ...(typeof search.invitacion === "string" && search.invitacion ? { invitacion: search.invitacion } : {}),
  }),
  component: RegisterPage,
})

const signUpInfoSchema = z.object({
  offer: z
    .object({
      currency: z.string(),
      creditCents: z.number(),
      days: z.number(),
      // La API de antes no los manda: sin ellos no se dice qué sigue a la prueba.
      priceCents: z.number().optional(),
      monthCreditCents: z.number().optional(),
    })
    .nullable(),
  legalVersion: z.string(),
  agreementVersion: z.string(),
})

/** Crédito de prueba y versión de los documentos: los dice el servidor, no la pantalla. */
const signUpInfoQuery = {
  queryKey: ["public", "sign-up"],
  queryFn: async () => {
    const res = await fetch(`${API_URL}/api/public/sign-up`)
    if (!res.ok) throw new Error(`Error ${res.status}`)
    return signUpInfoSchema.parse(await res.json())
  },
  staleTime: 5 * 60_000,
}

const registration = z.object({
  firstName: z.string().trim().min(1, "Escribe tu nombre"),
  lastName: z.string().trim().min(1, "Escribe tus apellidos"),
  email: z.string().email("Escribe un correo válido, como nombre@clinica.com"),
  // Los mismos límites que Better Auth (8 a 128).
  password: z.string().min(8, "Usa al menos 8 caracteres").max(128, "Usa como mucho 128 caracteres"),
  terms: z.literal(true, { error: "Acepta los documentos para crear tu cuenta" }),
})

/**
 * Crear cuenta (lienzo «Crear cuenta odentIA», aprobado el 2026-10-17): vende
 * sin abrumar. A la izquierda el titular con el crédito, tres frases de
 * confianza, las piezas de la web y una sola acción de un agente a la vez; a
 * la derecha el formulario, con el mismo botón que la web.
 */
function RegisterPage() {
  const navigate = useNavigate()
  const { email: initialEmail, invitationId, invitacion } = useSearch({ from: "/register" })
  const info = useQuery(signUpInfoQuery)
  const salesToken = invitacion ?? null
  useEffect(() => {
    if (salesToken) rememberInvitation(salesToken)
  }, [salesToken])
  const salesQuery = useQuery(invitationQuery(salesToken))
  const salesInvite = salesQuery.data ?? null
  // Un enlace que ya no sirve no frena: se olvida y la clínica se abre igual, con la prueba de siempre.
  const staleInvitation = Boolean(salesToken) && salesQuery.data === null
  useEffect(() => {
    if (staleInvitation) forgetInvitation()
  }, [staleInvitation])
  const offer = info.data?.offer ?? null
  // La invitación interna trae su propia prueba; sin ella, la oferta pública del servidor.
  const trial = salesInvite
    ? { currency: salesInvite.offer.currency, creditCents: salesInvite.offer.trialCreditCents, days: salesInvite.offer.trialDays }
    : offer
  const credit = trial && trial.creditCents > 0 ? creditText(trial.currency, trial.creditCents) : null
  // Quien entra invitado a un equipo no abre una clínica: no recibe el crédito.
  // Lo que sigue a la prueba, con las cifras del plan de lista: «USD 29 al mes, que vuelven como crédito».
  const afterTrial =
    !invitationId && !salesInvite && offer?.priceCents
      ? offer.monthCreditCents === offer.priceCents
        ? `${creditText(offer.currency, offer.priceCents)} al mes, que vuelven como crédito`
        : `${creditText(offer.currency, offer.priceCents)} al mes`
      : null
  // Fijo: no cambia cuando llegan los precios.
  const cta = "Crear mi cuenta"
  // Tras verificar el correo (o con Google), quien viene invitado al equipo de una clínica va a
  // aceptar su invitación; los demás, a «/», que sin clínicas ni invitaciones pendientes sigue
  // solo a abrir la clínica (y con una invitación pendiente la muestra antes).
  const nextPath = invitationId
    ? `/accept-invitation/${encodeURIComponent(invitationId)}`
    : salesToken && !staleInvitation
      ? `/onboarding?invitacion=${encodeURIComponent(salesToken)}`
      : "/"
  const [work, setWork] = useState<DayEvent | null>(null)
  // Documentos que cambiaron o no cargaron: el aviso junto al botón ofrece recargar.
  const [reload, setReload] = useState(false)
  // Cómo está el correo escrito, al salir de su campo: si ya tiene cuenta se dice ahí mismo
  // (`/email-status` de @odentia/auth).
  const [emailStatus, setEmailStatus] = useState<{
    email: string
    status: "taken" | "unverified"
  } | null>(null)
  const [resent, setResent] = useState(false)
  const checkEmail = async (value: string) => {
    const clean = value.trim()
    setResent(false)
    if (!z.string().email().safeParse(clean).success) return setEmailStatus(null)
    const { data } = await authClient.$fetch<{ status?: string }>("/email-status", {
      method: "POST",
      body: { email: clean },
    })
    const status = data?.status
    setEmailStatus(status === "taken" || status === "unverified" ? { email: clean, status } : null)
  }
  const resend = async (address: string) => {
    const { error: sendError } = await authClient.sendVerificationEmail({
      email: address,
      callbackURL: `${window.location.origin}${nextPath}`,
    })
    setResent(!sendError)
  }

  const form = useAppForm({
    defaultValues: {
      firstName: "",
      lastName: "",
      email: initialEmail ?? "",
      password: "",
      terms: false as boolean,
    },
    validators: { onSubmit: registration },
    onSubmit: async ({ value }) => {
      setReload(false)
      if (!info.data) {
        setReload(true)
        throw new Error("No pudimos cargar los documentos. Recarga la página.")
      }
      // Un correo con cuenta verificada lo dice en el campo; uno sin verificar recibe otra vez el
      // enlace y se sigue igual (`existingAccountOnSignUp` de @odentia/auth).
      const { error } = await authClient.signUp.email({
        name: `${value.firstName.trim()} ${value.lastName.trim()}`.trim(),
        firstName: value.firstName.trim(),
        lastName: value.lastName.trim(),
        email: value.email,
        password: value.password,
        termsVersion: info.data.legalVersion,
        // El contrato de encargo lo acepta quien abre la clínica; quien entra invitado, no (decisión 2).
        ...(invitationId ? {} : { processingAgreementVersion: info.data.agreementVersion }),
        callbackURL: `${window.location.origin}${nextPath}`,
      })
      if (error) {
        if (authFailureOf(error).code === "TERMS_OUTDATED") setReload(true)
        throw authError(error, {
          fields: {
            INVALID_EMAIL: "email",
            PASSWORD_TOO_SHORT: "password",
            PASSWORD_TOO_LONG: "password",
            PASSWORD_COMPROMISED: "password",
            USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "email",
          },
        })
      }
      await navigate(
        invitationId
          ? { to: "/accept-invitation/$invitationId", params: { invitationId } }
          : { to: "/verify-email-sent" },
      )
    },
  })
  const onSubmit = useFormSubmit(form, { formMessage: authFormMessage })
  const submitError = useFormSubmitError(form)

  // La invitación trae su correo: se escribe solo y no se cambia (vale para ese correo).
  useEffect(() => {
    if (salesInvite && !form.getFieldValue("email")) form.setFieldValue("email", salesInvite.email)
  }, [salesInvite, form])

  const trialChip = trial && trial.days > 0 ? (credit ? `${trial.days} días con ${credit} de regalo para tus agentes` : `${trial.days} días de prueba`) : null
  // Quien entra invitado al equipo de una clínica no abre la suya: ni prueba ni regalo que prometerle.
  const trust = invitationId
    ? []
    : ["Sin tarjeta", ...(salesInvite ? [salesInvite.offer.planName] : []), ...(trialChip ? [trialChip] : [])]
  const headline = "Crea tu cuenta."
  const accent = invitationId ? "Y entra a tu equipo." : "Tu clínica empieza hoy."
  const tag = invitationId ? "Invitación de tu equipo" : salesInvite ? "Tu invitación" : "Prueba gratis"

  return (
    <AuthSplit
      title="Crea tu cuenta"
      aside={
        <AuthAside tag={tag} title={headline} accent={accent}>
          <TrustChips items={trust} />
        </AuthAside>
      }
      mobileAside={
        <div className="flex flex-col gap-3 text-left">
          <p className="text-2xl leading-tight font-extrabold tracking-[-0.02em] text-[#f1f5f9]">
            {headline} <span className="text-[#4fc3d7]">{accent}</span>
          </p>
          <TrustChips items={trust} />
        </div>
      }
      below={work ? <AgentWork work={work} /> : null}
      onWork={setWork}
      legal={<AuthLegal />}
      footer={
        <>
          ¿Ya tienes cuenta?{" "}
          <Link to="/login" className="font-medium text-foreground underline">
            Entrar
          </Link>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {staleInvitation ? (
          <AuthAlert>
            El enlace de tu invitación ya no sirve: venció, se usó o se anuló. Puedes crear tu cuenta y abrir tu clínica igual.
          </AuthAlert>
        ) : null}
        <GoogleAuthButton label="Continuar con Google" callbackURL={nextPath} />
        <div className="flex items-center gap-3">
          <Separator className="flex-1" aria-hidden />
          <span className="text-xs text-muted-foreground">o con tu correo</span>
          <Separator className="flex-1" aria-hidden />
        </div>
      </div>
      <form noValidate onSubmit={onSubmit}>
        <FieldGroup className="gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <form.AppField name="firstName">
              {(field) => <field.TextField label="Nombre" id="firstName" autoComplete="given-name" />}
            </form.AppField>
            <form.AppField name="lastName">
              {(field) => <field.TextField label="Apellidos" id="lastName" autoComplete="family-name" />}
            </form.AppField>
          </div>
          <form.AppField
            name="email"
            listeners={{
              onBlur: ({ value }) => void checkEmail(value),
              onChange: () => setEmailStatus(null),
            }}
          >
            {(field) => (
              <field.TextField
                label="Correo"
                id="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                readOnly={Boolean(salesInvite)}
                description={
                  emailStatus?.email === field.state.value.trim() ? (
                    <span role="status" className="text-foreground">
                      {emailStatus.status === "taken" ? (
                        <>
                          Este correo ya tiene una cuenta.{" "}
                          <Link to="/login" className="font-medium text-primary underline">
                            Entrar
                          </Link>
                        </>
                      ) : resent ? (
                        "Te enviamos de nuevo el correo para confirmar tu cuenta. Revisa tu bandeja."
                      ) : (
                        <>
                          Ya creaste una cuenta con este correo y falta confirmarla.{" "}
                          <button
                            type="button"
                            onClick={() => void resend(emailStatus.email)}
                            className="font-medium text-primary underline"
                          >
                            Reenviar el correo
                          </button>
                        </>
                      )}
                    </span>
                  ) : salesInvite ? (
                    "Es el correo de tu invitación."
                  ) : undefined
                }
              />
            )}
          </form.AppField>
          <form.AppField name="password">
            {(field) => (
              <WithPasswordRequirements password={field.state.value}>
                {(requirements) => (
                  <field.PasswordField
                    label="Contraseña"
                    id="password"
                    autoComplete="new-password"
                    requirements={requirements}
                  />
                )}
              </WithPasswordRequirements>
            )}
          </form.AppField>
          <form.AppField name="terms">
            {(field) => (
              <field.CheckboxField
                id="terms"
                className="text-muted-foreground"
                label={
                  <span className="font-normal">
                    Acepto los{" "}
                    <a
                      href={webUrl("/terminos")}
                      target="_blank"
                      rel="noreferrer"
                      className="text-foreground underline"
                    >
                      Términos del servicio
                    </a>
                    {invitationId ? " y el " : ", el "}
                    <a
                      href={webUrl("/privacidad")}
                      target="_blank"
                      rel="noreferrer"
                      className="text-foreground underline"
                    >
                      Aviso de privacidad
                    </a>
                    {invitationId ? null : (
                      <>
                        {" "}
                        y el{" "}
                        <a
                          href={webUrl("/encargo-de-tratamiento")}
                          target="_blank"
                          rel="noreferrer"
                          className="text-foreground underline"
                        >
                          Contrato de encargo de tratamiento
                        </a>
                      </>
                    )}
                    .
                  </span>
                }
              />
            )}
          </form.AppField>
          {submitError ? (
            <AuthAlert>
              {submitError}{" "}
              {reload ? (
                <button
                  type="button"
                  className="font-semibold underline"
                  onClick={() => window.location.reload()}
                >
                  Recargar
                </button>
              ) : null}
            </AuthAlert>
          ) : null}
          <form.Subscribe selector={(state) => state.isSubmitting}>
            {(isSubmitting) => (
              <SubmitButton type="submit" pending={isSubmitting} className="w-full">
                {cta}
              </SubmitButton>
            )}
          </form.Subscribe>
          {invitationId ? null : <p className="text-center text-xs text-muted-foreground">
            {salesInvite
              ? `Sin tarjeta. Tu clínica abre con ${salesInvite.offer.planName}.`
              : `Sin tarjeta. Al terminar la prueba eliges tu plan${afterTrial ? ` (${afterTrial})` : ""} y pagas con tu comprobante.`}
          </p>}
        </FieldGroup>
      </form>
    </AuthSplit>
  )
}

function TrustChips({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((t) => (
        <li
          key={t}
          className="flex items-center gap-1.5 rounded-full border border-[#23444e] bg-[#4fc3d7]/10 px-3 py-1.5 text-sm font-bold text-[#f1f5f9]"
        >
          <Check className="size-3.5 text-[#4fc3d7]" aria-hidden />
          {t}
        </li>
      ))}
    </ul>
  )
}

/** Una sola acción a la vez, con el color del agente que la hizo; cambia con la pieza encendida. */
function AgentWork({ work }: { work: DayEvent }) {
  const agent = AGENTS[work.agent]
  return (
    <div
      key={`${work.time}-${work.text}`}
      className="flex items-center gap-3 rounded-2xl border border-[#23444e] bg-[#061318]/80 px-4 py-3 motion-safe:animate-in motion-safe:fade-in-0"
    >
      <span
        aria-hidden
        className="size-2.5 shrink-0 rounded-full"
        style={{ background: agent?.color }}
      />
      <span className="shrink-0 text-sm font-extrabold text-[#f1f5f9]">{agent?.name}</span>
      <span className="min-w-0 flex-1 text-sm text-[#b9cfd5]">{work.text}</span>
      <span className="shrink-0 font-mono text-xs text-[#8fb0b8]">{work.time}</span>
    </div>
  )
}

/** Los requisitos de la contraseña nueva (largo y filtraciones) mientras se escribe. */
function WithPasswordRequirements({
  password,
  children,
}: {
  password: string
  children: (requirements: PasswordRequirement[]) => React.ReactNode
}) {
  const { requirements } = usePasswordRequirements(password)
  return <>{children(requirements)}</>
}
