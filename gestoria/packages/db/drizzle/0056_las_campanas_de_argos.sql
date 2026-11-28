-- Las campañas de Argos escriben su primer mensaje como un seguimiento de Sofi (con el id de su
-- encargo). El carrito reemplaza al recordatorio de pago y recuperar y despertar al «invitar a
-- volver»: lo que la tienda apagó de esos dos queda en pausa en sus campañas.
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_follow_check";--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_follow_check" CHECK (("conversation_message"."follow_up" is null) = ("conversation_message"."follow_up_ref" is null) and ("conversation_message"."follow_up" is null or (follow_up IN ('pago','gracias','volvio','volver','carrito','combina','recompra','cumpleanos','vip','recuperar','despertar','nuevo','liquidacion') and "conversation_message"."author" = 'sofi')));--> statement-breakpoint
INSERT INTO argos_action_setting (store_id, action, mode, updated_by, updated_at)
  SELECT a.store_id, x.action, 'pausa', a.updated_by, now()
  FROM store_agent a
  CROSS JOIN LATERAL (VALUES ('carrito', a.follow_payment), ('recuperar', a.follow_return), ('despertar', a.follow_return)) AS x(action, follow)
  WHERE x.follow = false
ON CONFLICT (store_id, action) DO NOTHING;
