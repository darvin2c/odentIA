-- Las reglas del dinero de los cambios y devoluciones (lienzo de Pedidos, tablero 10). Como en las
-- migraciones de reglas anteriores, la tabla nueva nace cerrada a `gestoria_app`: se concede solo lo
-- que la aplicación usa y cada tienda ve solo lo suyo. Quién deja un saldo a favor o devuelve dinero
-- lo decide el servidor (`pagos.confirmar` y `entregas` en `permisos.ts`).
--
-- 1. El saldo a favor lo deja una persona, a su nombre y con la hora de la base: no se cambia ni se
--    borra. Sofi nunca lo deja (tampoco devuelve dinero: `0033_reglas_dinero_devuelto.sql`).
-- 2. Un pedido usa un saldo a favor solo de su misma clienta (o de una ficha unida a ella), que no
--    venció y hasta lo que le queda: lo cuida la base al anotar y al cambiar el pedido, también si lo
--    arma Sofi. Lo usado en un pedido anulado vuelve a ser de la clienta.
GRANT SELECT, INSERT ON TABLE customer_credit TO gestoria_app;--> statement-breakpoint
ALTER TABLE customer_credit ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY customer_credit_read ON customer_credit FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY customer_credit_create ON customer_credit FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id() AND created_at = now());--> statement-breakpoint
CREATE POLICY customer_credit_agent ON customer_credit AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent());--> statement-breakpoint

-- La llave del saldo que usa un pedido (fuera del esquema de Drizzle: se referirían uno al otro).
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_credit_fkey" FOREIGN KEY ("store_id","credit_id") REFERENCES "public"."customer_credit"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
GRANT UPDATE (credit_id, credit_cents) ON TABLE sale_order TO gestoria_app;--> statement-breakpoint

CREATE FUNCTION sale_order_credit_check() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  credit customer_credit;
  used integer;
  mine uuid;
  theirs uuid;
BEGIN
  IF NEW.credit_id IS NULL THEN
    RETURN NEW;
  END IF;
  -- Dos pedidos a la vez no gastan dos veces el mismo saldo.
  SELECT * INTO credit FROM customer_credit
    WHERE id = NEW.credit_id AND store_id = NEW.store_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ese saldo a favor no es de esta tienda' USING ERRCODE = '23514',
      CONSTRAINT = 'sale_order_credit_owner_check';
  END IF;
  SELECT coalesce(c.merged_into, c.id) INTO mine FROM customer c WHERE c.id = NEW.customer_id;
  SELECT coalesce(c.merged_into, c.id) INTO theirs FROM customer c WHERE c.id = credit.customer_id;
  IF mine IS NULL OR mine IS DISTINCT FROM theirs THEN
    RAISE EXCEPTION 'ese saldo a favor es de otra clienta' USING ERRCODE = '23514',
      CONSTRAINT = 'sale_order_credit_owner_check';
  END IF;
  -- Al anotarlo (o al cambiar cuánto usa), el saldo tiene que estar vigente; bajar lo usado, no.
  IF (TG_OP = 'INSERT' OR NEW.credit_cents > OLD.credit_cents OR NEW.credit_id IS DISTINCT FROM OLD.credit_id)
    AND credit.expires_at IS NOT NULL AND credit.expires_at <= now() THEN
    RAISE EXCEPTION 'ese saldo a favor ya venció' USING ERRCODE = '23514',
      CONSTRAINT = 'sale_order_credit_expired_check';
  END IF;
  SELECT coalesce(sum(o.credit_cents), 0) INTO used FROM sale_order o
    WHERE o.credit_id = NEW.credit_id AND o.id <> NEW.id AND o.state <> 'anulado';
  IF NEW.state <> 'anulado' AND used + NEW.credit_cents > credit.amount_cents THEN
    RAISE EXCEPTION 'no alcanza el saldo a favor' USING ERRCODE = '23514',
      CONSTRAINT = 'sale_order_credit_amount_check';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION sale_order_credit_check() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER sale_order_credit_check BEFORE INSERT OR UPDATE OF credit_id, credit_cents, state
  ON sale_order FOR EACH ROW EXECUTE FUNCTION sale_order_credit_check();--> statement-breakpoint

-- Lo devuelto como saldo a favor va con su saldo, de ese mismo pedido y por lo mismo.
CREATE FUNCTION order_refund_credit_check() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.credit_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM customer_credit c
    WHERE c.id = NEW.credit_id AND c.store_id = NEW.store_id AND c.order_id = NEW.order_id
      AND c.amount_cents = NEW.amount_cents
  ) THEN
    RAISE EXCEPTION 'lo devuelto como saldo a favor va con su saldo' USING ERRCODE = '23514',
      CONSTRAINT = 'order_refund_credit_check';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION order_refund_credit_check() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER order_refund_credit_check BEFORE INSERT ON order_refund
  FOR EACH ROW EXECUTE FUNCTION order_refund_credit_check();
