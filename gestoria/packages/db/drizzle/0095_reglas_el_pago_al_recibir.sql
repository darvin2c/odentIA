-- Las reglas del pago contra entrega (lienzo de Pedidos, tablero 12). Como en las migraciones de
-- reglas anteriores, cada tabla nace cerrada a `gestoria_app`: se concede solo lo que la aplicación
-- usa y cada tienda ve solo lo suyo. Qué rol puede hacer qué lo decide el servidor (`permisos.ts`):
-- la política es de quien tiene «configuracion»; con cuánto paga, de quien atiende.
--
-- 1. La política la cambia una persona, a su nombre. Sofi solo la lee: la dice, no la escribe.
-- 2. Con cuánto paga se anota al armar el pedido (también Sofi) o después, una persona. Lo que pide
--    adelantar sale de la política al armarlo. Sofi no cambia ninguno de los dos después.
-- 3. Sofi no escribe en la historia que algo volvió a la tienda (eso es del cierre de Caja), ni con
--    cuánto paga después de armarlo, ni el recordatorio del día (lo escribe el sistema, con su clave).
GRANT SELECT, INSERT ON TABLE store_on_delivery_policy TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (enabled, max_cents, advance, only_returning, updated_by, updated_at) ON TABLE store_on_delivery_policy TO gestoria_app;--> statement-breakpoint
ALTER TABLE store_on_delivery_policy ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_on_delivery_policy_read ON store_on_delivery_policy FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY store_on_delivery_policy_create ON store_on_delivery_policy FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY store_on_delivery_policy_change ON store_on_delivery_policy FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent())
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id());--> statement-breakpoint

GRANT UPDATE (pays_with_cents, advance_cents) ON TABLE sale_order TO gestoria_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION sale_order_agent_dispatch() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF app_is_agent() AND (
    NEW.courier_id IS DISTINCT FROM OLD.courier_id OR NEW.agency IS DISTINCT FROM OLD.agency
    OR NEW.slot_start IS DISTINCT FROM OLD.slot_start OR NEW.slot_end IS DISTINCT FROM OLD.slot_end
  ) THEN
    RAISE EXCEPTION 'el agente no asigna repartidor, franja ni agencia' USING ERRCODE = '42501';
  END IF;
  IF app_is_agent() AND (
    NEW.held_until IS DISTINCT FROM OLD.held_until OR NEW.packed_at IS DISTINCT FROM OLD.packed_at
    OR NEW.packed_by IS DISTINCT FROM OLD.packed_by
  ) THEN
    RAISE EXCEPTION 'el agente no separa ni empaca' USING ERRCODE = '42501';
  END IF;
  IF app_is_agent() AND (
    NEW.pays_with_cents IS DISTINCT FROM OLD.pays_with_cents
    OR NEW.advance_cents IS DISTINCT FROM OLD.advance_cents
  ) THEN
    RAISE EXCEPTION 'el agente no cambia con cuánto paga ni lo que se adelanta' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE POLICY order_event_agent_on_delivery ON order_event AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent() OR action NOT IN ('back_at_store', 'pays_with', 'payment_reminder'));
