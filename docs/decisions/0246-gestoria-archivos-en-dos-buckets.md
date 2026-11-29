# 0246. gestorIA: los archivos en dos buckets, según de quién es el dato

- **Fecha:** 2026-11-28
- **Estado:** aceptada
- **Reemplaza:** el punto 1 de la ADR 0236 (un bucket propio, `gestoria-medios`). El resto de la
  0236 sigue: subir por el servidor, comprimir en los dos lados, ver con enlace firmado y borrar
  con `media_trash`.

## Problema

La ADR 0236 sacó de la base las fotos y los videos del producto a un solo bucket,
`gestoria-medios`. Quedaban en la base, en `bytea`, el logo y la portada (`store_image`), el QR de
cada medio de pago (`store_payment_qr`), la captura de cada pago (`order_payment.photo`) y la foto
que manda la clienta en un mensaje (`conversation_photo`): el respaldo de la base cargaba con todo
eso. Las claves estaban en español (`tiendas/…/productos/…/fotos`) y las rutas de la API ya pasaron
al inglés (#777).

Lo de una clienta (su foto, la captura de su pago) es un dato personal de ella; lo de la tienda
(su logo, sus fotos de producto) es lo que la tienda publica. La vitrina pública firma enlaces sin
cuenta: no debe poder firmar nada de una clienta, y borrar a una clienta (Ley 29733, derecho de
supresión) tiene que poder hacerse sin buscar archivo por archivo. El dueño aprobó la organización
el 28 nov; los buckets `gestoria`, `gestoria-attachments` y `gestoria-backups` ya existen en R2,
privados, y `gestoria-medios` se borró. No hay tiendas de verdad, solo la demo.

## Decisión y motivo

1. **Dos buckets, según de quién es el dato**, con un mismo token de R2 («Object Read & Write»
   solo de esos dos) y la misma `GESTORIA_S3_ENDPOINT`:
   - `gestoria` (`GESTORIA_S3_BUCKET`): lo de la tienda. La vitrina pública firma solo de aquí.
   - `gestoria-attachments` (`GESTORIA_S3_ATTACHMENTS_BUCKET`): lo de las clientas. Nunca se firma:
     lo sirve el servidor a quien tiene permiso sobre esa conversación o ese pedido.
   El adaptador (`archivos.ts`) da un `Storage` por bucket y cada uno rechaza la clave del otro:
   un error de código no puede poner ni firmar lo de una clienta en el bucket de la vitrina.
2. **Las claves, en un solo módulo** (`claves.ts`), en inglés y en kebab-case:

   ```
   gestoria/
     stores/{tienda}/brand/logo/{id}
     stores/{tienda}/brand/cover/{id}
     stores/{tienda}/payment-methods/{medio}/qr/{id}
     stores/{tienda}/products/{producto}/photos/{foto}/original|thumbnail|storefront|whatsapp
     stores/{tienda}/products/{producto}/photos/{foto}/cutouts/{propuesta}/thumbnail|storefront|whatsapp|original
     stores/{tienda}/products/{producto}/videos/{video}/original|poster
     stores/{tienda}/imports/{carga}/photos/{foto}/original|thumbnail|storefront|whatsapp
     stores/{tienda}/members/{persona}/avatar/{id}            (solo la clave: hoy no hay foto)

   gestoria-attachments/
     stores/{tienda}/customers/{ficha}/avatar/{id}            (solo la clave: hoy no hay foto)
     stores/{tienda}/customers/{ficha}/messages/{mensaje}/{foto}
     stores/{tienda}/customers/{ficha}/payments/{pago}/receipt/{id}
     stores/{tienda}/conversations/{conversación}/messages/{mensaje}/{foto}
     stores/{tienda}/orders/{pedido}/payments/{pago}/receipt/{id}
     stores/{tienda}/customers/{ficha}/returns/{caso}/photos/{foto}   (la falla y el recojo de un
                                       cambio o devolución; sin ficha: orders/{pedido}/returns/…)
     stores/{tienda}/tests/{conversación}/messages/{mensaje}/{foto}
     stores/{tienda}/tests/{conversación}/payments/{pago}/receipt/{id}
   ```

   - **La carpeta es de la ficha propia**, no de la raíz de una unión: unir y separar fichas no
     mueve archivos. Borrar a una clienta es borrar su carpeta y las de las fichas unidas a ella.
   - **Lo que todavía no tiene clienta no se inventa.** Quien escribió y aún no compró no tiene
     ficha, y nunca se la busca por el teléfono (persona única): su foto va a
     `conversations/<id>`. Una conversación cuyos pedidos son de fichas de familias distintas
     (quien escribe puede no ser la clienta) también. El pago de un pedido sin ficha (los de antes
     de Clientes) va a `orders/<id>`. Lo de «Probar a Sofi» va a `tests/<conversación>`: no es de
     ninguna clienta, y es del equipo que prueba. Todo esto en el bucket de las clientas: son datos
     de una persona aunque no tengan ficha. Borrar una conversación borra sus fotos (`media_trash`).
   - **Una copia `storefront` para la ficha y la vitrina**, no dos (`detail` y `storefront`): son
     del mismo tamaño (1600 px) y otra igual solo pesaría el doble.
   - **El video, una sola vez** (`original`): llega listo para WhatsApp y el servidor no lo vuelve
     a armar (ADR 0236), así que la copia de WhatsApp sería el mismo archivo.
3. **Lo que estaba en la base sale de la base.** Cada tabla gana su clave (`object_key`,
   `photo_key`) y los bytes pasan a opcionales, con una sola de las dos por fila. La aplicación ya
   no puede escribir bytes (reglas de la base); lo que escribe el sistema, tampoco (código). La
   huella de la captura (`photo_sha256`), que calculaba la base con los bytes, pasa a columna normal
   (conserva lo calculado y su índice) y la calcula el servidor; la foto de la clienta gana la suya
   (`sha256`): así la captura repetida se sigue avisando sin bajar ninguna imagen.
4. **La mudanza es sola e idempotente** (`mudanza.ts`, `moveStoredFiles`): al arrancar y cada
   minuto, con el dueño de la base y en un solo servidor a la vez, sube unas pocas filas de cada
   tabla y, recién entonces, vacía sus bytes en la misma fila (si nadie la cambió mientras tanto;
   si no, borra lo subido). Mientras tanto todo se sigue viendo desde la base. Los bytes se borran
   en otra entrega, cuando ninguna imagen del servidor los lea (`migrate` corre antes de levantar
   la API y la anterior todavía los lee).
5. **Las claves de antes pasan al inglés en la base** (migración 0087). Sus archivos estaban en
   `gestoria-medios`, que ya no existe: no hay nada que copiar. La demo se siembra otra vez.
6. **El respaldo es solo de la base**, en su propio bucket (`gestoria-backups`) y con su propio
   token: `database/<yyyy-mm-dd>T<hhmmss>Z.dump`, restaurado antes de subirse y con la retención de
   14, en el mismo servicio `backup` de las clínicas (`GESTORIA_BACKUP_BUCKET`,
   `GESTORIA_BACKUP_S3_ENDPOINT`, `GESTORIA_BACKUP_S3_ACCESS_KEY`, `GESTORIA_BACKUP_S3_SECRET_KEY`;
   sin ellas, como antes, en `gestoria/` del bucket de las clínicas). **Los archivos de los buckets
   no se respaldan por ahora** (decisión del dueño, 28 nov): perder el bucket pierde fotos y
   capturas, no pedidos ni pagos.

## Alternativas descartadas

- **Un solo bucket con carpetas.** La vitrina firmaría del mismo bucket que guarda lo de las
  clientas: un error de clave bastaría para publicar una captura de pago.
- **La carpeta por la raíz de la unión de fichas.** Separar dos fichas obligaría a mover archivos.
- **Buscar la ficha por el teléfono** para la foto de quien todavía no compró. Rompe la persona
  única.
- **Firmar también lo de las clientas** (enlace de 10 minutos en la app). Servirlo desde el servidor
  después del permiso no deja un enlace que se pueda reenviar.
- **Mudar dentro de la migración.** La migración no llega al bucket; y con los bytes borrados la
  imagen anterior del servidor fallaría mientras se despliega.
- **Respaldar los buckets.** Lo decide el dueño más adelante (costo y retención de R2).

## Consecuencias

- La base y su respaldo ya no cargan imágenes; los bytes de antes se borran en otra entrega.
- Borrar a una clienta (cuando exista la operación) es borrar `customers/<ficha>/` de cada ficha de
  su familia, más las conversaciones sin ficha que sean de ella.
- Sin `GESTORIA_S3_*` no se sube nada (503 `MEDIA_OFF`) y la foto que llega por WhatsApp no se
  guarda: Sofi sabe que mandó una foto que no pudo ver.
- Revisar si el plan de R2 alcanza, y respaldar los buckets si el dueño lo decide.

## Referencias

- `gestoria/apps/api/src/claves.ts`, `archivos.ts`, `adjuntos.ts`, `mudanza.ts`, `medios.ts`.
- `gestoria/packages/db/drizzle/0087_los_archivos_en_dos_buckets.sql` y
  `0088_reglas_archivos_en_dos_buckets.sql`.
- `infra/prod/backup/backup.sh`, `docs/deployment.md`.
- ADR 0236 (las fotos y los videos fuera de la base), ADR 0001 (persona única), ADR 0203
  (gestorIA es otro sistema).
