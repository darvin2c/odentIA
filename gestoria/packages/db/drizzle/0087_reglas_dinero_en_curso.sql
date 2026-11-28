-- Reglas de 0086 (lienzo de Pedidos, tablero 10; ADR 0242). Dinero.
--
-- Dinero: lo que la pasarela está devolviendo entra al libro del dinero antes de pedírselo, como «en
-- curso». Una persona (la que devuelve) lo da por hecho o por rechazado; nada más de la fila cambia.
-- El saldo único ya no dice que falta devolverlo ni que se devolvió: lo dice aparte.
GRANT UPDATE (status, provider_ref) ON TABLE order_refund TO gestoria_app;--> statement-breakpoint
CREATE POLICY order_refund_settle ON order_refund FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'en_curso' AND NOT app_is_agent())
  WITH CHECK (store_id = app_store_id() AND status IN ('hecha', 'rechazada'));--> statement-breakpoint
CREATE FUNCTION order_refund_settle_check() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.status <> 'en_curso' OR NEW.status NOT IN ('hecha', 'rechazada') THEN
    RAISE EXCEPTION 'solo se da por hecha o rechazada una devolución en curso'
      USING ERRCODE = '23514', CONSTRAINT = 'order_refund_settle_check';
  END IF;
  -- El número de devolución llega solo con la devolución hecha (en duda puede no tenerlo).
  IF NEW.provider_ref IS DISTINCT FROM OLD.provider_ref AND NEW.status <> 'hecha' THEN
    RAISE EXCEPTION 'el número de devolución va con la devolución hecha'
      USING ERRCODE = '23514', CONSTRAINT = 'order_refund_settle_check';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION order_refund_settle_check() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER order_refund_settle_check BEFORE UPDATE ON order_refund
  FOR EACH ROW EXECUTE FUNCTION order_refund_settle_check();--> statement-breakpoint

-- El saldo único: lo devuelto es lo hecho; lo que está en curso no falta devolverlo (no se pide dos
-- veces) ni cuenta como devuelto (todavía no salió). Lo rechazado no cuenta.
CREATE OR REPLACE VIEW "order_balance" WITH (security_invoker = true) AS
SELECT
  s.order_id,
  s.store_id,
  s.total_cents,
  s.confirmed_cents,
  s.pending_cents,
  CASE WHEN s.state = 'anulado' THEN 0
    ELSE greatest(s.total_cents - (s.confirmed_cents - s.refunded_cents) - s.pending_cents, 0) END AS due_cents,
  greatest(s.confirmed_cents - s.refunded_cents - s.refunding_cents - s.total_cents, 0) AS over_cents,
  (s.state <> 'anulado' AND s.pending_cents = 0
    AND s.confirmed_cents - s.refunded_cents >= s.total_cents) AS paid,
  s.refunded_cents,
  s.refunding_cents
FROM (
  SELECT
    o.id AS order_id,
    o.store_id,
    o.state,
    o.total_cents,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p
      WHERE p.order_id = o.id AND p.store_id = o.store_id AND p.status = 'confirmado'), 0)::integer AS confirmed_cents,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p
      WHERE p.order_id = o.id AND p.store_id = o.store_id AND p.status = 'por_confirmar'), 0)::integer AS pending_cents,
    coalesce((SELECT sum(r.amount_cents) FROM "order_refund" r
      WHERE r.order_id = o.id AND r.store_id = o.store_id AND r.status = 'hecha'), 0)::integer AS refunded_cents,
    coalesce((SELECT sum(r.amount_cents) FROM "order_refund" r
      WHERE r.order_id = o.id AND r.store_id = o.store_id AND r.status = 'en_curso'), 0)::integer AS refunding_cents
  FROM "sale_order" o
) s;
