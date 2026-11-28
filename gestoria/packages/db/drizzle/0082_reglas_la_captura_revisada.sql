-- Las reglas de la captura revisada (mesa «Imágenes en gestorIA», 27 nov 2026).
--
-- 1. La lectura de una captura la escribe el sistema (el dueño de la base), en su vuelta, fuera del
--    candado del pedido: la aplicación solo la lee, de su tienda. Nadie la cambia ni la borra.
-- 2. «Corregir lo anotado»: un pago por confirmar de una captura puede cambiar su monto y su número
--    de operación, sin revisión, a nombre de nadie. Es el único paso nuevo de `order_payment_step`;
--    el resto sigue igual (de por confirmar a confirmado o no coincide, y deshacer una captura
--    confirmada). El agente no corrige (la regla restrictiva `order_payment_agent_review` sigue).
GRANT SELECT ON TABLE order_payment_check TO gestoria_app;--> statement-breakpoint
ALTER TABLE order_payment_check ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY order_payment_check_read ON order_payment_check FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint

GRANT UPDATE (amount_cents, operation) ON TABLE order_payment TO gestoria_app;--> statement-breakpoint
CREATE POLICY order_payment_correct ON order_payment FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'por_confirmar' AND kind = 'comprobante')
  WITH CHECK (store_id = app_store_id() AND status = 'por_confirmar' AND reviewed_by IS NULL);--> statement-breakpoint

CREATE OR REPLACE FUNCTION order_payment_step() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Revisar y deshacer no cambian lo anotado: el monto y la operación se corrigen aparte.
  IF OLD.status = 'por_confirmar' AND NEW.status IN ('confirmado', 'no_coincide')
    AND NEW.amount_cents = OLD.amount_cents AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'confirmado' AND OLD.kind = 'comprobante' AND NEW.status = 'por_confirmar'
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL
    AND NEW.amount_cents = OLD.amount_cents AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    RETURN NEW;
  END IF;
  -- Corregir lo anotado: solo el monto y el número de operación de una captura por confirmar.
  IF OLD.status = 'por_confirmar' AND NEW.status = 'por_confirmar' AND OLD.kind = 'comprobante'
    AND NEW.kind = 'comprobante' AND NEW.amount_cents > 0
    AND NEW.note IS NOT DISTINCT FROM OLD.note
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'un pago solo da los pasos de su revisión' USING ERRCODE = '23514',
    CONSTRAINT = 'order_payment_step_check';
END
$$;
