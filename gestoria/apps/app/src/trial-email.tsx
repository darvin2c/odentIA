import { SubmitButton, useAppForm, useFormSubmit } from "@shared/ui-patterns"
import { z } from "zod"

const EMAIL_PROBLEM = "Escribe un correo completo. Ejemplo: nombre@correo.com"

const emailShape = z.object({
  email: z.string().trim().pipe(z.email(EMAIL_PROBLEM)),
})

/**
 * El correo que piden Izipay y Culqi para abrir o cobrar el pago de prueba. No va a la API de
 * gestorIA: lo usa la ventana de la pasarela. Lo que falta o no es un correo se dice en el campo.
 *
 * `onSubmit` NO debe lanzar: lo que falla en la pasarela se dice aparte (el `outcome` de la prueba),
 * y un error aquí dejaría el botón listo para repetir un cobro del que no se sabe si entró. El
 * botón se apaga solo mientras la prueba se prepara o cobra (`pending`).
 */
export function TrialEmailForm({
  id,
  help,
  submitLabel,
  pending,
  onSubmit,
}: {
  id: string
  help: string
  submitLabel: string
  pending: boolean
  onSubmit: (email: string) => Promise<void>
}) {
  const form = useAppForm({
    defaultValues: { email: "" },
    validators: { onSubmit: emailShape },
    onSubmit: async ({ value }) => {
      await onSubmit(value.email.trim())
    },
  })
  const submit = useFormSubmit(form)
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-2">
      <form.AppField name="email">
        {(field) => (
          <field.TextField
            id={id}
            label="Correo para el pago de prueba"
            description={help}
            type="email"
            autoComplete="email"
            className="max-w-72"
            inputClassName="min-h-11 w-full"
          />
        )}
      </form.AppField>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(submitting) => (
          <SubmitButton
            type="submit"
            className="min-h-11 self-start"
            pending={pending || submitting}
          >
            {submitLabel}
          </SubmitButton>
        )}
      </form.Subscribe>
    </form>
  )
}
