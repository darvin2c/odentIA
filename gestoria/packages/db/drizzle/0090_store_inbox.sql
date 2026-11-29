CREATE TABLE "store_meta_app" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"app_secret_enc" text NOT NULL,
	"verify_token_enc" text NOT NULL,
	"verified_at" timestamp with time zone,
	"updated_by" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "whatsapp_send" DROP CONSTRAINT "whatsapp_send_state_check";--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "assigned_user_id" text;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "store_meta_app" ADD CONSTRAINT "store_meta_app_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_send" ADD CONSTRAINT "whatsapp_send_state_check" CHECK (state IN ('sending','sent','rejected','in_doubt','out_of_window','delivered','read'));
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

