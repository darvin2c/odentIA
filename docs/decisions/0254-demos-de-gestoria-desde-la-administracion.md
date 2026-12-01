---
status: accepted
date: 2026-12-01
---

# Demos de gestorIA desde la administración, por el acuerdo

Sigue a [0096](0096-demos-para-presentar-por-tipo-de-clinica.md) (las demos de las clínicas) y a
[0211](0211-el-acuerdo-de-las-apps.md) (el acuerdo de las apps).

## Contexto y problema

La administración crea demos de clínicas en producción para presentar, pero gestorIA solo tenía su
tienda de ejemplo de desarrollo (Calzados Rosa, `seed.ts`), que nunca corre en producción. Para
presentar gestorIA, probar con el número de prueba de Meta y la revisión de Meta hace falta crear
tiendas de demo en producción, de distintos tipos, igual que una demo de clínica. gestorIA es otro
sistema: la administración no puede leer ni escribir su base.

## Decisión

- **Se piden por el acuerdo.** Tres mensajes nuevos en `@odentia/contract`: la administración pide
  `demo.build` (tipo de tienda, nombre, moneda, país y quién la presenta) y `demo.delete`, y
  gestorIA avisa `demo.progress` (el paso, cuántos van, lista o no se pudo). Los pedidos salen por la
  misma bandeja con su clave y se reintentan igual que los demás.
- **Una receta por tipo, un solo armado.** Zapatería, Ropa y Belleza y cuidado personal
  (`gestoria/apps/api/src/demo-store/`). La receta dice lo que cambia (catálogo con variantes,
  precios, stock y fotos; los pedidos de cada estado; lo que dice Sofi; su marca y desde dónde
  despacha) y el armado es uno: un tipo nuevo es una receta nueva. La zapatería es la de Calzados
  Rosa, que lee su catálogo de ahí.
- **Con las operaciones de siempre, en una transacción.** El pedido deja la tienda vacía y marcada
  demo (`store.demo_kind`), sin equipo; un trabajo la llena con las mismas funciones que usa el
  equipo (anotar, cobrar, despachar, corregir, unir clientas, la vuelta de Argos) y avisa cada paso
  por otra conexión. Si falla, no queda nada a medias y un pedido nuevo la vuelve a armar.
- **Nada sale a una persona real.** Sin canales ni pasarela conectados, teléfonos de las clientas
  del rango de ficción de Ofcom (+44 7700 900xxx, como las clínicas), el equipo inventado sin cuenta
  y, en la administración, sin plan: su estado sale activo y su uso no se cuenta.
- **Solo se borra una demo.** `demo.delete` borra una tienda solo si tiene su tipo de demo y su
  armado (una tabla que la aplicación no puede escribir). Las tablas se leen de la base (todas las
  que tienen `store_id`), así una tabla nueva no deja restos; se borran en el orden que permiten
  sus claves foráneas, sin suspender comprobaciones (el dueño de la base de gestorIA no es
  superusuario). Lo que pidió la administración queda anotado.

## Alternativas descartadas

- **Que la administración lea o escriba la base de gestorIA**, como hace con las clínicas: rompe la
  separación de los sistemas (ADR 0203 y 0211).
- **Correr la semilla de desarrollo en producción**: es una sola historia escrita a mano para una
  zapatería, con ids fijos y una tienda que empieza; tres copias no se mantienen.
- **Borrar en cascada desde la tienda**: un borrado por error se llevaría una tienda real; se
  prefirió que solo una demo se pueda borrar.

## Lo que queda

- «Volver a empezar» y el avance diario de las demos de clínicas: una demo de gestorIA no se pone al
  día cada noche (sus pedidos envejecen); se borra y se crea otra.
- Otros países: la receta es de Lima (distritos, Yape, UBIGEO); por ahora solo Perú.
