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
DROP INDEX "conversation_thread_uidx";--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "channel_account_id" text;--> statement-breakpoint
ALTER TABLE "social_connection" ADD CONSTRAINT "social_connection_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_thread_uidx" ON "conversation" USING btree ("store_id","channel","channel_account_id","external_thread_id") WHERE external_thread_id is not null;--> statement-breakpoint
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
