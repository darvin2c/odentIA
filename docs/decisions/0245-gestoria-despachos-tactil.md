# 0245 · En gestorIA, Despachos se mueve con el dedo, soltar abre el cajón y la asignación sola mira el feriado, el cupo y quién no viene

Fecha: 2026-11-28 · Estado: aceptada · Lienzo de Despachos (decisiones 1–3, 7–21) · Cambia en
parte la 0228

## Problema

Despachos (ADR 0228) era una lista por día con botones que actuaban desde la fila, sin arrastrar
(«Pasar a…» era la única forma de mover una entrega) y sin ver la semana. Rosa despacha con el
celular en una mano: no ve en qué etapa va cada pedido ni qué le toca a ella, mover una entrega
cuesta varios toques y la asignación sola de gestorIA (ADR 0241) le daba entregas a un repartidor
que ya iba lleno, que no vino o un día que la tienda no reparte.

## Decisión y motivo

- **Arrastrar abre el cajón, no mueve.** Mantener una entrega (400 ms con el dedo, o arrastrar con
  el mouse) y soltarla en otro día, franja o repartidor abre el cajón común del pedido con «Pasar
  a…» ya lleno (`?destino=` en la dirección); se confirma ahí, con «Que Sofi le avise» a la vista. La
  operación sigue siendo la de siempre (`pasar-a`). Arrastrar nunca es la única vía (WCAG 2.5.7): el
  ⋯ del cajón y el teclado (Alt+Intro, flechas, Intro) hacen lo mismo. Nada se hace al deslizar una
  fila: choca con deslizar el día y movería dinero sin querer.
- **El cajón va al lado en «El día»** de una ventana ancha (la página lo pide mientras está montada,
  `useOrderDrawerBeside`) y encima en todo lo demás, también en «La semana», donde no hay ancho.
  Es el mismo cajón: lo que se confirma es lo mismo.
- **Los filtros de Despachos son los de Pedidos** (`pasos.ts`: Repartidor, Cobro y la etapa como
  tira, más la Zona, `zoneSql`), contados en el servidor con lo demás puesto; el tablero trae, de
  cada entrega, lo que toca (de «Te toca») y lo que sigue solo («Lo que falta»): la pantalla no
  calcula nada.
- **Tres datos nuevos de la tienda, todos opcionales, que avisan y no prohíben:** los feriados
  (`store_holiday`, en Configuración › Entregas), el cupo de cada repartidor por franja
  (`store_courier.per_slot`, en Equipo y repartidores) y «no viene hoy» (`courier_absence`). La
  asignación sola de gestorIA los mira en la misma función (`usualCourierIn`): un feriado no asigna a
  nadie, ni a quien ya tiene su cupo o no vino. Sofi no ofrece un feriado como día (`arrivalDay`). A
  mano, una persona puede pasar algo a un feriado o darle una más a quien va lleno: se le dice antes.
- **«Kevin no viene hoy» propone y una persona confirma.** gestorIA reparte sus entregas de hoy (a
  otro con lugar lo que cabe; lo demás al día siguiente que reparte, en la misma franja) y lo
  muestra; «Hacerlo así» manda lo que se vio y el servidor lo rechaza entero si algo cambió desde
  entonces, o si algo cae en un feriado. Cada entrega se mueve con «Pasar a…» y dice por qué en su
  historia.

## Alternativas descartadas

- Que soltar mueva la entrega al momento, con «Deshacer»: movería días y avisos a la clienta sin
  verlos, con el dedo en la calle.
- Que el feriado o la franja llena bloqueen: la tienda a veces reparte igual; el sistema avisa y la
  persona decide.
- Un cupo por tienda en vez de por repartidor: no todos llevan lo mismo (uno en moto, otro a pie).

## Consecuencias

- Toda tabla nueva nace cerrada: solo una persona del equipo escribe feriados y ausencias, Sofi los
  lee y no los escribe (`0098_reglas_despachos_tactil.sql`).
- Lo que sigue es de los PR siguientes de la serie: los recojos de cambios y devoluciones como
  paradas, el vuelto y el cierre del repartidor desde «Por repartidor».
