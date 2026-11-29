import { Button, FieldGroup, toast } from "@odentia/ui"
import {
  DatePickerButton,
  SubmitButton,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@odentia/ui-patterns"
import { useMutation } from "@tanstack/react-query"
import { CalendarX, Plus, Trash2 } from "lucide-react"
import { useId } from "react"
import { z } from "zod"
import { api } from "../lib/api"
import { storeToday } from "../lib/orders"
import type { DeliverySetup } from "../lib/zones"
import { useStoreContext } from "../stores"
import { useRefresh } from "./data"

/**
 * Los feriados de la tienda (lienzo de Despachos, decisión 21): los días que no reparte. Sofi no
 * ofrece ese día, gestorIA no asigna repartidor y lo que ya salía ese día queda en «Te toca» para
 * pasarlo a otro. Como las franjas: cada uno con su «quitar» y, abajo, el día y su nombre.
 */
export function HolidaysSection({
  storeId,
  holidays,
  canEdit,
}: {
  storeId: string
  holidays: DeliverySetup["holidays"]
  canEdit: boolean
}) {
  const refresh = useRefresh(storeId)
  const id = useId()
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const remove = useMutation({
    mutationFn: (day: string) =>
      api(`/api/stores/${storeId}/delivery/holidays/${day}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh()
      toast.success("Feriado quitado: ese día vuelve a repartir")
    },
  })
  const add = useMutation({
    mutationFn: (body: { day: string; name: string }) =>
      api(`/api/stores/${storeId}/delivery/holidays`, { method: "POST", body }),
  })
  const form = useAppForm({
    defaultValues: { day: "", name: "" },
    validators: {
      onSubmit: z.object({
        day: z.string().min(1, "Elige el día"),
        name: z.string().trim().min(1, "Escribe qué feriado es").max(60, "Máximo 60 caracteres"),
      }),
    },
    onSubmit: async ({ value, formApi }) => {
      await add.mutateAsync({ day: value.day, name: value.name.trim() })
      await refresh()
      formApi.reset()
      toast.success("Feriado guardado", {
        description: "Ese día Sofi no lo ofrece; lo que ya salía ese día queda en «Te toca».",
      })
    },
  })
  const { onSubmit, isSubmitting: pending, error: addError } = useFormSurface(form)
  return (
    <section aria-labelledby={id} className="elevated overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-1 border-b px-5 py-4">
        <h2 id={id} className="text-base font-semibold">
          Feriados
        </h2>
        <p className="text-sm text-muted-foreground">
          Los días que no repartes. Sofi no los ofrece y gestorIA no asigna repartidor; lo que ya
          salía ese día te queda en «Te toca» para pasarlo a otro.
        </p>
      </div>
      <div className="flex flex-col gap-4 px-5 py-4">
        {holidays.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no marcaste feriados.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {holidays.map((holiday) => (
              <li
                key={holiday.day}
                className="flex items-center gap-1 rounded-full border py-1 pr-1 pl-3 text-sm"
              >
                <CalendarX aria-hidden className="size-3.5 text-muted-foreground" />
                <span className="capitalize">{holidayDay(holiday.day, today)}</span>
                <span className="text-muted-foreground">· {holiday.name}</span>
                {canEdit ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 touch:size-11"
                    aria-label={`Quitar el feriado del ${holidayDay(holiday.day, today)}`}
                    disabled={remove.isPending || pending}
                    onClick={() => remove.mutate(holiday.day)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canEdit ? (
          <form noValidate className="flex flex-col gap-2" onSubmit={onSubmit}>
            <FieldGroup className="flex-row flex-wrap items-end gap-3">
              <form.AppField name="day">
                {(field) => (
                  <field.Control label="Día" className="w-48">
                    {(control) => (
                      <DatePickerButton
                        id={control.id}
                        value={field.state.value}
                        onChange={(next) => {
                          field.handleChange(next)
                          field.handleBlur()
                        }}
                        min={today}
                        emptyLabel="Elegir el día"
                        aria-invalid={control.invalid || undefined}
                        aria-describedby={control.describedBy}
                        className="w-full"
                      />
                    )}
                  </field.Control>
                )}
              </form.AppField>
              <form.AppField name="name">
                {(field) => (
                  <field.TextField
                    label="Qué feriado es"
                    placeholder="Inmaculada Concepción"
                    maxLength={60}
                    autoComplete="off"
                    className="min-w-48 flex-1"
                  />
                )}
              </form.AppField>
              <SubmitButton type="submit" variant="outline" pending={pending}>
                <Plus aria-hidden />
                Agregar feriado
              </SubmitButton>
            </FieldGroup>
            {addError ? (
              <p role="alert" className="text-sm text-danger">
                {addError}
              </p>
            ) : null}
          </form>
        ) : null}
        {remove.isError ? (
          <p role="alert" className="text-sm text-danger">
            {submitErrorMessage(remove.error)}
          </p>
        ) : null}
      </div>
    </section>
  )
}

/** «lun 8 dic»: el día de un feriado, con el año si no es este. */
function holidayDay(day: string, today: string): string {
  const date = new Date(`${day}T12:00:00Z`)
  return new Intl.DateTimeFormat("es-PE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}),
    timeZone: "UTC",
  })
    .format(date)
    .replace(/\./g, "")
    .replace(",", "")
}
