# Valores guardados en inglés: conversaciones, perfil de la clienta, Argos y Sofi

Diccionario por columna. Lo aplica `conversaciones.sql` (CHECK, filas, reglas con valores y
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

## Sin cambio a propósito

- Las plantillas de Meta (`sofi_carrito`, `sofi_combina`…): son nombres aprobados por Meta.
- Los resultados derivados que no se guardan (`BriefResult`: compro, sin_enviar, en_cola, espera…)
  y el estado de la respuesta de Sofi (`persona`, `apagada`…): son de la pantalla, no de la base.
- Los argumentos y resultados de las herramientas (`variante_id`, `cantidad`, `lineas`…) siguen en
  español: pendiente, ver el reporte.

## Las reglas que se vuelven a crear en el SQL

`conversation_create` (channel = 'test'), `customer_fact_create` y `customer_fact_store_wins`
(source = 'store'), `customer_consent_create` (author = 'customer'), `argos_brief_change`
(state IN ('planned', 'discarded')). La función `argos_brief_person_change` no lleva valores y no
cambia.
