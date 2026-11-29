-- El intento pertenece al pedido de la misma tienda, incluso cuando se escribe desde el servidor.
CREATE TABLE payment_attempt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL,
  order_id uuid NOT NULL,
  provider text NOT NULL,
  provider_ref text,
  checkout_url text,
  amount_cents integer NOT NULL,
  currency text NOT NULL,
  status text NOT NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_attempt_order_fkey FOREIGN KEY (store_id, order_id) REFERENCES sale_order(store_id, id),
  CONSTRAINT payment_attempt_amount_check CHECK (amount_cents > 0 AND currency ~ '^[A-Z]{3}$'),
  CONSTRAINT payment_attempt_status_check CHECK (status IN ('open','paid','cancelled','expired','unknown'))
);--> statement-breakpoint
CREATE UNIQUE INDEX payment_attempt_active_uidx ON payment_attempt(order_id) WHERE status IN ('open','unknown');--> statement-breakpoint
CREATE UNIQUE INDEX payment_attempt_provider_uidx ON payment_attempt(store_id,provider,provider_ref);--> statement-breakpoint
-- Solo el servidor de pagos escribe. Para leer un intento, el equipo ya tiene que poder ver el pedido.
ALTER TABLE payment_attempt ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON payment_attempt FROM PUBLIC, gestoria_app;--> statement-breakpoint
GRANT SELECT ON payment_attempt TO gestoria_app;--> statement-breakpoint
CREATE POLICY payment_attempt_read ON payment_attempt FOR SELECT TO gestoria_app USING (
  store_id = app_store_id() AND EXISTS (
    SELECT 1 FROM sale_order o WHERE o.store_id = payment_attempt.store_id AND o.id = payment_attempt.order_id
  )
);
