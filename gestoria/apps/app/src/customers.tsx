import { Badge, Button, cn, FieldGroup, Skeleton, toast } from "@shared/ui"
import {
  DataTable,
  DataTableSkeleton,
  EmptyState,
  ErrorState,
  FilterBar,
  type FilterDef,
  FormDrawer,
  PageHeader,
  PageNotice,
  PersonAvatar,
  SkeletonRegion,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
  useListSearch,
  ViewTabs,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, Outlet, useNavigate, useParams, useSearch } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import {
  ArrowLeft,
  BookmarkPlus,
  MessageCircle,
  Plus,
  Repeat,
  SearchX,
  UserRound,
  Users,
  X,
} from "lucide-react"
import { useEffect, useId, useMemo, useState } from "react"
import { z } from "zod"
import {
  ArgosComputes,
  CustomerHistory,
  CustomerOrders,
  contactOf,
  SegBadge,
  SimilarQueue,
  useCustomerSheets,
  WhatWeKnow,
} from "./customer-sections"
import { api } from "./lib/api"
import {
  CUSTOMER_KEY,
  CUSTOMERS_KEY,
  type CustomerDetail,
  type CustomerFilters,
  type CustomerList,
  type CustomerSummary,
  channelsText,
  customerSearch,
  dayOf,
  filtersOf,
  GROUPS_KEY,
  groupNameOf,
  hasFilters,
  lastBoughtText,
  listQuery,
  owedText,
  plural,
  type SavedGroup,
  SEGMENT_IDS,
  SEGMENTS,
  sameFilters,
  saveGroupDescription,
  searchOfGroup,
  whatsappLink,
} from "./lib/customers"
import type { ConsentState } from "./lib/profile"
import { money } from "./lib/store"
import { toUrl } from "./lib/url-params"
import { ArgosKnows, CustomerCampaignsCard, FromArgos, WhenToWrite } from "./profile"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Clientes (entrega 4 de «gestorIA como odentIA», tablero 8): cada clienta con todos sus canales
 * y sus compras, como la ficha de la persona en odentIA, sin nada clínico. Cada pedido que se anota
 * o que arma Sofi se suma a su ficha. Que dos fichas sean la misma lo dice una persona: el mismo
 * teléfono o el mismo nombre solo lo sugieren («¿Es la misma clienta?»), y se puede separar.
 *
 * Lo calculado y los grupos (lienzo «Clientas con Argos», PR 2): cada noche Argos le calcula a cada
 * clienta su grupo, su gasto y lo que compra, con sus pedidos pagados; nadie la mueve a mano. La
 * lista se filtra por grupo, medida, categoría, distrito y promociones (en la dirección), y lo
 * elegido se guarda como grupo, que Argos pone al día solo.
 *
 * Lo ve todo el equipo que atiende: Dueño, Administrador y Ventas.
 */

/** «Promociones» en una fila: lo último que ella dijo, corto. */
const CONSENT_SHORT: Record<
  ConsentState,
  { label: string; variant: "success" | "destructive" | "outline" }
> = {
  yes: { label: "Acepta", variant: "success" },
  unsubscribed: { label: "Pidió que no", variant: "destructive" },
  no: { label: "Dijo que no", variant: "outline" },
  not_asked: { label: "Sin permiso", variant: "outline" },
}

/* ------------------------------------------------------------------------- la lista */

/** La lista y la ficha son dos páginas; la dirección de la lista (sus filtros) vale en las dos. */
export function CustomersLayout() {
  return <Outlet />
}

/** Lo que dice cada clienta debajo de su nombre, si el servidor no trae su línea. */
function lineOf(c: CustomerSummary): string {
  return c.whoLine || [channelsText(c.channels), c.lastZone].filter(Boolean).join(" · ")
}

/**
 * Clientes: cada clienta con el grupo que Argos le calculó. Pestañas por grupo con su cuenta,
 * filtros y orden en la dirección (se conservan al abrir una ficha y volver), «Tus grupos» y
 * «Guardar como grupo».
 */
export function CustomersIndex() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const search = customerSearch(raw)
  const filters = filtersOf(search)
  const query = listQuery(filters, search.q)
  const { setParam, setParams } = useListSearch()
  const list = useQuery({
    queryKey: [...CUSTOMERS_KEY(store.id), query],
    queryFn: () => api<CustomerList>(`/api/stores/${store.id}/customers${query}`),
    placeholderData: (previous) => previous,
  })
  const [comparing, setComparing] = useState(false)
  const [saving, setSaving] = useState(false)
  const customers = list.data?.customers ?? []
  const similar = list.data?.similar ?? 0
  const facets = list.data?.facets
  const measureLabel = list.data?.measureLabel || "Medida"
  const counts = facets?.segments ?? {}
  const total = SEGMENT_IDS.reduce((sum, id) => sum + (counts[id] ?? 0), 0)
  const filtered = hasFilters(filters)

  // Cada filtro con lo que hay en la tienda; lo elegido sigue en su lista aunque hoy no salga.
  const optionsOf = (values: string[] | undefined, chosen: string | undefined) =>
    [...new Set([...(values ?? []), ...(chosen ? [chosen] : [])])].map((value) => ({
      value,
      label: value,
    }))
  const filterDefs: FilterDef[] = [
    {
      key: "measure",
      label: measureLabel,
      type: "select" as const,
      options: optionsOf(facets?.measures, search.measure),
    },
    {
      key: "category",
      label: "Categoría",
      type: "select" as const,
      options: optionsOf(facets?.categories, search.category),
    },
    {
      key: "district",
      label: "Distrito",
      type: "select" as const,
      options: optionsOf(facets?.districts, search.district),
    },
  ].filter((def) => def.options.length > 0)
  filterDefs.push({
    key: "promotions",
    label: "Promociones",
    type: "select",
    options: [
      { value: toUrl("promotions", "yes"), label: "Aceptan promociones" },
      { value: "no", label: "No las reciben" },
    ],
  })

  const columns = useMemo<ColumnDef<CustomerSummary>[]>(
    () => [
      {
        id: "customer",
        header: "Clienta",
        meta: { view: { role: "title" } },
        cell: ({ row }) => {
          const c = row.original
          const owes = owedText(c, store.currency)
          const line = lineOf(c)
          return (
            <span className="flex min-w-0 items-center gap-3">
              <PersonAvatar name={c.name} className="size-9" decorative />
              <span className="flex min-w-0 max-w-80 flex-col">
                <Link
                  to="/s/$id/customers/$customerId"
                  params={{ id: store.id, customerId: c.id }}
                  search={(previous: Record<string, unknown>) => previous}
                  className="truncate rounded-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
                >
                  {c.name}
                </Link>
                {line ? (
                  <span className="truncate text-xs text-muted-foreground">{line}</span>
                ) : null}
                {owes ? <span className="text-xs font-medium text-warning">{owes}</span> : null}
              </span>
            </span>
          )
        },
      },
      {
        id: "segment",
        header: "Grupo",
        meta: { view: { primary: true } },
        cell: ({ row }) =>
          row.original.segment ? (
            <SegBadge segment={row.original.segment} />
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "measure",
        header: measureLabel,
        meta: { view: { tableOnly: true } },
        cell: ({ row }) =>
          row.original.measure ? (
            <span className="tabular-nums">{row.original.measure}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "district",
        header: "Distrito",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => {
          // Solo el de su perfil: la zona de reparto de la tienda no es un distrito.
          const district = row.original.district
          return district ? (
            <span className="whitespace-nowrap">{district}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )
        },
      },
      {
        id: "purchases",
        header: "Compras",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => {
          const c = row.original
          const count = c.ordersCount ?? c.purchases
          return (
            <span className="flex flex-col whitespace-nowrap tabular-nums">
              <span>{plural(count, "compra", "compras")}</span>
              {c.totalCents !== undefined && count > 0 ? (
                <span className="text-xs text-muted-foreground">
                  {money(c.totalCents, store.currency)}
                </span>
              ) : null}
            </span>
          )
        },
      },
      {
        id: "last_purchase",
        header: "Última compra",
        meta: { view: { primary: true } },
        cell: ({ row }) => {
          const c = row.original
          return (
            <span className="whitespace-nowrap tabular-nums">
              {c.lastBoughtDays !== undefined
                ? lastBoughtText(c.lastBoughtDays)
                : c.lastPurchaseAt
                  ? `La última ${dayOf(c.lastPurchaseAt, store.timeZone)}`
                  : "Sin compras"}
            </span>
          )
        },
      },
      {
        id: "promotions",
        header: "Promociones",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => {
          const consent = row.original.consent ? CONSENT_SHORT[row.original.consent] : null
          return consent ? (
            <Badge variant={consent.variant}>{consent.label}</Badge>
          ) : (
            <span className="text-muted-foreground">—</span>
          )
        },
      },
    ],
    [store.id, store.currency, store.timeZone, measureLabel],
  )
  const table = useReactTable({ data: customers, columns, getCoreRowModel: getCoreRowModel() })

  return (
    <>
      <StoreHeader
        title="Clientes"
        subtitle={
          facets ? (
            <FromArgos className="text-sm">
              {plural(total, "clienta", "clientas")} · Argos las perfila solo, con sus chats y sus
              pedidos pagados
            </FromArgos>
          ) : (
            "Cada clienta con sus compras, llegue por donde llegue."
          )
        }
        secondary={{
          label: "Guardar como grupo",
          icon: <BookmarkPlus aria-hidden />,
          disabled: !filtered,
          onClick: () => setSaving(true),
        }}
      />
      {similar > 0 ? (
        <PageNotice
          tone="aviso"
          label="Por mirar"
          action={
            <Button size="sm" variant="outline" onClick={() => setComparing(true)}>
              Comparar
            </Button>
          }
        >
          {similar === 1
            ? "Dos fichas podrían ser la misma clienta."
            : `${similar} parejas de fichas podrían ser la misma clienta.`}{" "}
          Lo decide una persona; no frena ninguna venta.
        </PageNotice>
      ) : null}
      {facets ? (
        <ViewTabs
          label="Grupo de la clienta"
          value={filters.segment ?? "todas"}
          onValueChange={(value) =>
            setParam("segment", value === "todas" ? undefined : toUrl("segment", value))
          }
          options={[
            { value: "todas", label: "Todas", count: total },
            ...SEGMENT_IDS.filter((id) => (counts[id] ?? 0) > 0 || filters.segment === id).map(
              (id) => ({ value: id, label: SEGMENTS[id].label, count: counts[id] ?? 0 }),
            ),
          ]}
        />
      ) : null}
      <FilterBar
        filters={filterDefs}
        sortOptions={[
          { value: toUrl("sort", "recent"), label: "Compró hace menos" },
          { value: toUrl("sort", "spent"), label: "Lo que gastó" },
        ]}
        searchLabel="Buscar en clientes"
        searchPlaceholder="Buscar por nombre o teléfono"
        searchPending={list.isFetching && !list.isPending}
        resetKeys={["q", "measure", "category", "district", "promotions"]}
      />
      <SavedGroups current={filters} onApply={(group) => setParams(searchOfGroup(group.filters))} />
      <section aria-label="Clientas" className="flex min-w-0 flex-col gap-3">
        {list.isPending ? <CustomersSkeleton /> : null}
        {list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : null}
        {list.data && customers.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="Ninguna clienta en este grupo"
              description="Con lo elegido no sale ninguna hoy. Argos la suma sola cuando alguna cumpla."
              actionLabel="Ver todas"
              onAction={() =>
                setParams({
                  segment: undefined,
                  measure: undefined,
                  category: undefined,
                  district: undefined,
                  promotions: undefined,
                  q: undefined,
                })
              }
            />
          ) : search.q ? (
            <EmptyState
              icon={UserRound}
              title={`Nadie coincide con «${search.q}»`}
              description="Busca por su nombre o por parte de su teléfono. Si es nueva, su ficha se abre al anotar su pedido."
            />
          ) : (
            <EmptyState
              icon={UserRound}
              title="Todavía no hay clientas"
              description="Cada pedido que anotas o que arma Sofi abre la ficha de su clienta. Las compras de antes de estrenar Clientes no se unen solas por el teléfono: siguen en Pedidos."
            />
          )
        ) : null}
        {customers.length > 0 ? (
          <DataTable
            table={table}
            isFetching={list.isFetching && !list.isPending}
            onRowClick={(c) =>
              void navigate({
                to: "/s/$id/customers/$customerId",
                params: { id: store.id, customerId: c.id },
                search: (previous: Record<string, unknown>) => previous,
              })
            }
          />
        ) : null}
        {list.data?.limited ? (
          <p className="text-xs text-muted-foreground">
            Se ven las {customers.length} con compras más recientes. Busca o filtra para encontrar a
            las demás.
          </p>
        ) : null}
      </section>
      {comparing ? <SimilarQueue onClose={() => setComparing(false)} /> : null}
      {saving ? (
        <SaveGroupSheet
          filters={filters}
          searching={Boolean(search.q)}
          onClose={() => setSaving(false)}
        />
      ) : null}
    </>
  )
}

/** Lo que se ve mientras llega la lista: la tabla (o las filas, en el teléfono) en su lugar. */
function CustomersSkeleton() {
  return <DataTableSkeleton columnCount={7} rowCount={6} label="Cargando clientes…" />
}

/**
 * «Tus grupos»: lo que la tienda guardó, cada uno un botón que aplica sus filtros (apretado si es
 * lo elegido ahora) y su «×» para quitarlo. Sin grupos, o si no se pudieron traer, no se dibuja:
 * la lista sigue igual.
 */
function SavedGroups({
  current,
  onApply,
}: {
  current: CustomerFilters
  onApply: (group: SavedGroup) => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const labelId = useId()
  const groups = useQuery({
    queryKey: GROUPS_KEY(store.id),
    queryFn: () => api<{ groups: SavedGroup[] }>(`/api/stores/${store.id}/customers/groups`),
    retry: false,
  })
  const remove = useMutation({
    mutationFn: (group: SavedGroup) =>
      api(`/api/stores/${store.id}/customers/groups/${group.id}`, { method: "DELETE" }),
    onSuccess: async (_data, group) => {
      await queryClient.invalidateQueries({ queryKey: GROUPS_KEY(store.id) })
      toast.success(`Grupo «${group.name}» quitado. Las clientas siguen igual.`)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const list = groups.data?.groups ?? []
  if (list.length === 0) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span id={labelId} className="text-sm text-muted-foreground">
        Tus grupos
      </span>
      <ul aria-labelledby={labelId} className="flex min-w-0 flex-wrap items-center gap-2">
        {list.map((group) => {
          const active = sameFilters(current, group.filters)
          const removing = remove.isPending && remove.variables?.id === group.id
          return (
            <li
              key={group.id}
              className={cn(
                "inline-flex max-w-full min-w-0 items-center rounded-full border bg-card",
                active && "border-accent bg-accent-soft",
              )}
            >
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={active}
                className="min-w-0 rounded-full max-md:min-h-11"
                onClick={() => onApply(group)}
              >
                <Users aria-hidden />
                <span className="truncate">{group.name}</span>
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="mr-0.5 rounded-full max-md:size-11"
                aria-label={`Quitar el grupo «${group.name}»`}
                disabled={removing}
                onClick={() => remove.mutate(group)}
              >
                <X aria-hidden />
              </Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * «Guardar como grupo»: lo elegido en la lista, con un nombre. No es una lista fija: Argos lo pone
 * al día solo (entra quien cumpla, sale quien no). La cuenta es la de lo que se guarda, los
 * filtros sin la búsqueda: sin búsqueda es la misma lista que se ve.
 */
function SaveGroupSheet({
  filters,
  searching,
  onClose,
}: {
  filters: CustomerFilters
  searching: boolean
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const query = listQuery(filters)
  const counted = useQuery({
    queryKey: [...CUSTOMERS_KEY(store.id), query],
    queryFn: () => api<CustomerList>(`/api/stores/${store.id}/customers${query}`),
  })
  const save = useMutation({
    mutationFn: (body: { name: string; filters: CustomerFilters }) =>
      api<{ group: SavedGroup }>(`/api/stores/${store.id}/customers/groups`, {
        method: "POST",
        body,
      }),
  })
  const form = useAppForm({
    defaultValues: { name: groupNameOf(filters) },
    validators: {
      onSubmit: z.object({
        name: z.string().trim().min(1, "Escribe su nombre").max(60, "Hasta 60 letras"),
      }),
    },
    onSubmit: async ({ value }) => {
      const name = value.name.trim()
      await save.mutateAsync({ name, filters })
      await queryClient.invalidateQueries({ queryKey: GROUPS_KEY(store.id) })
      toast.success(`Grupo «${name}» guardado. Argos lo pone al día solo.`)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Guardar como grupo"
      description={saveGroupDescription({
        searching,
        count: counted.data?.customers.length,
        limited: counted.data?.limited,
      })}
      submitLabel="Guardar grupo"
      onClose={onClose}
    >
      <FieldGroup>
        <form.AppField name="name">
          {(field) => <field.TextField label="Nombre" maxLength={60} />}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/* ------------------------------------------------------------------------- la ficha */

export function CustomerPage() {
  const { store } = useStoreContext()
  const { customerId } = useParams({ strict: false }) as { customerId: string }
  const navigate = useNavigate()
  const detail = useQuery({
    queryKey: CUSTOMER_KEY(store.id, customerId),
    queryFn: async () =>
      (await api<{ customer: CustomerDetail }>(`/api/stores/${store.id}/customers/${customerId}`))
        .customer,
  })
  // Una ficha que quedó dentro de otra se ve como esa otra: es la misma clienta.
  const shown = detail.data?.id
  useEffect(() => {
    if (shown && shown !== customerId)
      void navigate({
        to: "/s/$id/customers/$customerId",
        params: { id: store.id, customerId: shown },
        search: (previous: Record<string, unknown>) => previous,
        replace: true,
      })
  }, [shown, customerId, navigate, store.id])

  return (
    <>
      {/* Vuelve a la lista como estaba: sus filtros van en la dirección. */}
      <Link
        to="/s/$id/customers"
        params={{ id: store.id }}
        search={(previous: Record<string, unknown>) => previous}
        className="-mb-3 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:min-h-0"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Clientes
      </Link>
      {detail.isPending ? <CustomerSkeleton /> : null}
      {detail.isError ? (
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      ) : null}
      {detail.data ? <CustomerCard customer={detail.data} /> : null}
    </>
  )
}

/** La ficha mientras llega: el encabezado y las dos columnas, en su lugar. */
function CustomerSkeleton() {
  return (
    <SkeletonRegion message="Abriendo su ficha…" className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-8 w-56 max-w-full" />
        <Skeleton className="h-5 w-72 max-w-full" />
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_27rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Skeleton className="h-64 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Skeleton className="h-56 rounded-xl" />
          <Skeleton className="h-36 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      </div>
    </SkeletonRegion>
  )
}

/** La ficha entera en su página: encabezado con «Escribirle» y sus apartados en dos columnas. */
function CustomerCard({ customer }: { customer: CustomerDetail }) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const sheets = useCustomerSheets(customer, {
    onOrderCreated: (orderId) =>
      void navigate({ to: "/s/$id/orders/$orderId", params: { id: store.id, orderId } }),
    // Si quedó dentro de otra, se va a esa.
    onMerged: (keptId) =>
      void navigate({
        to: "/s/$id/customers/$customerId",
        params: { id: store.id, customerId: keptId },
        search: (previous: Record<string, unknown>) => previous,
        replace: true,
      }),
  })
  const write = whatsappLink(customer.phones, customer.country)
  const contact = contactOf(customer)
  const computed = customer.computed ?? null
  const campaigns = customer.campaigns ?? null
  const order = {
    label: customer.repeat ? "Repetir pedido" : "Anotar un pedido",
    icon: customer.repeat ? <Repeat aria-hidden /> : <Plus aria-hidden />,
    onClick: sheets.order,
  }

  return (
    <article aria-label={`Ficha de ${customer.name}`} className="flex min-w-0 flex-col gap-5">
      <div className="flex min-w-0 flex-col gap-2">
        <PageHeader
          title={customer.name}
          subtitle={
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              {computed ? <SegBadge segment={computed.segment} /> : null}
              <span className="min-w-0 break-words text-foreground">
                {customer.whoLine || contact}
              </span>
            </span>
          }
          // «Escribirle» abre su WhatsApp en el celular (lo envía la persona); sin un teléfono que
          // se pueda leer, lo principal es anotarle un pedido.
          primary={
            write
              ? {
                  label: "Escribirle",
                  icon: <MessageCircle aria-hidden />,
                  // biome-ignore lint/a11y/useAnchorContent: el encabezado le pone el texto y el icono
                  render: <a href={write} target="_blank" rel="noopener noreferrer" />,
                }
              : order
          }
          secondary={write ? order : undefined}
        />
      </div>

      {customer.similar.map((other) => (
        <PageNotice
          key={other.id}
          tone="aviso"
          label="Por mirar"
          action={
            <Button size="sm" variant="outline" onClick={() => sheets.compare(other.id)}>
              Comparar
            </Button>
          }
        >
          «{other.name}»{other.phone ? ` (${other.phone})` : ""} podría ser la misma clienta.
        </PageNotice>
      ))}

      {/* En ancho, lo que Argos sabe y calcula y sus compras a la izquierda; sus campañas, cuándo
          escribirle y lo del equipo a la derecha. En el teléfono, una columna en ese mismo orden. */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_27rem]">
        <div className="flex min-w-0 flex-col gap-5">
          {customer.profile ? <ArgosKnows customer={customer} profile={customer.profile} /> : null}
          {computed ? <ArgosComputes computed={computed} campaigns={campaigns} /> : null}
          <CustomerOrders customer={customer} />
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          {campaigns ? (
            <CustomerCampaignsCard customerName={customer.name} campaigns={campaigns} />
          ) : null}
          {customer.profile ? (
            <WhenToWrite profile={customer.profile} campaigns={campaigns} />
          ) : null}
          <WhatWeKnow customer={customer} onEdit={sheets.edit} />
          <CustomerHistory customer={customer} onPick={sheets.pick} onSeparate={sheets.separate} />
        </div>
      </div>
      {sheets.sheets}
    </article>
  )
}
