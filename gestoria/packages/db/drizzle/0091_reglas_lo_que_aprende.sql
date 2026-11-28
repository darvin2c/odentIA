-- Reglas de 0090 («Lo que aprende gestorIA»). Como toda tabla de gestorIA, nace cerrada a
-- `gestoria_app`: se concede solo lo que la aplicación usa y cada tienda ve solo lo suyo. Quién
-- decide lo dice el servidor (`configuracion` en `permisos.ts`).
--
-- Una persona aprueba o descarta la propuesta, a su nombre y con la hora de la base; la aprobada la
-- deja de decir una persona, también a su nombre. Nadie la cambia de otra forma ni la borra. Sofi
-- solo la lee: la frase que dice es fija del servidor, no se guarda aquí.
GRANT SELECT, INSERT ON TABLE product_fit_note TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (removed_by, removed_at) ON TABLE product_fit_note TO gestoria_app;--> statement-breakpoint
ALTER TABLE product_fit_note ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY product_fit_note_read ON product_fit_note FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY product_fit_note_create ON product_fit_note FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND decided_by = app_user_id() AND decided_at = now()
    AND removed_at IS NULL
  );--> statement-breakpoint
CREATE POLICY product_fit_note_remove ON product_fit_note FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND outcome = 'aprobada' AND removed_at IS NULL)
  WITH CHECK (store_id = app_store_id() AND removed_by = app_user_id() AND removed_at = now());--> statement-breakpoint
-- El agente nunca la escribe (como «Lo que sabe», `0058_reglas_lo_que_sabe.sql`).
CREATE POLICY product_fit_note_agent_create ON product_fit_note AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent());--> statement-breakpoint
CREATE POLICY product_fit_note_agent_remove ON product_fit_note AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (NOT app_is_agent());
