-- Conversaciones, perfil de la clienta, Argos y Sofi: los valores guardados, en inglés.
-- Una sola transacción: se quitan los CHECK, se actualizan las filas, se vuelven a crear los CHECK
-- y se reemplazan las reglas (policies) que traían los valores escritos. El diccionario por columna
-- está en `conversaciones.md`. Se une a la migración numerada en el PR que junta las tres áreas.
-- Fuera de esto quedan los valores de los pedidos (`por_pagar`, `comprobante`…): son de otra área.

BEGIN;

/* ------------------------------------------------------------------ 1. Quitar los CHECK */

ALTER TABLE "conversation" DROP CONSTRAINT "conversation_channel_check";
ALTER TABLE "conversation" DROP CONSTRAINT "conversation_handler_check";
ALTER TABLE "conversation" DROP CONSTRAINT "conversation_thread_check";
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_author_check";
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_external_check";
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_delivery_check";
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_follow_check";
ALTER TABLE "conversation_photo_look" DROP CONSTRAINT "conversation_photo_look_kind_check";
ALTER TABLE "conversation_photo_look" DROP CONSTRAINT "conversation_photo_look_product_check";
ALTER TABLE "whatsapp_send" DROP CONSTRAINT "whatsapp_send_state_check";
ALTER TABLE "agent_gap" DROP CONSTRAINT "agent_gap_closed_check";
ALTER TABLE "customer_fact" DROP CONSTRAINT "customer_fact_key_check";
ALTER TABLE "customer_fact" DROP CONSTRAINT "customer_fact_source_check";
ALTER TABLE "customer_fact" DROP CONSTRAINT "customer_fact_origin_check";
ALTER TABLE "customer_fact" DROP CONSTRAINT "customer_fact_birthday_check";
ALTER TABLE "customer_consent" DROP CONSTRAINT "customer_consent_state_check";
ALTER TABLE "customer_consent" DROP CONSTRAINT "customer_consent_channel_check";
ALTER TABLE "customer_profile" DROP CONSTRAINT "customer_profile_segment_check";
ALTER TABLE "customer_profile" DROP CONSTRAINT "customer_profile_sensitivity_check";
ALTER TABLE "customer_event" DROP CONSTRAINT "customer_event_action_check";
ALTER TABLE "store_agent" DROP CONSTRAINT "store_agent_choices_check";
ALTER TABLE "argos_action_setting" DROP CONSTRAINT "argos_action_setting_action_check";
ALTER TABLE "argos_action_setting" DROP CONSTRAINT "argos_action_setting_mode_check";
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_action_check";
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_state_check";
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_send_check";
ALTER TABLE "argos_brief" DROP CONSTRAINT "argos_brief_wait_check";

/* ------------------------------------------------------------------ 2. Reglas con valores */

-- Las que dicen «prueba», «cliente», «tienda» o «planeado»: se vuelven a crear con los de ahora.
DROP POLICY conversation_create ON conversation;
CREATE POLICY conversation_create ON conversation FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND channel = 'test'
    AND NOT app_is_agent()
  );

DROP POLICY customer_fact_create ON customer_fact;
CREATE POLICY customer_fact_create ON customer_fact FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id()
    AND actor_user_id = app_user_id()
    AND created_at = now()
    AND (
      (app_user_id() = 'agente:argos' AND source <> 'store')
      OR (NOT app_is_agent() AND source = 'store')
    )
  );

DROP POLICY customer_fact_store_wins ON customer_fact;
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
  );

DROP POLICY customer_consent_create ON customer_consent;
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
  );

DROP POLICY argos_brief_change ON argos_brief;
CREATE POLICY argos_brief_change ON argos_brief FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND (app_user_id() = 'agente:argos' OR NOT app_is_agent()))
  WITH CHECK (
    store_id = app_store_id()
    AND (
      app_user_id() = 'agente:argos'
      OR (NOT app_is_agent() AND decided_by = app_user_id() AND state IN ('planned', 'discarded'))
    )
  );

/* ------------------------------------------------------------------ 3. Las filas */

UPDATE conversation SET channel = 'test' WHERE channel = 'prueba';
UPDATE conversation SET handler = 'person' WHERE handler = 'persona';

UPDATE conversation_message SET author = CASE author
  WHEN 'cliente' THEN 'customer' WHEN 'persona' THEN 'person' ELSE author END
  WHERE author IN ('cliente', 'persona');
UPDATE conversation_message SET delivery = CASE delivery
  WHEN 'prueba' THEN 'test' WHEN 'sin_enviar' THEN 'unsent' ELSE delivery END
  WHERE delivery IN ('prueba', 'sin_enviar');
UPDATE conversation_message SET follow_up = CASE follow_up
  WHEN 'pago' THEN 'payment' WHEN 'gracias' THEN 'thanks' WHEN 'volvio' THEN 'back_in_stock'
  WHEN 'volver' THEN 'come_back' WHEN 'carrito' THEN 'cart' WHEN 'combina' THEN 'pairs_with'
  WHEN 'recompra' THEN 'repurchase' WHEN 'cumpleanos' THEN 'birthday' WHEN 'recuperar' THEN 'win_back'
  WHEN 'despertar' THEN 'wake_up' WHEN 'nuevo' THEN 'new' WHEN 'liquidacion' THEN 'clearance'
  ELSE follow_up END
  WHERE follow_up IN ('pago', 'gracias', 'volvio', 'volver', 'carrito', 'combina', 'recompra',
    'cumpleanos', 'recuperar', 'despertar', 'nuevo', 'liquidacion');

-- Los nombres de las herramientas de Sofi, guardados en lo que hizo para responder
-- (`detail.tools[].name`).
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
  WHERE jsonb_typeof(m.detail->'tools') = 'array' AND jsonb_array_length(m.detail->'tools') > 0;

UPDATE conversation_photo_look SET kind = CASE kind
  WHEN 'pago' THEN 'payment' WHEN 'producto' THEN 'product' WHEN 'ninguno' THEN 'none'
  WHEN 'no_se_pudo' THEN 'unreadable' ELSE kind END;

UPDATE whatsapp_send SET state = CASE state
  WHEN 'enviando' THEN 'sending' WHEN 'enviado' THEN 'sent' WHEN 'rechazado' THEN 'rejected'
  WHEN 'en_duda' THEN 'in_doubt' WHEN 'fuera_de_plazo' THEN 'out_of_window' ELSE state END;

UPDATE agent_gap SET outcome = CASE outcome
  WHEN 'respondida' THEN 'answered' WHEN 'quitada' THEN 'removed' ELSE outcome END
  WHERE outcome IS NOT NULL;

UPDATE customer_fact SET key = CASE key
  WHEN 'medida' THEN 'measure' WHEN 'distrito' THEN 'district' WHEN 'cumpleanos' THEN 'birthday'
  WHEN 'canal' THEN 'channel' WHEN 'gustos' THEN 'tastes' ELSE key END;
UPDATE customer_fact SET source = CASE source
  WHEN 'pedido' THEN 'order' WHEN 'respuesta' THEN 'reply' WHEN 'tienda' THEN 'store' ELSE source END;

UPDATE customer_consent SET state = CASE state
  WHEN 'si' THEN 'yes' WHEN 'baja' THEN 'unsubscribed' ELSE state END;
UPDATE customer_consent SET channel = 'test' WHERE channel = 'prueba';

UPDATE customer_profile SET segment = CASE segment
  WHEN 'frecuente' THEN 'frequent' WHEN 'nueva' THEN 'new' WHEN 'riesgo' THEN 'at_risk'
  WHEN 'dormida' THEN 'dormant' WHEN 'perdida' THEN 'lost' WHEN 'sin_compras' THEN 'no_purchases'
  ELSE segment END;
UPDATE customer_profile SET price_sensitivity = CASE price_sensitivity
  WHEN 'rebaja' THEN 'discount' WHEN 'liquidacion' THEN 'clearance' ELSE price_sensitivity END
  WHERE price_sensitivity IS NOT NULL;

UPDATE customer_event SET action = CASE action
  WHEN 'unida' THEN 'merged' WHEN 'separada' THEN 'split' WHEN 'distintas' THEN 'distinct'
  ELSE action END;

-- Los filtros de un grupo guardado: sus claves (`grupo` → `segment`…) y los valores que lo piden.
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
  WHERE g.filters ?| ARRAY['grupo', 'medida', 'categoria', 'distrito', 'promociones', 'orden'];

UPDATE store_agent SET
  tone = CASE tone WHEN 'cercana' THEN 'friendly' WHEN 'directa' THEN 'direct' ELSE tone END,
  address = CASE address WHEN 'tu' THEN 'informal' WHEN 'usted' THEN 'formal' ELSE address END,
  emojis = CASE emojis WHEN 'ninguno' THEN 'none' WHEN 'pocos' THEN 'few' ELSE emojis END;
ALTER TABLE "store_agent" ALTER COLUMN "tone" SET DEFAULT 'friendly';
ALTER TABLE "store_agent" ALTER COLUMN "address" SET DEFAULT 'informal';
ALTER TABLE "store_agent" ALTER COLUMN "emojis" SET DEFAULT 'few';

UPDATE argos_action_setting SET action = CASE action
  WHEN 'carrito' THEN 'cart' WHEN 'combina' THEN 'pairs_with' WHEN 'recompra' THEN 'repurchase'
  WHEN 'cumpleanos' THEN 'birthday' WHEN 'recuperar' THEN 'win_back' WHEN 'despertar' THEN 'wake_up'
  WHEN 'nuevo' THEN 'new' WHEN 'liquidacion' THEN 'clearance' ELSE action END;
UPDATE argos_action_setting SET mode = CASE mode
  WHEN 'solo' THEN 'auto' WHEN 'permiso' THEN 'permission' WHEN 'pausa' THEN 'paused' ELSE mode END;

UPDATE argos_brief SET action = CASE action
  WHEN 'carrito' THEN 'cart' WHEN 'combina' THEN 'pairs_with' WHEN 'recompra' THEN 'repurchase'
  WHEN 'cumpleanos' THEN 'birthday' WHEN 'recuperar' THEN 'win_back' WHEN 'despertar' THEN 'wake_up'
  WHEN 'nuevo' THEN 'new' WHEN 'liquidacion' THEN 'clearance' ELSE action END;
UPDATE argos_brief SET state = CASE state
  WHEN 'planeado' THEN 'planned' WHEN 'espera_permiso' THEN 'waiting_permission'
  WHEN 'espera_presupuesto' THEN 'waiting_budget' WHEN 'escrito' THEN 'written'
  WHEN 'cerrado' THEN 'closed' WHEN 'descartado' THEN 'discarded' ELSE state END;
UPDATE argos_brief SET send_state = CASE send_state
  WHEN 'en_cola' THEN 'queued' WHEN 'enviado' THEN 'sent' WHEN 'entregado' THEN 'delivered'
  WHEN 'leido' THEN 'read' WHEN 'fallido' THEN 'failed' ELSE send_state END
  WHERE send_state IS NOT NULL;
UPDATE argos_brief SET waits_for = CASE waits_for
  WHEN 'permiso' THEN 'permission' WHEN 'presupuesto' THEN 'budget' ELSE waits_for END
  WHERE waits_for IS NOT NULL;
ALTER TABLE "argos_brief" ALTER COLUMN "state" SET DEFAULT 'planned';

/* ------------------------------------------------------------------ 4. Volver a crear los CHECK */

ALTER TABLE "conversation" ADD CONSTRAINT "conversation_channel_check"
  CHECK (channel IN ('whatsapp','instagram','messenger','test'));
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_handler_check"
  CHECK (handler IN ('sofi','person'));
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_thread_check"
  CHECK ("conversation"."external_thread_id" is null or (char_length("conversation"."external_thread_id") between 1 and 200 and "conversation"."channel" <> 'test'));

ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_author_check"
  CHECK (author IN ('customer','sofi','person'));
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_external_check"
  CHECK ("conversation_message"."external_id" is null or (char_length("conversation_message"."external_id") between 1 and 200 and "conversation_message"."author" = 'customer'));
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_delivery_check"
  CHECK (("conversation_message"."delivery" is null or delivery IN ('test','unsent')) and (("conversation_message"."author" = 'customer') = ("conversation_message"."delivery" is null)));
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_follow_check"
  CHECK (("conversation_message"."follow_up" is null) = ("conversation_message"."follow_up_ref" is null) and ("conversation_message"."follow_up" is null or (follow_up IN ('payment','thanks','back_in_stock','come_back','cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance') and "conversation_message"."author" = 'sofi')));

ALTER TABLE "conversation_photo_look" ADD CONSTRAINT "conversation_photo_look_kind_check"
  CHECK (kind IN ('payment','product','none','unreadable'));
ALTER TABLE "conversation_photo_look" ADD CONSTRAINT "conversation_photo_look_product_check"
  CHECK (("conversation_photo_look"."kind" = 'product') = ("conversation_photo_look"."product_id" is not null));

ALTER TABLE "whatsapp_send" ADD CONSTRAINT "whatsapp_send_state_check"
  CHECK (state IN ('sending','sent','rejected','in_doubt','out_of_window'));

ALTER TABLE "agent_gap" ADD CONSTRAINT "agent_gap_closed_check"
  CHECK (("agent_gap"."outcome" is null) = ("agent_gap"."closed_at" is null) and ("agent_gap"."outcome" is null) = ("agent_gap"."closed_by" is null) and ("agent_gap"."outcome" is null or outcome IN ('answered','removed')));

ALTER TABLE "customer_fact" ADD CONSTRAINT "customer_fact_key_check"
  CHECK (key IN ('measure','district','birthday','channel','instagram','tastes'));
ALTER TABLE "customer_fact" ADD CONSTRAINT "customer_fact_source_check"
  CHECK (source IN ('chat','order','reply','store'));
ALTER TABLE "customer_fact" ADD CONSTRAINT "customer_fact_origin_check"
  CHECK (("customer_fact"."source" <> 'chat' or ("customer_fact"."message_id" is not null and "customer_fact"."quote" is not null)) and ("customer_fact"."source" <> 'order' or "customer_fact"."order_id" is not null));
ALTER TABLE "customer_fact" ADD CONSTRAINT "customer_fact_birthday_check"
  CHECK ("customer_fact"."key" <> 'birthday' or "customer_fact"."value" ~ '^--(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');

ALTER TABLE "customer_consent" ADD CONSTRAINT "customer_consent_state_check"
  CHECK (state IN ('yes','no','unsubscribed'));
ALTER TABLE "customer_consent" ADD CONSTRAINT "customer_consent_channel_check"
  CHECK (channel IN ('whatsapp','instagram','messenger','test'));

ALTER TABLE "customer_profile" ADD CONSTRAINT "customer_profile_segment_check"
  CHECK (segment IN ('vip','frequent','new','at_risk','dormant','lost','no_purchases'));
ALTER TABLE "customer_profile" ADD CONSTRAINT "customer_profile_sensitivity_check"
  CHECK ("customer_profile"."price_sensitivity" is null or price_sensitivity IN ('discount','clearance'));

ALTER TABLE "customer_event" ADD CONSTRAINT "customer_event_action_check"
  CHECK (action IN ('merged','split','distinct'));

ALTER TABLE "store_agent" ADD CONSTRAINT "store_agent_choices_check"
  CHECK (tone IN ('friendly','formal','direct') and address IN ('informal','formal') and emojis IN ('none','few') and ("store_agent"."handoff_over_cents" is null or "store_agent"."handoff_over_cents" > 0));

ALTER TABLE "argos_action_setting" ADD CONSTRAINT "argos_action_setting_action_check"
  CHECK (action IN ('cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance'));
ALTER TABLE "argos_action_setting" ADD CONSTRAINT "argos_action_setting_mode_check"
  CHECK (mode IN ('auto','permission','paused'));

ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_action_check"
  CHECK (action IN ('cart','pairs_with','repurchase','birthday','vip','win_back','wake_up','new','clearance'));
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_state_check"
  CHECK (state IN ('planned','waiting_permission','waiting_budget','written','closed','discarded'));
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_send_check"
  CHECK (("argos_brief"."send_state" is null or send_state IN ('queued','sent','delivered','read','failed')) and ("argos_brief"."state" in ('written','closed') or "argos_brief"."message_id" is null) and ("argos_brief"."sent_at" is null or "argos_brief"."send_state" in ('sent','delivered','read')));
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_wait_check"
  CHECK (("argos_brief"."waits_for" is null or waits_for IN ('permission','budget')) and ("argos_brief"."end_reason" is null or char_length(btrim("argos_brief"."end_reason")) between 3 and 200));

COMMIT;
