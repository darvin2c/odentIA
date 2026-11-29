# 0241 · En gestorIA, el paso del pedido se deriva, lo automático corre en la vuelta de la API y lo de pagar se separa 24 horas

Fecha: 2026-11-28 · Estado: aceptada · Lienzo de Pedidos (tableros 5, 6, 13 y 14; decisiones 24, 25,
29, 30 y 34)

## Problema

La tienda ve en un pedido el estado de la base (por pagar, por confirmar, por salir, en camino,
entregado, anulado), que no dice si ya está pagado, si sale hoy o si ya se lo dieron al repartidor.
Casi todo lo que mueve un pedido lo hacía una persona: elegir repartidor, recordarle el link a la
clienta, cobrar lo que faltó de un Yape. Y lo que llevaba un pedido por pagar no estaba guardado
para ella: el stock bajaba recién al pagar, y otra clienta podía comprar el último par mientras
tanto.

## Decisión y motivo

- **El paso se deriva, sin estados nuevos.** La tienda ve siete pasos (Por pagar, Pago por
  confirmar, Pagado, Preparando, Por salir, En camino, Entregado) y las salidas («No se entregó»,
  Anulado). Salen del estado de la base, del día de la entrega en la hora de la tienda, de una marca
  «Se lo di a…» (`packed_at`) y de la historia, en una sola función del servidor
  (`apps/api/src/order-steps.ts`): una expresión SQL para listas, filtros y conteos y su gemela para un
  pedido, que una prueba compara. «Pagado» es no deber nada con todo confirmado (el saldo único):
  antes de su día, lo que todavía debe (al recibir, o el resto de un pago en partes) es «Por pagar»
  (o «Pago por confirmar» con una captura esperando), nunca «Pagado» con algo por cobrar. Así no se migra ningún pedido ni cambia ninguna regla de la base que mira el
  estado (Sofi, el kardex, el saldo).
- **Lo automático corre en una vuelta de la API**, cada 5 minutos y en un solo servidor a la vez
  (`automations.ts`, con `withSessionLock`), como Argos, el acuerdo y los avisos. Cada cosa es una
  función probada por separado, con su clave en la historia (`order_event.auto_key`, que solo el
  sistema escribe): pasa una vez por pedido aunque la vuelta corra otra vez.
- **Quién hace cada automatismo**, anotado en la historia con su nombre:
  - gestorIA: pasa a «Preparando» desde las 8 a. m. del día de la entrega; asigna al repartidor de
    siempre (el único, o el que más llevó a esa zona en 60 días; si no hay nadie, «Elegir
    repartidor» en «Te toca»); anula lo separado que venció sin pago (10 minutos después de vencer,
    para que un pago que llega en ese momento lo encuentre abierto), nunca si espera una captura.
    Sofi no asigna repartidor ni separa por su cuenta: la base se lo sigue negando.
  - Sofi: recuerda el link una vez, 3 horas antes de que venza, con texto fijo; y cuando una persona
    confirma una captura que no alcanza (anotada por lo que dice o confirmada por menos), queda
    saldo y el pedido no se paga al recibir, le deja a la clienta su link por el resto (o se lo pide
    por el mismo medio). El pago en partes con el resto en la puerta se paga al recibir: no lo
    dispara. El link se crea fuera de la transacción, una vez por
    confirmación; si el proveedor falla, no se reintenta.
  - Una persona: confirma la captura («¿Cuánto llegó?», nunca más de lo anotado) y empaca.
- **Separar 24 horas, sin el kardex.** Un pedido por pagar guarda hasta cuándo separa
  (`held_until`, el mismo vencimiento de su link). Lo que se puede vender es el stock menos lo
  separado, en una sola función (`stock-holds.ts`) que usan cotizar, armar el pedido, el equipo y Sofi.
  El stock sigue bajando solo con el kardex, al pagar.

## Alternativas descartadas

- **Estados nuevos en `sale_order.state`** (pagado, preparando): obligaba a migrar los pedidos y a
  cambiar cada regla y cada consulta que mira el estado; el paso derivado da lo mismo sin tocarlas.
- **Un worker propio para gestorIA**: otro proceso que desplegar y vigilar para tareas que tardan
  milisegundos; la API ya tiene vueltas periódicas con candado.
- **Separar con un movimiento del kardex** («reserva» y «liberación»): llena el kardex de
  movimientos que no son de mercadería y obliga a deshacerlos al vencer; una cuenta sobre los
  pedidos que separan dice lo mismo.

## Consecuencias

- El paso se calcula en cada lista: la expresión mira la historia y los pagos de cada fila. Con las
  tiendas de hoy es barato; si crece, se indexa o se guarda.
- Los pedidos de antes no separan ni se anulan solos (`held_until` nulo). Los de prueba, los que se
  pagan al recibir y los cambios tampoco separan.
- Un pedido que «No se entregó» se ve así hasta su nuevo día; ese día vuelve a «Preparando».
- Un pedido sin día está «Preparando» desde que se paga: sale apenas esté, como lo muestra Despachos
  hoy. gestorIA lo anota una sola vez.
- El cupo por franja, el feriado y «No viene hoy» se suman a `usualCourierIn` con Despachos.

## Referencias

`gestoria/packages/db/drizzle/0090_el_pedido_por_dentro.sql` y `0091_reglas_el_pedido_por_dentro.sql`;
`gestoria/apps/api/src/order-steps.ts`, `stock-holds.ts`, `automations.ts`, `home.ts` («Te toca» y el botón
principal) y `orders.ts` (`packOrder`, `reviewPayment` con lo que llegó).
