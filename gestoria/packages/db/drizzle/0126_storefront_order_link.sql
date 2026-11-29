-- La dirección pública solo lleva un secreto aleatorio. La copia cifrada permite reenviarlo.
CREATE TABLE storefront_order_link (
  order_id uuid PRIMARY KEY,
  store_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  token_enc text NOT NULL,
  CONSTRAINT storefront_order_link_order_fkey FOREIGN KEY (store_id,order_id) REFERENCES sale_order(store_id,id)
);--> statement-breakpoint
ALTER TABLE storefront_order_link ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON storefront_order_link FROM PUBLIC, gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT ON storefront_order_link TO gestoria_app;--> statement-breakpoint
CREATE POLICY storefront_order_link_scope ON storefront_order_link FOR ALL TO gestoria_app
USING (store_id = app_store_id() AND app_courier_id() IS NULL AND EXISTS (
  SELECT 1 FROM sale_order o WHERE o.id = order_id AND o.store_id = storefront_order_link.store_id
  AND NOT o.test AND (NOT app_is_agent() OR o.created_by = app_user_id())
))
WITH CHECK (store_id = app_store_id() AND app_courier_id() IS NULL AND EXISTS (
  SELECT 1 FROM sale_order o WHERE o.id = order_id AND o.store_id = storefront_order_link.store_id
  AND NOT o.test AND o.state = 'to_pay' AND (NOT app_is_agent() OR o.created_by = app_user_id())
));--> statement-breakpoint
-- El equipo puede sustituir un enlace que se compartió por error.
GRANT UPDATE (token_hash, token_enc) ON storefront_order_link TO gestoria_app;--> statement-breakpoint
CREATE POLICY storefront_order_link_rotate ON storefront_order_link AS RESTRICTIVE FOR UPDATE TO gestoria_app
USING (NOT app_is_agent()) WITH CHECK (NOT app_is_agent());
