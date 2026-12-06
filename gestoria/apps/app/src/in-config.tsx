import type { ComponentType } from "react"
import { ConfigFrame } from "./settings"

/** Un apartado de Configuración, dentro de su armazón (los grupos a la izquierda). */
export const inConfig = (Page: ComponentType) => () => (
  <ConfigFrame>
    <Page />
  </ConfigFrame>
)
