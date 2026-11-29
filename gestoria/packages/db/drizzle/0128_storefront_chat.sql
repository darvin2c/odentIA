-- El enlace personal de la clienta a su conversación: un secreto de un solo uso que Sofi emite y que
-- al canjearse queda como la sesión de un navegador. De los dos secretos se guarda solo la huella.
CREATE TABLE storefront_chat (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  order_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '24 hours',
  redeemed_at timestamptz,
  session_hash text UNIQUE,
  session_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT storefront_chat_conversation_fkey FOREIGN KEY (store_id, conversation_id) REFERENCES conversation(store_id, id) ON DELETE CASCADE,
  CONSTRAINT storefront_chat_order_fkey FOREIGN KEY (store_id, order_id) REFERENCES sale_order(store_id, id) ON DELETE CASCADE,
  CONSTRAINT storefront_chat_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$' AND (session_hash IS NULL OR session_hash ~ '^[0-9a-f]{64}$')),
  CONSTRAINT storefront_chat_redeemed_check CHECK ((redeemed_at IS NULL) = (session_hash IS NULL) AND (session_hash IS NULL) = (session_expires_at IS NULL))
);--> statement-breakpoint
CREATE INDEX storefront_chat_conversation_idx ON storefront_chat(store_id, conversation_id);--> statement-breakpoint
ALTER TABLE storefront_chat ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON storefront_chat FROM PUBLIC, gestoria_app;--> statement-breakpoint
-- La aplicación solo emite: ni lee, ni canjea, ni elige cuánto dura. Eso lo hace el sistema.
GRANT INSERT (store_id, conversation_id, order_id, token_hash) ON storefront_chat TO gestoria_app;--> statement-breakpoint
-- Solo Sofi, para un pedido de verdad de una conversación que llegó por WhatsApp.
CREATE POLICY storefront_chat_issue ON storefront_chat FOR INSERT TO gestoria_app
WITH CHECK (store_id = app_store_id() AND app_user_id() = 'agente:sofi' AND EXISTS (
  SELECT 1 FROM conversation c
  JOIN sale_order o ON o.store_id = c.store_id AND o.conversation_id = c.id
  WHERE c.store_id = storefront_chat.store_id AND c.id = storefront_chat.conversation_id
    AND c.channel = 'whatsapp' AND c.external_thread_id IS NOT NULL
    AND o.id = storefront_chat.order_id AND NOT o.test
));--> statement-breakpoint
CREATE POLICY storefront_chat_courier_closed ON storefront_chat AS RESTRICTIVE FOR ALL TO gestoria_app
USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);
