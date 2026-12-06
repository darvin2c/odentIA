import { Button, FormattedText, FormattedTextEditor } from "@odentia/ui"
import type { Meta, StoryObj } from "@storybook/react"
import { SparklesIcon } from "lucide-react"
import { useState } from "react"
import { useAppForm } from "./app-form.js"

/**
 * Texto con formato: `FormattedText` lo muestra (sin cargar el editor) y `FormattedTextEditor`
 * lo escribe viendo el formato, sin asteriscos. Se guarda texto con las marcas de WhatsApp.
 *
 * Perfil `whatsapp`: negrita, cursiva, tachado, lista y lista numerada. Perfil `list`: solo lista,
 * para los textos cortos. En el teléfono la barra va debajo del texto, con botones de 44 px.
 */
const meta = {
  title: "Patrones/Texto con formato",
  parameters: { layout: "fullscreen" },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

const DESCRIPTION =
  "Botín de taco medio con *lazo y broche*. Cierre al costado.\n\n- Para la oficina o para salir\n- Va con jean _o con vestido_\n- ~Solo en negro~\n- Ahora también en marrón y camel"

const Improve = () => (
  <Button type="button" variant="ghost" size="sm" className="touch:h-11">
    <SparklesIcon aria-hidden /> Mejorar
  </Button>
)

function Stage({ width, children }: { width?: number; children: React.ReactNode }) {
  return (
    <div className="min-h-svh bg-canvas p-6">
      <div className="mx-auto space-y-6" style={{ maxWidth: width ?? 640 }}>
        {children}
      </div>
    </div>
  )
}

function Editor({
  initial,
  ...props
}: Omit<React.ComponentProps<typeof FormattedTextEditor>, "value" | "onChange"> & {
  initial: string
}) {
  const [value, setValue] = useState(initial)
  return (
    <div className="space-y-3">
      <FormattedTextEditor value={value} onChange={setValue} {...props} />
      <details className="text-xs text-muted-foreground">
        <summary>Lo que se guarda</summary>
        <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-muted p-3">{value}</pre>
      </details>
    </div>
  )
}

export const Descripcion: Story = {
  render: () => (
    <Stage>
      <Editor
        initial={DESCRIPTION}
        aria-label="Descripción para vender"
        maxLength={2000}
        tools={<Improve />}
        status="✓ Borrador guardado"
        placeholder="Qué es y para qué sirve."
      />
    </Stage>
  ),
}

export const TextoCorto: Story = {
  render: () => (
    <Stage>
      <Editor
        initial={"- Paño húmedo\n- No va a lavadora\n- Secar a la sombra"}
        profile="list"
        aria-label="Cómo se limpia"
        maxLength={500}
        tools={<Improve />}
        placeholder="Escríbelo o toca una frase."
      />
    </Stage>
  ),
}

export const Vacio: Story = {
  render: () => (
    <Stage>
      <Editor
        initial=""
        aria-label="Descripción para vender"
        maxLength={2000}
        placeholder="Qué es y para qué sirve."
      />
    </Stage>
  ),
}

export const TextoViejoConDosAsteriscos: Story = {
  name: "Texto viejo con **",
  render: () => (
    <Stage>
      <Editor
        initial={"**Cuero legítimo** y _suela cosida_.\n\n- Tallas 35 a 40\n- Horma **ancha**"}
        aria-label="Descripción"
        maxLength={2000}
      />
    </Stage>
  ),
}

export const ConError: Story = {
  render: () => (
    <Stage>
      <Editor
        initial={"x".repeat(510)}
        profile="list"
        aria-label="Cómo se limpia"
        maxLength={500}
        aria-invalid
      />
      <p className="text-sm text-destructive">Hasta 500 letras.</p>
    </Stage>
  ),
}

/** El editor que nunca termina de bajar: se ve el texto con su formato y la barra apagada. */
const neverArrives = () => new Promise<never>(() => {})

export const Cargando: Story = {
  parameters: {
    docs: { description: { story: "Mientras baja el editor: texto con formato, barra apagada y «Preparando el editor…». Tocar el texto pasa al campo simple." } },
  },
  render: () => (
    <Stage>
      <Editor
        initial={DESCRIPTION}
        aria-label="Descripción para vender"
        maxLength={2000}
        tools={<Improve />}
        status="✓ Borrador guardado"
        loadEditor={neverArrives}
      />
    </Stage>
  ),
}

export const NoCargo: Story = {
  name: "No cargó (reintenta y «Reintentar»)",
  parameters: {
    docs: { description: { story: "El editor no baja: reintenta solo tres veces y deja «Reintentar» en el pie." } },
  },
  render: () => (
    <Stage>
      <Editor
        initial={DESCRIPTION}
        aria-label="Descripción para vender"
        maxLength={2000}
        tools={<Improve />}
        loadEditor={() => Promise.reject(new Error("Sin señal"))}
      />
    </Stage>
  ),
}

export const Deshabilitado: Story = {
  render: () => (
    <Stage>
      <Editor initial={DESCRIPTION} aria-label="Descripción" maxLength={2000} disabled />
    </Stage>
  ),
}

export const Telefono: Story = {
  name: "Teléfono (390)",
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => (
    <Stage width={390}>
      <Editor
        initial={DESCRIPTION}
        aria-label="Descripción para vender"
        maxLength={2000}
        tools={<Improve />}
        status="✓ Borrador guardado"
      />
    </Stage>
  ),
}

export const Mostrar: Story = {
  name: "Mostrar (FormattedText)",
  render: () => (
    <Stage>
      <FormattedText value={DESCRIPTION} className="text-sm" />
      <FormattedText
        value={
          "Lee [la política](https://gestoria24.com) o escribe a mailto:soporte@gestoria24.com"
        }
        links
        className="text-sm"
      />
      <FormattedText value={"<script>alert(1)</script> se ve como texto"} className="text-sm" />
    </Stage>
  ),
}

export const EnUnFormulario: Story = {
  render: function FormStory() {
    const form = useAppForm({
      defaultValues: { description: DESCRIPTION, care: "" },
      onSubmit: async () => {},
    })
    return (
      <Stage>
        <form.AppField name="description">
          {(field) => (
            <field.FormattedTextField
              label="Descripción para vender"
              description="Así la ve tu clienta y así la manda Sofi."
              maxLength={2000}
              tools={<Improve />}
            />
          )}
        </form.AppField>
        <form.AppField name="care">
          {(field) => (
            <field.FormattedTextField
              label="Cómo se limpia"
              profile="list"
              maxLength={500}
              placeholder="Escríbelo o toca una frase."
            />
          )}
        </form.AppField>
      </Stage>
    )
  },
}
