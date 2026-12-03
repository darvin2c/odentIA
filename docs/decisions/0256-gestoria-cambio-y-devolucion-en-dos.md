# 0256 · En gestorIA, la política tiene dos partes: el cambio y la devolución

Fecha: 2026-12-03 · Estado: aceptada · Lienzo «gestorIA · Cambios y devoluciones, en dos» (decisiones
1 a 7). Cambia la forma de las líneas del ADR 0243; lo demás de ese ADR sigue.

## Problema

La política tenía tres interruptores: cambio, saldo a favor y devolución de su dinero, cada uno con
su plazo y su recojo. Los dos últimos son la misma devolución: la clienta devuelve el producto y no
se lleva otro; solo cambia cómo recupera lo que pagó. La tienda no entendía qué pasaba en cada caso,
y el pedido preguntaba «Su dinero (devolución)» y después «¿Cómo quiere su dinero? Saldo a favor».

## Decisión y motivo

- **Dos partes, cada una con su sí o no.** El cambio: se lleva otro producto. La devolución: lo
  devuelve y recupera lo que pagó. Así lo separan los productos de referencia (Shopify: el reembolso
  va al medio original o como saldo; Tiendanube: dinero o cupón).
- **La devolución tiene un plazo y un recojo**, y una pregunta: ¿cómo recupera lo que pagó? Saldo a
  favor, su dinero o lo elige ella. La pantalla dice qué pasa, paso a paso, en cada una.
- **Se guarda en las columnas de siempre** (`credit_on`, `refund_on` y sus plazos y recojos, con el
  mismo valor en las dos): no hace falta una columna nueva ni borrar una en otra entrega. La tienda
  que tenía dos plazos queda con el más corto (nunca promete más de lo que daba) y ve «Revisa tu
  plazo».
- «Si vino fallado» queda aparte, con «Cómo lo devuelve», las reglas y la nota en «Para los dos»: la
  garantía no es por gusto, y ahí ella elige el cambio o su dinero.
- Un cambio por uno más barato sigue dejando la diferencia como dice el cambio, aunque la devolución
  esté en «No».

## Alternativas descartadas

- **Columnas nuevas `return_*`**: lo mismo con una migración más y las de antes por borrar después.
- **Dos plazos dentro de la devolución** (uno para el saldo, otro para el dinero): era la fuente de
  la confusión, y ninguna referencia lo pide.

## Consecuencias

- La clienta y Sofi leen tres líneas (cambio, devolución y si vino fallado) en vez de cuatro.
- Con la devolución en «No» se pierde qué forma de recuperar había elegido: al encenderla vuelve la
  recomendada.

## Referencias

`gestoria/apps/api/src/return-policy.ts` (`returnFromStored`, `returnToStored`, `customerPolicy`),
`gestoria/apps/app/src/return-policy.tsx`, `gestoria/packages/db/drizzle/0153_devolucion_en_una.sql`.
