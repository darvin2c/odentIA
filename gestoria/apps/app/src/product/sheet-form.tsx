import {
  addSubmitErrors,
  clearSubmitErrors,
  type FieldControl,
  useAppForm,
} from "@shared/ui-patterns"
import { type AnyFieldApi, type DeepKeys, useStore } from "@tanstack/react-form"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { type Draft, PATCH_FIELDS, type PatchField, same } from "../lib/product"
import { useProductSheetContext } from "./context"
import { copyData, type ProductSheetStore } from "./draft"

/**
 * El adaptador entre `ProductSheetStore` y `useAppForm` (ADR 0113).
 *
 * La ficha es un solo formulario con un solo autoguardado, y quien guarda es `ProductSheetStore`
 * (`draft.ts`): la cuadrícula primero, después `PATCH` con `version` (409 `STALE`), deshacer y
 * rehacer, el stock por diferencia (`seenStock`), el conflicto entre pestañas y la fusión por
 * campo. Nada de eso se mueve. Este archivo no guarda nada: pinta los campos con `useAppForm` y
 * `field.Control` (etiqueta, `aria-invalid`, `aria-describedby` y el error junto al campo) y los
 * une al almacén en las dos direcciones:
 *
 * - **Almacén → formulario**: lo que cambia el borrador (deshacer, rehacer, una propuesta de la
 *   IA, una ficha que llega, volver a lo guardado, la fusión de otra pestaña) se copia a los
 *   valores del formulario campo por campo, sin correr validaciones ni escuchas (`sync`).
 * - **Formulario → almacén**: quien escribe en un campo llama a `put(field, valor, rótulo,
 *   { group })`; la escucha `onChange` del formulario lo convierte en `store.change(rótulo, …)`, con
 *   el mismo rótulo y el mismo grupo de deshacer que antes. Un cambio del formulario sin `put`
 *   (el reflejo de lo que se teclea, antes de que valga) no llega al almacén.
 * - **Rechazos del servidor**: lo que el almacén guarda en `errors` (por campo, `web.slug`,
 *   `offers.gift`…) se dice en su campo con `addSubmitErrors`; lo que no tiene campo en pantalla
 *   lo sigue diciendo la tarjeta (`FieldProblem`). Cada error se va al corregir su campo.
 *
 * El borrador sigue siendo la fuente de verdad: los controles muestran `draft`, no el formulario.
 */

/** Los valores del formulario: los datos del producto que se guardan con `PATCH`. */
export type SheetValues = Pick<Draft, PatchField>

/** Los nombres de campo del formulario (`listPriceCents`, `web.slug`, `quantityPrices[0].minQuantity`…). */
export type SheetFieldName = DeepKeys<SheetValues>

export const valuesOf = (draft: Draft): SheetValues =>
  Object.fromEntries(PATCH_FIELDS.map((field) => [field, copyData(draft[field])])) as SheetValues

/** Lo que se dijo al escribir en un campo: con qué rótulo y grupo de deshacer llega al almacén. */
interface Intent {
  label: string
  group?: string
  /** Falso: solo se refleja en el formulario (lo escrito aún no vale: un nombre vacío). */
  send: boolean
}

/** La intención del cambio en curso, por formulario (`form` y `field.form` comparten el `store`). */
const intents = new WeakMap<object, Intent>()

/**
 * Un cambio de la persona en un campo: se anota con su rótulo y grupo y pasa por el formulario.
 * La escucha del formulario lo entrega a `ProductSheetStore.change`.
 */
export function put<T>(
  field: Pick<AnyFieldApi, "form" | "handleChange">,
  value: T,
  label: string,
  options: { group?: string; send?: boolean } = {},
): void {
  const key = field.form.store
  intents.set(key, { label, group: options.group, send: options.send ?? true })
  try {
    field.handleChange(value)
  } finally {
    intents.delete(key)
  }
}

/** Pone `value` en `path` (`web.slug`, `quantityPrices[1].minQuantity`) si lo de arriba existe. */
export function setIn(target: unknown, path: string, value: unknown): void {
  const steps = path.split(/[.[\]]+/).filter(Boolean)
  let node = target as Record<string, unknown> | undefined
  for (const step of steps.slice(0, -1)) {
    const next = node?.[step]
    if (typeof next !== "object" || next === null) return
    node = next as Record<string, unknown>
  }
  const last = steps.at(-1)
  if (node && last) node[last] = value
}

/** El formulario de la ficha: sus valores siguen al borrador y sus cambios van al almacén. */
export function useSheetForm(
  store: ProductSheetStore,
  draft: Draft,
  errors: Record<string, string>,
) {
  const latest = useRef(store)
  latest.current = store
  const latestErrors = useRef(errors)
  latestErrors.current = errors
  /** Error del servidor que la persona ya corrigió en su campo: no vuelve a pintarse igual. */
  const dismissed = useRef(new Map<string, string>())
  // Los valores de partida se congelan: lo que cambia el borrador después llega por `setFieldValue`
  // (abajo), no porque TanStack Form vuelva a aplicar unos `defaultValues` nuevos.
  const [initial] = useState(() => valuesOf(draft))
  const form = useAppForm({
    defaultValues: initial,
    listeners: {
      onChange: ({ fieldApi }) => {
        const intent = intents.get(fieldApi.form.store)
        if (!intent?.send) return
        const name = fieldApi.name
        const said = latestErrors.current[name]
        if (said !== undefined) dismissed.current.set(name, said)
        const value = copyData(fieldApi.state.value)
        latest.current.change(intent.label, (d) => setIn(d, name, value), { group: intent.group })
      },
    },
  })

  // Almacén → formulario: solo los datos que cambiaron en el borrador desde la vez anterior.
  const seen = useRef(draft)
  useEffect(() => {
    const before = seen.current
    seen.current = draft
    for (const field of PATCH_FIELDS) {
      if (same(before[field], draft[field])) continue
      if (same(form.getFieldValue(field), draft[field])) continue
      form.setFieldValue(field, copyData(draft[field]) as never, {
        dontRunListeners: true,
        dontValidate: true,
        dontUpdateMeta: true,
      })
    }
  }, [draft, form])

  // Rechazos del servidor → su campo. Se vuelve a mirar cuando aparece un campo (una sección que
  // se abre): el error que llegó antes que su campo se dice en cuanto está en pantalla.
  const mounted = useStore(form.store, (state) => Object.keys(state.fieldMeta).length)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `mounted` solo avisa que hay campos nuevos
  useEffect(() => {
    // Lo corregido deja de contar cuando el servidor ya no lo dice o lo dice de otra forma.
    for (const [name, said] of dismissed.current)
      if (errors[name] !== said) dismissed.current.delete(name)
    clearSubmitErrors(form, (name) => !(name in errors) || dismissed.current.has(name))
    const info = form.fieldInfo as Record<string, { instance: unknown } | undefined>
    const own = Object.fromEntries(
      Object.entries(errors).filter(
        ([name]) => info[name]?.instance && !dismissed.current.has(name),
      ),
    )
    if (Object.keys(own).length > 0) addSubmitErrors(form, own)
  }, [errors, form, mounted])

  return form
}

export type SheetForm = ReturnType<typeof useSheetForm>

/**
 * Los rechazos del servidor que no tienen campo en pantalla: esos los dice la tarjeta. Los que sí
 * lo tienen salen solo en su campo.
 */
export function useFieldlessErrors(): Record<string, string> {
  const { form, errors } = useProductSheetContext()
  useStore(form.store, (state) => Object.keys(state.fieldMeta).length)
  const info = form.fieldInfo as Record<string, { instance: unknown } | undefined>
  return Object.fromEntries(Object.entries(errors).filter(([name]) => !info[name]?.instance))
}

/** Lo que recibe quien pinta el control: el valor nuevo, con su rótulo y su grupo de deshacer. */
export type PutValue = <T>(
  value: T,
  label: string,
  options?: { group?: string; send?: boolean },
) => void

/**
 * Un campo de la ficha: `form.AppField` + `field.Control` con su etiqueta y su error. `children`
 * recibe lo que une el control (`id`, `aria-invalid`, `aria-describedby`) y `set`, que anota el
 * cambio para el almacén. El valor que se muestra sale del borrador (`useProductSheetContext`).
 */
export function SheetField({
  name,
  label,
  hideLabel,
  id,
  className,
  children,
}: {
  name: SheetFieldName
  label: ReactNode
  /** La etiqueta solo para el lector de pantalla (la fila o la tabla ya dice qué es). */
  hideLabel?: boolean
  id?: string
  className?: string
  children: (control: FieldControl, set: PutValue) => ReactNode
}) {
  const { form } = useProductSheetContext()
  return (
    <form.AppField name={name as never}>
      {(field) => (
        <field.Control label={label} hideLabel={hideLabel} id={id} className={className}>
          {(control) =>
            children(control, (value, text, options) =>
              put(field as unknown as AnyFieldApi, value, text, options),
            )
          }
        </field.Control>
      )}
    </form.AppField>
  )
}
