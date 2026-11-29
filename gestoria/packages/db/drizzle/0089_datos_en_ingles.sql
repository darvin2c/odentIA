-- Los valores guardados de gestorIA pasan a inglés (diccionarios en `rename/README.md`).
-- Una sola migración, en este orden: se sueltan las reglas CHECK y el índice parcial que llevan los
-- valores de antes, se apagan los disparadores que frenarían el cambio, se pasan las filas (las
-- columnas, las zonas de reparto, los filtros de los grupos, la bandeja de salida del acuerdo con la
-- administración), se encienden otra vez, se cambian los valores por defecto, se vuelven a poner las
-- CHECK y el índice con los de ahora y se reemplazan las funciones, la vista del saldo y las reglas de
-- acceso (policies) que llevan los valores escritos. Las CHECK, los defaults y el índice son lo que
-- genera drizzle del esquema; lo demás es a mano.
-- `contract_outbox_create` la cambiaban pedidos (`ai_look.state`) y tienda (`usage.counted`,
-- `photo_ai`): aquí hay una sola definición con las dos cosas.

-- 1. Soltar las reglas CHECK y el índice parcial.
ALTER TABLE "account_copy" DROP CONSTRAINT "account_copy_state_check";--> statement-breakpoint
ALTER TABLE "agent_gap" DROP CONSTRAINT "agent_gap_closed_check";--> statement-breakpoint
ALTER TABLE "ai_look" DROP CONSTRAINT "ai_look_check";--> statement-breakpoint
ALTER TABLE "ai_proposal" DROP CONSTRAINT "ai_proposal_check";--> statement-breakpoint
ALTER TABLE "argos_action_setting" DROP CONSTRAINT "argos_action_setting_action_check";--> statement-breakpoint
ALTER TABLE "argos_action_setting" DROP CONSTRAINT "argos_action_setting_mode_check";--> statement-breakpoint
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_action_check";--> statement-breakpoint
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_state_check";--> statement-breakpoint
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_send_check";--> statement-breakpoint
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_wait_check";--> statement-breakpoint
ALTER TABLE "bulk_load" DROP CONSTRAINT "bulk_load_state_check";--> statement-breakpoint
ALTER TABLE "bulk_load_item" DROP CONSTRAINT "bulk_load_item_check";--> statement-breakpoint
ALTER TABLE "contract_outbox" DROP CONSTRAINT "contract_outbox_type_check";--> statement-breakpoint
ALTER TABLE "contract_outbox" DROP CONSTRAINT "contract_outbox_rejected_check";--> statement-breakpoint
ALTER TABLE "conversation" DROP CONSTRAINT "conversation_channel_check";--> statement-breakpoint
ALTER TABLE "conversation" DROP CONSTRAINT "conversation_handler_check";--> statement-breakpoint
ALTER TABLE "conversation" DROP CONSTRAINT "conversation_thread_check";--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_author_check";--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_external_check";--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_delivery_check";--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_follow_check";--> statement-breakpoint
ALTER TABLE "conversation_photo_look" DROP CONSTRAINT "conversation_photo_look_kind_check";--> statement-breakpoint
ALTER TABLE "conversation_photo_look" DROP CONSTRAINT "conversation_photo_look_product_check";--> statement-breakpoint
ALTER TABLE "customer_consent" DROP CONSTRAINT "customer_consent_state_check";--> statement-breakpoint
ALTER TABLE "customer_consent" DROP CONSTRAINT "customer_consent_channel_check";--> statement-breakpoint
ALTER TABLE "customer_event" DROP CONSTRAINT "customer_event_action_check";--> statement-breakpoint
ALTER TABLE "customer_fact" DROP CONSTRAINT "customer_fact_key_check";--> statement-breakpoint
ALTER TABLE "customer_fact" DROP CONSTRAINT "customer_fact_source_check";--> statement-breakpoint
ALTER TABLE "customer_fact" DROP CONSTRAINT "customer_fact_origin_check";--> statement-breakpoint
ALTER TABLE "customer_fact" DROP CONSTRAINT "customer_fact_birthday_check";--> statement-breakpoint
ALTER TABLE "customer_profile" DROP CONSTRAINT "customer_profile_segment_check";--> statement-breakpoint
ALTER TABLE "customer_profile" DROP CONSTRAINT "customer_profile_sensitivity_check";--> statement-breakpoint
ALTER TABLE "order_event" DROP CONSTRAINT "order_event_action_check";--> statement-breakpoint
ALTER TABLE "order_payment" DROP CONSTRAINT "order_payment_kind_check";--> statement-breakpoint
ALTER TABLE "order_payment" DROP CONSTRAINT "order_payment_status_check";--> statement-breakpoint
ALTER TABLE "order_payment" DROP CONSTRAINT "order_payment_reviewed_check";--> statement-breakpoint
ALTER TABLE "order_payment_check" DROP CONSTRAINT "order_payment_check_outcome_check";--> statement-breakpoint
ALTER TABLE "product" DROP CONSTRAINT "product_rubro_check";--> statement-breakpoint
ALTER TABLE "product" DROP CONSTRAINT "product_status_check";--> statement-breakpoint
ALTER TABLE "product_event" DROP CONSTRAINT "product_event_action_check";--> statement-breakpoint
ALTER TABLE "product_link" DROP CONSTRAINT "product_link_kind_check";--> statement-breakpoint
ALTER TABLE "product_photo" DROP CONSTRAINT "product_photo_where_check";--> statement-breakpoint
ALTER TABLE "push_choice" DROP CONSTRAINT "push_choice_kinds_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_state_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_channel_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_payment_collection_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_cancel_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_kind_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_sign_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_reason_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_cost_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_reference_check";--> statement-breakpoint
ALTER TABLE "store" DROP CONSTRAINT "store_failed_trip_check";--> statement-breakpoint
ALTER TABLE "store_agent" DROP CONSTRAINT "store_agent_choices_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT "store_delivery_method_cost_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT "store_delivery_method_price_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT "store_delivery_method_zones_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT "store_delivery_method_deal_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT "store_delivery_method_pickup_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT "store_delivery_method_agency_check";--> statement-breakpoint
ALTER TABLE "store_event" DROP CONSTRAINT "store_event_action_check";--> statement-breakpoint
ALTER TABLE "store_image" DROP CONSTRAINT "store_image_kind_check";--> statement-breakpoint
ALTER TABLE "store_payment_link" DROP CONSTRAINT "store_payment_link_mode_check";--> statement-breakpoint
ALTER TABLE "store_payment_link" DROP CONSTRAINT "store_payment_link_connected_with_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" DROP CONSTRAINT "store_payment_link_attempt_mode_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_collection_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_cash_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_kind_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_kind_type_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT "store_payment_method_kind_data_check";--> statement-breakpoint
ALTER TABLE "store_setup" DROP CONSTRAINT "store_setup_skipped_check";--> statement-breakpoint
ALTER TABLE "store_support_access" DROP CONSTRAINT "store_support_access_state_check";--> statement-breakpoint
ALTER TABLE "store_support_access" DROP CONSTRAINT "store_support_access_answer_check";--> statement-breakpoint
ALTER TABLE "store_template_field" DROP CONSTRAINT "store_template_field_rubro_check";--> statement-breakpoint
ALTER TABLE "store_template_field" DROP CONSTRAINT "store_template_field_own_check";--> statement-breakpoint
ALTER TABLE "whatsapp_send" DROP CONSTRAINT "whatsapp_send_state_check";--> statement-breakpoint
DROP INDEX "bulk_load_open_touched_idx";--> statement-breakpoint

-- 2. Apagar, mientras dura el cambio, los disparadores que lo frenarían o lo ensuciarían.
ALTER TABLE "order_payment" DISABLE TRIGGER order_payment_step;--> statement-breakpoint
ALTER TABLE "bulk_load_item" DISABLE TRIGGER bulk_load_item_touch;--> statement-breakpoint

-- 3. Pasar las filas.
UPDATE "sale_order" SET "state" = CASE "state" WHEN 'por_pagar' THEN 'to_pay' WHEN 'por_confirmar' THEN 'to_confirm' WHEN 'por_salir' THEN 'to_ship' WHEN 'en_camino' THEN 'on_the_way' WHEN 'entregado' THEN 'delivered' WHEN 'anulado' THEN 'cancelled' ELSE "state" END WHERE "state" IN ('por_pagar', 'por_confirmar', 'por_salir', 'en_camino', 'entregado', 'anulado');--> statement-breakpoint
UPDATE "sale_order" SET "channel" = CASE "channel" WHEN 'otro' THEN 'other' ELSE "channel" END WHERE "channel" IN ('otro');--> statement-breakpoint
UPDATE "sale_order" SET "payment_collection" = CASE "payment_collection" WHEN 'comprobante' THEN 'proof' WHEN 'al_recibir' THEN 'on_delivery' ELSE "payment_collection" END WHERE "payment_collection" IN ('comprobante', 'al_recibir');--> statement-breakpoint
UPDATE "store_payment_method" SET "collection" = CASE "collection" WHEN 'comprobante' THEN 'proof' WHEN 'al_recibir' THEN 'on_delivery' ELSE "collection" END WHERE "collection" IN ('comprobante', 'al_recibir');--> statement-breakpoint
UPDATE "order_payment" SET "kind" = CASE "kind" WHEN 'comprobante' THEN 'proof' WHEN 'al_recibir' THEN 'on_delivery' ELSE "kind" END WHERE "kind" IN ('comprobante', 'al_recibir');--> statement-breakpoint
UPDATE "store_payment_method" SET "kind" = CASE "kind" WHEN 'transferencia' THEN 'transfer' WHEN 'efectivo' THEN 'cash' WHEN 'otro' THEN 'other' ELSE "kind" END WHERE "kind" IN ('transferencia', 'efectivo', 'otro');--> statement-breakpoint
UPDATE "order_payment" SET "status" = CASE "status" WHEN 'por_confirmar' THEN 'to_confirm' WHEN 'confirmado' THEN 'confirmed' WHEN 'no_coincide' THEN 'mismatch' ELSE "status" END WHERE "status" IN ('por_confirmar', 'confirmado', 'no_coincide');--> statement-breakpoint
UPDATE "order_payment_check" SET "outcome" = CASE "outcome" WHEN 'leida' THEN 'read' WHEN 'no_se_pudo' THEN 'unreadable' ELSE "outcome" END WHERE "outcome" IN ('leida', 'no_se_pudo');--> statement-breakpoint
UPDATE "order_event" SET "action" = CASE "action" WHEN 'creado' THEN 'created' WHEN 'comprobante' THEN 'proof' WHEN 'pago_confirmado' THEN 'payment_confirmed' WHEN 'pago_no_coincide' THEN 'payment_mismatch' WHEN 'pago_link' THEN 'payment_link' WHEN 'salio' THEN 'shipped' WHEN 'entregado' THEN 'delivered' WHEN 'anulado' THEN 'cancelled' WHEN 'aviso' THEN 'notice' WHEN 'cambiado' THEN 'changed' WHEN 'no_entregado' THEN 'not_delivered' WHEN 'reprogramado' THEN 'rescheduled' WHEN 'pago_deshecho' THEN 'payment_undone' WHEN 'repartidor' THEN 'courier' WHEN 'envio' THEN 'shipping' WHEN 'cambio' THEN 'exchange' WHEN 'dinero_devuelto' THEN 'money_refunded' WHEN 'pago_corregido' THEN 'payment_corrected' ELSE "action" END WHERE "action" IN ('creado', 'comprobante', 'pago_confirmado', 'pago_no_coincide', 'pago_link', 'salio', 'entregado', 'anulado', 'aviso', 'cambiado', 'no_entregado', 'reprogramado', 'pago_deshecho', 'repartidor', 'envio', 'cambio', 'dinero_devuelto', 'pago_corregido');--> statement-breakpoint
UPDATE "store_delivery_method" SET "cost" = CASE "cost" WHEN 'gratis' THEN 'free' WHEN 'fijo' THEN 'fixed' WHEN 'por_zona' THEN 'by_zone' WHEN 'se_acuerda' THEN 'negotiated' ELSE "cost" END WHERE "cost" IN ('gratis', 'fijo', 'por_zona', 'se_acuerda');--> statement-breakpoint
UPDATE "store_delivery_method" SET "ready_in" = CASE "ready_in" WHEN 'dia_siguiente' THEN 'next_day' ELSE "ready_in" END WHERE "ready_in" IN ('dia_siguiente');--> statement-breakpoint
UPDATE "store_delivery_method" SET "freight" = CASE "freight" WHEN 'al_recoger' THEN 'on_pickup' WHEN 'antes' THEN 'upfront' ELSE "freight" END WHERE "freight" IN ('al_recoger', 'antes');--> statement-breakpoint
UPDATE "store_payment_link" SET "mode" = CASE "mode" WHEN 'prueba' THEN 'test' WHEN 'real' THEN 'live' ELSE "mode" END WHERE "mode" IN ('prueba', 'real');--> statement-breakpoint
UPDATE "store_payment_link" SET "connected_with" = CASE "connected_with" WHEN 'cuenta' THEN 'account' WHEN 'claves' THEN 'keys' ELSE "connected_with" END WHERE "connected_with" IN ('cuenta', 'claves');--> statement-breakpoint
UPDATE "store_payment_link_attempt" SET "mode" = CASE "mode" WHEN 'prueba' THEN 'test' WHEN 'real' THEN 'live' ELSE "mode" END WHERE "mode" IN ('prueba', 'real');--> statement-breakpoint
UPDATE "stock_movement" SET "kind" = CASE "kind" WHEN 'entrada' THEN 'entry' WHEN 'venta' THEN 'sale' WHEN 'anulacion' THEN 'cancellation' WHEN 'ajuste' THEN 'adjustment' WHEN 'devolucion' THEN 'return' ELSE "kind" END WHERE "kind" IN ('entrada', 'venta', 'anulacion', 'ajuste', 'devolucion');--> statement-breakpoint
UPDATE "product" SET "status" = CASE "status" WHEN 'encargo' THEN 'made_to_order' WHEN 'cupo' THEN 'limited_capacity' WHEN 'preventa' THEN 'presale' WHEN 'liquidacion' THEN 'clearance' WHEN 'no_se_vende' THEN 'discontinued' ELSE "status" END WHERE "status" IN ('encargo', 'cupo', 'preventa', 'liquidacion', 'no_se_vende');--> statement-breakpoint
UPDATE "product" SET "rubro" = CASE "rubro" WHEN 'calzado' THEN 'footwear' WHEN 'ropa' THEN 'clothing' WHEN 'cosmetica' THEN 'cosmetics' WHEN 'tecnologia' THEN 'technology' WHEN 'hogar' THEN 'home' ELSE "rubro" END WHERE "rubro" IN ('calzado', 'ropa', 'cosmetica', 'tecnologia', 'hogar');--> statement-breakpoint
UPDATE "store_template_field" SET "rubro" = CASE "rubro" WHEN 'calzado' THEN 'footwear' WHEN 'ropa' THEN 'clothing' WHEN 'cosmetica' THEN 'cosmetics' WHEN 'tecnologia' THEN 'technology' WHEN 'hogar' THEN 'home' ELSE "rubro" END WHERE "rubro" IN ('calzado', 'ropa', 'cosmetica', 'tecnologia', 'hogar');--> statement-breakpoint
UPDATE "store_template_field" SET "type" = CASE "type" WHEN 'opcion' THEN 'option' WHEN 'numero' THEN 'number' WHEN 'texto' THEN 'text' WHEN 'por_talla' THEN 'by_size' WHEN 'tabla' THEN 'table' WHEN 'fecha' THEN 'date' ELSE "type" END WHERE "type" IN ('opcion', 'numero', 'texto', 'por_talla', 'tabla', 'fecha');--> statement-breakpoint
UPDATE "product_link" SET "kind" = CASE "kind" WHEN 'parecido' THEN 'similar' WHEN 'combina' THEN 'matches' ELSE "kind" END WHERE "kind" IN ('parecido', 'combina');--> statement-breakpoint
UPDATE "product_event" SET "action" = CASE "action" WHEN 'creado' THEN 'created' WHEN 'cambiado' THEN 'changed' WHEN 'cuadricula' THEN 'grid' WHEN 'foto' THEN 'photo' WHEN 'pregunta' THEN 'question' ELSE "action" END WHERE "action" IN ('creado', 'cambiado', 'cuadricula', 'foto', 'pregunta');--> statement-breakpoint
UPDATE "bulk_load" SET "state" = CASE "state" WHEN 'abierta' THEN 'open' WHEN 'creada' THEN 'created' WHEN 'descartada' THEN 'discarded' ELSE "state" END WHERE "state" IN ('abierta', 'creada', 'descartada');--> statement-breakpoint
UPDATE "bulk_load_item" SET "state" = CASE "state" WHEN 'revisar' THEN 'to_review' WHEN 'listo' THEN 'ready' WHEN 'quitado' THEN 'removed' ELSE "state" END WHERE "state" IN ('revisar', 'listo', 'quitado');--> statement-breakpoint
UPDATE "ai_look" SET "kind" = CASE "kind" WHEN 'producto' THEN 'product' WHEN 'carga_producto' THEN 'bulk_item' WHEN 'carga' THEN 'bulk_load' WHEN 'texto' THEN 'text' ELSE "kind" END WHERE "kind" IN ('producto', 'carga_producto', 'carga', 'texto');--> statement-breakpoint
UPDATE "ai_look" SET "state" = CASE "state" WHEN 'mirando' THEN 'looking' WHEN 'lista' THEN 'done' WHEN 'fallo' THEN 'failed' ELSE "state" END WHERE "state" IN ('mirando', 'lista', 'fallo');--> statement-breakpoint
UPDATE "ai_proposal" SET "state" = CASE "state" WHEN 'propuesta' THEN 'proposed' WHEN 'usada' THEN 'used' WHEN 'cambiada' THEN 'changed' WHEN 'descartada' THEN 'discarded' ELSE "state" END WHERE "state" IN ('propuesta', 'usada', 'cambiada', 'descartada');--> statement-breakpoint
UPDATE "product_photo" SET "cutout" = CASE "cutout" WHEN 'propuesta' THEN 'proposed' WHEN 'usada' THEN 'used' ELSE "cutout" END WHERE "cutout" IN ('propuesta', 'usada');--> statement-breakpoint
UPDATE "store_image" SET "kind" = CASE "kind" WHEN 'portada' THEN 'cover' ELSE "kind" END WHERE "kind" IN ('portada');--> statement-breakpoint
UPDATE "store_delivery_method" SET "zones" = (
  SELECT coalesce(jsonb_agg(
    CASE z ->> 'lead'
      WHEN 'hoy' THEN jsonb_set(z, '{lead}', '"today"')
      WHEN 'manana' THEN jsonb_set(z, '{lead}', '"tomorrow"')
      WHEN 'dias' THEN jsonb_set(z, '{lead}', '"days"')
      ELSE z
    END ORDER BY n), '[]'::jsonb)
  FROM jsonb_array_elements("zones") WITH ORDINALITY AS e(z, n))
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements("zones") AS e(z) WHERE e.z ->> 'lead' IN ('hoy', 'manana', 'dias'));--> statement-breakpoint
UPDATE conversation SET channel = 'test' WHERE channel = 'prueba';--> statement-breakpoint
UPDATE conversation SET handler = 'person' WHERE handler = 'persona';--> statement-breakpoint
UPDATE conversation_message SET author = CASE author
  WHEN 'cliente' THEN 'customer' WHEN 'persona' THEN 'person' ELSE author END
  WHERE author IN ('cliente', 'persona');--> statement-breakpoint
UPDATE conversation_message SET delivery = CASE delivery
  WHEN 'prueba' THEN 'test' WHEN 'sin_enviar' THEN 'unsent' ELSE delivery END
  WHERE delivery IN ('prueba', 'sin_enviar');--> statement-breakpoint
UPDATE conversation_message SET follow_up = CASE follow_up
  WHEN 'pago' THEN 'payment' WHEN 'gracias' THEN 'thanks' WHEN 'volvio' THEN 'back_in_stock'
  WHEN 'volver' THEN 'come_back' WHEN 'carrito' THEN 'cart' WHEN 'combina' THEN 'pairs_with'
  WHEN 'recompra' THEN 'repurchase' WHEN 'cumpleanos' THEN 'birthday' WHEN 'recuperar' THEN 'win_back'
  WHEN 'despertar' THEN 'wake_up' WHEN 'nuevo' THEN 'new' WHEN 'liquidacion' THEN 'clearance'
  ELSE follow_up END
  WHERE follow_up IN ('pago', 'gracias', 'volvio', 'volver', 'carrito', 'combina', 'recompra',
    'cumpleanos', 'recuperar', 'despertar', 'nuevo', 'liquidacion');--> statement-breakpoint
UPDATE conversation_message m SET detail = jsonb_set(m.detail, '{tools}', (
  SELECT jsonb_agg(
    CASE WHEN t ? 'name' THEN jsonb_set(t, '{name}', to_jsonb(CASE t->>'name'
      WHEN 'buscar_productos' THEN 'search_products' WHEN 'cotizar' THEN 'quote'
      WHEN 'armar_pedido' THEN 'build_order' WHEN 'link_de_pago' THEN 'payment_link'
      WHEN 'anotar_pago' THEN 'record_payment' WHEN 'ver_envio' THEN 'view_shipping'
      WHEN 'ver_pedidos' THEN 'view_orders' WHEN 'avisar_cuando_vuelva' THEN 'notify_when_back'
      WHEN 'pasar_a_persona' THEN 'hand_off_to_person' WHEN 'leer_lo_que_sabe' THEN 'read_knowledge'
      WHEN 'mandar_foto' THEN 'send_photo' WHEN 'anotar_pregunta' THEN 'record_question'
      WHEN 'anotar_permiso' THEN 'record_consent' WHEN 'anotar_baja' THEN 'record_unsubscribe'
      ELSE t->>'name' END)) ELSE t END
    ORDER BY ord)
  FROM jsonb_array_elements(m.detail->'tools') WITH ORDINALITY AS e(t, ord)))
  WHERE jsonb_typeof(m.detail->'tools') = 'array' AND jsonb_array_length(m.detail->'tools') > 0;--> statement-breakpoint
UPDATE conversation_photo_look SET kind = CASE kind
  WHEN 'pago' THEN 'payment' WHEN 'producto' THEN 'product' WHEN 'ninguno' THEN 'none'
  WHEN 'no_se_pudo' THEN 'unreadable' ELSE kind END;--> statement-breakpoint
UPDATE whatsapp_send SET state = CASE state
  WHEN 'enviando' THEN 'sending' WHEN 'enviado' THEN 'sent' WHEN 'rechazado' THEN 'rejected'
  WHEN 'en_duda' THEN 'in_doubt' WHEN 'fuera_de_plazo' THEN 'out_of_window' ELSE state END;--> statement-breakpoint
UPDATE agent_gap SET outcome = CASE outcome
  WHEN 'respondida' THEN 'answered' WHEN 'quitada' THEN 'removed' ELSE outcome END
  WHERE outcome IS NOT NULL;--> statement-breakpoint
UPDATE customer_fact SET key = CASE key
  WHEN 'medida' THEN 'measure' WHEN 'distrito' THEN 'district' WHEN 'cumpleanos' THEN 'birthday'
  WHEN 'canal' THEN 'channel' WHEN 'gustos' THEN 'tastes' ELSE key END;--> statement-breakpoint
UPDATE customer_fact SET source = CASE source
  WHEN 'pedido' THEN 'order' WHEN 'respuesta' THEN 'reply' WHEN 'tienda' THEN 'store' ELSE source END;--> statement-breakpoint
UPDATE customer_consent SET state = CASE state
  WHEN 'si' THEN 'yes' WHEN 'baja' THEN 'unsubscribed' ELSE state END;--> statement-breakpoint
UPDATE customer_consent SET channel = 'test' WHERE channel = 'prueba';--> statement-breakpoint
UPDATE customer_profile SET segment = CASE segment
  WHEN 'frecuente' THEN 'frequent' WHEN 'nueva' THEN 'new' WHEN 'riesgo' THEN 'at_risk'
  WHEN 'dormida' THEN 'dormant' WHEN 'perdida' THEN 'lost' WHEN 'sin_compras' THEN 'no_purchases'
  ELSE segment END;--> statement-breakpoint
UPDATE customer_profile SET price_sensitivity = CASE price_sensitivity
  WHEN 'rebaja' THEN 'discount' WHEN 'liquidacion' THEN 'clearance' ELSE price_sensitivity END
  WHERE price_sensitivity IS NOT NULL;--> statement-breakpoint
UPDATE customer_event SET action = CASE action
  WHEN 'unida' THEN 'merged' WHEN 'separada' THEN 'split' WHEN 'distintas' THEN 'distinct'
  ELSE action END;--> statement-breakpoint
UPDATE customer_group g SET filters = (
  SELECT coalesce(jsonb_object_agg(
    CASE e.k WHEN 'grupo' THEN 'segment' WHEN 'medida' THEN 'measure' WHEN 'categoria' THEN 'category'
      WHEN 'distrito' THEN 'district' WHEN 'promociones' THEN 'promotions' WHEN 'orden' THEN 'sort'
      ELSE e.k END,
    CASE
      WHEN e.k = 'grupo' THEN to_jsonb(CASE e.v #>> '{}'
        WHEN 'frecuente' THEN 'frequent' WHEN 'nueva' THEN 'new' WHEN 'riesgo' THEN 'at_risk'
        WHEN 'dormida' THEN 'dormant' WHEN 'perdida' THEN 'lost' WHEN 'sin_compras' THEN 'no_purchases'
        ELSE e.v #>> '{}' END)
      WHEN e.k = 'promociones' THEN to_jsonb(CASE e.v #>> '{}' WHEN 'si' THEN 'yes' ELSE e.v #>> '{}' END)
      WHEN e.k = 'orden' THEN to_jsonb(CASE e.v #>> '{}'
        WHEN 'reciente' THEN 'recent' WHEN '-reciente' THEN '-recent'
        WHEN 'gasto' THEN 'spent' WHEN '-gasto' THEN '-spent' ELSE e.v #>> '{}' END)
      ELSE e.v END), '{}'::jsonb)
  FROM jsonb_each(g.filters) AS e(k, v))
  WHERE g.filters ?| ARRAY['grupo', 'medida', 'categoria', 'distrito', 'promociones', 'orden'];--> statement-breakpoint
UPDATE store_agent SET
  tone = CASE tone WHEN 'cercana' THEN 'friendly' WHEN 'directa' THEN 'direct' ELSE tone END,
  address = CASE address WHEN 'tu' THEN 'informal' WHEN 'usted' THEN 'formal' ELSE address END,
  emojis = CASE emojis WHEN 'ninguno' THEN 'none' WHEN 'pocos' THEN 'few' ELSE emojis END;--> statement-breakpoint
UPDATE argos_action_setting SET action = CASE action
  WHEN 'carrito' THEN 'cart' WHEN 'combina' THEN 'pairs_with' WHEN 'recompra' THEN 'repurchase'
  WHEN 'cumpleanos' THEN 'birthday' WHEN 'recuperar' THEN 'win_back' WHEN 'despertar' THEN 'wake_up'
  WHEN 'nuevo' THEN 'new' WHEN 'liquidacion' THEN 'clearance' ELSE action END;--> statement-breakpoint
UPDATE argos_action_setting SET mode = CASE mode
  WHEN 'solo' THEN 'auto' WHEN 'permiso' THEN 'permission' WHEN 'pausa' THEN 'paused' ELSE mode END;--> statement-breakpoint
UPDATE argos_brief SET action = CASE action
  WHEN 'carrito' THEN 'cart' WHEN 'combina' THEN 'pairs_with' WHEN 'recompra' THEN 'repurchase'
  WHEN 'cumpleanos' THEN 'birthday' WHEN 'recuperar' THEN 'win_back' WHEN 'despertar' THEN 'wake_up'
  WHEN 'nuevo' THEN 'new' WHEN 'liquidacion' THEN 'clearance' ELSE action END;--> statement-breakpoint
UPDATE argos_brief SET state = CASE state
  WHEN 'planeado' THEN 'planned' WHEN 'espera_permiso' THEN 'waiting_permission'
  WHEN 'espera_presupuesto' THEN 'waiting_budget' WHEN 'escrito' THEN 'written'
  WHEN 'cerrado' THEN 'closed' WHEN 'descartado' THEN 'discarded' ELSE state END;--> statement-breakpoint
UPDATE argos_brief SET send_state = CASE send_state
  WHEN 'en_cola' THEN 'queued' WHEN 'enviado' THEN 'sent' WHEN 'entregado' THEN 'delivered'
  WHEN 'leido' THEN 'read' WHEN 'fallido' THEN 'failed' ELSE send_state END
  WHERE send_state IS NOT NULL;--> statement-breakpoint
UPDATE argos_brief SET waits_for = CASE waits_for
  WHEN 'permiso' THEN 'permission' WHEN 'presupuesto' THEN 'budget' ELSE waits_for END
  WHERE waits_for IS NOT NULL;--> statement-breakpoint
UPDATE "account_copy" SET "state" = CASE "state"
  WHEN 'activa' THEN 'active' WHEN 'bloqueada' THEN 'blocked' WHEN 'cerrada' THEN 'closed' ELSE "state" END;--> statement-breakpoint
UPDATE "store" SET "failed_trip" = CASE "failed_trip"
  WHEN 'primera_tienda' THEN 'first_store' WHEN 'clienta' THEN 'customer' WHEN 'tienda' THEN 'store' ELSE "failed_trip" END;--> statement-breakpoint
UPDATE "store_event" SET "action" = CASE "action"
  WHEN 'tienda.creada' THEN 'store.created'
  WHEN 'invitacion.creada' THEN 'invitation.created'
  WHEN 'invitacion.anulada' THEN 'invitation.canceled'
  WHEN 'invitacion.aceptada' THEN 'invitation.accepted'
  WHEN 'invitacion.enviada' THEN 'invitation.sent'
  WHEN 'equipo.rol' THEN 'team.role'
  WHEN 'equipo.quitado' THEN 'team.removed'
  WHEN 'cuenta.cerrada' THEN 'account.closed'
  WHEN 'configuracion.pago' THEN 'settings.payment'
  WHEN 'configuracion.entrega' THEN 'settings.delivery'
  WHEN 'catalogo.producto' THEN 'catalog.product'
  WHEN 'catalogo.hoja' THEN 'catalog.sheet'
  WHEN 'configuracion.sofi' THEN 'settings.sofi'
  WHEN 'soporte.pedido' THEN 'support.requested'
  WHEN 'soporte.aceptado' THEN 'support.accepted'
  WHEN 'soporte.rechazado' THEN 'support.rejected'
  WHEN 'soporte.quitado' THEN 'support.removed'
  WHEN 'soporte.entro' THEN 'support.entered'
  WHEN 'soporte.salio' THEN 'support.left'
  WHEN 'configuracion.tienda' THEN 'settings.store'
  WHEN 'configuracion.marca' THEN 'settings.brand'
  WHEN 'catalogo.plantilla' THEN 'catalog.template'
  WHEN 'catalogo.carga' THEN 'catalog.bulk_load'
  WHEN 'repartidor.agregado' THEN 'courier.added'
  WHEN 'repartidor.cambiado' THEN 'courier.changed'
  WHEN 'repartidor.quitado' THEN 'courier.removed'
  WHEN 'configuracion.whatsapp' THEN 'settings.whatsapp'
  ELSE "action" END;--> statement-breakpoint
UPDATE "store_support_access" SET "state" = CASE "state"
  WHEN 'pedido' THEN 'requested' WHEN 'aceptado' THEN 'accepted' WHEN 'rechazado' THEN 'rejected' WHEN 'quitado' THEN 'removed' ELSE "state" END;--> statement-breakpoint
UPDATE "store_setup" SET "skipped" = ARRAY(
  SELECT CASE s WHEN 'datos' THEN 'details' WHEN 'catalogo' THEN 'catalog' WHEN 'pagos' THEN 'payments'
    WHEN 'entregas' THEN 'deliveries' WHEN 'equipo' THEN 'team' ELSE s END
  FROM unnest("skipped") WITH ORDINALITY AS t(s, n) ORDER BY n
);--> statement-breakpoint
UPDATE "push_choice" SET "kinds" = ARRAY(
  SELECT CASE k WHEN 'pagos' THEN 'payments' WHEN 'no_entregado' THEN 'undelivered' WHEN 'sofi_pedido' THEN 'sofi_order'
    WHEN 'dinero' THEN 'money' WHEN 'preguntas' THEN 'questions' ELSE k END
  FROM unnest("kinds") WITH ORDINALITY AS t(k, n) ORDER BY n
) WHERE "kinds" IS NOT NULL;--> statement-breakpoint
UPDATE "contract_outbox" SET "payload" = jsonb_set("payload", '{data,kind}', to_jsonb(CASE "payload" -> 'data' ->> 'kind'
    WHEN 'conversacion' THEN 'conversation' WHEN 'ia_fotos' THEN 'photo_ai' ELSE "payload" -> 'data' ->> 'kind' END), false)
  WHERE "type" = 'uso.contado' AND "payload" -> 'data' ->> 'kind' IS NOT NULL;--> statement-breakpoint
UPDATE "contract_outbox" SET "payload" = jsonb_set("payload", '{data,outcome}', to_jsonb(CASE "payload" -> 'data' ->> 'outcome'
    WHEN 'atendida' THEN 'attended' WHEN 'pedido' THEN 'order' ELSE "payload" -> 'data' ->> 'outcome' END), false)
  WHERE "type" = 'uso.contado' AND "payload" -> 'data' ->> 'outcome' IS NOT NULL;--> statement-breakpoint
UPDATE "contract_outbox" SET "payload" = jsonb_set("payload", '{data,kind}', to_jsonb(CASE "payload" -> 'data' ->> 'kind'
    WHEN 'pregunta' THEN 'question' WHEN 'problema' THEN 'problem' WHEN 'cobro' THEN 'billing' ELSE "payload" -> 'data' ->> 'kind' END), false)
  WHERE "type" = 'soporte.pedido' AND "payload" -> 'data' ->> 'kind' IS NOT NULL;--> statement-breakpoint
UPDATE "contract_outbox" SET
  "dedupe" = CASE
    WHEN "dedupe" LIKE 'uso:%' THEN 'usage:' || regexp_replace(regexp_replace(substr("dedupe", 5), ':atendida$', ':attended'), ':pedido$', ':order')
    WHEN "dedupe" LIKE 'ia_fotos:%' THEN 'photo_ai:' || substr("dedupe", 10)
    ELSE "dedupe" END,
  "payload" = jsonb_set("payload", '{type}', to_jsonb(CASE "type"
    WHEN 'cuenta.abierta' THEN 'account.opened' WHEN 'uso.contado' THEN 'usage.counted'
    WHEN 'soporte.pedido' THEN 'support.requested' WHEN 'pago.comprobante' THEN 'payment.receipt'
    WHEN 'equipo.cambiado' THEN 'team.changed' ELSE "type" END), false),
  "type" = CASE "type"
    WHEN 'cuenta.abierta' THEN 'account.opened' WHEN 'uso.contado' THEN 'usage.counted'
    WHEN 'soporte.pedido' THEN 'support.requested' WHEN 'pago.comprobante' THEN 'payment.receipt'
    WHEN 'equipo.cambiado' THEN 'team.changed' ELSE "type" END;--> statement-breakpoint
UPDATE "contract_state" SET "state" = jsonb_set("state", '{access,status}', to_jsonb(CASE "state" -> 'access' ->> 'status'
  WHEN 'prueba' THEN 'trial' WHEN 'activa' THEN 'active' WHEN 'gracia' THEN 'grace'
  WHEN 'restringida' THEN 'restricted' WHEN 'pausada' THEN 'paused' WHEN 'cancelada' THEN 'canceled'
  WHEN 'sin_suscripcion' THEN 'no_subscription' ELSE "state" -> 'access' ->> 'status' END), false)
WHERE jsonb_typeof("state" -> 'access') = 'object' AND "state" -> 'access' ->> 'status' IS NOT NULL;--> statement-breakpoint
UPDATE "contract_request_receipt" SET
  "type" = CASE "type" WHEN 'cuenta.abrir' THEN 'account.open' WHEN 'soporte.entrar' THEN 'support.enter'
    WHEN 'equipo.quitar' THEN 'team.remove' ELSE "type" END,
  "status" = CASE "status" WHEN 'hecho' THEN 'done' WHEN 'fallo' THEN 'failed' ELSE "status" END;--> statement-breakpoint

-- 4. Encender los disparadores.
ALTER TABLE "order_payment" ENABLE TRIGGER order_payment_step;--> statement-breakpoint
ALTER TABLE "bulk_load_item" ENABLE TRIGGER bulk_load_item_touch;--> statement-breakpoint

-- 5. Los valores por defecto.
ALTER TABLE "account_copy" ALTER COLUMN "state" SET DEFAULT 'active';--> statement-breakpoint
ALTER TABLE "ai_look" ALTER COLUMN "state" SET DEFAULT 'looking';--> statement-breakpoint
ALTER TABLE "ai_proposal" ALTER COLUMN "state" SET DEFAULT 'proposed';--> statement-breakpoint
ALTER TABLE "argos_brief" ALTER COLUMN "state" SET DEFAULT 'planned';--> statement-breakpoint
ALTER TABLE "bulk_load" ALTER COLUMN "state" SET DEFAULT 'open';--> statement-breakpoint
ALTER TABLE "bulk_load_item" ALTER COLUMN "state" SET DEFAULT 'to_review';--> statement-breakpoint
ALTER TABLE "store" ALTER COLUMN "failed_trip" SET DEFAULT 'first_store';--> statement-breakpoint
ALTER TABLE "store_agent" ALTER COLUMN "tone" SET DEFAULT 'friendly';--> statement-breakpoint
ALTER TABLE "store_agent" ALTER COLUMN "address" SET DEFAULT 'informal';--> statement-breakpoint
ALTER TABLE "store_agent" ALTER COLUMN "emojis" SET DEFAULT 'few';--> statement-breakpoint
ALTER TABLE "store_payment_link" ALTER COLUMN "mode" SET DEFAULT 'live';--> statement-breakpoint
ALTER TABLE "store_payment_link" ALTER COLUMN "connected_with" SET DEFAULT 'account';--> statement-breakpoint
ALTER TABLE "store_payment_method" ALTER COLUMN "kind" SET DEFAULT 'other';--> statement-breakpoint
ALTER TABLE "store_support_access" ALTER COLUMN "state" SET DEFAULT 'requested';--> statement-breakpoint

-- 6. Volver a poner las CHECK y el índice con los valores de ahora.
CREATE INDEX "bulk_load_open_touched_idx" ON "bulk_load" USING btree ("touched_at") WHERE "bulk_load"."state" = 'open';--> statement-breakpoint
ALTER TABLE "account_copy" ADD CONSTRAINT "account_copy_state_check" CHECK (state IN ('active','blocked','closed'));--> statement-breakpoint
ALTER TABLE "agent_gap" ADD CONSTRAINT "agent_gap_closed_check" CHECK (("agent_gap"."outcome" is null) = ("agent_gap"."closed_at" is null) and ("agent_gap"."outcome" is null) = ("agent_gap"."closed_by" is null) and ("agent_gap"."outcome" is null or outcome IN ('answered','removed')));--> statement-breakpoint
ALTER TABLE "ai_look" ADD CONSTRAINT "ai_look_check" CHECK (kind IN ('product','bulk_item','bulk_load','text') and state IN ('looking','done','failed') and "ai_look"."photos" between 1 and 100 and ("ai_look"."state" = 'looking') = ("ai_look"."finished_at" is null) and ("ai_look"."failure" is null or char_length("ai_look"."failure") <= 300) and ("ai_look"."notice" is null or char_length("ai_look"."notice") <= 300) and ("ai_look"."kind" <> 'product' or "ai_look"."product_id" is not null) and ("ai_look"."kind" not in ('bulk_load', 'bulk_item') or "ai_look"."load_id" is not null) and ("ai_look"."kind" <> 'bulk_item' or "ai_look"."item_id" is not null));--> statement-breakpoint
ALTER TABLE "ai_proposal" ADD CONSTRAINT "ai_proposal_check" CHECK (state IN ('proposed','used','changed','discarded') and "ai_proposal"."field" ~ '^(nombre|categoria|rubro|descripcion|palabras|color|juntar|(dato|pregunta):[a-z][a-z0-9_]{0,39})$' and char_length("ai_proposal"."reason") between 1 and 300 and ("ai_proposal"."value" is null or octet_length("ai_proposal"."value"::text) <= 8000) and ("ai_proposal"."applied_value" is null or octet_length("ai_proposal"."applied_value"::text) <= 8000) and ("ai_proposal"."state" = 'proposed') = ("ai_proposal"."decided_at" is null) and ("ai_proposal"."decided_at" is null) = ("ai_proposal"."decided_by" is null) and ("ai_proposal"."product_id" is not null or "ai_proposal"."item_id" is not null or "ai_proposal"."load_id" is not null));--> statement-breakpoint
ALTER TABLE "argos_action_setting" ADD CONSTRAINT "argos_action_setting_action_check" CHECK (action IN ('cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance'));--> statement-breakpoint
ALTER TABLE "argos_action_setting" ADD CONSTRAINT "argos_action_setting_mode_check" CHECK (mode IN ('auto','permission','paused'));--> statement-breakpoint
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_action_check" CHECK (action IN ('cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance'));--> statement-breakpoint
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_state_check" CHECK (state IN ('planned','waiting_permission','waiting_budget','written','closed','discarded'));--> statement-breakpoint
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_send_check" CHECK (("argos_brief"."send_state" is null or send_state IN ('queued','sent','delivered','read','failed')) and ("argos_brief"."state" in ('written','closed') or "argos_brief"."message_id" is null) and ("argos_brief"."sent_at" is null or "argos_brief"."send_state" in ('sent','delivered','read')));--> statement-breakpoint
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_wait_check" CHECK (("argos_brief"."waits_for" is null or waits_for IN ('permission','budget')) and ("argos_brief"."end_reason" is null or char_length(btrim("argos_brief"."end_reason")) between 3 and 200));--> statement-breakpoint
ALTER TABLE "bulk_load" ADD CONSTRAINT "bulk_load_state_check" CHECK (state IN ('open','created','discarded') and ("bulk_load"."state" = 'open') = ("bulk_load"."finished_at" is null) and ("bulk_load"."state" = 'created') = ("bulk_load"."created_products" is not null));--> statement-breakpoint
ALTER TABLE "bulk_load_item" ADD CONSTRAINT "bulk_load_item_check" CHECK (state IN ('to_review','ready','removed') and char_length("bulk_load_item"."name") <= 120 and ("bulk_load_item"."category" is null or char_length("bulk_load_item"."category") <= 60) and char_length("bulk_load_item"."description") <= 2000 and ("bulk_load_item"."doubt" is null or char_length("bulk_load_item"."doubt") <= 200) and ("bulk_load_item"."list_price_cents" is null or "bulk_load_item"."list_price_cents" between 1 and 100000000) and jsonb_typeof("bulk_load_item"."options") = 'array' and jsonb_typeof("bulk_load_item"."variants") = 'array' and jsonb_array_length("bulk_load_item"."variants") <= 200);--> statement-breakpoint
ALTER TABLE "contract_outbox" ADD CONSTRAINT "contract_outbox_type_check" CHECK (type IN ('account.opened','usage.counted','support.requested','payment.receipt','team.changed'));--> statement-breakpoint
ALTER TABLE "contract_outbox" ADD CONSTRAINT "contract_outbox_rejected_check" CHECK ("contract_outbox"."rejected_at" is null or ("contract_outbox"."sent_at" is null and "contract_outbox"."type" = 'payment.receipt'));--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_channel_check" CHECK (channel IN ('whatsapp','instagram','messenger','test'));--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_handler_check" CHECK (handler IN ('sofi','person'));--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_thread_check" CHECK ("conversation"."external_thread_id" is null or (char_length("conversation"."external_thread_id") between 1 and 200 and "conversation"."channel" <> 'test'));--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_author_check" CHECK (author IN ('customer','sofi','person'));--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_external_check" CHECK ("conversation_message"."external_id" is null or (char_length("conversation_message"."external_id") between 1 and 200 and "conversation_message"."author" = 'customer'));--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_delivery_check" CHECK (("conversation_message"."delivery" is null or delivery IN ('test','unsent')) and (("conversation_message"."author" = 'customer') = ("conversation_message"."delivery" is null)));--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_follow_check" CHECK (("conversation_message"."follow_up" is null) = ("conversation_message"."follow_up_ref" is null) and ("conversation_message"."follow_up" is null or (follow_up IN ('payment','thanks','back_in_stock','come_back','cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance') and "conversation_message"."author" = 'sofi')));--> statement-breakpoint
ALTER TABLE "conversation_photo_look" ADD CONSTRAINT "conversation_photo_look_kind_check" CHECK (kind IN ('payment','product','none','unreadable'));--> statement-breakpoint
ALTER TABLE "conversation_photo_look" ADD CONSTRAINT "conversation_photo_look_product_check" CHECK (("conversation_photo_look"."kind" = 'product') = ("conversation_photo_look"."product_id" is not null));--> statement-breakpoint
ALTER TABLE "customer_consent" ADD CONSTRAINT "customer_consent_state_check" CHECK (state IN ('yes','no','unsubscribed'));--> statement-breakpoint
ALTER TABLE "customer_consent" ADD CONSTRAINT "customer_consent_channel_check" CHECK (channel IN ('whatsapp','instagram','messenger','test'));--> statement-breakpoint
ALTER TABLE "customer_event" ADD CONSTRAINT "customer_event_action_check" CHECK (action IN ('merged','split','distinct'));--> statement-breakpoint
ALTER TABLE "customer_fact" ADD CONSTRAINT "customer_fact_key_check" CHECK (key IN ('measure','district','birthday','channel','instagram','tastes'));--> statement-breakpoint
ALTER TABLE "customer_fact" ADD CONSTRAINT "customer_fact_source_check" CHECK (source IN ('chat','order','reply','store'));--> statement-breakpoint
ALTER TABLE "customer_fact" ADD CONSTRAINT "customer_fact_origin_check" CHECK (("customer_fact"."source" <> 'chat' or ("customer_fact"."message_id" is not null and "customer_fact"."quote" is not null)) and ("customer_fact"."source" <> 'order' or "customer_fact"."order_id" is not null));--> statement-breakpoint
ALTER TABLE "customer_fact" ADD CONSTRAINT "customer_fact_birthday_check" CHECK ("customer_fact"."key" <> 'birthday' or "customer_fact"."value" ~ '^--(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');--> statement-breakpoint
ALTER TABLE "customer_profile" ADD CONSTRAINT "customer_profile_segment_check" CHECK (segment IN ('vip','frequent','new','at_risk','dormant','lost','no_purchases'));--> statement-breakpoint
ALTER TABLE "customer_profile" ADD CONSTRAINT "customer_profile_sensitivity_check" CHECK ("customer_profile"."price_sensitivity" is null or price_sensitivity IN ('discount','clearance'));--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('created','link','proof','payment_confirmed','payment_mismatch','payment_link','shipped','delivered','cancelled','notice','changed','not_delivered','rescheduled','payment_undone','courier','shipping','exchange','money_refunded','payment_corrected'));--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_kind_check" CHECK (kind IN ('link','proof','on_delivery'));--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_status_check" CHECK (status IN ('to_confirm','confirmed','mismatch'));--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_reviewed_check" CHECK (("order_payment"."status" = 'to_confirm') = ("order_payment"."reviewed_at" is null) and ("order_payment"."status" <> 'mismatch' or char_length(btrim(coalesce("order_payment"."note", ''))) >= 3));--> statement-breakpoint
ALTER TABLE "order_payment_check" ADD CONSTRAINT "order_payment_check_outcome_check" CHECK (outcome IN ('read','unreadable'));--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_rubro_check" CHECK ("product"."rubro" is null or rubro IN ('footwear','clothing','cosmetics','technology','home'));--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_status_check" CHECK (("product"."status" is null or status IN ('made_to_order','limited_capacity','presale','clearance','discontinued')) and coalesce("product"."status" = 'made_to_order', false) = ("product"."status_days" is not null) and coalesce("product"."status" = 'limited_capacity', false) = ("product"."status_per_day" is not null) and coalesce("product"."status" = 'presale', false) = ("product"."status_date" is not null) and ("product"."status_days" is null or "product"."status_days" between 1 and 365) and ("product"."status_per_day" is null or "product"."status_per_day" between 1 and 1000));--> statement-breakpoint
ALTER TABLE "product_event" ADD CONSTRAINT "product_event_action_check" CHECK (action IN ('created','changed','grid','photo','question'));--> statement-breakpoint
ALTER TABLE "product_link" ADD CONSTRAINT "product_link_kind_check" CHECK (kind IN ('similar','matches'));--> statement-breakpoint
ALTER TABLE "product_photo" ADD CONSTRAINT "product_photo_where_check" CHECK (("product_photo"."content" is not null or "product_photo"."object_key" is not null) and ("product_photo"."object_key" is null or "product_photo"."object_key" ~ '^[a-z0-9/-]{1,200}$') and ("product_photo"."size_bytes" is null or "product_photo"."size_bytes" between 1 and 8000000) and ("product_photo"."cutout" is null or ("product_photo"."object_key" is not null and cutout IN ('proposed','used'))) and ("product_photo"."cutout" is null) = ("product_photo"."cutout_id" is null));--> statement-breakpoint
ALTER TABLE "push_choice" ADD CONSTRAINT "push_choice_kinds_check" CHECK ("push_choice"."kinds" is null or "push_choice"."kinds" <@ array['payments','chats','undelivered','sofi_order','money','questions']::text[]);--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_state_check" CHECK (state IN ('to_pay','to_confirm','to_ship','on_the_way','delivered','cancelled'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_channel_check" CHECK (channel IN ('whatsapp','instagram','messenger','other'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_payment_collection_check" CHECK (payment_collection IN ('link','proof','on_delivery'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_cancel_check" CHECK (("sale_order"."state" = 'cancelled') = ("sale_order"."cancel_reason" is not null) and ("sale_order"."cancel_reason" is null or char_length(btrim("sale_order"."cancel_reason")) between 3 and 300));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_kind_check" CHECK (kind IN ('entry','sale','cancellation','adjustment','return'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_sign_check" CHECK (case "stock_movement"."kind" when 'entry' then "stock_movement"."quantity" > 0 when 'cancellation' then "stock_movement"."quantity" > 0 when 'return' then "stock_movement"."quantity" > 0 when 'sale' then "stock_movement"."quantity" < 0 else "stock_movement"."quantity" <> 0 end);--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_reason_check" CHECK (("stock_movement"."kind" not in ('adjustment','return') or char_length(btrim(coalesce("stock_movement"."reason", ''))) >= 3) and ("stock_movement"."reason" is null or char_length("stock_movement"."reason") <= 300));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_cost_check" CHECK ("stock_movement"."unit_cost_cents" is null or ("stock_movement"."kind" = 'entry' and "stock_movement"."unit_cost_cents" >= 0));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_reference_check" CHECK (("stock_movement"."kind" in ('sale','cancellation','return')) = ("stock_movement"."reference" is not null) and ("stock_movement"."reference" is null or char_length("stock_movement"."reference") between 1 and 80));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_failed_trip_check" CHECK (failed_trip IN ('first_store','customer','store'));--> statement-breakpoint
ALTER TABLE "store_agent" ADD CONSTRAINT "store_agent_choices_check" CHECK (tone IN ('friendly','formal','direct') and address IN ('informal','formal') and emojis IN ('none','few') and ("store_agent"."handoff_over_cents" is null or "store_agent"."handoff_over_cents" > 0));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_cost_check" CHECK (cost IN ('free','fixed','by_zone','negotiated'));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_price_check" CHECK (("store_delivery_method"."cost" = 'fixed') = ("store_delivery_method"."price_cents" is not null) and ("store_delivery_method"."price_cents" is null or "store_delivery_method"."price_cents" >= 0));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_zones_check" CHECK (jsonb_typeof("store_delivery_method"."zones") = 'array' and (("store_delivery_method"."cost" = 'by_zone') = (jsonb_array_length("store_delivery_method"."zones") > 0)));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_deal_check" CHECK (("store_delivery_method"."max_discount_cents" is null and "store_delivery_method"."free_from_cents" is null) or "store_delivery_method"."cost" in ('fixed','by_zone'));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_pickup_check" CHECK (jsonb_typeof("store_delivery_method"."opening_hours") = 'array' and jsonb_array_length("store_delivery_method"."opening_hours") <= 7 and ("store_delivery_method"."ready_in" is null or ready_in IN ('1h','2h','next_day')));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_agency_check" CHECK (jsonb_typeof("store_delivery_method"."agencies") = 'array' and jsonb_array_length("store_delivery_method"."agencies") <= 10 and ("store_delivery_method"."freight" is null or freight IN ('on_pickup','upfront')) and (("store_delivery_method"."freight" = 'upfront') = ("store_delivery_method"."freight_cents" is not null)) and ("store_delivery_method"."freight_cents" is null or "store_delivery_method"."freight_cents" > 0));--> statement-breakpoint
ALTER TABLE "store_event" ADD CONSTRAINT "store_event_action_check" CHECK (action IN ('store.created','invitation.created','invitation.canceled','invitation.accepted','invitation.sent','team.role','team.removed','account.closed','settings.payment','settings.delivery','catalog.product','catalog.sheet','settings.sofi','support.requested','support.accepted','support.rejected','support.removed','support.entered','support.left','settings.store','settings.brand','catalog.template','catalog.bulk_load','courier.added','courier.changed','courier.removed','settings.whatsapp'));--> statement-breakpoint
ALTER TABLE "store_image" ADD CONSTRAINT "store_image_kind_check" CHECK (kind IN ('logo','cover'));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_mode_check" CHECK (mode IN ('test','live'));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_connected_with_check" CHECK (connected_with IN ('account','keys'));--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" ADD CONSTRAINT "store_payment_link_attempt_mode_check" CHECK (mode IN ('test','live'));--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_collection_check" CHECK (collection IN ('link','proof','on_delivery'));--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_cash_check" CHECK ("store_payment_method"."type_code" <> '10' or "store_payment_method"."collection" = 'on_delivery');--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_check" CHECK (kind IN ('yape','plin','transfer','cash','pos','link','other'));--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_type_check" CHECK (case "store_payment_method"."kind"
        when 'yape' then "store_payment_method"."type_code" = '68' and "store_payment_method"."collection" = 'proof'
        when 'plin' then "store_payment_method"."type_code" = '68' and "store_payment_method"."collection" = 'proof'
        when 'transfer' then "store_payment_method"."type_code" = '30' and "store_payment_method"."collection" = 'proof'
        when 'cash' then "store_payment_method"."type_code" = '10' and "store_payment_method"."collection" = 'on_delivery'
        when 'pos' then "store_payment_method"."type_code" = '48' and "store_payment_method"."collection" = 'on_delivery'
        when 'link' then "store_payment_method"."collection" = 'link'
        else "store_payment_method"."collection" <> 'link' end);--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_data_check" CHECK (("store_payment_method"."kind" not in ('yape', 'plin') or ("store_payment_method"."phone" is not null and "store_payment_method"."holder" is not null))
        and ("store_payment_method"."kind" <> 'transfer' or ("store_payment_method"."bank_code" is not null and "store_payment_method"."account_number" is not null and "store_payment_method"."holder" is not null)));--> statement-breakpoint
ALTER TABLE "store_setup" ADD CONSTRAINT "store_setup_skipped_check" CHECK (skipped <@ ARRAY['details','catalog','payments','deliveries','chats','sofi','team']::text[]);--> statement-breakpoint
ALTER TABLE "store_support_access" ADD CONSTRAINT "store_support_access_state_check" CHECK (state IN ('requested','accepted','rejected','removed'));--> statement-breakpoint
ALTER TABLE "store_support_access" ADD CONSTRAINT "store_support_access_answer_check" CHECK (("store_support_access"."state" = 'requested') = ("store_support_access"."answered_at" is null) and ("store_support_access"."answered_at" is null) = ("store_support_access"."answered_by" is null) and ("store_support_access"."expires_at" is not null) = ("store_support_access"."state" in ('accepted','removed') and "store_support_access"."answered_at" is not null) and ("store_support_access"."state" = 'removed') = ("store_support_access"."ended_at" is not null));--> statement-breakpoint
ALTER TABLE "store_template_field" ADD CONSTRAINT "store_template_field_rubro_check" CHECK (rubro IN ('footwear','clothing','cosmetics','technology','home'));--> statement-breakpoint
ALTER TABLE "store_template_field" ADD CONSTRAINT "store_template_field_own_check" CHECK (("store_template_field"."label" is null) = ("store_template_field"."type" is null) and ("store_template_field"."type" is null or type IN ('option','number','text','by_size','table','date')) and ("store_template_field"."label" is null or char_length(btrim("store_template_field"."label")) between 1 and 60) and ("store_template_field"."label" is not null or ("store_template_field"."options" is null and "store_template_field"."columns" is null and "store_template_field"."unit" is null)));--> statement-breakpoint
ALTER TABLE "whatsapp_send" ADD CONSTRAINT "whatsapp_send_state_check" CHECK (state IN ('sending','sent','rejected','in_doubt','out_of_window'));--> statement-breakpoint

-- 7. Funciones, vista del saldo y reglas de acceso con los valores de ahora.
CREATE OR REPLACE FUNCTION stock_movement_apply() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  next_stock integer;
  gone timestamptz;
BEGIN
  SELECT removed_at INTO gone FROM product_variant
    WHERE id = NEW.variant_id AND store_id = NEW.store_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'la variante no es de esta tienda' USING ERRCODE = '23503';
  END IF;
  -- Una variante quitada ya no recibe ni vende; solo vuelve lo de una venta anulada o devuelta.
  IF gone IS NOT NULL AND NEW.kind NOT IN ('cancellation', 'return') THEN
    RAISE EXCEPTION 'la variante ya no se vende' USING ERRCODE = '23514',
      CONSTRAINT = 'stock_movement_removed_check';
  END IF;
  UPDATE product_variant SET stock = stock + NEW.quantity, updated_at = now()
    WHERE id = NEW.variant_id AND store_id = NEW.store_id
    RETURNING stock INTO next_stock;
  NEW.balance := next_stock;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION order_payment_step() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Revisar y deshacer no cambian lo anotado: el monto y la operación se corrigen aparte.
  IF OLD.status = 'to_confirm' AND NEW.status IN ('confirmed', 'mismatch')
    AND NEW.amount_cents = OLD.amount_cents AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'confirmed' AND OLD.kind = 'proof' AND NEW.status = 'to_confirm'
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL
    AND NEW.amount_cents = OLD.amount_cents AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    RETURN NEW;
  END IF;
  -- Corregir lo anotado: solo el monto y el número de operación de una captura por confirmar.
  IF OLD.status = 'to_confirm' AND NEW.status = 'to_confirm' AND OLD.kind = 'proof'
    AND NEW.kind = 'proof' AND NEW.amount_cents > 0
    AND NEW.note IS NOT DISTINCT FROM OLD.note
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL THEN
    RETURN NEW;
  END IF;
  -- La mudanza al bucket de las clientas (ADR 0246): los bytes pasan a su clave, con la misma
  -- huella, y nada más cambia. La aplicación no puede (no tiene permiso sobre esas columnas).
  IF OLD.photo IS NOT NULL AND NEW.photo IS NULL AND OLD.photo_key IS NULL
    AND NEW.photo_key IS NOT NULL AND NEW.photo_sha256 = OLD.photo_sha256
    AND to_jsonb(NEW) - 'photo' - 'photo_key' = to_jsonb(OLD) - 'photo' - 'photo_key' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'un pago solo da los pasos de su revisión' USING ERRCODE = '23514',
    CONSTRAINT = 'order_payment_step_check';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION touch_bulk_load() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  load uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    load := OLD.load_id;
  ELSE
    load := NEW.load_id;
  END IF;
  UPDATE bulk_load SET touched_at = now()
    WHERE id = load AND state = 'open' AND touched_at < now();
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE VIEW "order_balance" WITH (security_invoker = true) AS
SELECT
  s.order_id,
  s.store_id,
  s.total_cents,
  s.confirmed_cents,
  s.pending_cents,
  CASE WHEN s.state = 'cancelled' THEN 0
    ELSE greatest(s.total_cents - (s.confirmed_cents - s.refunded_cents) - s.pending_cents, 0) END AS due_cents,
  greatest(s.confirmed_cents - s.refunded_cents - s.total_cents, 0) AS over_cents,
  (s.state <> 'cancelled' AND s.pending_cents = 0
    AND s.confirmed_cents - s.refunded_cents >= s.total_cents) AS paid,
  s.refunded_cents
FROM (
  SELECT
    o.id AS order_id,
    o.store_id,
    o.state,
    o.total_cents,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p
      WHERE p.order_id = o.id AND p.store_id = o.store_id AND p.status = 'confirmed'), 0)::integer AS confirmed_cents,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p
      WHERE p.order_id = o.id AND p.store_id = o.store_id AND p.status = 'to_confirm'), 0)::integer AS pending_cents,
    coalesce((SELECT sum(r.amount_cents) FROM "order_refund" r
      WHERE r.order_id = o.id AND r.store_id = o.store_id), 0)::integer AS refunded_cents
  FROM "sale_order" o
) s;--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_review ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_review ON order_payment FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'to_confirm')
  WITH CHECK (store_id = app_store_id() AND reviewed_by = app_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_agent_create ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_agent_create ON order_payment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent() OR (
      kind = 'proof' AND status = 'to_confirm' AND reviewed_by IS NULL
      AND EXISTS (SELECT 1 FROM sale_order o WHERE o.id = order_id AND o.created_by = app_user_id())
    )
  );--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_undo ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_undo ON order_payment FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'confirmed' AND kind = 'proof')
  WITH CHECK (store_id = app_store_id() AND status = 'to_confirm' AND reviewed_by IS NULL);--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_courier ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_courier ON order_payment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    courier_id IS NULL
    OR (
      NOT app_is_agent() AND kind = 'on_delivery'
      AND EXISTS (
        SELECT 1 FROM sale_order o
        WHERE o.id = order_payment.order_id AND o.courier_id = order_payment.courier_id
      )
    )
  );--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_correct ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_correct ON order_payment FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'to_confirm' AND kind = 'proof')
  WITH CHECK (store_id = app_store_id() AND status = 'to_confirm' AND reviewed_by IS NULL);--> statement-breakpoint
DROP POLICY IF EXISTS sale_order_agent_change ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_agent_change ON sale_order AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (NOT app_is_agent() OR (state = 'to_pay' AND created_by = app_user_id()))
  WITH CHECK (NOT app_is_agent() OR state IN ('to_pay', 'to_confirm', 'cancelled'));--> statement-breakpoint
DROP POLICY IF EXISTS sale_order_agent_create ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_agent_create ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent() OR state = 'to_pay'
    OR (state = 'to_ship' AND payment_collection = 'on_delivery')
  );--> statement-breakpoint
DROP POLICY IF EXISTS sale_order_test_not_shipped ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_test_not_shipped ON sale_order AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (true)
  WITH CHECK (NOT test OR state NOT IN ('on_the_way', 'delivered'));--> statement-breakpoint
DROP POLICY IF EXISTS sale_order_test_not_shipped_create ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_test_not_shipped_create ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT test OR state NOT IN ('on_the_way', 'delivered'));--> statement-breakpoint
DROP POLICY IF EXISTS order_event_test_no_notice ON order_event;--> statement-breakpoint
CREATE POLICY order_event_test_no_notice ON order_event AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    action <> 'notice'
    OR NOT EXISTS (SELECT 1 FROM sale_order o WHERE o.id = order_id AND o.test)
  );--> statement-breakpoint
DROP POLICY IF EXISTS cash_handover_payment_create ON cash_handover_payment;--> statement-breakpoint
CREATE POLICY cash_handover_payment_create ON cash_handover_payment FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND NOT app_is_agent()
    AND EXISTS (
      SELECT 1 FROM cash_handover h JOIN order_payment p ON p.id = cash_handover_payment.payment_id
      WHERE h.id = cash_handover_payment.handover_id AND h.store_id = cash_handover_payment.store_id
        AND h.received_by = app_user_id()
        AND p.store_id = cash_handover_payment.store_id AND p.kind = 'on_delivery'
        AND p.method_type = '10' AND p.status = 'confirmed'
        AND p.courier_id IS NOT DISTINCT FROM h.courier_id
    )
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_create ON bulk_load;--> statement-breakpoint
CREATE POLICY bulk_load_create ON bulk_load FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND state = 'open'
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_change ON bulk_load;--> statement-breakpoint
CREATE POLICY bulk_load_change ON bulk_load FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND state = 'open')
  WITH CHECK (store_id = app_store_id() AND finished_by = app_user_id() AND finished_at = now());--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_item_create ON bulk_load_item;--> statement-breakpoint
CREATE POLICY bulk_load_item_create ON bulk_load_item FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id()
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_item_change ON bulk_load_item;--> statement-breakpoint
CREATE POLICY bulk_load_item_change ON bulk_load_item FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id())
  WITH CHECK (
    store_id = app_store_id()
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_item_remove ON bulk_load_item;--> statement-breakpoint
CREATE POLICY bulk_load_item_remove ON bulk_load_item FOR DELETE TO gestoria_app
  USING (
    store_id = app_store_id()
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_photo_change ON bulk_load_photo;--> statement-breakpoint
CREATE POLICY bulk_load_photo_change ON bulk_load_photo FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id())
  WITH CHECK (
    store_id = app_store_id()
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_photo_create ON bulk_load_photo;--> statement-breakpoint
CREATE POLICY bulk_load_photo_create ON bulk_load_photo FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND starts_with(object_key, 'stores/' || app_store_id()::text || '/')
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS ai_look_create ON ai_look;--> statement-breakpoint
CREATE POLICY ai_look_create ON ai_look FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND requested_by = app_user_id() AND requested_at = now()
    AND state = 'looking' AND finished_at IS NULL AND cost_micros IS NULL
  );--> statement-breakpoint
DROP POLICY IF EXISTS ai_look_change ON ai_look;--> statement-breakpoint
CREATE POLICY ai_look_change ON ai_look FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND state = 'looking')
  WITH CHECK (store_id = app_store_id() AND state <> 'looking');--> statement-breakpoint
DROP POLICY IF EXISTS ai_proposal_create ON ai_proposal;--> statement-breakpoint
CREATE POLICY ai_proposal_create ON ai_proposal FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND state = 'proposed' AND decided_by IS NULL AND applied_value IS NULL
  );--> statement-breakpoint
DROP POLICY IF EXISTS ai_proposal_change ON ai_proposal;--> statement-breakpoint
CREATE POLICY ai_proposal_change ON ai_proposal FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND state = 'proposed')
  WITH CHECK (
    store_id = app_store_id()
    AND (state = 'proposed' OR (decided_by = app_user_id() AND decided_at = now()))
  );--> statement-breakpoint
DROP POLICY conversation_create ON conversation;--> statement-breakpoint
CREATE POLICY conversation_create ON conversation FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND channel = 'test'
    AND NOT app_is_agent()
  );--> statement-breakpoint
DROP POLICY customer_fact_create ON customer_fact;--> statement-breakpoint
CREATE POLICY customer_fact_create ON customer_fact FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id()
    AND actor_user_id = app_user_id()
    AND created_at = now()
    AND (
      (app_user_id() = 'agente:argos' AND source <> 'store')
      OR (NOT app_is_agent() AND source = 'store')
    )
  );--> statement-breakpoint
DROP POLICY customer_fact_store_wins ON customer_fact;--> statement-breakpoint
CREATE POLICY customer_fact_store_wins ON customer_fact AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent()
    OR NOT EXISTS (
      SELECT 1 FROM customer_fact f
      JOIN customer mine ON mine.store_id = customer_fact.store_id
        AND mine.id = customer_fact.customer_id
      JOIN customer theirs ON theirs.store_id = f.store_id AND theirs.id = f.customer_id
      WHERE f.store_id = customer_fact.store_id
        AND f.key = customer_fact.key AND f.source = 'store'
        AND coalesce(theirs.merged_into, theirs.id) = coalesce(mine.merged_into, mine.id)
    )
  );--> statement-breakpoint
DROP POLICY customer_consent_create ON customer_consent;--> statement-breakpoint
CREATE POLICY customer_consent_create ON customer_consent FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id()
    AND actor_user_id = app_user_id()
    AND app_user_id() = 'agente:sofi'
    AND created_at = now()
    AND EXISTS (
      SELECT 1 FROM conversation_message m
      JOIN conversation c ON c.id = m.conversation_id
      WHERE m.id = customer_consent.message_id
        AND m.store_id = customer_consent.store_id
        AND m.conversation_id = customer_consent.conversation_id
        AND m.author = 'customer'
        AND c.channel = customer_consent.channel
        AND position(customer_consent.quote IN m.text) > 0
    )
  );--> statement-breakpoint
DROP POLICY argos_brief_change ON argos_brief;--> statement-breakpoint
CREATE POLICY argos_brief_change ON argos_brief FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND (app_user_id() = 'agente:argos' OR NOT app_is_agent()))
  WITH CHECK (
    store_id = app_store_id()
    AND (
      app_user_id() = 'agente:argos'
      OR (NOT app_is_agent() AND decided_by = app_user_id() AND state IN ('planned', 'discarded'))
    )
  );--> statement-breakpoint
DROP POLICY store_read ON store;--> statement-breakpoint
CREATE POLICY store_read ON store FOR SELECT TO gestoria_app
  USING (
    id = app_store_id()
    OR EXISTS (SELECT 1 FROM store_member m WHERE m.store_id = store.id AND m.user_id = app_user_id())
    OR EXISTS (
      SELECT 1 FROM store_invitation i
      WHERE i.store_id = store.id AND i.email = app_user_email()
        AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
    )
    OR EXISTS (
      SELECT 1 FROM store_support_access s
      WHERE s.store_id = store.id AND s.staff_user_id = app_user_id()
        AND s.state = 'accepted' AND s.expires_at > now()
    )
  );--> statement-breakpoint
DROP POLICY IF EXISTS contract_outbox_create ON contract_outbox;--> statement-breakpoint
CREATE POLICY contract_outbox_create ON contract_outbox FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND sent_at IS NULL AND attempts = 0
    AND (
      (type = 'usage.counted') = app_is_agent()
      OR (
        type = 'usage.counted' AND NOT app_is_agent()
        AND payload -> 'data' ->> 'kind' = 'photo_ai'
        AND EXISTS (
          SELECT 1 FROM ai_look l
          WHERE l.id = contract_outbox.id
            AND l.store_id = contract_outbox.store_id
            AND l.id::text = contract_outbox.payload -> 'data' ->> 'look'
            AND l.photos::text = contract_outbox.payload -> 'data' ->> 'photos'
            AND l.requested_by = app_user_id()
            AND l.state <> 'looking'
        )
      )
    )
  );--> statement-breakpoint
