-- Las reglas de `0131_payment_rules.sql` para la aplicación. Como en las migraciones de reglas
-- anteriores, lo nuevo nace cerrado a `gestoria_app`: se concede solo lo que la aplicación usa y
-- cada tienda ve solo lo suyo. Qué rol puede hacer qué lo decide el servidor (`permissions.ts`).
--
-- 1. El adelanto en porcentaje y qué pasa con él los cambia una persona en Cobros, como lo demás de
--    la política del pago al recibir (`0103`). «Doy factura», en Datos de la tienda (`0091`).
-- 2. Lo que la tienda se queda al anular lo fija una persona al anular. Sofi no lo cambia.
-- 3. La factura de la clienta: la tienda la ve, la anota y la marca facturada. Sofi no la escribe
--    (la pide la clienta en la página, que escribe el sistema) ni el repartidor la ve.
-- 4. Sofi no escribe en la historia el recordatorio de la captura (lo escribe el sistema, con su
--    clave) ni los pasos de la factura.
GRANT UPDATE (advance_percent, advance_on_failure) ON TABLE store_on_delivery_policy TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (issues_invoices) ON TABLE store TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (kept_cents) ON TABLE sale_order TO gestoria_app;--> statement-breakpoint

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
  IF app_is_agent() AND NEW.kept_cents IS DISTINCT FROM OLD.kept_cents THEN
    RAISE EXCEPTION 'el agente no decide qué se queda la tienda de lo pagado' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

GRANT SELECT, INSERT, DELETE ON TABLE order_invoice TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (customer_id, tax_id, legal_name, tax_address, email, status, pdf_key, issued_by, issued_at, updated_at) ON TABLE order_invoice TO gestoria_app;--> statement-breakpoint
ALTER TABLE order_invoice ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY order_invoice_read ON order_invoice FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY order_invoice_create ON order_invoice FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND requested_by = app_user_id());--> statement-breakpoint
CREATE POLICY order_invoice_change ON order_invoice FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id())
  WITH CHECK (store_id = app_store_id() AND (issued_by IS NULL OR issued_by = app_user_id()));--> statement-breakpoint
-- Volver a boleta: solo lo que todavía no se emitió.
CREATE POLICY order_invoice_remove ON order_invoice FOR DELETE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'pending');--> statement-breakpoint
CREATE POLICY order_invoice_agent ON order_invoice AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (NOT app_is_agent()) WITH CHECK (NOT app_is_agent());--> statement-breakpoint
CREATE POLICY order_invoice_courier ON order_invoice AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint

CREATE POLICY order_event_agent_payment_rules ON order_event AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent() OR action NOT IN ('proof_waiting', 'invoice'));
