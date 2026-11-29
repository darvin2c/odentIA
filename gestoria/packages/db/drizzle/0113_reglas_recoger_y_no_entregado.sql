-- Las reglas de «Recoger» y «No se entregó» en la app del repartidor (ADR 0247, segunda parte). Como
-- en `0111_reglas_gestoria_reparto.sql`, en el modo repartidor la base parte de nada y abre solo lo
-- que esas dos operaciones de Despachos usan, y solo de los pedidos que él ve:
--
-- 1. «Recoger» (`receiveCaseIn`, la misma operación de «Llegó lo que vuelve»): el caso del pedido de
--    su cambio o devolución, su foto del recojo y lo que el caso le cuenta al pedido entregado
--    (la historia de ese pedido, que él no ve: solo puede agregarle «return_case» y «notice»). Los
--    productos de lo que recoge (su foto) se ven igual que los de lo que entrega.
-- 2. «No se entregó» (`markMissed`): el cargo del viaje, cuando la regla de la tienda dice que lo
--    paga la clienta, a nombre de quien lo anota. Nunca lo cambia ni lo perdona.

-- Ve el caso del pedido que ve, sin ver el pedido entregado: para lo que el caso le cuenta.
CREATE FUNCTION courier_sees_case_order(p_order uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM return_case c
    WHERE c.order_id = p_order AND c.exchange_order_id IS NOT NULL
      AND courier_sees_order(c.exchange_order_id)
  )
$$;--> statement-breakpoint

-- 1. El caso: lo lee y lo recibe (aprobado → recibido) si es el de un pedido suyo; no crea ni borra.
DROP POLICY return_case_courier_closed ON return_case;--> statement-breakpoint
CREATE POLICY return_case_courier_read ON return_case AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (
    app_courier_id() IS NULL
    OR (exchange_order_id IS NOT NULL AND courier_sees_order(exchange_order_id))
  );--> statement-breakpoint
CREATE POLICY return_case_courier_change ON return_case AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (
    app_courier_id() IS NULL
    OR (exchange_order_id IS NOT NULL AND courier_sees_order(exchange_order_id))
  )
  WITH CHECK (
    app_courier_id() IS NULL
    OR (
      exchange_order_id IS NOT NULL AND courier_sees_order(exchange_order_id)
      AND state IN ('approved', 'received')
      AND (courier_id IS NULL OR courier_id = app_courier_id())
    )
  );--> statement-breakpoint
CREATE POLICY return_case_courier_create ON return_case AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY return_case_courier_remove ON return_case AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint

-- La foto del recojo: la toma él (nunca la de la falla); ve las de los casos que ve.
DROP POLICY return_case_photo_courier_closed ON return_case_photo;--> statement-breakpoint
CREATE POLICY return_case_photo_courier_read ON return_case_photo AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (
    app_courier_id() IS NULL
    OR EXISTS (SELECT 1 FROM return_case c WHERE c.id = return_case_photo.case_id)
  );--> statement-breakpoint
CREATE POLICY return_case_photo_courier_create ON return_case_photo AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    app_courier_id() IS NULL
    OR (kind = 'pickup' AND EXISTS (SELECT 1 FROM return_case c WHERE c.id = return_case_photo.case_id))
  );--> statement-breakpoint
CREATE POLICY return_case_photo_courier_change ON return_case_photo AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY return_case_photo_courier_remove ON return_case_photo AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint

-- La historia: la de sus pedidos como antes; del pedido entregado de su caso, solo agrega lo que el
-- caso le cuenta («return_case») y su aviso, sin leerla.
DROP POLICY order_event_courier ON order_event;--> statement-breakpoint
CREATE POLICY order_event_courier_read ON order_event AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY order_event_courier_create ON order_event AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    app_courier_id() IS NULL OR courier_sees_order(order_id)
    OR (action IN ('return_case', 'notice') AND courier_sees_case_order(order_id))
  );--> statement-breakpoint
CREATE POLICY order_event_courier_change ON order_event AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id))
  WITH CHECK (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY order_event_courier_remove ON order_event AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint

-- Los productos de lo que recoge, igual que los de lo que entrega.
DO $$
DECLARE
  rule record;
BEGIN
  FOR rule IN SELECT * FROM (VALUES
    ('product', 'product.id'),
    ('product_photo', 'product_photo.product_id'),
    ('product_color', 'product_color.product_id')
  ) AS r(name, col) LOOP
    EXECUTE format('DROP POLICY %I ON %I', rule.name || '_courier_write', rule.name);
    EXECUTE format(
      'CREATE POLICY %I ON %I AS RESTRICTIVE FOR ALL TO gestoria_app USING (app_courier_id() IS NULL OR EXISTS (SELECT 1 FROM sale_order_line l WHERE l.product_id = %s) OR EXISTS (SELECT 1 FROM sale_order_return r WHERE r.product_id = %s)) WITH CHECK (app_courier_id() IS NULL)',
      rule.name || '_courier_write', rule.name, rule.col, rule.col
    );
  END LOOP;
END
$$;--> statement-breakpoint

-- 2. El cargo del viaje que no se entregó: lo lee de sus pedidos y lo deja al anotar «No se entregó»
-- (el disparador `order_charge_trip` lo ata a ese «No se entregó»); nunca lo cambia ni lo borra.
DROP POLICY order_charge_courier_closed ON order_charge;--> statement-breakpoint
CREATE POLICY order_charge_courier_read ON order_charge AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY order_charge_courier_create ON order_charge AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (app_courier_id() IS NULL OR (kind = 'trip' AND courier_sees_order(order_id)));--> statement-breakpoint
CREATE POLICY order_charge_courier_change ON order_charge AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY order_charge_courier_remove ON order_charge AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);
