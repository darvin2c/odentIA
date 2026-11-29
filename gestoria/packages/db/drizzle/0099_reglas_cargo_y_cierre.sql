-- Las reglas del dinero del pago contra entrega (lienzo de Pedidos, tablero 12). Como en las
-- migraciones de reglas anteriores, la tabla nueva nace cerrada a `gestoria_app`: se concede solo lo
-- que la aplicación usa y cada tienda ve solo lo suyo. Quién anota «No se entregó» (que deja el
-- cargo) y quién recibe al repartidor lo decide el servidor (`entregas` y `caja` en `permisos.ts`).
--
-- 1. El cargo del viaje que no se entregó lo deja una persona al anotar «No se entregó», a su nombre
--    y con la hora de la base: uno por ese «No se entregó» del mismo pedido. No se cambia ni se borra.
--    Sofi nunca deja un cargo.
-- 2. «Recibí» sigue a nombre de quien recibe y sin Sofi (`0027_reglas_despachos_y_caja.sql`): lo
--    cobrado con POS y con Yape o Plin va en la misma fila.
GRANT SELECT, INSERT ON TABLE order_charge TO gestoria_app;--> statement-breakpoint
ALTER TABLE order_charge ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY order_charge_read ON order_charge FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY order_charge_create ON order_charge FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND NOT app_is_agent()
  );--> statement-breakpoint
-- El cargo va con el «No se entregó» de su mismo pedido.
CREATE FUNCTION order_charge_trip() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM order_event e
    WHERE e.id = NEW.event_id AND e.order_id = NEW.order_id AND e.store_id = NEW.store_id
      AND e.action = 'not_delivered'
  ) THEN
    RAISE EXCEPTION 'el cargo del viaje va con su «No se entregó»' USING ERRCODE = '23514',
      CONSTRAINT = 'order_charge_trip_check';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION order_charge_trip() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER order_charge_trip BEFORE INSERT ON order_charge
  FOR EACH ROW EXECUTE FUNCTION order_charge_trip();
