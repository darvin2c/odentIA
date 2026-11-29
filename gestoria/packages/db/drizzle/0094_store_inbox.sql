CREATE TABLE "conversation_customer_link" (
	"conversation_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"verified_by" text NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_attachment" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"filename" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "social_connection" (
	"store_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"account_id" text NOT NULL,
	"app_id" text NOT NULL,
	"display_name" text NOT NULL,
	"access_token_enc" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"connected_by" text NOT NULL,
	CONSTRAINT "social_connection_store_id_channel_pk" PRIMARY KEY("store_id","channel"),
	CONSTRAINT "social_connection_account_key" UNIQUE("channel","account_id"),
	CONSTRAINT "social_connection_channel_check" CHECK (channel IN ('instagram','messenger'))
);
--> statement-breakpoint
CREATE TABLE "store_meta_app" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"app_secret_enc" text NOT NULL,
	"verify_token_enc" text NOT NULL,
	"verified_at" timestamp with time zone,
	"updated_by" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_external_check";--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_delivery_check";--> statement-breakpoint
ALTER TABLE "store_event" DROP CONSTRAINT "store_event_action_check";--> statement-breakpoint
ALTER TABLE "whatsapp_send" DROP CONSTRAINT "whatsapp_send_state_check";--> statement-breakpoint
DROP INDEX "conversation_thread_uidx";--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "assigned_user_id" text;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "human_took_over_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "channel_account_id" text;--> statement-breakpoint
ALTER TABLE "conversation_customer_link" ADD CONSTRAINT "conversation_customer_link_store_id_conversation_id_conversation_store_id_id_fk" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."conversation"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_customer_link" ADD CONSTRAINT "conversation_customer_link_store_id_customer_id_customer_store_id_id_fk" FOREIGN KEY ("store_id","customer_id") REFERENCES "public"."customer"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_attachment" ADD CONSTRAINT "message_attachment_store_id_message_id_conversation_message_store_id_id_fk" FOREIGN KEY ("store_id","message_id") REFERENCES "public"."conversation_message"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_connection" ADD CONSTRAINT "social_connection_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_meta_app" ADD CONSTRAINT "store_meta_app_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_customer_link_customer_idx" ON "conversation_customer_link" USING btree ("store_id","customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_thread_uidx" ON "conversation" USING btree ("store_id","channel","channel_account_id","external_thread_id") WHERE external_thread_id is not null;--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_external_check" CHECK ("conversation_message"."external_id" is null or (char_length("conversation_message"."external_id") between 1 and 200 and ("conversation_message"."author" = 'customer' or ("conversation_message"."author" = 'person' and "conversation_message"."delivery" = 'sent_externally'))));--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_delivery_check" CHECK (("conversation_message"."delivery" is null or delivery IN ('test','unsent','sent_externally')) and (("conversation_message"."author" = 'customer') = ("conversation_message"."delivery" is null)));--> statement-breakpoint
ALTER TABLE "store_event" ADD CONSTRAINT "store_event_action_check" CHECK (action IN ('store.created','invitation.created','invitation.canceled','invitation.accepted','invitation.sent','team.role','team.removed','account.closed','settings.payment','settings.delivery','catalog.product','catalog.sheet','settings.sofi','support.requested','support.accepted','support.rejected','support.removed','support.entered','support.left','settings.store','settings.brand','catalog.template','catalog.bulk_load','courier.added','courier.changed','courier.removed','settings.whatsapp','conversation.customer_linked','conversation.customer_unlinked'));--> statement-breakpoint
ALTER TABLE "whatsapp_send" ADD CONSTRAINT "whatsapp_send_state_check" CHECK (state IN ('waiting_template','sending','sent','rejected','in_doubt','out_of_window','delivered','read'));
--> statement-breakpoint
GRANT UPDATE (assigned_user_id, closed_at) ON TABLE conversation TO gestoria_app;
--> statement-breakpoint
ALTER TABLE store_meta_app ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON store_meta_app TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (app_id, app_secret_enc, verify_token_enc, verified_at, updated_by) ON store_meta_app TO gestoria_app;--> statement-breakpoint
CREATE POLICY store_meta_app_manage ON store_meta_app FOR ALL TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent() AND EXISTS (
    SELECT 1 FROM store_member WHERE store_id = app_store_id() AND user_id = app_user_id() AND role IN ('owner', 'admin')
  ))
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id() AND NOT app_is_agent() AND EXISTS (
    SELECT 1 FROM store_member WHERE store_id = app_store_id() AND user_id = app_user_id() AND role IN ('owner', 'admin')
  ));

--> statement-breakpoint
ALTER TABLE social_connection ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON social_connection TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (account_id, app_id, display_name, access_token_enc, connected_at, connected_by) ON social_connection TO gestoria_app;--> statement-breakpoint
CREATE POLICY social_connection_settings ON social_connection FOR ALL TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent() AND EXISTS (
    SELECT 1 FROM store_member WHERE store_id = app_store_id() AND user_id = app_user_id() AND role IN ('admin','owner')
  ))
  WITH CHECK (store_id = app_store_id() AND connected_by = app_user_id() AND NOT app_is_agent() AND EXISTS (
    SELECT 1 FROM store_member WHERE store_id = app_store_id() AND user_id = app_user_id() AND role IN ('admin','owner')
  ));

--> statement-breakpoint
GRANT UPDATE (human_took_over_at) ON TABLE conversation TO gestoria_app;

--> statement-breakpoint
ALTER TABLE message_attachment ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT ON message_attachment TO gestoria_app;--> statement-breakpoint
CREATE POLICY message_attachment_store ON message_attachment FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE TRIGGER message_attachment_trash AFTER DELETE ON message_attachment
  FOR EACH ROW EXECUTE FUNCTION note_file_trash('object_key');

--> statement-breakpoint
ALTER TABLE conversation_customer_link ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON conversation_customer_link TO gestoria_app;--> statement-breakpoint
CREATE POLICY conversation_customer_link_read ON conversation_customer_link FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY conversation_customer_link_create ON conversation_customer_link FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND verified_by = app_user_id() AND NOT app_is_agent() AND EXISTS (
    SELECT 1 FROM store_member WHERE store_id = app_store_id() AND user_id = app_user_id() AND role IN ('owner','admin','sales')
  ));

--> statement-breakpoint
-- Ventas solo consulta si su tienda configuró algún canal.
CREATE FUNCTION public.inbox_has_connection() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.store_member
    WHERE store_id = public.app_store_id() AND user_id = public.app_user_id()
    AND role IN ('owner','admin','sales'))
    AND (EXISTS (SELECT 1 FROM public.store_whatsapp WHERE store_id = public.app_store_id())
      OR EXISTS (SELECT 1 FROM public.social_connection WHERE store_id = public.app_store_id()))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_has_connection() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_has_connection() TO gestoria_app;

--> statement-breakpoint
GRANT DELETE ON public.conversation_customer_link TO gestoria_app;--> statement-breakpoint
CREATE POLICY conversation_customer_link_remove ON public.conversation_customer_link FOR DELETE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent() AND EXISTS (
    SELECT 1 FROM public.store_member WHERE store_id = app_store_id() AND user_id = app_user_id()
    AND role IN ('owner','admin','sales')
  ));
