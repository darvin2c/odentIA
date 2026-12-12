import type { Meta, StoryObj } from "@storybook/react"
import { RowActions } from "../row-actions.js"
import {
  DEMO_DETAIL_MENU_ITEMS,
  DemoDetailActions,
  DemoDetailBody,
  DemoSplitBody,
} from "../story-fixtures.js"
import { DetailDrawer } from "./detail-drawer.js"

/**
 * El mismo detalle en drawer modal: overlay, focus-trap, Esc y swipe los aporta
 * Base UI (en móvil baja desde abajo con asa). `size` mantiene el ancho del
 * panel de referencia para que el detalle no cambie de tamaño al cruzar el
 * corte de 1280px.
 */
const meta = {
  title: "Patrones/Detalle/Drawer",
  parameters: { layout: "fullscreen" },
} satisfies Meta

export default meta
type Story = StoryObj<typeof meta>

const noop = () => {}

export const Compacto: Story = {
  render: () => (
    <DetailDrawer
      open
      title="Atención del 12/09/2026"
      description="Drawer md: 24rem, el mismo ancho que el panel md."
      actions={<DemoDetailActions />}
      onClose={noop}
    >
      <DemoDetailBody />
    </DetailDrawer>
  ),
}

/**
 * El cierre con nombre propio («Volver al chat») va también en el pie. Con el
 * dedo (o bajo 768 px) mide 44 px de alto, como la «×»; con el mouse, 36.
 */
export const CierreConNombre: Story = {
  render: () => (
    <DetailDrawer
      open
      title="Pedido #1042"
      description="Lo que pidió la clienta en la conversación."
      closeLabel="Volver al chat"
      onClose={noop}
    >
      <DemoDetailBody />
    </DetailDrawer>
  ),
}

export const AnchoLg: Story = {
  render: () => (
    <DetailDrawer
      open
      size="lg"
      title="Atención del 12/09/2026"
      description="Drawer lg: 32rem, el ancho del panel lg."
      actions={<DemoDetailActions />}
      onClose={noop}
    >
      <DemoDetailBody />
    </DetailDrawer>
  ),
}

export const AnchoXl: Story = {
  render: () => (
    <DetailDrawer
      open
      size="xl"
      title="Atención del 12/09/2026"
      description="Drawer xl: 40rem. Los campos se reparten en dos columnas por el ancho real del drawer."
      actions={<DemoDetailActions />}
      onClose={noop}
    >
      <DemoDetailBody />
    </DetailDrawer>
  ),
}

export const Cargando: Story = {
  render: () => (
    <DetailDrawer open title="Atención del 12/09/2026" isLoading onClose={noop}>
      <DemoDetailBody />
    </DetailDrawer>
  ),
}

export const AccionesEnMenu: Story = {
  render: () => (
    <DetailDrawer
      open
      size="lg"
      title="Atención del 12/09/2026"
      description="El pie acepta un menú en vez de botones, sin props nuevas."
      actions={<RowActions label="Acciones de la atención" items={DEMO_DETAIL_MENU_ITEMS} />}
      onClose={noop}
    >
      <DemoDetailBody />
    </DetailDrawer>
  ),
}

/**
 * Dos columnas (`size="split"`, 68rem): el pedido a la izquierda y lo que toca a la derecha,
 * con su imagen grande. En el teléfono y en una ventana angosta se apila, con lo que toca arriba.
 */
export const DosColumnas: Story = {
  render: () => (
    <DetailDrawer
      open
      size="split"
      title="Brenda Choque · 0169"
      description="Independencia · hoy · 2 a 6 p. m. · Jhon"
      onClose={noop}
    >
      <DemoSplitBody />
    </DetailDrawer>
  ),
}
