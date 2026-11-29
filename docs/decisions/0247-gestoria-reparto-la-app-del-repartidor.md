# 0247 · gestorIA Reparto: la app del repartidor, con la misma cuenta, la misma API y la misma base

Fecha: 2026-11-28 · Estado: sustituida en parte por
[0249](0249-gestoria-reparto-es-una-app-android.md): ya no hay web ni dominio del repartidor, ni
invitación por enlace; el modo repartidor, la operación única, las claves de cada acción y sus
reglas en la base siguen vigentes · Lienzo principal, tablero 23; lienzo de Pedidos, tablero 08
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
  (`gestoria/packages/sign-in`: la entrada, el cliente de la cuenta y el del servidor), que usan las
  dos apps, cada una con sus palabras. La sesión es la de `api.gestoria24.com`, así que quien entró
  en una app ya está dentro en la otra. La cuenta confía en `reparto.<dominio de gestorIA>` como en
  `app.`: se suma su origen a `TRUSTED_ORIGINS` de la API de las clínicas (de `https://reparto.odentia32.com`
  sale `https://reparto.gestoria24.com`), sin código nuevo en la cuenta.
- **La misma API** (`gestoria/apps/api`), con rutas propias en inglés bajo `/api/courier/*`, el
  único prefijo que acepta su origen (`GESTORIA_REPARTO_URL`); la invitación antes de entrar en
  `/courier-invitations/:code`, sin sesión y con tope por IP.
- **El lugar «Reparto», con su regla en la base** (`permissions.ts`, `0111_reglas_gestoria_reparto.sql`).
  No es un rol del equipo: es quien es repartidor de la tienda con su cuenta (`store_courier.user_id`,
  el de fuera enlazado por su invitación o una persona del equipo). El servidor entra a UNA tienda
  por vez en el modo repartidor (`app.store_id` y `app.courier_id`); en ese modo la base le deja ver
  solo los pedidos asignados a él, de hoy y de mañana en la hora de la tienda (y los que siguen en la
  calle), lo que cuelga de ellos, y nada más: cada tabla con reglas lleva su regla restrictiva para
  ese modo, y una prueba falla si una tabla nueva no la trae. Cambia solo sus pedidos y sin pasarlos
  a otro; anota lo cobrado a su nombre o una captura por confirmar; nunca revisa un pago.
- **La misma operación**: «Salí», «Cobrar y entregar», «Entregado» y la agencia llaman a
  `markShipped`, `markDelivered`, `addReceipt` y `setShipping` de `orders.ts` con la transacción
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
  van al bucket de gestorIA (`files.ts`, ADR 0236); el voucher del POS y la captura del Yape van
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
  `0113_reglas_recoger_y_no_entregado.sql`.
- Hecho en la tercera parte: cobrar en la puerta con vuelto (cuánto cobrar con `doorCentsOf`, el
  vuelto con `changeOf` y el sencillo al salir), «Mi plata hoy» (solo lectura del efectivo y de los
  «Recibí» de Caja, `0115`) y el aviso «Ya recogimos» de «Recoger» con el menor permiso (`0114`).
- Hecho en la cuarta parte: los avisos al celular. Reusan lo de la tienda (ADR 0229): el servicio de
  push, las claves VAPID (`GESTORIA_VAPID_*`, las mismas) y `createDevicePush` en la app. El
  celular queda marcado con la app donde se activó (`push_device.app`: `tienda` o `reparto`), y cada
  vuelta avisa solo a las de su app. Qué avisar lo anota la base (`push_notice`, disparadores de
  `0116`, en la misma transacción que el cambio, venga de la asignación automática, de Despachos,
  de «No viene hoy» o de «Sacar»); la tabla es cerrada: `gestoria_app` no la lee ni la escribe
  (`0117`). `courier-notices.ts` la toma una vez por vuelta (`claimed_at`, antes de enviar, con
  `for update skip locked`), junta lo asignado en el mismo día en un solo aviso («<tienda> te asignó
  N entregas para <día>»), avisa cuando le cambian el día o la franja de una o se la quitan, y
  anota cómo salió (`outcome`: `enviado`, `duda`, `sin_celular`, `omitido`). Lo asignado y quitado
  antes de avisar no avisa nada; un envío que falla queda en `duda`, no se reintenta y no toca la
  asignación. Espera 20 segundos desde el cambio para juntar lo que la tienda asigna de a uno. «Kevin
  se unió» va a quien gestiona el equipo por su celular de la tienda, con el tipo `equipo` de
  «Avisos al celular» (se puede apagar). El repartidor los prende y apaga con un interruptor en su
  perfil; sin claves VAPID no se ofrece y no falla. El aviso no lleva la dirección ni el nombre de
  la clienta. Las rutas son `/api/courier/push/{key,device,device/status}`. Copiado dentro de
  gestorIA (no se importa de las clínicas): la lista de servicios de push ya estaba en `notices.ts`.
- Pendiente: mudar al bucket las fotos de los pagos es un cambio aparte, para toda la app.
- «Continuar con Google» sale solo con la cuenta configurada para el dominio de gestorIA
  (`VITE_GOOGLE_LOGIN`).

## Al desplegar

- Las claves VAPID de gestorIA (`GESTORIA_VAPID_PUBLIC_KEY`, `GESTORIA_VAPID_PRIVATE_KEY`,
  `GESTORIA_VAPID_SUBJECT`) ya son las de la tienda; no hay variables nuevas. Con las tres puestas
  en la API de producción, los avisos de Reparto se ofrecen solos; sin ellas, la app no los ofrece.
  No se cambian una vez en uso (los celulares activados con otras claves dejan de recibir).
- Las migraciones `0116_avisos_al_repartidor` y `0117_reglas_avisos_al_repartidor` corren con el
  despliegue de la API. Los celulares de la tienda ya activados quedan como `tienda`.
- Hay que publicar también el Worker `gestoria-reparto` (su `public/sw.js` ya trae el aviso) y que el
  repartidor active el interruptor una vez en su celular: el navegador pide el permiso la primera vez.
- Real sin probar: el envío a un celular de verdad (Android e iPhone) no se probó; las pruebas usan
  un emisor de prueba.

## Referencias

`gestoria/apps/reparto/`, `gestoria/packages/sign-in/`, `gestoria/apps/api/src/courier-app.ts` y
`courier-view.ts`, `gestoria/packages/db/drizzle/0110_gestoria_reparto.sql` y
`0111_reglas_gestoria_reparto.sql`, `gestoria/AGENTS.md` («gestorIA Reparto»).
