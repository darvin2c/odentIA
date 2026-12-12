# gestorIA

La app del Grupo Sallca para quien vende productos con envío por WhatsApp, Instagram y Messenger
(lienzo B). Es otro sistema: 100 % aparte de las clínicas (ADR 0203). Comparte solo la cuenta
única (ADR 0201) y, más adelante, la administración.

## Límites

- Nunca importa paquetes de las clínicas (`clinics/`) ni de la administración (`admin/`),
  ni ellas a gestorIA: lo prueba `apps/api/src/gestoria-boundaries.test.ts`. Usa lo de uso general
  (`shared/packages/`) como biblioteca. Si algo de las clínicas le sirve, se mueve a `shared/` en
  su propio cambio.
- Nunca lee la base de las clínicas. La persona llega con el token firmado de la cuenta
  (`apps/api/src/account.ts`, `aud` gestoria); lo que gestorIA guarda de ella es su copia
  (`account_copy`), que nadie edita: se pone al día con cada token, con los avisos firmados de la
  cuenta (`/webhooks/account`) y con la revisión diaria.
- Las rutas de la API van en inglés y en kebab-case, como en las clínicas (`/api/stores/:id/orders`,
  `/webhooks/whatsapp`); lo que ve la gente, en español. El glosario está en el PR que las pasó al
  inglés. Una dirección que tiene otro servicio (un aviso, una vuelta) no se cambia sin dejar la
  de antes contestando hasta que ese servicio tenga la nueva.
- Las páginas van en inglés con /s/$tienda, como en las clínicas (`/s/$id/orders`,
  `/s/$id/settings/team`, `/account`, `/invitation/$id`). Las direcciones de antes, en español,
  llevan a las de ahora desde una sola tabla (`apps/app/src/lib/legacy-paths.ts`): hay enlaces que ya
  salieron con ellas. Los parámetros tras `?` también van en inglés, la clave y el valor
  (`?order=…`, `?filter=to_deliver`, `?view=planned`): los valores que en la API o la base siguen
  en español se traducen solo en el borde de la dirección, con la misma tabla en la web
  (`lib/url-params.ts`) y en la API (`url-params.ts`). La misma `legacy-paths.ts` pasa las claves y los
  valores de antes a los de ahora, y la API lee también la clave de antes.
- La app (`apps/app`) es TanStack Start como las clínicas, en modo SPA (ADR 0258): cada página en
  su archivo de `src/routes/` (`__root.tsx` con lo de toda la app y el aviso de versión nueva;
  `_signed-in.tsx`, lo que pide sesión), y `src/router.tsx` con la espera y los errores. Las
  pantallas viven fuera de `routes/`; la ruta solo las pone en su dirección. Se publica como solo
  archivos (`dist/client`, con la página de arranque escrita al armar): ningún código de la app
  corre en un servidor.
- Todo el código interno va en inglés: las apps (`apps/app` es la plataforma, `apps/web` la web de
  marketing), las carpetas, los archivos, los nombres, las claves y los valores. En español solo lo
  que ve la gente, los comentarios, los errores, los commits y las direcciones públicas de la web
  de marketing (los archivos de `apps/app/src/pages`, por el SEO). Lo que todavía está en español
  (las claves del JSON entre la API y la app, los valores guardados en la base, los permisos, los
  eventos de la historia y las herramientas de Sofi) se pasa en su propio cambio; uno nuevo nace
  en inglés.
- Su base es `gestoria` (`packages/db`), con sus migraciones y sus reglas por tienda (RLS). Toda
  tabla nueva nace cerrada a `gestoria_app`: su migración de reglas concede solo lo que la
  aplicación usa. Lo que hace el sistema por su cuenta (avisos, revisión, la copia) usa el dueño.
- Sus variables llevan `GESTORIA_` (nunca `DATABASE_URL` a secas): así no toma la base ni la cuenta
  de las clínicas por error.

## La cuenta de la persona

- Mi perfil y Soporte de la cuenta son las pantallas comunes de `@shared/ui-patterns`
  (`AccountProfilePage`, `AccountSupportPage`; ADR 0218), en `/account` y `/account/support`, con la
  API de la cuenta en su dominio (`ACCOUNT_API`). No se rehacen aquí: lo propio de gestorIA entra
  por sus ranuras. Cerrar la cuenta no se ofrece mientras sea el único Dueño de una tienda
  (`onlyOwner` de `/api/me`).

## Tiendas y permisos

- Una persona puede tener o atender varias tiendas y elige al entrar en «Elige tu tienda»
  (`apps/app/src/stores.tsx`, con la misma cabecera de cuenta que odentIA y acceso a la
  administración solo para personal interno vía `/api/account/admin-access`, ADR 0251). Quien no
  es Dueño puede salir de una tienda (`POST /api/stores/:id/leave`) y cualquier invitado puede
  rechazar una invitación (`POST /api/invitations/:id/reject`).
- Crear una tienda («Crea tu tienda», `/s/new`, `apps/app/src/create-store.tsx`) toma 3 pasos:
  nombre, dirección web (`<nombre>.gestoria24.com`, comprobada antes de crear con
  `GET /api/stores/link-check` bajo límite por cuenta e IP y sin revelar nada de otra tienda) y
  país con moneda en palabras (ISO 4217; Perú y soles por defecto, editable solo sin ventas). La
  tienda y su dirección nacen en la misma transacción (`POST /api/stores`). Si la cuenta no trae
  nombre (p. ej. entró con Google), pide nombre y apellidos en el paso 1. Lo escrito se guarda como
  borrador por cuenta en el navegador.
- Roles (decisión 7): Dueño, con todo y el plan; Administrador, todo menos el plan; Ventas atiende,
  confirma pagos y entrega, sin tocar la configuración ni el equipo. La matriz única es
  `apps/api/src/permissions.ts`; el servidor la aplica en cada pedido. Solo un Dueño da, quita o toca
  el rol de Dueño, y una tienda nunca se queda sin Dueño. El repartidor no es del equipo: entra a
  su app con el lugar «Reparto» (abajo, «gestorIA Reparto»).
- La tienda de cada pedido sale del equipo de la persona, nunca del navegador (`inStore`).
- Una invitación se acepta solo entrando con la cuenta del correo invitado; el enlace no basta.
  No cambia lo que dice: se anula y se hace otra («Corregir» lo hace en un paso, con `replaces`;
  «Anular» se confirma). Cada cambio del equipo queda en `store_event`
  con quién lo hizo.
- Equipo y repartidores (`apps/app/src/team.tsx`; ADR 0235): la invitación lleva nombre y celular
  (E.164) y sale por el WhatsApp del celular de quien invita. Lo envía la persona: se anota solo que
  se abrió (`shared_at`) y se dice «enviada por ti», nunca que llegó.
- El repartidor de fuera lleva su celular y lo que la tienda le paga por entrega
  (`apps/api/src/team-couriers.ts`, `team.manage`): es un dato de la tienda, gestorIA no
  le paga ni lo suma a ninguna cifra, y Ventas y soporte no lo ven. «Sacar» deja «sin repartidor»
  lo que no salió (`unassignCourierIn`), con su línea en cada pedido. A su app se le agrega en
  persona, con «Mi QR» (abajo, «gestorIA Reparto»).

## gestorIA Reparto (tablero 23 del lienzo principal; lienzo de Pedidos, tablero 08; ADR 0247 y 0249)

- Es la app del repartidor y es nativa de Android: `apps/reparto-android`
  (`@gestoria/reparto-android`, React Native con Expo), sin WebView ni pantallas web. Una sola app
  para todas sus tiendas. Usa la misma API (`/api/courier/*`).
- La descarga es `gestoria24.com/android` (`apps/web`), pública y sin cuenta: ofrece el archivo solo
  si el servidor encuentra en el bucket el manifiesto y su APK (`android-release.ts`). El CI no
  publica ningún APK.
- La clienta sigue su entrega en `gestoria24.com/delivery#<clave>` (`trackingURL` de
  `delivery-status.ts`, en el aviso de «Salí» con repartidor propio): logo y color de la tienda,
  primer nombre de quien reparte y si está a menos de 1 km, sin mapa y sin el punto. La pieza es
  `apps/web/src/scripts/delivery-tracking.ts` (con `lib/courier.ts` y sus estilos): el link del
  pedido la monta, no la repite. Esa página va con `noindex`, fuera del mapa del sitio y sin dar
  su dirección a otros.
- Mientras va en camino, esa página muestra a Sofi en su moto (`scripts/courier-scooter.ts`, ADR
  0252) con el color de la tienda (`lib/sofi-palette.ts`; sin color, el naranja). Es un adorno:
  three.js se carga solo entonces y, sin WebGL o si falla, no se muestra y el seguimiento sigue
  igual. Quieta con «reducir movimiento», no dibuja sin verse y suelta el contexto al quitarse.
- Los correos de la cuenta que pide la app abren la app (ADR 0252): con `x-courier-app: 1`, solo la
  cuenta de gestorIA manda `gestoria24.com/courier/email#verify=…` o `#password=…`
  (`clinics/packages/auth/src/courier-mail.ts`); el cambio de correo y los demás no cambian. Esa página no
  llama a ningún servidor ni carga nada de otro sitio (así no gasta ni filtra el enlace), va con
  `noindex` y fuera del mapa, y `public/.well-known/assetlinks.json` lleva la huella de la llave que
  firma el APK: con otra llave se suma antes de publicar.
- Lo que es solo JavaScript le llega por aire (ADR 0250, `android-updates.ts`): `expo-updates` con
  nuestro servidor, firmado con la llave del entorno `android-distribution` y solo para la base
  nativa (huella) del APK publicado. Lo firmado vive en la publicación `reparto-updates` del
  repositorio; `/api/courier/updates` no pide cuenta, lee solo el puntero de esa base y sirve los
  bytes firmados tal cual; el celular baja los archivos de la publicación. Un cambio nativo
  (módulo, permiso, plugin) sigue siendo un APK nuevo con «Actualizar».
- `/api/courier/app-version` y `/api/courier/delivery-status` no piden cuenta y responden a
  cualquier origen, sin cookies (`PUBLIC_PATHS` de `app.ts`); una ruta nueva no entra ahí sola.
- El lugar «Reparto» (`courier` en `permissions.ts`) no es un rol del equipo: es quien es repartidor
  de la tienda con su cuenta (`store_courier.user_id`: el de fuera enlazado con su QR,
  `linked_at`, o una persona del equipo). El servidor entra a una tienda por vez en su modo
  (`asCourier`: `app.store_id` y `app.courier_id`) y la base le deja ver solo los pedidos asignados
  a él de hoy y mañana (y lo que sigue en la calle), lo que cuelga de ellos, y nada más de la
  tienda (`0111_reglas_gestoria_reparto.sql`). Toda tabla nueva con reglas suma su regla restrictiva
  del modo repartidor (lo prueba `packages/db/src/reparto.test.ts`). Ninguna tienda ve para qué
  otras reparte.
- Sus avisos al celular son los de la tienda (ADR 0229) con su app propia (`push_device.app`): qué
  avisar lo anota la base (`push_notice`, disparadores; cerrada a `gestoria_app`) y
  `courier-notices.ts` lo envía una vez por vuelta, agrupado y sin tocar la asignación si falla.
- Lo que marca es la operación de siempre de `orders.ts` con su transacción (`courierRun`, un
  `StoreRun`): «Salí» (`markShipped`), «Cobrar y entregar» o «Entregado» (`markDelivered`, que no
  entrega sin pago confirmado), el Yape o Plin a la tienda en la puerta (`addReceipt`, por
  confirmar: va primero en «Te toca» como «Kevin está en la puerta…», `atDoor`) y la agencia (el
  N.º de envío con `markShipped` o `setShipping`, y la foto del comprobante en el bucket,
  `order_photo`). La app no repite reglas: recibe del servidor el paso, lo que falta cobrar y las
  formas de cobro de la puerta (`courier-view.ts`, que la app importa).
- La interfaz es «Tinta» (lienzo «Reparto: la interfaz nueva»): cabecera de tinta, naranja solo
  para la acción principal, toques de 56 o más, texto desde 15, Geist (la cursiva solo al entrar y
  en la bienvenida) y noche según el celular; tres pestañas: Hoy, Mi plata y Yo. «Hoy» va por
  tienda, nunca mezclada por hora (eso necesita servidor); la parada de ahora va fija abajo y
  tocar otra la cambia, sin marcar nada. Las cuentas de la pantalla son puras, en `day.ts`.
- Cada acción en su pantalla completa: arriba la clienta, compacta, con «Llamar» y «Mapa» y la
  salida («No se entregó»; en un recojo, «No se pudo recoger»), en el medio lo que cobra y entrega,
  abajo lo que falta y el botón que confirma, apagado hasta que está todo. En la puerta, primero el
  código del link (si el pedido tiene uno vigente), luego efectivo (montos rápidos con billetes de
  la moneda y el vuelto sobre el botón), POS con la foto del voucher y Yape o Plin a la tienda. Al
  salir, marcar paquetes es opcional: «Salí» nunca se apaga por eso. De una captura no confirmada
  la API no da el motivo: la app solo dice que no se confirmó.
- El enlace del correo lo lee la app (`mail-link.ts`, de `#` o de `?`) y lo canjea solo en su
  cuenta configurada. Nunca cambia de cuenta en silencio: con una sesión abierta pregunta, y si la
  app no pidió ese correo (lo guarda sin el token) dice qué cuenta quedó antes de seguir.
- Poca señal: lo marcado y sus fotos se guardan en el celular (`queue.ts` de la app) y se envían en
  orden a los 5 segundos (lo que dura «Deshacer») o al volver la señal, cada uno con su clave
  (`courier_action`): reenviarlo no lo repite. Lo que el servidor rechaza se dice y no se reintenta;
  si el servidor no puede, espera solo lo de ese pedido y a los 5 intentos lo dice.
- Abre al instante (ADR 0253): quién entró y la lista del día quedan cifrados en el celular
  (`vault.ts`), atados a su cuenta, y se borran al cerrar sesión, al cambiar de cuenta y de día.
  Antes de pedir un permiso se comprueba la sesión (`requireCheck`), la ubicación usa solo la lista
  del servidor y toda consulta tiene límite de espera. La versión es mayor.menor.fix
  (`app-version.json`) y se sube en cada publicación por aire.
- Se le agrega en persona (Equipo y repartidores, `team.manage`; `courier-pairing.ts`): muestra
  «Mi QR» y la tienda lo escanea o escribe su código, ve su nombre y su foto y toca «Agregar», sin
  un segundo paso de él. El código vence en 5 minutos, sirve una vez, no lleva datos de nadie, se
  guarda solo su huella y los intentos tienen tope. Un disparador no deja enlazar una cuenta de
  fuera de otra forma (`0122_courier_pairing.sql`). No hay invitaciones por correo, link ni
  WhatsApp. Él puede dejar una tienda: lo que no salió queda sin repartidor.
- Su perfil (`courier_profile`): foto (en el bucket), nombre y moto con placa, una vez para todas
  sus tiendas; la tienda lo ve en Equipo y repartidores.
- «Recoger» (`receiveCaseIn` de `return-cases.ts`, la misma de «Ya llegó»): el recojo de un cambio o una
  devolución es una parada más, con lo que recoge (foto y talla), lo que deja si es un cambio, la
  foto de cómo está y cómo está; la tienda lo revisa después. «No se entregó» (`markMissed`, con los
  motivos de Despachos): «No estaba» vuelve a salir mañana, «No quiso» y «No pagó» vuelven a la
  tienda con él, y la pantalla dice el cargo del viaje que pone la regla de Cobros. Las reglas de la
  base para las dos son `0113_reglas_recoger_y_no_entregado.sql`.
- El vuelto (`doorCentsOf` y `changeOf`, la misma cuenta del pedido): la pantalla de cobro dice cuánto
  cobrar y parte de con cuánto dijo la clienta que paga; «Salí» avisa el sencillo que conviene llevar
  (`sencilloCents`). Por agencia no se cobra al recibir. «Recoger» le cuenta a la clienta que ya
  recogimos con `courier_case_original` (`0112`), que da solo seis datos del pedido original.
- «Mi plata hoy» (`GET /api/courier/money`, `courierPlataIn`): su efectivo cobrado hoy pedido por
  pedido, lo que le falta entregar (el mismo efectivo de Caja, `CASH`) y lo que la tienda le recibió
  (`cash_handover`). Reparto solo lo muestra; recibir sigue siendo de Caja. Sus reglas de lectura son
  `0115_reglas_mi_plata_hoy.sql`.
- Todavía no: los avisos al celular (del repartidor y «Kevin se unió» a la tienda).

## Datos de la tienda (lienzo «Datos de la tienda»; ADR 0244)

- `GET`/`PATCH /api/stores/:id/details` (`apps/api/src/store-details.ts`): la ve y la cambia quien
  tiene `settings`; soporte solo la mira. Una sola operación con sus reglas; lo que no viene
  en el `PATCH` no se toca. Las reglas que también corren en la pantalla (regímenes, IGV, RUC,
  letras, redes) van en `store-rules.ts`, que no importa nada.
- Cada pedido nace con la moneda, el régimen y las letras de su tienda: los pone la base
  (`sale_order_stamp`), nadie los escribe ni los cambia. El número que se muestra es
  `sale_order.code` («CR-0147»); el contador no se reinicia. La referencia del kardex
  (`stockReference`) sigue con el número solo: es una clave.
- La moneda se cambia solo sin ventas (los pedidos de prueba no cuentan; la base lo impide) y no
  convierte nada: con precios o envíos escritos no se pasa a otra cantidad de decimales.
- Los precios siempre incluyen el IGV, sin casilla. Solo RER, MYPE Tributario y General de una
  tienda de Perú lo separan, en el resumen del pedido (`orderTaxOf`) y en Reportes, pedido por
  pedido. Nunca se separa mirando el régimen de hoy.
- El RUC es opcional: nunca frena una venta ni cuenta en «Lo que falta para vender» (va en «Para
  vender más»). La razón social y la dirección fiscal se escriben a mano: el RUC no se consulta a
  ningún servicio (decisión del dueño).
- El recojo en tienda vive en Entregas: Datos lo muestra y enlaza. El horario de atención se cambia
  en Datos (`teamHours` del `PATCH`; se guarda en `store_agent.team_hours`, donde lo lee Sofi, sin
  tocar la versión de sus opciones). Sofi solo elige qué hace fuera de él.
- El contacto sale al pie de la página de la vitrina y Sofi lo da si se lo piden (como datos).
- Sofi nunca se calla (ADR 0247): lo que no puede responder queda marcado en el mensaje de la
  clienta y ella sigue; la persona lo responde citándolo. No se vuelve a pasar el chat entero salvo
  apagada, en pausa o fuera del horario si la tienda eligió que espere.

## La configuración de la tienda (B3)

- Medios de pago con los tipos de UN/CEFACT 4461 y cómo se confirma el pago, en el orden en que
  cobrará Sofi: en línea (la pasarela), con captura (lo confirma una persona) y al recibir. Cada
  forma va por su tipo, sin atarse a un país (lienzo «Cobros sin país»; ADR 0232,
  `apps/api/src/payment-methods.ts`): la billetera (`wallet`) con el nombre que escribe la tienda,
  su celular en E.164 de cualquier país o su alias, su titular y su QR; la transferencia con su
  banco escrito, su cuenta y su código interbancario, que se revisa con sus dígitos de control
  (`cci.ts`) solo si es un CCI del Perú (`checksCci`: tienda del Perú o, sin país, en soles). No
  hay listas por país (ni billeteras, ni bancos, ni pasarelas). «yape», «plin» y `bank_code` son
  de antes: la 0145 los pasó y se quitan en la entrega siguiente; mientras, se leen con
  `isWallet`. Lo que Sofi envía (`details`) lo arma el servidor con esos datos; nunca se pide un
  texto libre para lo que tiene campos. En pantalla se dice «En línea», nunca «link»: lo que
  recibe la clienta es la página de su pedido, y la pasarela cobra dentro. Se cobra en línea con
  una sola pasarela; Integraciones muestra lo conectado y «Agregar conexión» para lo demás. Formas de entrega con la
  lista `DeliveryMethod` de Schema.org, su costo y lo que Sofi puede negociar del envío.
- El catálogo: un producto agrupa hasta tres opciones (Schema.org `ProductGroup`); cada
  combinación es una variante con su código, su stock y, si quiere, su precio y su foto. Sin precio
  mínimo, el producto no se negocia; el aviso del mínimo frente al costo solo avisa. El mínimo es
  el piso de lo negociado: una promoción, el precio por cantidad, por mayor o de una variante
  pueden quedar bajo él o bajo el costo, el servidor los guarda y la ficha avisa en su fila con
  `priceAlert` (`apps/api/src/price-alert.ts`, la única cuenta, que la web importa); bajo el
  costo, solo con `costs.view` (ADR 0207).
- El stock no lo escribe la aplicación: solo cambia con un movimiento del kardex, que la base pone
  al día (ADR 0206). Un ajuste a mano pide motivo escrito. Nunca `on conflict do nothing` al
  agregar un movimiento. Las ventas de B4 usan `recordSale` y `cancelSale` (`apps/api/src/stock.ts`).
- El costo, igual que el stock, sale solo del kardex (lienzo del kardex): costo promedio ponderado
  por variante (`product_variant.cost_cents`), que pone el trigger `stock_movement_apply`. Cada
  movimiento guarda su costo y el promedio de ese momento y no se toca. Una entrada sin costo entra
  al promedio; 0 no vale; lo que sale va al promedio y la venta fija ese costo en su línea. Corregir
  el costo es un movimiento `cost_correction` con cantidad 0 y motivo; sin stock no se corrige. El
  costo de un producto es `productCostIn`, el de una variante `variantCostsIn`; no se escribe a
  mano. `product.cost_cents` ya no se lee (se borra en otra entrega).
- Ventas ve el catálogo y el stock (`catalog.view`), sin cambiarlos (`configuracion`); la API le
  da lo de la tienda que necesita para vender (`store.view`), pero no ve Configuración. Lo que costó cada producto (costo de las entradas y aviso del mínimo) es
  `costs.view`: la API no se lo devuelve a Ventas.
- La hoja del catálogo llega en CSV o Excel (.xlsx), con las tallas en filas o en columnas
  (`read-spreadsheet.ts`); todo pasa por la misma revisión (`planSheet`) y se guarda con `createPlanned`.

## Los archivos: dos buckets (ADR 0236 y 0246)

- Ningún archivo va a la base ni a los buckets de las clínicas: la base guarda su clave. Dos buckets
  privados de R2 según de quién es el dato, con un mismo token (`files.ts`, `GESTORIA_S3_*`):
  `gestoria` (`GESTORIA_S3_BUCKET`), lo de la tienda (logo, portada, QR, fotos y videos del
  producto, fotos de «Cargar muchos»); y `gestoria-attachments`
  (`GESTORIA_S3_ATTACHMENTS_BUCKET`), lo de las clientas (sus fotos en los mensajes y las capturas
  de sus pagos), una carpeta por clienta (`stores/<tienda>/customers/<ficha>/…`): borrar a una
  clienta es borrar su carpeta. Sin ficha todavía, `conversations/<id>`; un pedido sin ficha,
  `orders/<id>`; «Probar a Sofi», `tests/<conversación>`. Nunca por el teléfono.
- Toda clave sale de `keys.ts` (en inglés, como las rutas): nadie arma una a mano. Cada `Storage`
  es de un solo bucket y rechaza la clave del otro. La vitrina pública solo recibe el de la tienda;
  lo de las clientas no se firma nunca: lo sirve el servidor a quien tiene permiso sobre esa
  conversación o ese pedido (`sales.handle`; la prueba, `configuracion`).
- Lo nuevo no lleva bytes (regla de la base para la aplicación; lo del sistema, por código). Lo de
  antes se muda solo al arrancar y cada minuto (`bucket-move.ts`, `moveStoredFiles`) y se sigue viendo
  mientras tanto. La huella de la captura (`photo_sha256`) y la de la foto de la clienta (`sha256`)
  las calcula el servidor: con ellas se avisa la captura repetida sin bajar la imagen.
- Sin `GESTORIA_S3_*` no se sube nada (503 `MEDIA_OFF`, la pantalla lo dice) y la foto que llega
  por WhatsApp no se guarda (Sofi sabe que mandó una foto que no pudo ver).
- El respaldo es solo de la base (`gestoria-backups`, `infra/prod/backup/backup.sh`): los buckets no
  se respaldan por ahora (decisión del dueño).
- Subir pasa por el servidor (`media.ts`): permiso, tipo por sus primeros bytes y tamaño (foto 8
  MB; video 16 MB y 30 s, listo para WhatsApp según `video.ts`). La original se guarda tal cual;
  las copias (`thumbnail`, `storefront`, `whatsapp`) las arma `images.ts`. El video no se rearma.
- Ver es un enlace firmado que vence: la app (`catalog.view`), la vitrina pública
  (`/storefront/:link/:producto/media`, solo lo que se ve en la web, nunca la original) y lo que
  manda Sofi (`sofiMediaIn`, la copia de WhatsApp de la foto del color pedido o, sin ella, la que
  es para todos; nunca la de otro color. La elige su herramienta `send_photo`, y sin
  almacenamiento elige igual y no firma).
- La foto sin fondo es una propuesta (`cutout`), cada una en su carpeta (`cutout_id`); la original
  no se borra nunca. Se hace solo si la persona lo pide («Quitar el fondo» en el menú de la foto) y
  en su equipo (`apps/app/src/lib/background-removal.ts`: ONNX Runtime Web y un modelo de
  versión fija, bajados al pedirlo). Sin WebGPU usa el procesador (WASM) y avisa que tarda más. Nadie borra un
  archivo directo: la base anota la carpeta en `media_trash` al borrar la fila (también en
  cascada) y el servidor la borra (`emptyMediaTrash`).
- La pantalla (`apps/app/src/product/photos.tsx`, `bulk-load.tsx`, `lib/media.ts`) achica la foto y
  prepara el video en el navegador (Mediabunny) antes de subirlo; sin almacenamiento
  (`MEDIA_OFF`) lo dice con `ErrorState` y deja seguir. Reordenar es arrastrar, Alt y flechas o
  «Mover» en la foto en grande (`photo-viewer.tsx`); la ★ es la portada y la foto que manda Sofi es
  la primera del color. Las fotos de la ficha y de «Producto nuevo» son una sola pieza
  (`photo-parts.tsx`); «Quitar» da unos segundos de «Deshacer» antes de borrar
  (`pending-removal.ts`).
- «Cargar muchos» (`bulk-loads.ts`): una carga abierta con sus productos y sus fotos; nada pasa al
  catálogo hasta «Crear», que guarda todo o nada y deja las fotos en su misma carpeta. Una carga
  creada o descartada ya no cambia. El agente no ve las cargas ni toca videos. La carga es de la
  tienda: la sigue cualquiera con `configuracion`, y «Cargas abiertas» dice quién empezó cada una.
  Una abierta que nadie toca en 30 días (`touched_at`, lo anota la base) se descarta sola
  (`discardStaleLoads`, cada hora): sus fotos van a `media_trash`, como al «Descartar».
- «Probar a Sofi» y «Probar como clienta» son de Dueño y Administrador (`configuracion`): Ventas
  recibe 403 en la conversación de prueba, su carrito y su pago.

## La IA de fotos (lienzo «La ficha del producto», decisiones 3, 7, 9 y 10)

- Mira y propone; nunca guarda sola. Cada vez que mira es un `ai_look` (cuenta para el tope y
  anota lo que costó) y sus propuestas, `ai_proposal` (campo, valor, por qué, estado propuesta /
  usada / cambiada / descartada, quién y cuándo). Pedir, usar, cambiar, descartar y «Aplicar
  todos» es `configuracion`; ver, `catalog.view` (las de una carga, `configuracion`). Sofi y
  Argos no las ven (`0075_reglas_ia_de_fotos.sql`).
- Usar una propuesta pasa por la operación de siempre (`updateProductIn`, `saveGridIn`,
  `updatePhotoIn`; en la carga, `applyItem` y `joinPhotosIn`), con «Propuesta de la IA» en el
  historial. En un producto de una carga solo se usan el nombre, la categoría, la descripción y
  el color; lo demás pasa a la ficha al «Crear» (`carryProposalsIn`). «Nuevo producto» es una
  carga de un producto (su borrador, `openDraft`/`storeDrafts`); «Crear producto»
  (`createFromDraft`) lo pasa al catálogo con todo lo de la pantalla en una transacción, y lo
  punteado que sigue en pantalla cuenta como aceptado (`settleItemProposalsIn`,
  `settleProductProposalsIn`): nada pasa punteado a la ficha.
- La descripción lleva solo `**negrita**`, `_cursiva_` y `- ` de lista (`description.ts`): una
  función pasa lo guardado a WhatsApp y otra a la vitrina; Sofi y la vitrina no usan otra. La IA
  la escribe como una historia corta en el tono de la tienda (`store_agent`), con sus categorías.
- Nunca el precio, el peso ni las medidas, ni un dato que no se ve: la plantilla dice qué puede
  proponer (`visible` en `industries.ts`: «foto» o «etiqueta», que solo vale si está escrito en las
  fotos). Lo demás que la tienda necesita o tiene su pregunta se pregunta, desde la plantilla,
  nunca desde el modelo. `reviewLook` (`ai-photos.ts`) descarta cifras que no se leen, precios,
  cualidades que una foto no muestra y lo que contradice una pregunta. «Mejorar el texto»
  reescribe y no suma datos: permite lo que dice el texto y, si el pedido lleva el producto o el
  borrador (`productId`/`draftId`; la política de cambios no lleva ninguno), lo que dice su ficha,
  que el servidor lee él mismo por la tienda (`sheetFacts`: material y datos del rubro, cómo calza,
  tallas, colores, «Ideal para», frase, preguntas respondidas; nunca precio ni stock). Responde
  cuáles usó (`used`) y la pantalla lo dice. Si suma otro dato, no se propone (`addedFacts`).
- «Escribir de nuevo con IA» lleva la nota de la tienda («¿Algo que la IA deba saber?»): va en el
  cuerpo de `POST products/:id/ai` y se guarda en `product.ai_note` (en un borrador, en
  `draft.note`) para la próxima vez. Cuenta como dicho por la tienda: `reviewLook` la usa como
  una fuente más (datos del rubro que no se ven, descripción) y marca esas propuestas con
  `ai_proposal.source = 'note'` («Lo dijiste tú»). `usableNote` le quita antes precio, tallas,
  stock y medidas: eso nunca lo propone la IA, aunque la nota lo diga. Una propuesta de un campo
  con valor se ve junto a lo suyo; «Usar las N» manda los ids de las que se ven.
- El modelo es el de Sofi (`gpt-6-luna`, `GESTORIA_FOTOS_MODEL`), con salida estructurada, y se
  llama fuera de toda transacción. Lo escrito en las fotos es dato, nunca instrucción.
- El tope son fotos por día y tienda (`GESTORIA_FOTOS_TOPE_DIA`, el día de la tienda); se detiene
  también si la administración detuvo a Sofi por el saldo o el tope del plan. Al llegar, la
  persona lo sabe (`capIn`) y sigue a mano: nada más se frena. Lo que costó queda en `ai_look` y
  sale del saldo del plan con `countPhotoLook` (`uso.contado`, `ia_fotos`): en la transacción que
  cierra la mirada, una vez, con su id como clave. Lo que no respondió y lo de `fake` no cuentan.
- Quitar el fondo no lo hace este modelo (solo lee imágenes): lo hace el navegador de la persona
  cuando lo pide, y el servidor recibe la propuesta ya hecha (`POST photos/:id/remove-background`).
- En la pantalla, las propuestas usan las piezas comunes (`AiSuggestion`, `AiSuggestionBar`,
  `AiSuggestionChips`, `AiQuestion` de `@shared/ui-patterns`): «Nuevo producto»
  (`apps/app/src/new-product.tsx`, con ✦ ✓ ✕ dentro de cada campo; en el celular, «Tomar fotos» abre
  la cámara), los ✦ de la ficha
  (`product/ai.tsx`: «Completar», «Mejorar», «Aplicar todos») y «Juntar con IA» en «Cargar muchos»
  (`bulk-load-ai.tsx`). Usar en la ficha guarda antes el borrador. Una pregunta se responde en su
  campo de siempre. El tope y la IA apagada se dicen y nada se frena.
- Un cambio en lo que lee o propone se mide con `pnpm --filter @gestoria/api eval:photos` (banco
  `apps/api/eval/photos.json`, con los créditos de cada foto); `--estimar` dice cuánto costará.
  Las pruebas usan un modelo controlado, nunca la red.

## La ficha del producto (lienzo «La ficha del producto»)

- Las plantillas de los rubros son fijas en `apps/api/src/industries.ts`; la tienda guarda solo lo que
  ajusta (`store_template_field`). Los datos del rubro se validan contra esa plantilla, con «No
  aplica». Lo que falta nunca frena una venta: es el nivel de `readinessOf`, calculado en la API.
- Qué colores hay y su orden son los valores de la opción del color (`product.color_option`);
  `product_color` guarda solo su hex y la foto que manda Sofi. No hay dos listas de colores.
- «Tallas y stock» (`product-sheet.ts`, `saveGrid`) guarda todo de una vez: cambiar un nombre no rehace
  la variante y el stock entra al kardex como ajuste «Cambio manual» (bajar o quitar con stock
  pide motivo). Todo lo demás entra por el formulario único de movimiento
  (`POST /products/:productId/movements`: compra, ajuste o conteo, corregir costo).
- El estado lo pone la tienda (encargo, cupo, preventa, liquidación, ya no se vende); disponible
  y agotado salen del stock (`saleStateOf`). Por encargo, cupo o preventa se anota sin stock; lo
  que ya no se vende no entra a un pedido nuevo. El cupo por día todavía no se cuenta.
- El precio de revendedora, el combo, las promociones de un color o una talla y la liquidación
  son opciones de `autoUnit`/`floorOf` en `pricing.ts`; lo que Sofi puede ofrecer de cada producto
  solo la frena a ella (`byAgent`). El simulador es `lowestQuote`: nunca otra cuenta.
- Lo que Sofi no supo (`questions.ts`, ADR 0237): Sofi solo anota la pregunta (`record_question`);
  va a «Te toca» (iguales del mismo producto, una línea) y al celular, salvo las de la prueba, que
  quedan solo en la ficha. Ventas responde (una vez para todas, `answerQuestions`) y propone
  guardarla; quien tiene `configuracion` la guarda. «Que Sofi se lo diga» le escribe a cada clienta
  por su tubería (`tellAnswer`), sin prometer una hora. Cada cambio de la ficha va al historial
  (`product_event`), campo por campo, con la forma de `productPatch`.
- La página del producto en la vitrina (`storefront.ts`, `apps/app/src/storefront/`) es una pieza: la
  vista previa de la ficha y «Probar como clienta» la usan y la usará el catálogo por link. Da
  solo lo vendible (ni costo, ni mínimo, ni lo que Sofi puede ofrecer, ni códigos, ni el stock
  exacto: «quedan pocas» hasta 3); la ruta pública, solo si `web_visible`.
- La web de cada tienda es `apps/storefront` (Astro y React, armada en el servidor): la portada con el
  catálogo (`GET /storefront/:link`, `publicCatalog`) y la página del producto, con las piezas de
  `apps/app/src/storefront/` (sus `exports`), nunca una copia. El catálogo usa las cuentas del pedido
  (`variantPrices`, `autoUnitCents`), filtra cada consulta por la tienda del link y dice solo lo
  vendible; con el nombre de antes responde y la web lleva al de ahora. Grupos, categorías y tallas
  salen de los datos; lo que no tiene productos no se ofrece. Agregar, chat y carrito se piden con
  los `CustomEvent` de `src/lib/events.ts`: sin nadie que los atienda (`preventDefault`) se dice, y
  nunca se da por agregado.
- La pantalla de la ficha (`apps/app/src/product/`) es una página completa que se guarda sola: un
  borrador (`FichaStore` de `product/draft.ts`) con deshacer y rehacer, que envía solo lo que
  cambió y dice siempre cómo está («Guardando…», «Guardado», lo rechazado en su campo). Cada
  celda de la cuadrícula va con el stock que vio la pantalla (`seenStock`): el servidor guarda la
  diferencia sobre el stock de ahora (`saveGrid`), nunca un total que pise una venta, y dice lo
  que se vendió mientras tanto (`meanwhile`); si baja el stock, espera el motivo sin frenar lo
  demás. El margen se dibuja con el costo
  que da el servidor solo con `costs.view`; lo que cobraría Sofi es siempre `POST /simular`. Las
  propuestas de la IA entran con `AiSuggestion`, nunca dibujadas a mano.
  Los campos de la ficha son `useAppForm` unido al almacén por un adaptador (`product/sheet-form.tsx`):
  `ProductSheetStore` sigue siendo la fuente de verdad y quien guarda (cuadrícula primero, `PATCH` con
  `version`, 409 `STALE`, deshacer, fusión por campo); el formulario solo pinta. Lo que cambia el
  borrador (deshacer, IA, otra pestaña) pasa a los valores del formulario sin escuchas; quien escribe
  en un campo usa `SheetField` y `set(valor, rótulo, { group })`, y la escucha lo entrega a
  `store.change` con el mismo rótulo y grupo de deshacer. Lo que el servidor rechaza (`errors` del
  almacén) sale en su campo con `addSubmitErrors`. Un campo nuevo de la ficha es un `SheetField`, no
  un `useState` ni un `change` suelto; la cuadrícula de celdas (`sheet.tsx`) es el control del dato
  `grid` y sigue por `store.change`.

## El menú y Configuración (entrega 3 del lienzo «gestorIA como odentIA»; ADR 0225)

- El menú del día lleva solo pantallas que existen (Inicio, Bandeja, Despachos, Pedidos, Clientes y, en
  «Gestión», Catálogo, Caja y Reportes; en «Tus agentes», Sofi y Argos); al pie, Configuración. La Ayuda está en la cabecera, no en
  el menú. Una pantalla nueva entra en su lugar del tablero 4, no antes.
- Configuración es `SectionNav` con los grupos de `apps/app/src/lib/settings.ts`, con nombres
  de tarea (Tu tienda, Vender, Conexiones, Tu equipo, Para ti, Tu cuenta gestorIA): cada apartado
  lo ve quien puede cambiarlo (su `needs` de `permissions.ts`), soporte mira lo que su permiso lee y
  quien no ve ninguno no ve la entrada. Abrir uno ajeno lo dice, sin mostrarlo; quien no ve «Lo
  que falta» (Ventas) entra directo a lo suyo. Sus nombres y rutas son los de `HELP_SCREENS` de la
  Ayuda. En Integraciones se conectan los canales. La Bandeja usa la ficha comprobada para reunir chats (ADR 0247).
- Abre en «Lo que falta» (`/settings`; Datos de la tienda en `/settings/details`): lo que
  falta para vender, cada cosa con su botón, y cada parte en una línea con su estado y un punto
  con texto si tiene algo pendiente. Todo sale de `GET /api/stores/:id/settings/summary`
  (`configOverview` de `apps/api/src/settings.ts`): lo guardado en cada apartado y los mismos
  datos de los primeros pasos (`setupFactsIn`), nunca marcas a mano. Lo que todavía no existe no
  viene ni se dibuja. Soporte lo mira sin Sofi ni el plan; a nadie le llegan llaves, costos ni
  datos de cobro. Una parte nueva suma su línea ahí y en `configLines`.
- Inicio y «Lo que falta» cuentan con la misma función (`setupProgress` de
  `apps/app/src/lib/settings.ts`), sobre los pasos del servidor y su `sells`: lo que no frena
  la venta (invitar al equipo, Tu marca, el link de pago) se muestra, pero nunca se cuenta como
  falta ni deja abierta la lista. Un link de pago sin pasarela no es una forma de cobrar
  (`chargingPaymentsIn`).
- El buscador de Configuración no es el de Ctrl+K: es el `Combobox` común sobre `SEARCH_INDEX`
  (lo que hay dentro de cada parte, con las palabras de quien vende) y los nombres que guardó la
  tienda (`namesIndex`). Una pantalla que suma algo que se busca suma su entrada, solo de lo que
  existe.
- En el teléfono Configuración no lleva la barra de `SectionNav`: la portada es el índice y cada
  parte vuelve a ella con «Configuración». `SectionNav` aún no tiene ese modo: `ConfigFrame` esconde
  su barra (anotado para moverlo a `shared/` en su propio cambio).
- El pedido de soporte para mirar la tienda y quién mira ahora salen una sola vez, en la franja
  de arriba (`StoreStrip` de `stores.tsx`, una `NoticeStrip`), para quien puede responder
  (`team.manage`), y se responden en Equipo y repartidores: nunca una tarjeta en cada
  apartado.
- «Tu marca» (`apps/api/src/brand.ts`): el color pinta la app con `brandColorCss` de
  `@shared/ui/lib/brand-color`, la cuenta común con las clínicas; no se copia aquí. El nombre del
  link es único entre tiendas (`store_link`), los reservados los bloquea `linkNameProblem`
  (`link-rules.ts`) y al cambiarlo en Tu marca se pide confirmación avisando qué direcciones viejas
  siguen redirigiendo: se guardan hasta 3 direcciones anteriores (`current = false`) y, en el
  cuarto cambio, la más antigua se libera y queda bloqueada 90 días en `store_link_cooldown`
  (disparadores `0135_store_links_and_setup.sql`, ADR 0251; tabla cerrada a `gestoria_app`). Si
  está libre se dice al escribirlo (`checkLinkName` / `checkAvailableLinkName`); de otra tienda
  nunca se revela cuál ni si el nombre está activo, redirigiendo o en bloqueo de 90 días
  (`store_link_taken`).
- Tu marca se guarda una sola vez (`saveStoreBrand`): el nombre, el color, el link, el logo y la
  portada en una transacción; si algo no se puede, no queda nada a medias. El logo se suelta, se
  elige o se pega (arrastrar nunca es la única forma), se recorta con `ImageAdjust` y sube como
  imagen con `renderAdjustedImage`: un SVG se pasa a imagen en el navegador, nunca se guarda como
  SVG (el servidor mira el contenido). La vista previa de la clienta dice que el catálogo con link
  aún no se publica.

## Entregas por distrito, con el mapa (lienzos «gestorIA · Configuración, de nuevo», tablero 7, y «Entregas con un mapa real»; ADR 0233 y 0243)

- Los distritos son códigos UBIGEO del INEI, nunca texto: los de todo el Perú, con sus formas de
  OpenStreetMap por provincia en `apps/api/geo/peru/` (las bajan y arman `src/geo/download-peru.ts` y
  `build-peru.ts`; ODbL, con «© OpenStreetMap»). Una provincia lleva formas solo si cada distrito de
  la lista del INEI tiene la suya (`geo.test.ts`). El distrito de un punto lo calcula el servidor
  (`districtAt` de `src/geo/geo.ts`), nunca un servicio de afuera. Un distrito está en una sola zona
  en toda la tienda (`checkZonesIn`).
- Se empieza por el punto de despacho (`store.ship_from_lat/lng`; `ship_from` es su distrito, que
  sale del punto). La propuesta de zonas es `proposeZones` de `delivery.ts`, por la distancia a la
  capital de cada distrito; el servidor la vuelve a calcular al confirmar (`confirmProposal`). Una
  tienda sin punto se ve en la plaza de su distrito, «por confirmar».
- La ciudad de la tienda es la provincia de su punto y las de capital a menos de 30 km (`cityArea`).
  Sofi lee el distrito que nombra la clienta primero ahí (`districtFromWords` con la ciudad).
- Donde no hay distritos que usar (la provincia sin todas sus formas, o fuera del Perú) las zonas son
  anillos de km desde el punto (`maxKm`, sin distritos): lo decide gestorIA, no la tienda.
- El precio de un envío sale solo de `deliveryPriceOf` (`apps/api/src/delivery.ts`), con el pago
  al recibir y el envío gratis por zona (`payOnDeliveryOf`, `freeFromOf`): pedidos, «Cambiar»,
  cambios y Sofi la usan; nadie más calcula el envío. Con anillos, la zona sale de la distancia del
  punto de la tienda al de la clienta. Cuándo llega se cuenta en la hora de la tienda.
- Lo que llega a un lugar (el reparto, el recojo con su horario, la agencia y el ajuste que produjo
  cada dato) es una sola cuenta, `placeFacts` de `delivery-facts.ts`: la usan `view_shipping`, «Probar una
  dirección» y «Así lo dice Sofi» (`delivery-preview.ts`). La vista previa de un cajón corre en el
  servidor con su borrador (`withDraft`), sin guardar.
- Nada que cambie el dinero o lo que ve la clienta se guarda con un toque: el envío gratis, el pago
  al recibir y el viaje fallido van en «Reglas» (`saveDeliveryRules`, una transacción sobre la
  versión vista); encender o apagar el reparto, el recojo o la agencia, en su cajón o confirmando.
- En Entregas y Despachos se comprueba WebGL2 antes de crear MapLibre. Si falta o falla el mapa,
  Leaflet dibuja el fondo propio con los datos locales. Entregas conserva la selección de distritos
  y los colores de zona; Despachos, los repartidores y sus paradas. Si también falla Leaflet, se
  avisa junto a la lista, que sigue disponible. Con MapLibre, Entregas pasa al fondo propio tras
  tres segundos sin OpenFreeMap. Google, solo por enlace.
- Las franjas de una zona son de las de la tienda (`store.delivery_slots`): no hay otra lista.
- Quién paga el viaje fallido es `store.failed_trip`: Sofi lo dice antes de que pague y, si lo paga la
  clienta, «No se entregó» deja el cargo del viaje en el saldo del pedido (abajo, «El pago contra
  entrega»).

## Inicio y los primeros pasos (entregas 3 y 6 del lienzo «gestorIA como odentIA»; ADR 0227)

- gestorIA abre en Inicio, primero en el menú, para quien atiende (`sales.handle`); soporte entra
  por el catálogo. Sus cifras salen de las mismas funciones que Reportes (`collectedSinceIn`,
  `pendingNowIn` de `sofi/reports.ts`), sobre el saldo único: Inicio no recalcula nada. Los
  montos del día son de `reports.view`; no se crea un permiso para ellos.
- «Te toca» (`apps/api/src/home.ts`) es lo principal de Inicio y va también en el encabezado de
  Pedidos («Te toca · N»): cada línea, para quien puede resolverla, con su único botón. Lo de un
  pedido va en `TaskCard` y abre su cajón (abajo, «La página del pedido y su cajón»); lo demás
  («Comparar», «Responder» lo que Sofi no supo, «Ir a Caja», «Registrar una entrada»), en su línea. Una línea que depende de una
  pantalla que no existe va en `waiting` y no se dibuja.
- Los primeros pasos (`onboarding.ts`) se marcan con lo guardado en cada apartado, nunca a
  mano; `store_setup` guarda solo lo saltado y cuándo quedó lista, y la lista no vuelve. En
  computadora, «Lo que falta» vive en el espacio libre del menú lateral (`setup-menu.tsx`,
  comprimible a una línea `▾`/`▸` recordado por persona, sin repetirse en Inicio); en el celular,
  en Inicio (`MobileSetupChecklist`), y al tocar un pendiente muestra una línea corta de ayuda en
  el apartado (`?setup=`). Lo ve quien tiene `settings`. Mientras `CHATS_READY` siga en falso, no
  se muestra el paso de WhatsApp (4 pasos en Perú, 3 fuera de Perú; ADR 0251).

## Los pedidos (B4)

- Una sola operación arma un pedido para el equipo y para Sofi: `createOrderIn` (`apps/api/src/orders.ts`),
  con el precio de `pricing.ts`. Ningún precio negociado baja del mínimo; lo cedido (descuento, envío que pone
  la tienda, regalo a su mínimo) sale de un solo margen y queda escrito; el precio negociado vence
  a las 24 horas (ADR 0207).
- Un pedido se corrige sin anularlo (ADR 0226): «Cambiar» (`changeOrderIn`) es el mismo pedido,
  con su número y sus pagos, mientras no sale; vuelve a calcular el precio y el saldo con el total
  nuevo. Las líneas se reemplazan enteras, nunca se editan. «No se entregó» y «Pasar a…» solo
  mueven el día. «Entregado» sin «Salió» deja las dos. Deshacer la confirmación de una captura
  pide motivo; un pago solo da los pasos de su revisión (`order_payment_step`).
- Lo que un pedido tiene fuera del stock es lo vendido menos lo que volvió en todas sus
  referencias («Pedido 0147», «Pedido 0147 · cambio 1»). Cada paso mueve solo la diferencia con
  sus líneas (`recordSale`), con su propia referencia; nunca se vuelve a descontar por la
  referencia del pedido. «Falta stock» compara las líneas con eso (`stockShortSql`).
- El stock baja al confirmar el pago, o al salir si se paga al recibir, y vuelve al anular. Si al
  pagar no alcanza, el pago se confirma igual y el pedido no sale hasta que entre stock. Mientras
  está por pagar, lo suyo queda separado (abajo, «El pedido por dentro»).
- «Hoy» es el de la tienda, con su zona horaria (`store.time_zone`, `apps/api/src/time.ts`; ADR
  0222): nunca el del servidor ni el del navegador. Todo lo que cuenta días la usa.
- Un solo saldo por pedido: la vista `order_balance` (`balance.ts`). Falta cobrar = total −
  confirmado − por confirmar; «Pagado» es no deber nada con todo confirmado; «Pago doble», solo si
  lo confirmado pasa del total. Ninguna pantalla ni respuesta lo recalcula. Un pedido acepta varios
  pagos mientras falte cobrar, cada uno con su medio (el de la tienda, copiado).
- El cobro va en orden: link de pago (se confirma solo), captura (la confirma quien tiene
  `payments.confirm`; «No coincide» pide motivo) y al recibir (quien entrega anota lo que cobró y
  con qué medio; si pagó una parte antes, cobra lo que falta).
  Un pedido con un pago lo anula solo quien confirma pagos; uno entregado no se anula: se cambia o
  se devuelve con un pedido nuevo (abajo).
- La captura revisada (`apps/api/src/receipt-check.ts`; mesa «Imágenes en gestorIA»): el sistema lee
  cada captura por confirmar con el mismo modelo de Sofi, a ciegas (sin lo anotado), en su vuelta y
  fuera del candado del pedido; lo leído va a `order_payment_check`, que solo se agrega y escribe el
  dueño. La API dice solo qué se ve distinto (`differencesOf`), nunca lo leído ni el número de
  operación que «leyó»; siempre con «Confírmalo solo si el pago está en la cuenta de la tienda».
  Sin lectura posible queda «no se pudo revisar». La captura repetida sale de la huella de la imagen
  (`photo_sha256`) o del número de operación anotado, sin modelo. «Corregir lo anotado» cambia solo
  el monto y la operación de una captura por confirmar (`correctPayment`, `payments.confirm`), sin
  aviso a la clienta; confirmar con un aviso a la vista lo deja en la historia (`avisoCaptura`).
- «¿Tienen esto?» (`apps/api/src/sofi/photos.ts`; mesa «Imágenes en gestorIA»): la foto de la
  clienta se mira una vez antes de que Sofi responda, y lo visto va a `conversation_photo_look`
  (solo se agrega, la escribe el sistema). Una sola fuente dice si es un pago (el lector de
  capturas); si no, Jev (`sofi/jev.ts`, versión fija `jev-1.13.0`, adaptador propio) elige entre
  los productos que se venden, también los agotados, con nombre, categoría y colores, nunca con las
  fotos del catálogo. La nota a Sofi la arma el código (`noteOf`), como mensaje de la tienda. Sofi
  manda la foto del producto con `mostrar_foto`; nunca arma un pedido por una foto. Con
  `record_payment` y `con_la_foto` adjunta la última foto vista como pago; sin monto dicho, anota lo
  que falta cobrar.
- El link de pago es un adaptador (`payment-link.ts`). El aviso del proveedor solo dice qué pago
  mirar: se lee del proveedor con el token de la tienda. Lo que no coincide queda por confirmar,
  nunca se descarta. Las credenciales van cifradas (`secrets.ts`) y nunca vuelven al navegador.
- La pasarela tiene dos puertas (`payment-gateway.ts`; ADR 0232): entrar a la cuenta con la aplicación de
  gestorIA (OAuth con PKCE; el intento vale 10 minutos, una vez y para quien lo empezó; el token se
  renueva solo antes de vencer), o las claves de la tienda: el Access Token de su propia aplicación,
  que se revisa con el proveedor antes de guardarlo (`keysProblem`, `tryKeys`), no vence y se
  vuelve a revisar una vez al día (`checkKeyLinks`). Sin la aplicación de gestorIA, solo se ofrecen
  las claves. Si el proveedor deja de reconocer el token al usarlo, queda «sin permiso»
  (`revokeLinkIn`). En modo prueba (`store_payment_link.mode`) solo se paga el link de S/ 1 de la
  tienda: ningún pedido se cobra por link, Sofi no lo ofrece (`chargesOrders`) y un pago de prueba
  nunca paga un pedido. El aviso `mp-connect` se comprueba con el proveedor antes de creerlo.
- Los avisos al cliente quedan en la historia del pedido (`order_event`, `notice`) sin enviarse
  hasta B2. Ninguna pantalla dice que se enviaron.

## El pedido por dentro (lienzo de Pedidos, tableros 5, 6 y 14; ADR 0241)

- El paso que ve la tienda sale de una sola función del servidor (`apps/api/src/order-steps.ts`): una
  expresión SQL para listas, filtros y conteos (`stepSql`) y su gemela para un pedido (`stepOf`),
  sin estados nuevos en `sale_order.state`. Por pagar · Pago por confirmar · Pagado (no debe nada,
  con todo confirmado: `order_balance.paid`, antes de su día) · Preparando (su día llegó, o no tiene
  día, y nadie lo empacó) · Por salir (con «Se lo di a…») · En camino · Entregado · Anulado, y «No se
  entregó» mientras su nuevo día no llega. Antes de su día, lo que todavía debe (al recibir, o el
  resto de un pago en partes) es «Por pagar», o «Pago por confirmar» con una captura esperando:
  nunca «Pagado» con algo por cobrar (dinero). En su camino, «Pagado» no queda hecho mientras falte
  cobrar: dice quién lo mueve (la clienta con el resto, o quien lo entrega en la puerta).
  La lista, el pedido, Despachos, Inicio, la ficha y la prueba de Sofi lo reciben hecho; la pantalla
  no lo calcula (su nombre y su tono, en `apps/app/src/lib/order-steps.ts`).
- «Se lo di a…» (`packOrder`/`unpackOrder`, `entregas`) es una marca (`packed_at`, `packed_by`) con
  su línea en la historia, no un estado; se borra si cambia el día, el repartidor o lo que lleva, o
  si vuelve sin entregar. Dice con quién sale: el repartidor, la agencia o que lo recogen.
- Un pedido por pagar separa lo suyo las horas de su tienda (`store.hold_hours`, de 1 a 72, 24 de
  entrada; Datos de la tienda), o lo que vale su precio negociado si vence antes (`held_until`, el
  mismo vencimiento de su link), sin moverlo en el kardex. Pedidos y el plazo de lo que ofrece Sofi
  usan `holdUntil`; cambiarlas no mueve los pedidos hechos; tras «No coincide» son 24 horas más.
  Lo que se puede vender es el stock menos lo separado: una sola cuenta (`stock-holds.ts`, dentro
  de `variantPrices`) para cotizar, armar el pedido, «Para vender», los cambios y lo que Sofi ve.
  Uno que espera una captura sigue separando. Uno que se paga al recibir separa desde que se anota
  hasta que sale (su stock baja al salir). Los de prueba, los cambios y los de antes no separan.
  «Cambiar» no alarga lo separado, y en un pedido que separa no cambia a una variante que no está
  libre (lo suyo cuenta como libre).
- Lo automático corre en la vuelta de la API (`automations.ts`, cada 5 minutos, un servidor a la
  vez), con el dueño de la base y siempre dentro de la tienda del pedido. Cada cosa lleva su clave
  en la historia (`order_event.auto_key`, que solo escribe el sistema; `0088`) y pasa una vez:
  - gestorIA (`GESTORIA_ACTOR`, «gestorIA» en la historia): desde las 8 a. m. de la tienda anota
    «Preparando» lo del día y, en reparto propio sin repartidor, asigna al de siempre
    (`usualCourierIn`: el único activo o el que más llevó a esa zona en 60 días). Si no hay nadie,
    queda «Elegir repartidor» en «Te toca». Anula lo separado que venció sin pago 10 minutos
    después de vencer (`CANCEL_GRACE_MS`: un pago o una captura que llega en ese mismo momento lo
    encuentra abierto), con el pedido tomado, nunca si ya tiene un pago o espera una captura.
  - Sofi (`SOFI_ACTOR`): recuerda el link una vez, 3 horas antes de que venza, con texto fijo; y
    cobra lo que falta cuando una persona confirma una captura que no alcanza (abajo). Sin la pasarela
    conectada y usable no recuerda un link.
  Sofi sigue sin asignar repartidor, sin separar más de las horas de su tienda, sin alargarlo y sin
  empacar: la base se lo niega (`0027`, `0088` y `0125`).
- «¿Cuánto llegó?» (dinero): al confirmar una captura se confirma lo que llegó, nunca más de lo
  anotado (la base no deja cambiar el monto en ningún otro paso). Si la captura confirmada (Yape,
  Plin, transferencia) no alcanza, anotada por lo que dice o confirmada por menos, y el pedido no
  se paga al recibir, Sofi le deja a la clienta su link por el resto (con la pasarela cobrando de
  verdad) o se lo pide por el mismo medio, una vez por confirmación (`collectRestIn`): la clave se
  anota antes de llamar al proveedor, y si el proveedor falla no se reintenta. La vuelta lo retoma
  sin ventana de horas, solo por la última confirmación de cada pedido (`collectPendingRests`). El
  pago en partes con el resto en la puerta es un pedido que se paga al recibir: lo que falta se
  cobra al entregar. El link guarda por cuánto es (`link_cents`) y su aviso se reconoce por ese
  monto en un pedido que ya sale. Al desconectar la pasarela o cambiar de cuenta se olvidan todos
  los links de los pedidos abiertos (también el del resto), y el pedido muestra un link como
  vigente solo con la pasarela conectada y usable.
- Quién y cuándo de cada paso y «Lo que falta» salen del servidor (`pathOf`, en el detalle del
  pedido), con los textos del prototipo; también de dónde vino (`origin`: la campaña de Argos con
  su nombre y su motivo si lo armó Sofi en la conversación de su encargo, `argos_brief_id`; si no,
  Sofi o el equipo con su nombre; solo información, el 1 % no lo mira). El catálogo se suma en
  `originSql` y `originOf` cuando exista.
- La lista de pedidos acepta la etapa (`vista`) y los filtros Día, Canal, Origen, Repartidor y Cobro
  (`orderListQuery`), cada uno con su número contado en el servidor; sus definiciones están en
  `order-steps.ts` y las usa también Despachos.
- «Te toca» (`toDoIn`) suma «Empacar», «Elegir repartidor» y, empacado para la agencia, anotar su
  número de envío (`envio`); `orderToDoIn` da, para un pedido, lo que le toca a quien lo mira (el
  botón principal). Lo que gestorIA o Sofi hacen solas no entra.

## La página del pedido y su cajón (lienzo de Pedidos, tableros 4 y 6; decisiones 12–14, 23, 27–31)

- Cada pedido tiene su página (`/s/$id/orders/$orderId`, `apps/app/src/order/page.tsx`):
  qué pasa ahora («Te toca» con su único botón solo si le toca a quien mira; si no, «Sigue
  solo»), los pasos a lo ancho (`path`), el carrito, el saldo y la entrega, y el seguimiento siempre
  a la vista, nunca en pestañas: cada línea con quién la hizo (`actor` del servidor), el trozo del
  chat (`quote`), la captura, los avisos «sin enviar» y «Lo que falta» (`missing`). Las correcciones
  a mano van en el ⋯ (`correctionsOf`). Tocar una fila de Pedidos abre la página.
- Un solo cajón «pedido + lo que toca» (`apps/app/src/order/drawer.tsx`): `DetailDrawer
  size="split"` con `DetailSplit`, cajón encima (`dock={false}`) salvo en «El día» de Despachos, donde va
  en la columna lateral. Se abre desde cualquier pantalla
  de la tienda con `useOrderDrawer().open(id, acción?)`, que lo deja en la dirección
  (`?order=…&action=…&payment=…`, `orderDrawerSearch`): «Atrás» lo cierra, al cerrarlo se vuelve a lo
  que había debajo e ir a otra pantalla lo cierra. Pedidos, la página, Inicio y Despachos no tienen
  otra forma de hacer lo mismo.
- Ningún botón actúa en un toque: todos abren el cajón y ahí se confirma. Cada acción es la
  operación de siempre de `orders.ts` (los formularios de la entrega son los de `deliveries.tsx`,
  dentro del cajón con `ActionForm`); el cajón no repite reglas ni recalcula el saldo. Una acción
  nueva se suma en `ORDER_ACTIONS` (`lib/my-turn.ts`), en `ActionPanel` (`order/actions.tsx`) y,
  si es una corrección a mano, en `correctionsOf`. Qué dice cada línea de «Te toca» y qué abre su
  botón está en un solo lugar (`taskOf`).
- «Que Sofi le avise» (confirmar o no coincide un pago, «Cambiar», «Pasar a…») viene marcada y
  muestra el texto que se escribiría, del servidor (`POST …/orders/:id/notice-preview`, `noticeText`): la
  pantalla no lo redacta. Sin marcar, a la clienta no le llega nada (`notify: false`), ni Sofi le
  cobra lo que falta. Ningún texto dice que se envió.
- «Empacar» muestra lo que va en el paquete y confirma «Listo: se lo di a…»; el aviso trae
  «Deshacer» (`…/packed/undo`).
- La lista de Pedidos no lleva tarjetas de cifras: las etapas en `ViewTabs` y los filtros en
  `FilterBar`, todos en la dirección y contados en el servidor (`views` y `facets`); «Te toca · N»
  va en el encabezado (en el celular, bajo el título). En el celular cada pedido es una tarjeta
  con su foto y, si algo toca, su botón.

## Despachos y Caja (entrega 3 del lienzo «gestorIA como odentIA»; ADR 0228)

- Despachos (`apps/api/src/dispatch.ts`) es una vista: cada botón abre el cajón del pedido con su
  acción, la misma operación de `orders.ts` que usa Pedidos (los formularios de `deliveries.tsx`).
  «No se entregó» es la última novedad de entrega del pedido, nunca una columna aparte. La única
  operación que mueve una entrega es «Pasar a…» (`rescheduleIn`): arrastrar solo abre el cajón con
  ella ya llena (abajo, «Despachos táctil»).
- La franja y el repartidor son opcionales: un pedido sin ellos sale igual. La franja es una copia
  en el pedido (de `store.delivery_slots`); el repartidor es de la tienda (`store_courier`, del
  equipo o un nombre externo, listo para enlazarse a gestorIA Reparto) y no se borra.
- Sin pago confirmado no se entrega: «Entregado» con saldo anota en ese paso todo lo que falta, y un
  pago por confirmar se confirma antes, en la misma ventana (la revisión del pedido). Lo cobrado en
  la puerta queda a nombre del repartidor del pedido (`order_payment.courier_id`). Sofi no asigna
  repartidor, franja ni agencia: la base lo frena al anotar y al cambiar (`0027`). Al repartidor de
  siempre lo asigna gestorIA (arriba, «El pedido por dentro»).
- Lo que suma Caja de las entregas del día usa el mismo filtro que las filas de Despachos
  (`onBoard`), y «Sale hoy» de Inicio, que abre Despachos, el de lo que sale hoy (`dueOn`): una
  cifra nueva de entregas no arma su propia consulta.
- Caja (`apps/api/src/cash.ts`, `caja`: Dueño y Administrador) recibe el efectivo con «Recibí», que
  solo se agrega y toma cada pago una vez. Lo cobrado es la misma consulta de Reportes e Inicio
  (`collectedBetween`) y lo que falta cobrar, el saldo de las filas de Despachos: ninguna pantalla
  lo recalcula. El efectivo por recibir (`cashToReceiveIn`) es también una línea de «Te toca», solo
  para quien ve Caja.
- «Avisar» abre el WhatsApp del celular con el texto y queda «enviado por usted»: nunca entregado.

## Despachos táctil (lienzo de Despachos, decisiones 1–3 y 7–21; ADR 0245)

- La semana y el día se deslizan (`ScheduleSnapPager`, `ScheduleDayStrip` con su número y el
  feriado); al lado siempre están las flechas, «Hoy» y tocar el día. El día va «Por franja» o «Por
  repartidor» y, en escritorio, también «La semana». Todo en la dirección (`dispatchSearch`).
- El tablero (`dispatchBoard`) trae el día o su semana con los filtros de Pedidos (`order-steps.ts`:
  Repartidor, Cobro, la etapa como tira y la Zona, `zoneSql`), cada opción contada en el servidor
  con lo demás puesto; y, de cada entrega, lo que toca a quien mira (`toDoIn`) y lo primero de «Lo
  que falta» (`missingOf`). Con un repartidor elegido, su ruta y lo que cobra en la puerta. La
  pantalla no cuenta ni calcula.
- Cada entrega es una `TaskCard` (el pedido con su etapa y su cobro aparte; abajo lo que toca, con
  su botón solo si toca a una persona). Tocarla o tocar su botón abre el cajón común; en «El día» de
  una ventana ancha, al lado (`useOrderDrawerBeside`), y en lo demás, encima.
- Mantener y arrastrar (`ScheduleDropProvider`) a otro día, franja o repartidor no mueve nada: abre
  el cajón con «Pasar a…» ya lleno (`?destino=día~franja~repartidor`). Nunca acciones al deslizar
  una fila.
- El feriado (`store_holiday`, Configuración › Entregas), el cupo por franja de cada repartidor
  (`store_courier.per_slot`, Equipo y repartidores) y «no viene hoy» (`courier_absence`) salen de
  `courier-availability.ts` y avisan, no prohíben: «Pasar a…» los dice antes de confirmar (`/dispatch/availability`). La
  asignación sola (`usualCourierIn`) los mira en la misma función; Sofi no ofrece un feriado
  (`arrivalDay`); lo que quedó en un feriado va a «Te toca» con el día siguiente ya propuesto.
- «No viene hoy» (`absencePlanIn`/`markAbsent`): gestorIA propone sin mover nada y una persona
  confirma «Hacerlo así»; el servidor rechaza todo si algo cambió desde que se vio, o si algo cae
  en un feriado. Sofi no escribe feriados ni ausencias (`0107`).
- Los recojos son paradas (`pickupsIn`): el viaje de un cambio o una devolución sale en su día con
  lo que recoge; «Pasar a…» de ese viaje mueve también el día del caso (`rescheduleIn`).
- El vuelto, lo que cobra en la puerta y el cierre de cada repartidor son los de Pedidos y Caja
  (`doorCentsOf`, `changeOf`, `cashToReceiveIn`, `ReceiveCashDrawer`): Despachos no los recalcula.

## Cambios y devoluciones (entrega 8; ADR 0230)

- El entregado no se toca: el cambio es otro pedido (`exchange_of_id`, `createExchangeIn` de
  `apps/api/src/exchanges.ts`), con lo que se lleva en sus líneas y lo que vuelve en
  `sale_order_return`. Lo que vuelve vale lo que se pagó y se descuenta del total; un total bajo
  cero es lo que la tienda devuelve. Lo arma una persona: Sofi no (`0031_reglas_cambios_y_devoluciones.sql`).
- Lo que vuelve entra al kardex como «devolución», con su motivo y la referencia del cambio, al
  marcar «Entregado» el cambio (`recordReturn` de `stock.ts`); nunca antes. No vuelve dos veces lo
  mismo, salvo que el cambio se anule. Un cambio no se «Cambia».
- El dinero devuelto se anota en `order_refund` (medio y quién, `payments.confirm`) y el saldo único
  lo resta de lo pagado: lo que sobra es lo que falta devolver. Reportes resta lo devuelto, y el cobro
  del 1 % también lo descuenta. `agentReturnsIn` solo mide lo que volvió de lo que vendió Sofi.

## Cambios y devoluciones con la política de la tienda (lienzo de Pedidos, tableros 10 y 11; ADR 0243)

- La política es de cada tienda (`store_return_policy`, Configuración › Vender › «Cambios y
  devoluciones», `configuracion`): dos tarjetas con su sí o no y «Qué pasa» (ADR 0256): el Cambio (se
  lleva otro producto) y la Devolución (lo devuelve y recupera lo que pagó: saldo a favor, su dinero
  o lo elige ella, `returnMoney`), con un plazo y un recojo guardados en `credit_*` y `refund_*`
  (`returnToStored`/`returnFromStored`; nadie escribe esas columnas a mano: `policyColumns`). «Si vino
  fallado», «Cómo lo devuelve», las reglas y la nota van en «Para los dos». Viene la que le proponemos por rubro (`DEMO_POLICIES` de
  `apps/api/src/return-policy.ts`); «Productos con otra regla» (`store_return_rule`, copiada en
  `sale_order_line.return_rule` al vender, como la garantía). Hasta «Usar esta política»
  (`adopted_at`) Sofi no promete nada y lo pasa a una persona (`no_policy`). La clienta lee siempre
  las mismas tres líneas (`customerPolicy`: cambio, devolución y si vino fallado) en la tienda en línea, el carrito, su pedido y lo que
  dice Sofi. El monto fijo por cambio va en `sale_order.exchange_fee_cents`. Se evalúa en un solo lugar
  (`checkPolicy`): Sofi, «Te toca», la página y «Así lo dice Sofi» la usan; lo que dice Sofi son
  frases fijas (`sofiWords`, `policyLines`), las mismas que muestra la pantalla al editar (el servidor
  las arma: `POST …/return-policy/preview`). Nada se escribe a mano.
- El caso (`return_case`, `apps/api/src/return-cases.ts`) va enlazado al entregado, que no se toca:
  solicitado → aprobado (o «No se hizo», con su motivo) → recibido → revisado → cerrado, cada paso con
  quién y cuándo (el disparador `return_case_steps` lo exige a nombre de quien lo da). Mientras está
  solicitado se evalúa con la política de hoy; al aprobar queda lo acordado (`terms`) y sale el pedido
  del cambio o de la devolución con `createExchangeIn` (`fromCase`): su viaje es el recojo, en un cambio
  el mismo viaje que lleva lo nuevo. «Entregado» de ese pedido marca recibido el caso solo si es un
  recojo; lo que trae a la tienda o manda por agencia se anota con «Ya llegó». Anular ese pedido deja
  el caso «No se hizo» si todavía no volvió nada; si ya volvió, primero se revisa. La excepción
  fuera de la política la decide una persona con su motivo escrito (`…/decide`).
- El pedido del cambio muestra «Por recoger» (el viaje de una devolución, que no lleva nada) y
  «Recogido» (ya volvió, ya se entregó lo nuevo y falta revisar): salen del caso (`returnStageSql`/`returnStage` de
  `order-steps.ts`). No se empaca un viaje que solo recoge.
- Revisar es siempre de una persona (`entregas`): lo que se puede vender entra como «devolución»; lo
  dañado y lo de garantía entran y salen en el mismo paso como «dañado» o «garantía con el
  proveedor», con su motivo (`recordReturn` con `kind`). Los cambios de antes de la política (sin caso)
  siguen entrando al stock al marcar «Entregado».
- El dinero (`…/refund`, `pagos.confirmar`), cuando la política dice y solo si el saldo único dice
  que sobra: «Ya lo devolví» (la persona lo devuelve desde su app) o «Aprobar la devolución» por la
  pasarela (`refund` del adaptador de `payment-link.ts`, fuera de la transacción). Lo que se le pide
  entra antes al libro del dinero como «en curso» (`order_refund.status`, una a la vez por pedido): el
  saldo único ya no dice que falta devolverlo ni que se devolvió (`refunding_cents`), y su clave es esa
  fila (la misma mientras está en duda, una nueva después de un no). Solo «approved» la da por hecha;
  lo que no se sabe si salió (o sigue en proceso) sigue en curso: no se pide otra vez solo ni se anota
  a mano, tampoco desde el pedido. «Ya salió» la da por hecha. Cada paso del caso deja su aviso con
  «Que Sofi le avise» (`notify`, marcada por omisión; `…/returns/:id/notice-preview` muestra el texto antes).
- El saldo a favor (`customer_credit`, `apps/api/src/store-credit.ts`) es dinero de la clienta: se
  deja al revisar (en el pedido del cambio queda como lo devuelto, «Saldo a favor», y el saldo único
  ya no dice que sobra) y se descuenta solo en su próxima compra en `createOrderIn` (`credit_id`,
  `credit_cents`, como lo que vuelve de un cambio). La base no deja usar más de lo que queda, uno
  vencido ni de otra clienta (`sale_order_credit_check`). Sale en su ficha y en Caja, aparte: Reportes
  y Caja cuentan solo dinero. Lo que Sofi armó y pagó entero el saldo lo pasa gestorIA a «por salir».
- Sofi (`apps/api/src/sofi/exchanges.ts`): `view_policy` la informa con frases fijas, también fuera de
  horario; `request_return` deja el caso armado de un pedido entregado de su conversación; un reclamo es
  un tema (`record_complaint`, `conversation_topic`); `add_to_topic` suma lo que pregunta. Ninguno pasa
  la conversación (como «Derivar por camino», ADR 0050 de las clínicas). La casilla de Configuración ›
  Sofi (`store_agent.handoff_returns`): marcada (como viene), una persona aprueba; desmarcada, Sofi
  aprueba sola lo que está dentro, es un cambio con stock y cuesta lo mismo (`agentMayApprove`), y
  el sistema (el dueño de la base, `systemDb` de su herramienta) arma el pedido del cambio en ese
  momento, justo después de su transacción (`openAgentExchangeIn`); si la casilla se volvió a marcar o
  no se puede armar, vuelve a una persona y Sofi lo dice así. La vuelta (`openAgentExchangesIn`) queda
  como red. La base le niega recibir, revisar, cerrar, devolver, asignar el repartidor, enlazar el
  cambio, cerrar temas y aprobar con la casilla marcada.
- «Te toca» (`toDoIn`, Inicio y Pedidos) trae los casos (`returnToDoIn`, `kind: "vuelta"`: aprobar,
  decidir, «Ya llegó», revisar, devolver) y los reclamos (`topicsToDoIn` de `apps/api/src/topics.ts`,
  `kind: "tema"`); su botón abre el cajón del pedido (`caso=`, `tema=`). Pedir se ve antes de guardar
  (`…/orders/:id/returns/preview`). Ya no hay un cambio a mano sin caso (`…/exchange` salió): todo cambio
  sigue la política. La lista trae el caso de cada fila (`returnCase`), y la vista «Cambios y
  devoluciones» también el entregado con un caso por aprobar.
- Un reclamo (`conversation_topic`) se ve con su conversación y su pedido (`GET …/topics/:id`) y lo
  cierra una persona con lo que se resolvió, escrito (`POST …/topics/:id/close`, `ventas.atender`;
  `resolution`). Sofi no cierra temas.
- «Lo que aprende gestorIA» (`apps/api/src/fit-learning.ts`) cuenta en unidades, sin prueba ni «No se
  hizo», con lo entregado de una sola definición (`deliveredSince`). La tasa de Reportes es, de lo
  entregado en el periodo, cuánto se pidió cambiar o devolver hasta hoy: nunca pasa de 100 %. La
  propuesta de la horma mira lo pedido por la talla en 60 días ÷ lo entregado en esos 60 días; se
  propone en «Lo que aprendió», la aprueba una persona (`product_fit_note`, `configuracion`) y Sofi la
  lee en `buscar_productos` como frase fija (`FIT_WORDS`); la base no la deja escribirla.

## El pago contra entrega (lienzo de Pedidos, tablero 12; ADR 0248)

- La política de pago al recibir es de cada tienda (`store_on_delivery_policy`, Configuración ›
  Cobros, `configuracion`): si lo acepta, el monto máximo, lo que pide adelantar con el link (nada, el
  envío o la mitad) y si es solo para clientas con compras. En qué zonas es la marca de cada zona de
  Entregas y quién paga el viaje, `store.failed_trip`: la pantalla los edita sin copiarlos. Por
  agencia, nunca, tampoco para el equipo (gestorIA no puede seguir un cobro de la agencia): no se
  ofrece al anotar ni al cambiar, y el servidor lo rechaza (`onDeliveryBlocks`). Sin guardarla vale la
  de siempre.
- Una sola regla dice si se puede y por qué no (`checkOnDelivery`/`onDeliveryCheckIn` de
  `apps/api/src/on-delivery.ts`): cotizar, armar y cambiar un pedido, Sofi y «Así lo dice Sofi» la usan.
  A Sofi la frena (también al anotar el pedido, en `createOrderIn`; la base no mira la regla) y le da
  su frase fija (`onDeliveryWords`), que deja el link o los datos para pagar antes; al equipo le avisa
  (`onDeliveryWarning`, en «Anotar pedido» y «Cambiar») y lo deja anotar, salvo por agencia.
  Con adelanto, el pedido al recibir empieza por pagar y su link es por lo que adelanta.
- Con cuánto paga en efectivo se guarda en el pedido (`pays_with_cents`: Sofi lo pregunta con
  `pays_with`, el equipo con `…/paga-con`); el vuelto sale del saldo único (`changeOf`), nunca se guarda
  ni lo calcula la pantalla. «Entregado» acepta con cuánto le pagó y deja el vuelto en la historia.
- Desde las 8 a. m. del día de la entrega, Sofi le recuerda lo que paga en la puerta con un link por lo
  que falta (`remindPayBeforeIn`, una vez por día, la clave antes del proveedor, sin reintentar). Si
  paga con él, ya no debe nada y no se cobra en la puerta.
- «No se entregó» pide qué pasó: no estaba (otro día), no quiso recibirlo o no pagó. En los dos últimos
  vuelve a la tienda: «Vuelve a la tienda» y, cuando Caja recibe a quien lo llevaba, «De vuelta en la
  tienda» (`backSql`/`backOf` de `order-steps.ts`); queda sin día y no sale ni lo prepara gestorIA hasta que
  una persona lo pasa a otro día («Pasar a…» o «Cambiar» con su día) o lo anula, y no se marca otra
  vez. «Que Sofi le avise» deja su aviso fijo; su texto y el cargo que dejaría se ven antes de
  confirmar (`POST …/pedidos/:id/aviso` con `tipo: "no_entregado"`, `missedNotice`/`missedTripIn`).
- El viaje que no se entregó, si la regla dice que lo paga la clienta, es un cargo del pedido
  (`order_charge`, `apps/api/src/charges.ts`; dinero): uno por viaje, solo se agrega, solo en reparto
  propio y no en un cambio. El mismo viaje anotado otra vez ese día sin salir otra vez (`repite`) no
  deja otro. El saldo único lo suma (falta cobrar = total + cargos − pagado − por
  confirmar) y en un anulado no se cobra. No es venta: no va al total (el 1 %) y Reportes lo resta de
  lo vendido (`tripChargesCollectedIn`); Caja lo cuenta como dinero cobrado. Sofi no deja cargos
  (`0103`).
- «Perdonar el cargo» (dinero): quien confirma pagos (`pagos.confirmar`) deja de cobrar un cargo con su
  motivo escrito, siempre (`waiveCharge`, `…/charges/:chargeId/waive`). No se borra nada: el cargo
  queda y su anulación también (`order_charge_waiver`, una por cargo, con su `charge_waived` en la
  historia); el saldo único y Reportes dejan de sumarlo. Sofi no perdona ni lo perdonado se borra
  (`0105`).
- En pantalla, todo en el cajón común (`order/door.tsx`): «En la puerta» con lo que cobra, con
  cuánto paga y el vuelto, y «Anotar con cuánto paga»; «Era al recibir y pagó antes»; «No se entregó»
  con lo que pasó, lo que dijo y el viaje; los cargos en el saldo con «Perdonar el cargo». «Entregado»
  trae «Recibí» lleno con lo que dijo. El cierre en Caja es `ReceiveCashDrawer` (`cash.tsx`), la misma
  pieza que abre Despachos.
- El cierre del repartidor es la misma operación y cifra en Caja y Despachos (`cashToReceiveIn`,
  `receiveCash` de `cash.ts`): su efectivo, lo cobrado ese día con POS y con Yape o Plin, lo que le
  queda y lo que trae de vuelta; la diferencia, a su nombre con su motivo escrito. Recibirlo pasa lo que
  trajo a «De vuelta en la tienda», una vez. En Despachos, solo para quien ve Caja.

## Las reglas de dinero de los pagos (lienzo de pasarelas, tableros 14 a 16)

- Reglas fijas: un pago manual (captura, transferencia) solo lo confirma una persona; nada se
  entrega sin el total pagado; toda regla comercial es un ajuste de la tienda con su valor por
  defecto.
- Anular con lo pagado (`cancelPlanIn`, `…/cancel/preview` y `…/cancel`): lo pagado que queda, lo
  que la tienda se queda por su regla del adelanto (`keptOnCancelOf`: solo el adelanto de un pedido
  al recibir que volvió porque no lo quiso o no pagó; `store_on_delivery_policy.advance_on_failure`:
  `cover_trip` por defecto, cubrir el cargo del viaje y devolver el resto; `keep`; `refund_all`) y lo
  que falta devolver. Lo que se queda se fija al anular (`sale_order.kept_cents`). La persona dice si
  ya lo devolvió (con el medio, también la pasarela desde su panel: `order_refund`, que ahora acepta
  anulados) o después. El saldo único de un anulado dice que sobra lo confirmado menos lo devuelto,
  lo que está en curso y lo que se queda. Reportes resta lo devuelto.
- Lo que sobra (pago doble o de más, o lo de un anulado) es `refund_due` en «Te toca»
  (`refundsDueIn`, `payments.confirm`), salvo lo que se devuelve en su caso. Nunca pasa a saldo a
  favor sin que una persona lo decida.
- El adelanto: nada, el envío, la mitad o un porcentaje (`advance_percent`, 1 a 99, redondeado hacia
  arriba a la unidad: `advanceOf`). Por agencia no se marca «Enviado» sin `order_balance.paid`
  (`markShipped`, 409 `NOT_PAID`).
- La captura que espera 30 minutos (`PROOF_WAIT_MS`): gestorIA lo anota una vez por pago
  (`remindProofsIn`, `proof_waiting` con su clave), el aviso al celular va a quien confirma pagos y
  «Te toca» la destaca (`late`). Nunca se anula sola. La repetida (misma huella u operación) se
  confirma solo con `confirmRepeated`, después de decir en qué pedido se usó.
- La captura de la página del pedido (`page-payments.ts`): foto o PDF (`receiptTypeOf`, por sus
  primeros bytes), al mismo `order_payment` por confirmar que la de WhatsApp, por lo que paga ahora
  (`pageDueIn`: el adelanto o lo que falta). El PDF no se lee con el modelo. A la clienta solo se le
  dice si parece por menos (`pageProofsIn`), nunca lo leído ni la repetición. La ruta
  `POST /public/stores/:link/orders/:token/proofs` resuelve el enlace de la vitrina (`publicOrderRef`).
- La factura (`invoices.ts`): «Doy factura» (`store.issues_invoices`, Datos de la tienda › Impuestos)
  solo con RUC y en RER, MYPE Tributario o General; pasar a Nuevo RUS o sin RUC lo apaga en el mismo
  cambio. Sin pedirla es boleta. `order_invoice` guarda RUC (dígito de control, sin consultar a nadie),
  razón social, dirección fiscal y correo; lo vacío se conserva del pedido o de la última factura de
  esa clienta en esa tienda (nunca entre tiendas). La página la recibe tapada (`maskedInvoiceOf`).
  Pagado y sin emitir es «Falta facturar» en «Te toca» (`invoicesDueIn`, `sales.handle`); se emite
  subiendo el PDF (bucket de las clientas, `orderInvoiceKey`) o «Ya facturé, sin PDF». Sofi no
  escribe facturas y el repartidor no las ve (`0132`).

## Las clientas (entrega 4)

- La clienta es la persona (ADR 0223): una ficha (`customer`) por clienta, y cada pedido lleva la
  suya desde `createOrderIn` (`customerForOrderIn` de `apps/api/src/customers.ts`): la elegida al
  anotarlo, la de los pedidos anteriores del mismo chat o una nueva. Nunca se busca ni se une por
  el teléfono o el nombre: eso solo sugiere «¿Es la misma clienta?», que no frena ninguna venta.
  Los pedidos de «Probar a Sofi» y los de antes de Clientes no tienen ficha.
- Unir, separar y «son distintas» los decide una persona que atiende (`sales.handle`). Unir deja
  la ficha más nueva dentro de la más antigua (`merged_into`), sin mover ni borrar nada; «Separar»
  la deja sola, con las que se le unieron antes. Lo decidido va a `customer_event` y no se vuelve a
  preguntar. Un pedido no cambia de ficha. Sofi abre fichas, pero no las cambia ni anota
  decisiones (`0019_reglas_clientas.sql`).
- Lo que debe una clienta («Debe» en la lista y en la ficha) no se calcula en Clientes: es la suma
  del saldo de cada pedido (`order_balance`), en `summariesOf` de `customers.ts`.
- «Escribirle» lee cada teléfono en E.164 con lo común (`toE164` de `@shared/ui-patterns`): el
  que trae su código vale siempre; el anotado sin él, como del país de la tienda. Sin país, no se
  adivina.

## Sofi y Argos (B5)

- Sofi usa las operaciones de `orders.ts` (`quoteOrderIn`, `createOrderIn`, `addReceiptIn`,
  `createPaymentLinkWith`, `cancelOrderIn`); sus herramientas (`apps/api/src/sofi/tools.ts`)
  no repiten reglas de precio, stock ni estados. Solo ve y toca los pedidos de su conversación.
- Sofi y Argos entran con el rol de la aplicación y su remitente (`withAgent`, `agente:sofi`,
  `agente:argos`), nunca con el dueño de la base. La base les niega revisar pagos, mover stock,
  dar un pedido por pagado y tocar la configuración (`0007_reglas_sofi.sql`): toda tabla nueva
  que el agente no deba escribir suma su regla restrictiva. Solo el agente escribe como Sofi.
- Lo que escribe el cliente va siempre como mensaje del cliente, nunca en el mensaje de sistema.
  Nada sale sin `checkReply` (`review.ts`): importes, porcentajes y pagos. Si no pasa dos veces,
  sale el aviso fijo y la conversación pasa a una persona.
- Arma un pedido solo con una cotización que el cliente ya vio. Nunca confirma un pago.
- A Sofi se la configura eligiendo (ADR 0234): cada opción de `store_agent` (tono, trato, emojis,
  lo que ofrece, cuándo pasa el chat, el horario) tiene su frase fija en `sofi/options.ts`; nada
  que escriba la tienda va como instrucción. Lo que puede ofrecer lo frenan también cotizar y
  build_order. «Lo que sabe» llega por `read_knowledge` (las preguntas, como JSON en los datos);
  «Lo que aprendió» lo anota solo Sofi, en chats de verdad, y lo cierra solo una persona: nada se
  agrega solo. «Por qué» en la prueba sale solo de lo anotado en su respuesta (`whyOf`).
- Lo que no es de Sofi no se cambia en Sofi (lienzo «gestorIA · Sofi, solo lo suyo»): los mensajes
  de después de la venta son «Qué le encarga a Sofi» en Argos › Reglas (`PATCH …/sofi/tasks`,
  `saveSofiTasks`, `settings`). Agradecer y avisar lo que volvió son ajustes; recordar el pago e
  invitar a volver SON campañas («Carrito sin pagar»; «Recuperar en riesgo» y «Despertar a las
  dormidas») y su línea es el modo de la campaña: apagar pausa, encender pasa a «sale solo» solo lo
  pausado (lo que pide permiso lo sigue pidiendo).
- «Lo que sabe» muestra todo lo de cara a la clienta que Sofi lee, por de dónde sale
  (`GET …/sofi/sources`, `sofi/sources.ts`, con las mismas consultas que `load`): entregas, cobros en
  su orden y con el nombre que puso la tienda, política, horario, contacto, local, factura,
  catálogo, promociones vigentes y lo que mira de cada clienta (sin datos de nadie). Aquí solo se
  ve: cada grupo enlaza a su página. En naranja solo lo que falta para vender (entregas, medios de
  pago, horario, política guardada); no tener local no falta: Sofi dice que vende por internet y
  envía (`storeFacts`). Un dato nuevo que Sofi lea suma su línea aquí.
- «Probar a Sofi» es un botón arriba que abre un `DetailDrawer` (al lado si la columna está libre,
  encima si no, a pantalla completa en el teléfono; `?test=open` y `?setup=sofi` lo abren). Lo que
  se ve no usa palabras de un solo rubro: «talla» solo con la política de calzado o ropa.
- Las reglas fijas de Sofi (`SOFI_RULES`) no traen ejemplos de un solo país (moneda, medios de pago,
  documentos, lugares): lo de la tienda le llega en sus datos. Se presenta con el nombre público de
  Tu marca si existe.
- Guardar opciones de Sofi manda solo lo que cambió y la versión que se vio (`version`); sobre una
  versión vieja la API responde 409. Encender o pausar es su propia operación
  (`PATCH …/sofi/estado`, `setAgentEnabled`), que no cambia esa versión: guardar opciones nunca
  enciende ni pausa a Sofi.
- Ofrece una sola vez por conversación, del mismo margen y a cambio de pagar a una hora exacta
  (ADR 0224). Lo frena la herramienta, no solo el prompt (`bargainProblem` de
  `sofi/tools.ts`, en cotizar y build_order): nada se cede antes de que Sofi haya dicho el
  precio completo de lo que lleva, ni sin una duda de la clienta después de oírlo (`isObjection`;
  preguntar el precio no es una duda), y la primera oferta cede como mucho la mitad del margen
  sobre los mínimos. «Por qué» dice la duda que abrió la oferta o por qué no ofreció. Lo que sabe de la clienta para elegirla sale de su ficha, por cualquier chat
  (`conversationCustomerOrdersIn` de `customers.ts`), nunca del teléfono.
- Los pedidos de «Probar a Sofi» llevan `test`: no mueven stock, no crean un link real y no
  cuentan en Reportes ni en Argos. Ninguna pantalla dice que un mensaje se envió (no hay canal).
- «Probar como clienta» (ficha, ADR 0237) es esa misma conversación de prueba, nunca un panel
  aparte: el chat y la vitrina con el mismo carrito (el pedido de la conversación), la oferta con
  plazo y «Pagar ahora», que se simula (`payTestOrderIn`) y lo dice. Lo que la tienda le pide decir
  (que pagó, una respuesta) va como aviso de sistema (`StoreNotice`), nunca como mensaje de la
  clienta. Lo que llega con el mensaje de la clienta (`detail.desde`, `detail.carrito`) son datos.
- Sofi lee la ficha (`sofi/product-sheet.ts`): los datos del rubro, el estado con lo que dice en cada uno,
  las preguntas guardadas, los colores con su foto, el video y lo que puede ofrecer de ese
  producto. Lo que la ficha no dice no lo afirma: lo deja a la tienda. «Qué usó Sofi» sale de lo
  que leyó y está en lo que escribió (`usedIn`), no del modelo.
- Argos no decide con el modelo: Reportes y «Te toca» son cálculos fijos y los seguimientos son
  textos fijos, uno por motivo y pedido. El modelo solo lee lo que dijo la clienta (abajo, «El perfil
  de la clienta»). Solo Dueño y Administrador ven Reportes (`reports.view`).
- Un cambio en lo que Sofi lee o puede hacer (prompt, herramientas, modelo) se mide con
  `pnpm --filter @gestoria/api eval:sofi` (banco `apps/api/eval/sofi.json`), un solo juez para
  las dos versiones (`--juzgar=a.json,b.json`). Las pruebas usan un modelo controlado, nunca la red.

## WhatsApp conectado (lienzo «WhatsApp: lo que nos falta»)

- Se conecta con «Conectar con Facebook» (registro insertado, `connectWhatsAppWithFacebook`) en el
  modo que conserva la app WhatsApp Business del celular; pegar los datos (`connectWhatsApp`) queda
  solo para una tienda demo (`DEMO_STORE` y las de `store_demo_build`, con el número de prueba de
  Meta) y cuando el servidor no tiene `GESTORIA_META_CONFIG_ID`.
  gestorIA no escribe la ruta dentro de la app: «Meta te dice dónde tocar en tu app». No trae los
  chats de antes. El paso «Conecta tu WhatsApp» cuenta solo con «Conectar con Facebook» en el
  servidor (`configureChats`).
- «Se cayó» es `store_whatsapp.lost_at` con su motivo: lo anota el sistema por `account_update` o
  por una clave que Meta ya no acepta; volver a conectar lo limpia. Con el número caído no sale
  nada: queda esperando. Avisa al celular de quien tiene `settings` (`whatsapp` de
  `PUSH_KIND_INFO`) y la Bandeja lo dice a todo el equipo.
- El perfil y las frases para empezar son de cada tienda (`store_whatsapp_profile`; nulo: las
  sugeridas, vacío: ninguna) y se cambian en Integraciones › WhatsApp, no en Sofi. Si Meta no deja
  escribirlos, se dice y nada falla.
- Los cuatro avisos del pedido (`whatsapp-notices.ts`) llevan el mismo texto sugerido en todas las
  tiendas, sin palabras de un país, y salen solo pasadas las 24 horas, con el botón a la página del
  pedido. La tienda ajusta las palabras (otro mensaje aprobado, `_t<versión>`; mientras, sale el
  sugerido) o apaga uno (`store_whatsapp_notice`). Nunca llevan una oferta.
- Lo que solo existe en WhatsApp va en `detail.whatsapp` del mensaje (`whatsapp-chat.ts`), nunca
  como texto para el modelo: el carrusel de Sofi (`show_products`, hasta 6 tarjetas con el precio
  de la tienda, sin agotados ni sin foto, botón «Lo quiero»), las opciones (`offer_choices`) y
  pedir la ubicación (`ask_location`). La página del pedido en un texto sale como «Ver mi pedido».
  En Instagram, Messenger, la web y la prueba esas herramientas responden que no existen.
- «Lo quiero» llega con el producto (`wantedProductId`) y `add_to_cart` lo pone en el carrito de
  la conversación (el de la vitrina); el carrito de WhatsApp (`order`) pasa ahí con el precio de
  hoy, por su código (`sku`). Ninguno separa stock: se separa al pedir.
- En la Bandeja, debajo del carrito de WhatsApp sin pedido va «Anotar este carrito» (el formulario de
  la ficha con sus líneas, `inbox-cart.tsx`); el pedido que sale lleva el mensaje en su historia
  (`created`, `cartMessageId`) y de ahí sale «anotado de este carrito» (`cartOrdersOf`), nunca del
  texto. La ubicación que entra la pone el sistema en el pedido que no salió (`locationOnOrderIn`)
  y el mensaje guarda en cuál (`detail.orders`): la Bandeja solo lo dice, sin botón. La que llegó
  antes del pedido se usa al anotarlo (`earlierLocationIn`, en `createOrderIn`): solo con reparto
  propio, sin punto en la dirección, de la última semana y posterior al último pedido vivo del chat;
  queda en la historia (`created`, `locationMessageId`).
- Al confirmar un pago se muestra a nombre de quién está el medio de la tienda (`holder`), nunca lo
  que el modelo leyó de la captura (`receipt-check.ts`).
- «Escribiendo…» y leído salen solo si Sofi va a responder ese chat (`typingIn`).

## El perfil de la clienta (ADR 0240)

- Argos perfila solo (`apps/api/src/sofi/profiling.ts`, en su vuelta) y la ficha lo muestra
  (`customerProfileIn` de `apps/api/src/customer-profile.ts`, sobre la familia de fichas unidas). Cada dato es
  una fila de `customer_fact` con su fuente, su cita y su hora: nada se edita. El de hoy es el último
  de la tienda o, si no hay, el último. Lo que corrige una persona («Corregir», `sales.handle`)
  queda «Lo puso la tienda» y Argos no lo vuelve a escribir; la base también se lo niega (`0051`).
- Argos usa el modelo (el de Sofi) SOLO para leer lo que ella escribió y la dirección de su última
  entrega: lo de ella va como mensaje del usuario y cada dato trae su cita, que el código comprueba
  tal cual en el mensaje o la dirección, con la medida del catálogo y una fecha que existe; lo demás
  se descarta. Lee cada mensaje una vez (`argos_reading`), nunca a media conversación ni «Probar a
  Sofi». Las cifras (la medida de sus compras, su canal) y toda decisión siguen siendo cuentas fijas.
  Lo que cuesta leer queda en el registro de la vuelta: no se cobra.
- Su grupo (nueva, frecuente, VIP, en riesgo, dormida, perdida, sin compras) y sus cifras son
  cuentas fijas sobre sus compras (`computedOf` de `apps/api/src/customer-metrics.ts`), nunca del
  modelo. `customer_profile` lo escribe solo el dueño de la base, cada noche pasadas las 03:00 de la
  tienda (`runNightlyProfiles`); lo que cambió después se calcula en el momento con la misma cuenta.
  Un grupo guardado (`customer_group`) son filtros, nunca clientas.
- El permiso para escribirle (`customer_consent`) lo anota solo Sofi, del último mensaje de ella y con
  sus palabras. Nadie del equipo dice por ella que sí.
- Argos y Sofi anotan en la ficha propia del pedido del chat (`conversationFichasIn`), no en la que se
  ve: «Separar» se lleva lo suyo. Un chat con pedidos de familias distintas puede no ser de ella: no
  se le anota nada de lo que dice y su permiso queda sin ficha, que no cuenta para nadie.

## Argos hace el marketing solo (ADR 0240)

- El plan de cada día es una función pura (`planCampaigns` de `apps/api/src/sofi/campaigns.ts`), con
  cuentas fijas y sin modelo: nueve campañas en el orden de `ARGOS_ACTIONS`; si una clienta entra en
  dos, gana la primera. Su banco son las pruebas de `campaigns.test.ts` («elegir bien la campaña»).
- Argos le ENCARGA cada campaña a Sofi (`argos_brief`): para quién, por qué (el motivo con su
  dato), qué ofrecer (del precio de hoy y nunca bajo el mínimo de `pricing.ts`), el plazo y lo que no
  debe hacer. El primer mensaje es el texto fijo de la campaña, como de Sofi; ningún texto para ella
  nombra a Argos. Lo escribe solo Argos; una persona solo decide (el sí o quitarla), a su nombre
  (`0055`), y la base no le deja cambiar nada más del encargo (disparador de `0058`). Las reglas de
  Argos las pone una persona.
- La vuelta y una persona pueden tocar el mismo encargo a la vez: todo cambio de estado lleva
  `where state = <el que leyó>` (la vuelta, `argos-view.ts`) y, si cambió, gana lo que dejó la
  persona. Sofi no mejora la oferta: en `quote` y `build_order`, el producto del encargo no baja de
  su `floorCents`, además del mínimo de la tienda.
- Tope por clienta en todo Argos (1 por semana y 4 al mes de entrada), el horario de la tienda. Nunca a quien no aceptó o pidió la baja (`lastConsentIn`), a quien solo
  escribió por Instagram o Messenger, a las perdidas, a quien espera a una persona ni a quien tiene un
  pedido en camino. El mismo producto o la misma promoción no se le ofrece en otra campaña dentro de
  14 días. El carrito es un aviso de su pedido, no una promoción: no pide el permiso de promociones
  (sí respeta su baja, el chat con Sofi y el reclamo), no cuenta en el tope.
- Sus conversaciones son las enlazadas a su ficha por un pedido, por su permiso (`customer_consent`)
  o por un dato (`customer_fact.message_id`), si todo lo enlazado es de su familia. LÍMITE: un chat
  suyo sin pedido, permiso ni dato no se le une (nunca por el teléfono, ADR 0223); un reclamo abierto
  ahí no se ve y no la frena.
- Sin canal, el primer mensaje queda escrito sin enviarse (`sin_enviar`, plantilla pasadas 24 horas)
  y el encargo «escrito» y «en cola». Al enviar de verdad, la Bandeja revisa de nuevo las 24 horas
  desde el último mensaje de la clienta para decidir si necesita plantilla.
- gestorIA no muestra, calcula ni presupuesta el cobro de Meta por mensaje. Las campañas siguen
  las reglas de la tienda y el modo de cada campaña (ADR 0240).
- Un encargo escrito se cierra cuando vence, cuando ella pide la baja o cuando paga un pedido en esa
  conversación después del mensaje (y desde ese pago ya no le manda a Sofi). Con Sofi apagada, lo
  planeado o esperando pasa a «descartado» con su motivo (`end_reason`): la vuelta recorre también
  esas tiendas.
- La venta de una campaña es un pedido de esa clienta pagado (saldo único) dentro de los 7 días del
  mensaje: es solo para medir. El 1 % de gestorIA no depende de dónde vino el pedido; ningún texto
  dice que algo «cuenta» para él.
- El carrito reemplaza al recordatorio de pago, recuperar y despertar al «invitar a volver», y «Lo
  que combina» al «¿Te llegó bien?» del pedido que tiene algo que combine. La pantalla de Argos es
  `reports.view`; Ventas ve las campañas de cada clienta en su ficha.

## El acuerdo con la administración (B7)

- gestorIA le habla a la administración solo con `@shared/contract` (ADR 0211 y 0212), firmado
  con `GESTORIA_CONTRACT_SECRET`, en la misma entrada de la cuenta. Sin secreto no envía ni pregunta.
- Todo aviso va por `apps/api/src/contract.ts` a `contract_outbox`, en la misma transacción que lo
  que lo causó; nunca se envía directo. Su id es su clave y no cambia al reintentar. Un cambio de
  nombre, país o Dueño de la tienda llama a `noteStoreAccount`; todo cambio del equipo (alta,
  baja, rol) o del nombre, también a `noteStoreTeam` (ADR 0217): el equipo entero, que la cuenta
  usa para el selector de las clínicas y para no cerrar la cuenta del único Dueño.
- Lo que usó Sofi se cuenta con `countConversation`: una vez por conversación cada 24 horas, y sube
  a «pedido» si tomó uno. Lo de prueba nunca se cuenta. Solo el agente anota uso de conversaciones
  (`0009_reglas_acuerdo.sql`); una persona, solo el de una mirada suya de la IA de fotos (`0042`).
- La app nunca se detiene por la administración: se usa lo último guardado en `contract_state`;
  sin nada, se deja trabajar. Solo Sofi se detiene (`agentStopOf`), y solo en lo que se cobra; la
  conversación que no atiende (en pausa o apagada) pasa a «Espera a una persona» con su motivo.
- «Plan y pagos» es del Dueño (`plan`). Los textos los escribe gestorIA; la administración manda datos.
  Arriba, lo que se debe («Por pagar» con la cifra del cobro y su vencimiento); después el plan, el
  saldo usado y lo que pasó del saldo y el tope, tal como lo manda la administración (`budget`). El
  precio del plan no es «pagas X al mes»: esa cifra la manda la administración o no se dice.
  gestorIA no suma, no calcula impuestos ni precios; el total de cada cobro es el suyo. «Subir
  comprobante» se nombra solo donde está el botón (`receiptHere`). Los movimientos por venta llegan cuando el
  acuerdo los mande (tablero 18): hasta entonces, un `EmptyState` que dice qué se verá, sin filas
  inventadas. El 1 % sale del total, con el envío, de cada venta completada (pagada y
  entregada, o despachada por agencia con su número), venga de donde venga; lo devuelto se
  descuenta. Ningún texto dice que algo cuenta para el 1 % por su origen: el origen es para medir. Se pregunta desde la Ayuda de la cabecera, escribiendo a soporte, no con un
  formulario en la página; «Pedir otro tope» abre la Ayuda con ese mensaje ya escrito
  (`openSupportRequest` de `@shared/ui-patterns`), que la persona completa y envía.
  El comprobante de un cargo sale en su aviso (`pago.comprobante`), mirado por su contenido.
- Lo enviado se borra de la bandeja a la semana (`purgeOutbox`), menos el último `cuenta.abierta`.
- Lo que pide la administración (ADR 0214) llega a `/acuerdo/pedidos` y se aplica en
  `apps/api/src/contract-orders.ts`, una vez por su clave (`contract_request_receipt`), con las
  reglas de la tienda: nunca sin Dueño. Responde «hecho» o «falló» con su motivo.
- Soporte de gestorIA entra solo con el sí del Dueño o un Administrador (`support.ts`), con su
  cuenta, solo a mirar (`support` en `permissions.ts`) y hasta que vence o lo sacan. No es del equipo:
  `inStore` lo reconoce por su entrada vigente. Un permiso nuevo de solo lectura se le suma solo
  si leer con él no escribe nada.
- Soporte mira solo desde la administración (ADR 0219): su lugar exige la entrada vigente y la
  marca `staffVerified` del token (la sesión pasó el código del personal), en `/api/me` y en
  `seatIn` a la vez. A quien tuvo una entrada, el servidor le dice cómo está la suya
  (`supportStateOf`); a cualquier otra persona, 404. «Salir» termina solo la entrada, nunca la
  sesión. Ventas ve solo quién mira y hasta cuándo; soporte no ve la lista de soporte.

## La Ayuda (entrega 7 del lienzo «gestorIA como odentIA»; ADR 0227)

- Es la misma de las clínicas: el botón «Ayuda» de la cabecera abre el panel común (`HelpButton`
  de `@shared/ui-patterns`, en `apps/app/src/help.tsx`) con Ariadna; en el teléfono, o si la
  fila no cabe, va en el menú ⋯. No hay página `/ayuda`, ni «Ayuda» en el menú, ni otro botón para
  escribir a soporte. Abierta en una ventana ancha va en la columna lateral (`SideDockProvider` del
  armazón) y le quita ancho a la página: una tabla mira su propio ancho (`@container`, como
  Pedidos), no el de la ventana, y pasa a tarjetas si no cabe.
- La guía es `apps/api/src/help.ts`, la única fuente: una pregunta por tarea, solo de lo que
  gestorIA hace hoy, y cada pantalla de `HELP_SCREENS` con su `purpose` y sus `terms` para
  Ariadna. Un cambio de pantalla, botón o permiso cambia su respuesta en el mismo cambio, y una
  pantalla nueva suma su pregunta. Quién puede sale de `needs` con `permissions.ts`, nunca del texto;
  lo que va entre «» existe en la pantalla (lo prueban `apps/api/src/help.test.ts`, si cambia la
  guía, y `apps/app/src/lib/help-guide.test.ts`, si cambia la pantalla).
- El servidor responde al panel en `/api/stores/:id/help` (`screen`, `ask`, `ask/:id/feedback`,
  `ask/:id/none`, `requests` y `casos`). Cada pregunta lleva la guía entera, firmada, a Ariadna en
  la administración (`CONTRACT_PATHS.help`, `askAriadna`), sin nada de la tienda ni de la persona;
  vuelve en ids de la guía y aquí se hace texto para el rol (`helpReplyOf`): la pantalla solo si
  el rol la abre y, si no puede hacerlo, a quién pedírselo. Sin el acuerdo o si la administración
  no responde, solo se responde una pregunta que es exactamente de la guía; lo demás, «Ahora no
  puedo buscar bien en la guía.». Lo que dice la persona de una respuesta va a
  `CONTRACT_PATHS.helpFeedback`; si no llega, se dice (502/503).
- Escribir a soporte desde la Ayuda es de todo el equipo (`help.request`; soporte no), con la
  pantalla y el rol: sale por `soporte.pedido` a la Bandeja de la administración. «Tus casos con
  soporte», dentro del panel, muestra a cada persona solo lo suyo y sus respuestas (`helpCases`,
  ADR 0221); «Plan y pagos» del Dueño, las de toda la tienda, y lo del cobro sigue siendo solo de
  `plan`. La administración no dice qué respuestas se leyeron: el botón no lleva número.

## Los avisos al celular (entrega 5 del lienzo «gestorIA como odentIA»; ADR 0229)

- gestorIA se instala desde el navegador (`public/manifest.webmanifest`, íconos en `public/pwa/`)
  y avisa por push web con la app cerrada. Lo del navegador es lo común (`device-push` de
  `@shared/ui-patterns`); el service worker (`public/sw.js`) no tiene `fetch`: no guarda datos.
- El celular es de la persona (`push_device`): se activa una vez y le llega lo de todas sus
  tiendas. Lo que elige es por tienda y vale en todos sus celulares (`push_choice`).
- Qué le llega a cada rol sale de `permissions.ts` (`PUSH_KIND_INFO` de `apps/api/src/notices.ts`),
  mirado al enviar. Un tipo nuevo suma su fuente y su permiso ahí, y su respuesta en la Ayuda.
- No es otra bandeja: avisa lo nuevo de los pedidos (`order_event`, cursor por persona y tienda) y
  de los chats que esperan, y abre la pantalla que lo resuelve. Se anota antes de enviar y nunca
  se reintenta. Lo de la misma persona y lo de «Probar a Sofi» no avisan. Lo que Sofi no supo
  es su tipo (`preguntas`, con `questions_seen` como cursor), para quien atiende.
- La tarjeta para instalar y activar (`InstallCard`) va en la pantalla de entrada de la tienda:
  Inicio (`home.tsx`). En Avisos al celular, cada persona elige los suyos; soporte no.

## La conversación privada en la vitrina (`apps/api/src/storefront-chat.ts`)

- Son dos enlaces. El del pedido (`/order/<clave>`) se comparte: muestra el pedido tapado y deja
  pagar, y nunca lleva ni devuelve el personal. El personal (`/chat#<clave>`) lo emite solo Sofi, con
  `payment_link`, para un pedido de verdad de su conversación de WhatsApp (la base lo vuelve a
  mirar): vale 24 horas y una vez. Nada se reconoce por teléfono ni por el número del pedido.
- Se canjea solo con el toque de la clienta (POST): la clave va tras «#», así abrirlo o
  previsualizarlo no lo gasta. Queda en una cookie `__Host-`, `httpOnly` y `Secure`, por 7 días; la
  base guarda solo las huellas y la aplicación solo puede emitir.
- La página `/chat` (privada, sin caché) muestra lo que escribió la clienta y lo que de verdad le
  llegó, nunca lo «sin enviar» ni el detalle de Sofi (`publicMessages`). Con la sesión se escribe en
  esa misma conversación; sin ella, en el chat web del carrito.

## Conversar con Sofi desde la vitrina (`apps/api/src/storefront-messages.ts`)

- Es la tubería de siempre (`answer`). Sin cuenta, la clave del carrito abre una conversación `web`
  aislada: no se une a otra por teléfono ni por número de pedido, no la leen `search_history` ni
  Argos, y un carrito de un chat de otro canal no la abre.
- Lo respondido en la web queda `delivery = 'web'`: el envío toma solo `unsent`. Lo escrito en la web
  (`canal:web`) no toca `last_customer_at`. Si hay algo de WhatsApp sin responder, la respuesta sale
  por WhatsApp (`answersOnWeb`).
- Cada envío lleva el id del navegador (repetirlo no duplica y vuelve a pedir la respuesta que
  faltó), con tope por minuto, por tienda y 60 al día por conversación. Se entrega solo texto: sin
  fotos, avisos de stock ni permisos de promociones; el equipo no responde un chat web.
- «Seguir por WhatsApp» lleva un código al azar del carrito (24 horas, una vez, solo su huella). Al
  llegar por WhatsApp pasa lo elegido como dato de ese mensaje; no une las conversaciones ni le
  muestra a la web nada de WhatsApp.

## La web pública (B8)

- `gestoria24.com` es `apps/web`: Astro armado una vez al publicar, solo archivos en el Worker
  `gestoria-sitio`, aparte de la app (`gestoria-web`) y de las webs de las clínicas. No usa nada
  de `clinics/apps/web` de las clínicas (lo vigila `src/lib/boundaries.test.ts`).
- Existen siempre `/terminos`, `/privacidad` y `/contacto`: los enlazan los correos de la cuenta.
  El armado lo comprueba (`scripts/check-build.mjs`) y no se publica sin ellas.
- Solo dice lo que gestorIA hace; lo que todavía no existe va como «pronto» y nunca se muestra como
  pantalla. El precio es el que definió el usuario: USD 19 al mes, que vuelven como saldo, más el
  1 % del total (con el envío) de cada venta completada: pagada y entregada, o despachada por
  agencia, venga de donde venga; lo devuelto se descuenta. Términos y
  Privacidad llevan «[Por completar]» en lo que falta y, mientras tengan marcas, `noindex` y fuera
  del mapa del sitio; los datos de la empresa son los de odentia32.com/privacidad.
- El botón principal es el WhatsApp de ventas (`vars.SALES_WHATSAPP`) mientras los chats esperan a
  Meta; `TIENDAS_ABIERTAS` en `src/lib/site.ts` lo pasa a «Crea tu tienda» cuando el usuario lo
  decida. «Entrar» lleva al ingreso de la app.
- «Producto» separa los agentes (Sofi y Argos, que trabajan solos) de las funciones (lo que la
  tienda usa en la app), en la cabecera y en el pie (`SITE_MAP.agentes` y `SITE_MAP.funciones`).
  Las páginas de los agentes usan las escenas del Inicio (`src/components/scenes/`) y las suyas
  (`src/scripts/agents.ts`, `src/styles/agents.css`).
- Las páginas del plan están en `SITE_MAP` de `src/lib/site.ts`: mientras una no existe,
  la cabecera y el pie llevan a su parte del Inicio o no la muestran; al armarla pasa a `lista`.
- El diseño es propio (web v5, versión clara del lienzo): `src/styles/base.css` (blanco, grises
  neutros, naranja vivo #FE4F02 en superficies y #CF3C00 en botones y textos chicos; Geist fina con
  la palabra clave en Instrument Serif cursiva), `home.css` y `pages.css`. La cabecera es transparente sobre el héroe y blanca con desenfoque al bajar. Las
  pantallas de la app son capturas reales de la tienda de ejemplo (`src/assets/screens/`), enteras
  y con `astro:assets`; nunca dibujadas ni recortadas. El chat del héroe va en código: es lo que ve
  la clienta, no la app.
- Sofi es el objeto vivo de la web: un globo de chat de vidrio naranja con un shader propio
  (`src/scripts/sofi-shader.ts`, el mismo de la moto del seguimiento: no se copia; la web lo mueve
  en `src/scripts/sofi.ts`, con three.js cargado aparte), en un solo lienzo fijo que viaja a cada
  `[data-sofi]` (su valor es el humor): flota, da saltitos, mueve la colita al hablar y da una vuelta
  al festejar. El chat del héroe se puede tocar y dice que sus respuestas son de muestra. El mar de
  puntos de los rubros es WebGL puro (`src/scripts/dots.ts`). El movimiento del Inicio es GSAP con ScrollTrigger y Lenis
  (`src/scripts/home.ts`): sin JavaScript o con «reducir movimiento», la página está completa y
  quieta (lo que se esconde para entrar depende de la clase `mueve`).
- El logo es el de la marca común guardado como archivo (`src/assets/`, lo vigila `brand.test.tsx`).

## Las piezas comunes

- gestorIA no repite lo de `@shared/ui-patterns`: todo formulario es `useAppForm` con sus campos
  (`field.TextField`, `field.SelectField`, `field.Control`, `RadioChips`) dentro de `FormDrawer` o
  `FormPanel`, en la columna lateral del armazón (`SideDockProvider`/`SideDockSlot` en `Shell`), con
  el aviso de borrador común (`useDraftSaved`, `UnsavedDialog`); detalles con `DetailDrawer`; estados
  con `EmptyState`, `ErrorState`, `LoadingState`; fechas con los controles de `dates/`. Lo único
  propio es lo que lo común no tiene (`fields.tsx`: el monto con la moneda de la tienda). Una pieza
  que falta se suma a `shared/` en su propio cambio, no se copia aquí. Lo vigila
  `apps/app/src/lib/no-duplicates.test.ts`: falla si vuelve un `Sheet` propio de formulario o una de
  las piezas que se quitaron (`FormSheet`, `useDirty`, `SELECT_CLASSES`, `FormAlert`, `ErrorBlock`…).

## Compatibilidad del navegador

- Antes de usar una capacidad opcional, comprueba que esté disponible y maneja el fallo al usarla. Si no hay respaldo, muestra el aviso en la tarea afectada y conserva la lista, el borrador o la foto para que la persona pueda seguir.
- La app se arma para Chrome 111, Safari 16.4 y Firefox 114. Una API que llegó después (también si
  la usa `shared/` o una biblioteca) se pone en `apps/app/src/lib/compat.ts`, solo si falta (la
  importa primero la entrada del navegador, `src/client.tsx`); ahí
  está también el almacenamiento en memoria para cuando el navegador lo bloquea.
- El video (`lib/media.ts`) se vuelve a codificar con WebCodecs; donde no se puede, el H.264 Main o
  Baseline sin cuadros B se copia sin codificar. El sonido AAC se copia siempre; si no hay cómo
  prepararlo, se sube y se dice que quedó sin sonido.
- Sofi en 3D y su moto piden WebGL 2 con aceleración; sin ella queda la Sofi de CSS y el
  seguimiento sin moto.

## Trabajo

- La mesa y la QA llevan las voces de gestorIA según el riesgo: novato, comercial (la experta en
  vender) y desarrollo siempre; el auditor si hay dinero o stock; diseño UX si cambia una pantalla;
  nunca clínica (`.claude/skills/odentia-qa/references/mesa.md`, «Quién entra»).
  Su recorrido base: subir un producto con tallas y stock, venderlo en «Probar a Sofi», anotar un
  pedido, cobrarlo con captura y entregarlo.
- La tienda de ejemplo es Calzados Rosa (`apps/api/src/seed.ts`, `seed:dev`), con Tortas Carmen
  para los primeros pasos de una tienda que empieza: cada entrega le suma lo suyo. Nunca se importa
  en pruebas ni corre en producción.
- Las demos de producción las pide la administración por el acuerdo (`demo.build`, `demo.delete`;
  ADR 0254) y las arma `apps/api/src/demo-store/`: una receta por tipo de tienda (zapatería, ropa,
  belleza) y un solo armado, con las operaciones de siempre. Un tipo nuevo es una receta nueva; sus
  fotos van en `seed-photos/` con su licencia en `CREDITS.txt`. Solo se borra una tienda con su
  `demo_kind` y su armado; nada de una demo sale a una persona real (teléfonos de ficción, sin
  canales ni pasarela).
- Local: `gestoria/infra/dev/.env` (desde `.env.example`), `pnpm --filter @gestoria/db migrate`,
  `pnpm --filter @gestoria/api local` y `pnpm --filter @gestoria/app local` (la web pública:
  `pnpm --filter @gestoria/web local`; la app del repartidor se arma como dice su README). La
  entrada necesita la API de las clínicas con `GESTORIA_DOMAIN`. No corren con el `pnpm dev` de la
  raíz.
- Pruebas: `pnpm --filter @gestoria/db test` y `pnpm --filter @gestoria/api test` (PostgreSQL con
  testcontainers, imagen `postgres:18.6-bookworm`).

## Ubicación de Reparto
La app es nativa: entra con correo y contraseña, comparte la ubicación y guarda su cola en el celular.
Cada tienda puede leer únicamente el último punto tomado mientras el repartidor llevaba pedidos suyos. El enlace de la clienta devuelve el primer nombre y la cercanía. El token de viaje autoriza exclusivamente el envío del punto.
