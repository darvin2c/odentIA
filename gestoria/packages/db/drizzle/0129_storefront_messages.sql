-- Conversar con Sofi desde la vitrina. «web» es un canal propio y aislado: sin hilo de otro canal y
-- nunca unido por el teléfono. Lo que Sofi responde en la web sale como «web»: el envío por WhatsApp
-- toma solo lo «unsent», así que nunca lo manda. Lo que llega de la web lo escribe el sistema (como
-- lo de los demás canales); la aplicación no gana ningún permiso.
ALTER TABLE conversation DROP CONSTRAINT conversation_channel_check;--> statement-breakpoint
ALTER TABLE conversation ADD CONSTRAINT conversation_channel_check CHECK (channel IN ('whatsapp','instagram','messenger','test','web'));--> statement-breakpoint
ALTER TABLE conversation_message DROP CONSTRAINT conversation_message_delivery_check;--> statement-breakpoint
ALTER TABLE conversation_message ADD CONSTRAINT "conversation_message_delivery_check" CHECK (("conversation_message"."delivery" is null or delivery IN ('test','unsent','sent_externally','web')) and (("conversation_message"."author" = 'customer') = ("conversation_message"."delivery" is null)));--> statement-breakpoint
-- «Seguir por WhatsApp»: un código al azar del carrito (aquí, su huella), de un solo uso. Lo pone y
-- lo gasta el sistema.
ALTER TABLE storefront_cart ADD COLUMN follow_hash text;--> statement-breakpoint
ALTER TABLE storefront_cart ADD COLUMN follow_expires_at timestamptz;--> statement-breakpoint
ALTER TABLE storefront_cart ADD CONSTRAINT storefront_cart_follow_check CHECK ((follow_hash IS NULL) = (follow_expires_at IS NULL) AND (follow_hash IS NULL OR follow_hash ~ '^[0-9a-f]{64}$'));--> statement-breakpoint
CREATE UNIQUE INDEX storefront_cart_follow_uidx ON storefront_cart(follow_hash) WHERE follow_hash IS NOT NULL;
