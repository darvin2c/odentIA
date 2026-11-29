# Valores guardados en inglés: pedidos, pagos, entrega, catálogo, carga e IA de fotos

Diccionario de esta área (columna → antes → ahora). Lo aplica `pedidos.sql` a las filas existentes y `schema.ts` a las reglas CHECK. Lo que no aparece (por ejemplo `link` en la forma de cobro, `yape`, `plin`, `pos`) no cambia.

| Columna | Antes | Ahora |
| --- | --- | --- |
| `sale_order.state` | `por_pagar` | `to_pay` |
| `sale_order.state` | `por_confirmar` | `to_confirm` |
| `sale_order.state` | `por_salir` | `to_ship` |
| `sale_order.state` | `en_camino` | `on_the_way` |
| `sale_order.state` | `entregado` | `delivered` |
| `sale_order.state` | `anulado` | `cancelled` |
| `sale_order.channel` | `otro` | `other` |
| `sale_order.payment_collection` | `comprobante` | `proof` |
| `sale_order.payment_collection` | `al_recibir` | `on_delivery` |
| `store_payment_method.collection` | `comprobante` | `proof` |
| `store_payment_method.collection` | `al_recibir` | `on_delivery` |
| `order_payment.kind` | `comprobante` | `proof` |
| `order_payment.kind` | `al_recibir` | `on_delivery` |
| `store_payment_method.kind` | `transferencia` | `transfer` |
| `store_payment_method.kind` | `efectivo` | `cash` |
| `store_payment_method.kind` | `otro` | `other` |
| `order_payment.status` | `por_confirmar` | `to_confirm` |
| `order_payment.status` | `confirmado` | `confirmed` |
| `order_payment.status` | `no_coincide` | `mismatch` |
| `order_payment_check.outcome` | `leida` | `read` |
| `order_payment_check.outcome` | `no_se_pudo` | `unreadable` |
| `order_event.action` | `creado` | `created` |
| `order_event.action` | `comprobante` | `proof` |
| `order_event.action` | `pago_confirmado` | `payment_confirmed` |
| `order_event.action` | `pago_no_coincide` | `payment_mismatch` |
| `order_event.action` | `pago_link` | `payment_link` |
| `order_event.action` | `salio` | `shipped` |
| `order_event.action` | `entregado` | `delivered` |
| `order_event.action` | `anulado` | `cancelled` |
| `order_event.action` | `aviso` | `notice` |
| `order_event.action` | `cambiado` | `changed` |
| `order_event.action` | `no_entregado` | `not_delivered` |
| `order_event.action` | `reprogramado` | `rescheduled` |
| `order_event.action` | `pago_deshecho` | `payment_undone` |
| `order_event.action` | `repartidor` | `courier` |
| `order_event.action` | `envio` | `shipping` |
| `order_event.action` | `cambio` | `exchange` |
| `order_event.action` | `dinero_devuelto` | `money_refunded` |
| `order_event.action` | `pago_corregido` | `payment_corrected` |
| `store_delivery_method.cost` | `gratis` | `free` |
| `store_delivery_method.cost` | `fijo` | `fixed` |
| `store_delivery_method.cost` | `por_zona` | `by_zone` |
| `store_delivery_method.cost` | `se_acuerda` | `negotiated` |
| `store_delivery_method.ready_in` | `dia_siguiente` | `next_day` |
| `store_delivery_method.freight` | `al_recoger` | `on_pickup` |
| `store_delivery_method.freight` | `antes` | `upfront` |
| `store_payment_link.mode` | `prueba` | `test` |
| `store_payment_link.mode` | `real` | `live` |
| `store_payment_link.connected_with` | `cuenta` | `account` |
| `store_payment_link.connected_with` | `claves` | `keys` |
| `store_payment_link_attempt.mode` | `prueba` | `test` |
| `store_payment_link_attempt.mode` | `real` | `live` |
| `stock_movement.kind` | `entrada` | `entry` |
| `stock_movement.kind` | `venta` | `sale` |
| `stock_movement.kind` | `anulacion` | `cancellation` |
| `stock_movement.kind` | `ajuste` | `adjustment` |
| `stock_movement.kind` | `devolucion` | `return` |
| `product.status` | `encargo` | `made_to_order` |
| `product.status` | `cupo` | `limited_capacity` |
| `product.status` | `preventa` | `presale` |
| `product.status` | `liquidacion` | `clearance` |
| `product.status` | `no_se_vende` | `discontinued` |
| `product.rubro` | `calzado` | `footwear` |
| `product.rubro` | `ropa` | `clothing` |
| `product.rubro` | `cosmetica` | `cosmetics` |
| `product.rubro` | `tecnologia` | `technology` |
| `product.rubro` | `hogar` | `home` |
| `store_template_field.rubro` | `calzado` | `footwear` |
| `store_template_field.rubro` | `ropa` | `clothing` |
| `store_template_field.rubro` | `cosmetica` | `cosmetics` |
| `store_template_field.rubro` | `tecnologia` | `technology` |
| `store_template_field.rubro` | `hogar` | `home` |
| `store_template_field.type` | `opcion` | `option` |
| `store_template_field.type` | `numero` | `number` |
| `store_template_field.type` | `texto` | `text` |
| `store_template_field.type` | `por_talla` | `by_size` |
| `store_template_field.type` | `tabla` | `table` |
| `store_template_field.type` | `fecha` | `date` |
| `product_link.kind` | `parecido` | `similar` |
| `product_link.kind` | `combina` | `matches` |
| `product_event.action` | `creado` | `created` |
| `product_event.action` | `cambiado` | `changed` |
| `product_event.action` | `cuadricula` | `grid` |
| `product_event.action` | `foto` | `photo` |
| `product_event.action` | `pregunta` | `question` |
| `bulk_load.state` | `abierta` | `open` |
| `bulk_load.state` | `creada` | `created` |
| `bulk_load.state` | `descartada` | `discarded` |
| `bulk_load_item.state` | `revisar` | `to_review` |
| `bulk_load_item.state` | `listo` | `ready` |
| `bulk_load_item.state` | `quitado` | `removed` |
| `ai_look.kind` | `producto` | `product` |
| `ai_look.kind` | `carga_producto` | `bulk_item` |
| `ai_look.kind` | `carga` | `bulk_load` |
| `ai_look.kind` | `texto` | `text` |
| `ai_look.state` | `mirando` | `looking` |
| `ai_look.state` | `lista` | `done` |
| `ai_look.state` | `fallo` | `failed` |
| `ai_proposal.state` | `propuesta` | `proposed` |
| `ai_proposal.state` | `usada` | `used` |
| `ai_proposal.state` | `cambiada` | `changed` |
| `ai_proposal.state` | `descartada` | `discarded` |
| `product_photo.cutout` | `propuesta` | `proposed` |
| `product_photo.cutout` | `usada` | `used` |
| `store_image.kind` | `portada` | `cover` |
| `store_delivery_method.zones[].lead` (jsonb) | `hoy` | `today` |
| `store_delivery_method.zones[].lead` (jsonb) | `manana` | `tomorrow` |
| `store_delivery_method.zones[].lead` (jsonb) | `dias` | `days` |

## Permisos de la API (`apps/api/src/permissions.ts`)

No se guardan en la base: van en el código, en `help.ts` y `notices.ts` (`needs`, `opens`) y en la web (`store.permissions`). `plan` no cambia.

| Antes | Ahora |
| --- | --- |
| `tienda.ver` | `store.view` |
| `equipo.ver` | `team.view` |
| `equipo.gestionar` | `team.manage` |
| `configuracion` | `settings` |
| `catalogo.ver` | `catalog.view` |
| `costos.ver` | `costs.view` |
| `reportes.ver` | `reports.view` |
| `ventas.atender` | `sales.handle` |
| `pagos.confirmar` | `payments.confirm` |
| `entregas` | `deliveries` |
| `ayuda.pedir` | `help.request` |
| `caja` | `cash` |
| `avisos.recibir` | `notices.receive` |
| `argos.decidir` | `argos.decide` |

## Notas

- Se reutilizan los valores de `url-params.ts`: `to_pay`, `to_confirm`, `delivered`, `cancelled`, `test`, `live`. En las direcciones, el valor de antes (`por_confirmar`, `por_pagar`, `prueba`, `real`) sigue valiendo: `apps/api/src/url-params.ts` lo lee como el de ahora (`RENAMED`) y `apps/app/src/lib/url-params.ts` conserva su tabla.
- Las partes de la API que no cambian de nombre: las rutas, los campos JSON y los avisos al cliente (`order_event.detail.tipo`, que no es una columna con reglas).
- Fuera de esta área, con valores en español que se quedan: `conversation.channel = 'prueba'`, los estados de los envíos de Argos (`entregado`, `leido`…), `price_sensitivity = 'liquidacion'`, los tipos de campaña de Argos (`combina`, `liquidacion`), `photo_look.kind` (`no_se_pudo`), los avisos al celular (`no_entregado` como `push_kind`) y `SupportEnding = 'salio'`.
- Lo que `pedidos.sql` no toca: el texto libre dentro de `order_event.detail` y de `product_event.changes` (por ejemplo, el `from`/`to` de un cambio de `status` o `rubro` de antes queda como se escribió).
