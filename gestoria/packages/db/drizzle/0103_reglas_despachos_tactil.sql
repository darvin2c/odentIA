-- Las reglas de Despachos táctil (lienzo de Despachos, decisiones 20 y 21). Como en las migraciones
-- de reglas anteriores, cada tabla nueva nace cerrada a `gestoria_app`: se concede solo lo que la
-- aplicación usa y cada tienda ve solo lo suyo. Quién puede qué lo decide el servidor
-- (`permisos.ts`): los feriados son de `configuracion`, el cupo de `equipo.gestionar` y «No viene
-- hoy» de `entregas`.
--
-- 1. Los feriados los marca y los quita una persona del equipo, a su nombre. Sofi los lee (no
--    ofrece ese día) y nunca los escribe.
-- 2. «No viene hoy» lo anota una persona al confirmar «Hacerlo así», a su nombre; puede quitarlo si
--    al final vino. Sofi no lo escribe: tampoco asigna repartidor ni franja (`0027`).
-- 3. El cupo de un repartidor lo cambia el equipo, nunca Sofi (`store_courier_change` ya se lo niega
--    al agente).
GRANT SELECT, INSERT, DELETE ON TABLE store_holiday TO gestoria_app;--> statement-breakpoint
ALTER TABLE store_holiday ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_holiday_read ON store_holiday FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY store_holiday_create ON store_holiday FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY store_holiday_remove ON store_holiday FOR DELETE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent());--> statement-breakpoint

GRANT SELECT, INSERT, DELETE ON TABLE courier_absence TO gestoria_app;--> statement-breakpoint
ALTER TABLE courier_absence ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY courier_absence_read ON courier_absence FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY courier_absence_create ON courier_absence FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY courier_absence_remove ON courier_absence FOR DELETE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent());--> statement-breakpoint

GRANT UPDATE (per_slot) ON TABLE store_courier TO gestoria_app;
