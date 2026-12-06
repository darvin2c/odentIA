import { defineConfig } from "@playwright/test"
import { ACCOUNT, API_PORT, WEB, WEB_PORT } from "./environment"

/**
 * El recorrido de gestorIA en un navegador (ADR 0214): su servidor y su base de verdad, con una
 * cuenta y una administración de mentira (`server.ts`), y su app compilada como en producción
 * (`vite build` + `vite preview`; como en Cloudflare, el preview sirve solo los archivos de
 * `client/`, `apps/app/preview-as-files.ts`). Un solo trabajador: los recorridos cambian quién entra.
 */
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  outputDir: "test-results",
  reporter: [["list"]],
  use: {
    baseURL: WEB,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    reducedMotion: "reduce",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: [
    {
      command: "node --import tsx server.ts",
      url: `http://127.0.0.1:${API_PORT}/health`,
      timeout: 240_000,
      stdout: "pipe",
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec vite build --emptyOutDir && pnpm exec vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      cwd: "../apps/app",
      url: WEB,
      timeout: 240_000,
      reuseExistingServer: false,
      // Lo que se publica, aparte de `dist`: en `e2e/.web` (ver `apps/app/vite.config.ts`).
      env: {
        GESTORIA_APP_CLIENT_DIR: "../../e2e/.web",
        VITE_API_URL: `http://127.0.0.1:${API_PORT}`,
        VITE_ACCOUNT_URL: ACCOUNT,
      },
    },
  ],
})
