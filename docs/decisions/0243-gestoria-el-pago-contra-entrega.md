# 0243 · En gestorIA, el pago contra entrega sigue la política de cada tienda, con el vuelto, el viaje que no se entregó y el cierre del repartidor

Fecha: 2026-11-28 · Estado: aceptada · Lienzo de Pedidos (tablero 12; decisiones 4 a 10 y 33; puntos
16 a 20 de «Para programar») y lienzo de Despachos (tablero 7; decisiones 3 a 6 y 22), sobre el saldo
único del ADR 0222, Despachos y Caja del ADR 0228 y las zonas del ADR 0233

## Problema

Pagar al recibir era una marca por zona y por forma de entrega: la tienda no podía poner un tope, pedir
que se adelante el envío ni dejarlo solo para clientas que ya compraron, y Sofi lo ofrecía o no sin
decir por qué. Nadie sabía con cuánto pagaba la clienta, así que el repartidor salía sin vuelto. «No se
entregó» solo movía el día: si la clienta no lo quería o no pagaba, el producto volvía sin que el
pedido lo dijera, y la regla de quién paga el viaje (`store.failed_trip`) se informaba pero no se
cobraba. Caja recibía el efectivo sin ver lo que el repartidor cobró por otros medios ni lo que traía
de vuelta.

## Decisión y motivo

- **La política es un dato de la tienda** (`store_on_delivery_policy`, Configuración › Cobros): si lo
  acepta, el monto máximo, lo que pide adelantar con el link (nada, el envío o la mitad) y si es solo
  para clientas con compras anteriores. En qué zonas es la marca de cada zona de Entregas
  (`DeliveryZone.payOnDelivery`) y quién paga el viaje es `store.failed_trip`: la pantalla los edita en
  el mismo lugar, sin copiarlos. Por agencia, nunca, tampoco para el equipo (decisión 10: gestorIA no
  tiene cómo seguir un cobro que hace la agencia; no se ofrece al anotar ni al cambiar y el servidor lo
  rechaza). Sin guardarla vale la de siempre (lo
  acepta donde la zona lo acepta, sin tope ni adelanto), así ninguna tienda cambia sin decidirlo.
- **Una sola regla** (`checkOnDelivery`, `onDeliveryCheckIn` de `al-recibir.ts`) dice si se puede y cuál
  regla no se cumple, en orden: agencia, la tienda no lo acepta, zona, monto, compras. La usan cotizar y
  armar el pedido (Sofi y el equipo), «Cambiar» y «Así lo dice Sofi». A Sofi la frena (también al anotar
  el pedido) y le da la frase fija que dice la regla y deja el link o los datos para pagar antes: nunca
  deja a la clienta sin cómo pagar. Al equipo le avisa la regla y lo deja anotar (salvo por agencia): la
  persona decide, y la historia del pedido lo dice. Lo que dice Sofi son frases fijas (`onDeliveryWords`), como en el ADR 0234.
- **El adelanto**: con «el envío» o «la mitad», el pedido al recibir empieza por pagar (`advance_cents`),
  separa lo suyo como cualquier pedido por pagar y su link es por lo que adelanta; pagado eso, sale y el
  resto se cobra en la puerta. Sin estados nuevos: es el primer pago confirmado de siempre.
- **El vuelto**: el pedido guarda con cuánto dijo que paga en efectivo (`pays_with_cents`; Sofi lo
  pregunta al cerrar, el equipo lo anota). El vuelto no se guarda: es eso menos lo que falta cobrar, del
  saldo único, y va en el pedido, la lista y Despachos. «Entregado» acepta con cuánto le pagó: lo cobrado
  sigue siendo lo que faltaba y el vuelto queda en la historia.
- **Pagar antes**: el día de la entrega, desde las 8 a. m. de la tienda, Sofi le recuerda lo que paga en
  la puerta (con su vuelto) y le deja un link por lo que falta, una vez por día (`antes:<día>`, anotada
  antes de llamar al proveedor, sin reintentar). Pagado ese link, ya no debe nada y el repartidor no
  cobra: el pedido «deja de ser al recibir» por su saldo, sin cambiar cómo se cobraba.
- **«No se entregó» con su motivo**: no estaba (otro día, como antes), no quiso recibirlo o no pagó. En
  los dos últimos el producto vuelve: «Vuelve a la tienda» mientras lo trae quien lo llevaba y «De vuelta
  en la tienda» cuando Caja lo recibe, dos etapas derivadas de la historia (`backSql`), sin estados
  nuevos; queda sin día hasta que una persona lo pasa a otro día o lo anula, y no se cuenta como algo que
  sale. Por agencia no.
- **El viaje que no se entregó es un cargo del pedido** (`order_charge`, dinero): si la regla dice que lo
  paga la clienta («la primera vez la tienda» cuenta los «No se entregó» de ese pedido), se deja con su
  «No se entregó», por el precio de lista del envío de ese viaje, solo en reparto propio y nunca en el
  pedido de un cambio. Solo se agrega. El mismo viaje anotado otra vez ese día sin salir otra vez (para
  corregir el motivo, o un doble toque) no es otro viaje: no deja otro cargo. El saldo único lo suma: falta cobrar = total + cargos − pagado −
  por confirmar, así se cobra si lo quiere otro día (en la puerta o con su link) y **si el pedido se
  anula no se cobra** (la vista lo deja en 0 para un anulado; el cargo queda escrito).
- **«Perdonar el cargo»** (dinero): quien confirma pagos deja de cobrar un cargo con su motivo escrito,
  siempre, a su nombre y con la hora. No se borra nada: el cargo queda y su anulación también
  (`order_charge_waiver`, una por cargo, con su línea en la historia); el saldo único y Reportes dejan de
  sumarlo. Si ya lo había pagado, lo pagado de más queda a su favor, como cualquier pago que sobra.
- **El cargo no es venta**: no entra al total del pedido, del que sale el 1 % (el total con envío de cada
  venta completada), ni a «Vendido y cobrado» de Reportes, que resta lo cobrado de viajes
  (`tripChargesCollectedIn`: de lo pagado de un pedido con cargos, la parte que pasa de su total). Caja e
  Inicio sí lo cuentan: es dinero que entró.
- **El cierre del repartidor** («Recibí S/ … de Jhon») es la misma operación y la misma cifra en Caja y
  Despachos (`cashToReceiveIn`, `receiveCash`): lo cobrado en efectivo (lo que tendría que entregar), lo
  cobrado ese día con POS y con Yape o Plin, lo que le queda y lo que trae de vuelta. Lo que entrega es
  lo que se cuenta; si no cuadra, la diferencia queda a su nombre con su motivo escrito, como antes, y lo
  que trajo pasa a «De vuelta en la tienda» una vez. Un «Recibí» puede traer solo lo que vuelve. En
  Despachos, solo para quien ve Caja.

## Alternativas descartadas

- **Una lista de zonas propia de la política**: dos lugares para lo mismo; la marca de cada zona ya la
  leen Sofi, las cotizaciones y Entregas.
- **Frenar también al equipo** (salvo por agencia): la persona sabe cosas que el sistema no (una clienta
  de confianza); se avisa y queda escrito.
- **El cargo como un pago negativo o sumado al total**: el total es la venta (el 1 %, Reportes, lo que
  vendió Sofi); un cargo aparte en el saldo deja la venta intacta y el saldo único sigue siendo la cuenta.
- **Perdonar el cargo borrándolo**: lo cobrado y lo que se dejó de cobrar tienen que verse después.
- **Lo que el repartidor «dice que entrega» como un dato aparte**: gestorIA Reparto todavía no existe; lo
  que entrega es lo que Caja cuenta, con su motivo escrito si no cuadra.

## Consecuencias

- Las tiendas de antes no cambian: sin política guardada vale la de siempre.
- La vista del saldo suma los cargos en cada lectura, como los pagos y lo devuelto.
- WhatsApp no está conectado: el recordatorio de las 8 a. m. y lo que Sofi le pregunta tras «No se
  entregó» quedan como avisos sin enviar en la historia.
- El cajón común, la lista, Despachos y gestorIA Reparto dibujan esto con lo que ya manda la API.
- No se probó con una tienda, un repartidor, una clienta ni Mercado Pago reales; la medición de Sofi con
  el modelo real va al final de la serie.

## Referencias

`gestoria/packages/db/drizzle/0086_el_pago_al_recibir.sql` a `0091_reglas_perdonar_el_cargo.sql`;
`gestoria/apps/api/src/al-recibir.ts`, `cargos.ts`, `caja.ts`, `pasos.ts` (`backSql`), `pedidos.ts`
(`markMissed`, `setPaysWith`), `automatico.ts` (`remindPayBeforeIn`), `sofi/herramientas.ts`;
`gestoria/apps/web/src/al-recibir.tsx`, `pedido/puerta.tsx`, `caja.tsx` (`ReceiveCashDrawer`).
