# 0243 · Las entregas de gestorIA, con el mapa de OpenStreetMap, el punto de despacho y anillos donde no hay distritos

Fecha: 2026-11-28 · Estado: aceptada · Lienzo «Entregas con un mapa real» (decisiones 1 a 21,
aprobadas por el dueño el 28 nov). Cambia parte de la 0233.

## Problema

La 0233 dejó las zonas por distrito con un mapa esquemático de Lima y el Callao y una plantilla
de Lima. Una tienda de Arequipa o de Trujillo no tenía distritos que marcar, el mapa no mostraba
calles ni distancias, y la vendedora tenía que adivinar qué le quedaba cerca. Sofi entendía solo
los distritos de Lima: en Arequipa, «Miraflores» era el de Lima.

## Decisión y motivo

- **OpenStreetMap para todo lo que gestorIA muestra y calcula.** El fondo es MapLibre GL JS con
  las teselas de OpenFreeMap (gratis, sin clave, con «© OpenStreetMap»), cargado solo al abrir
  Entregas. Si no llega en 3 segundos, va nuestro fondo propio (los distritos, la costa, los ríos
  cercanos y las avenidas principales), servido por nuestra API, con las letras Noto Sans (OFL) de
  la app. Google solo por enlace («Abrir en Google Maps»), sin su API ni su cobro.
- **Los límites de los distritos son nuestros**: las relaciones `admin_level=8` con `pe:ubigeo`
  de OpenStreetMap, bajadas con Overpass en pocas consultas (`apps/api/src/geo/download-peru.ts`),
  simplificadas y guardadas por provincia en `gestoria/apps/api/geo/peru/` (ODbL, con su
  atribución). Se comprueban contra la lista del INEI de 2025 (`build-peru.ts`, `geo.test.ts`):
  una provincia lleva formas solo si cada distrito del INEI tiene la suya.
- **En archivos, no en una tabla `district_shape`**: los datos son iguales para todas las
  tiendas, se leen sin consultar la base y cambian solo al volver a bajarlos; van con el código,
  en la imagen del servidor. El navegador baja solo las provincias de su ciudad
  (`/api/geo/provinces/:code/districts`), con la versión en la dirección para la caché.
- **El distrito de un punto se calcula en nuestro servidor** (punto en el polígono, `geo.ts`):
  lo usan «Probar una dirección», Sofi (`view_shipping` con `location`) y, con la Bandeja, la
  ubicación de WhatsApp. Los límites son referenciales (Ley 27795): «¿No es ese distrito?» lo
  corrige para esa prueba, y a menos de 300 m de otro distrito la pantalla lo avisa.
- **Se empieza por el punto de despacho** (`store.ship_from_lat/lng`; `ship_from` es el distrito
  de ese punto). gestorIA propone cuatro zonas por la distancia a la **capital** de cada distrito
  (su plaza en OpenStreetMap, no el centro del dibujo, que en distritos que se estiran hacia el
  campo cae lejos de la gente): hasta 6, 11, 20 y 30 km, a S/ 8, 12, 15 y 20 «de partida» (no
  hay un tarifario oficial). La vendedora cambia lo que quiera y confirma; el servidor vuelve a
  calcular la propuesta desde el punto. Reemplaza a la plantilla de Lima.
- **La ciudad de la tienda** es la provincia de su punto y las de capital a menos de 30 km (así
  Lima y el Callao van juntas). Sofi entiende primero sus distritos y, si el nombre es de otra
  ciudad, lo dice para ofrecer la agencia o preguntar.
- **Anillos de km donde no hay distritos que usar**: si la provincia del punto no tiene todas sus
  formas, o el punto no está en el Perú, las zonas son anillos desde el punto (`maxKm` de cada
  zona, sin distritos). Lo decide gestorIA, no la vendedora. `deliveryPriceOf` sigue siendo la
  única regla del precio: con anillos, la zona sale de la distancia en línea recta entre el punto
  de la tienda y el de la clienta; sin el punto de ella, por el nombre de la zona, como antes.
- **Sofi y la pantalla usan la misma cuenta** (`delivery-facts.ts`): lo que llega a un lugar, el recojo
  (con su horario y cuándo está listo, siempre), la agencia donde no hay reparto, el envío gratis
  que no vale en esa zona y el ajuste que produjo cada dato. «Así lo dice Sofi» y «Así lo dirá
  Sofi» de cada cajón dicen esos datos en una frase fija, en el servidor; en el chat, la frase la
  escribe el modelo.
- **Nada que cambie el dinero o lo que ve la clienta se guarda con un toque**: el envío gratis, el
  pago al recibir y el viaje fallido van en «Reglas», con «Guardar reglas» (una transacción, sobre
  la versión que se vio); encender o apagar el recojo, la agencia y el reparto, en su cajón o con
  su confirmación.

## Alternativas descartadas

- Google Maps Platform: cobra por carga de mapa y por búsqueda, y ata el producto a su licencia.
- Las teselas de tile.openstreetmap.org: sin acuerdo de servicio; puede retirar el acceso a un
  servicio comercial. MapTiler gratis es de uso no comercial.
- Dibujar las zonas a mano o cobrar por km como regla principal: en el Perú se agrupan distritos,
  y un polígono dibujado con el dedo no se puede revisar ni explicar a la clienta.
- Una tabla de formas en la base: mismo dato para todas las tiendas, cargado en cada despliegue y
  con sus reglas por tienda para nada.

## Consecuencias

- Las tiendas de antes conservan sus zonas; sin punto se ven en la plaza de su distrito, «por
  confirmar» en «Lo que falta», hasta que lo pongan.
- Los datos se actualizan corriendo `download-peru.ts` y `build-peru.ts`; la prueba de la lista del
  INEI dice qué provincias quedan por distancia.
- Partir un distrito grande, buscar una dirección mientras se escribe, las franjas en el mapa y la
  ubicación real por WhatsApp quedan fuera: llegan después (la última, con la Bandeja).
