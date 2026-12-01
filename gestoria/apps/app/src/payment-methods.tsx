import { Badge, Button, cn, FieldGroup, toast } from "@odentia/ui"
import { Switch } from "@odentia/ui/components/switch"
import {
  addSubmitErrors,
  clearSubmitErrors,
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
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  ImageUp,
  Plus,
  Trash2,
} from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { z } from "zod"
import { ToggleField } from "./fields"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import {
  GATEWAY_NAMES,
  GATEWAYS_KEY,
  type GatewaysStatus,
  gatewayIntegrationPath,
  gatewayMethodsOf,
  gatewayState,
} from "./lib/integrations"
import {
  ADVANCE_ON_FAILURE_OPTIONS,
  type OnDeliveryBody,
  type OnDeliveryScreen,
} from "./lib/on-delivery"
import {
  type AddKind,
  addKindOf,
  advanceSummaryText,
  type CobrosWarning,
  cciCheck,
  cciDigits,
  cciIssue,
  cciReady,
  cciText,
  cobrosWarnings,
  isWallet,
  KINDS,
  type LinkStatus,
  type PaymentMethod,
  phoneText,
  placesSummaryText,
  walletPreview,
  whoConfirms,
} from "./lib/payment-methods"
import { money } from "./lib/store"
import { FAILED_TRIP_TEXT } from "./lib/zones"
import { ON_DELIVERY_KEY, OnDeliveryRulesDrawer } from "./on-delivery"
import { shrinkPhoto } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Configuración › Cobros (lienzos «gestorIA · Cobros en tres formas» y «gestorIA · Cobros sin
 * país»): tres bloques numerados en el mismo orden en que Sofi ofrece:
 * 1. En línea (se confirma solo) — la clienta paga en la vitrina con la pasarela de la tienda: una
 *    sola, con su estado, o «Elige tu pasarela».
 * 2. Con captura (lo confirma una persona) — lo que agregó la tienda, por tipo: billetera (con el
 *    nombre que ella escribe), transferencia u otra. Sin filas fijas ni listas por país.
 * 3. Al recibir (lo anota quien entrega) — efectivo, POS o la billetera en la puerta, más las reglas.
 *
 * «Agregar forma de pago» pregunta primero el tipo. Dueño y Administrador editan (`settings`).
 * Ventas y Soporte abren la pantalla solo para mirar («Encendido»/«Apagado» en texto, sin
 * interruptores ni botones de configuración).
 */

interface Lists {
  payments: PaymentMethod[]
  /** Si el código interbancario es un CCI del Perú, que se revisa con sus dígitos. */
  checksCci: boolean
}

const LISTS_KEY = (storeId: string) => ["pagos-y-entregas", storeId]
const LINK_KEY = (storeId: string) => ["link-de-pago", storeId]

/** La sigla de cada pasarela en el bloque 1. */
const GATEWAY_BADGES: Record<GatewaysStatus["gateways"][number]["provider"], string> = {
  mercadopago: "MP",
  culqi: "CQ",
  izipay: "IZ",
  niubiz: "NB",
}

/** Abre «Agregar conexión» de Integraciones en las pasarelas. */
const CHOOSE_GATEWAY_SEARCH = { connect: "gateway" } as const

type EditingTarget = { method: PaymentMethod } | "add" | "add-wallet" | null

export function PaymentMethodsPage() {
  const { store } = useStoreContext()
  const canEdit = store.permissions.includes("settings")
  const lists = useQuery({
    queryKey: LISTS_KEY(store.id),
    queryFn: () => api<Lists>(`/api/stores/${store.id}/payments-and-delivery`),
  })
  const linkStatus = useQuery({
    queryKey: LINK_KEY(store.id),
    queryFn: () => api<LinkStatus>(`/api/stores/${store.id}/payment-link`),
  })
  const gateways = useQuery({
    queryKey: GATEWAYS_KEY(store.id),
    queryFn: () => api<GatewaysStatus>(`/api/stores/${store.id}/payment-gateways`),
  })
  const onDelivery = useQuery({
    queryKey: ON_DELIVERY_KEY(store.id),
    queryFn: () => api<OnDeliveryScreen>(`/api/stores/${store.id}/on-delivery-policy`),
  })

  const [editing, setEditing] = useState<EditingTarget>(null)
  const [configuringRules, setConfiguringRules] = useState(false)

  const payments = lists.data?.payments ?? []

  // Estado del bloque 1 (En línea): una sola pasarela, la que está en uso.
  const gatewayList = gateways.data?.gateways ?? []
  const activeGateway = gatewayList.find((item) => item.inUse) ?? gatewayList[0] ?? null
  const gatewayReady = activeGateway?.state === "conectada"
  const gatewayLive = Boolean(gatewayReady && activeGateway?.mode === "live")
  const linkMethod = linkStatus.data?.method ?? null
  const onlineActive = Boolean(gatewayLive && (linkMethod ? linkMethod.isActive : true))
  const gatewayMethodLists = activeGateway
    ? gatewayMethodsOf(activeGateway.provider, activeGateway.methods)
    : null
  // Las billeteras que la pasarela cobra en línea, por su nombre («yape», «plin»).
  const onlineWallets = new Set(
    onlineActive ? (gatewayMethodLists?.enabled.map((m) => m.id as string) ?? []) : [],
  )

  // Estado del bloque 2 (Con captura)
  const proofMethods = payments.filter((m) => m.collection === "proof")
  const proofActive = proofMethods.some((m) => m.isActive)
  const wallets = proofMethods.filter((m) => isWallet(m.kind))

  // Estado del bloque 3 (Al recibir): detecta por tipo además de `kind` para no duplicar filas
  // creadas por la API solo con `typeCode` ("10" efectivo, "48" POS), priorizando la fila activa.
  const isCashDoor = (m: PaymentMethod) =>
    m.collection === "on_delivery" && (m.kind === "cash" || m.typeCode === "10")
  const isPosDoor = (m: PaymentMethod) =>
    m.collection === "on_delivery" && (m.kind === "pos" || m.typeCode === "48")
  const cashMethod =
    payments.find((m) => isCashDoor(m) && m.isActive) ?? payments.find(isCashDoor) ?? null
  const posMethod =
    payments.find((m) => isPosDoor(m) && m.isActive) ?? payments.find(isPosDoor) ?? null
  const otherDoorMethods = payments.filter(
    (m) => m.collection === "on_delivery" && m.id !== cashMethod?.id && m.id !== posMethod?.id,
  )

  // Espera a que las cuatro lecturas estén resueltas para no mostrar avisos falsos mientras cargan.
  const warnings =
    onDelivery.data && lists.data && gateways.data && linkStatus.data
      ? cobrosWarnings({
          policy: onDelivery.data.policy,
          failedTrip: onDelivery.data.failedTrip,
          places: onDelivery.data.places,
          onlineActive,
          proofActive,
          hasCashOrPos: onDelivery.data.hasDoorMethod,
        })
      : []

  // Efectivo y POS son uno de cada uno: elegirlos otra vez abre el que ya está.
  const existingFor = (kind: AddKind) =>
    kind === "cash" ? cashMethod : kind === "pos" ? posMethod : null

  return (
    <>
      <StoreHeader
        title="Cobros"
        subtitle="Cómo te pagan tus clientas. Tú decides cuáles usas."
        primary={
          canEdit
            ? {
                label: "Agregar forma de pago",
                icon: <Plus aria-hidden />,
                onClick: () => setEditing("add"),
                disabled: !lists.data,
              }
            : undefined
        }
      />

      <OnlineBlock
        storeId={store.id}
        canEdit={canEdit}
        pending={linkStatus.isPending || gateways.isPending}
        error={linkStatus.isError ? linkStatus.error : gateways.isError ? gateways.error : null}
        onRetry={() => {
          void linkStatus.refetch()
          void gateways.refetch()
        }}
        gateway={activeGateway}
        gatewayLive={gatewayLive}
        methods={gatewayMethodLists}
        linkMethod={linkMethod}
      />

      <ProofBlock
        storeId={store.id}
        canEdit={canEdit}
        pending={lists.isPending}
        error={lists.isError ? lists.error : null}
        onRetry={() => void lists.refetch()}
        methods={proofMethods}
        onlineWallets={onlineWallets}
        onConfigure={(method) => setEditing({ method })}
        onAdd={() => setEditing("add")}
      />

      <OnDeliveryBlock
        storeId={store.id}
        currency={store.currency}
        canEdit={canEdit}
        listsPending={lists.isPending}
        listsError={lists.isError ? lists.error : null}
        onRetryLists={() => void lists.refetch()}
        screenQuery={onDelivery}
        cashMethod={cashMethod}
        posMethod={posMethod}
        otherDoorMethods={otherDoorMethods}
        wallets={wallets}
        onAddWallet={() => setEditing("add-wallet")}
        warnings={warnings}
        onConfigureMethod={(method) => setEditing({ method })}
        onConfigureRules={() => setConfiguringRules(true)}
      />

      <p className="text-sm text-muted-foreground">
        En las tres formas, el pedido se entrega solo con el pago completo confirmado.
      </p>

      {editing && lists.data ? (
        <PaymentForm
          key={typeof editing === "string" ? editing : editing.method.id}
          storeId={store.id}
          currency={store.currency}
          country={store.country}
          checksCci={lists.data.checksCci}
          method={typeof editing === "string" ? null : editing.method}
          initialKind={
            editing === "add"
              ? null
              : editing === "add-wallet"
                ? "wallet"
                : addKindOf(editing.method.kind)
          }
          existingFor={existingFor}
          onEditExisting={(method) => setEditing({ method })}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {configuringRules && onDelivery.data ? (
        <OnDeliveryRulesDrawer
          key={JSON.stringify([
            onDelivery.data.policy,
            onDelivery.data.failedTrip,
            onDelivery.data.places,
          ])}
          screen={onDelivery.data}
          onClose={() => setConfiguringRules(false)}
        />
      ) : null}
    </>
  )
}

/* ------------------------------------------------------------------- estructura de bloque */

function BlockFrame({
  id,
  headingId,
  number,
  title,
  pill,
  description,
  footer,
  children,
}: {
  id: string
  headingId: string
  number: 1 | 2 | 3
  title: string
  pill: ReactNode
  description?: string
  footer: string
  children: ReactNode
}) {
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className="elevated overflow-hidden rounded-xl border bg-card"
    >
      <div className="flex flex-col gap-2 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-3">
            <span
              aria-hidden
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-muted text-sm font-semibold text-foreground"
            >
              {number}
            </span>
            <h2 id={headingId} className="text-base font-semibold">
              {title}
            </h2>
          </div>
          {pill}
        </div>
        {description ? (
          <p className="text-sm text-muted-foreground sm:pl-10">{description}</p>
        ) : null}
      </div>
      <div className="border-t">{children}</div>
      <p className="border-t bg-surface-muted/40 px-5 py-3 text-xs text-muted-foreground">
        {footer}
      </p>
    </section>
  )
}

/* ------------------------------------------------------------------- bloque 1: En línea */

/**
 * La pasarela con que cobra la tienda y su estado, o «Elige tu pasarela» (lienzo «Cobros sin
 * país», tablero 04): una sola, sin pasarela de reserva ni dos listas. Elegir y cambiar se hace en
 * «Agregar conexión» de Integraciones.
 */
function OnlineBlock({
  storeId,
  canEdit,
  pending,
  error,
  onRetry,
  gateway,
  gatewayLive,
  methods,
  linkMethod,
}: {
  storeId: string
  canEdit: boolean
  pending: boolean
  error: Error | null
  onRetry: () => void
  gateway: GatewaysStatus["gateways"][number] | null
  gatewayLive: boolean
  methods: ReturnType<typeof gatewayMethodsOf> | null
  linkMethod: LinkStatus["method"]
}) {
  const name = gateway ? GATEWAY_NAMES[gateway.provider] : null
  const providerPath = gateway ? gatewayIntegrationPath(gateway.provider) : null
  const state = gateway ? gatewayState(gateway) : null
  const choose = (label: string, variant: "outline" | "ghost" = "outline") => (
    <Button
      variant={variant}
      size="sm"
      className="min-h-11"
      render={
        <Link
          to="/s/$id/settings/integrations"
          params={{ id: storeId }}
          search={CHOOSE_GATEWAY_SEARCH}
        />
      }
    >
      {label}
    </Button>
  )
  const page = (label: string) =>
    providerPath ? (
      <Button
        variant="outline"
        size="sm"
        className="min-h-11"
        render={<Link to={`/s/${storeId}${providerPath}`} />}
      >
        {label}
      </Button>
    ) : null

  return (
    <BlockFrame
      id="bloque-en-linea"
      headingId="cobro-en-linea"
      number={1}
      title="En línea"
      pill={<Badge variant="success">Se confirma solo</Badge>}
      footer='La clienta ve: su pedido en tu vitrina, con el botón "Pagar ahora". En la misma vitrina ve tus productos, arma su carrito y puede pedir más.'
    >
      <div className="flex flex-col gap-4 px-5 py-4">
        {pending && !error ? (
          <LoadingState message="Mirando cómo está tu pasarela…" />
        ) : error ? (
          <ErrorState error={error} onRetry={onRetry} />
        ) : !gateway || !name ? (
          <div className="flex flex-wrap items-center gap-3">
            <Mark text="?" />
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
              <p className="font-semibold">Elige tu pasarela</p>
              <p className="text-sm text-muted-foreground">
                Es la empresa que cobra por ti con tarjeta o billetera, y el pago queda confirmado
                solo. Mientras tanto, cobras con captura o al recibir.
              </p>
            </div>
            {canEdit ? choose("Elegir pasarela") : <Badge variant="outline">Apagado</Badge>}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <Mark text={GATEWAY_BADGES[gateway.provider]} />
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
                <p className="font-semibold">{name}</p>
                <p className="text-sm text-muted-foreground">
                  {state === "Se cayó"
                    ? "Dejó de responder."
                    : !gatewayLive
                      ? "Todavía no cobra de verdad: los pagos son de ensayo."
                      : methods && methods.enabled.length > 0
                        ? `La clienta puede pagar con: ${methods.enabled.map((m) => m.label).join(", ")}`
                        : "Cobra en línea."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Badge
                  variant={
                    state === "Se cayó" ? "destructive" : gatewayLive ? "success" : "warning"
                  }
                >
                  {state === "Se cayó" ? "Se cayó" : gatewayLive ? "Conectada" : "En prueba"}
                </Badge>
                {canEdit
                  ? page(
                      state === "Se cayó"
                        ? "Reconectar"
                        : gatewayLive
                          ? "Ver"
                          : "Terminar de conectar",
                    )
                  : null}
              </div>
            </div>

            {state === "Se cayó" ? (
              <p
                role="status"
                className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger"
              >
                <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>
                  Ahora no se puede pagar en línea. Sofi cobra con captura o al recibir hasta que la
                  reconectes. Los pedidos ya pagados no cambian.
                </span>
              </p>
            ) : !gatewayLive ? (
              <p className="text-sm text-muted-foreground">
                Sofi no ofrece el pago en línea hasta que salga de prueba. Mientras tanto, cobra con
                captura o al recibir.
              </p>
            ) : null}

            {gatewayLive && linkMethod ? (
              <div className="flex items-center justify-between gap-3 border-t pt-3 text-sm">
                <div className="flex flex-col">
                  <span className="font-medium">Ofrecer el pago en línea</span>
                  <span className="text-muted-foreground">Sofi lo ofrece primero.</span>
                </div>
                <ActiveSwitch
                  storeId={storeId}
                  method={{ ...linkMethod, name: "Ofrecer el pago en línea" }}
                  canEdit={canEdit}
                />
              </div>
            ) : null}

            {canEdit && gatewayLive ? (
              <div className="flex flex-wrap items-center gap-x-2 border-t pt-2 text-sm text-muted-foreground">
                <span>¿Quieres otra?</span>
                {choose("Cambiar de pasarela", "ghost")}
              </div>
            ) : null}
          </>
        )}
      </div>
    </BlockFrame>
  )
}

/* ------------------------------------------------------------------- bloque 2: Con captura */

function ProofBlock({
  storeId,
  canEdit,
  pending,
  error,
  onRetry,
  methods,
  onlineWallets,
  onConfigure,
  onAdd,
}: {
  storeId: string
  canEdit: boolean
  pending: boolean
  error: Error | null
  onRetry: () => void
  methods: PaymentMethod[]
  onlineWallets: ReadonlySet<string>
  onConfigure: (method: PaymentMethod) => void
  onAdd: () => void
}) {
  return (
    <BlockFrame
      id="bloque-con-captura"
      headingId="cobro-con-captura"
      number={2}
      title="Con captura"
      pill={<Badge variant="warning">Lo confirma una persona</Badge>}
      footer="La clienta recibe: tus datos y tu QR, y envía su captura."
    >
      {pending ? (
        <SkeletonRegion message="Cargando tus formas de cobro con captura">
          <div className="flex flex-col gap-3 px-5 py-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />
            ))}
          </div>
        </SkeletonRegion>
      ) : error ? (
        <div className="px-5 py-4">
          <ErrorState error={error} onRetry={onRetry} />
        </div>
      ) : (
        <>
          {methods.length > 0 ? (
            <ul className="flex flex-col divide-y">
              {methods.map((method) => (
                <ProofRow
                  key={method.id}
                  storeId={storeId}
                  method={method}
                  canEdit={canEdit}
                  onConfigure={() => onConfigure(method)}
                  notice={
                    isWallet(method.kind) &&
                    method.isActive &&
                    onlineWallets.has(method.name.trim().toLowerCase())
                      ? "También cobras con esta billetera en línea, que se confirma sola. Sofi ofrece primero el pago en línea en tu vitrina; esta queda de respaldo, con captura. Tú decides si dejas las dos."
                      : null
                  }
                />
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted-foreground">
              Todavía no agregas ninguna. Agrega tu billetera o tu cuenta de banco: tú escribes su
              nombre.
            </p>
          )}

          {canEdit ? (
            <div className="border-t px-3 py-2">
              <Button variant="ghost" className="min-h-11" onClick={onAdd}>
                <Plus aria-hidden />
                Agregar forma de pago
              </Button>
            </div>
          ) : null}
        </>
      )}
    </BlockFrame>
  )
}

function ProofRow({
  storeId,
  method,
  canEdit,
  onConfigure,
  notice,
}: {
  storeId: string
  method: PaymentMethod
  canEdit: boolean
  onConfigure: () => void
  notice?: string | null
}) {
  const type = KINDS[addKindOf(method.kind)].name
  const label = method.kind === "transfer" ? (method.bankName ?? method.name) : method.name
  return (
    <li className="flex flex-col gap-2.5 px-5 py-3.5">
      <div
        className={cn(
          "flex flex-wrap items-center gap-3",
          method.isActive ? null : "text-muted-foreground",
        )}
      >
        <Mark text={markOf(method)} className={method.isActive ? undefined : "opacity-50"} />
        <div className="flex min-w-0 flex-1 basis-44 flex-col">
          <span>
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {type}
            </span>{" "}
            <span className="font-semibold">{label}</span>
          </span>
          <span className="truncate text-sm text-muted-foreground">{lineOf(method)}</span>
        </div>
        <div className="flex items-center gap-3">
          {canEdit ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11"
              onClick={onConfigure}
              aria-label={`Editar ${type} ${label}`}
            >
              Editar
            </Button>
          ) : null}
          <ActiveSwitch
            storeId={storeId}
            method={{ ...method, name: `${type} ${label}` }}
            canEdit={canEdit}
          />
        </div>
      </div>
      {notice ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-soft-foreground"
        >
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{notice}</span>
        </p>
      ) : null}
    </li>
  )
}

/* ------------------------------------------------------------------- bloque 3: Al recibir */

function OnDeliveryBlock({
  storeId,
  currency,
  canEdit,
  listsPending,
  listsError,
  onRetryLists,
  screenQuery,
  cashMethod,
  posMethod,
  otherDoorMethods,
  wallets,
  onAddWallet,
  warnings,
  onConfigureMethod,
  onConfigureRules,
}: {
  storeId: string
  currency: string
  canEdit: boolean
  listsPending: boolean
  listsError: Error | null
  onRetryLists: () => void
  screenQuery: ReturnType<typeof useQuery<OnDeliveryScreen>>
  cashMethod: PaymentMethod | null
  posMethod: PaymentMethod | null
  otherDoorMethods: PaymentMethod[]
  /** Las billeteras de «Con captura»: la clienta también les paga en la puerta. */
  wallets: PaymentMethod[]
  onAddWallet: () => void
  warnings: CobrosWarning[]
  onConfigureMethod: (method: PaymentMethod) => void
  onConfigureRules: () => void
}) {
  const queryClient = useQueryClient()
  const togglePolicy = useMutation({
    mutationFn: (enabled: boolean) => {
      const current = screenQuery.data?.policy
      if (!current) throw new Error("Aún cargando la política")
      const body: OnDeliveryBody = { ...current, enabled }
      return api<OnDeliveryScreen>(`/api/stores/${storeId}/on-delivery-policy`, {
        method: "PUT",
        body,
      })
    },
    onSuccess: async (result, enabled) => {
      queryClient.setQueryData(ON_DELIVERY_KEY(storeId), result)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LISTS_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", storeId] }),
        queryClient.invalidateQueries({ queryKey: ["entregas-sofi", storeId] }),
      ])
      toast.success(
        enabled
          ? "Pago al recibir: encendido"
          : "Pago al recibir: apagado, Sofi pide el pago antes",
      )
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })

  const screen = screenQuery.data
  const enabledShown = togglePolicy.isPending
    ? Boolean(togglePolicy.variables)
    : (screen?.policy.enabled ?? true)

  const failureLabel = screen
    ? (ADVANCE_ON_FAILURE_OPTIONS.find((o) => o.value === screen.policy.advanceOnFailure)?.label ??
      screen.policy.advanceOnFailure)
    : null

  return (
    <BlockFrame
      id="bloque-al-recibir"
      headingId="cobro-al-recibir"
      number={3}
      title="Al recibir"
      description="La clienta paga en la puerta. Quien entrega anota lo que cobró y con qué. Con tu reparto o al recoger en tienda; por agencia no se cobra al recibir."
      pill={<Badge variant="outline">Lo anota quien entrega</Badge>}
      footer="La clienta sabe: cuánto paga en la puerta y, si pides adelanto, cuánto paga antes."
    >
      {screenQuery.isPending || listsPending ? (
        <SkeletonRegion message="Cargando el pago al recibir">
          <div className="flex flex-col gap-3 px-5 py-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-muted" />
            ))}
          </div>
        </SkeletonRegion>
      ) : screenQuery.isError || listsError ? (
        <div className="px-5 py-4">
          <ErrorState
            error={screenQuery.error ?? listsError}
            onRetry={() => {
              void screenQuery.refetch()
              onRetryLists()
            }}
          />
        </div>
      ) : screen ? (
        <div className="flex flex-col divide-y">
          <div className="flex items-center justify-between gap-3 px-5 py-4">
            <span className="text-sm font-semibold">Aceptar pago al recibir</span>
            {canEdit ? (
              <Switch
                className="after:-inset-y-3.5"
                checked={enabledShown}
                disabled={togglePolicy.isPending}
                onCheckedChange={(next) => togglePolicy.mutate(next)}
                aria-label={`Aceptar pago al recibir: ${enabledShown ? "encendido" : "apagado"}`}
              />
            ) : (
              <Badge variant="outline">{enabledShown ? "Encendido" : "Apagado"}</Badge>
            )}
          </div>

          {warnings.length > 0 ? (
            <div className="flex flex-col gap-2 px-5 py-3.5">
              {warnings.map((w) => (
                <div
                  key={w.id}
                  role="status"
                  className="flex flex-wrap items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2.5 text-sm text-warning-soft-foreground"
                >
                  <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <span>{w.message}</span>
                    {w.linkTo === "delivery" && canEdit ? (
                      <Link
                        to="/s/$storeId/settings/delivery"
                        params={{ storeId }}
                        className="font-medium underline underline-offset-2"
                      >
                        Ir a Entregas
                      </Link>
                    ) : null}
                    {w.linkTo === "online_and_proof" ? (
                      <span className="inline-flex flex-wrap gap-3">
                        <a
                          href="#bloque-en-linea"
                          className="font-medium underline underline-offset-2"
                        >
                          Ver En línea
                        </a>
                        <a
                          href="#bloque-con-captura"
                          className="font-medium underline underline-offset-2"
                        >
                          Ver Con captura
                        </a>
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <div className={cn("flex flex-col gap-3 px-5 py-4", !enabledShown && "opacity-70")}>
            <h3 className="text-sm font-semibold">Con qué se paga en la puerta</h3>
            <ul className="flex flex-col divide-y rounded-lg border">
              <DoorMethodRow
                storeId={storeId}
                kind="cash"
                title="Efectivo"
                description="Se le pregunta con cuánto paga, para llevar su vuelto."
                method={cashMethod}
                canEdit={canEdit}
              />
              <DoorMethodRow
                storeId={storeId}
                kind="pos"
                title="Tarjeta con tu POS"
                description='La app le pide la foto del voucher. Si no puede tomarla, entrega igual y Caja ve "Sin foto del voucher" para revisarlo con tu POS.'
                method={posMethod}
                canEdit={canEdit}
              />
              {wallets.length > 0 ? (
                wallets.map((method) => (
                  <li key={method.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <Mark
                      text={markOf(method)}
                      className={method.isActive ? undefined : "opacity-50"}
                    />
                    <div className="flex min-w-0 flex-1 basis-44 flex-col gap-0.5">
                      <span className="font-medium">
                        {method.name} a tu número
                        {method.phone ? ` · ${phoneText(method.phone)}` : ""}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {method.isActive
                          ? "La clienta te paga en la puerta con esta billetera; quien entrega toma la foto de su captura y una persona la confirma antes de entregar. Se enciende y se apaga en «Con captura»."
                          : "Apagada en «Con captura»: tampoco se cobra en la puerta."}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      {canEdit ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          onClick={() => onConfigureMethod(method)}
                          aria-label={`Editar ${method.name}`}
                        >
                          Editar
                        </Button>
                      ) : null}
                      <Badge variant="outline">{method.isActive ? "Encendida" : "Apagada"}</Badge>
                    </div>
                  </li>
                ))
              ) : (
                <li className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Mark text={KINDS.wallet.badge} className="opacity-50" />
                  <div className="flex min-w-0 flex-1 basis-44 flex-col gap-0.5">
                    <span className="font-medium">Billetera a tu número</span>
                    <span className="text-xs text-muted-foreground">
                      Todavía no tienes una billetera. Agrégala y la clienta también podrá pagarte
                      con ella en la puerta.
                    </span>
                  </div>
                  {canEdit ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      onClick={onAddWallet}
                    >
                      <Plus aria-hidden />
                      Agregar billetera
                    </Button>
                  ) : (
                    <Badge variant="outline">Apagado</Badge>
                  )}
                </li>
              )}
              {otherDoorMethods.map((method) => (
                <li key={method.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Mark text={KINDS.other.badge} />
                  <div className="flex min-w-0 flex-1 basis-44 flex-col gap-0.5">
                    <span className="font-medium">{method.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {method.details || "Sin nota"}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    {canEdit ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11"
                        onClick={() => onConfigureMethod(method)}
                        aria-label={`Editar ${method.name}`}
                      >
                        Editar
                      </Button>
                    ) : null}
                    <ActiveSwitch storeId={storeId} method={method} canEdit={canEdit} />
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className={cn("flex flex-col gap-3 px-5 py-4", !enabledShown && "opacity-70")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Tus reglas del pago al recibir</h3>
              {canEdit ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  onClick={onConfigureRules}
                >
                  Configurar reglas
                </Button>
              ) : null}
            </div>
            <dl className="grid gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
              <dt className="text-muted-foreground max-sm:-mb-1.5">Adelanto</dt>
              <dd className="min-w-0">{advanceSummaryText(screen.policy)}</dd>

              <dt className="text-muted-foreground max-sm:-mb-1.5">Monto máximo</dt>
              <dd className="min-w-0">
                {screen.policy.maxCents !== null
                  ? `Hasta ${money(screen.policy.maxCents, currency)}`
                  : "Sin tope"}
              </dd>

              <dt className="text-muted-foreground max-sm:-mb-1.5">Para quién</dt>
              <dd className="min-w-0">
                {screen.policy.onlyReturning
                  ? "Solo para clientas con compras anteriores"
                  : "Para todas"}
              </dd>

              <dt className="text-muted-foreground max-sm:-mb-1.5">Zonas</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span>{placesSummaryText(screen.places)}</span>
                {canEdit ? (
                  <Link
                    to="/s/$storeId/settings/delivery"
                    params={{ storeId }}
                    className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline sm:min-h-0"
                  >
                    Cambiar en Entregas
                  </Link>
                ) : null}
              </dd>

              <dt className="text-muted-foreground max-sm:-mb-1.5">Si no lo recibe o no paga</dt>
              <dd className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>Viaje: {FAILED_TRIP_TEXT[screen.failedTrip]}</span>
                  {canEdit ? (
                    <Link
                      to="/s/$storeId/settings/delivery"
                      params={{ storeId }}
                      className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline sm:min-h-0"
                    >
                      Cambiar en Entregas
                    </Link>
                  ) : null}
                </span>
                {screen.policy.advance !== "none" && failureLabel ? (
                  <span className="text-muted-foreground">Adelanto: {failureLabel}</span>
                ) : null}
              </dd>
            </dl>
          </div>
        </div>
      ) : null}
    </BlockFrame>
  )
}

/** Efectivo o POS en la puerta: si la tienda todavía no tiene esa fila, encenderlo la crea. */
function DoorMethodRow({
  storeId,
  kind,
  title,
  description,
  method,
  canEdit,
}: {
  storeId: string
  kind: "cash" | "pos"
  title: string
  description: string
  method: PaymentMethod | null
  canEdit: boolean
}) {
  const queryClient = useQueryClient()
  const mark = KINDS[kind]
  const create = useMutation({
    mutationFn: () =>
      api(`/api/stores/${storeId}/payment-methods`, {
        method: "POST",
        body: { kind, details: "", isActive: true },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LISTS_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: ON_DELIVERY_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(storeId) }),
      ])
      toast.success(`${title}: encendido`)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <Mark text={mark.badge} className={method?.isActive ? undefined : "opacity-50"} />
      <div className="flex min-w-0 flex-1 basis-44 flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{description}</span>
      </div>
      {method ? (
        <ActiveSwitch storeId={storeId} method={{ ...method, name: title }} canEdit={canEdit} />
      ) : canEdit ? (
        <Switch
          className="after:-inset-y-3.5"
          checked={create.isPending}
          disabled={create.isPending}
          onCheckedChange={(next) => {
            if (next) create.mutate()
          }}
          aria-label={`${title}: ${create.isPending ? "encendido" : "apagado"}`}
        />
      ) : (
        <Badge variant="outline">Apagado</Badge>
      )}
    </li>
  )
}

/* ------------------------------------------------------------------- piezas compartidas */

/** La marca de cada forma: una sigla, sin colores de marca (los nombres los escribe la tienda). */
function Mark({ text, className }: { text: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-[11px] font-bold tracking-wide text-foreground",
        className,
      )}
    >
      {text}
    </span>
  )
}

/** La sigla de una forma guardada: la inicial de la billetera, o la del tipo. */
function markOf(method: PaymentMethod): string {
  if (isWallet(method.kind)) return method.name.trim().charAt(0).toUpperCase() || KINDS.wallet.badge
  return KINDS[addKindOf(method.kind)].badge
}

/** La línea de datos de cada forma: lo que verá la clienta, sin tener que abrirla. */
function lineOf(method: PaymentMethod): string {
  if (isWallet(method.kind))
    return [
      method.phone ? phoneText(method.phone) : null,
      method.alias ? `alias ${method.alias}` : null,
      method.holder,
      method.qrAt ? "con tu QR" : "sin QR",
    ]
      .filter(Boolean)
      .join(" · ")
  if (method.kind === "transfer")
    return [
      method.accountNumber ? `Cuenta ${method.accountNumber}` : null,
      method.cci
        ? `${/^\d{20}$/.test(method.cci) ? "CCI" : "Código"} ${cciText(method.cci)}`
        : "sin código interbancario",
      method.holder,
    ]
      .filter(Boolean)
      .join(" · ")
  return method.details || "Sin nota"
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
        queryClient.invalidateQueries({ queryKey: ON_DELIVERY_KEY(storeId) }),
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

/* ------------------------------------------------------ agregar: primero el tipo */

const PICK_ORDER: AddKind[] = ["wallet", "transfer", "cash", "pos", "other"]

/**
 * «Agregar forma de pago», paso 1: qué tipo de pago es, dentro del mismo cajón del formulario (así
 * no se cierra uno y se abre otro). Una lista de botones (con teclado y lector de pantalla); el pago
 * que se confirma solo es la pasarela, en Integraciones.
 */
function KindPicker({ storeId, onPick }: { storeId: string; onPick: (kind: AddKind) => void }) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h3 id={headingId} className="text-sm font-semibold">
        ¿Qué tipo de pago es?
      </h3>
      <ul className="flex flex-col divide-y rounded-lg border">
        {PICK_ORDER.map((kind) => (
          <li key={kind}>
            <button
              type="button"
              onClick={() => onPick(kind)}
              className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
            >
              <Mark text={KINDS[kind].badge} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{KINDS[kind].name}</span>
                <span className="text-sm text-muted-foreground">{KINDS[kind].hint}</span>
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        ¿Tarjeta o billetera que se confirma sola? Eso es el pago en línea:{" "}
        <Link
          to="/s/$id/settings/integrations"
          params={{ id: storeId }}
          search={CHOOSE_GATEWAY_SEARCH}
          className="font-medium text-primary underline underline-offset-2"
        >
          elige tu pasarela
        </Link>
        .
      </p>
    </section>
  )
}

/* ------------------------------------------------------ el formulario de cada tipo */

const formShape = z.object({
  name: z.string(),
  phone: z.string().nullable(),
  alias: z.string(),
  holder: z.string(),
  bankName: z.string(),
  accountNumber: z.string(),
  cci: z.string(),
  collection: z.enum(["proof", "on_delivery"]),
  details: z.string(),
  isActive: z.boolean(),
  qr: z.custom<QrChoice>(),
})
type FormValues = z.infer<typeof formShape>

/** Lo que falta o está mal, dicho en su campo al guardar (el CCI, solo si es del Perú). */
function formSchemaOf(kindOf: () => AddKind | null, checksCci: boolean) {
  return formShape.superRefine((v, ctx) => {
    const kind = kindOf()
    const need = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message })
    if (kind === "wallet") {
      if (!v.name.trim()) need("name", "Escribe el nombre de tu billetera")
      if (!v.phone && !v.alias.trim())
        need("phone", "Escribe el celular o el alias con el que cobras")
      if (!v.holder.trim()) need("holder", "Escribe a nombre de quién está, como aparece en la app")
    }
    if (kind === "transfer") {
      if (!v.bankName.trim()) need("bankName", "Escribe el nombre de tu banco")
      if (!v.accountNumber.trim()) need("accountNumber", "Escribe el número de cuenta")
      if (!v.holder.trim()) need("holder", "Escribe a nombre de quién está la cuenta")
      const issue = cciIssue(v.cci, checksCci)
      if (issue) need("cci", issue)
    }
    if (kind === "other" && !v.name.trim()) need("name", "Escribe cómo lo dirá Sofi")
  })
}

/** El QR elegido: una imagen nueva, quitar el que había, o dejarlo como está. */
type QrChoice = { blob: Blob; url: string } | "quitar" | null

/** Lo que va al servidor según el tipo: solo sus datos. «Otra» conserva su código de antes. */
function bodyOf(kind: AddKind, v: FormValues, method: PaymentMethod | null) {
  switch (kind) {
    case "wallet":
      return {
        kind,
        name: v.name,
        phone: v.phone,
        alias: v.alias,
        holder: v.holder,
        isActive: v.isActive,
      }
    case "transfer":
      return {
        kind,
        bankName: v.bankName,
        accountNumber: v.accountNumber,
        cci: cciDigits(v.cci),
        holder: v.holder,
        isActive: v.isActive,
      }
    case "cash":
    case "pos":
      return { kind, details: v.details, isActive: v.isActive }
    default:
      return {
        kind: "other",
        name: v.name,
        // Decisión 8: el código de «Con qué paga» queda por dentro; lo nuevo es «otro» (1).
        ...(method?.kind === "other" ? { typeCode: method.typeCode } : {}),
        collection: v.collection,
        details: v.details,
        isActive: v.isActive,
      }
  }
}

const SUBTITLES: Record<AddKind, string> = {
  wallet: "Lo confirma una persona con la captura.",
  transfer: "Lo confirma una persona con la constancia.",
  cash: "Lo cobra quien entrega.",
  pos: "Lo cobra quien entrega, con tu POS.",
  other: "Con tu propio texto.",
}

function PaymentForm({
  storeId,
  currency,
  country,
  checksCci,
  method,
  initialKind,
  existingFor,
  onEditExisting,
  onClose,
}: {
  storeId: string
  currency: string
  country: string | null
  checksCci: boolean
  method: PaymentMethod | null
  /** null: al agregar, primero se elige el tipo en este mismo cajón. Editar no cambia el tipo. */
  initialKind: AddKind | null
  /** Efectivo y POS son uno de cada uno: si ya está, se edita ese. */
  existingFor: (kind: AddKind) => PaymentMethod | null
  onEditExisting: (method: PaymentMethod) => void
  onClose: () => void
}) {
  const [kind, setKind] = useState<AddKind | null>(initialKind)
  const kindRef = useRef(kind)
  kindRef.current = kind
  const body = useRef<HTMLDivElement>(null)
  // Al elegir el tipo, el foco va a su primer campo; al volver a elegirlo, al primer tipo.
  useEffect(() => {
    if (method) return
    body.current
      ?.querySelector<HTMLElement>(kind ? "input:not([type=file]), textarea" : "button")
      ?.focus()
  }, [kind, method])
  const pick = (next: AddKind) => {
    const existing = existingFor(next)
    if (existing) onEditExisting(existing)
    else setKind(next)
  }
  // Los avisos de un tipo no siguen en otro (un CCI mal escrito no frena guardar una billetera).
  const changeKind = () => {
    clearSubmitErrors(form, () => true)
    for (const name of Object.keys(form.fieldInfo) as (keyof FormValues)[])
      form.setFieldMeta(name, (meta) => ({ ...meta, errorMap: {} }))
    setKind(null)
  }
  const queryClient = useQueryClient()
  const [removing, setRemoving] = useState(false)
  // Si se creó y falló después (subir el QR), el reintento cambia la misma: no crea otra.
  const created = useRef<string | null>(null)
  const wallet = kind === "wallet"
  const save = useMutation({
    mutationFn: async (value: FormValues) => {
      if (!kind) throw new Error("Elige el tipo de pago")
      const body = bodyOf(kind, value, method)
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
  const form = useAppForm({
    defaultValues: {
      name: method && (wallet || kind === "other") ? method.name : "",
      phone: method?.phone ?? null,
      alias: method?.alias ?? "",
      holder: method?.holder ?? "",
      // Una transferencia guardada por la imagen anterior mientras se desplegaba trae su banco solo
      // en el nombre («Transferencia BCP»).
      bankName: method?.bankName ?? method?.name.replace(/^Transferencia\s*/, "") ?? "",
      accountNumber: method?.accountNumber ?? "",
      cci: method?.cci ? cciText(method.cci) : "",
      collection: (kind === "other" && method?.collection === "on_delivery"
        ? "on_delivery"
        : "proof") as "proof" | "on_delivery",
      details: kind === "other" || kind === "cash" || kind === "pos" ? (method?.details ?? "") : "",
      isActive: method?.isActive ?? true,
      qr: null as QrChoice,
    },
    validators: { onSubmit: formSchemaOf(() => kindRef.current, checksCci) },
    onSubmit: async ({ value }) => {
      const saved = await save.mutateAsync(value)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LISTS_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: ON_DELIVERY_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(storeId) }),
      ])
      toast.success(method ? "Guardado" : `${saved.name}: agregada`)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)

  // El CCI completo se juzga mientras se escribe, como error del campo: rojo y `aria-invalid`.
  // Uno a medias se dice al salir del campo o al guardar. Solo en el Perú.
  useEffect(() => {
    if (kind !== "transfer" || !checksCci || !cciReady(values.cci)) return
    const issue = cciIssue(values.cci, checksCci)
    if (issue) addSubmitErrors(form, { cci: issue })
    else clearSubmitErrors(form, (name) => name === "cci")
  }, [form, kind, values.cci, checksCci])

  const title = !kind
    ? "Agregar forma de pago"
    : method
      ? `${KINDS[kind].name} · ${kind === "transfer" ? (method.bankName ?? method.name) : method.name}`
      : KINDS[kind].name

  return (
    <FormDrawer
      {...surface}
      open
      title={title}
      description={method ? whoConfirms(method) : kind ? SUBTITLES[kind] : "Primero elige el tipo."}
      hideSubmit={!kind}
      onClose={onClose}
      submitLabel="Guardar"
      cancelLabel="Cancelar"
      headerContent={
        kind && !method ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2 min-h-11 w-fit px-2"
            onClick={changeKind}
          >
            <ChevronLeft aria-hidden />
            Cambiar de tipo
          </Button>
        ) : undefined
      }
    >
      <div ref={body} className="contents">
        {kind ? null : <KindPicker storeId={storeId} onPick={pick} />}
        {kind ? (
          <FieldGroup className="gap-5">
            {wallet ? (
              <>
                <form.AppField name="name">
                  {(field) => (
                    <field.TextField
                      label="Nombre de la billetera"
                      maxLength={40}
                      placeholder="Por ejemplo: Yape"
                      description="Escríbelo como lo conocen tus clientas. Así lo dirá Sofi."
                    />
                  )}
                </form.AppField>
                <form.AppField name="phone">
                  {(field) => (
                    <field.PhoneField
                      label="Celular con el que cobras"
                      defaultCountry={(country ?? "PE") as "PE"}
                      description="Con el código de su país."
                    />
                  )}
                </form.AppField>
                <form.AppField name="alias">
                  {(field) => (
                    <field.TextField
                      label="Alias (opcional)"
                      maxLength={80}
                      description="Si tu billetera cobra con un alias. Basta el celular o el alias."
                    />
                  )}
                </form.AppField>
                <form.AppField name="holder">
                  {(field) => (
                    <field.TextField
                      label="A nombre de"
                      maxLength={80}
                      description="Como aparece en la app: la clienta lo compara antes de pagar."
                    />
                  )}
                </form.AppField>
                <form.AppField name="qr">
                  {(field) => (
                    <field.Control
                      label="Tu QR (opcional)"
                      description="La descargas en la app de tu billetera. Suéltala aquí o pégala con Ctrl+V."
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
                <Preview>
                  {walletPreview(
                    values.name,
                    values.phone,
                    values.alias,
                    values.holder,
                    money(14100, currency),
                  )}
                </Preview>
              </>
            ) : null}

            {kind === "transfer" ? (
              <>
                <form.AppField name="bankName">
                  {(field) => (
                    <field.TextField
                      label="Banco"
                      maxLength={80}
                      description="Escribe el nombre de tu banco."
                    />
                  )}
                </form.AppField>
                <form.AppField name="accountNumber">
                  {(field) => <field.TextField label="Número de cuenta" maxLength={34} />}
                </form.AppField>
                <form.AppField
                  name="cci"
                  listeners={{
                    onBlur: ({ value }) => {
                      const issue = cciIssue(value, checksCci)
                      if (issue) addSubmitErrors(form, { cci: issue })
                    },
                  }}
                >
                  {(field) => (
                    <field.TextField
                      label="Código interbancario (opcional)"
                      maxLength={42}
                      inputMode={checksCci ? "numeric" : undefined}
                      description={<CciHint value={field.state.value} checksCci={checksCci} />}
                    />
                  )}
                </form.AppField>
                <form.AppField name="holder">
                  {(field) => (
                    <field.TextField
                      label="A nombre de"
                      maxLength={80}
                      description="Como figura en el banco."
                    />
                  )}
                </form.AppField>
                <Preview>
                  {[
                    values.bankName.trim() || "Tu banco",
                    `cuenta ${values.accountNumber.trim() || "…"}`,
                    values.cci.trim()
                      ? `${checksCci ? "CCI" : "código interbancario"} ${values.cci.trim()}`
                      : null,
                    values.holder.trim() ? `a nombre de ${values.holder.trim()}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  . Mándame la constancia y te confirmo.
                </Preview>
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
                <form.AppField name="collection">
                  {(field) => (
                    <field.Group legend="Cuándo paga">
                      {(control) => (
                        <RadioChips
                          className="[&_label]:min-h-11"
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
                          ? "Solo en tus zonas, con tu repartidor"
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
                className="min-h-11 self-start text-danger"
                onClick={() => setRemoving(true)}
              >
                <Trash2 aria-hidden />
                Borrar
              </Button>
            ) : null}
          </FieldGroup>
        ) : null}
      </div>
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

/** Lo que recibe la clienta, mientras se escribe. */
function Preview({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg bg-surface-muted px-4 py-3">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Lo que recibe la clienta
      </span>
      <p className="text-sm">{children}</p>
    </div>
  )
}

/**
 * La ayuda del código interbancario mientras se escribe. En el Perú, cuántos números lleva o que
 * está revisado; lo que está mal no va aquí: es el error del campo (`cciIssue`). En otro país no
 * se revisa.
 */
function CciHint({ value, checksCci }: { value: string; checksCci: boolean }) {
  if (!checksCci)
    return "Para que te transfieran desde otro banco. Revísalo bien: así lo recibirá tu clienta."
  const digits = cciDigits(value).length
  if (cciCheck(value) === "ok")
    return (
      <span className="inline-flex items-center gap-1 text-success">
        <Check aria-hidden className="size-3.5" />
        Los dígitos están bien. Para que te transfieran desde otro banco.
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
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => input.current?.click()}
          >
            {shown ? "Cambiar" : "Elegir imagen"}
          </Button>
          {shown ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11"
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
        // Va dentro del formulario de la forma de pago: sin esto, «Borrar» también lo enviaría
        // (React lleva el submit por el portal) y pediría guardar lo que se acaba de borrar.
        event.stopPropagation()
        remove.mutate(undefined, {
          onSuccess: async () => {
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: LISTS_KEY(storeId) }),
              queryClient.invalidateQueries({ queryKey: ON_DELIVERY_KEY(storeId) }),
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
