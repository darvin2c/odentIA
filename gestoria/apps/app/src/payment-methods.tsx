import { Badge, Button, cn, FieldGroup, toast } from "@odentia/ui"
import { Switch } from "@odentia/ui/components/switch"
import {
  addSubmitErrors,
  clearSubmitErrors,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  RadioChips,
  SkeletonRegion,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Check, Clipboard, CreditCard, ImageUp, Plus, Trash2 } from "lucide-react"
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react"
import { z } from "zod"
import { ToggleField } from "./fields"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import { GATEWAY_NAMES, GATEWAYS_KEY, type GatewaysStatus } from "./lib/integrations"
import {
  type Bank,
  cciCheck,
  cciDigits,
  cciIssue,
  cciReady,
  cciText,
  KINDS,
  type LinkStatus,
  MERCADO_PAGO_FEE,
  netOf,
  type PaymentKind,
  type PaymentMethod,
  phoneText,
  walletPreview,
  whoConfirms,
} from "./lib/payment-methods"
import { money, PAYMENT_TYPES, type PaymentTypeCode } from "./lib/store"
import { OnDeliverySection } from "./on-delivery"
import { shrinkPhoto } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Configuración › Cobros (lienzo «gestorIA · Configuración, de nuevo», tablero 6): las dos formas
 * de cobrar, una debajo de la otra. Arriba, el link que la clienta paga con Yape o tarjeta y que la
 * pasarela confirma sola. Su conexión se administra en Integraciones. Abajo, lo que confirma una persona: Yape y Plin con su celular, su titular y su QR, la
 * transferencia con su banco y su CCI, y lo que se cobra al recibir. Al pie, la regla de siempre:
 * quién confirma cada pago y cuándo se entrega. Lo cambia quien tiene `configuracion`; soporte lo
 * mira sin cambiarlo.
 */

interface Lists {
  payments: PaymentMethod[]
  banks: Bank[]
}

const LISTS_KEY = (storeId: string) => ["pagos-y-entregas", storeId]
const LINK_KEY = (storeId: string) => ["link-de-pago", storeId]

export function PaymentMethodsPage() {
  const { store } = useStoreContext()
  const canEdit = store.permissions.includes("settings")
  const lists = useQuery({
    queryKey: LISTS_KEY(store.id),
    queryFn: () => api<Lists>(`/api/stores/${store.id}/payments-and-delivery`),
  })
  const [editing, setEditing] = useState<PaymentMethod | "new" | null>(null)
  const byPerson = lists.data?.payments.filter((m) => m.kind !== "link") ?? []

  return (
    <>
      <StoreHeader title="Cobros" />
      <LinkCard storeId={store.id} currency={store.currency} canEdit={canEdit} />
      <section
        aria-labelledby="cobros-persona"
        className="elevated overflow-hidden rounded-xl border bg-card"
      >
        <CardHead
          id="cobros-persona"
          title="A tu número o al recibir"
          hint="Sin pasarela de por medio. Sofi los ofrece si la clienta no quiere el link."
          pill={<Badge variant="warning">Los confirma una persona</Badge>}
        />
        {lists.isPending ? (
          <SkeletonRegion message="Cargando tus formas de cobro">
            <div className="flex flex-col gap-3 px-5 py-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />
              ))}
            </div>
          </SkeletonRegion>
        ) : lists.isError ? (
          <div className="px-5 py-4">
            <ErrorState error={lists.error} onRetry={() => void lists.refetch()} />
          </div>
        ) : byPerson.length === 0 ? (
          <div className="px-5 py-4">
            <EmptyState
              icon={CreditCard}
              title="Todavía no cobras a tu número"
              description="Agrega tu Yape o Plin con su QR, tu cuenta para transferencias o el pago al recibir."
            />
          </div>
        ) : (
          <ul className="flex flex-col divide-y border-t">
            {byPerson.map((method) => (
              <MethodRow
                key={method.id}
                storeId={store.id}
                method={method}
                banks={lists.data.banks}
                canEdit={canEdit}
                onOpen={() => setEditing(method)}
              />
            ))}
          </ul>
        )}
        {canEdit && lists.data ? (
          <div className="border-t px-3 py-2">
            <Button variant="ghost" onClick={() => setEditing("new")}>
              <Plus aria-hidden />
              Agregar otra forma de cobro
            </Button>
          </div>
        ) : null}
      </section>
      {/* La política de pago al recibir es de quien cambia la configuración (soporte no la abre). */}
      {canEdit ? <OnDeliverySection /> : null}
      <ConfirmTable />
      {editing && lists.data ? (
        <PaymentForm
          storeId={store.id}
          currency={store.currency}
          banks={lists.data.banks}
          method={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  )
}

function CardHead({
  id,
  title,
  hint,
  pill,
}: {
  id: string
  title: string
  hint: string
  pill: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      {pill}
    </div>
  )
}

/** La marca de cada forma: una sigla en su color, como la reconoce la clienta. */
function Mark({ text, tone, className }: { text: string; tone: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold tracking-wide",
        tone,
        className,
      )}
    >
      {text}
    </span>
  )
}

function markOf(method: PaymentMethod, banks: Bank[]) {
  const kind = method.kind === "link" ? "other" : method.kind
  if (method.kind === "transfer") {
    const bank = banks.find((b) => b.code === method.bankCode)
    return { ...KINDS.transfer, badge: bank?.short.slice(0, 3).toUpperCase() ?? "BAN" }
  }
  return KINDS[kind]
}

/** La línea de datos de cada forma: lo que verá la clienta, sin tener que abrirla. */
function lineOf(method: PaymentMethod, banks: Bank[]): string {
  if (method.kind === "yape" || method.kind === "plin")
    return [phoneText(method.phone), method.holder, method.qrAt ? "con tu QR" : "sin QR"]
      .filter(Boolean)
      .join(" · ")
  if (method.kind === "transfer")
    return [
      banks.find((b) => b.code === method.bankCode)?.short,
      method.accountNumber ? `cuenta ${method.accountNumber}` : null,
      method.cci ? `CCI ${cciText(method.cci)}` : "sin CCI",
    ]
      .filter(Boolean)
      .join(" · ")
  return method.details || "Sin nota"
}

function MethodRow({
  storeId,
  method,
  banks,
  canEdit,
  onOpen,
}: {
  storeId: string
  method: PaymentMethod
  banks: Bank[]
  canEdit: boolean
  onOpen: () => void
}) {
  const mark = markOf(method, banks)
  return (
    <li
      className={cn(
        "@container flex items-center gap-3 px-5 py-3",
        method.isActive ? null : "text-muted-foreground",
      )}
    >
      <Mark
        text={mark.badge}
        tone={mark.tone}
        className={method.isActive ? undefined : "opacity-50"}
      />
      <button
        type="button"
        onClick={onOpen}
        disabled={!canEdit}
        className="flex min-w-0 flex-1 flex-col items-start gap-0.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-default @xl:flex-row @xl:items-center @xl:gap-4"
      >
        <span className="flex w-full min-w-0 flex-1 flex-col">
          <span className="flex flex-wrap items-center gap-x-2 font-semibold">
            {method.name}
            {method.isActive ? null : (
              <Badge variant="outline" className="font-normal">
                Apagado
              </Badge>
            )}
          </span>
          <span className="truncate text-sm text-muted-foreground">{lineOf(method, banks)}</span>
        </span>
        <span className="text-sm text-muted-foreground @xl:w-56 @xl:shrink-0 @xl:text-right">
          {whoConfirms(method)}
        </span>
      </button>
      <ActiveSwitch storeId={storeId} method={method} canEdit={canEdit} />
    </li>
  )
}

/** Encender o apagar guarda al momento; si falla, vuelve como estaba y lo dice. */
function ActiveSwitch({
  storeId,
  method,
  canEdit,
}: {
  storeId: string
  method: Pick<PaymentMethod, "id" | "name" | "isActive">
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const toggle = useMutation({
    mutationFn: (isActive: boolean) =>
      api(`/api/stores/${storeId}/payment-methods/${method.id}`, {
        method: "PATCH",
        body: { isActive },
      }),
    onSuccess: async (_, isActive) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LISTS_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: LINK_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(storeId) }),
      ])
      toast.success(
        isActive ? `${method.name}: encendido` : `${method.name}: apagado, Sofi ya no lo ofrece`,
      )
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const shown = toggle.isPending ? Boolean(toggle.variables) : method.isActive
  if (!canEdit) return <Badge variant="outline">{method.isActive ? "Encendido" : "Apagado"}</Badge>
  return (
    <Switch
      className="after:-inset-y-3.5"
      checked={shown}
      disabled={toggle.isPending}
      onCheckedChange={(next) => toggle.mutate(next)}
      aria-label={`${method.name}: ${shown ? "encendido" : "apagado"}`}
    />
  )
}

function feeText(currency: string): string | null {
  if (currency !== MERCADO_PAGO_FEE.currency) return null
  return `Por cada ${money(10000, currency)} recibes ${money(netOf(10000), currency)} al instante · ${MERCADO_PAGO_FEE.percent} % + ${money(MERCADO_PAGO_FEE.fixedCents, currency)} + IGV, la comisión que publica Mercado Pago`
}

function LinkCard({
  storeId,
  currency,
  canEdit,
}: {
  storeId: string
  currency: string
  canEdit: boolean
}) {
  // La pasarela con que se cobra el link se elige y se conecta en Integraciones; aquí solo se dice.
  const status = useQuery({
    queryKey: LINK_KEY(storeId),
    queryFn: () => api<LinkStatus>(`/api/stores/${storeId}/payment-link`),
  })
  const gateways = useQuery({
    queryKey: GATEWAYS_KEY(storeId),
    queryFn: () => api<GatewaysStatus>(`/api/stores/${storeId}/payment-gateways`),
  })
  const fee = feeText(currency)
  const list = gateways.data?.gateways ?? []
  const gateway = list.find((item) => item.inUse) ?? list[0]
  const name = gateway ? GATEWAY_NAMES[gateway.provider] : null
  const ready = gateway?.state === "conectada"
  const pending = status.isPending || gateways.isPending
  const failed = status.isError ? status : gateways.isError ? gateways : null
  return (
    <section aria-label="Link de pago" className="rounded-xl border bg-card px-5 py-4">
      {pending && !failed ? (
        <LoadingState message="Mirando cómo está tu pasarela…" />
      ) : failed ? (
        <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
      ) : (
        <>
          <p className="text-sm">
            {gateway && name
              ? `Link de pago: ${name} · ${
                  !ready
                    ? "Se cayó"
                    : gateway.mode === "test"
                      ? "Conectado · Modo prueba"
                      : "Conectado"
                }`
              : "Link de pago: sin pasarela conectada"}
          </p>
          {!ready ? (
            <p className="mt-2 text-sm text-muted-foreground">
              Mientras tanto, cobra a tu número o al recibir.
            </p>
          ) : gateway.mode === "test" ? (
            <p className="mt-2 text-sm text-muted-foreground">
              Sofi no ofrece links en modo prueba. Los pedidos se cobran a tu número o al recibir.
            </p>
          ) : null}
          {ready && gateway.mode === "live" && status.data?.method ? (
            <div className="mt-3 flex items-center justify-between gap-3 text-sm">
              <span>Sofi ofrece el link de pago</span>
              <ActiveSwitch
                storeId={storeId}
                method={{ ...status.data.method, name: "El link de pago" }}
                canEdit={canEdit}
              />
            </div>
          ) : null}
        </>
      )}
      {fee && ready && gateway?.provider === "mercadopago" ? (
        <p className="mt-2 text-sm text-muted-foreground">{fee}.</p>
      ) : null}
      {canEdit ? (
        <Button
          className="mt-2 min-h-11"
          variant="outline"
          render={<Link to="/s/$storeId/settings/integrations" params={{ storeId }} />}
        >
          Ver pasarelas en Integraciones
        </Button>
      ) : null}
    </section>
  )
}

/* ------------------------------------------------------ las formas que confirma una persona */

type Kind = Exclude<PaymentKind, "link">

const KIND_OPTIONS = (Object.keys(KINDS) as Kind[]).map((kind) => ({
  value: kind,
  label: KINDS[kind].name,
}))

const formShape = z.object({
  kind: z.custom<Kind>(),
  phone: z.string().nullable(),
  holder: z.string(),
  bankCode: z.string(),
  accountNumber: z.string(),
  cci: z.string(),
  name: z.string(),
  typeCode: z.custom<PaymentTypeCode>(),
  collection: z.enum(["proof", "on_delivery"]),
  details: z.string(),
  isActive: z.boolean(),
  qr: z.custom<QrChoice>(),
})
type FormValues = z.infer<typeof formShape>

/** Lo que falta o está mal, dicho en su campo al guardar (el CCI, contra la lista de bancos). */
function formSchemaOf(banks: Bank[]) {
  return formShape.superRefine((v, ctx) => {
    const need = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message })
    if (v.kind === "yape" || v.kind === "plin") {
      if (!v.phone) need("phone", "Escribe el celular con el que cobras")
      if (!v.holder.trim()) need("holder", "Escribe a nombre de quién está, como aparece en la app")
    }
    if (v.kind === "transfer") {
      if (!v.bankCode) need("bankCode", "Elige tu banco de la lista")
      if (!v.accountNumber.trim()) need("accountNumber", "Escribe el número de cuenta")
      if (!v.holder.trim()) need("holder", "Escribe a nombre de quién está la cuenta")
      const issue = cciIssue(v.cci, v.bankCode, banks)
      if (issue) need("cci", issue)
    }
    if (v.kind === "other" && !v.name.trim()) need("name", "Escribe cómo lo dirá Sofi")
  })
}

/** El QR elegido: una imagen nueva, quitar el que había, o dejarlo como está. */
type QrChoice = { blob: Blob; url: string } | "quitar" | null

/** Lo que va al servidor según la forma: solo sus datos. */
function bodyOf(v: FormValues) {
  switch (v.kind) {
    case "yape":
    case "plin":
      return { kind: v.kind, phone: v.phone, holder: v.holder, isActive: v.isActive }
    case "transfer":
      return {
        kind: v.kind,
        bankCode: v.bankCode,
        accountNumber: v.accountNumber,
        cci: cciDigits(v.cci),
        holder: v.holder,
        isActive: v.isActive,
      }
    case "cash":
    case "pos":
      return { kind: v.kind, details: v.details, isActive: v.isActive }
    default:
      return {
        kind: "other",
        name: v.name,
        typeCode: v.typeCode,
        collection: v.collection,
        details: v.details,
        isActive: v.isActive,
      }
  }
}

function PaymentForm({
  storeId,
  currency,
  banks,
  method,
  onClose,
}: {
  storeId: string
  currency: string
  banks: Bank[]
  method: PaymentMethod | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [removing, setRemoving] = useState(false)
  // Si se creó y falló después (subir el QR), el reintento cambia la misma: no crea otra.
  const created = useRef<string | null>(null)
  const save = useMutation({
    mutationFn: async (value: FormValues) => {
      const body = bodyOf(value)
      const id = method?.id ?? created.current
      const saved = id
        ? await api<{ method: PaymentMethod }>(`/api/stores/${storeId}/payment-methods/${id}`, {
            method: "PATCH",
            body,
          })
        : await api<{ method: PaymentMethod }>(`/api/stores/${storeId}/payment-methods`, {
            method: "POST",
            body,
          })
      created.current = saved.method.id
      const wallet = value.kind === "yape" || value.kind === "plin"
      const qrPath = `/api/stores/${storeId}/payment-methods/${saved.method.id}/qr`
      if (wallet && value.qr && value.qr !== "quitar")
        await api(qrPath, {
          method: "POST",
          raw: { type: value.qr.blob.type, data: value.qr.blob },
        })
      if (wallet && value.qr === "quitar" && method?.qrAt) await api(qrPath, { method: "DELETE" })
      return saved.method
    },
  })
  const initialKind: Kind = method && method.kind !== "link" ? method.kind : "yape"
  const schema = useMemo(() => formSchemaOf(banks), [banks])
  const form = useAppForm({
    defaultValues: {
      kind: initialKind,
      phone: method?.phone ?? null,
      holder: method?.holder ?? "",
      bankCode: method?.bankCode ?? "",
      accountNumber: method?.accountNumber ?? "",
      cci: method?.cci ? cciText(method.cci) : "",
      name: method?.kind === "other" ? method.name : "",
      typeCode: (method?.kind === "other" ? method.typeCode : "68") as PaymentTypeCode,
      collection: (method?.kind === "other" && method.collection === "on_delivery"
        ? "on_delivery"
        : "proof") as "proof" | "on_delivery",
      details:
        method?.kind === "other" || method?.kind === "cash" || method?.kind === "pos"
          ? method.details
          : "",
      isActive: method?.isActive ?? true,
      qr: null as QrChoice,
    },
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LISTS_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(storeId) }),
      ])
      toast.success(method ? "Guardado" : `${KINDS[value.kind].name}: agregado`)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const kind = values.kind
  const wallet = kind === "yape" || kind === "plin"

  // El CCI completo se juzga mientras se escribe (y al cambiar de banco), como error del campo: rojo
  // y `aria-invalid`. Uno a medias se dice al salir del campo o al guardar.
  useEffect(() => {
    if (kind !== "transfer" || !cciReady(values.cci)) return
    const issue = cciIssue(values.cci, values.bankCode, banks)
    if (issue) addSubmitErrors(form, { cci: issue })
    else clearSubmitErrors(form, (name) => name === "cci")
  }, [form, kind, values.cci, values.bankCode, banks])

  return (
    <FormDrawer
      {...surface}
      open
      title={method ? method.name : "Agregar forma de cobro"}
      description={method ? whoConfirms(method) : "Lo que confirma una persona de tu equipo."}
      onClose={onClose}
      submitLabel="Guardar"
    >
      <FieldGroup className="gap-5">
        {method ? null : (
          <form.AppField name="kind">
            {(field) => (
              <field.Group legend="¿Cómo te paga?">
                {(control) => (
                  <RadioChips
                    id={control.id}
                    aria-label="¿Cómo te paga?"
                    aria-describedby={control.describedBy}
                    value={field.state.value}
                    options={KIND_OPTIONS}
                    onChange={(next) => field.handleChange(next)}
                  />
                )}
              </field.Group>
            )}
          </form.AppField>
        )}

        {wallet ? (
          <>
            <form.AppField name="phone">
              {(field) => (
                <field.PhoneField
                  label="Celular"
                  defaultCountry="PE"
                  countries={["PE"]}
                  description={`El número con el que cobras en ${KINDS[kind].name}.`}
                />
              )}
            </form.AppField>
            <form.AppField name="holder">
              {(field) => (
                <field.TextField
                  label="A nombre de"
                  maxLength={80}
                  placeholder="Rosa Quispe M."
                  description={`Como aparece en ${KINDS[kind].name}: la clienta lo compara antes de pagar.`}
                />
              )}
            </form.AppField>
            <form.AppField name="qr">
              {(field) => (
                <field.Control
                  label="Tu QR"
                  description={
                    kind === "yape"
                      ? "Lo bajas en Yape › Mi QR. Suéltalo aquí o pégalo con Ctrl+V."
                      : "Lo bajas en tu app de Plin. Suéltalo aquí o pégalo con Ctrl+V."
                  }
                >
                  {(control) => (
                    <QrPicker
                      control={control}
                      storeId={storeId}
                      current={method?.qrAt ? { id: method.id, at: method.qrAt } : null}
                      value={field.state.value}
                      onChange={(next) => field.handleChange(next)}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
            <div className="flex flex-col gap-1.5 rounded-lg bg-surface-muted px-4 py-3">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Así lo recibe la clienta
              </span>
              <p className="text-sm">
                {walletPreview(kind, values.phone, values.holder, money(14100, currency))}
              </p>
              <p className="text-xs text-muted-foreground">
                Tu QR queda guardado: Sofi lo enviará cuando el chat por WhatsApp esté conectado.
              </p>
            </div>
          </>
        ) : null}

        {kind === "transfer" ? (
          <>
            <form.AppField name="bankCode">
              {(field) => (
                <field.SelectField
                  label="Banco"
                  placeholder="Elige tu banco"
                  options={banks.map((bank) => ({ value: bank.code, label: bank.name }))}
                />
              )}
            </form.AppField>
            <form.AppField name="accountNumber">
              {(field) => (
                <field.TextField
                  label="Número de cuenta"
                  inputMode="numeric"
                  maxLength={30}
                  placeholder="191-2345678-0-12"
                />
              )}
            </form.AppField>
            <form.AppField
              name="cci"
              listeners={{
                onBlur: ({ value }) => {
                  const issue = cciIssue(value, form.getFieldValue("bankCode"), banks)
                  if (issue) addSubmitErrors(form, { cci: issue })
                },
              }}
            >
              {(field) => (
                <field.TextField
                  label="CCI (opcional)"
                  inputMode="numeric"
                  maxLength={26}
                  placeholder="002 191 002345678012 53"
                  description={
                    <CciHint value={field.state.value} bankCode={values.bankCode} banks={banks} />
                  }
                />
              )}
            </form.AppField>
            <form.AppField name="holder">
              {(field) => (
                <field.TextField
                  label="A nombre de"
                  maxLength={80}
                  placeholder="Rosa Quispe Mamani"
                  description="Como figura en el banco."
                />
              )}
            </form.AppField>
          </>
        ) : null}

        {kind === "other" ? (
          <>
            <form.AppField name="name">
              {(field) => (
                <field.TextField
                  label="Nombre"
                  maxLength={80}
                  description="Como lo dirá Sofi a la clienta, por ejemplo «Agente BCP»."
                />
              )}
            </form.AppField>
            <form.AppField name="typeCode">
              {(field) => (
                <field.SelectField
                  label="Con qué paga"
                  options={(Object.keys(PAYMENT_TYPES) as PaymentTypeCode[]).map((code) => ({
                    value: code,
                    label: PAYMENT_TYPES[code],
                  }))}
                />
              )}
            </form.AppField>
            <form.AppField name="collection">
              {(field) => (
                <field.Group legend="Cuándo paga">
                  {(control) => (
                    <RadioChips
                      id={control.id}
                      aria-label="Cuándo paga"
                      value={field.state.value}
                      options={[
                        { value: "proof", label: "Antes, con captura" },
                        { value: "on_delivery", label: "Al recibir" },
                      ]}
                      onChange={(next) => field.handleChange(next)}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
          </>
        ) : null}

        {kind === "other" || kind === "cash" || kind === "pos" ? (
          <form.AppField name="details">
            {(field) => (
              <field.TextareaField
                label={kind === "other" ? "Lo que envía Sofi para pagar" : "Nota para Sofi"}
                rows={2}
                maxLength={kind === "other" ? 500 : 300}
                placeholder={
                  kind === "pos"
                    ? "Kevin lleva el POS de la tienda"
                    : kind === "cash"
                      ? "Solo en tus zonas de Lima, con tu repartidor"
                      : ""
                }
              />
            )}
          </form.AppField>
        ) : null}

        <form.AppField name="isActive">
          {() => (
            <ToggleField
              label={(on) => (on ? "Encendido: Sofi lo ofrece" : "Apagado: Sofi no lo ofrece")}
            />
          )}
        </form.AppField>
        {method ? (
          <Button
            type="button"
            variant="ghost"
            className="self-start text-danger"
            onClick={() => setRemoving(true)}
          >
            <Trash2 aria-hidden />
            Borrar
          </Button>
        ) : null}
      </FieldGroup>
      {removing && method ? (
        <DeleteDrawer
          storeId={storeId}
          method={method}
          onClose={() => setRemoving(false)}
          onDone={onClose}
        />
      ) : null}
    </FormDrawer>
  )
}

/**
 * La ayuda del CCI mientras se escribe: cuántos números lleva, o que está revisado. Lo que está mal
 * no va aquí: es el error del campo (`cciIssue`).
 */
function CciHint({ value, bankCode, banks }: { value: string; bankCode: string; banks: Bank[] }) {
  const digits = cciDigits(value).length
  if (cciCheck(value) === "ok" && !cciIssue(value, bankCode, banks))
    return (
      <span className="inline-flex items-center gap-1 text-success">
        <Check aria-hidden className="size-3.5" />
        20 números, con sus dígitos de control revisados.
      </span>
    )
  if (digits > 0 && digits < 20)
    return `Llevas ${digits} de 20 números. Para que te transfieran desde otro banco.`
  return "Para que te transfieran desde otro banco. Lo revisamos con sus dígitos de control."
}

/**
 * El QR: se suelta, se pega o se elige. No se encuadra (lo que baja la app ya es el QR): se achica
 * y se sube al guardar. Muestra el de antes hasta que se cambie o se quite.
 */
function QrPicker({
  control,
  storeId,
  current,
  value,
  onChange,
}: {
  control: { id: string; describedBy?: string; invalid: boolean }
  storeId: string
  current: { id: string; at: string } | null
  value: QrChoice
  onChange: (value: QrChoice) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const saved = useQuery({
    queryKey: ["qr", storeId, current?.id, current?.at],
    queryFn: () =>
      api<Blob>(
        `/api/stores/${storeId}/payment-methods/${current?.id}/qr?v=${encodeURIComponent(current?.at ?? "")}`,
        { as: "blob" },
      ),
    enabled: Boolean(current) && value === null,
  })
  const [savedUrl, setSavedUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!saved.data) return
    const url = URL.createObjectURL(saved.data)
    setSavedUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [saved.data])
  const take = async (file: File | undefined | null) => {
    if (!file) return
    setProblem(null)
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setProblem("Usa la imagen del QR en PNG, JPG o WebP.")
      return
    }
    try {
      const blob = file.size > 1_000_000 ? await shrinkPhoto(file) : file
      if (value && value !== "quitar") URL.revokeObjectURL(value.url)
      onChange({ blob, url: URL.createObjectURL(blob) })
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "No se pudo abrir esa imagen.")
    }
  }
  const shown = value && value !== "quitar" ? value.url : value === null ? savedUrl : null
  const hintId = useId()
  // Pegar (Ctrl+V) una imagen con el formulario abierto la toma como QR, salvo que se esté
  // escribiendo en un campo: así no hace falta apuntar a una zona.
  const takeRef = useRef(take)
  takeRef.current = take
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, [contenteditable='true']")) return
      const file = Array.from(event.clipboardData?.files ?? []).find((f) =>
        f.type.startsWith("image/"),
      )
      if (!file) return
      event.preventDefault()
      void takeRef.current(file)
    }
    document.addEventListener("paste", paste)
    return () => document.removeEventListener("paste", paste)
  }, [])
  return (
    <section
      id={control.id}
      aria-labelledby={hintId}
      aria-describedby={control.describedBy}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        void take(event.dataTransfer.files[0])
      }}
      className={cn(
        "flex items-center gap-4 rounded-xl border-2 border-dashed p-3",
        dragging
          ? "border-primary bg-primary-soft"
          : control.invalid
            ? "border-destructive"
            : "border-border",
      )}
    >
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          void take(event.target.files?.[0])
          event.target.value = ""
        }}
      />
      {shown ? (
        <img
          src={shown}
          alt="Tu QR"
          className="size-24 shrink-0 rounded-lg border bg-white object-contain p-1"
        />
      ) : (
        <span className="flex size-24 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <ImageUp aria-hidden className="size-7" />
        </span>
      )}
      <div className="flex min-w-0 flex-col gap-2">
        <p id={hintId} className="text-sm text-muted-foreground">
          {shown
            ? value && value !== "quitar"
              ? "Se guarda al tocar «Guardar»."
              : "Guardado en tu tienda."
            : "Suelta la imagen aquí o pégala."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
            {shown ? "Cambiar" : "Elegir imagen"}
          </Button>
          {shown ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onChange(current ? "quitar" : null)}
            >
              Quitar
            </Button>
          ) : (
            <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:inline-flex">
              <Clipboard aria-hidden className="size-3.5" />
              Ctrl+V
            </span>
          )}
        </div>
        {problem ? (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        ) : null}
      </div>
    </section>
  )
}

/** Borrar se confirma en un cajón: Sofi deja de ofrecerlo. */
function DeleteDrawer({
  storeId,
  method,
  onClose,
  onDone,
}: {
  storeId: string
  method: PaymentMethod
  onClose: () => void
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: () =>
      api(`/api/stores/${storeId}/payment-methods/${method.id}`, { method: "DELETE" }),
  })
  return (
    <FormDrawer
      open
      dock={false}
      title={`¿Borrar «${method.name}»?`}
      onClose={onClose}
      submitLabel="Borrar"
      isSubmitting={remove.isPending}
      error={remove.isError ? submitErrorMessage(remove.error) : null}
      onSubmit={(event) => {
        event.preventDefault()
        remove.mutate(undefined, {
          onSuccess: async () => {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: LISTS_KEY(storeId) }),
              queryClient.invalidateQueries({ queryKey: HOME_KEY(storeId) }),
            ])
            toast.success(`${method.name}: borrado`)
            onClose()
            onDone()
          },
        })
      }}
    >
      <p className="text-sm">
        Sofi deja de ofrecerlo y se borran sus datos{method.qrAt ? " y su QR" : ""}. Si solo es por
        un tiempo, mejor apágalo. Los pedidos que ya se cobraron así no cambian.
      </p>
    </FormDrawer>
  )
}

/* -------------------------------------------------------------------- la regla, al pie */

const RULES: { how: string; who: string; when: string }[] = [
  {
    how: "Con su link (Yape o tarjeta), antes o en la puerta",
    who: "La pasarela, sola",
    when: "Al instante",
  },
  { how: "Efectivo en la puerta", who: "El repartidor, al recibirlo", when: "Al instante" },
  {
    how: "Tarjeta con el POS de la tienda",
    who: "El repartidor, con la foto del voucher",
    when: "Al instante",
  },
  {
    how: "Yape, Plin o transferencia a la tienda",
    who: "Una persona de la tienda, con la captura",
    when: "Cuando la tienda confirma",
  },
]

function ConfirmTable() {
  return (
    <section
      aria-labelledby="cobros-regla"
      className="@container elevated overflow-hidden rounded-xl border bg-card"
    >
      <div className="px-5 py-4">
        <h2 id="cobros-regla" className="text-base font-semibold">
          Quién confirma cada pago
        </h2>
        <p className="text-sm text-muted-foreground">
          Sin pago confirmado no se entrega. Sofi ofrece primero el link, después Yape o Plin a tu
          número y al final pagar al recibir, solo donde tu entrega lo acepta.
        </p>
      </div>
      <table className="w-full border-t text-sm">
        <thead className="hidden bg-surface-muted text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground @2xl:table-header-group">
          <tr>
            <th scope="col" className="px-5 py-2.5">
              Cómo paga la clienta
            </th>
            <th scope="col" className="px-5 py-2.5">
              Quién lo confirma
            </th>
            <th scope="col" className="px-5 py-2.5">
              Cuándo se puede entregar
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {RULES.map((rule) => (
            <tr key={rule.how} className="flex flex-col gap-0.5 px-5 py-3 @2xl:table-row @2xl:p-0">
              <th scope="row" className="text-left font-medium @2xl:px-5 @2xl:py-3">
                {rule.how}
              </th>
              <td className="text-muted-foreground @2xl:px-5 @2xl:py-3 @2xl:text-foreground">
                <span className="@2xl:hidden">Lo confirma: </span>
                {rule.who}
              </td>
              <td className="text-muted-foreground @2xl:px-5 @2xl:py-3 @2xl:text-foreground">
                <span className="@2xl:hidden">Se entrega: </span>
                {rule.when}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
