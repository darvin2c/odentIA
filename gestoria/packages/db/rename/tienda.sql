-- Los valores guardados que pasan a inglés: la cuenta de la tienda, el estado de la entrada de
-- soporte, los pasos de «Primeros pasos», los avisos al celular, lo que se anota de cada tienda
-- (`store_event.action`), el viaje fallido y el acuerdo con la administración (la bandeja de
-- salida y su estado guardado). Diccionario: `tienda.md`.
--
-- Sin migración numerada: la junta quien une los renombres (no se corre `drizzle generate`). Va en
-- una sola transacción, con la aplicación detenida o con el código nuevo ya desplegado. Cada
-- paso: se sueltan las reglas que dicen los valores de antes, se cambian las filas y se vuelven
-- a poner con los de ahora.

BEGIN;--> statement-breakpoint

-- ---------------------------------------------------------------- account_copy.state
ALTER TABLE "account_copy" DROP CONSTRAINT "account_copy_state_check";--> statement-breakpoint
UPDATE "account_copy" SET "state" = CASE "state"
  WHEN 'activa' THEN 'active' WHEN 'bloqueada' THEN 'blocked' WHEN 'cerrada' THEN 'closed' ELSE "state" END;--> statement-breakpoint
ALTER TABLE "account_copy" ALTER COLUMN "state" SET DEFAULT 'active';--> statement-breakpoint
ALTER TABLE "account_copy" ADD CONSTRAINT "account_copy_state_check" CHECK (state IN ('active','blocked','closed'));--> statement-breakpoint

-- ---------------------------------------------------------------- store.failed_trip
ALTER TABLE "store" DROP CONSTRAINT "store_failed_trip_check";--> statement-breakpoint
UPDATE "store" SET "failed_trip" = CASE "failed_trip"
  WHEN 'primera_tienda' THEN 'first_store' WHEN 'clienta' THEN 'customer' WHEN 'tienda' THEN 'store' ELSE "failed_trip" END;--> statement-breakpoint
ALTER TABLE "store" ALTER COLUMN "failed_trip" SET DEFAULT 'first_store';--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_failed_trip_check" CHECK (failed_trip IN ('first_store','customer','store'));--> statement-breakpoint

-- ---------------------------------------------------------------- store_event.action
ALTER TABLE "store_event" DROP CONSTRAINT "store_event_action_check";--> statement-breakpoint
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
ALTER TABLE "store_event" ADD CONSTRAINT "store_event_action_check" CHECK (action IN ('store.created','invitation.created','invitation.canceled','invitation.accepted','invitation.sent','team.role','team.removed','account.closed','settings.payment','settings.delivery','catalog.product','catalog.sheet','settings.sofi','support.requested','support.accepted','support.rejected','support.removed','support.entered','support.left','settings.store','settings.brand','catalog.template','catalog.bulk_load','courier.added','courier.changed','courier.removed','settings.whatsapp'));--> statement-breakpoint

-- ---------------------------------------------------------------- store_support_access.state
-- La política de `store` lee el estado «aceptado» (0011): se vuelve a crear con el de ahora.
DROP POLICY store_read ON store;--> statement-breakpoint
ALTER TABLE "store_support_access" DROP CONSTRAINT "store_support_access_state_check";--> statement-breakpoint
ALTER TABLE "store_support_access" DROP CONSTRAINT "store_support_access_answer_check";--> statement-breakpoint
UPDATE "store_support_access" SET "state" = CASE "state"
  WHEN 'pedido' THEN 'requested' WHEN 'aceptado' THEN 'accepted' WHEN 'rechazado' THEN 'rejected' WHEN 'quitado' THEN 'removed' ELSE "state" END;--> statement-breakpoint
ALTER TABLE "store_support_access" ALTER COLUMN "state" SET DEFAULT 'requested';--> statement-breakpoint
ALTER TABLE "store_support_access" ADD CONSTRAINT "store_support_access_state_check" CHECK (state IN ('requested','accepted','rejected','removed'));--> statement-breakpoint
ALTER TABLE "store_support_access" ADD CONSTRAINT "store_support_access_answer_check" CHECK (("store_support_access"."state" = 'requested') = ("store_support_access"."answered_at" is null) and ("store_support_access"."answered_at" is null) = ("store_support_access"."answered_by" is null) and ("store_support_access"."expires_at" is not null) = ("store_support_access"."state" in ('accepted','removed') and "store_support_access"."answered_at" is not null) and ("store_support_access"."state" = 'removed') = ("store_support_access"."ended_at" is not null));--> statement-breakpoint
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

-- ---------------------------------------------------------------- store_setup.skipped (los pasos)
ALTER TABLE "store_setup" DROP CONSTRAINT "store_setup_skipped_check";--> statement-breakpoint
UPDATE "store_setup" SET "skipped" = ARRAY(
  SELECT CASE s WHEN 'datos' THEN 'details' WHEN 'catalogo' THEN 'catalog' WHEN 'pagos' THEN 'payments'
    WHEN 'entregas' THEN 'deliveries' WHEN 'equipo' THEN 'team' ELSE s END
  FROM unnest("skipped") WITH ORDINALITY AS t(s, n) ORDER BY n
);--> statement-breakpoint
ALTER TABLE "store_setup" ADD CONSTRAINT "store_setup_skipped_check" CHECK (skipped <@ ARRAY['details','catalog','payments','deliveries','chats','sofi','team']::text[]);--> statement-breakpoint

-- ---------------------------------------------------------------- push_choice.kinds (los avisos)
ALTER TABLE "push_choice" DROP CONSTRAINT "push_choice_kinds_check";--> statement-breakpoint
UPDATE "push_choice" SET "kinds" = ARRAY(
  SELECT CASE k WHEN 'pagos' THEN 'payments' WHEN 'no_entregado' THEN 'undelivered' WHEN 'sofi_pedido' THEN 'sofi_order'
    WHEN 'dinero' THEN 'money' WHEN 'preguntas' THEN 'questions' ELSE k END
  FROM unnest("kinds") WITH ORDINALITY AS t(k, n) ORDER BY n
) WHERE "kinds" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "push_choice" ADD CONSTRAINT "push_choice_kinds_check" CHECK ("push_choice"."kinds" is null or "push_choice"."kinds" <@ array['payments','chats','undelivered','sofi_order','money','questions']::text[]);--> statement-breakpoint

-- ---------------------------------------------------------------- contract_outbox (el acuerdo)
-- Los avisos sin enviar o guardados pasan a los nombres de ahora: su tipo, su cuerpo y su clave de
-- «no avisar dos veces». La administración acepta también los de antes por si algo ya salió.
DROP POLICY contract_outbox_create ON contract_outbox;--> statement-breakpoint
ALTER TABLE "contract_outbox" DROP CONSTRAINT "contract_outbox_type_check";--> statement-breakpoint
ALTER TABLE "contract_outbox" DROP CONSTRAINT "contract_outbox_rejected_check";--> statement-breakpoint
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
ALTER TABLE "contract_outbox" ADD CONSTRAINT "contract_outbox_type_check" CHECK (type IN ('account.opened','usage.counted','support.requested','payment.receipt','team.changed'));--> statement-breakpoint
ALTER TABLE "contract_outbox" ADD CONSTRAINT "contract_outbox_rejected_check" CHECK ("contract_outbox"."rejected_at" is null or ("contract_outbox"."sent_at" is null and "contract_outbox"."type" = 'payment.receipt'));--> statement-breakpoint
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
            AND l.state <> 'mirando'
        )
      )
    )
  );--> statement-breakpoint

-- Lo último que dijo la administración de la cuenta: su estado (`access.status`) pasa al inglés.
-- Lo que se lea con los nombres de antes también se acepta (`normalizeLegacyAccountState`).
UPDATE "contract_state" SET "state" = jsonb_set("state", '{access,status}', to_jsonb(CASE "state" -> 'access' ->> 'status'
  WHEN 'prueba' THEN 'trial' WHEN 'activa' THEN 'active' WHEN 'gracia' THEN 'grace'
  WHEN 'restringida' THEN 'restricted' WHEN 'pausada' THEN 'paused' WHEN 'cancelada' THEN 'canceled'
  WHEN 'sin_suscripcion' THEN 'no_subscription' ELSE "state" -> 'access' ->> 'status' END), false)
WHERE jsonb_typeof("state" -> 'access') = 'object' AND "state" -> 'access' ->> 'status' IS NOT NULL;--> statement-breakpoint

-- ---------------------------------------------------------------- contract_request_receipt (lo que pide la administración)
-- Los pedidos ya recibidos guardan su tipo y su respuesta; la app contesta lo mismo si llega repetido.
UPDATE "contract_request_receipt" SET
  "type" = CASE "type" WHEN 'cuenta.abrir' THEN 'account.open' WHEN 'soporte.entrar' THEN 'support.enter'
    WHEN 'equipo.quitar' THEN 'team.remove' ELSE "type" END,
  "status" = CASE "status" WHEN 'hecho' THEN 'done' WHEN 'fallo' THEN 'failed' ELSE "status" END;--> statement-breakpoint

COMMIT;
