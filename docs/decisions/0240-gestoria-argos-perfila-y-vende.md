# 0240 · En gestorIA, Argos perfila a cada clienta y decide sus campañas; Sofi escribe y vende

Fecha: 2026-11-27 · Estado: aceptada · Lienzo «Clientas bien perfiladas y Argos que hace el
marketing solo» (decisiones 1 a 14 y sus reglas firmes)

## Problema

La ficha de la clienta solo tenía su nombre, su teléfono, «Lo que sabemos» y sus pedidos. Para
venderle de nuevo, la tienda tenía que recordar su talla, su distrito y qué compra, y escribirle a
mano. Un CRM de los que se estudiaron (Klaviyo, Shopify, Kommo, respond.io, Mailchimp) le pide a la
tienda llenar campos, armar segmentos y programar campañas: trabajo que una tienda chica no hace.
Escribirle primero por WhatsApp cuesta (Meta cobra cada promoción entregada) y exige su permiso.

## Decisión y motivo

- **Argos perfila solo.** Anota la medida (talla o tono), el distrito, el cumpleaños (día y mes,
  ISO 8601 sin año), el canal, el Instagram y lo que le gusta, de sus pedidos y de lo que ella dijo.
  Cada dato es una fila con su fuente (chat, pedido, cómo responde o la tienda), su cita y su hora:
  el historial son esas filas (`customer_fact`), nada se edita. Lo que corrige una persona queda
  «Lo puso la tienda» y la base le niega a Argos volver a escribirlo. Lo dudoso se usa igual y queda
  «Por confirmar»: no frena nada.
- **Argos usa el modelo solo para leer**, y sin inventar: cada dato de un chat o de una dirección
  trae la cita tal cual, y el código comprueba que está en el mensaje de ella y que el valor existe
  (la talla en el catálogo, la fecha en el calendario). Lo que no pasa, se descarta. Las cifras,
  los grupos y la elección de cada campaña siguen siendo cuentas fijas.
- **El permiso es de ella.** Sofi lo pide en la primera compra y anota la baja cuando ella la pide;
  cada fila (`customer_consent`) sale de un mensaje de ella, con su cita, y solo la escribe Sofi.
  Una persona no dice por ella que sí. A quien no aceptó o pidió la baja nunca se le escribe una
  promoción.
- **Argos decide cada campaña y se la encarga a Sofi.** Nueve campañas (carrito sin pagar, lo que
  combina, recompra, cumpleaños, adelanto VIP, recuperar en riesgo, despertar dormidas, lo nuevo en
  su medida y liquidación), elegidas con cuentas fijas en una función pura, en ese orden de
  prioridad. El encargo (`argos_brief`) dice para quién, por qué salió (con su dato), qué ofrecer
  dentro del margen y de las promociones de la tienda (nunca bajo el mínimo de `precio.ts`), el
  plazo y lo que Sofi no debe hacer. Sofi escribe el primer mensaje fijo de la campaña y desde que
  ella responde conversa y vende con el encargo; la clienta no ve a Argos.
- **Salen solas, dentro de un tope y de un presupuesto.** Tope por clienta en todo Argos (1 por
  semana y 4 al mes de entrada; si entra en dos, gana la primera; los avisos de sus pedidos no
  cuentan), el horario de la tienda y el presupuesto de Meta del mes (S/ 30 de entrada). «Pedirme
  permiso» y «Pausar» son por campaña. Lo que pasa el presupuesto espera el sí del Dueño o del
  Administrador; lo que no cuesta sigue saliendo.
- **El costo es el de Meta ese día.** Cada mensaje fuera de las 24 horas de su último mensaje sale
  con plantilla de marketing y se estima con la tarifa vigente de `meta_rate` (Perú, S/ 0,2339 desde
  el 1 de octubre de 2026); dentro de las 24 horas, 0. Sin tarifa para el país o la moneda, el costo
  no se sabe y no sale sin el sí. Mientras WhatsApp no esté conectado, el mensaje queda escrito y en
  cola, sin enviarse, y nada dice «enviado».
- **La venta de una campaña es solo para medir.** Un pedido de esa clienta pagado (saldo único)
  dentro de los 7 días desde que se envió el mensaje, con su encargo (o el más reciente, si Sofi no
  lo anotó). Da las cifras de «Campañas» y de Reportes; el 1 % de gestorIA se cobra de toda venta
  completada, venga de donde venga.

## Alternativas descartadas

- **Que Sofi proponga cada dato y una persona lo acepte** (como `customer_proposal` del primer
  borrador del lienzo): es el CRM pasivo que se quiere dejar atrás. El dueño eligió que Argos lo haga
  solo y que la tienda solo corrija.
- **Columnas por rubro** (talla de calzado, de ropa, tono): una clave «medida» con la etiqueta de la
  primera opción del catálogo sirve a todos los rubros sin migraciones.
- **Unir fichas por el teléfono**: sigue prohibido (ADR 0223). Argos solo lo sugiere.
- **Que el modelo elija la campaña o escriba el primer mensaje**: no se puede explicar ni probar,
  y su costo no es fijo. El modelo de Sofi solo conversa después, con el encargo.
- **Pedir el sí de una persona para cada campaña**: es el CRM que se quiere dejar atrás. Se pide
  solo para lo que pasa el presupuesto o si la tienda lo elige en una campaña.
- **Cobrar el 1 % solo de las ventas de campaña**: el dueño decidió cobrarlo de toda venta
  completada; la atribución queda solo para medir.

## Consecuencias

- La ficha dice quién es la clienta sin que nadie llene nada, y cada dato se puede explicar.
- Leer los chats cuesta tokens del modelo: se lee una vez cada mensaje (`argos_reading`), solo de
  conversaciones con una clienta y sin la conversación a medias.
- Revisar si el modelo inventa más de lo que la comprobación de la cita detecta (el banco de Argos lo
  mide).

- Escribirle primero cuesta: cada promoción entregada la cobra Meta a la tienda. El tope y el
  presupuesto lo acotan, y «Campañas» muestra lo vendido frente a lo que costó.
- Hasta que WhatsApp esté conectado, «Campañas» cuenta 0 recibidos: lo escrito va aparte, en cola.

## Referencias

`gestoria/packages/db/drizzle/0050_el_perfil_de_la_clienta.sql` y su migración de reglas;
`gestoria/apps/api/src/perfil.ts`, `sofi/perfilar.ts` y las herramientas `anotar_permiso` y
`anotar_baja` de `sofi/herramientas.ts`. Las campañas: `drizzle/0054` a `0056`,
`apps/api/src/sofi/campanas.ts` (el plan), `campanas-dinero.ts` (costo, presupuesto y venta),
`campanas-vuelta.ts` (la vuelta) y `apps/api/src/argos-vista.ts` (lo que ve y decide una persona).
