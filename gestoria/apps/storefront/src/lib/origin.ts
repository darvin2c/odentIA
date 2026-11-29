/** El servidor de gestorIA; en local, el de `pnpm --filter @gestoria/api local`. */
export const API_ORIGIN: string = import.meta.env.DEV
  ? (import.meta.env.GESTORIA_API_URL ?? "http://localhost:3201")
  : "https://servidor.gestoria24.com"
