-- Las reglas del WhatsApp de la tienda (B2).
-- 1. El número conectado lo pone y lo quita quien cambia la configuración (en el servidor), a su
--    nombre; el agente no lo toca. La clave va cifrada y la API nunca la devuelve.
-- 2. Lo que llega de la clienta (la conversación con su hilo, el mensaje con su id y su foto) y
--    cómo salió cada mensaje lo escribe solo el sistema, con el dueño de la base: la aplicación
--    solo lo lee, en su tienda.
GRANT SELECT, INSERT, DELETE ON TABLE store_whatsapp TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (phone_number_id, waba_id, display_number, verified_name, access_token_enc, hint, connected_by, connected_at) ON TABLE store_whatsapp TO gestoria_app;--> statement-breakpoint
ALTER TABLE store_whatsapp ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_whatsapp_store ON store_whatsapp FOR ALL TO gestoria_app
  USING (store_id = app_store_id())
  WITH CHECK (store_id = app_store_id() AND connected_by = app_user_id());--> statement-breakpoint
CREATE POLICY store_whatsapp_agent_create ON store_whatsapp AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent());--> statement-breakpoint
CREATE POLICY store_whatsapp_agent_change ON store_whatsapp AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (NOT app_is_agent());--> statement-breakpoint
CREATE POLICY store_whatsapp_agent_remove ON store_whatsapp AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (NOT app_is_agent());--> statement-breakpoint

GRANT SELECT ON TABLE conversation_photo TO gestoria_app;--> statement-breakpoint
ALTER TABLE conversation_photo ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY conversation_photo_read ON conversation_photo FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint

GRANT SELECT ON TABLE whatsapp_send TO gestoria_app;--> statement-breakpoint
ALTER TABLE whatsapp_send ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY whatsapp_send_read ON whatsapp_send FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint

-- La aplicación no escribe el hilo ni el id del canal: los pone el sistema al llegar el mensaje.
CREATE POLICY conversation_thread_system ON conversation AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (external_thread_id IS NULL);--> statement-breakpoint
CREATE POLICY conversation_message_external_system ON conversation_message AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (external_id IS NULL);
