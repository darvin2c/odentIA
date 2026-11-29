# 0244 · En gestorIA, cada pedido guarda la moneda, el régimen y las letras con que nació

Fecha: 2026-11-28 · Estado: aceptada · Lienzo «Datos de la tienda» (aprobado por el dueño el 28 nov)

## Problema

La tienda de gestorIA no decía su RUC, su régimen ni cómo escribirle, y su moneda quedaba fija
desde que nacía, sin explicarlo. Al dejar cambiar la moneda, el régimen (si se separa el IGV) y las
letras del número de pedido, un cambio no puede reescribir lo ya cobrado ni dejar dos significados
para el mismo pedido.

## Decisión y motivo

- **La base le pone a cada pedido lo de su día** (`sale_order_stamp`): la moneda, el régimen (solo
  una tienda de Perú) y las letras. La aplicación no puede escribir esas columnas ni cambiarlas
  después, y vale para cualquier camino que cree un pedido, también los que lleguen más adelante.
- **El número no se reinicia.** `sale_order.code` («CR-0147») es una columna calculada: las letras
  solo van delante, «el 147» es siempre uno solo. La referencia del kardex sigue sin letras: es una
  clave y no se reescribe.
- **La moneda se cambia solo sin ventas** (un pedido de clienta sin anular o con un pago
  confirmado; los de prueba no cuentan). La aplicación lo dice y la base lo impide
  (`store_currency_locked`). **Nada se convierte:** cada cifra queda igual, así que con precios o
  envíos ya escritos no se pasa a una moneda con otra cantidad de decimales.
- **Los precios siempre incluyen el IGV** (18 %), sin casilla. Con RER, MYPE Tributario o General,
  el resumen del pedido y Reportes lo parten del total de cada pedido según su régimen; en Nuevo
  RUS, sin RUC o en pedidos de antes, no se separa.
- **El RUC es opcional** y se revisa con su dígito de control (módulo 11). La razón social y la
  dirección fiscal se escriben a mano.

## Alternativas descartadas

- **Leer lo de la tienda al mostrar el pedido:** cambiar el régimen reescribiría reportes pasados.
- **Que la aplicación copie los datos al crear:** cada camino nuevo podría olvidarlo.
- **Convertir los precios al cambiar la moneda:** pide un tipo de cambio y redondeos que la tienda no
  pidió; «También cobro en dólares» quedó para después.
- **Mover los impuestos por país de las clínicas a `shared/`:** aquí solo hace falta Perú y un
  número; se escribió en gestorIA. Si gestorIA separa impuestos de otro país, se revisa.
- **Traer la razón social y la dirección con el RUC desde un servicio (decolecta):** se construyó y
  se quitó el 28 nov porque el dueño decidió no usarlo; no se llegó a ofrecer sin su clave.

## Consecuencias

- Los pedidos de antes no tienen régimen ni letras; su moneda se llenó con la de su tienda.
- La regla del dígito de control y que el envío entre en el IGV no se comprobaron en una fuente de
  SUNAT; el dígito se probó con RUC públicos de empresas.
- Boletas y facturas electrónicas quedan fuera: van en un estudio aparte.

## Referencias

`gestoria/apps/api/src/store-details.ts`, `store-rules.ts`;
`gestoria/packages/db/drizzle/*_store_details_rules.sql`.
