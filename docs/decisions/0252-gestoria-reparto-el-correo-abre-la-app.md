# 0252 · El correo de la cuenta pedido desde Reparto abre la app

Fecha: 2026-11-29 · Estado: aceptada · Decisión del dueño (completa
[0249](0249-gestoria-reparto-es-una-app-android.md))

## Problema

El repartidor confirmaba su correo o recuperaba el acceso copiando el enlace del correo y pegándolo
en la app. Si lo tocaba, el navegador lo abría contra el servidor y el de contraseña, que sirve una
sola vez, quedaba gastado.

## Decisión y motivo

- La app pide el correo con el encabezado `x-courier-app: 1` al registrarse
  (`/sign-up/email`), al reenviar la confirmación (`/send-verification-email`) y al pedir el enlace
  de acceso (`/access-link/request`).
- Solo la instancia de la cuenta de gestorIA, y solo con ese encabezado, manda
  `https://<su dominio>/courier/email#verify=<token>` o `#password=<token>`. El dominio sale de la
  configuración de la instancia. Los demás correos, también el cambio de correo, no cambian.
- El enlace es un App Link de Android (`/.well-known/assetlinks.json`): el celular abre la app, que
  canjea el token en las rutas de siempre (`/verify-email` y `/access-link/verify`).
- La página de la web no llama a ningún servidor, así que no gasta el enlace; el token va tras `#`,
  sin `referrer` y con una política que le impide conectarse. En Android ofrece «Abrir la app»; en
  computadora o iPhone dice dónde abrirlo.

El encabezado lo puede poner cualquiera: solo cambia a qué página de gestorIA lleva el correo que
recibe el dueño del buzón, nunca el destinatario, el dominio ni lo que permite el token.

## Alternativas descartadas

- **Esquema propio (`gestoria://`)**: otra app puede registrarlo y los correos no siempre lo enlazan.
- **Un código para escribir**: otro mecanismo de la cuenta, con sus intentos y su vencimiento.
- **Cambiar todos los correos de gestorIA**: quien administra la tienda entra en el navegador.

## Consecuencias

- La huella de la firma del APK queda fija en `assetlinks.json`: con otra llave (también la de Google
  Play) hay que sumar su huella antes de publicar, o el correo deja de abrir la app.
- La web, el servidor de la cuenta y la app se publican en ese orden: un correo nuevo necesita la
  página, y la app, el correo.

## Referencias

`packages/auth/src/courier-mail.ts`, `gestoria/apps/web/src/pages/courier/email.astro`,
`gestoria/apps/web/src/lib/courier-email.ts`.
