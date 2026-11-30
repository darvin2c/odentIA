# ADR 0251: Crear tienda, direcciones web con bloqueo de 90 días y «Lo que falta» en el menú

Fecha: 2026-11-29
Estado: aceptada

## Problema

Al abrir una tienda nueva en gestorIA el alta era un solo formulario técnico (`PEN`, `PE`, sin dirección web), no había selector de tiendas a la altura de «Elige tu clínica» de odentIA, y los primeros pasos ocupaban la parte alta de Inicio con un bloque largo. Además, al elegir la dirección web (`<nombre>.gestoria24.com`) durante el alta surgían dos tensiones:

1. Cómo permitir que una tienda cambie su dirección web sin romper enlaces ya enviados a clientas, sin acumular infinitos subdominios ni permitir que otra tienda suplante enseguida una dirección recién liberada.
2. Cómo comprobar disponibilidad de una dirección web antes de que exista una tienda (con `app.store_id` vacío) sin exponer a qué tienda pertenece un nombre ni por qué está bloqueado.

## Decisión y motivo

1. **Alta en 3 pasos atómica (`POST /api/stores`) y «Elige tu tienda» espejo de odentIA.**
   - El alta (`/s/new`, `apps/app/src/create-store.tsx`) pide en tres pasos cortos: nombre de la tienda (más nombre y apellidos si la cuenta entró sin ellos, p. ej. Google), dirección web (`<nombre>.gestoria24.com`) y país con moneda en palabras (Perú y soles por defecto). La tienda y su `store_link` nacen en una sola transacción.
   - «Elige tu tienda» (`/`, `apps/app/src/stores.tsx`) usa la misma cabecera de cuenta que odentIA (`AccountChrome`), con salida voluntaria de tiendas para no-dueños (`POST /api/stores/:id/leave`), rechazo de invitaciones (`POST /api/invitations/:id/reject`) y enlace a Administración solo para personal interno mediante `/api/account/admin-access` en el dominio de la cuenta (devuelve `url` únicamente cuando `staff === true`, sin revelar nada al resto).

2. **Comprobación previa sin fugas (`GET /api/stores/link-check`) e historial de 3 direcciones + 90 días de bloqueo.**
   - `store_link_taken(text[])` (`0134_store_links_and_setup.sql`) se amplía para responder a cualquier persona autenticada que no sea agente ni repartidor (`app_user_id() IS NOT NULL AND NOT app_is_agent() AND app_courier_id() IS NULL`), consultando tanto `store_link` como `store_link_cooldown` vigentes y devolviendo solo el conjunto de nombres ocupados, sin indicar tienda ni motivo. La ruta `GET /api/stores/link-check` aplica límite por usuario e IP.
   - Al cambiar la dirección en «Tu marca» (`saveStoreBrand`), se muestra confirmación previa avisando qué direcciones siguen redirigiendo. Se conservan hasta **3 direcciones anteriores** (`store_link` con `current = false`). Al realizar un cuarto cambio, la más antigua se elimina de `store_link` y un disparador `SECURITY DEFINER` registra un bloqueo de **90 días** en `store_link_cooldown` (cerrada a `gestoria_app`, con regla restrictiva de repartidor). Durante esos 90 días otra tienda recibe `409 LINK_TAKEN` con el mismo mensaje genérico; la misma tienda puede recuperarla si lo desea.

3. **«Lo que falta» en el espacio libre del menú lateral (tablero 09).**
   - En computadora vive en el `sidebarFooter` del `AppShell` común (`setup-menu.tsx`), comprimible a una línea (`▾`/`▸`, preferencia guardada por persona) y desplazable dentro de su caja sin tapar el menú ni el trabajo; no se repite en Inicio. En el celular (< md) vive en Inicio (`MobileSetupChecklist`). Mientras `CHATS_READY` siga en falso, se omite el paso de WhatsApp (4 pasos en Perú, 3 fuera de Perú).

## Alternativas descartadas

- **Hacer inmutable la dirección web tras crear la tienda:** penaliza correcciones reales de marca o errores de escritura el primer día.
- **Conservar infinitas direcciones anteriores:** permite acaparar subdominios indefinidamente.
- **Liberar al instante una dirección vieja sin bloqueo de 90 días:** deja expuestas a suplantación a las clientas que abren enlaces antiguos enviados por WhatsApp o Instagram.
- **Bloquear la creación o dejar el checklist fijo en Inicio:** contradice la UX fluida y repite información en computadora.

## Consecuencias

- **Beneficio:** alta clara en menos de un minuto, paridad visual y de cuenta con odentIA, cambio seguro de dirección web con protección antisuplantación de 90 días y checklist siempre visible sin invadir Inicio.
- **Sacrificio:** toda pantalla que cumple un paso del checklist (Catálogo, Cobros, Entregas, Datos de la tienda) debe invalidar `HOME_KEY(storeId)` al guardar para que el bloque lateral se actualice al instante.
- **Cuándo revisar:** cuando `CHATS_READY` pase a `true` (incorporar «Conecta tu WhatsApp» al checklist) o si el límite de 3 direcciones anteriores resulta insuficiente para tiendas con múltiples cambios de marca.

## Referencias

- Lienzo aprobado: `gestorIA · Crear tu tienda` (tableros 01–09).
- Migración y reglas RLS: `gestoria/packages/db/drizzle/0134_store_links_and_setup.sql`.
- API: `gestoria/apps/api/src/link-rules.ts`, `gestoria/apps/api/src/brand.ts`, `gestoria/apps/api/src/stores.ts`, `apps/api/src/routes/admin-core.ts`.
- App: `gestoria/apps/app/src/create-store.tsx`, `gestoria/apps/app/src/stores.tsx`, `gestoria/apps/app/src/account-chrome.tsx`, `gestoria/apps/app/src/setup-menu.tsx`.
