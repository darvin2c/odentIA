# 0257 · En gestorIA, el costo sale solo del kardex

Fecha: 2026-12-05 · Estado: aceptada · Lienzo «gestorIA · El costo sale del kardex» (decisiones 1
a 15). Completa el ADR 0206: el stock ya salía solo del kardex; ahora el costo también.

## Problema

El costo se podía escribir a mano en la ficha y también entraba con cada entrada de stock; valía
«el más nuevo de los dos». Había dos fuentes, el costo era del producto y no de la talla, y
corregir un error obligaba a inventar una entrada. Lo vendido tomaba el costo de la ficha al crear
el pedido, no el de lo que salió.

## Decisión y motivo

- **Costo promedio ponderado por variante** (`product_variant.cost_cents`), que pone el trigger
  `stock_movement_apply`, igual que el stock. Es el método de inventario más común en tiendas chicas
  y el que no obliga a llevar lotes.
- **Cada movimiento guarda su costo y el promedio de ese momento** (`average_cents`) y no se toca.
  Una entrada sin costo entra al promedio; 0 no vale; lo que sale va al promedio. La venta fija en
  su línea el costo con que salió, desde la base, porque quien la descuenta (un repartidor, por
  ejemplo) no puede escribir el pedido.
- **Corregir el costo es un movimiento** `cost_correction` con cantidad 0 y motivo escrito: lleva el
  promedio al costo correcto sin inventar compras. Sin stock no se corrige: no hay costo que
  corregir y el siguiente llega con la compra.
- **La cuadrícula «Tallas y stock» sigue editable**: lo que se cambia ahí queda como ajuste «Cambio
  manual», al promedio. Lo demás entra por un solo formulario (compra, ajuste o conteo, corregir
  costo), para todas las tallas o por talla.
- **Inventario es una pestaña del Catálogo**: lo que vale lo que hay, todos los movimientos con
  filtros y la descarga en CSV.
- Lo de antes empieza con un movimiento «Costo de partida» por variante con stock y costo.

## Alternativas descartadas

- **Costo del producto escrito a mano:** dos fuentes que se contradicen, y no se sabe de dónde salió.
- **PEPS (primero en entrar, primero en salir):** pide lotes y saldos por compra; más trabajo para
  la tienda sin una ganancia que se note en su margen.
- **Último costo de compra:** cambia el margen de todo lo que queda por una sola compra.
- **Corregir editando el movimiento:** se pierde lo que pasó; el kardex no se reescribe.

## Consecuencias

`product.cost_cents`, `cost_set_at` y `cost_set_by` ya no se leen; se borran en otra entrega, cuando
esta esté en producción. Excel queda para después; hoy se descarga CSV.
