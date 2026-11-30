import { Badge, Button, FieldGroup, Input, toast } from "@odentia/ui"
import {
  DatePickerButton,
  EmptyState,
  ErrorState,
  FormPanel,
  LoadingState,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useStore } from "@tanstack/react-form"
import { Plus, Tags } from "lucide-react"
import { useState } from "react"
import { useCatalog } from "./catalog"
import { api } from "./lib/api"
import { money, readMoney } from "./lib/store"
import { StoreHeader, useStoreContext } from "./stores"

type PromoKind = "percent" | "price" | "quantity"
interface Promo {
  id: string
  name: string
  kind: PromoKind
  value: number
  minQuantity: number
  startsAt: string
  endsAt: string
  endedAt: string | null
  flash: boolean
  items: { productId: string; name: string }[]
}
const titles = { active: "Activas", scheduled: "Programadas", ended: "Terminadas" } as const
function timing(p: Promo, now: number): keyof typeof titles {
  if (p.endedAt || Date.parse(p.endsAt) <= now) return "ended"
  return Date.parse(p.startsAt) > now ? "scheduled" : "active"
}
function followingDay(day: string) {
  const date = new Date(day + "T12:00:00Z")
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}
function PromoForm({ onClose, productId }: { onClose: () => void; productId: string | null }) {
  const { store } = useStoreContext()
  const catalog = useCatalog(store.id)
  const queryClient = useQueryClient()
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: store.timeZone }).format(new Date())
  const form = useAppForm({
    defaultValues: {
      name: "",
      selection: "chosen",
      category: "",
      items: productId ? [productId] : ([] as string[]),
      kind: "percent",
      amount: "20",
      min: "2",
      start: today,
      end: today,
      flash: false,
      from: "18:00",
      until: "21:00",
      limit: "",
      pay: "30",
    },
    onSubmit: async ({ value: v }) => {
      const items = products.filter(
        (p) =>
          v.selection === "all" ||
          (v.selection === "category"
            ? Boolean(v.category) && p.category === v.category
            : v.items.includes(p.id)),
      )
      if (!v.name.trim() || !items.length)
        throw new Error("Escribe el nombre y elige los productos.")
      const amount = v.kind === "percent" ? Number(v.amount) : readMoney(v.amount, store.currency)
      if (!amount || !Number.isInteger(amount)) throw new Error("Revisa el valor de la promoción.")
      await api(`/api/stores/${store.id}/promotions`, {
        method: "POST",
        body: {
          name: v.name,
          kind: v.kind,
          value: amount,
          minQuantity: v.kind === "quantity" ? Number(v.min) : 1,
          startsAt: v.start + "T" + (v.flash ? v.from : "00:00") + ":00",
          endsAt:
            (v.flash ? v.end : followingDay(v.end)) + "T" + (v.flash ? v.until : "00:00") + ":00",
          flash: v.flash,
          unitLimit: v.flash && v.limit ? Number(v.limit) : null,
          payMinutes: v.flash ? Number(v.pay) : null,
          items: items.map((p) => ({ productId: p.id })),
        },
      })
      await queryClient.invalidateQueries({ queryKey: ["promociones", store.id] })
      await queryClient.invalidateQueries({ queryKey: ["catalogo", store.id] })
      toast.success("Promoción guardada.")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const products = catalog.data?.products ?? []
  const field = (
    name: "amount" | "name" | "min" | "limit" | "from" | "until",
    label: string,
    type = "text",
  ) => <form.AppField name={name}>{(f) => <f.TextField label={label} type={type} />}</form.AppField>
  return (
    <>
      <StoreHeader title="Nueva promoción" />
      <FormPanel
        {...surface}
        title="Nueva promoción"
        submitLabel="Guardar"
        onClose={onClose}
        className="max-w-4xl rounded-xl border"
      >
        <FieldGroup>
          {field("name", "Nombre")}
          <form.AppField name="selection">
            {(f) => (
              <f.SelectField
                label="¿Qué productos?"
                options={[
                  { value: "chosen", label: "Los que elijo" },
                  { value: "category", label: "Una categoría" },
                  { value: "all", label: "Todo el catálogo" },
                ]}
              />
            )}
          </form.AppField>
          {values.selection === "category" && (
            <form.AppField name="category">
              {(f) => (
                <f.SelectField
                  label="Categoría"
                  options={[
                    ...new Set(products.flatMap((p) => (p.category ? [p.category] : []))),
                  ].map((c) => ({ label: c, value: c }))}
                />
              )}
            </form.AppField>
          )}
          {values.selection === "chosen" && (
            <form.AppField name="items">
              {(f) => (
                <fieldset className="grid max-h-64 gap-2 overflow-auto">
                  <legend className="mb-2 font-medium">Elige los productos</legend>
                  {products.map((p) => (
                    <label key={p.id} className="flex min-h-10 items-center gap-3">
                      <input
                        type="checkbox"
                        checked={f.state.value.includes(p.id)}
                        onChange={(e) =>
                          f.handleChange(
                            e.target.checked
                              ? [...f.state.value, p.id]
                              : f.state.value.filter((id) => id !== p.id),
                          )
                        }
                      />
                      {p.name}
                    </label>
                  ))}
                </fieldset>
              )}
            </form.AppField>
          )}
          {catalog.isError && (
            <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />
          )}
          <form.AppField name="kind">
            {(f) => (
              <f.SelectField
                label="¿Qué promoción?"
                options={[
                  { value: "percent", label: "Un porcentaje menos" },
                  { value: "price", label: "Precio especial" },
                  { value: "quantity", label: "Lleva más, paga menos" },
                ]}
              />
            )}
          </form.AppField>
          {values.kind === "quantity" && field("min", "Desde cuántas unidades", "number")}
          {field("amount", values.kind === "percent" ? "Cuánto menos (%)" : "Precio por unidad")}
          <div className="grid grid-cols-2 gap-3">
            {(["start", "end"] as const).map((key) => (
              <form.AppField key={key} name={key}>
                {(f) => (
                  <f.Control label={key === "start" ? "Desde" : "Hasta"}>
                    {(c) => (
                      <DatePickerButton
                        {...c.props}
                        value={f.state.value}
                        min={key === "end" ? values.start : undefined}
                        onChange={f.handleChange}
                      />
                    )}
                  </f.Control>
                )}
              </form.AppField>
            ))}
          </div>
          <form.AppField name="flash">
            {(f) => (
              <label className="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  checked={f.state.value}
                  onChange={(e) => f.handleChange(e.target.checked)}
                />
                Relámpago · con hora, contador y unidades contadas
              </label>
            )}
          </form.AppField>
          {values.flash && (
            <>
              <div className="grid grid-cols-2 gap-3">
                {field("from", "Hora de inicio", "time")}
                {field("until", "Hora de fin", "time")}
              </div>
              {field("limit", "Unidades en oferta (opcional)", "number")}
              <form.AppField name="pay">
                {(f) => (
                  <f.SelectField
                    label="Plazo para pagar"
                    options={["15", "30", "60"].map((n) => ({ value: n, label: n + " minutos" }))}
                  />
                )}
              </form.AppField>
            </>
          )}
        </FieldGroup>
      </FormPanel>
    </>
  )
}

export function PromotionsPage() {
  const { store } = useStoreContext()
  const qs = new URLSearchParams(location.search)
  const [adding, setAdding] = useState(qs.has("product"))
  const [tab, setTab] = useState<keyof typeof titles>("active")
  const [search, setSearch] = useState("")
  const canEdit = store.permissions.includes("settings")
  const list = useQuery({
    queryKey: ["promociones", store.id],
    queryFn: () => api<{ promotions: Promo[] }>(`/api/stores/${store.id}/promotions`),
    refetchInterval: 30000,
  })
  const rows = list.data?.promotions ?? []
  const date = (iso: string) =>
    new Intl.DateTimeFormat("es", {
      month: "short",
      day: "numeric",
      timeZone: store.timeZone,
    }).format(new Date(iso))
  const now = Date.now()
  if (adding && canEdit)
    return <PromoForm productId={qs.get("product")} onClose={() => setAdding(false)} />
  return (
    <>
      <StoreHeader
        title="Promociones"
        primary={
          canEdit
            ? { label: "Nueva promoción", icon: <Plus />, onClick: () => setAdding(true) }
            : undefined
        }
      />
      <div className="flex flex-wrap gap-2">
        {Object.entries(titles).map(([key, label]) => (
          <Button
            key={key}
            variant={key === tab ? "secondary" : "ghost"}
            aria-pressed={key === tab}
            onClick={() => setTab(key as keyof typeof titles)}
          >
            {label} · {rows.filter((p) => timing(p, now) === key).length}
          </Button>
        ))}
      </div>
      {list.isPending ? (
        <LoadingState message="Cargando promociones" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <>
          {rows.length > 10 && (
            <Input
              placeholder="Buscar promoción"
              aria-label="Buscar promoción"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          )}
          {rows.some((p) => timing(p, now) === tab) ? (
            <div className="divide-y rounded-xl border bg-card">
              {rows
                .filter(
                  (p) =>
                    timing(p, now) === tab && p.name.toLowerCase().includes(search.toLowerCase()),
                )
                .map((p) => (
                  <article
                    key={p.id}
                    className="grid gap-2 p-4 sm:grid-cols-[2fr_2fr_1fr_auto] sm:items-center"
                  >
                    <div>
                      <strong>{p.name}</strong>
                      <p className="text-sm text-muted-foreground">
                        {p.kind === "percent"
                          ? p.value + " % menos"
                          : p.kind === "quantity"
                            ? `Desde ${p.minQuantity}, cada uno a ${money(p.value, store.currency)}`
                            : `Precio especial ${money(p.value, store.currency)}`}
                      </p>
                    </div>
                    <span>
                      {p.items[0]?.name}
                      {p.items.length > 1 ? ` y ${p.items.length - 1} más` : ""}
                    </span>
                    <span>
                      {date(p.startsAt)} al {date(new Date(Date.parse(p.endsAt) - 1).toISOString())}
                    </span>
                    <Badge variant="secondary">
                      {p.flash
                        ? "Relámpago"
                        : tab === "active"
                          ? "Activa"
                          : tab === "scheduled"
                            ? "Programada"
                            : "Terminada"}
                    </Badge>
                  </article>
                ))}
            </div>
          ) : (
            <EmptyState icon={Tags} title={`Sin promociones ${titles[tab].toLowerCase()}`} />
          )}
        </>
      )}
    </>
  )
}
