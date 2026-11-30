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
import { AlertTriangle, Check, Clipboard, ImageUp, Plus, Trash2 } from "lucide-react"
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react"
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
} from "./lib/integrations"
import {
  ADVANCE_ON_FAILURE_OPTIONS,
  type OnDeliveryBody,
  type OnDeliveryScreen,
} from "./lib/on-delivery"
import {
  advanceSummaryText,
  type Bank,
  type CobrosWarning,
  cciCheck,
  cciDigits,
  cciIssue,
  cciReady,
  cciText,
  cobrosWarnings,
  KINDS,
  type LinkStatus,
  type PaymentKind,
  type PaymentMethod,
  phoneText,
  placesSummaryText,
  walletPreview,
  whoConfirms,
} from "./lib/payment-methods"
import { money, PAYMENT_TYPES, type PaymentTypeCode } from "./lib/store"
import { FAILED_TRIP_TEXT } from "./lib/zones"
import { ON_DELIVERY_KEY, OnDeliveryRulesDrawer } from "./on-delivery"
import { shrinkPhoto } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Configuración › Cobros (lienzo «gestorIA · Cobros en tres formas»): tres bloques numerados en el
 * mismo orden en que Sofi ofrece:
 * 1. En línea (se confirma solo) — la clienta paga en la vitrina con la pasarela de la tienda.
 * 2. Con captura (lo confirma una persona) — Yape, Plin o transferencia a los datos de la tienda.
 * 3. Al recibir (lo anota quien entrega) — efectivo, POS o Yape/Plin en la puerta, más las reglas.
 *
 * Dueño y Administrador editan (`settings`). Ventas y Soporte abren la pantalla solo para mirar
 * («Encendido»/«Apagado» en texto, sin interruptores ni botones de configuración).
 */

interface Lists {
  payments: PaymentMethod[]
  banks: Bank[]
}

const LISTS_KEY = (storeId: string) => ["pagos-y-entregas", storeId]
const LINK_KEY = (storeId: string) => ["link-de-pago", storeId]

type EditingTarget = { method: PaymentMethod } | { kind: Exclude<PaymentKind, "link"> } | null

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
  const banks = lists.data?.banks ?? []

  // Estado del bloque 1 (En línea)
  const gatewayList = gateways.data?.gateways ?? []
  const activeGateway = gatewayList.find((item) => item.inUse) ?? gatewayList[0] ?? null
  const gatewayReady = activeGateway?.state === "conectada"
  const gatewayLive = Boolean(gatewayReady && activeGateway?.mode === "live")
  const linkMethod = linkStatus.data?.method ?? null
  const onlineActive = Boolean(gatewayLive && (linkMethod ? linkMethod.isActive : true))
  const gatewayMethodLists = activeGateway
    ? gatewayMethodsOf(activeGateway.provider, activeGateway.methods)
    : null
  const yapeOnlineActive = Boolean(
    onlineActive && gatewayMethodLists?.enabled.some((m) => m.id === "yape"),
  )

  // Estado del bloque 2 (Con captura)
  const proofMethods = payments.filter((m) => m.collection === "proof")
  const proofActive = proofMethods.some((m) => m.isActive)
  const hasActiveWallet = proofMethods.some(
    (m) => m.isActive && (m.kind === "yape" || m.kind === "plin"),
  )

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
  const hasCashOrPos = payments.some((m) => m.isActive && (isCashDoor(m) || isPosDoor(m)))

  // Espera a que las cuatro lecturas estén resueltas para no mostrar avisos falsos mientras cargan.
  const warnings =
    onDelivery.data && lists.data && gateways.data && linkStatus.data
      ? cobrosWarnings({
          policy: onDelivery.data.policy,
          failedTrip: onDelivery.data.failedTrip,
          places: onDelivery.data.places,
          onlineActive,
          proofActive,
          hasCashOrPos,
        })
      : []

  return (
    <>
      <StoreHeader title="Cobros" />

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
        gatewayReady={Boolean(gatewayReady)}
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
        banks={banks}
        yapeOnlineActive={yapeOnlineActive}
        onConfigure={(target) => setEditing(target)}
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
        hasActiveWallet={hasActiveWallet}
        warnings={warnings}
        onConfigureMethod={(method) => setEditing({ method })}
        onConfigureRules={() => setConfiguringRules(true)}
      />

      <p className="text-sm text-muted-foreground">
        En las tres formas, el pedido se entrega solo con el pago completo confirmado.
      </p>

      {editing && lists.data ? (
        <PaymentForm
          storeId={store.id}
          currency={store.currency}
          banks={banks}
          method={"method" in editing ? editing.method : null}
          initialKind={"kind" in editing ? editing.kind : undefined}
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

function OnlineBlock({
  storeId,
  canEdit,
  pending,
  error,
  onRetry,
  gateway,
  gatewayReady,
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
  gatewayReady: boolean
  gatewayLive: boolean
  methods: ReturnType<typeof gatewayMethodsOf> | null
  linkMethod: LinkStatus["method"]
}) {
  const name = gateway ? GATEWAY_NAMES[gateway.provider] : null
  const providerPath = gateway ? gatewayIntegrationPath(gateway.provider) : null
  const stateLabel = !gateway
    ? null
    : !gatewayReady
      ? "Se cayó"
      : gateway.mode === "test"
        ? "Modo prueba"
        : "Conectado"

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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <p className="text-sm font-medium">Todavía no cobras en línea</p>
              <p className="text-sm text-muted-foreground">
                Conecta una pasarela para que el pago quede confirmado solo.
              </p>
            </div>
            {canEdit ? (
              <Button
                variant="outline"
                className="min-h-11"
                render={<Link to="/s/$storeId/settings/integrations" params={{ storeId }} />}
              >
                Conectar una pasarela en Integraciones
              </Button>
            ) : (
              <Badge variant="outline">Apagado</Badge>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium">
                  {gatewayLive ? `Cobras con: ${name} · Conectado` : `${name} · ${stateLabel}`}
                </p>
                {!gatewayLive ? (
                  <p className="text-sm text-muted-foreground">
                    Mientras tanto, cobras con captura o al recibir.
                  </p>
                ) : null}
              </div>
              {canEdit ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  render={<Link to="/s/$storeId/settings/integrations" params={{ storeId }} />}
                >
                  Cambiar de pasarela en Integraciones
                </Button>
              ) : !gatewayLive ? (
                <Badge variant="outline">Apagado</Badge>
              ) : !linkMethod ? (
                <Badge variant="outline">Encendido</Badge>
              ) : null}
            </div>

            {gatewayLive && methods ? (
              <div className="flex flex-col gap-2 rounded-lg bg-surface-muted/50 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">La clienta puede pagar con:</span>
                  {methods.enabled.map((item) => (
                    <Badge key={item.id} variant="outline">
                      {item.label}
                    </Badge>
                  ))}
                </div>
                {methods.disabled.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Apagadas: {methods.disabled.map((item) => item.label).join(", ")}
                  </p>
                ) : null}
                {canEdit && providerPath ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-ml-2 min-h-11 w-fit px-2"
                    render={<Link to={`/s/${storeId}${providerPath}`} />}
                  >
                    Elegir formas de pago
                  </Button>
                ) : null}
              </div>
            ) : null}

            {gatewayLive && linkMethod ? (
              <div className="flex items-center justify-between gap-3 border-t pt-3 text-sm">
                <span className="font-medium">Ofrecer el pago en línea</span>
                <ActiveSwitch
                  storeId={storeId}
                  method={{ ...linkMethod, name: "Ofrecer el pago en línea" }}
                  canEdit={canEdit}
                />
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
  banks,
  yapeOnlineActive,
  onConfigure,
}: {
  storeId: string
  canEdit: boolean
  pending: boolean
  error: Error | null
  onRetry: () => void
  methods: PaymentMethod[]
  banks: Bank[]
  yapeOnlineActive: boolean
  onConfigure: (target: EditingTarget) => void
}) {
  const yapes = methods.filter((m) => m.kind === "yape")
  const plins = methods.filter((m) => m.kind === "plin")
  const transfers = methods.filter((m) => m.kind === "transfer")
  const others = methods.filter(
    (m) => m.kind !== "yape" && m.kind !== "plin" && m.kind !== "transfer",
  )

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
          <ul className="flex flex-col divide-y">
            {yapes.length > 0 ? (
              yapes.map((method) => (
                <ProofRow
                  key={method.id}
                  storeId={storeId}
                  title="Yape a tu número"
                  method={method}
                  banks={banks}
                  canEdit={canEdit}
                  onConfigure={() => onConfigure({ method })}
                  notice={
                    yapeOnlineActive && method.isActive
                      ? "También cobras Yape en línea, que se confirma solo. Sofi ofrece primero el pago en línea en tu vitrina, como hoy; este queda de respaldo, con captura. Tú decides si dejas los dos."
                      : null
                  }
                />
              ))
            ) : (
              <PlaceholderProofRow
                kind="yape"
                title="Yape a tu número"
                canEdit={canEdit}
                onConfigure={() => onConfigure({ kind: "yape" })}
              />
            )}

            {plins.length > 0 ? (
              plins.map((method) => (
                <ProofRow
                  key={method.id}
                  storeId={storeId}
                  title="Plin a tu número"
                  method={method}
                  banks={banks}
                  canEdit={canEdit}
                  onConfigure={() => onConfigure({ method })}
                />
              ))
            ) : (
              <PlaceholderProofRow
                kind="plin"
                title="Plin a tu número"
                canEdit={canEdit}
                onConfigure={() => onConfigure({ kind: "plin" })}
              />
            )}

            {transfers.length > 0 ? (
              transfers.map((method) => (
                <ProofRow
                  key={method.id}
                  storeId={storeId}
                  title="Transferencia a tu cuenta"
                  method={method}
                  banks={banks}
                  canEdit={canEdit}
                  onConfigure={() => onConfigure({ method })}
                />
              ))
            ) : (
              <PlaceholderProofRow
                kind="transfer"
                title="Transferencia a tu cuenta"
                canEdit={canEdit}
                onConfigure={() => onConfigure({ kind: "transfer" })}
              />
            )}

            {others.map((method) => (
              <ProofRow
                key={method.id}
                storeId={storeId}
                title={method.name}
                method={method}
                banks={banks}
                canEdit={canEdit}
                onConfigure={() => onConfigure({ method })}
              />
            ))}
          </ul>

          {canEdit ? (
            <div className="border-t px-3 py-2">
              <Button
                variant="ghost"
                className="min-h-11"
                onClick={() => onConfigure({ kind: "yape" })}
              >
                <Plus aria-hidden />
                Agregar otra cuenta o número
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
  title,
  method,
  banks,
  canEdit,
  onConfigure,
  notice,
}: {
  storeId: string
  title: string
  method: PaymentMethod
  banks: Bank[]
  canEdit: boolean
  onConfigure: () => void
  notice?: string | null
}) {
  const mark = markOf(method, banks)
  const bankShort =
    method.kind === "transfer" ? banks.find((b) => b.code === method.bankCode)?.short : null
  const label = bankShort ? `${title} · ${bankShort}` : title
  return (
    <li className="flex flex-col gap-2.5 px-5 py-3.5">
      <div
        className={cn(
          "flex flex-wrap items-center gap-3",
          method.isActive ? null : "text-muted-foreground",
        )}
      >
        <Mark
          text={mark.badge}
          tone={mark.tone}
          className={method.isActive ? undefined : "opacity-50"}
        />
        <div className="flex min-w-0 flex-1 basis-44 flex-col">
          <span className="font-semibold">{label}</span>
          <span className="truncate text-sm text-muted-foreground">{lineOf(method, banks)}</span>
        </div>
        <div className="flex items-center gap-3">
          {canEdit ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11"
              onClick={onConfigure}
              aria-label={`Configurar ${label}`}
            >
              Configurar
            </Button>
          ) : null}
          <ActiveSwitch storeId={storeId} method={{ ...method, name: label }} canEdit={canEdit} />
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

function PlaceholderProofRow({
  kind,
  title,
  canEdit,
  onConfigure,
}: {
  kind: "yape" | "plin" | "transfer"
  title: string
  canEdit: boolean
  onConfigure: () => void
}) {
  const mark = KINDS[kind]
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3.5 text-muted-foreground">
      <Mark text={mark.badge} tone={mark.tone} className="opacity-45" />
      <div className="flex min-w-0 flex-1 basis-44 flex-col">
        <span className="font-semibold text-foreground">{title}</span>
        <span className="text-sm text-muted-foreground">Sin configurar</span>
      </div>
      <div className="flex items-center gap-3">
        {canEdit ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={onConfigure}
            aria-label={`Configurar ${title}`}
          >
            Configurar
          </Button>
        ) : null}
        <Badge variant="outline">Apagado</Badge>
      </div>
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
  hasActiveWallet,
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
  hasActiveWallet: boolean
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
              <li className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Mark text="Y/P" tone="bg-surface-muted text-foreground" />
                <div className="flex min-w-0 flex-1 basis-44 flex-col gap-0.5">
                  <span className="font-medium">Yape o Plin en la puerta</span>
                  <span className="text-xs text-muted-foreground">
                    Usa los números del bloque 2. Quien entrega toma la foto de la captura y una
                    persona la confirma antes de entregar.
                  </span>
                </div>
                <Badge variant="outline">{hasActiveWallet ? "Encendido" : "Apagado"}</Badge>
              </li>
              {otherDoorMethods.map((method) => (
                <li key={method.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <Mark text="+" tone="bg-surface-muted text-foreground" />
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
                      >
                        Configurar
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
      <Mark
        text={mark.badge}
        tone={mark.tone}
        className={method?.isActive ? undefined : "opacity-50"}
      />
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

/* ------------------------------------------------------ formulario de cuenta o número */

type Kind = Exclude<PaymentKind, "link">

const PROOF_KIND_OPTIONS: { value: Kind; label: string }[] = (
  ["yape", "plin", "transfer", "other"] as const
).map((kind) => ({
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
  initialKind: requestedKind,
  onClose,
}: {
  storeId: string
  currency: string
  banks: Bank[]
  method: PaymentMethod | null
  initialKind?: Kind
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
  const initialKind: Kind =
    method && method.kind !== "link" ? method.kind : (requestedKind ?? "yape")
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
        queryClient.invalidateQueries({ queryKey: ON_DELIVERY_KEY(storeId) }),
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
      title={method ? method.name : "Agregar cuenta o número"}
      description={method ? whoConfirms(method) : "Lo confirma una persona con la captura."}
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
                    className="[&_label]:min-h-11"
                    id={control.id}
                    aria-label="¿Cómo te paga?"
                    aria-describedby={control.describedBy}
                    value={field.state.value}
                    options={PROOF_KIND_OPTIONS}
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
            className="min-h-11 self-start text-danger"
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
