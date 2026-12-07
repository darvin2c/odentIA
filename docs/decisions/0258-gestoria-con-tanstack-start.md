# 0258 · La app de gestorIA con TanStack Start, en modo SPA

Fecha: 2026-12-06 · Estado: aceptada · Reemplaza el renglón «Su app con armado en el servidor
(TanStack Start)» de las alternativas del ADR 0203.

## Problema

La app de gestorIA (`gestoria/apps/app`) era Vite con solo `@tanstack/react-router` y sus 53 rutas
escritas a mano en un `main.tsx`, mientras las apps de las clínicas son TanStack Start con una ruta
por archivo (ADR 0138). Lo que se resuelve en la raíz de una app no llegaba a gestorIA: el aviso de
versión nueva (ADR 0149) vive en `__root.tsx` y gestorIA no tenía uno. El usuario quiere la misma
tecnología en todas las apps. El ADR 0203 había descartado Start porque arma páginas en el servidor
y gestorIA no lo necesita: está toda tras sesión y su parte pública (la vitrina) es Astro aparte.

## Decisión y motivo

- **TanStack Start como las clínicas, en modo SPA** (`spa: { enabled: true }` de `tanstackStart`):
  la misma estructura (`src/routes/` con `__root.tsx`, `src/router.tsx` con `getRouter`,
  `routeTree.gen.ts`), sin armar páginas en el servidor. Al armar, Start escribe una sola vez la
  página de arranque (`dist/client/index.html`, la raíz con el respaldo de la carga) y el navegador
  hace el resto.
- **Sigue siendo solo archivos en Cloudflare** (`wrangler.jsonc`, `single-page-application`): se
  publica `dist/client`; `dist/server` sirve solo para escribir esa página al armar. Ningún código
  de la app corre en un servidor y no aplica el tope de CPU de los Workers.
- **Lo de la raíz, en `__root.tsx`**: metas, `data-brand`, tema, marca, caché de datos, avisos, el
  aviso de versión nueva y las direcciones de antes. Lo que pide sesión, en `_signed-in.tsx`.
  La raíz llega ya cargada en la página de arranque y su `beforeLoad` no corre al abrir: una
  dirección de antes abierta de entrada la pasa `src/client.tsx` antes de arrancar.
- **Las pantallas no cambian**: arman sus direcciones como texto, así que el router se registra sin
  tipos de rutas (`AnyRouter`). Tiparlas es otro cambio.
- **`vite preview` como Cloudflare** (`preview-as-files.ts`): los e2e y la QA sirven solo los
  archivos, no el servidor de Start. Otra carpeta de salida va por `GESTORIA_APP_CLIENT_DIR`, no por
  `--outDir`: Start escribe la página de arranque con un `vite preview` que no recibe esa opción.

## Alternativas descartadas

- **Quedarse con Vite y su `main.tsx`**: dos formas de armar las apps; cada mejora de la raíz se
  hace dos veces o no llega.
- **Start armando páginas en el servidor (`ssr`), como las clínicas**: código de servidor y tope de
  CPU sin nada público que lo pida.

## Consecuencias

- La raíz de gestorIA es la misma pieza que la de las clínicas; el aviso de versión nueva ya llega.
- Las rutas se cortan en pedazos por pantalla: lo que baja al abrir la app es menos que el archivo
  único de antes.
- Se revisa si gestorIA necesitara páginas armadas en el servidor (no las tiene: lo público es la
  vitrina, aparte).

## TanStack Redact (medido, no se usa)

Se probó `redact()` (0.3.1) junto a `tanstackStart()`. Lo que baja el navegador al abrir la app
(el JS de la entrada y lo que importa de una, con gzip) pasaba de 740,3 KB a 691,7 KB (−7 %; con Vite
y `main.tsx` eran 942,7 KB). No se deja: solo en el navegador, 9 recorridos de los e2e fallan que con
React pasan (pantallas que no muestran lo que cambió tras una acción), y con Redact también al armar
la página de arranque no se escribe. Se vuelve a medir cuando Redact deje de ser 0.x.

## Referencias

`gestoria/apps/app/{vite.config.ts,wrangler.jsonc,preview-as-files.ts,src/router.tsx,src/routes/}`,
`clinics/apps/dental-clinic/src/routes/__root.tsx`, ADR 0138, 0149 y 0203.
