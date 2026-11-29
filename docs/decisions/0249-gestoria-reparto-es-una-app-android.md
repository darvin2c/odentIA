# 0249 · gestorIA Reparto es una app de Android; la web solo descarga y sigue la entrega

Fecha: 2026-11-29 · Estado: aceptada · Decisión del dueño (sustituye en parte a
[0247](0247-gestoria-reparto-la-app-del-repartidor.md))

## Problema

ADR 0247 dio al repartidor una web instalable en su propio dominio. El dueño decidió que el
repartidor tenga su app nativa y la tienda la suya, sin una web del repartidor. Quedan por resolver
dónde se descarga la app, cómo se suma un repartidor sin enlaces a esa web y qué ve la clienta.

## Decisión y motivo

- **Una app nativa de Android** (`gestoria/apps/reparto-android`, React Native con Expo), sin
  WebView ni pantallas web. La ubicación con la pantalla apagada, la cámara, los avisos y la cola
  sin señal son del celular. No existe `reparto.gestoria24.com`, y nada del sistema apunta ahí.
- **La misma cuenta, la misma API, la misma base y el modo repartidor** de ADR 0247 siguen
  vigentes, como la operación única de `orders.ts`.
- **Descarga**: `gestoria24.com/android`, en la web de gestorIA, pública y sin cuenta. Ofrece el
  archivo solo cuando el dueño publicó el APK firmado y su manifiesto en el bucket privado; el CI
  no publica ningún APK.
- **Sumar a un repartidor, presencial**: el repartidor muestra «Mi QR» y quien administra el equipo
  lo escanea, o escribe su código corto, ve nombre y foto y toca «Agregar», sin un segundo paso de
  aceptar. El código lo genera y comprueba el servidor, no lleva datos personales, vence en pocos
  minutos, sirve una vez y tiene intentos limitados. El repartidor recibe «Te agregó <tienda>» y
  puede salir; la tienda puede quitarlo y deja de verlo al instante. No hay invitaciones por
  correo, enlace ni WhatsApp.
- **Seguimiento de la clienta**: web, `gestoria24.com/delivery#<clave>`, con el logo y el color de
  la tienda, el primer nombre de quien reparte y si está cerca, sin mapa. La clave es de una salida
  y va después de `#`; el servidor nunca entrega el punto. La pieza
  (`apps/web/src/scripts/delivery-tracking.ts`) se monta en cualquier elemento: el link del pedido
  la sumará sin otra versión.
- Las dos rutas que usa la web (`/api/courier/app-version` y `/api/courier/delivery-status`) no
  piden cuenta ni cookies y responden a cualquier origen; la segunda solo con la clave y con tope
  por IP.

## Alternativas descartadas

- **WebView o web instalable**: depende de una web del repartidor y comparte mal en segundo plano.
- **Web para iPhone**: mantiene una segunda app del repartidor; iPhone queda sin app por ahora.
- **Seguimiento en la app de la tienda o en un dominio del repartidor**: mezcla la sesión del
  equipo con lo de la clienta, o conserva el dominio que se retira.
- **Google Play desde el inicio**: pide cuenta de organización y declaraciones de ubicación. Lo
  que falta está en el README de la app.

## Consecuencias

- Quien reparte con iPhone no tiene app.
- El APK se actualiza desde la app, fuera de la tienda; la versión de Play no se actualiza sola.
- La web y el servidor se publican juntos: los avisos nuevos enlazan a `/delivery`.
- El seguimiento termina con la entrega: después, el enlace ya no dice de qué tienda era.

## Referencias

`gestoria/apps/reparto-android/`, `gestoria/apps/web/src/pages/android.astro` y `delivery.astro`,
`gestoria/apps/api/src/android-release.ts` y `delivery-status.ts`.
