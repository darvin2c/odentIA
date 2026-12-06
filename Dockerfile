# Receta de producción para la API, el worker y las migraciones. Las pantallas (webs, panel,
# administración y app de las clínicas) se publican en Cloudflare Workers desde el CI (ADR 0136-0138).
# OpenShip construye un artefacto por servicio; cada uno cambia su comando.

FROM node:24-slim AS base
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
WORKDIR /app

FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches ./patches
COPY clinics/apps/api/package.json clinics/apps/api/
COPY clinics/apps/worker/package.json clinics/apps/worker/
COPY clinics/apps/panel/package.json clinics/apps/panel/
COPY admin/apps/web/package.json admin/apps/web/
COPY clinics/apps/dental-clinic/package.json clinics/apps/dental-clinic/
COPY clinics/apps/medical-clinic/package.json clinics/apps/medical-clinic/
COPY clinics/apps/optical-clinic/package.json clinics/apps/optical-clinic/
COPY clinics/apps/web/package.json clinics/apps/web/
COPY clinics/packages/agent/package.json clinics/packages/agent/
COPY clinics/packages/auth/package.json clinics/packages/auth/
COPY shared/packages/brand-scene/package.json shared/packages/brand-scene/
COPY shared/packages/channels/package.json shared/packages/channels/
COPY shared/packages/contract/package.json shared/packages/contract/
COPY clinics/packages/clinic-app/package.json clinics/packages/clinic-app/
COPY clinics/packages/clinical/package.json clinics/packages/clinical/
COPY clinics/packages/db/package.json clinics/packages/db/
COPY clinics/packages/dental/package.json clinics/packages/dental/
COPY shared/packages/mail/package.json shared/packages/mail/
COPY shared/packages/text-format/package.json shared/packages/text-format/
COPY clinics/packages/medical/package.json clinics/packages/medical/
COPY clinics/packages/optical/package.json clinics/packages/optical/
COPY clinics/packages/services/package.json clinics/packages/services/
COPY shared/packages/ui/package.json shared/packages/ui/
COPY shared/packages/ui-patterns/package.json shared/packages/ui-patterns/
COPY clinics/e2e/package.json clinics/e2e/
COPY admin/e2e/package.json admin/e2e/
# gestorIA no entra en esta imagen (tiene la suya, gestoria/Dockerfile), pero el lockfile la nombra.
COPY gestoria/apps/api/package.json gestoria/apps/api/
COPY gestoria/apps/app/package.json gestoria/apps/app/
COPY gestoria/packages/db/package.json gestoria/packages/db/
COPY gestoria/e2e/package.json gestoria/e2e/
# Instalación filtrada: solo lo que necesitan la API y el worker para ejecutar los paquetes
# fuente TS (las migraciones viven en @clinics/db, que los dos usan).
RUN pnpm install --frozen-lockfile \
  --filter @clinics/api... \
  --filter @clinics/worker...

FROM deps AS build
COPY . .
# Producción no necesita las herramientas de build, prueba ni storybook (biome,
# turbo, TypeScript, rolldown...: más de la mitad de node_modules). Se podan sin
# red y sin volver a ejecutar scripts; lo que se ejecuta con `tsx` lo declara
# en `dependencies`. Mismos filtros que la instalación de arriba.
# scripts/smoke-image.sh (en CI) arranca cada servicio de la imagen podada.
RUN pnpm install --prod --frozen-lockfile --offline --ignore-scripts \
  --filter @clinics/api... \
  --filter @clinics/worker...

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app /app
CMD ["pnpm", "--filter", "@clinics/api", "start"]
