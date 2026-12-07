import type { Meta, StoryObj } from "@storybook/react"
import { useEffect } from "react"
import { watchNewVersion } from "./new-version.js"

/**
 * El aviso de versión nueva (ADR 0149): una parte de la app no bajó y se pide recargar. Su botón
 * «Recargar» mide 44 px con el dedo (`touch:`); con el mouse en el escritorio, el de Sonner.
 */
const meta = {
  title: "Patrones/Versión nueva",
  parameters: { layout: "padded" },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

function NoBajo() {
  useEffect(() => {
    const stop = watchNewVersion()
    window.dispatchEvent(new Event("vite:preloadError"))
    return stop
  }, [])
  return <p className="text-sm text-muted-foreground">Una parte de la página no bajó.</p>
}

export const Aviso: Story = { render: () => <NoBajo /> }
