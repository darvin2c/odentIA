# Valores guardados en inglés: diccionarios

Los tres diccionarios de abajo (pedidos, conversaciones, tienda) los aplica una sola migración: `drizzle/0089_datos_en_ingles.sql`.

# Valores guardados en inglés: pedidos, pagos, entrega, catálogo, carga e IA de fotos

Diccionario de esta área (columna → antes → ahora). Lo aplica la migración `0089_datos_en_ingles.sql` a las filas existentes y `schema.ts` a las reglas CHECK. Lo que no aparece (por ejemplo `link` en la forma de cobro, `yape`, `plin`, `pos`) no cambia.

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

- Se reutilizan los valores de `url-params.ts`: `to_pay`, `to_confirm`, `delivered`, `cancelled`, `test`, `live`. En las direcciones, el valor de antes (`por_confirmar`, `por_pagar`, `prueba`, `real`) sigue valiendo: `apps/api/src/url-params.ts` lo lee como el de ahora y `apps/app/src/lib/url-params.ts` conserva su tabla.
- Las partes de la API que no cambian de nombre: las rutas, los campos JSON y los avisos al cliente (`order_event.detail.tipo`, que no es una columna con reglas).
- Fuera de esta área, con valores en español que se quedan: `conversation.channel = 'prueba'`, los estados de los envíos de Argos (`entregado`, `leido`…), `price_sensitivity = 'liquidacion'`, los tipos de campaña de Argos (`combina`, `liquidacion`), `photo_look.kind` (`no_se_pudo`), los avisos al celular (`no_entregado` como `push_kind`) y `SupportEnding = 'salio'`.
- Lo que la migración `0089_datos_en_ingles.sql` no toca: el texto libre dentro de `order_event.detail` y de `product_event.changes` (por ejemplo, el `from`/`to` de un cambio de `status` o `rubro` de antes queda como se escribió).

# Valores guardados en inglés: conversaciones, perfil de la clienta, Argos y Sofi

Diccionario por columna. Lo aplica la migración `0089_datos_en_ingles.sql` (CHECK, filas, reglas con valores y
`detail` de los mensajes). Los valores de los pedidos (`por_pagar`, `comprobante`…) son de otra
área. «Antes → ahora». Lo que no cambia se anota como «igual».

| Tabla.columna | Valores |
| --- | --- |
| conversation.channel | prueba → test (whatsapp, instagram, messenger: igual) |
| conversation.handler | persona → person (sofi: igual, es un nombre) |
| conversation_message.author | cliente → customer, persona → person (sofi: igual) |
| conversation_message.delivery | prueba → test, sin_enviar → unsent |
| conversation_message.follow_up y argos_brief.action y argos_action_setting.action | pago → payment, gracias → thanks, volvio → back_in_stock, volver → come_back, carrito → cart, combina → pairs_with, recompra → repurchase, cumpleanos → birthday, vip (igual), recuperar → win_back, despertar → wake_up, nuevo → new, liquidacion → clearance. `payment`, `thanks`, `back_in_stock` y `come_back` solo existen en `follow_up` |
| conversation_photo_look.kind | pago → payment, producto → product, ninguno → none, no_se_pudo → unreadable |
| whatsapp_send.state | enviando → sending, enviado → sent, rechazado → rejected, en_duda → in_doubt, fuera_de_plazo → out_of_window |
| agent_gap.outcome | respondida → answered, quitada → removed |
| customer_fact.key | medida → measure, distrito → district, cumpleanos → birthday, canal → channel, gustos → tastes (instagram: igual) |
| customer_fact.source | pedido → order, respuesta → reply, tienda → store (chat: igual) |
| customer_consent.state | si → yes, baja → unsubscribed (no: igual) |
| customer_consent.channel | prueba → test |
| customer_profile.segment | frecuente → frequent, nueva → new, riesgo → at_risk, dormida → dormant, perdida → lost, sin_compras → no_purchases (vip: igual). Los mismos de `url-params.ts` |
| customer_profile.price_sensitivity | rebaja → discount, liquidacion → clearance |
| customer_event.action | unida → merged, separada → split, distintas → distinct |
| customer_group.filters (claves) | grupo → segment, medida → measure, categoria → category, distrito → district, promociones → promotions, orden → sort (q: igual) |
| customer_group.filters (valores) | segment: los de `customer_profile.segment`; promotions: si → yes (no: igual); sort: reciente → recent, -reciente → -recent, gasto → spent, -gasto → -spent |
| store_agent.tone | cercana → friendly, directa → direct (formal: igual) |
| store_agent.address | tu → informal, usted → formal |
| store_agent.emojis | ninguno → none, pocos → few |
| argos_action_setting.mode | solo → auto, permiso → permission, pausa → paused |
| argos_brief.state | planeado → planned, espera_permiso → waiting_permission, espera_presupuesto → waiting_budget, escrito → written, cerrado → closed, descartado → discarded |
| argos_brief.send_state | en_cola → queued, enviado → sent, entregado → delivered, leido → read, fallido → failed |
| argos_brief.waits_for | permiso → permission, presupuesto → budget |

## Herramientas de Sofi (`apps/api/src/sofi/tools.ts`)

Los nombres que ve el modelo y los que se guardan en `conversation_message.detail.tools[].name`:
buscar_productos → search_products, cotizar → quote, armar_pedido → build_order, link_de_pago →
payment_link, anotar_pago → record_payment, ver_envio → view_shipping, ver_pedidos → view_orders,
avisar_cuando_vuelva → notify_when_back, pasar_a_persona → hand_off_to_person, leer_lo_que_sabe →
read_knowledge, mandar_foto → send_photo, anotar_pregunta → record_question, anotar_permiso →
record_consent, anotar_baja → record_unsubscribe. El argumento `respuesta` de `record_consent`
pasa de si/no a yes/no. Las descripciones y el prompt siguen en español.

## Claves de argumentos y resultados de las herramientas

Solo viajan entre el modelo y el servidor: no se guardan en `detail` (allí va solo `tools[].name` y
`ok`), así que el SQL no las toca. Argumentos: variante_id → variant_id, cantidad → quantity,
precio_unitario → unit_price, regalo → gift, lineas → lines, entrega_id → delivery_id, distrito →
district, zona → zone, costo_envio → shipping_cost, envio_cobrado → shipping_charged, pago_id →
payment_id, nombre → name, telefono → phone, direccion → address, notas → notes, agencia → agency,
destino → destination, recoge_nombre → pickup_name, recoge_dni → pickup_id, texto → text, pedido →
order, monto → amount, operacion → operation, con_la_foto → with_photo, motivo → reason, pregunta →
question, preguntas → questions, producto_id → product_id, cita → quote. Resultados: precio → price,
nota → note, ojo → warning, problema → problem, estado → status, pedidos → orders, productos →
products, variantes → variants, opciones → options, plazo → deadline, por_agencia → by_agency,
puede_ofrecer → can_offer, preguntas_respondidas → answered_questions, y el resto por el mismo
criterio (ver `tools.ts`). Las claves de lo que se guarda en `detail` aparte de las herramientas
(`oferta`, `frenado`, `carrito`, `medios`) siguen en español: pendiente.

## Otros valores en inglés (no se guardan)

- Resultado de cada encargo (`BriefResult`): compro → bought, respondio → replied, sin_respuesta →
  no_reply, baja → unsubscribed, en_cola → queued, sin_enviar → unsent, planeado → planned, espera →
  waiting, descartado → discarded.
- Estado de la respuesta de Sofi: respondio → replied, persona → person, apagada → off, nada →
  nothing, ocupada → busy, sin_modelo → no_model, detenida → stopped, fuera_de_horario →
  outside_hours.
- Decisión de Argos en la web: si/quitar → approve/remove (las rutas ya eran `approve` y `remove`).
- Ids de columna de Clientes y de Argos en la web.
- `PATCH /argos/campaigns/:action` acepta también el nombre viejo (carrito, combina…) por un
  despliegue.

## Sin cambio a propósito

- Las plantillas de Meta (`sofi_carrito`, `sofi_combina`…): son nombres aprobados por Meta.

## Las reglas que se vuelven a crear en el SQL

`conversation_create` (channel = 'test'), `customer_fact_create` y `customer_fact_store_wins`
(source = 'store'), `customer_consent_create` (author = 'customer'), `argos_brief_change`
(state IN ('planned', 'discarded')). La función `argos_brief_person_change` no lleva valores y no
cambia.

# Diccionario: la tienda y el acuerdo con la administración

Los valores guardados que pasan a inglés. El SQL que los cambia en la base está en la migración `0089_datos_en_ingles.sql`.

## account_copy.state
| Antes | Ahora |
| --- | --- |
| activa | active |
| bloqueada | blocked |
| cerrada | closed |

## store.failed_trip
| Antes | Ahora |
| --- | --- |
| primera_tienda | first_store |
| clienta | customer |
| tienda | store |

## store_event.action
| Antes | Ahora |
| --- | --- |
| tienda.creada | store.created |
| invitacion.creada / anulada / aceptada / enviada | invitation.created / canceled / accepted / sent |
| equipo.rol / equipo.quitado | team.role / team.removed |
| cuenta.cerrada | account.closed |
| configuracion.pago / entrega / sofi / tienda / marca / whatsapp | settings.payment / delivery / sofi / store / brand / whatsapp |
| catalogo.producto / hoja / plantilla / carga | catalog.product / sheet / template / bulk_load |
| soporte.pedido / aceptado / rechazado / quitado / entro / salio | support.requested / accepted / rejected / removed / entered / left |
| repartidor.agregado / cambiado / quitado | courier.added / changed / removed |

## store_support_access.state
| Antes | Ahora |
| --- | --- |
| pedido | requested |
| aceptado | accepted |
| rechazado | rejected |
| quitado | removed |

## store_setup.skipped (los pasos de «Primeros pasos»)
| Antes | Ahora |
| --- | --- |
| datos | details |
| catalogo | catalog |
| pagos | payments |
| entregas | deliveries |
| chats | chats |
| sofi | sofi |
| equipo | team |

## push_choice.kinds (los avisos al celular)
| Antes | Ahora |
| --- | --- |
| pagos | payments |
| chats | chats |
| no_entregado | undelivered |
| sofi_pedido | sofi_order |
| dinero | money |
| preguntas | questions |

Los temas del servicio de push y las etiquetas de la notificación siguen el nombre nuevo (`undelivered-…`, `questions:<tienda>`).

## El acuerdo (`@odentia/contract`, `contract_outbox.type`)
| Antes | Ahora |
| --- | --- |
| aviso `cuenta.abierta` | `account.opened` |
| aviso `uso.contado` | `usage.counted` |
| aviso `soporte.pedido` | `support.requested` |
| aviso `pago.comprobante` | `payment.receipt` |
| aviso `equipo.cambiado` | `team.changed` |
| `USAGE_OUTCOMES` atendida / pedido | attended / order |
| `USAGE_KINDS` conversacion / ia_fotos | conversation / photo_ai |
| `SUPPORT_KINDS` pregunta / problema / cobro | question / problem / billing |
| estado de la cuenta prueba / activa / gracia / restringida / pausada / cancelada / sin_suscripcion | trial / active / grace / restricted / paused / canceled / no_subscription |

La clave de «no avisar dos veces» de la bandeja pasa de `uso:<conversación>:<inicio>:<resultado>` a `usage:…:attended|order`, y de `ia_fotos:<id>` a `photo_ai:<id>`.

## Lo que pide la administración (`adminRequest`, `contract_request_receipt`)
| Antes | Ahora |
| --- | --- |
| cuenta.abrir | account.open |
| soporte.entrar | support.enter |
| equipo.quitar | team.remove |
| resultado hecho / fallo | done / failed |

## Compatibilidad (un despliegue)
- Quien recibe acepta los nombres de antes y los pasa al inglés: `appEvent` y `accountState` (`shared/packages/contract/src/messages.ts`, `normalizeLegacyAppEvent` / `normalizeLegacyAccountState`). Quien envía manda solo inglés.
- Avisos al celular: `normalizePushKinds` (`gestoria/apps/api/src/notices.ts`) lee lo guardado y lo que mande una pantalla abierta antes de actualizar.
- La Ayuda compartida sigue mandando `pregunta` / `problema` a `/help/requests`; la API los acepta y los manda al acuerdo como `question` / `problem`.
- Pedidos de la administración: la app (`adminRequest`) acepta los tipos de antes, y la administración (`adminRequestResult`) acepta `hecho` / `fallo`. gestorIA contesta `done` / `failed`; lo ya guardado en `contract_request_receipt` se lee igual.
- En la 0089, los tipos y estados internos de los casos de la administración mantienen su vocabulario propio.


# Diccionario de Pedidos y Despachos, cambios y devoluciones y Reparto (migraciones 0098 a 0119)

Estas migraciones nunca llegaron a producción: nacen ya con los valores en inglés (no hay filas que
mudar). `src/english-values.test.ts` comprueba que no vuelva un valor de antes.

| Dónde | Antes → ahora |
| --- | --- |
| `stock_movement.kind` | danado → damaged, garantia → warranty |
| `sale_order_return.outcome` | vender → sellable, danado → damaged, garantia → warranty |
| `order_refund.status` | en_curso → in_progress, hecha → done, rechazada → rejected |
| `order_event.action` | preparando → preparing, empacado → packed, empaque_deshecho → packing_undone, cobro_resto → balance_request, vuelta → return_case, paga_con → pays_with, en_tienda → back_at_store, cobro_antes → payment_reminder, cargo_perdonado → charge_waived |
| `order_event.auto_key` (prefijos) | preparando → preparing (sin-dia → no-day), recordatorio → reminder, aviso_resto → rest_notice, cobro_resto → balance_request, antes → before_delivery, aviso_antes → before_notice |
| `store_event.action` | repartidor.invitado → courier.invited, repartidor.unido → courier.joined, repartidor.dejo → courier.left |
| `push_choice.kinds` | equipo → team |
| `push_device.app` | tienda → store, reparto → courier |
| `push_notice.kind` / `outcome` | asignada → assigned, cambiada → changed, quitada → removed, unio → joined / enviado → sent, duda → in_doubt, sin_celular → no_device, omitido → skipped |
| `courier_action.kind` | salio → shipped, entregado → delivered, captura → proof, agencia → agency, recogido → picked_up, no_entregado → not_delivered |
| `return_case` | kind: cambio → exchange, devolucion → return; motive: chica → too_small, grande → too_big, falla → fault, no_quiere → unwanted, otro_modelo → other_model; way: recojo → pickup, tienda → store, agencia → agency; state: solicitado → requested, aprobado → approved, rechazado → rejected, recibido → received, revisado → reviewed, cerrado → closed; wants: medio → original_method, saldo → store_credit; refund_attempt: enviando → sending, en_duda → in_doubt, rechazada → rejected |
| `return_case_photo.kind` | falla → fault, recojo → pickup |
| `store_return_policy` | rubro como `product.rubro`; refunds: si → yes, falla → fault; on_sale: solo_cambio → exchange_only; money y offer_first: medio → original_method, saldo → store_credit, elige → customer_choice; return_shipping: tienda → store, clienta → customer, falla → fault; refund_when: revisar → on_review, recoger → on_pickup, falla_foto → fault_photo; no_stock: otra_saldo_dev → other_credit_refund, saldo_otra_dev → credit_other_refund, otra_dev_saldo → other_refund_credit; not_exchanged: abierto → opened, interior → underwear, medida → custom_made, sello → broken_seal |
| `return_case.terms` (jsonb) | outside.code: plazo → past_deadline, sin_cambios → no_exchanges, sin_devoluciones → no_refunds, solo_falla → fault_only, no_se_cambia → not_exchangeable, oferta_no → no_on_sale, oferta_solo_cambio → sale_exchange_only, como → way_not_allowed; noStock: otra → other |
| `product_fit_note` | motive: chica → too_small, grande → too_big; outcome: aprobada → approved, descartada → discarded |
| `store_on_delivery_policy.advance` | nada → none, envio → shipping, mitad → half |
| `order_charge.kind` / `order_photo.kind` | viaje → trip / agencia → agency |
| aviso (`order_event.detail.kind`, antes `tipo`) | resumen → summary, cambiado → changed, cambio → exchange, vuelta → return_case, recordatorio → reminder, resto → rest, antes → before_delivery, reprogramado → rescheduled, no_entregado → not_delivered |
| `order_event.detail` (claves nuevas) | paso → step, caso → caseId, pago → paymentId, cobrarResto → collectRest, enLaPuerta → atDoor, anotado → noted, clave → key, dijo → said, repite → repeated, cargo → charge, sinRepartidor → noCourier, porque → why, solo → auto, resto → rest, saldoAFavor → storeCredit, adelanto → advance, pagaCon → paysWith, pagoCon → paidWith, vuelto → change, alRecibirFueraDeRegla → onDeliveryOutsideRule, desempacado → unpacked, pasarela → gateway, cita → quote, excepcion → exception, sola → alone, como → how, revision → review, que → item, tema → topic, resuelto → resolution, cupoPorFranja → perSlot |
| Permiso de la API | reparto → courier.deliver |
| Herramientas de Sofi | ver_politica → view_policy, pedir_cambio → request_return, anotar_reclamo → record_complaint, sumar_al_tema → add_to_topic |
## Detalles de eventos y catálogo

La 0092 traduce las claves de los eventos de tienda y pedido y los mensajes de Sofi. Ante dos claves equivalentes con datos distintos, aborta la transacción. La 0093 copia las columnas del rubro a industry e industry_data y traduce los campos de propuesta. Los sufijos de campos propios y los textos de cada tienda conservan su contenido.

En la base de la administración, la 0166 copia el tipo y resultado del pedido a request_type y request_status. Un disparador conserva el mismo valor en las dos versiones durante el despliegue. Las columnas anteriores quedan para su retirada posterior.

Las claves viejas de `order_event.detail` y `store_event.detail` que traen las migraciones de main (0092: `tipo → kind`, `texto → text`, `monto → amountCents`, `medio → methodName`, `motivo → reason`, `cobrado → collectedCents`, `repartidor → courier`, `pedido → order`…) mandan sobre las de esta serie. Las claves que nacieron aquí y no existían en main: `vuelve: true` de «No se entregó» → `back`, `recibio` (el «Recibí» de Caja) → `handoverId`, `antes: true` del aviso de pagar antes → `prepaid`, y de los feriados `feriado/nombre/quitado → holiday/name/removed`.
