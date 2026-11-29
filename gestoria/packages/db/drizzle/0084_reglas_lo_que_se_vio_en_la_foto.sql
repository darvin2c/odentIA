-- Las reglas de lo que se vio en la foto de la clienta (mesa «Imágenes en gestorIA», 28 nov 2026).
-- La escribe el sistema (el dueño de la base) al responder Sofi; la aplicación y el agente solo la
-- leen, de su tienda. Nadie la cambia ni la borra.
GRANT SELECT ON TABLE conversation_photo_look TO gestoria_app;--> statement-breakpoint
ALTER TABLE conversation_photo_look ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY conversation_photo_look_read ON conversation_photo_look FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());
