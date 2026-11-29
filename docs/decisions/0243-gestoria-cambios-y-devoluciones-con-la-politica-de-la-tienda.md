# 0243 · En gestorIA, los cambios y devoluciones siguen la política de cada tienda, con su caso, la revisión y el dinero

Fecha: 2026-11-28 · Estado: aceptada · Lienzo de Pedidos (tableros 10 y 11; decisiones 15 a 22 y 26;
puntos 8 a 12 de «Para programar»), sobre el cambio enlazado del ADR 0230 y el saldo único del ADR
0222

## Problema

Un cambio o una devolución lo armaba una persona desde cero y Sofi le pasaba la conversación entera,
callándose. No había reglas de la tienda (plazos, condiciones, quién paga el envío, cómo vuelve el
dinero), así que cada caso se decidía distinto y Sofi no podía decir nada. Lo que volvía entraba al
stock al llegar, también lo dañado, y el dinero devuelto solo se anotaba a mano, sin saldo a favor.

## Decisión y motivo

- **La política es un dato de la tienda** (`store_return_policy`), todo elegido: si acepta cambios y
  devoluciones de dinero, los plazos, la garantía por falla, las condiciones, lo que no se cambia, lo
  de oferta, cómo vuelve el dinero y qué ofrece Sofi primero, si el saldo a favor vence, quién paga el
  envío de vuelta y cuántos cambios van sin costo, cómo vuelve el producto, cuándo se devuelve el
  dinero y qué ofrece sin stock. gestorIA trae una recomendada por rubro. Sin texto libre, nada que
  escriba la tienda llega a Sofi como instrucción (como el ADR 0234).
- **Una sola evaluación** (`checkPolicy` de `return-policy.ts`): dentro o fuera con sus números, quién
  paga el envío, una cifra neta igual al total del pedido del cambio, lo que vuelve y cómo, y lo que se
  ofrece sin stock. La usan Sofi, «Te toca», la página y «Así lo dice Sofi» en Configuración, que
  muestra las mismas frases fijas que Sofi dirá.
- **El caso** (`return_case`) va enlazado al entregado, que no se toca: solicitado, aprobado (o no se
  hizo), recibido, revisado y cerrado, con quién y cuándo en cada paso (un disparador lo exige a
  nombre de quien lo da) y sus fotos. Al aprobar sale el pedido del cambio o de la devolución de
  siempre (`createExchangeIn`): su viaje es el recojo, así Despachos y gestorIA (que asigna al
  repartidor de siempre) lo tratan como cualquier viaje. El pedido muestra «Por recoger» y «Recogido»,
  que salen del caso. Anular ese pedido deja el caso «No se hizo» mientras no haya vuelto nada.
- **Revisar es de una persona**: lo que se puede vender entra como «devolución»; lo dañado y lo de
  garantía entran y salen en el mismo paso como «dañado» o «garantía con el proveedor», con su motivo.
  El stock solo cambia con el kardex (ADR 0206).
- **El dinero**: después de recibir y revisar (lo recomendado), o cuando la política diga, siempre una
  persona. Con Yape o Plin, «Ya lo devolví» (gestorIA no mueve ese dinero). Con la pasarela, ella lo
  devuelve sola, fuera de la transacción: lo que se le pide entra antes al libro del dinero como «en
  curso» (ni falta devolverlo ni se devolvió), con su fila como clave; lo que no se sabe si salió (o
  sigue en proceso) sigue en curso y no se vuelve a pedir solo. **El saldo a favor** (`customer_credit`) se deja al revisar:
  en el pedido del cambio queda como lo devuelto, así el saldo único dice que ya no sobra nada; se
  descuenta solo en su próxima compra, como lo que vuelve de un cambio, y vence si la política lo dice.
  La base no deja usar más de lo que queda, uno vencido ni de otra clienta.
- **Sofi informa la política y deja el caso armado como un tema**, sin pasar la conversación (como el
  ADR 0050 de las clínicas): sigue contestando lo demás y suma al tema lo que la clienta pregunta. Un
  reclamo también es un tema (`conversation_topic`). La casilla de Configuración › Sofi
  (`handoff_returns`) decide quién aprueba: marcada (como viene), una persona; desmarcada, Sofi aprueba
  sola lo que está dentro de la política, es un cambio con stock y cuesta lo mismo, y el sistema arma
  el pedido del cambio en ese momento, justo después de su transacción (la vuelta queda como red). La
  base le sigue negando revisar, mover stock, devolver dinero, armar el cambio, cerrar temas y aprobar
  con la casilla marcada. Un reclamo lo cierra una persona con lo que se resolvió.
- **Todo cambio sigue la política**: se pide, se aprueba y se revisa en el cajón del pedido; el cambio a
  mano sin caso ya no existe. Cada paso deja su aviso con «Que Sofi le avise», marcada y con el texto a
  la vista.
- **Lo que aprende gestorIA** (`fit-learning.ts`): Reportes da la tasa (de las unidades entregadas en el
  periodo, las que se pidió cambiar o devolver hasta hoy: nunca pasa de 100 %) con sus motivos; un
  producto que vuelve por la talla (3 en 60 días y un tercio de lo entregado) se propone en «Lo que
  aprendió» y, si una persona lo aprueba (`product_fit_note`), Sofi dice una frase fija del servidor
  al ofrecerlo, nunca una de la tienda.

## Alternativas descartadas

- **El saldo a favor como un pago en la próxima compra**: el link, el aviso del proveedor y el paso
  «Por pagar» miran el total; descontarlo del total (como lo que vuelve de un cambio) no cambia nada
  de eso.
- **Que Sofi arme el pedido del cambio**: la base tendría que dejarla mover stock; lo arma gestorIA
  con lo que ella aprobó.
- **El caso sin pedido del cambio en una devolución**: el dinero, Reportes y el saldo único tendrían
  que leer otra cosa; el pedido de siempre ya los tiene.
- **Lo dañado con un ajuste a mano**: sin motivo ni referencia del cambio, y fácil de olvidar.

## Consecuencias

- Reportes y Caja cuentan solo el dinero: el saldo a favor no sale ni entra de la caja (va aparte en
  Caja y en la ficha). Si vence sin usarse, la venta queda contada.
- Las acciones van en el cajón común del pedido; «Te toca» trae los casos y los reclamos.
- Las fotos de la clienta llegan con WhatsApp (B2); hoy una persona puede subirlas. La del recojo la
  tomará el repartidor en gestorIA Reparto. Ninguna se guarda en la base: van al bucket de las
  clientas, en la carpeta de la clienta del pedido (ADR 0246, `0109` y `0110`), y las baja el
  servidor a quien atiende.
- No se probó con Mercado Pago real ni con una tienda, un repartidor o una clienta reales.

## Referencias

`gestoria/packages/db/drizzle/0091_cambios_y_devoluciones.sql` y `0092_reglas_cambios_y_devoluciones.sql`;
`gestoria/apps/api/src/return-policy.ts`, `return-cases.ts`, `topics.ts`, `store-credit.ts`, `sofi/return-tools.ts`,
`payment-link.ts` (`refund`), `order-steps.ts` (`returnStageSql`); `gestoria/apps/app/src/return-policy.tsx`.
