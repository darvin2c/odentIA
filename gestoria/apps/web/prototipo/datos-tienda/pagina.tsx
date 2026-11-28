import { Badge, Button, cn, toast } from "@odentia/ui"
import {
  ConfirmDialog,
  EmptyState,
  FormDrawer,
  PageHeader,
  PageShell,
  RadioChips,
  SectionNav,
  type SectionNavGroup,
  SubmitButton,
  useAppForm,
} from "@odentia/ui-patterns"
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Info,
  LoaderCircle,
  Lock,
  Settings,
  Sparkles,
} from "lucide-react"
import { type ReactNode, useEffect, useId, useState } from "react"
import { ROLE_PERMISSIONS } from "../../../api/src/permisos"
import {
  CONFIG_HOME_PATH,
  configEntryFor,
  configGroupsFor,
  configSectionOf,
  notYoursText,
  ONLY_YOURS_TEXT,
  seesSection,
} from "../../src/lib/configuracion"
import { RUBROS } from "../datos"
import { ir, useRuta } from "../ruta"
import {
  type CasoId,
  CASOS,
  cerrarAviso,
  consultaPadron,
  type Datos,
  dinero,
  EJEMPLO,
  errorPrefijo,
  errorRuc,
  guardarDatos,
  HORAS,
  IGV_PCT,
  MONEDAS,
  monedaDe,
  numeroEjemplo,
  PAISES,
  PRODUCTOS_CATALOGO,
  partirIgv,
  type Regimen,
  REGIMENES,
  rucValido,
  separaIgv,
  tipoRuc,
  useDatosGuardados,
} from "./modelo"

/* ───────────── El caso y el rol que se mira ───────────── */

export function useCaso(): CasoId {
  const q = useRuta().q.get("caso")
  return q === "empresa" || q === "nueva" ? q : "rosa"
}

type Mirada = "duenio" | "ventas" | "soporte"
function useMirada(): Mirada {
  const r = useRuta()
  return r.ventas ? "ventas" : r.q.get("ver") === "soporte" ? "soporte" : "duenio"
}

const asiento = (m: Mirada) => {
  const role = m === "ventas" ? "sales" : m === "soporte" ? "support" : "owner"
  return { role, permissions: [...ROLE_PERMISSIONS[role]] } as never as {
    role: "owner" | "sales" | "support"
    permissions: string[]
  }
}

/** Un enlace del prototipo que conserva el caso y quién mira. */
export function enlace(path: string, extra = ""): string {
  const r = location.hash.replace(/^#/, "")
  const q = new URLSearchParams(r.split("?")[1] ?? "")
  const keep = ["caso", "ver", "ventas"].flatMap((k) => (q.has(k) ? [`${k}=${q.get(k)}`] : []))
  const rubro = r.split("/")[1] || "calzado"
  const all = [...keep, extra].filter(Boolean).join("&")
  return `#/${rubro}${path}${all ? `?${all}` : ""}`
}
const A = ({ to, children }: { to: string; children: ReactNode }) => (
  <a
    href={enlace(to)}
    className="inline-flex min-h-11 items-center gap-1 rounded-md font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 sm:min-h-0"
  >
    {children}
  </a>
)

/* ───────────── El marco de Configuración (el de la app, con sus grupos) ───────────── */

const Enlace = ({
  to,
  className,
  children,
  title,
  onClick,
}: {
  to: string
  className?: string
  children: ReactNode
  title?: string
  onClick?: React.MouseEventHandler<HTMLAnchorElement>
}) => (
  <a href={enlace(to)} className={className} title={title} onClick={onClick}>
    {children}
  </a>
)

function Marco({ children }: { children: ReactNode }) {
  const mirada = useMirada()
  const ruta = useRuta()
  const seat = asiento(mirada)
  const visible = configGroupsFor(seat as never)
  const groups: SectionNavGroup[] = visible.map((g) => ({
    label: g.label,
    items: g.items.map((i) => ({ label: i.label, to: i.path })),
  }))
  const section = configSectionOf(ruta.path)
  const entry = configEntryFor(seat as never)
  const isHome = section?.path === CONFIG_HOME_PATH
  const home = configSectionOf(CONFIG_HOME_PATH)
  const hasHome = home !== null && seesSection(seat as never, home)
  useEffect(() => {
    if (isHome && section && !seesSection(seat as never, section) && entry) ir(entry.path)
  }, [isHome, section, seat, entry])
  const notYours = notYoursText(seat as never, section)
  const content =
    section && seesSection(seat as never, section) ? (
      children
    ) : (
      <>
        <PageHeader title="Configuración" />
        <EmptyState icon={Settings} title={notYours.title} description={notYours.description} />
      </>
    )
  const onlyYours =
    !hasHome && seat.role !== "support" ? (
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>{ONLY_YOURS_TEXT}</span>
      </p>
    ) : null
  return (
    <PageShell>
      <SectionNav
        label="Configuración"
        groups={groups}
        items={[]}
        pathname={ruta.path}
        LinkComponent={Enlace}
        className={cn(hasHome && "max-lg:min-h-0! max-lg:[&>nav]:hidden")}
      >
        <div className="flex flex-col gap-6">
          {hasHome && !isHome ? (
            <a
              href={enlace(CONFIG_HOME_PATH)}
              className="-mb-3 inline-flex min-h-11 w-fit items-center gap-1 rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 lg:hidden"
            >
              <ChevronLeft aria-hidden className="size-4" />
              Configuración
            </a>
          ) : null}
          {content}
          {onlyYours}
        </div>
      </SectionNav>
    </PageShell>
  )
}

/* ───────────── Configuración › portada: «Lo que falta» y las partes ───────────── */

export function PortadaConfig() {
  const mirada = useMirada()
  const caso = useCaso()
  const { datos } = useDatosGuardados(caso)
  const seat = asiento(mirada)
  const groups = configGroupsFor(seat as never).filter((g) => g.label !== "Resumen")
  const sinFiscal = datos.tieneRuc === null
  return (
    <Marco>
      <PageHeader title="Configuración" subtitle="Lo que falta para vender y cada parte de tu tienda." />
      <section aria-label="Lo que falta para vender" className="elevated flex flex-col gap-3 rounded-xl border bg-card p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Check className="size-4 text-success" aria-hidden />
          Tu tienda está lista para vender
        </h2>
        <p className="text-sm text-muted-foreground">
          Falta 0 de 5: Sofi, cobros, entregas, catálogo y datos básicos están hechos.
        </p>
        {sinFiscal ? (
          <div className="flex flex-col gap-2 border-t pt-3">
            <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Para vender más
            </span>
            <a
              href={enlace("/configuracion/datos")}
              className="flex min-h-11 items-center justify-between gap-3 rounded-lg text-sm hover:bg-muted"
            >
              <span>
                <b>Pon tu RUC o di que aún no lo tienes.</b> No frena tus ventas; con él, tus
                reportes separan el IGV.
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0" />
            </a>
          </div>
        ) : null}
      </section>
      <div className="flex flex-col gap-4 lg:hidden">
        {groups.map((g) => (
          <section key={g.label} aria-label={g.label} className="flex flex-col">
            <h2 className="px-1 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {g.label}
            </h2>
            {g.items.map((i) => (
              <a
                key={i.id}
                href={enlace(i.path)}
                className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-1 text-sm hover:bg-muted"
              >
                {i.label}
                <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
              </a>
            ))}
          </section>
        ))}
      </div>
    </Marco>
  )
}

/** Cualquier otra parte de Configuración: dentro del marco, pero fuera del prototipo. */
export function OtraParte() {
  const ruta = useRuta()
  const s = configSectionOf(ruta.path)
  return (
    <Marco>
      <EmptyState
        icon={Settings}
        title={`${s?.label ?? "Esta parte"} no es parte de este prototipo`}
        description="Este prototipo muestra solo Datos de la tienda."
        actionLabel="Ir a Datos de la tienda"
        onAction={() => ir("/configuracion/datos", { extra: location.hash.split("?")[1] ?? "" })}
      />
    </Marco>
  )
}

/* ───────────── Datos de la tienda ───────────── */

function Grupo({
  id,
  titulo,
  ayuda,
  children,
}: {
  id: string
  titulo: string
  ayuda?: ReactNode
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={id}
      className="elevated flex min-w-0 flex-col gap-5 rounded-xl border bg-card p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-base font-semibold">
          {titulo}
        </h2>
        {ayuda ? <p className="text-sm text-muted-foreground">{ayuda}</p> : null}
      </div>
      {children}
    </section>
  )
}

function Fila({
  label,
  value,
  children,
}: {
  label: string
  value?: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {value ? <span className="text-sm font-semibold">{value}</span> : null}
      {children ? <span className="text-sm text-muted-foreground">{children}</span> : null}
    </div>
  )
}

const sinCambios = (a: Datos, b: Datos) => (Object.keys(a) as (keyof Datos)[]).every((k) => a[k] === b[k])

export function DatosPage() {
  const caso = useCaso()
  const mirada = useMirada()
  const { datos, aviso } = useDatosGuardados(caso)
  const seat = asiento(mirada)
  const section = configSectionOf("/configuracion/datos")
  const ve = section ? seesSection(seat as never, section) : false
  return (
    <Marco>
      {ve ? (
        <>
          <PageHeader
            title="Datos de la tienda"
            subtitle="Quién eres, cómo te encuentran y cómo se cuentan tus ventas. Nada de esto es obligatorio para vender."
          />
          {aviso ? (
            <p
              role="status"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm"
            >
              <CircleAlert aria-hidden className="size-4 shrink-0 text-warning" />
              <span className="min-w-0 flex-1">{aviso}</span>
              <A to="/catalogo">Revisar mis precios</A>
              <button
                type="button"
                className="min-h-11 rounded-md px-2 text-sm font-medium hover:underline"
                onClick={() => cerrarAviso(caso)}
              >
                Entendido
              </button>
            </p>
          ) : null}
          {mirada === "soporte" ? (
            <Solo datos={datos} caso={caso} />
          ) : (
            <Formulario key={JSON.stringify(datos)} caso={caso} guardado={datos} />
          )}
        </>
      ) : null}
    </Marco>
  )
}

/** Soporte de gestorIA mira sin cambiar nada (ADR 0214). */
function Solo({ datos, caso }: { datos: Datos; caso: CasoId }) {
  const aj = CASOS[caso].ajeno
  return (
    <div className="flex max-w-2xl flex-col gap-5">
      <p className="flex items-start gap-2 rounded-xl border bg-muted/50 p-3 text-sm text-muted-foreground">
        <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
        Estás mirando como Soporte de gestorIA: ves lo que la tienda te deja ver y no cambias nada.
      </p>
      <Grupo id="s-negocio" titulo="Tu negocio">
        <Fila label="Nombre de la tienda" value={datos.name} />
        <Fila label="País y hora" value={`${PAISES.find((p) => p.value === datos.country)?.label} · ${HORAS.find((h) => h.value === datos.timeZone)?.label}`} />
      </Grupo>
      <Grupo id="s-imp" titulo="Impuestos">
        <Fila label="RUC" value={datos.tieneRuc === "si" ? `${datos.ruc} · ${datos.razonSocial}` : datos.tieneRuc === "no" ? "Todavía no tiene RUC" : "Sin decir"} />
        <Fila label="Régimen" value={datos.regimen ? REGIMENES[datos.regimen].label : "—"} />
      </Grupo>
      <Grupo id="s-mon" titulo="Moneda">
        <Fila label="Moneda de la tienda" value={monedaDe(datos.currency).label}>
          {aj.ventas > 0 ? `Fija: tiene ${aj.ventas} ventas.` : "Todavía sin ventas."}
        </Fila>
      </Grupo>
      <Grupo id="s-contacto" titulo="Contacto">
        <Fila label="WhatsApp de ventas" value={datos.whatsapp ?? "Sin poner"} />
        <Fila label="Correo" value={datos.email || "Sin poner"} />
      </Grupo>
      <Grupo id="s-pedidos" titulo="Pedidos">
        <Fila label="Número del pedido" value={numeroEjemplo(datos.prefijo)} />
      </Grupo>
    </div>
  )
}

/** Mira el RUC al escribirlo: con 11 cifras buenas, pide al padrón (simulado) y propone. */
function BuscaPadron({
  ruc,
  inicial,
  form,
  poner,
}: {
  ruc: string
  inicial: string
  form: { setFieldValue: (n: never, v: never) => void }
  poner: (e: "idle" | "buscando" | "hallado" | "no") => void
}) {
  useEffect(() => {
    const limpio = ruc.replace(/\s/g, "")
    if (limpio === inicial) {
      poner(inicial ? "hallado" : "idle")
      return
    }
    if (!rucValido(limpio)) {
      poner("idle")
      return
    }
    poner("buscando")
    const t = setTimeout(() => {
      const p = consultaPadron(limpio)
      if (p) {
        form.setFieldValue("razonSocial" as never, p.razonSocial as never)
        form.setFieldValue("direccionFiscal" as never, p.direccion as never)
        poner("hallado")
      } else poner("no")
    }, 900)
    return () => clearTimeout(t)
  }, [ruc, inicial, form, poner])
  return null
}

function Formulario({ caso, guardado }: { caso: CasoId; guardado: Datos }) {
  const id = useId()
  const aj = CASOS[caso].ajeno
  const rubro = CASOS[caso].rubro
  const [padron, setPadron] = useState<"idle" | "buscando" | "hallado" | "no">(
    guardado.ruc ? "hallado" : "idle",
  )
  const [ayudaRegimen, setAyudaRegimen] = useState(false)
  const [pendiente, setPendiente] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const puedeMoneda = aj.ventas === 0
  const form = useAppForm({
    defaultValues: guardado,
    onSubmit: async ({ value }) => {
      setError(null)
      if (value.tieneRuc === "si" && !value.regimen) {
        setError("Elige tu régimen: dime en cuál estás para saber si separo el IGV.")
        return
      }
      if (value.currency !== guardado.currency) {
        setPendiente(value)
        return
      }
      guardarDatos(caso, normaliza(value))
      toast.success("Datos de la tienda guardados")
    },
  })

  return (
    <>
      <form
        noValidate
        aria-label="Datos de la tienda"
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          void form.handleSubmit()
        }}
        className="flex max-w-2xl min-w-0 flex-col gap-5 max-sm:[&_input:not([type=radio])]:h-11 max-sm:[&_button[aria-haspopup]]:h-11 max-sm:[&_label]:min-h-11"
      >
        {/* ── Tu negocio ── */}
        <Grupo id={`${id}-negocio`} titulo="Tu negocio">
          <form.AppField name="name" validators={{ onBlur: ({ value }) => (value.trim() ? undefined : "Escribe el nombre de tu tienda") }}>
            {(field) => (
              <field.TextField
                label="Nombre de la tienda"
                id={`${id}-nombre`}
                maxLength={80}
                description={
                  <>
                    Así se llama en gestorIA. El nombre que ve tu clienta va en{" "}
                    <A to="/configuracion/marca">Tu marca</A>.
                  </>
                }
              />
            )}
          </form.AppField>
          <div className="grid gap-5 sm:grid-cols-2">
            <form.AppField name="country">
              {(field) => (
                <field.SelectField
                  label="País de tu tienda"
                  id={`${id}-pais`}
                  options={PAISES}
                  description="Con él sabemos qué impuestos aplican."
                />
              )}
            </form.AppField>
            <form.AppField name="timeZone">
              {(field) => (
                <field.SelectField
                  label="Hora de la tienda"
                  id={`${id}-zona`}
                  options={HORAS}
                  description="Con ella se cuentan «hoy» y «mañana»."
                />
              )}
            </form.AppField>
          </div>
        </Grupo>

        {/* ── Impuestos ── */}
        <form.Subscribe selector={(s) => s.values}>
          {(v) => (
            <Grupo
              id={`${id}-imp`}
              titulo="Impuestos"
              ayuda="Para que tus reportes y tus pedidos hablen como tu contador. Puedes vender igual sin esto."
            >
              <BuscaPadron ruc={v.ruc} inicial={guardado.ruc} form={form as never} poner={setPadron} />
              {v.country !== "PE" ? (
                <p className="flex items-start gap-2 text-sm text-muted-foreground">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  Por ahora gestorIA separa impuestos solo en Perú. Tus precios se muestran tal
                  cual los pones.
                </p>
              ) : (
                <Impuestos form={form} v={v} id={id} padron={padron} setAyuda={setAyudaRegimen} rubro={rubro} />
              )}
            </Grupo>
          )}
        </form.Subscribe>

        {/* ── Moneda ── */}
        <form.Subscribe selector={(s) => s.values.currency}>
          {(currency) => (
            <Grupo id={`${id}-moneda`} titulo="Moneda">
              {puedeMoneda ? (
                <>
                  <form.AppField name="currency">
                    {(field) => (
                      <field.SelectField
                        label="Moneda de tu tienda"
                        id={`${id}-moneda-sel`}
                        options={MONEDAS.map((m) => ({ value: m.code, label: m.label }))}
                        description={
                          aj.pruebas
                            ? `Puedes cambiarla porque todavía no vendes. Tus ${aj.pruebas} pedidos de prueba no cuentan.`
                            : "Puedes cambiarla porque todavía no vendes. Después de tu primera venta queda fija."
                        }
                      />
                    )}
                  </form.AppField>
                  {currency !== guardado.currency ? (
                    <p className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm">
                      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                      <span>
                        Tus precios <b>no se convierten solos</b>: {PRODUCTOS_CATALOGO[caso]} productos
                        que hoy dicen {monedaDe(guardado.currency).simbolo} 45 dirían{" "}
                        {monedaDe(currency).simbolo} 45. Te pediré que los revises.
                      </span>
                    </p>
                  ) : null}
                </>
              ) : (
                <Fila label="Moneda de tu tienda" value={monedaDe(guardado.currency).label}>
                  <span className="flex items-start gap-2">
                    <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <span>
                      Está fija porque ya tienes {aj.ventas} ventas. Cambiarla mezclaría tus ventas
                      en dos monedas y tus reportes y tu caja ya no cuadrarían. Si de verdad la
                      necesitas, pídelo desde <A to="/ayuda">Ayuda</A>.
                    </span>
                  </span>
                </Fila>
              )}
            </Grupo>
          )}
        </form.Subscribe>

        {/* ── Contacto ── */}
        <Grupo
          id={`${id}-contacto`}
          titulo="Contacto"
          ayuda="Lo que ve tu clienta para escribirte o encontrarte. Todo es opcional."
        >
          <form.AppField name="whatsapp">
            {(field) => (
              <field.PhoneField
                label="WhatsApp de ventas"
                id={`${id}-wa`}
                defaultCountry="PE"
                description="El número al que tu clienta te escribe. Se guarda con su código de país."
              />
            )}
          </form.AppField>
          <form.AppField
            name="email"
            validators={{
              onBlur: ({ value }) =>
                value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
                  ? "Ese correo no parece completo. Ejemplo: ventas@mitienda.pe"
                  : undefined,
            }}
          >
            {(field) => (
              <field.TextField
                label="Correo de la tienda"
                id={`${id}-correo`}
                type="email"
                autoComplete="email"
                inputMode="email"
              />
            )}
          </form.AppField>
          <div className="grid gap-5 sm:grid-cols-3">
            {(
              [
                ["instagram", "Instagram"],
                ["tiktok", "TikTok"],
                ["facebook", "Facebook"],
              ] as const
            ).map(([n, l]) => (
              <form.AppField key={n} name={n}>
                {(field) => (
                  <field.TextField
                    label={l}
                    id={`${id}-${n}`}
                    placeholder="@tutienda"
                    autoCapitalize="none"
                    autoCorrect="off"
                  />
                )}
              </form.AppField>
            ))}
          </div>
          <Fila label="Tienda física">
            {aj.tiendaFisica ? (
              <>
                <b className="text-foreground">{aj.tiendaFisica}</b>. Se cambia en{" "}
                <A to="/configuracion/entregas">Entregas › Recojo en tienda</A>.
              </>
            ) : (
              <>
                ¿Tus clientas recogen en un local? Ponlo en{" "}
                <A to="/configuracion/entregas">Entregas › Recojo en tienda</A>; aquí lo verás.
              </>
            )}
          </Fila>
          <Fila label="Horario de atención">
            <b className="text-foreground">{aj.horario}</b>. Es el mismo que usa Sofi para decir
            cuándo responde una persona. Se cambia en <A to="/configuracion/sofi">Sofi</A>.
          </Fila>
        </Grupo>

        {/* ── Pedidos ── */}
        <form.Subscribe selector={(s) => s.values.prefijo}>
          {(prefijo) => (
            <Grupo id={`${id}-pedidos`} titulo="Pedidos">
              <form.AppField
                name="prefijo"
                validators={{
                  onChange: ({ value }) => (value.length >= 2 ? errorPrefijo(value) : undefined),
                  onBlur: ({ value }) => errorPrefijo(value),
                }}
                listeners={{
                  onChange: ({ value, fieldApi }) => {
                    const up = value.toUpperCase().replace(/[^A-Z]/g, "")
                    if (up !== value) fieldApi.setValue(up)
                  },
                }}
              >
                {(field) => (
                  <field.TextField
                    label="Letras del número de pedido"
                    id={`${id}-prefijo`}
                    maxLength={4}
                    autoCapitalize="characters"
                    autoCorrect="off"
                    description={
                      guardado.prefijo === CASOS[caso].datos.prefijo && prefijo === guardado.prefijo
                        ? "Propuestas con las iniciales de tu tienda. Solo cambian los pedidos nuevos."
                        : "Solo cambian los pedidos nuevos; los que ya tienes conservan su número."
                    }
                  />
                )}
              </form.AppField>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                Así se verá un pedido:
                <Badge variant="soft" className="font-mono text-sm">
                  {numeroEjemplo(prefijo)}
                </Badge>
                <span className="text-muted-foreground">en el cobro, en el despacho y en lo que ve tu clienta.</span>
              </p>
              <Fila label="Cuánto dura un precio negociado" value="24 horas">
                Cuando Sofi acuerda un precio con tu clienta, vale 24 horas. Por ahora no se cambia.
              </Fila>
              <Fila label="Cambios y devoluciones">
                Se explican en <A to="/pedidos/politica">Política de cambios y devoluciones</A>.
              </Fila>
            </Grupo>
          )}
        </form.Subscribe>

        {/* ── Guardar una sola vez ── */}
        <form.Subscribe selector={(s) => ({ cambio: !sinCambios(s.values, guardado), enviando: s.isSubmitting })}>
          {({ cambio, enviando }) =>
            cambio ? (
              <section
                aria-label="Cambios sin guardar"
                className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl bg-foreground p-3 pl-4 text-background shadow-lg"
              >
                <span className="w-full text-sm font-medium sm:mr-auto sm:w-auto">
                  Tienes cambios sin guardar
                </span>
                {error ? (
                  <span role="alert" className="basis-full text-sm text-background/90 sm:order-first">
                    <CircleAlert aria-hidden className="mr-1.5 inline size-4" />
                    {error}
                  </span>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 flex-1 border-background/30 bg-transparent text-background hover:bg-background/10 hover:text-background sm:flex-none"
                  disabled={enviando}
                  onClick={() => {
                    form.reset()
                    setError(null)
                    setPadron(guardado.ruc ? "hallado" : "idle")
                  }}
                >
                  Descartar
                </Button>
                <SubmitButton type="submit" className="min-h-11 flex-1 sm:flex-none" pending={enviando}>
                  Guardar
                </SubmitButton>
              </section>
            ) : null
          }
        </form.Subscribe>
      </form>

      <FormDrawer
        open={ayudaRegimen}
        onClose={() => setAyudaRegimen(false)}
        title="¿Cuál es mi régimen?"
        description="Es la forma en que pagas tus impuestos. Si no lo sabes, pregúntale a tu contador o mira tu constancia de inscripción."
        onSubmit={(e) => {
          e.preventDefault()
          setAyudaRegimen(false)
        }}
        hideSubmit
        cancelLabel="Cerrar"
      >
        <ul className="flex flex-col gap-3 text-sm">
          {(Object.keys(REGIMENES) as Regimen[]).map((r) => (
            <li key={r} className="flex flex-col gap-1 rounded-xl border p-3">
              <b>{REGIMENES[r].label}</b>
              <span>{REGIMENES[r].corto}.</span>
              <span className="text-muted-foreground">
                {REGIMENES[r].igv ? `Cobras IGV (${IGV_PCT} %).` : "No cobras IGV aparte."}{" "}
                {REGIMENES[r].comprobantes}. {REGIMENES[r].quien}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">
          Los topes de ventas de cada régimen cambian cada año: confírmalos con tu contador o en
          SUNAT antes de decidir.
        </p>
      </FormDrawer>

      <ConfirmDialog
        open={pendiente !== null}
        title={`¿Cambiar la moneda a ${pendiente ? monedaDe(pendiente.currency).label : ""}?`}
        description={`Tus precios del catálogo no se convierten solos: ${PRODUCTOS_CATALOGO[caso]} productos conservan la misma cifra con otra moneda. Después de guardar te llevo a revisarlos. Todavía no tienes ventas, por eso puedes hacerlo.`}
        confirmLabel="Cambiar moneda"
        cancelLabel="Mejor no"
        onClose={() => setPendiente(null)}
        onConfirm={() => {
          if (!pendiente) return
          guardarDatos(
            caso,
            normaliza(pendiente),
            `La moneda ahora es ${monedaDe(pendiente.currency).label}. Revisa tus precios: ${PRODUCTOS_CATALOGO[caso]} productos conservan su cifra anterior.`,
          )
          setPendiente(null)
          toast.success("Moneda cambiada. Revisa tus precios.")
        }}
      />
    </>
  )
}

function normaliza(v: Datos): Datos {
  return {
    ...v,
    name: v.name.trim(),
    ruc: v.tieneRuc === "si" ? v.ruc.replace(/\s/g, "") : "",
    razonSocial: v.tieneRuc === "si" ? v.razonSocial : "",
    direccionFiscal: v.tieneRuc === "si" ? v.direccionFiscal : "",
    regimen: v.tieneRuc === "si" ? v.regimen : null,
    email: v.email.trim(),
  }
}

/* ───────────── Impuestos: la pregunta, el RUC, el régimen y cómo se verá ───────────── */

function Impuestos({
  form,
  v,
  id,
  padron,
  setAyuda,
  rubro,
}: {
  form: unknown
  v: Datos
  id: string
  padron: "idle" | "buscando" | "hallado" | "no"
  setAyuda: (b: boolean) => void
  rubro: keyof typeof RUBROS
}) {
  const f = form as never as {
    Field: React.ComponentType<{
      name: string
      children: (field: { state: { value: unknown }; handleChange: (v: never) => void }) => ReactNode
    }>
    AppField: React.ComponentType<Record<string, unknown>>
  }
  const tipo = tipoRuc(v.ruc)
  const opciones = (Object.keys(REGIMENES) as Regimen[]).filter((r) => !(r === "rus" && tipo === "empresa"))
  const regimen = v.tieneRuc === "si" ? v.regimen : null
  return (
    <>
      <div className="flex flex-col gap-2">
        <span id={`${id}-tiene`} className="text-sm font-medium">
          ¿Tienes RUC?
        </span>
        <f.Field name="tieneRuc">
          {(field) => (
            <RadioChips
              aria-labelledby={`${id}-tiene`}
              value={(field.state.value as "si" | "no" | null) ?? null}
              options={[
                { value: "no", label: "Todavía no tengo RUC" },
                { value: "si", label: "Sí, tengo RUC" },
              ]}
              onChange={(x) => field.handleChange(x as never)}
            />
          )}
        </f.Field>
        <span className="text-sm text-muted-foreground">
          Muchas tiendas empiezan sin RUC y venden igual. Cuando lo tengas, vuelve aquí.
        </span>
      </div>

      {v.tieneRuc === "si" ? (
        <>
          <f.AppField
            name="ruc"
            validators={{
              onChange: ({ value }: { value: string }) => errorRuc(value, false),
              onBlur: ({ value }: { value: string }) => errorRuc(value, true),
            }}
          >
            {(field: never) => {
              const F = field as never as { TextField: React.ComponentType<Record<string, unknown>> }
              return (
                <F.TextField
                  label="Tu RUC"
                  id={`${id}-ruc`}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={14}
                  placeholder="11 cifras"
                  description="Lo revisamos mientras escribes."
                />
              )
            }}
          </f.AppField>
          <div aria-live="polite" className="-mt-2 flex min-h-6 flex-wrap items-center gap-2 text-sm">
            {padron === "buscando" ? (
              <span className="flex items-center gap-2 text-muted-foreground">
                <LoaderCircle aria-hidden className="size-4 animate-spin" />
                Buscando en SUNAT…
              </span>
            ) : null}
            {tipo && padron !== "buscando" ? (
              <Badge variant="soft">{tipo === "persona" ? "Persona natural (RUC 10)" : "Empresa (RUC 20)"}</Badge>
            ) : null}
            {padron === "hallado" ? (
              <Badge variant="success">
                <Check aria-hidden /> Encontrado en SUNAT
              </Badge>
            ) : null}
            {padron === "no" ? (
              <span className="text-muted-foreground">
                El RUC es válido, pero no lo encontré en el padrón. Escribe tu razón social y tu
                dirección fiscal.
              </span>
            ) : null}
          </div>
          {padron === "hallado" || padron === "no" ? (
            <>
              <f.AppField name="razonSocial">
                {(field: never) => {
                  const F = field as never as { TextField: React.ComponentType<Record<string, unknown>> }
                  return (
                    <F.TextField
                      label="Razón social"
                      id={`${id}-razon`}
                      description={padron === "hallado" ? "Así figura en SUNAT. Corrígela si algo no es tuyo." : undefined}
                    />
                  )
                }}
              </f.AppField>
              <f.AppField name="direccionFiscal">
                {(field: never) => {
                  const F = field as never as { TextField: React.ComponentType<Record<string, unknown>> }
                  return (
                    <F.TextField
                      label="Dirección fiscal"
                      id={`${id}-dir`}
                      description="Solo la ve tu equipo. No sale en tu tienda ni se la mostramos a tus clientas."
                    />
                  )
                }}
              </f.AppField>
            </>
          ) : null}

          {rucValido(v.ruc) ? (
            <div className="flex flex-col gap-2">
              <span id={`${id}-reg`} className="text-sm font-medium">
                ¿En qué régimen estás?
              </span>
              <f.Field name="regimen">
                {(field) => (
                  <RadioChips
                    aria-labelledby={`${id}-reg`}
                    value={(field.state.value as Regimen | null) ?? null}
                    options={opciones.map((r) => ({ value: r, label: REGIMENES[r].label }))}
                    onChange={(x) => field.handleChange(x as never)}
                  />
                )}
              </f.Field>
              {tipo === "empresa" ? (
                <span className="text-sm text-muted-foreground">
                  Las empresas (RUC 20) no pueden estar en Nuevo RUS, por eso no aparece.
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => setAyuda(true)}
                className="inline-flex min-h-11 w-fit items-center gap-1 rounded-md text-sm font-medium text-primary underline-offset-4 hover:underline"
              >
                ¿No sabes cuál es el tuyo?
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      <Ejemplo regimen={v.tieneRuc === "no" ? "sin" : regimen} rubro={rubro} prefijo={v.prefijo} simbolo={monedaDe(v.currency).simbolo} />
    </>
  )
}

/* ───────────── «Así se verá»: el precio, el pedido y el reporte ───────────── */

export function Ejemplo({
  regimen,
  rubro,
  simbolo = "S/",
  prefijo = "CR",
  vacioDice = true,
}: {
  regimen: Regimen | "sin" | null
  rubro: keyof typeof RUBROS
  simbolo?: string
  prefijo?: string
  vacioDice?: boolean
}) {
  const ej = EJEMPLO[rubro]
  const envio = 10
  const total = (ej.precio + envio) * 100
  const { base, igv } = partirIgv(total)
  const sep = regimen !== "sin" && separaIgv(regimen)
  const repTotal = 1245000
  const rep = partirIgv(repTotal)
  if (!regimen && vacioDice)
    return (
      <p className="flex items-start gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
        <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0" />
        Elige una opción y te muestro cómo se verán tus precios, tus pedidos y tus reportes.
      </p>
    )
  return (
    <div className="flex flex-col gap-3" aria-label="Así se verá">
      <p className="flex items-start gap-2 text-sm">
        <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          <b>Así se verá.</b>{" "}
          {sep
            ? `Tus precios ya incluyen el IGV (${IGV_PCT} %): lo que ve tu clienta es lo que paga. El IGV se separa solo en tus pedidos y reportes.`
            : "Tus precios son finales y nada de esto frena tus ventas. No se separa ningún impuesto."}
        </span>
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1 rounded-xl border p-3 text-sm">
          <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Lo que ve tu clienta</span>
          <span>{ej.producto}</span>
          <b className="text-lg">{dinero(ej.precio * 100, simbolo)}</b>
          <span className="text-xs text-muted-foreground">Siempre con IGV; no hay casilla para cambiarlo.</span>
        </div>
        <div className="flex flex-col gap-1 rounded-xl border p-3 text-sm">
          <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Resumen del pedido {numeroEjemplo(prefijo)}
          </span>
          <Linea a={ej.producto} b={dinero(ej.precio * 100, simbolo)} />
          <Linea a="Envío" b={dinero(envio * 100, simbolo)} />
          {sep ? (
            <>
              <Linea a="Sin IGV" b={dinero(base, simbolo)} muted />
              <Linea a={`IGV (${IGV_PCT} %)`} b={dinero(igv, simbolo)} muted />
            </>
          ) : null}
          <Linea a="Total" b={dinero(total, simbolo)} fuerte />
        </div>
        <div className="flex flex-col gap-1 rounded-xl border p-3 text-sm">
          <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Reportes · noviembre</span>
          <Linea a="Ventas" b={dinero(repTotal, simbolo)} fuerte />
          {sep ? (
            <>
              <Linea a="Sin IGV" b={dinero(rep.base, simbolo)} muted />
              <Linea a={`IGV (${IGV_PCT} %)`} b={dinero(rep.igv, simbolo)} muted />
            </>
          ) : (
            <span className="text-xs text-muted-foreground">Sin separar impuestos.</span>
          )}
        </div>
      </div>
    </div>
  )
}

function Linea({ a, b, muted, fuerte }: { a: string; b: string; muted?: boolean; fuerte?: boolean }) {
  return (
    <span className={cn("flex justify-between gap-3", muted && "text-muted-foreground", fuerte && "border-t pt-1 font-semibold")}>
      <span>{a}</span>
      <span className="tabular-nums">{b}</span>
    </span>
  )
}

/** Cambia el caso o quién mira sin perder lo demás de la dirección. */
export function irCon(cambios: Record<string, string | null>, o: { rubro?: string; path?: string } = {}) {
  const raw = location.hash.replace(/^#/, "")
  const [ruta = "", qs = ""] = raw.split("?")
  const partes = ruta.split("/").filter(Boolean)
  const q = new URLSearchParams(qs)
  for (const [k, v] of Object.entries(cambios)) v === null ? q.delete(k) : q.set(k, v)
  const rubro = o.rubro ?? partes[0] ?? "calzado"
  const path = o.path ?? `/${partes.slice(1).join("/")}`
  const s = q.toString()
  location.hash = `/${rubro}${path}${s ? `?${s}` : ""}`
}
