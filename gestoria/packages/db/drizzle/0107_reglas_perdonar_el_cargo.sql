-- Las reglas de «Perdonar el cargo» (dinero; lienzo de Pedidos, tablero 12). Como en las migraciones
-- de reglas anteriores, la tabla nueva nace cerrada a `gestoria_app`: se concede solo lo que la
-- aplicación usa y cada tienda ve solo lo suyo. Quién perdona (quien confirma pagos,
-- `pagos.confirmar` en `permisos.ts`) lo decide el servidor.
--
-- 1. Lo perdona una persona, a su nombre y con la hora de la base. Sofi nunca perdona un cargo. No se
--    cambia ni se borra: para cobrarlo otra vez no se deshace, queda como está.
-- 2. La anulación va con su cargo (del mismo pedido y la misma tienda) y con su «cargo_perdonado» en
--    la historia de ese pedido. Sofi tampoco escribe esa línea.
GRANT SELECT, INSERT ON TABLE order_charge_waiver TO gestoria_app;--> statement-breakpoint
ALTER TABLE order_charge_waiver ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY order_charge_waiver_read ON order_charge_waiver FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY order_charge_waiver_create ON order_charge_waiver FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND NOT app_is_agent()
  );--> statement-breakpoint
CREATE FUNCTION order_charge_waiver_check() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM order_charge c
    WHERE c.id = NEW.charge_id AND c.order_id = NEW.order_id AND c.store_id = NEW.store_id
  ) OR NOT EXISTS (
    SELECT 1 FROM order_event e
    WHERE e.id = NEW.event_id AND e.order_id = NEW.order_id AND e.store_id = NEW.store_id
      AND e.action = 'charge_waived'
  ) THEN
    RAISE EXCEPTION 'el cargo perdonado va con su cargo y su línea en la historia del pedido'
      USING ERRCODE = '23514', CONSTRAINT = 'order_charge_waiver_order_check';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION order_charge_waiver_check() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER order_charge_waiver_check BEFORE INSERT ON order_charge_waiver
  FOR EACH ROW EXECUTE FUNCTION order_charge_waiver_check();--> statement-breakpoint
DROP POLICY order_event_agent_on_delivery ON order_event;--> statement-breakpoint
CREATE POLICY order_event_agent_on_delivery ON order_event AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent() OR action NOT IN ('back_at_store', 'pays_with', 'payment_reminder', 'charge_waived')
  );
