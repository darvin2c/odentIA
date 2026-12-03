import type { Meta, StoryObj } from "@storybook/react"
import { AlsoHave } from "./also-have.js"
import type { Place } from "./place-switcher.js"

/**
 * «También tienes»: lo de la persona en las otras apps, debajo de lo de la app donde está
 * («Elige tu clínica», «Elige tu tienda»). Una fila por app; con varios lugares se abre ahí mismo.
 */
const meta = {
  title: "Patrones/AlsoHave",
  component: AlsoHave,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-xl">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AlsoHave>

export default meta
type Story = StoryObj<typeof meta>

const place = (id: string, name: string, brand: Place["brand"], role: string): Place => ({
  id,
  name,
  brand,
  role,
  href: `#${id}`,
})

/** En gestorIA: dos clínicas de odentIA (se abren en la fila) y un consultorio de latidIA. */
export const EnGestoria: Story = {
  args: {
    groups: [
      {
        brand: "odentia",
        places: [
          place("sonrisa", "Clínica Sonrisa", "odentia", "Propietaria"),
          place("norte", "Dental Norte", "odentia", "Odontóloga"),
        ],
      },
      {
        brand: "latidia",
        places: [place("sanmartin", "Consultorio San Martín", "latidia", "Recepción")],
      },
    ],
  },
}

/** En odentIA: una tienda y una óptica, cada una directa. */
export const EnOdentia: Story = {
  args: {
    groups: [
      {
        brand: "vistia",
        places: [place("vision", "Óptica Visión Clara", "vistia", "Propietaria")],
      },
      { brand: "gestoria", places: [place("demo", "Demo Store", "gestoria", "Dueño")] },
    ],
  },
}

/** Muchas clínicas en otra app: las primeras cinco y «Ver todo en odentIA». */
export const MuchosLugares: Story = {
  args: {
    groups: [
      {
        brand: "odentia",
        allHref: "#odentia",
        places: Array.from({ length: 12 }, (_, index) =>
          place(`c${index}`, `Clínica Sede ${index + 1}`, "odentia", "Odontólogo"),
        ),
      },
    ],
  },
}
