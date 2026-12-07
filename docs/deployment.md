# Despliegue a producción

El VPS es compartido y OpenShip administra sus aplicaciones y el borde HTTPS.
odentIA es un proyecto, no el propietario del servidor. PostgreSQL de odentIA
no se comparte con OpenShip ni con las demás aplicaciones.

## Contrato de ejecución

- `compose.prod.yaml`, en la raíz del repositorio, usa rutas estándar de Docker
  Compose. Los servicios con `build` no declaran `image`: OpenShip construye sus
  artefactos y un refresh reutiliza los del despliegue anterior. No requiere GHCR.
- `Dockerfile` es la receta compartida de las aplicaciones. OpenShip construye un
  artefacto por servicio, secuencialmente, con caché de capas. No implica una única
  invocación de build ni que cada contenedor ocupe el tamaño completo de la imagen.
- PostgreSQL 18 lleva PGMQ y pg_cron mediante `infra/dev/postgres/Dockerfile`.
  Cambiarlo por una imagen stock sin esas extensiones no es una sustitución válida.
- `migrate` aplica las migraciones y carga las listas de diagnósticos oficiales
  del repositorio (`seed:diagnoses`: la CIE-11 de la OMS y la CIE-10 del MINSA, la
  de Perú, ADR 0103; sin cambios no escribe nada, y con `NODE_ENV=production` nunca
  carga las semillas de desarrollo). Termina después; detenido con código cero es
  su estado normal. API y worker dependen de su finalización. La CIE-10 de la OMS
  no está incluida: se carga con su archivo (`docs/development.md`).
- La historia de migraciones empieza en la base del 2026-10-24 (ADR 0088). Una
  base creada antes no se migra a ella, tampoco la de producción: se recrea su
  volumen antes de desplegar. Antes de esa fecha no hubo datos reales.
- El rol `dentalagent_app` y sus permisos por defecto los crea el init de la
  imagen (`infra/dev/postgres/init`), no las migraciones. Un PostgreSQL
  gestionado necesita crearlos aparte antes de migrar.
- La entrada pública es Cloudflare Tunnel (servicio `tunnel`, ver «Entrada por
  Cloudflare Tunnel»). La API además publica en loopback (host 3101) solo como
  vuelta atrás por el borde de OpenShip.
- En el VPS corren solo `postgres`, `migrate`, `api`, `worker`, `tunnel` y `backup`.
  Las pantallas (webs, panel, administración y app de las clínicas de los dos
  productos) son Workers de Cloudflare (ADR 0136-0138, «Las webs en Cloudflare
  Workers»); sus `server.mjs` quedan en el repositorio para volver al VPS.
- Las webs de marketing (`clinics/apps/web`, ADR 0046, 0062 y 0136) no corren en el VPS: son
  Workers de Cloudflare (ver «Las webs en Cloudflare Workers»). Leen los precios de
  `https://api.<dominio>`; su dirección canónica, su mapa del sitio y sus enlaces a `app.`
  y `api.` salen de `VITE_BASE_DOMAIN`: la canónica es `https://<dominio>`, no `WEB_URL`,
  que es el panel. El Libro de Reclamaciones y el correo de las guías envían desde el
  navegador a `api.`: el origen raíz `https://<dominio>` va en `TRUSTED_ORIGINS` y
  `COMPLAINTS_EMAIL` es el correo de odentIA que recibe el aviso de cada hoja.
  `hola@` de cada marca (ADR 0186) recibe las respuestas a la invitación que manda la
  administración desde su venta. hola@ entra al ARM por el Email Worker; desde ahí se responde
  con la dirección de quien escribe. No hay variable: sale de la marca.
- `pgdata` es persistente. Un redeploy puede reiniciar PostgreSQL; no debe borrar
  ni sustituir su volumen. No ejecutar `down -v` en producción.

### Ejecución sin OpenShip

Docker Compose 2.24 o posterior permite el archivo de entorno opcional del stack:

```bash
cp infra/prod/.env.example infra/prod/.env
# Rellenar infra/prod/.env antes de continuar.
docker compose --env-file infra/prod/.env -f compose.prod.yaml config --quiet
flock /run/lock/odentia-docker-deploy.lock \
  docker compose --env-file infra/prod/.env -f compose.prod.yaml up -d --build
```

Las rutas se resuelven desde la raíz, donde vive `compose.prod.yaml`. No copiar el
archivo a otro directorio sin conservar el árbol del repositorio. El túnel forma
parte del stack: fuera de OpenShip basta su clave, sin proxy HTTPS propio ni
puertos abiertos.

## Limpieza diaria de imágenes

Unir el PR deja la limpieza preparada en el repositorio. La activación es manual y la hace
el administrador del VPS. Las unidades para instalar a mano están en `docs/operations/`.

La limpieza intenta tomar `/run/lock/odentia-docker-deploy.lock` a diario a las 04:30 UTC.
Si el candado está ocupado, se salta ese día. Solo ejecuta `docker image prune -f`. Quita imágenes
sin etiqueta que ningún contenedor usa. Conserva las imágenes etiquetadas y los volúmenes.

Antes de activarla, el administrador debe hacer que todos los despliegues de ese Docker, incluidos
OpenShip y los manuales, usen el mismo candado en el VPS desde antes de construir o descargar
imágenes hasta terminar el despliegue. El candado solo coordina procesos que lo usan. Si OpenShip
no puede usarlo durante todo el despliegue, la limpieza queda desactivada.

Para un despliegue manual, usa el comando con candado de [Ejecución sin OpenShip](#ejecución-sin-openship).

Una vez comprobado el candado en todos los despliegues, copia el servicio y el temporizador
a `/etc/systemd/system/`. Crea el archivo vacío `/etc/odentia/deploy-lock-ready` y ejecuta
`systemctl daemon-reload` y `systemctl enable --now docker-image-prune.timer`. La primera
limpieza será a las siguientes 04:30 UTC con el servidor encendido y el candado libre.

## Entrada por Cloudflare Tunnel

Toda visita a odentIA entra por Cloudflare. El servicio `tunnel` (cloudflared) solo
abre conexiones de salida hacia Cloudflare y entrega cada visita por la red interna
del stack, así que nadie llega a odentIA yendo directo a la IP del servidor. El
servidor es compartido: sus puertos 80 y 443 siguen abiertos para las demás
aplicaciones de OpenShip, pero ya no llevan a odentIA. Se cierran solo cuando todas
entren por su propio túnel.

Un túnel y una clave por proyecto. Se crea en Cloudflare (Networking → Tunnels,
tipo Cloudflared); de su comando de instalación solo se usa la clave, que va en
`CLOUDFLARE_TUNNEL_TOKEN` del entorno production del proyecto. Sin ella Compose
rechaza el archivo. Quien tiene la clave puede recibir las visitas de odentIA: no
copiarla fuera de OpenShip y, si se filtra, renovarla en Cloudflare.

Rutas del túnel («Published application routes»), con el comodín al final:

| Dirección | Servicio |
| --- | --- |
| `api.<dominio>` | `http://api:3001` |
| `app.<dominio>` | `http://panel:3000` |
| `admin.<dominio>` | `http://admin:3000` |
| `<dominio>` y `www.<dominio>` | `http://web:3000` |
| `*.<dominio>` | `http://platform:3000` |

Salvo `api.`, esas rutas apuntan a servicios que ya no están en el compose: las direcciones
las atienden sus Workers. No se borran: su DNS con proxy es lo que deja correr la ruta del
Worker, y volver al VPS es devolver el servicio al compose.

Cloudflare crea el registro DNS de cada ruta salvo el del comodín: el CNAME `*` a
`<id del túnel>.cfargotunnel.com`, con proxy, se crea a mano. El certificado
universal de Cloudflare cubre `<dominio>` y `*.<dominio>`. Todas las direcciones
quedan sujetas a los límites de Cloudflare (en el plan gratuito, 100 MB por
petición y 100 s hasta la respuesta).

Cambio desde el borde de OpenShip, una vez y con unos minutos sin servicio:

1. Clave en `CLOUDFLARE_TUNNEL_TOKEN` y despliegue: el túnel queda «Healthy», sin rutas.
2. Quitar en OpenShip los dominios de odentIA. OpenShip borra los registros DNS que
   creó; borrar a mano los que queden con esos nombres.
3. Añadir las rutas y el CNAME `*`.
4. `CLIENT_IP_HEADER=cf-connecting-ip` y Apply/refresh de la API.

Comprobar que cada dirección responde y que la IP del servidor ya no lleva a
odentIA: `curl --resolve api.<dominio>:443:<IP del servidor> https://api.<dominio>/health`
debe recibir la página «Service not found» de OpenShip. Vuelta atrás: quitar las
rutas y el CNAME `*`, volver a exponer los dominios en OpenShip y
`CLIENT_IP_HEADER=x-real-ip`.

### latidIA en su dominio

La misma instalación sirve latidIA en su dominio (`latidia72.com`; decisión 9 del
issue 229): una base, una API y una administración; cada clínica abre en el dominio
de su producto. Con `MEDICAL_DOMAIN=latidia72.com` en la API y el worker:

- La API responde también en `api.latidia72.com` con la sesión de ese dominio (una
  instancia de Better Auth por dominio, misma base y mismo secreto). Quien trabaja
  en clínicas de los dos productos entra una vez en cada dominio.
- CORS acepta `latidia72.com`, `app.latidia72.com` y `*.latidia72.com`: los
  orígenes de `TRUSTED_ORIGINS` llevados a ese dominio, sin la administración.
- Los enlaces de una clínica de latidIA («Su enlace», los del correo, el registro,
  el portal y su passkey, el calendario, el chat y «Cómo llegar») van en
  `<clínica>.latidia72.com`.
- Panel y clínica abren cada clínica en su dominio con `VITE_DENTAL_DOMAIN` y
  `VITE_MEDICAL_DOMAIN` (argumentos de build). Los dos van en el proyecto: sin
  `VITE_MEDICAL_DOMAIN=latidia72.com`, una clínica de latidIA elegida en
  `app.odentia32.com` abre en el dominio de odentIA.

Pendiente fuera del código, en la cuenta de cada servicio:

1. Cloudflare: la zona `latidia72.com` y, en el mismo túnel si la cuenta lo
   permite, las rutas `api.`, `app.` y `*.` (más el CNAME `*` a mano).
2. Google OAuth: la dirección de vuelta `https://api.latidia72.com/api/auth/callback/google`.
3. Meta: el dominio `https://app.latidia72.com/` en la app de «Conectar con Facebook».
4. R2: `https://*.latidia72.com` en el CORS del bucket de adjuntos.
5. Correo: `hola@`, `privacidad@` y `soporte@latidia72.com` (Email Routing) y el remitente de los correos. `soporte@` recibe los datos de la carga inicial y lo publican el contrato de encargo y la página de subencargados.

El panel de `app.latidia72.com` y la app de sus clínicas (`clinics/apps/medical-clinic`) son
los Workers `latidia-panel` y `latidia-clinicas`, armados con `VITE_BASE_DOMAIN=latidia72.com`,
`VITE_API_URL=https://api.latidia72.com` y `VITE_PRODUCT=medical` (job `deploy-web`).
`api.latidia72.com` va por el túnel a la misma API.

La web de `latidia72.com` es la misma `clinics/apps/web` con ese build (el Worker `latidia-web`):
solo inicio, precios y las páginas legales
(`clinics/apps/web/src/lib/product-pages.json`); lo demás responde 404. El botón lleva al registro de `app.latidia72.com` (ADR 0248).

### gestorIA y la cuenta (apagado)

gestorIA es otro sistema que entra con la misma cuenta (ADR 0201). Todo lo suyo está apagado
mientras no se configure:

- `GESTORIA_DOMAIN` (API y worker): en ese dominio solo responde su entrada a la cuenta
  (`account.<dominio>/api/auth/*`, sin las rutas de organizaciones; ADR 0257: en ese dominio `api.` es el servidor de gestorIA, y esta API responde igual en cualquier host del dominio mientras el túnel no lo mande a otro lado), lo de la persona que usan Mi
  perfil y Soporte de la cuenta en gestorIA (`/api/account/two-factor`, `/api/account/close`,
  `/api/account/support/*` sin los casos de una clínica, `/api/uploads/avatar`; ADR 0218) y nada
  de las clínicas. Con él, el worker manda la respuesta a un caso pedido desde gestorIA a
  `https://app.<dominio>/cuenta/soporte`, con su marca.
  `/api/auth/token` da a quien entró un JWT de 15 minutos firmado (EdDSA) y
  `/api/auth/jwks` publica la llave para verificarlo. Los correos de esa entrada (verificar,
  entrar sin contraseña, cambiar el correo o la contraseña) salen con la marca de gestorIA y,
  en el pie, Términos, Privacidad y Ayuda de `https://<dominio>/terminos`, `/privacidad` y
  `/contacto`: su web tiene que tenerlas.
- `GESTORIA_SMTP_FROM` (API y worker): el remitente de esos correos, cuando su dominio tenga SPF y
  DKIM; vacío, el de `SMTP_FROM` con «gestorIA».
- `GESTORIA_ACCOUNT_EVENTS_URL` y `GESTORIA_ACCOUNT_EVENTS_SECRET` (API y worker): adónde
  (https) y con qué secreto (`whsec_` y al menos 24 bytes en base64) se avisa a gestorIA que
  se cerró una cuenta, firmado con Standard Webhooks. La API lo manda al cerrar; si falla, el
  worker lo reintenta (30 s, 1 min, 2 min… hasta una hora). Vacíos, los avisos se guardan y
  esperan: al configurarlos sale también lo anterior. Con el secreto puesto, en
  `account.<dominio de gestorIA>/api/account-apps/review` gestorIA pregunta, firmando con ese mismo
  secreto, por las personas que ya conoce (la revisión diaria de su copia); sin el secreto esa
  ruta no existe.
- `GESTORIA_CONTRACT_SECRET` (API): el secreto (`whsec_` y al menos 24 bytes en base64) con que
  gestorIA firma lo que le dice a la administración (el acuerdo, ADR 0211), otro que el de los
  avisos de la cuenta. Con él y `GESTORIA_DOMAIN`, en `account.<dominio de gestorIA>` existen
  `/api/contract/events` (abrió una cuenta, esto usó, pide soporte) y `/api/contract/state` (el
  estado de una cuenta: si puede seguir, su plan, cargos, pagos y avisos). Vacío, no existen.
  El servidor de gestorIA lleva el mismo valor en su `GESTORIA_CONTRACT_SECRET`: con él envía
  lo que espera en su bandeja de salida (cada 30 s, con la misma clave al reintentar) y pregunta
  el estado de cada tienda; vacío, guarda los avisos y sigue trabajando.
- `GESTORIA_CONTRACT_URL` (API y worker, con `GESTORIA_CONTRACT_SECRET` también en el worker):
  la dirección del servidor de gestorIA (`https://api.gestoria24.com`; `servidor.gestoria24.com` sigue de alias mientras haya apps instaladas y avisos de pago pendientes). Con ella, la
  administración le pide abrir la cuenta de un cliente, dejar entrar a soporte y quitar a una
  persona (ADR 0214) en `/acuerdo/pedidos`, firmado con el mismo secreto: la API lo manda al
  pedirlo y el worker lo reintenta con la misma clave. Vacía, los botones lo dicen y no se pide
  nada. El servidor de gestorIA acepta esos pedidos solo con su `GESTORIA_CONTRACT_SECRET`.

### gestorIA: su servidor, su base y su app (apagado)

gestorIA (`gestoria/`, ADR 0203) se despliega aparte de las clínicas y nada de lo suyo corre
mientras no se encienda. Para encenderlo, en este orden:

1. **La base.** En el contenedor `postgres` de producción, `gestoria/infra/create-database.sh` (con
   `POSTGRES_URL` del superusuario, `GESTORIA_OWNER_PASSWORD`, `GESTORIA_APP_PASSWORD` y
   `CLINICS_DB=dentalagent`): crea la base `gestoria`, su dueño `gestoria` y `gestoria_app`, con
   tope de conexiones y de tiempo por consulta, y deja que ninguno de los dos entre a la base de
   las clínicas (a cada usuario que hoy entra a ella se le da antes su permiso). Desde ahí, un
   usuario nuevo con login en la base de las clínicas (monitoreo, réplica) necesita su
   `GRANT CONNECT ON DATABASE dentalagent`.
2. **El respaldo.** En el entorno del servicio `backup` de las clínicas (el `.env` de su proyecto
   en OpenShip, `infra/prod/.env.example`), `GESTORIA_BACKUP_DATABASE_URL` (el superusuario sobre
   la base `gestoria`): cada vuelta la vuelca, la restaura para comprobarla y la sube, con la
   retención de `BACKUP_RETAIN` (14). Adónde (ADR 0246): con las cuatro de abajo, a su propio
   bucket privado de R2, en `database/<yyyy-mm-dd>T<hhmmss>Z.dump`; sin ellas, como antes, a
   `gestoria/` del bucket de las clínicas. Un fallo queda en el registro del servicio
   (`[backup] …: gestorIA: FALLO en …`); todavía no sale en Soporte. Solo se respalda la base:
   los archivos de los buckets de gestorIA no se respaldan por ahora (decisión del dueño).

   | Variable (servicio `backup`) | Valor |
   | --- | --- |
   | `GESTORIA_BACKUP_DATABASE_URL` | `postgres://<superusuario>:<clave>@postgres:5432/gestoria` |
   | `GESTORIA_BACKUP_BUCKET` | `gestoria-backups` |
   | `GESTORIA_BACKUP_S3_ENDPOINT` | `https://<id de la cuenta de Cloudflare>.r2.cloudflarestorage.com` |
   | `GESTORIA_BACKUP_S3_ACCESS_KEY` | el access key de un token de R2 «Object Read & Write» solo de `gestoria-backups` |
   | `GESTORIA_BACKUP_S3_SECRET_KEY` | el secret de ese mismo token |
3. **El servidor.** Un proyecto nuevo en OpenShip desde este repositorio, con
   `rootDirectory: gestoria` y `composePath: gestoria/compose.prod.yaml` (el contexto `..` es la
   raíz), y las variables de `gestoria/infra/prod/.env.example`. OpenShip aísla la red de cada
   proyecto: gestorIA llega al PostgreSQL con un enlace interno (`openship project connections
   create`) a la salida `url` del servicio `postgres` de las clínicas, que declara `expose: 5432`.
   El enlace lo nombra `shared-<id del servicio en minúsculas, con - por _>`, y ese es el host de
   `GESTORIA_DATABASE_URL` y `GESTORIA_APP_DATABASE_URL`. El servidor espera a la base antes de
   migrar (el enlace se arma después de crear los contenedores). En GitHub,
   `GESTORIA_OPENSHIP_PROJECT_ID` (variable); la llave es la de las clínicas salvo que haya
   `GESTORIA_OPENSHIP_DEPLOY_TOKEN`. Desde ahí cada cambio de `gestoria/` que llega a `main` se
   despliega solo en ese proyecto.
   Los archivos (ADR 0236 y 0246) van a dos buckets privados de R2, sin acceso público ni dominio,
   con un token de R2 «Object Read & Write» solo de esos dos (no de `gestoria-backups`). En el
   entorno del proyecto de gestorIA en OpenShip:

   | Variable (servidor de gestorIA) | Valor |
   | --- | --- |
   | `GESTORIA_S3_ENDPOINT` | `https://<id de la cuenta de Cloudflare>.r2.cloudflarestorage.com` |
   | `GESTORIA_S3_REGION` | `auto` |
   | `GESTORIA_S3_ACCESS_KEY` | el access key de ese token |
   | `GESTORIA_S3_SECRET_KEY` | el secret de ese token |
   | `GESTORIA_S3_BUCKET` | `gestoria` (lo de la tienda) |
   | `GESTORIA_S3_ATTACHMENTS_BUCKET` | `gestoria-attachments` (lo de las clientas; nuevo) |

   `GESTORIA_S3_BUCKET` deja de ser `gestoria-medios`. Sin `GESTORIA_S3_*` no se sube nada (503) y
   la app lo dice. Lo que todavía esté en la base se muda solo al arrancar.
4. **El dominio.** `gestoria24.com` en Cloudflare, con la misma regla de todo dominio (ADR 0257):
   `api.` es el servidor de la app y `account.` la cuenta. En el túnel, `account.gestoria24.com` →
   `http://api:3001` (la cuenta, en la API de las clínicas) y `api.gestoria24.com` →
   `http://gestoria-api:3201`; `servidor.gestoria24.com` → `http://gestoria-api:3201` sigue de
   alias (apps de reparto ya instaladas, avisos de pago pendientes). Para las apps de reparto
   instaladas, que entran por `api.gestoria24.com/api/auth/*`, una regla del túnel por ruta
   (`^/api/auth/`) de `api.gestoria24.com` → `http://api:3001`, antes de la general; se quita
   cuando ya no queden. En Google, la dirección de retorno
   `https://account.gestoria24.com/api/auth/callback/google`.
   En la API y el worker de las clínicas, `GESTORIA_DOMAIN=gestoria24.com`,
   `GESTORIA_ACCOUNT_EVENTS_URL=https://api.gestoria24.com/avisos/cuenta` y el mismo
   `GESTORIA_ACCOUNT_EVENTS_SECRET` que el servidor de gestorIA; y `https://app.odentia32.com` en
   `TRUSTED_ORIGINS` (de ahí sale `https://app.gestoria24.com`).
5. **La app.** En GitHub, `GESTORIA_ACCOUNT_URL=https://account.gestoria24.com` y
   `GESTORIA_API_URL=https://api.gestoria24.com` (lo mismo en el entorno del servidor de gestorIA): desde ahí el CI publica el Worker
   `gestoria-web`; su ruta `app.gestoria24.com/*` se pone en el panel de Cloudflare. Es TanStack
   Start en modo SPA (ADR 0258): se publican solo los archivos de `dist/client`, sin código de
   servidor.

6. **La web.** El CI publica `gestoria/apps/web` en el Worker `gestoria-sitio` (solo archivos,
   sin rutas) cada vez que cambia. Una vez, en Cloudflare: borrar los registros A y CNAME `www`
   de `gestoria24.com` que apuntan a Namecheap; en el Worker `gestoria-sitio`, *Settings ›
   Domains & Routes › Add › Custom domain* `gestoria24.com`; una regla de redirección (*Rules ›
   Redirect Rules*) de `www.gestoria24.com/*` a `https://gestoria24.com/${1}` (301, con la
   consulta), con un registro `www` proxied (AAAA `100::`) para que la regla lo reciba; y en
   *Email › Email Routing*, `hola@gestoria24.com` reenviado al correo que elija el equipo. El
   botón de WhatsApp sale con `SALES_WHATSAPP` (variable del repositorio, E.164); sin ella, la
   web manda a `/contacto`.
7. **gestorIA Reparto** (la app del repartidor, solo Android; ADR 0249). No tiene web ni dominio
   propio. La web (`gestoria-sitio`) sirve `gestoria24.com/android`, la descarga, y
   `gestoria24.com/delivery`, el seguimiento de la clienta; ambas preguntan a
   `GESTORIA_API_URL`, sin cuenta. Publicar la web y el servidor juntos: los avisos nuevos ya
   enlazan a `/delivery`. La descarga aparece sola cuando el dueño sube el APK firmado y su
   manifiesto al bucket (pasos en `gestoria/apps/reparto-android/README.md`); el CI no publica
   APK. Si se llegó a montar la web anterior, quitar a mano: la ruta y el Worker
   `gestoria-reparto` con su registro en Cloudflare, `https://reparto.odentia32.com` de
   `TRUSTED_ORIGINS` de la API de las clínicas, `GESTORIA_REPARTO_URL` del servidor de gestorIA y
   la variable `GESTORIA_GOOGLE_LOGIN` del repositorio si solo se usaba para ella.
8. **La web de cada tienda** (`<tienda>.gestoria24.com`, `gestoria/apps/storefront`): Astro con
   servidor en su propio Worker, `gestoria-storefront`, que el CI publica cuando cambia. Una vez, a
   mano en Cloudflare:
   1. Una clave al azar de 32 caracteres o más (`openssl rand -base64 33`), la misma en los dos
      lados: en el `.env` del servidor de gestorIA como `GESTORIA_STOREFRONT_KEY` (y reiniciarlo), y
      en el Worker con `pnpm exec wrangler secret put GESTORIA_STOREFRONT_KEY` desde
      `gestoria/apps/storefront` (o *Workers › gestoria-storefront › Settings › Variables and
      Secrets › Add › Secret*). Sin ella, la API cuenta a todas las clientas como una sola IP.
   2. DNS de `gestoria24.com`: un registro `*` proxied (AAAA `100::`). Los nombres fijos (`app`,
      `api`, `account`, `servidor`, `www` y la raíz) siguen con los suyos: el comodín no los pisa.
   3. En *Workers Routes* de la zona, primero las rutas sin Worker (*Worker: None*) para cada nombre
      que no es de una tienda: `api.gestoria24.com/*` (la API de gestorIA, por el túnel),
      `servidor.gestoria24.com/*` (su alias), `account.gestoria24.com/*` (la cuenta),
      `app.gestoria24.com/*` y `www.gestoria24.com/*`. Hacen
      falta también para `app` y `www`: sin ellas, el comodín se los lleva aunque sean dominios
      propios de un Worker (comprobado el 29 nov). Después, `*.gestoria24.com/*` al Worker
      `gestoria-storefront`. Esos nombres están reservados: ninguna tienda puede tomarlos
      (`RESERVED_LINK_NAMES` de `brand.ts`). Un nombre nuevo fuera del comodín lleva su ruta sin
      Worker antes de publicarlo.
   4. Comprobar: `https://<link de una tienda>.gestoria24.com/` muestra su catálogo; un nombre que no
      existe responde «No encontramos esta tienda» (404).

La entrada de gestorIA a la cuenta sigue respondiendo 404 hasta que sus correos tengan su marca
(cambio aparte en `shared/packages/mail`).

### vistIA en su dominio

vistIA, el producto de las ópticas (ADR 0169), va en `vistia20.com` igual que latidIA en el
suyo: con `OPTICAL_DOMAIN=vistia20.com` en la API y el worker, la API responde también en
`api.vistia20.com` con su propia sesión, CORS acepta `vistia20.com`, `app.vistia20.com` y
`*.vistia20.com`, y los enlaces de una óptica van en `<óptica>.vistia20.com`. Sin
`OPTICAL_DOMAIN`, sus ópticas van en el dominio de la plataforma. El remitente de sus
correos, `OPTICAL_SMTP_FROM` cuando el dominio tenga SPF y DKIM; vacío, el de `SMTP_FROM`
con «vistIA».

Pendiente fuera del código, como con latidIA:

1. Cloudflare: la zona `vistia20.com` y, en el mismo túnel, las rutas `api.`, `app.` y `*.`
   (más el CNAME `*` a mano). Las rutas de los Workers en el panel de Cloudflare:
   `vistia20.com/*` a `vistia-web`, `app.vistia20.com/*` a `vistia-panel` y
   `*.vistia20.com/*` a `vistia-clinicas` (con **Fail open** y las exclusiones de `api.`
   y `app.`, como en latidIA).
2. Google OAuth: la dirección de vuelta `https://api.vistia20.com/api/auth/callback/google`.
3. Meta: el dominio `https://app.vistia20.com/` en la app de «Conectar con Facebook», y la
   plantillas `vistia_invitar_a_volver_v1` y `vistia_lentes_listos_v1` («Tus lentes están listos», ADR 0172) cuando una óptica conecte su WhatsApp.
4. R2: `https://*.vistia20.com` en el CORS del bucket de adjuntos.
5. Correo: `hola@`, `privacidad@` y `soporte@vistia20.com` (Email Routing) y el remitente.
6. Administración: «Plan vistIA», empezando con los precios del de latidIA, con «Mostrar en la
   web». Mientras no exista, la web de vistIA dice «Escríbenos» en vez de «Empieza gratis».

El panel de `app.vistia20.com` y la app de sus ópticas (`clinics/apps/optical-clinic`) son los Workers
`vistia-panel` y `vistia-clinicas`, armados con `VITE_BASE_DOMAIN=vistia20.com`,
`VITE_API_URL=https://api.vistia20.com` y `VITE_PRODUCT=optical`; la web, `vistia-web`, la misma
`clinics/apps/web` con `VITE_PRODUCT=optical` (job `deploy-web`). Todos los armados conocen
`VITE_OPTICAL_DOMAIN=vistia20.com`.

La web de `vistia20.com` sirve sus 22 páginas (`clinics/apps/web/src/lib/product-pages.json`); lo demás
responde 404, como la de latidIA. Muestra el plan de lista de
vistIA marcados «Mostrar en la web».

## Las webs en Cloudflare Workers

Las webs de marketing (ADR 0136) se publican como Workers del plan gratuito,
`odentia-web`, `latidia-web` y `vistia-web` (`clinics/apps/web/wrangler.jsonc`), fuera de OpenShip. El job
`deploy-web` del CI las arma con `WEB_TARGET=cloudflare` y su dominio y las publica al
pasar las pruebas de main; en un PR solo comprueba que se arman. Leen los precios de
`https://api.<dominio>` y cada página armada se guarda 30 segundos en la caché de
Cloudflare; los últimos precios leídos, un día, para cuando la API se reinicia. Solo
responden en su dominio: `workers_dev` y `preview_urls` están apagados.

Una pantalla nunca se publica antes que su servidor ni sin él: `deploy-web` espera a
`deploy` (las clínicas) y a `deploy-gestoria`, y cada sistema publica sus pantallas solo si
su servidor quedó desplegado o no tenía nada que desplegar. Si un servidor no se desplegó,
sus pantallas siguen las anteriores y la corrida queda en rojo. Lo vigila
`scripts/ci-orden.test.mjs`, que corre en `alcance` antes que todo.

Configurar en GitHub, antes de unir:

- Variable `CLOUDFLARE_ACCOUNT_ID`: el id de la cuenta de Cloudflare de las zonas.
  Sin ella el job solo comprueba, también en main.
- Secreto `CLOUDFLARE_API_TOKEN`: un token con la plantilla «Edit Cloudflare Workers»,
  limitado a esa cuenta. Solo publica los Workers: los dominios se agregan a mano.
- En Cloudflare, Workers › Overview: el subdominio `workers.dev` de la cuenta, si
  nunca se eligió; sin él el primer despliegue falla.

Cambio de la entrada, hecho el 2026-11-03 en las dos webs y sin cortar el servicio:

1. Con el primer despliegue, abrir `odentia-web.<subdominio>.workers.dev`: inicio,
   precios con sus cifras, una página que no es de latidIA en la de latidIA.
   Ahí la caché no actúa, así que lo que mide es lo peor.
2. En Workers › `odentia-web` › Metrics, la CPU por petición. Medido: mediana 2,3 ms,
   p90 21 ms, sin cortes por CPU.
3. En Workers › `odentia-web` › Domains › Add Route, zona `<dominio>`, dos rutas:
   `<dominio>/*` y `www.<dominio>/*` (nunca el `*.<dominio>/*` que propone, que tomaría
   `app.`, `api.`, `admin.` y las clínicas), con **Fail open**: pasado el límite diario de
   peticiones del plan, la visita sigue por el túnel (un error del Worker o pasar la CPU
   muestran un error de Cloudflare, 1101 o 1102). El DNS y el túnel no cambian.
4. Comprobar `https://<dominio>/precios`, que `https://www.<dominio>/precios` redirige
   y que la segunda visita responde `CF-Cache-Status: HIT`.

Lo mismo con `latidia-web` y `latidia72.com`. Las rutas viven en el panel de Cloudflare
y no en `wrangler.jsonc`: wrangler no sabe ponerles Fail open, y publicar sin `routes` no
las toca. Desde el 2026-11-03 el VPS ya no sirve las webs (sin `web` ni `latidia-web` en el
compose), así que pasado el límite diario Fail open lleva a un servicio que no existe. Las rutas del túnel de `<dominio>` y `www.<dominio>` se quedan por su DNS.
Volver al VPS es devolver los dos servicios al compose (el adaptador de Node sigue en
`clinics/apps/web` para `pnpm dev`) y quitar las rutas del Worker.

### El panel y la administración en Workers

`odentia-admin`, `odentia-panel` y `latidia-panel` (ADR 0137) se publican con el mismo job y
los mismos dominios con que se arman en el VPS. La entrada es igual que la de las webs: en
cada Worker › Domains › Add Route, **Fail open**, con el patrón exacto (`admin.odentia32.com/*`,
`app.odentia32.com/*`, `app.latidia72.com/*`; nunca `*.<dominio>/*`, que tomaría las clínicas).
Desde el 2026-11-03 ya no están en el compose, así que pasado el límite diario de peticiones
Fail open lleva a un servicio que no existe, igual que un error del Worker o pasar la CPU
(1101 o 1102). Volver al VPS es devolver el servicio al compose y quitar la ruta.

### La app de las clínicas en Workers

`odentia-clinicas` y `latidia-clinicas` (ADR 0138) se publican con el mismo job. Su entrada es una
ruta comodín, `*.odentia32.com/*` y `*.latidia72.com/*`, con **Fail open**. Antes de ponerla,
cada dirección que no es una clínica tiene que tener su propia ruta, que gana por ser más
específica: `app.`, `admin.` y `www.` ya van a sus Workers, y `api.<dominio>/*` (y
`media.odentia32.com/*`, los archivos de R2) se agregan en la zona, en Workers Routes, con
Worker «None», para que sigan yendo al VPS y a R2. Un subdominio nuevo con proxy en esas zonas
necesita lo mismo, y entrar en `SYSTEM_SUBDOMAINS` (abajo). `platform` y `latidia` ya no están en
el compose: volver al VPS es devolverlos y quitar la ruta comodín.

#### Solo los subdominios de clínicas reales llegan al Worker

Con la ruta comodín, un subdominio inventado (`graylog.latidia72.com/login`) también llega al
Worker y gasta una petición del tope diario de la cuenta: el 15 nov un robot lo agotó y se
cayeron todas las pantallas (ADR 0193). En cada zona, una regla personalizada de WAF con Block,
`Solo los hosts del sistema y de sus clínicas…`, bloquea antes del Worker todo
`*.<dominio>` que no esté en su lista: los del sistema (`www`, `app`, `admin`, `api`, `media`;
`SYSTEM_SUBDOMAINS` de `clinics/packages/services/src/clinic-hosts.ts`) y uno por cada clínica y demo
de la base, en el dominio de su producto. Es aparte de «Bloquear robot de escaneo y rutas de
archivos secretos», que el sistema no toca. La API la pone al día al abrir, renombrar o borrar
una clínica, con el alta asistida y al pedir o borrar una demo; el worker, al armar o vencer
una demo, al arrancar y cada hora (un GET por zona, que solo escribe si la lista cambió). Un
fallo queda en el registro (`clinic-hosts:`) y la clínica se crea igual: su subdominio queda
bloqueado como mucho hasta la próxima hora. Si la lectura de las clínicas falla o la
expresión pasaría de 4000 caracteres, la regla queda como estaba; desde 3200 el registro avisa
que hay que pasar a Workers Paid o a otra estrategia.

Variables, en el entorno production del proyecto (las leen la API y el worker). Sin el token o
sin ninguna zona no se llama a Cloudflare y el arranque lo dice:

- `CLOUDFLARE_WAF_TOKEN`: token de Cloudflare (My Profile › API Tokens › Create Custom Token)
  con el permiso «Zone › Zone WAF › Edit» (si no aparece, «Zone › Firewall Services › Edit») y,
  en Zone Resources, «Include › Specific zone» solo `odentia32.com` y `latidia72.com`. Es otro
  que el `CLOUDFLARE_API_TOKEN` del CI, que solo publica Workers.
- `CLOUDFLARE_ZONE_ID`: el id de la zona de `odentia32.com` (Overview de la zona, «Zone ID»).
- `MEDICAL_CLOUDFLARE_ZONE_ID`: el de `latidia72.com`.
- `OPTICAL_CLOUDFLARE_ZONE_ID`: el de `vistia20.com`, cuando su dominio esté en Cloudflare; con
  `OPTICAL_DOMAIN` vacío, sus ópticas van en `odentia32.com` y entran en esa lista.

Activarla: crear el token, poner las tres variables, desplegar y mirar en el registro de la API
`clinic-hosts: regla de odentia32.com creada` (y la de latidIA). En Security › WAF › Custom rules
de cada zona aparece la regla nueva al final. Comprobar que la web, `app.`, `admin.`, `api.`,
`media.` y una clínica responden, y que `https://<inventado>.odentia32.com/login` da 403 de
Cloudflare. Volver atrás: apagar la regla en el panel (el sistema la deja apagada y solo cambia
su lista) o quitar el token y borrarla.

## Variables: una sola fuente

En OpenShip, las variables comunes viven en el entorno **production del proyecto**.
No copiar `.env.example` a los entornos de cada servicio ni mantener copias de los
secretos. Los overrides por servicio tienen precedencia y pueden eclipsar cambios
del proyecto. La API usa 3001 por defecto. Una variable con el valor por defecto del código no se
pone en el proyecto: las pruebas corren con ese valor.

Para Compose manual, la misma fuente es `infra/prod/.env`, excluido de Git y del
contexto Docker. Los secretos se generan una vez, se conservan y se rotan mediante
un procedimiento explícito; no regenerarlos para corregir un deploy.

Las `VITE_*` de las pantallas ya no son del proyecto de OpenShip: van en el job `deploy-web`
del CI, por producto. `VITE_GESTORIA_DOMAIN=gestoria24.com` va en el panel y las clínicas de
los tres productos: con él, sus tiendas de gestorIA salen en el selector y abren con el pase
(ADR 0217); sin él, no salen. Las variables de runtime requieren **Apply/refresh**,
que recrea los contenedores. Un restart solo reinicia con la configuración antigua.

`ADMIN_URL` es el origen HTTPS exacto de administración y forma parte de la
frontera de autorización de sus peticiones. Añadirlo a `TRUSTED_ORIGINS`, publicar
su DNS y enrutarlo al servicio `admin` antes de habilitar personal. Aplicar las
migraciones antes de API/worker; no hay fallback de seguridad para tablas
administrativas ausentes. El bootstrap nominal y TOTP se describen en
`development.md`.

### Bucket de adjuntos: CORS para las tomografías

Las tomografías van del navegador directo al bucket de adjuntos
(`S3_ATTACHMENTS_BUCKET`) con URLs firmadas (ADR 0055), y el visor las lee de la
misma forma. El bucket sigue privado, pero debe aceptar CORS desde la plataforma.
Sin CORS, la subida se detiene con un aviso y la tomografía queda a medias. En R2
(Configuración del bucket › CORS):

```json
[
  {
    "AllowedOrigins": ["https://*.<dominio>"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["content-type", "range"],
    "ExposeHeaders": ["content-length", "content-range", "etag"],
    "MaxAgeSeconds": 3600
  }
]
```

En desarrollo, `infra/dev/storage-init.sh` pone esta misma regla al bucket de
adjuntos de RustFS, con `https://*.localhost`, y e2e la pone con el dominio de
cada ejecución (`clinics/e2e/stack.ts`): RustFS no da CORS por defecto. `S3_ENDPOINT`
debe ser una dirección que el navegador alcance, la misma que ya usan las
imágenes de la galería.

### IP de quien pide

`CLIENT_IP_HEADER` es la cabecera de la que la API toma la IP de cada persona
para el límite de intentos de Better Auth (3 inicios de sesión cada 10 s por
dirección, por ejemplo) y para la IP de cada sesión. Vacía, nadie tiene IP: todas
las clínicas comparten un límite por ruta, la API lo avisa al arrancar y Better
Auth con «Rate limiting could not determine a client IP».

Va una cabecera que **reescribe** siempre quien está delante, nunca una que solo
reenvía: cualquier otra la escribe el cliente y estrena un límite en cada intento.
Una sola: si la petición no la trae, Better Auth vuelve al límite compartido.

- Con el túnel: `CLIENT_IP_HEADER=cf-connecting-ip`. Cloudflare la reescribe en cada
  visita y el túnel es la única entrada. Deja de ser segura si los dominios de
  odentIA vuelven al borde de OpenShip: el servidor acepta HTTPS directo, sin
  Cloudflare, y el borde la deja pasar tal como llega.
- Por el borde de OpenShip (vuelta atrás): `CLIENT_IP_HEADER=x-real-ip`. El borde
  la reescribe con la dirección que vio conectar, que toma de `CF-Connecting-IP`
  solo cuando conecta un rango de Cloudflare (`set_real_ip_from`).
- Nunca `x-forwarded-for`: los proxies le añaden su dirección a la que trae la
  petición, así que llega con dos o más y Better Auth no la acepta.

### Modelo del agente

Un solo modelo para toda clínica, «ChatGPT 6», y odentIA pone la cuenta
(`docs/decisions/0052-un-solo-modelo-para-el-agente.md`). API y worker leen
`LLM_OPENAI_API_KEY`; sin ella, Recepción no se enciende («El modelo responde»),
el agente deriva cada caso y Soporte del back-office recibe el caso automático
«Modelo sin responder» con la variable que falta. La clínica nunca ve la
variable. `LLM_OPENAI_BASE_URL` solo hace falta con una pasarela propia. `LLM_MODEL=fake` es solo para desarrollo y pruebas: con
`NODE_ENV=production` y canales reales (`CHANNEL_SENDER_MODE=live` en el worker,
`CHANNEL_VALIDATE_EXTERNAL` distinto de `false` en la API) ni la API ni el worker
arrancan con él.
Con `NODE_ENV=production` el worker tampoco arranca sin `CHANNEL_SENDER_MODE`:
sin ella simularía cada envío y el hilo lo mostraría como enviado.

### Sugerencias de direcciones

Solo la API lee `GOOGLE_MAPS_API_KEY` (la sede: Google Places, Autocomplete y Place
Details Essentials; la clave se restringe a «Places API (New)» y la cuenta necesita
la facturación activa) y `GEOAPIFY_API_KEY` (la dirección de la persona). Sin ellas
los campos son los de siempre. Cada clínica tiene un tope diario (200 búsquedas de
sede y 600 de pacientes) y, con `GEOAPIFY_DAILY_LIMIT` (3 000 por defecto, el plan
gratis), la administración ve en su Inicio el día que se acabaron. Motivos y costos
en la ADR 0077.

### Búsqueda con vectores del agente

API y worker leen `EMBEDDINGS_MODEL`, `EMBEDDINGS_BASE_URL` y `EMBEDDINGS_API_KEY`
(cualquier endpoint compatible con OpenAI; `EMBEDDINGS_TIMEOUT_MS` opcional) y la
base necesita la extensión `vector`. Sin `EMBEDDINGS_MODEL` el agente busca solo
por palabras: el banco de la ADR 0021 midió 11 de 35 aciertos así, contra 32 de 35
con vectores. `fake` vectoriza por letras sin red y es solo para desarrollo y
pruebas. Detalle en `development.md`.

### SMTP

`SMTP_PORT=465` usa TLS implícito; `587` usa STARTTLS cuando el servidor lo
ofrece. El mailer deja esa selección a Nodemailer y respeta un `secure` explícito
del caller. SMTP local de desarrollo, como Mailpit en 1025, sigue sin TLS.
No desactivar la validación de certificados para corregir la conexión. Autenticar
contra SMTP no demuestra que el proveedor acepte el remitente ni entregue el correo.

`SUPPORT_INBOX_EMAIL` es el buzón de soporte de odentIA: el worker le envía
«Caso nuevo» y «La clínica respondió», con el botón a Soporte en `ADMIN_URL`.
Vacío, esos avisos quedan pendientes y el caso sigue en la bandeja de Soporte.

Al buzón de soporte de cada marca (`soporte@` de su dominio, el que nombra la carta de
bienvenida) llegan además, por correo y fuera del sistema, los archivos de pacientes que
la carta le pide a una clínica nueva para cargarlos (ADR 0104). Dentro de la app esos datos
son solo del rol Administración, así que el buzón lo lee solo quien tiene ese rol; si entra
alguien con solo el rol Soporte, `SUPPORT_INBOX_EMAIL` pasa a otra dirección que lea esa
persona. Cada archivo recibido se anota a mano con el día en que llegó y su fecha de
borrado; el correo y su adjunto se borran al terminar la carga y, como máximo, a los 30 días
de recibidos, a mano: nada los borra solo. Es la constancia interna de cómo se cumple lo
que promete la carta, no una evaluación de cumplimiento legal.

### Correo entrante y saliente de la administración

`soporte@`, `contacto@`, `hola@` y `fundadores@` de los tres dominios, y por el atrapa todo
la dirección de cada persona del equipo (`<mail_local>@`, la que se ve en Equipo), pasan por
el Email Worker `sallca-correo-entrante` (`infra/cloudflare/email-inbound`, ADR 0185): los
buzones los reenvía al buzón de siempre (`FORWARD_TO`) y la dirección de una persona, a su
copia (`mail_copy_to`, que tiene que estar verificada en Email Routing); además los manda
firmados a `POST /api/inbound/email`, donde la administración los liga a su cliente. Una
dirección que no es de nadie se rechaza. Lo que se responde desde el ARM sale con el nombre
y la dirección de quien responde (lo de `soporte@`, desde `soporte@`), con `Reply-To` igual
al remitente, y no deja copia en el buzón. `CONVERSATION_SMTP_USER` y
`CONVERSATION_SMTP_PASS` (opcionales, juntas) son otro canal de ZeptoMail del mismo
`SMTP_HOST` para esas conversaciones; vacías, salen por el de siempre. `INBOUND_EMAIL_SECRET` va en la API (entorno de
producción del proyecto) y, con el mismo valor, como secreto del Worker; sin él la ruta
responde 503 y el correo sigue llegando solo al buzón. Se genera una vez (`openssl rand -hex 32`);
rotarlo es cambiarlo en los dos lados a la vez. El Worker no se despliega desde el repositorio
ni desde el CI: los pasos, las reglas de Email Routing y el paso de `vistia20.com` de Namecheap
a Cloudflare están en su `README.md`. Los adjuntos que guarda la administración (PDF, imagen,
xlsx, csv y docx, solo para Administración) los borra el worker a los 30 días; la copia del
buzón sigue el plazo de arriba, a mano.

`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT` (`mailto:` de odentIA) son
las claves de los avisos en el equipo (ADR 0177): la API sirve la pública y el worker
envía con el par. Son una sola para los tres productos y se generan una vez
(`npx web-push generate-vapid-keys`); cambiarlas deja sin avisos a todos los equipos
suscritos hasta que cada persona los vuelva a activar. Vacías, no se ofrecen.

## CI y despliegue automático

`.github/workflows/ci.yml` decide primero qué corre el cambio (job `alcance`, con
`scripts/ci-alcance.mjs`; ver ADR 0140). Un cambio sin nada que probar no corre nada:
documentación, skills, subagentes y configuración de Claude, lo del editor,
`skills-lock.json`, `.gitignore`, el compose de desarrollo y el propio
`ci-alcance.mjs`. Ese script se prueba a sí mismo cada vez que corre: antes de decidir,
comprueba sus reglas con ejemplos y, si una da otra cosa, falla el job `alcance`. En un PR compara
contra el primer padre de la unión que prueba GitHub (el `main` de ahora), no contra
`pull_request.base.sha`, que puede ser una punta anterior y sumar como propio lo que
otros PR unieron después. Un cambio de código prueba los paquetes afectados según el grafo de Turbo,
y las reglas que leen el repositorio entero corren siempre en el job `arquitectura`.
La imagen de la app se construye solo si cambian `api` o `worker`, y E2E solo si el
cambio toca algo más que la web de marketing. Un archivo fuera de `clinics/`, `admin/`,
`shared/` y `gestoria/` (CI, Dockerfile, infraestructura, raíz) corre todo. No hay entornos por PR:
la comprobación de la imagen es lo único que la valida antes de fusionar. Un push a
`main` que cambia `api` o `worker` ejecuta el CLI oficial
`openship deploy --commit "$GITHUB_SHA" --watch` solo después de que pasen sus jobs.

Con lo afectado en verde, el job `codigo-probado` anota en el último commit del PR
(estado `ci/codigo-probado`) el árbol que probó: la unión del PR con `main` de ese
momento. Al unirlo, `ya-probado` compara ese árbol con el de `main`: si son iguales,
`main` despliega sin volver a probar; si `main` avanzó entretanto (otra unión), o el PR
vino de un fork y no pudo anotarlo, prueba lo afectado otra vez. Poner la rama al día
con `main` y esperar su CI antes de unir evita la segunda corrida. El CLI envía el
despliegue y espera su resultado; no hay controlador propio ni bucle HTTP de espera.

Configurar en GitHub:

- Variables `OPENSHIP_URL` (origen HTTPS del panel) y `OPENSHIP_PROJECT_ID`.
- Secreto `OPENSHIP_DEPLOY_TOKEN`: grants `project:<id>:read,write` y
  `github_repository:darvin2c/odentIA:read`. El permiso del proyecto no concede
  acceso al origen Git. Tiene caducidad; renovarlo antes de que expire.

El job registra el token con `openship context add … --use`, no con `login`:
`login` lo valida listando tokens, algo que un token acotado no puede hacer, y
falla con «Could not validate the token». El acceso real lo comprueba `deploy`.

En OpenShip, mantener **Auto-deploy por push desactivado en producción**: el job
anterior es el único disparador automático. La GitHub App sigue dando acceso al
repo. El deploy manual queda disponible para operación y recuperación, pero no
sustituye las comprobaciones del CI. Para operar a mano, instalar el CLI oficial y
ejecutar `openship login`; en esta instalación el API se alcanza bajo
`https://ops.darvincotrina.com/api/proxy`. El token queda en el contexto privado
del CLI; no guardarlo en el repositorio. Nunca ejecutar `project delete` sobre el
ID de producción.

OpenShip publica además un check `build:<servicio>` por servicio desplegado y
marca como fallidos los que no llegaron a desplegarse porque otro falló antes;
esos checks no los crea el repositorio y no indican un fallo de código.

Los dominios de odentIA no se exponen en OpenShip: son rutas del túnel. Exponerlos
reabre la entrada directa al servidor y hace falsificable `cf-connecting-ip`; solo
como vuelta atrás (ver «Entrada por Cloudflare Tunnel»), y entonces cada superficie
se expone una vez: `api.` (api, 3001). Las pantallas no corren en el VPS (ADR 0136-0138).

Configurar `composePath=compose.prod.yaml` y dejar el directorio raíz vacío en el
proyecto. No importar una copia temporal de Compose con placeholders interpolados.
Si se necesita corregir configuración mediante CLI, `openship api` usa el contexto
local; no imprimir ni copiar sus tokens en logs.

El Dockerfile no usa extensiones exclusivas de BuildKit ni declara un frontend
externo. Esto evita que OpenShip fuerce la ruta de transporte del contexto asociada
a esa directiva. CI sigue utilizando BuildKit mediante buildx.

## Demos para presentar

Las demos se crean en la administración, en Clínicas › «Crear demo» (ADR 0096): producto, tipo de clínica o consultorio, tamaño, meses de historia, país y quién la presenta. Las arma el worker en una sola transacción (unos segundos a un par de minutos), cada día de su zona las pone al día y borra solas las que nadie abre en 60 días. Necesitan el plan de lista de su producto («Plan odentIA» o «Plan latidIA») y la biblioteca de servicios (`seed:procedures`). Su canal tiene claves falsas y su equipo, correos de `example.com`: nada sale a una persona.

Borrar una demo (y volver a empezar) borra su clínica entera con las comprobaciones de la base suspendidas dentro de esa transacción, así que necesita la conexión owner (`DATABASE_URL`, superusuario de la imagen). Solo actúa sobre una clínica con su fila en `admin.saas_demo`: una clínica real nunca se borra. La semilla de desarrollo se niega a correr con `NODE_ENV=production`.

## CIE-10 del MINSA en producción

Perú trabaja con la CIE-10 del MINSA, la del registro HIS (ADR 0103). Su hoja
oficial vive en el repositorio (`clinics/packages/db/seeds/oficiales/ICD-10-PE/2024-07/`) y
`migrate` la carga en cada despliegue, como la CIE-11: no hay que hacer nada a mano.
Antes de escribir comprueba su SHA-256 y que venga completa (cada letra de la A a la
Z, sin la U, y más de 10 000 códigos); si no, no escribe nada y el despliegue se
detiene.

Para comprobar en producción, después del primer despliegue con ella:

```sql
SELECT edition, official, code_count, loaded_at
FROM catalog.diagnosis_code_release WHERE system_key = 'ICD-10-PE';
```

Debe aparecer la edición `2024-07`, `official = true` y `15037` códigos. En una
clínica de Perú que no eligió otra lista (las demos nacen con la CIE-11), buscar
«caries» en una atención, elegir K02.1 y cerrarla.

Una edición nueva del MINSA se descarga desde REUNIS
(https://www.minsa.gob.pe/reunis/?op=3&niv=1, «Manuales y Códigos» › «CIE-10 (MINSA –
Excel)») tal como viene, sin abrirla ni guardarla con Excel. Va en su carpeta con su
edición, con su SHA-256 y su edición en `diagnosis-catalog.ts`. Antes de cambiar la
cantidad de códigos que fija la prueba, comparar con la anterior.

## Backups y recuperación

El servicio `backup` usa `pg_dump` de PostgreSQL 18 y rclone oficial fijado por
versión. El bucket R2 debe existir y ser privado. El token necesita acceso de
lectura/escritura a sus objetos; `no_check_bucket=true` evita solicitar permisos
de administración de buckets.

- `BACKUP_S3_ENDPOINT` es el endpoint S3 de la cuenta, sin nombre de bucket.
- `BACKUP_BUCKET` selecciona el bucket de backups; no usar el bucket público de
  avatares. `BACKUP_RETAIN` conserva los últimos dumps y `BACKUP_INTERVAL` determina
  el intervalo entre ejecuciones.
- Un bucket vacío desactiva el servicio, solo admisible fuera de producción. En
  producción deben configurarse bucket y credenciales.
- Cada volcado se restaura antes en un PostgreSQL temporal del mismo contenedor
  (las extensiones de `infra/dev/postgres`, nunca la base activa) y solo se sube
  si se restauró con todas sus migraciones. Cada vuelta queda en
  `admin.platform_backup` (verificado, o fallido con el paso y el error).
- Si la última vuelta falló o pasan 26 horas sin un backup verificado, el worker
  abre el caso automático «Backup sin verificar» en Soporte (con su correo al
  buzón de soporte) y el Inicio de la administración lo muestra. Si la base no
  responde, la vuelta no se puede anotar: el aviso llega por el plazo.
- La prueba del contenedor no reemplaza descargar un dump de R2 y restaurarlo a
  mano de vez en cuando: así se comprueba también el acceso al bucket.

Restaurar el dump descargado primero en una instancia aislada con la misma major
 y extensiones, nunca directamente sobre la base activa:

```bash
pg_restore --exit-on-error --clean --if-exists --no-owner --no-acl \
  --dbname="$DATABASE_URL" archivo.dump
```

La restauración debe conservar esquema, historial de migraciones y datos, y no
activar proveedores externos. El healthcheck `/health` de la API comprueba la base,
no R2, SMTP ni el modelo: esas integraciones requieren comprobaciones separadas.

## Límites operativos

El VPS y sus volúmenes siguen siendo un único punto de fallo. Mantener backups
fuera del host y un procedimiento de recuperación independiente del panel. No
exponer bases ni puertos internos al público. MCP no recibe facultades productivas
irreversibles sin aprobación humana.
