-- Sofi lee solo los carritos atados a una conversación (los suyos), nunca los sueltos de la web,
-- que traen el nombre, el teléfono y la dirección de quien compra sin chat.
DROP POLICY storefront_cart_read ON storefront_cart;--> statement-breakpoint
CREATE POLICY storefront_cart_read ON storefront_cart FOR SELECT TO gestoria_app
  USING (
    store_id = app_store_id()
    AND (
      app_user_id() = 'agente:vitrina'
      OR (app_user_id() = 'agente:sofi' AND conversation_id IS NOT NULL)
    )
  );--> statement-breakpoint
DROP POLICY storefront_cart_order_read ON storefront_cart_order;--> statement-breakpoint
CREATE POLICY storefront_cart_order_read ON storefront_cart_order FOR SELECT TO gestoria_app
  USING (
    store_id = app_store_id()
    AND (
      app_user_id() = 'agente:vitrina'
      OR (
        app_user_id() = 'agente:sofi'
        AND EXISTS (
          SELECT 1 FROM storefront_cart c
          WHERE c.store_id = storefront_cart_order.store_id
            AND c.id = storefront_cart_order.cart_id
            AND c.conversation_id IS NOT NULL
        )
      )
    )
  );--> statement-breakpoint
-- Un enlace personal nuevo vence los de antes que nadie canjeó en esa conversación: si un mensaje
-- viejo se reenvió, ya no abre la conversación. Lo hace el sistema; la aplicación sigue sin leerla.
CREATE FUNCTION storefront_chat_expire_previous() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE storefront_chat SET expires_at = least(expires_at, now())
  WHERE store_id = NEW.store_id AND conversation_id = NEW.conversation_id
    AND redeemed_at IS NULL AND expires_at > now();
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION storefront_chat_expire_previous() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER storefront_chat_expire_previous BEFORE INSERT ON storefront_chat
  FOR EACH ROW EXECUTE FUNCTION storefront_chat_expire_previous();
