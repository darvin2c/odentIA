-- El carrito de la vitrina pública: alta sin cuenta, guardado en la base y compartido con Sofi
-- cuando nace de una conversación. Quien lo usa se reconoce solo por su clave (aquí, su huella),
-- nunca por el teléfono. La clienta escribe como `agente:vitrina` (lo fija el servidor): pasa por
-- las reglas de la tienda y, por ser un agente, por todo lo que la base le niega a un agente.
CREATE TABLE storefront_cart (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL,
  key_hash text NOT NULL,
  conversation_id uuid,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  delivery jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storefront_cart_store_id_fkey FOREIGN KEY (store_id) REFERENCES store(id) ON DELETE CASCADE,
  CONSTRAINT storefront_cart_conversation_fkey FOREIGN KEY (store_id, conversation_id)
    REFERENCES conversation(store_id, id) ON DELETE CASCADE,
  CONSTRAINT storefront_cart_store_id_key UNIQUE (store_id, id),
  CONSTRAINT storefront_cart_key_check CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT storefront_cart_lines_check CHECK (
    CASE WHEN jsonb_typeof(lines) = 'array' THEN jsonb_array_length(lines) <= 10 ELSE false END
  ),
  CONSTRAINT storefront_cart_delivery_check CHECK (delivery IS NULL OR jsonb_typeof(delivery) = 'object'),
  CONSTRAINT storefront_cart_version_check CHECK (version > 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX storefront_cart_key_uidx ON storefront_cart(key_hash);--> statement-breakpoint
CREATE INDEX storefront_cart_conversation_idx ON storefront_cart(store_id, conversation_id)
  WHERE conversation_id IS NOT NULL;--> statement-breakpoint

-- Los pedidos que salieron de un carrito (uno por pagar a la vez; después pueden venir otros).
-- La versión con que se pidió hace que repetir el mismo envío no arme dos pedidos.
CREATE TABLE storefront_cart_order (
  order_id uuid PRIMARY KEY,
  store_id uuid NOT NULL,
  cart_id uuid NOT NULL,
  cart_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storefront_cart_order_order_fkey FOREIGN KEY (store_id, order_id)
    REFERENCES sale_order(store_id, id) ON DELETE CASCADE,
  CONSTRAINT storefront_cart_order_cart_fkey FOREIGN KEY (store_id, cart_id)
    REFERENCES storefront_cart(store_id, id) ON DELETE CASCADE
);--> statement-breakpoint
CREATE UNIQUE INDEX storefront_cart_order_version_uidx ON storefront_cart_order(cart_id, cart_version);--> statement-breakpoint

ALTER TABLE storefront_cart ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE storefront_cart_order ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON storefront_cart, storefront_cart_order FROM PUBLIC, gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT ON storefront_cart TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (lines, delivery, version, updated_at) ON storefront_cart TO gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT ON storefront_cart_order TO gestoria_app;--> statement-breakpoint

-- Lo leen la vitrina y Sofi; el equipo y Argos, no.
CREATE POLICY storefront_cart_read ON storefront_cart FOR SELECT TO gestoria_app
  USING (store_id = app_store_id() AND app_user_id() IN ('agente:vitrina', 'agente:sofi'));--> statement-breakpoint
-- La web abre carritos sueltos: solo Sofi (el servidor) lo ata a su conversación.
CREATE POLICY storefront_cart_create ON storefront_cart FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id()
    AND (
      (app_user_id() = 'agente:vitrina' AND conversation_id IS NULL)
      OR (app_user_id() = 'agente:sofi' AND conversation_id IS NOT NULL)
    )
  );--> statement-breakpoint
CREATE POLICY storefront_cart_change ON storefront_cart FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND app_user_id() = 'agente:vitrina')
  WITH CHECK (store_id = app_store_id() AND app_user_id() = 'agente:vitrina');--> statement-breakpoint
CREATE POLICY storefront_cart_courier ON storefront_cart AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint

CREATE POLICY storefront_cart_order_read ON storefront_cart_order FOR SELECT TO gestoria_app
  USING (store_id = app_store_id() AND app_user_id() IN ('agente:vitrina', 'agente:sofi'));--> statement-breakpoint
-- Solo el pedido que la vitrina acaba de anotar, en la misma transacción.
CREATE POLICY storefront_cart_order_create ON storefront_cart_order FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND app_user_id() = 'agente:vitrina'
    AND EXISTS (
      SELECT 1 FROM sale_order o
      WHERE o.id = order_id AND o.store_id = storefront_cart_order.store_id
        AND o.created_by = app_user_id() AND o.created_at = now()
    )
  );--> statement-breakpoint
CREATE POLICY storefront_cart_order_courier ON storefront_cart_order AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint

-- Lo propio de la vitrina, además de lo que se le niega a todo agente: arma a su precio, sin
-- rebaja ni regalo; de un pedido suyo solo anula; no escribe pagos ni mensajes.
CREATE POLICY sale_order_storefront_create ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    coalesce(app_user_id(), '') <> 'agente:vitrina'
    OR (NOT test AND discount_cents = 0 AND gift_cents = 0 AND margin_used_cents = 0)
  );--> statement-breakpoint
CREATE POLICY sale_order_storefront_change ON sale_order AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (true)
  WITH CHECK (coalesce(app_user_id(), '') <> 'agente:vitrina' OR state = 'cancelled');--> statement-breakpoint
CREATE POLICY order_payment_storefront ON order_payment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (coalesce(app_user_id(), '') <> 'agente:vitrina');--> statement-breakpoint
CREATE POLICY conversation_message_storefront ON conversation_message AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (coalesce(app_user_id(), '') <> 'agente:vitrina');
