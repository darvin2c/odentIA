-- Las reglas de «Mi plata hoy» en la app del repartidor (ADR 0247, segunda parte). Reparto solo
-- MUESTRA lo que el repartidor cobró en efectivo y lo que la tienda ya le recibió; no cambia cómo lo
-- recibe la tienda (`receiveCash`, Caja). Como en las reglas anteriores, el modo repartidor parte de
-- nada y abre solo lo que esa pantalla lee, y solo lo suyo:
--
-- 1. Sus cobros en efectivo en la puerta (`order_payment`, tipo 10, a su nombre): también los de
--    otros días que nadie recibió, aunque el pedido ya no esté en su ventana. Un pedido de prueba
--    nunca (lo mira `courier_real_order`, que no abre `sale_order`).
-- 2. Los «Recibí» que se le hicieron (`cash_handover`) y qué pagos cubrió cada uno
--    (`cash_handover_payment`). Solo lectura: recibir sigue siendo de la tienda.

-- Es un pedido de verdad (no de prueba). Solo dice eso, de un pedido de su tienda: no abre la fila.
CREATE FUNCTION courier_real_order(p_order uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT app_courier_ok() AND EXISTS (
    SELECT 1 FROM sale_order o WHERE o.id = p_order AND o.store_id = app_store_id() AND NOT o.test
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION courier_real_order(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION courier_real_order(uuid) TO gestoria_app;--> statement-breakpoint

-- 1. Sus pagos: los de los pedidos que ve, como antes, y su efectivo en la puerta de cualquier día.
DROP POLICY order_payment_courier_read ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_courier_read ON order_payment AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (
    app_courier_id() IS NULL
    OR courier_sees_order(order_id)
    OR (
      kind = 'on_delivery' AND method_type = '10' AND courier_id = app_courier_id()
      AND courier_real_order(order_id)
    )
  );--> statement-breakpoint

-- 2. Sus «Recibí», solo lectura.
DROP POLICY cash_handover_courier_closed ON cash_handover;--> statement-breakpoint
CREATE POLICY cash_handover_courier_read ON cash_handover AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (app_courier_id() IS NULL OR (app_courier_ok() AND courier_id = app_courier_id()));--> statement-breakpoint
CREATE POLICY cash_handover_courier_create ON cash_handover AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY cash_handover_courier_change ON cash_handover AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY cash_handover_courier_remove ON cash_handover AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint

DROP POLICY cash_handover_payment_courier_closed ON cash_handover_payment;--> statement-breakpoint
CREATE POLICY cash_handover_payment_courier_read ON cash_handover_payment AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (
    app_courier_id() IS NULL
    OR EXISTS (SELECT 1 FROM cash_handover h WHERE h.id = cash_handover_payment.handover_id)
  );--> statement-breakpoint
CREATE POLICY cash_handover_payment_courier_create ON cash_handover_payment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY cash_handover_payment_courier_change ON cash_handover_payment AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY cash_handover_payment_courier_remove ON cash_handover_payment AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);
