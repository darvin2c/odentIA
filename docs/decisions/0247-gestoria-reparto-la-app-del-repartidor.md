# 0247 · gestorIA Reparto: la app del repartidor, con la misma cuenta, la misma API y la misma base

Fecha: 2026-11-28 · Estado: aceptada · Lienzo principal, tablero 23; lienzo de Pedidos, tablero 08
y decisiones 2, 7, 13 y 33 (sobre ADR 0201, 0203, 0228, 0229, 0235 y 0236)

## Problema

El repartidor marca hoy sus pasos a través de la tienda (Despachos). El lienzo pide su propia app:
una sola para todas las tiendas con las que reparte (sean 2 o 10), cada acción en su pantalla
completa, cobrar en la puerta, funcionar con poca señal, sin Play Store y sin que ninguna tienda
sepa para qué otras reparte. El repartidor no es del equipo de la tienda: no debe ver clientas,
chats, Caja ni la configuración, y la dirección y el teléfono de la clienta solo de hoy y mañana.
Lo que marca tiene que ser la misma operación que Despachos: la app no repite reglas.

## Decisión y motivo

- **Una app web chica, aparte** (`gestoria/apps/reparto`, `@gestoria/reparto`): Vite, React y
  TanStack Router y Query, como la app de la tienda; solo archivos en su Worker
  (`gestoria-reparto`, `reparto.gestoria24.com`), armada y publicada por el mismo paso del CI que
  `gestoria-web`. Instalable sin tienda de apps (manifiesto, íconos y un service worker sin `fetch`,
  como ADR 0229). En el celular cubre toda la pantalla; en una ventana ancha se ve como un celular.
- **La misma cuenta** (ADR 0201): la entrada de la tienda pasa a un paquete de gestorIA
  (`gestoria/packages/entrada`: la entrada, el cliente de la cuenta y el del servidor), que usan las
  dos apps, cada una con sus palabras. La sesión es la de `api.gestoria24.com`, así que quien entró
  en una app ya está dentro en la otra. La cuenta confía en `reparto.<dominio de gestorIA>` como en
  `app.`: se suma su origen a `TRUSTED_ORIGINS` de la API de las clínicas (de `https://reparto.odentia32.com`
  sale `https://reparto.gestoria24.com`), sin código nuevo en la cuenta.
- **La misma API** (`gestoria/apps/api`), con rutas propias en inglés bajo `/api/courier/*`, el
  único prefijo que acepta su origen (`GESTORIA_REPARTO_URL`); la invitación antes de entrar en
  `/courier-invitations/:code`, sin sesión y con tope por IP.
- **El lugar «Reparto», con su regla en la base** (`permisos.ts`, `0100_reglas_gestoria_reparto.sql`).
  No es un rol del equipo: es quien es repartidor de la tienda con su cuenta (`store_courier.user_id`,
  el de fuera enlazado por su invitación o una persona del equipo). El servidor entra a UNA tienda
  por vez en el modo repartidor (`app.store_id` y `app.courier_id`); en ese modo la base le deja ver
  solo los pedidos asignados a él, de hoy y de mañana en la hora de la tienda (y los que siguen en la
  calle), lo que cuelga de ellos, y nada más: cada tabla con reglas lleva su regla restrictiva para
  ese modo, y una prueba falla si una tabla nueva no la trae. Cambia solo sus pedidos y sin pasarlos
  a otro; anota lo cobrado a su nombre o una captura por confirmar; nunca revisa un pago.
- **La misma operación**: «Salí», «Cobrar y entregar», «Entregado» y la agencia llaman a
  `markShipped`, `markDelivered`, `addReceipt` y `setShipping` de `pedidos.ts` con la transacción
  del repartidor (`courierRun`, un `StoreRun` como el de Sofi). «Entregado» sin pago confirmado lo
  rechaza esa operación; el Yape a la tienda queda por confirmar y aparece en «Te toca» («Kevin está
  en la puerta…»).
- **Poca señal**: lo marcado y sus fotos se guardan en el celular (IndexedDB) y se envían en orden,
  primero a los pocos segundos (lo que dura «Deshacer») y, sin señal, al volver. Cada acción lleva
  su clave desde que se marca, y el servidor la anota en la misma transacción que la operación
  (`courier_action`): si la respuesta se pierde y se envía otra vez, no se hace dos veces. Un rechazo
  del servidor no se reintenta: se dice. Si el servidor no puede (un error suyo), espera solo lo de
  ese pedido y, tras unos intentos, lo dice para que la tienda lo marque. La lista del día
  (direcciones, teléfonos) no se guarda en el celular.
- **La invitación de un solo uso** (ADR 0235): la hace quien gestiona el equipo para un repartidor de
  fuera; vence en 7 días y se guarda solo la huella del código (el link se ve una vez, al hacerlo).
  Con el código, y solo con él, la base deja ver esa invitación, su tienda y su repartidor, y quien
  la abre con su cuenta la acepta una vez; un disparador no deja enlazar una cuenta de otra forma.
- **Las fotos**: las que toma y no son de un pago (el comprobante de la agencia, su foto de perfil)
  van al bucket de gestorIA (`archivos.ts`, ADR 0236); el voucher del POS y la captura del Yape van
  con el pago, donde los guarda la operación de siempre (como los de Despachos y Sofi). La app las
  achica antes (sin los datos de la cámara).
- **Los avisos al celular** usan lo común (`device-push`) con el service worker de la app; qué avisa
  a quién llega en la segunda parte (ver Consecuencias).

## Alternativas descartadas

- **Una app nativa en Play Store**: otra base de código y su revisión; el lienzo la deja para
  después, si hace falta, y sería la misma app.
- **Una ruta dentro de `app.gestoria24.com`**: su menú, su armazón y sus permisos son de la tienda;
  un repartidor de 10 tiendas no es del equipo de ninguna.
- **Un rol «Reparto» en el equipo de cada tienda**: lo haría del equipo (con las reglas de la
  tienda abiertas) y obligaría a cerrar cada permiso; el modo repartidor parte de nada y abre solo
  lo suyo.
- **Otro usuario de la base para el repartidor**: otra conexión y otro despliegue para lo que una
  regla restrictiva por tabla resuelve, como ya hace Sofi.
- **Repetir las reglas de entregar en la app o en rutas propias**: dos versiones que se separan.
- **Guardar el código de la invitación**: con la base, cualquiera podría usar un link vigente.

## Consecuencias

- Una tabla nueva con reglas suma su regla del modo repartidor en su migración de reglas (lo
  comprueba `packages/db/src/reparto.test.ts`).
- Las operaciones del pedido devuelven el detalle del pedido: en el modo repartidor lo arman con lo
  que la base les deja ver, y la ruta del repartidor responde solo «hecho».
- Hecho en la segunda parte: «Recoger» (cambios y devoluciones, con `receiveCaseIn`) y «No se
  entregó» con su motivo (`markMissed`), ambas con la misma operación de Despachos y sus reglas en
  `0102_reglas_recoger_y_no_entregado.sql`.
- Hecho en la tercera parte: cobrar en la puerta con vuelto (cuánto cobrar con `doorCentsOf`, el
  vuelto con `changeOf` y el sencillo al salir), «Mi plata hoy» (solo lectura del efectivo y de los
  «Recibí» de Caja, `0104`) y el aviso «Ya recogimos» de «Recoger» con el menor permiso (`0103`).
- Pendientes de la segunda parte: los avisos al celular del repartidor y de la tienda
  («Kevin se unió», «Hoja Viva te asignó 3 entregas»). Mudar al bucket las fotos de los pagos es un
  cambio aparte, para toda la app.
- «Continuar con Google» sale solo con la cuenta configurada para el dominio de gestorIA
  (`VITE_GOOGLE_LOGIN`).

## Referencias

`gestoria/apps/reparto/`, `gestoria/packages/entrada/`, `gestoria/apps/api/src/reparto.ts` y
`reparto-vista.ts`, `gestoria/packages/db/drizzle/0099_gestoria_reparto.sql` y
`0100_reglas_gestoria_reparto.sql`, `gestoria/AGENTS.md` («gestorIA Reparto»).
