# Revisión de la app gestorIA ante Meta (WhatsApp)

Lo que se envía para que «Conectar con Facebook» de WhatsApp sirva a cualquier tienda, no solo a
las cuentas con rol en la app (`1470990151803975`). Meta revisa en inglés: los textos van en
inglés, listos para pegar. Messenger e Instagram van en una solicitud aparte, cuando Instagram
funcione (los permisos de esa segunda están al final).

## Antes de enviar

- Configuración › Básica (hecho el 6 dic): ícono 1024, privacidad
  `https://gestoria24.com/privacidad`, términos `https://gestoria24.com/terminos`, borrado de
  datos (instrucciones en la página de privacidad), categoría «Negocios y páginas», dominio
  `gestoria24.com`. Negocio verificado.
- Avisos: `https://api.gestoria24.com/webhooks/whatsapp`, verificados, campo `messages` suscrito.
- Configuración de «Conectar con Facebook» (registro insertado, token de 60 días que el servidor
  renueva): `GESTORIA_META_CONFIG_ID` en OpenShip. SDK de JavaScript permitido en
  `https://app.gestoria24.com/`.
- Cada permiso necesita al menos una llamada a la API en los últimos 30 días (columna «Llamadas a
  la API» de Permisos y funciones). Se hacen con el número de prueba desde el explorador de la API.
- Una cuenta de prueba para el revisor: una tienda en gestorIA con su correo y contraseña. El
  revisor necesita rol de «Evaluador» en la app mientras dure la revisión.

## Qué pedir (solicitud 1)

| Permiso | Para qué |
| --- | --- |
| `whatsapp_business_management` | Conectar la cuenta de WhatsApp Business de la tienda y suscribir sus avisos |
| `whatsapp_business_messaging` | Recibir y responder los mensajes, y enviar los avisos del pedido |

No se piden `business_management`, `email`, `ads_management` ni los de marketing: gestorIA no los
usa. Si Meta exige `business_management` para el registro insertado, se agrega con su propio texto.

## Texto común

> gestorIA is a sales and order-management app for small online stores in Latin America. Each
> store connects its own WhatsApp Business number with Embedded Signup so that the messages its
> customers send arrive in the store's shared inbox inside gestorIA, where the store's team (or
> the store's AI assistant, under the team's control) replies, and so the store can send order
> updates (confirmation, payment link, dispatch, delivery). We only access the WhatsApp Business
> account and phone number the store selects in Meta's window, only to receive and answer its
> messages. We do not use the data for advertising and do not sell or share it. Tokens are stored
> encrypted. The store can disconnect at any time from Settings › Integrations › WhatsApp.

## Por permiso

- **whatsapp_business_management:** «During Embedded Signup the store selects or creates its
  WhatsApp Business account and phone number. We use this permission to read that account and
  number (display number, verified name, quality), subscribe our app to the account's webhooks
  and register the number, so the store's messages reach its inbox in gestorIA.»
- **whatsapp_business_messaging:** «We receive the messages sent to the store's WhatsApp number
  and send the replies written by the store's team from gestorIA's inbox, within the customer
  service window. Outside the window we only send the store's approved order-update templates
  (for example, "your order was dispatched") to customers who placed an order.»

## Pasos para el revisor

1. Go to `https://app.gestoria24.com` and sign in with the test account provided.
2. Open Settings › Integrations › WhatsApp, choose «Un número nuevo» (a new number) and click
   «Conectar con Facebook» (Connect with Facebook). Complete Meta's window with a phone number
   you control.
3. You return to gestorIA with the number connected. Send a WhatsApp message to that number from
   another phone: it appears in «Bandeja» (Inbox). Reply from gestorIA: the reply arrives in
   WhatsApp.

## Video (uno, 2–3 minutos, pantalla completa, sin cortes que oculten pasos)

1. gestorIA › Configuración › Integraciones › WhatsApp → «Conectar con Facebook».
2. La ventana de Meta: entrar, elegir el negocio, crear la cuenta de WhatsApp Business, el número
   y su código, aceptar los permisos (se tienen que ver los dos).
3. De vuelta en gestorIA: «Conectado» con el número.
4. Un mensaje desde otro celular (WhatsApp Web en otra ventana) → aparece en la Bandeja →
   responder desde gestorIA → la respuesta llega a WhatsApp.

La ventana de Meta se abre aparte: se graba la pantalla entera, no solo la pestaña.

## Solicitud 2 (después): Messenger e Instagram

| Permiso | Caso de uso |
| --- | --- |
| `pages_show_list`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement` | Messenger |
| `instagram_basic`, `instagram_manage_messages` | Instagram por la página |
| `instagram_business_basic`, `instagram_business_manage_messages` | Instagram sin página (app de Instagram propia) |

Los textos de `docs/meta-revision-app.md` (odentIA) sirven cambiando «clinic» por «store».
