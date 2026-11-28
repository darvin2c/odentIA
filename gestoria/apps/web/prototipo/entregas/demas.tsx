import { Badge, Button, cn, FieldGroup, Input, toast } from "@odentia/ui"
import { clockMinutes, FormDrawer, RadioChips, TimeSelect } from "@odentia/ui-patterns"
import { Check, Clock, Info, Package, Pencil, Plus, Sparkles, Store, Trash2 } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { moneyInput, type ReadyIn, readMoney } from "../../src/lib/tienda"
import {
  AGENCY_SITES,
  FAILED_TRIP_TEXT,
  type FailedTrip,
  hoursText,
  rangeText,
  READY_TEXT,
  WEEKDAYS,
} from "../../src/lib/zonas"
import {
  type Agencia,
  abrirEditor,
  cambiar,
  claveFranja,
  type Entregas,
  type Franja,
  GEO,
  NO,
  respuestaSofi,
  type Recojo,
  type Reglas,
  soles,
  useEditor,
  type Zona,
} from "./modelo"
import { TIENDAS_ENTREGA, type TiendaId } from "./tiendas"

/**
 * Lo demás de Entregas, todo editable: las reglas, el recojo en tienda, el envío por agencia y las
 * franjas. Lo que cambia dinero o lo que ve la clienta se confirma en el cajón, nunca en un toque.
 * Cada cajón dice, antes de guardar, lo que Sofi dirá con lo que se escribió.
 */

const toClock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
const lista = (xs: string[]) =>
  xs.length > 1 ? `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}` : (xs[0] ?? "")

/** El anuncio de lo guardado, con un salto a lo que dice Sofi ahora. */
function guardado(texto: string) {
  toast.success(texto, {
    action: {
      label: "Ver a Sofi",
      onClick: () => {
        const el = document.getElementById("asi-lo-dice-sofi")
        el?.scrollIntoView({
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
          block: "center",
        })
        el?.focus({ preventScroll: true })
      },
    },
  })
}

/* ------------------------------------------------------------------ piezas */

function Tarjeta({
  id,
  titulo,
  icono: Icono,
  estado,
  onEditar,
  className,
  children,
}: {
  id: string
  titulo: string
  icono: React.ElementType
  estado?: ReactNode
  onEditar: () => void
  className?: string
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <h2 id={id} className="flex min-w-0 flex-1 items-center gap-2 text-base font-semibold">
          <Icono aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0">{titulo}</span>
        </h2>
        {estado}
        <Button variant="outline" size="sm" className="min-h-11 shrink-0" onClick={onEditar}>
          <Pencil aria-hidden />
          Editar
          <span className="sr-only">: {titulo}</span>
        </Button>
      </div>
      {children}
    </section>
  )
}

function Datos({ children }: { children: ReactNode }) {
  return (
    <dl className="grid gap-x-4 gap-y-2.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)]">{children}</dl>
  )
}
function Dato({ t, children }: { t: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground max-sm:-mb-1.5">{t}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  )
}

function Grupo({ legend, hint, children }: { legend: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </fieldset>
  )
}

function Monto({
  label,
  value,
  onChange,
  error,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string | null
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative w-40">
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
        >
          S/
        </span>
        <Input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(ev) => onChange(ev.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-e` : undefined}
          className="h-11! pl-9"
        />
      </div>
      {error ? (
        <p id={`${id}-e`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function Texto({
  label,
  value,
  onChange,
  placeholder,
  error,
  max = 120,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  error?: string | null
  max?: number
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        value={value}
        maxLength={max}
        placeholder={placeholder}
        onChange={(ev) => onChange(ev.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-e` : undefined}
        className="h-11!"
      />
      {error ? (
        <p id={`${id}-e`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** Botones de a uno, de 44 px: elegir varios (zonas, días, agencias). */
function Chips({
  valor,
  opciones,
  onChange,
  etiqueta,
}: {
  valor: string[]
  opciones: { value: string; label: string; aria?: string }[]
  onChange: (v: string[]) => void
  etiqueta: string
}) {
  return (
    <div role="group" aria-label={etiqueta} className="flex flex-wrap gap-2">
      {opciones.map((o) => {
        const on = valor.includes(o.value)
        return (
          <Button
            key={o.value}
            type="button"
            variant={on ? "default" : "outline"}
            className="min-h-11 min-w-11"
            aria-pressed={on}
            aria-label={o.aria}
            onClick={() => onChange(on ? valor.filter((x) => x !== o.value) : [...valor, o.value])}
          >
            {on ? <Check aria-hidden /> : null}
            {o.label}
          </Button>
        )
      })}
    </div>
  )
}

const chipsZonas = (zonas: Zona[]) => zonas.map((z) => ({ value: z.id, label: z.name }))

/** Lo que dirá Sofi con lo que está escrito en el cajón, antes de guardar. */
function Asi({ tienda, e, preguntas }: { tienda: TiendaId; e: Entregas; preguntas: string[] }) {
  return (
    <div
      role="group"
      aria-label="Así lo dirá Sofi"
      aria-live="polite"
      className="flex flex-col gap-2 rounded-xl bg-primary/5 p-3"
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold">
        <Sparkles aria-hidden className="size-3.5 text-primary" />
        Así lo dirá Sofi
      </p>
      {preguntas.map((q) => (
        <div key={q} className="flex flex-col gap-0.5">
          <p className="text-xs text-muted-foreground">Si preguntan: «{q}»</p>
          <p className="text-sm">{respuestaSofi(tienda, q, e).texto}</p>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Es una vista previa: no se envía nada a nadie.
      </p>
    </div>
  )
}

const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/* ------------------------------------------------------------------ la página */

export function LoDemas({ tienda, e }: { tienda: TiendaId; e: Entregas }) {
  const ed = useEditor()
  const cerrar = () => abrirEditor(null)
  const { reglas, recojo, agencia, franjas, zonas } = e
  const gratisEn = zonas.filter((z) => z.freeShipping)
  const pagoEn = zonas.filter((z) => z.payOnDelivery)
  const sinPago = zonas.filter((z) => !z.payOnDelivery)
  return (
    <div className="@container">
      <div className="grid gap-4 @3xl:grid-cols-2">
        <Tarjeta
          id="reglas"
          titulo="Reglas"
          icono={Check}
          onEditar={() => abrirEditor({ tipo: "reglas" })}
          className="@3xl:col-span-2"
        >
          <p className="-mt-1 text-sm text-muted-foreground">
            Tres reglas de tu tienda. Sofi las dice antes de que la clienta pague.
          </p>
          <Datos>
            <Dato t="Envío gratis">
              {reglas.gratisDesde === null ? (
                "No das envío gratis"
              ) : (
                <>
                  Desde {soles(reglas.gratisDesde)} de compra
                  <span className="block text-muted-foreground">
                    {gratisEn.length === zonas.length
                      ? "Vale en todas las zonas."
                      : gratisEn.length
                        ? `Vale en ${lista(gratisEn.map((z) => z.name))}; en ${lista(zonas.filter((z) => !z.freeShipping).map((z) => z.name))}, no.`
                        : "No vale en ninguna zona."}
                  </span>
                </>
              )}
            </Dato>
            <Dato t="Si la clienta no está">{FAILED_TRIP_TEXT[reglas.viajeFallido]}</Dato>
            <Dato t="Pago al recibir">
              {pagoEn.length ? `En ${lista(pagoEn.map((z) => z.name))}` : "En ninguna zona"}
              {sinPago.length && pagoEn.length ? (
                <span className="block text-muted-foreground">
                  En {lista(sinPago.map((z) => z.name))}, paga antes.
                </span>
              ) : null}
            </Dato>
          </Datos>
        </Tarjeta>

        <Tarjeta
          id="recojo"
          titulo="Recojo en tienda"
          icono={Store}
          onEditar={() => abrirEditor({ tipo: "recojo" })}
          estado={
            <Badge variant={recojo.activo ? "outline" : "secondary"}>
              {recojo.activo ? "Gratis" : "Apagado"}
            </Badge>
          }
        >
          <Datos>
            <Dato t="Dirección">{recojo.direccion}</Dato>
            <Dato t="Horario">
              {recojo.horarios.map((h) => (
                <span key={hoursText(h)} className="block">
                  {hoursText(h)}
                </span>
              ))}
            </Dato>
            <Dato t="Listo en">{READY_TEXT[recojo.listoEn]}</Dato>
            <Dato t="Pago al recoger">{recojo.pagaAlRecoger ? "Sí" : "No: paga antes"}</Dato>
          </Datos>
          {recojo.activo ? null : (
            <p className="text-sm text-muted-foreground">Apagado: Sofi no lo ofrece.</p>
          )}
        </Tarjeta>

        <Tarjeta
          id="agencia"
          titulo="Envío a provincia por agencia"
          icono={Package}
          onEditar={() => abrirEditor({ tipo: "agencia" })}
          estado={agencia.activo ? null : <Badge variant="secondary">Apagado</Badge>}
        >
          <Datos>
            <Dato t="Agencias">
              <span className="flex flex-wrap gap-1.5">
                {agencia.agencias.map((a) => (
                  <Badge key={a} variant="outline">
                    {a}
                  </Badge>
                ))}
              </span>
            </Dato>
            <Dato t="El flete">
              {agencia.flete === "antes"
                ? `Lo cobras antes: ${soles(agencia.fleteCents)}`
                : "Lo paga la clienta al recoger"}
            </Dato>
            <Dato t="Llevarlo">{agencia.llevarCents ? soles(agencia.llevarCents) : "Gratis"}</Dato>
            <Dato t="Llega">{agencia.llega}</Dato>
          </Datos>
          <p className="text-xs text-muted-foreground">
            Las agencias no dan una conexión: anotas el n.º de envío al marcar «Salió» y la clienta
            lo sigue en la web de la agencia.
          </p>
        </Tarjeta>

        <Tarjeta
          id="franjas"
          titulo="Franjas de entrega"
          icono={Clock}
          onEditar={() => abrirEditor({ tipo: "franjas" })}
          className="@3xl:col-span-2"
        >
          <p className="-mt-1 text-sm text-muted-foreground">
            Cada zona elige las suyas. En Despachos, cada día se ordena por franja; un pedido sin
            franja sale igual.
          </p>
          {franjas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay franjas.</p>
          ) : (
            <ul className="flex flex-col divide-y rounded-xl border">
              {franjas.map((f) => {
                const en = zonas.filter((z) =>
                  z.slots.some((s) => claveFranja(s) === claveFranja(f)),
                )
                return (
                  <li
                    key={claveFranja(f)}
                    className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <Clock aria-hidden className="size-3.5 text-muted-foreground" />
                      {rangeText(f.start, f.end)}
                    </span>
                    <span className="text-muted-foreground">
                      {en.length
                        ? `Vale en ${lista(en.map((z) => z.name))}`
                        : "Ninguna zona la ofrece"}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </Tarjeta>
      </div>

      {ed?.tipo === "reglas" ? <ReglasDrawer tienda={tienda} e={e} onClose={cerrar} /> : null}
      {ed?.tipo === "recojo" ? <RecojoDrawer tienda={tienda} e={e} onClose={cerrar} /> : null}
      {ed?.tipo === "agencia" ? <AgenciaDrawer tienda={tienda} e={e} onClose={cerrar} /> : null}
      {ed?.tipo === "franjas" ? <FranjasDrawer tienda={tienda} e={e} onClose={cerrar} /> : null}
    </div>
  )
}

/* ------------------------------------------------------------------ reglas */

const VIAJES = (Object.keys(FAILED_TRIP_TEXT) as FailedTrip[]).map((value) => ({
  value,
  label: FAILED_TRIP_TEXT[value],
}))

/** Un distrito de la segunda zona (o la primera), para que la vista previa hable de un lugar real. */
function ejemplo(t: TiendaId, e: Entregas): string {
  const preferido = GEO[t].features.find(
    (x) => x.properties.n === (t === "calzado" ? "Santiago de Surco" : "Yanahuara") && e.de[x.properties.u] !== NO,
  )
  if (preferido) return preferido.properties.n
  const z = e.zonas[1] ?? e.zonas[0]
  return GEO[t].features.find((x) => e.de[x.properties.u] === z?.id)?.properties.n ?? TIENDAS_ENTREGA[t].ciudad
}

function ReglasDrawer({
  tienda,
  e,
  onClose,
}: {
  tienda: TiendaId
  e: Entregas
  onClose: () => void
}) {
  const inicial = {
    modo: (e.reglas.gratisDesde === null ? "no" : "desde") as "no" | "desde",
    monto: moneyInput(e.reglas.gratisDesde ?? 20000, "PEN"),
    viaje: e.reglas.viajeFallido,
    gratis: e.zonas.filter((z) => z.freeShipping).map((z) => z.id),
    pago: e.zonas.filter((z) => z.payOnDelivery).map((z) => z.id),
  }
  const [d, setD] = useState(inicial)
  const [intento, setIntento] = useState(false)
  const desde = d.modo === "desde" ? readMoney(d.monto, "PEN") : null
  const error = d.modo === "desde" && !desde ? "Escribe desde qué compra, como 200" : null
  const cambia = !igual(d, inicial)
  const siguiente: Entregas = {
    ...e,
    reglas: {
      gratisDesde: d.modo === "desde" ? desde : null,
      viajeFallido: d.viaje,
    } satisfies Reglas,
    zonas: e.zonas.map((z) => ({
      ...z,
      freeShipping: d.gratis.includes(z.id),
      payOnDelivery: d.pago.includes(z.id),
    })),
  }
  const P = TIENDAS_ENTREGA[tienda].preguntas
  const lugar = ejemplo(tienda, e)
  return (
    <FormDrawer
      open
      onClose={onClose}
      title="Reglas"
      description="Tres reglas de tu tienda. Sofi las dice antes de que la clienta pague."
      isDirty={cambia}
      submitDisabled={!cambia}
      submitLabel="Guardar reglas"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (error) return setIntento(true)
        cambiar(tienda, (x) => ({
          ...x,
          reglas: siguiente.reglas,
          zonas: x.zonas.map((z) => siguiente.zonas.find((n) => n.id === z.id) ?? z),
        }))
        guardado("Reglas guardadas. Sofi ya las dice así.")
        onClose()
      }}
    >
      <FieldGroup className="gap-6">
        <Grupo legend="Envío gratis">
          <RadioChips
            className="[&_label]:min-h-11"
            aria-label="Envío gratis"
            value={d.modo}
            options={[
              { value: "no", label: "No doy envío gratis" },
              { value: "desde", label: "Gratis desde un monto" },
            ]}
            onChange={(modo) => setD({ ...d, modo })}
          />
          {d.modo === "desde" ? (
            <>
              <Monto
                label="Desde una compra de"
                value={d.monto}
                onChange={(monto) => setD({ ...d, monto })}
                error={intento ? error : null}
              />
              <Grupo legend="Vale en estas zonas" hint="Donde no vale, el envío se cobra siempre.">
                <Chips
                  etiqueta="Zonas con envío gratis"
                  valor={d.gratis}
                  opciones={chipsZonas(e.zonas)}
                  onChange={(gratis) => setD({ ...d, gratis })}
                />
              </Grupo>
            </>
          ) : null}
        </Grupo>
        <Grupo
          legend="Si la clienta no está"
          hint="Sofi se lo dice a la clienta antes de pagar. En Despachos, «No se entregó» te recuerda tu regla."
        >
          <RadioChips
            className="[&_label]:min-h-11"
            aria-label="Si la clienta no está"
            value={d.viaje}
            options={VIAJES}
            onChange={(viaje) => setD({ ...d, viaje })}
          />
        </Grupo>
        <Grupo
          legend="Pago al recibir, por zona"
          hint="Donde no lo marcas, Sofi pide el pago antes. Sin pago confirmado no se entrega."
        >
          <Chips
            etiqueta="Zonas con pago al recibir"
            valor={d.pago}
            opciones={chipsZonas(e.zonas)}
            onChange={(pago) => setD({ ...d, pago })}
          />
        </Grupo>
        <Asi
          tienda={tienda}
          e={siguiente}
          preguntas={[
            `Compro S/ 150: ¿el envío a ${lugar} es gratis?`,
            `¿puedo pagar al recibir en ${lugar}?`,
            P[4] ?? "¿y si no estoy en casa?",
          ]}
        />
      </FieldGroup>
    </FormDrawer>
  )
}

/* ------------------------------------------------------------------ recojo */

interface FilaHorario {
  days: number[]
  abre: string
  cierra: string
}

function RecojoDrawer({
  tienda,
  e,
  onClose,
}: {
  tienda: TiendaId
  e: Entregas
  onClose: () => void
}) {
  const r = e.recojo
  const inicial = {
    activo: r.activo,
    direccion: r.direccion,
    horarios: r.horarios.map((h) => ({
      days: h.days,
      abre: toClock(h.opens),
      cierra: toClock(h.closes),
    })) as FilaHorario[],
    listoEn: r.listoEn,
    paga: r.pagaAlRecoger,
  }
  const [d, setD] = useState(inicial)
  const [intento, setIntento] = useState(false)
  const errores = {
    direccion: d.direccion.trim() ? null : "Escribe la dirección",
    horarios: d.horarios.map((h) =>
      h.days.length === 0
        ? "Elige los días"
        : (clockMinutes(h.abre) ?? 0) >= (clockMinutes(h.cierra) ?? 0)
          ? "Cierra después de abrir"
          : null,
    ),
  }
  const hayError = !!errores.direccion || errores.horarios.some(Boolean)
  const cambia = !igual(d, inicial)
  const siguiente: Recojo = {
    activo: d.activo,
    direccion: d.direccion.trim(),
    horarios: d.horarios.map((h) => ({
      days: [...h.days].sort((a, b) => a - b),
      opens: clockMinutes(h.abre) ?? 0,
      closes: clockMinutes(h.cierra) ?? 0,
    })),
    listoEn: d.listoEn,
    pagaAlRecoger: d.paga,
  }
  const setHorario = (i: number, cambio: Partial<FilaHorario>) =>
    setD({ ...d, horarios: d.horarios.map((h, k) => (k === i ? { ...h, ...cambio } : h)) })
  return (
    <FormDrawer
      open
      onClose={onClose}
      title="Recojo en tienda"
      description="Gratis para la clienta. Sofi da la dirección y el horario."
      isDirty={cambia}
      submitDisabled={!cambia}
      submitLabel="Guardar recojo"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (hayError) return setIntento(true)
        cambiar(tienda, (x) => ({ ...x, recojo: siguiente }))
        guardado(
          siguiente.activo
            ? "Recojo guardado. Sofi ya lo dice así."
            : "Recojo apagado. Sofi ya no lo ofrece.",
        )
        onClose()
      }}
    >
      <FieldGroup className="gap-6">
        <Grupo legend="Sofi lo ofrece">
          <RadioChips
            className="[&_label]:min-h-11"
            aria-label="Sofi ofrece el recojo"
            value={d.activo ? "si" : "no"}
            options={[
              { value: "si", label: "Sí, lo ofrece" },
              { value: "no", label: "Apagado" },
            ]}
            onChange={(v) => setD({ ...d, activo: v === "si" })}
          />
        </Grupo>
        <Texto
          label="Dirección"
          value={d.direccion}
          max={300}
          placeholder="Jr. Gamarra 650, La Victoria · stand 214"
          onChange={(direccion) => setD({ ...d, direccion })}
          error={intento ? errores.direccion : null}
        />
        <Grupo legend="Horario">
          <div className="flex flex-col gap-3">
            {d.horarios.map((h, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: los horarios no tienen id
              <div key={i} className="flex flex-col gap-3 rounded-lg border p-3">
                <Chips
                  etiqueta={`Días del horario ${i + 1}`}
                  valor={h.days.map(String)}
                  opciones={WEEKDAYS.map((w) => ({
                    value: String(w.value),
                    label: w.short,
                    aria: w.name,
                  }))}
                  onChange={(v) => setHorario(i, { days: v.map(Number) })}
                />
                <div className="flex flex-wrap items-end gap-3">
                  <Hora label="Abre" value={h.abre} onChange={(abre) => setHorario(i, { abre })} />
                  <Hora
                    label="Cierra"
                    value={h.cierra}
                    onChange={(cierra) => setHorario(i, { cierra })}
                  />
                  {d.horarios.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={`Quitar el horario ${i + 1}`}
                      onClick={() => setD({ ...d, horarios: d.horarios.filter((_, k) => k !== i) })}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </div>
                {intento && errores.horarios[i] ? (
                  <p role="alert" className="text-sm text-danger">
                    {errores.horarios[i]}
                  </p>
                ) : null}
              </div>
            ))}
            {d.horarios.length < 7 ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-11 self-start"
                onClick={() =>
                  setD({
                    ...d,
                    horarios: [...d.horarios, { days: [7], abre: "10:00", cierra: "14:00" }],
                  })
                }
              >
                <Plus aria-hidden />
                Otro horario
              </Button>
            ) : null}
          </div>
        </Grupo>
        <Grupo legend="Listo para recoger en">
          <RadioChips
            className="[&_label]:min-h-11"
            aria-label="Listo para recoger en"
            value={d.listoEn}
            options={(Object.keys(READY_TEXT) as ReadyIn[]).map((value) => ({
              value,
              label: READY_TEXT[value],
            }))}
            onChange={(listoEn) => setD({ ...d, listoEn })}
          />
        </Grupo>
        <Grupo legend="Pago al recoger" hint="Si no, la clienta paga antes de recoger.">
          <RadioChips
            className="[&_label]:min-h-11"
            aria-label="Pago al recoger"
            value={d.paga ? "si" : "no"}
            options={[
              { value: "si", label: "Acepta pago al recoger" },
              { value: "no", label: "Paga antes" },
            ]}
            onChange={(v) => setD({ ...d, paga: v === "si" })}
          />
        </Grupo>
        <Asi
          tienda={tienda}
          e={{ ...e, recojo: siguiente }}
          preguntas={[TIENDAS_ENTREGA[tienda].preguntas[5] ?? "¿puedo recogerlo en tienda?"]}
        />
      </FieldGroup>
    </FormDrawer>
  )
}

function Hora({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  const id = useId()
  return (
    <div className="flex w-36 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <TimeSelect id={id} step={30} value={value} onChange={onChange} className="h-11! w-full" />
    </div>
  )
}

/* ------------------------------------------------------------------ agencia */

const CONOCIDAS = Object.keys(AGENCY_SITES)

function AgenciaDrawer({
  tienda,
  e,
  onClose,
}: {
  tienda: TiendaId
  e: Entregas
  onClose: () => void
}) {
  const a = e.agencia
  const inicial = {
    activo: a.activo,
    agencias: a.agencias.filter((x) => CONOCIDAS.includes(x)),
    otra: a.agencias.filter((x) => !CONOCIDAS.includes(x)).join(", "),
    flete: a.flete,
    fleteMonto: moneyInput(a.fleteCents || 1500, "PEN"),
    llevar: (a.llevarCents ? "cobro" : "gratis") as "cobro" | "gratis",
    llevarMonto: moneyInput(a.llevarCents || 800, "PEN"),
    llega: a.llega,
  }
  const [d, setD] = useState(inicial)
  const [intento, setIntento] = useState(false)
  const otras = d.otra
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
  const fleteC = readMoney(d.fleteMonto, "PEN")
  const llevarC = readMoney(d.llevarMonto, "PEN")
  const errores = {
    agencias: d.agencias.length + otras.length === 0 ? "Elige al menos una agencia" : null,
    flete: d.flete === "antes" && !fleteC ? "Escribe cuánto cobras, como 20" : null,
    llevar: d.llevar === "cobro" && !llevarC ? "Escribe cuánto cobras, como 8" : null,
    llega: d.llega.trim() ? null : "Escribe en cuánto llega, como De 2 a 4 días",
  }
  const hayError = Object.values(errores).some(Boolean)
  const cambia = !igual(d, inicial)
  const siguiente: Agencia = {
    activo: d.activo,
    agencias: [...d.agencias, ...otras],
    flete: d.flete,
    fleteCents: d.flete === "antes" ? (fleteC ?? 0) : 0,
    llevarCents: d.llevar === "cobro" ? (llevarC ?? 0) : 0,
    llega: d.llega.trim(),
  }
  return (
    <FormDrawer
      open
      onClose={onClose}
      title="Envío a provincia por agencia"
      description="Con qué agencias envías, quién paga el flete y en cuánto llega."
      isDirty={cambia}
      submitDisabled={!cambia}
      submitLabel="Guardar agencia"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (hayError) return setIntento(true)
        cambiar(tienda, (x) => ({ ...x, agencia: siguiente }))
        guardado(
          siguiente.activo
            ? "Agencia guardada. Sofi ya lo dice así."
            : "Agencia apagada. Sofi ya no la ofrece.",
        )
        onClose()
      }}
    >
      <FieldGroup className="gap-6">
        <Grupo legend="Sofi lo ofrece">
          <RadioChips
            className="[&_label]:min-h-11"
            aria-label="Sofi ofrece el envío por agencia"
            value={d.activo ? "si" : "no"}
            options={[
              { value: "si", label: "Sí, lo ofrece" },
              { value: "no", label: "Apagado" },
            ]}
            onChange={(v) => setD({ ...d, activo: v === "si" })}
          />
        </Grupo>
        <Grupo legend="Agencias">
          <Chips
            etiqueta="Agencias"
            valor={d.agencias}
            opciones={CONOCIDAS.map((x) => ({ value: x, label: x }))}
            onChange={(agencias) => setD({ ...d, agencias })}
          />
          {intento && errores.agencias ? (
            <p role="alert" className="text-sm text-danger">
              {errores.agencias}
            </p>
          ) : null}
        </Grupo>
        <Texto
          label="Otra agencia (opcional)"
          value={d.otra}
          placeholder="Cruz del Sur Cargo"
          onChange={(otra) => setD({ ...d, otra })}
        />
        <Grupo
          legend="El flete"
          hint="Es lo que cobra la agencia por el viaje. La tienda no lo conoce: no se lo dice a la clienta si lo paga al recoger."
        >
          <RadioChips
            className="[&_label]:min-h-11"
            aria-label="El flete"
            value={d.flete}
            options={[
              { value: "al_recoger", label: "Lo paga la clienta al recoger" },
              { value: "antes", label: "Lo cobro antes" },
            ]}
            onChange={(flete) => setD({ ...d, flete })}
          />
          {d.flete === "antes" ? (
            <Monto
              label="Flete"
              value={d.fleteMonto}
              onChange={(fleteMonto) => setD({ ...d, fleteMonto })}
              error={intento ? errores.flete : null}
            />
          ) : null}
        </Grupo>
        <Grupo legend="Llevarlo a la agencia">
          <RadioChips
            className="[&_label]:min-h-11"
            aria-label="Llevarlo a la agencia"
            value={d.llevar}
            options={[
              { value: "cobro", label: "Lo cobro" },
              { value: "gratis", label: "Gratis" },
            ]}
            onChange={(llevar) => setD({ ...d, llevar })}
          />
          {d.llevar === "cobro" ? (
            <Monto
              label="Cuánto"
              value={d.llevarMonto}
              onChange={(llevarMonto) => setD({ ...d, llevarMonto })}
              error={intento ? errores.llevar : null}
            />
          ) : null}
        </Grupo>
        <Texto
          label="Cuándo llega"
          value={d.llega}
          placeholder="De 2 a 4 días"
          onChange={(llega) => setD({ ...d, llega })}
          error={intento ? errores.llega : null}
        />
        <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          Para anotarlo, Sofi le pide a la clienta la ciudad, la agencia de destino y el nombre y
          DNI de quien recoge. Nunca su dirección de calle.
        </p>
        <Asi
          tienda={tienda}
          e={{ ...e, agencia: siguiente }}
          preguntas={[TIENDAS_ENTREGA[tienda].preguntas[6] ?? "¿envían a Cusco?"]}
        />
      </FieldGroup>
    </FormDrawer>
  )
}

/* ------------------------------------------------------------------ franjas */

interface FilaFranja extends Franja {
  zonas: string[]
}

function FranjasDrawer({
  tienda,
  e,
  onClose,
}: {
  tienda: TiendaId
  e: Entregas
  onClose: () => void
}) {
  const inicial: FilaFranja[] = e.franjas.map((f) => ({
    ...f,
    zonas: e.zonas
      .filter((z) => z.slots.some((s) => claveFranja(s) === claveFranja(f)))
      .map((z) => z.id),
  }))
  const [filas, setFilas] = useState(inicial)
  const [desde, setDesde] = useState("")
  const [hasta, setHasta] = useState("")
  const [errorNueva, setErrorNueva] = useState<string | null>(null)
  const cambia = !igual(filas, inicial)
  const quitadas = inicial.filter(
    (f) => f.zonas.length && !filas.some((x) => claveFranja(x) === claveFranja(f)),
  )
  const nombre = (id: string) => e.zonas.find((z) => z.id === id)?.name ?? id

  const agregar = () => {
    const a = clockMinutes(desde)
    const b = clockMinutes(hasta)
    if (a === null || b === null) return setErrorNueva("Elige desde qué hora y hasta qué hora")
    if (a >= b) return setErrorNueva("La franja termina después de empezar")
    if (filas.some((f) => f.start === a && f.end === b)) return setErrorNueva("Esa franja ya está")
    setFilas(
      [...filas, { start: a, end: b, zonas: [] }].sort(
        (x, y) => x.start - y.start || x.end - y.end,
      ),
    )
    setDesde("")
    setHasta("")
    setErrorNueva(null)
  }
  return (
    <FormDrawer
      open
      onClose={onClose}
      title="Franjas de entrega"
      description="Cada zona elige las suyas. Sofi le ofrece a la clienta las de su zona."
      isDirty={cambia}
      submitDisabled={!cambia}
      submitLabel="Guardar franjas"
      onSubmit={(ev) => {
        ev.preventDefault()
        const franjas = filas.map(({ start, end }) => ({ start, end }))
        cambiar(tienda, (x) => ({
          ...x,
          franjas,
          zonas: x.zonas.map((z) => ({
            ...z,
            slots: filas
              .filter((f) => f.zonas.includes(z.id))
              .map(({ start, end }) => ({ start, end })),
          })),
        }))
        guardado("Franjas guardadas. Sofi ya las dice así.")
        onClose()
      }}
    >
      <FieldGroup className="gap-6">
        {filas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Todavía no hay franjas. Sin ellas, la entrega sale sin hora fija.
          </p>
        ) : null}
        <ul className="flex flex-col gap-3">
          {filas.map((f, i) => (
            <li key={claveFranja(f)} className="flex flex-col gap-3 rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-2 font-medium">
                  <Clock aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  {rangeText(f.start, f.end)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11"
                  aria-label={`Quitar la franja ${rangeText(f.start, f.end)}`}
                  onClick={() => setFilas(filas.filter((_, k) => k !== i))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
              <Grupo legend="Vale en">
                <Chips
                  etiqueta={`Zonas con la franja ${rangeText(f.start, f.end)}`}
                  valor={f.zonas}
                  opciones={chipsZonas(e.zonas)}
                  onChange={(zonas) =>
                    setFilas(filas.map((x, k) => (k === i ? { ...x, zonas } : x)))
                  }
                />
              </Grupo>
            </li>
          ))}
        </ul>
        {quitadas.length ? (
          <p
            role="status"
            className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground"
          >
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            {quitadas
              .map(
                (f) =>
                  `Al guardar, ${lista(f.zonas.map(nombre))} dejan de ofrecer ${rangeText(f.start, f.end)}.`,
              )
              .join(" ")}
          </p>
        ) : null}
        <Grupo legend="Agregar una franja" hint="Después elige en qué zonas vale.">
          <div className="flex flex-wrap items-end gap-3">
            <Hora label="Desde" value={desde} onChange={setDesde} />
            <Hora label="Hasta" value={hasta} onChange={setHasta} />
            <Button type="button" variant="outline" className="min-h-11" onClick={agregar}>
              <Plus aria-hidden />
              Agregar franja
            </Button>
          </div>
          {errorNueva ? (
            <p role="alert" className="text-sm text-danger">
              {errorNueva}
            </p>
          ) : null}
        </Grupo>
        <Asi
          tienda={tienda}
          e={{
            ...e,
            franjas: filas.map(({ start, end }) => ({ start, end })),
            zonas: e.zonas.map((z) => ({
              ...z,
              slots: filas
                .filter((f) => f.zonas.includes(z.id))
                .map(({ start, end }) => ({ start, end })),
            })),
          }}
          preguntas={[TIENDAS_ENTREGA[tienda].preguntas[1] ?? "¿cuándo me llega?"]}
        />
      </FieldGroup>
    </FormDrawer>
  )
}
