/// <reference types="astro/client" />

interface ImportMetaEnv {
  /** El WhatsApp de ventas del Grupo Sallca, en E.164 (`vars.SALES_WHATSAPP` en el CI). */
  readonly VITE_SALES_WHATSAPP?: string
  /** El servidor de gestorIA (`vars.GESTORIA_API_URL` en el CI); sin ella, el de producción. */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
