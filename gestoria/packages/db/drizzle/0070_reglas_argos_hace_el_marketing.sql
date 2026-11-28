-- Las reglas de Argos que hace el marketing solo (lienzo «Clientas bien perfiladas y Argos que hace
-- el marketing solo»; ADR 0240). Como en las migraciones de reglas anteriores, cada tabla nace
-- cerrada a `gestoria_app`: se concede solo lo que la aplicación usa y cada tienda ve solo lo suyo.
-- Quién decide qué en la pantalla lo dice el servidor (`argos.decidir` de `permisos.ts`).
GRANT SELECT, INSERT ON TABLE argos_settings TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (week_cap, month_cap, meta_budget_cents, budget_extra_cents, budget_month, from_hour, until_hour, days, updated_by, updated_at) ON TABLE argos_settings TO gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE argos_action_setting TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (mode, updated_by, updated_at) ON TABLE argos_action_setting TO gestoria_app;--> statement-breakpoint
GRANT SELECT ON TABLE meta_rate TO gestoria_app;--> statement-breakpoint
-- Las tarifas de Meta son las mismas para todas las tiendas: cualquiera las lee, nadie de la app
-- las cambia (las pone una migración).
ALTER TABLE meta_rate ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY meta_rate_read ON meta_rate FOR SELECT TO gestoria_app USING (true);--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE argos_brief TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (conversation_id, reason, offer, deadline_at, dont, state, message_id, template, cost_micros, send_state, sent_at, decided_by, decided_at, updated_at) ON TABLE argos_brief TO gestoria_app;--> statement-breakpoint

ALTER TABLE argos_settings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE argos_action_setting ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE argos_brief ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- Las reglas de Argos (tope, presupuesto, horario y cómo sale cada campaña) las pone una persona:
-- ni Sofi ni Argos se las cambian.
CREATE POLICY argos_settings_read ON argos_settings FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY argos_settings_create ON argos_settings FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY argos_settings_change ON argos_settings FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent())
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY argos_action_setting_read ON argos_action_setting FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY argos_action_setting_create ON argos_action_setting FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY argos_action_setting_change ON argos_action_setting FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent())
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint

-- Los encargos: los escribe Argos. Una persona solo decide (da el sí o lo quita), a su nombre.
-- Sofi los lee para conversar, sin cambiarlos.
CREATE POLICY argos_brief_read ON argos_brief FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY argos_brief_create ON argos_brief FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND app_user_id() = 'agente:argos');--> statement-breakpoint
CREATE POLICY argos_brief_change ON argos_brief FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND (app_user_id() = 'agente:argos' OR NOT app_is_agent()))
  WITH CHECK (
    store_id = app_store_id()
    AND (
      app_user_id() = 'agente:argos'
      OR (NOT app_is_agent() AND decided_by = app_user_id() AND state IN ('planeado', 'descartado'))
    )
  );--> statement-breakpoint

-- Un pedido lleva su encargo solo si lo arma Sofi en la conversación de ese encargo.
ALTER TABLE sale_order ADD CONSTRAINT sale_order_argos_brief_fkey FOREIGN KEY (store_id, argos_brief_id) REFERENCES argos_brief (store_id, id);--> statement-breakpoint
CREATE POLICY sale_order_argos_brief ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    argos_brief_id IS NULL
    OR (
      app_user_id() = 'agente:sofi'
      AND EXISTS (
        SELECT 1 FROM argos_brief b
        WHERE b.store_id = sale_order.store_id AND b.id = sale_order.argos_brief_id
          AND b.conversation_id = sale_order.conversation_id
      )
    )
  );--> statement-breakpoint

-- Lo que cobra Meta en Perú desde el 1 de octubre de 2026 (whatsappbusiness.com, tarifas en PEN):
-- marketing S/ 0,2339; utilidad y servicio S/ 0,0998 por mensaje entregado.
INSERT INTO meta_rate (country, category, currency, rate_micros, valid_from) VALUES
  ('PE', 'marketing', 'PEN', 233900, '2026-10-01'),
  ('PE', 'utility', 'PEN', 99800, '2026-10-01'),
  ('PE', 'service', 'PEN', 99800, '2026-10-01');
--> statement-breakpoint
-- Las reglas de los encargos de Argos (ADR 0240), sobre `0055_reglas_argos_hace_el_marketing.sql`.
-- Lo nuevo de `0057` lo escribe Argos, con el rol de la aplicación.
GRANT UPDATE (waits_for, end_reason) ON TABLE argos_brief TO gestoria_app;--> statement-breakpoint

-- Una persona solo decide: da el sí o quita a la clienta, a su nombre (`argos_brief_change`). La
-- regla de la fila no ve lo de antes, así que una persona podía cambiar de paso el motivo, la oferta,
-- el plazo o el costo. Este disparador lo frena: si quien escribe no es Argos, solo cambian el
-- estado, quién lo decidió, cuándo y la hora del cambio; lo demás queda igual o es un error. El dueño
-- de la base (sin `app.user_id`) no pasa por aquí.
CREATE FUNCTION argos_brief_person_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  decided text[] := ARRAY['state', 'decided_by', 'decided_at', 'updated_at'];
BEGIN
  IF app_user_id() IS NOT NULL AND app_user_id() <> 'agente:argos'
    AND (to_jsonb(NEW) - decided) IS DISTINCT FROM (to_jsonb(OLD) - decided) THEN
    RAISE EXCEPTION 'una persona solo decide el encargo: el sí o quitarlo' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION argos_brief_person_change() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER argos_brief_person_change BEFORE UPDATE ON argos_brief
  FOR EACH ROW EXECUTE FUNCTION argos_brief_person_change();
