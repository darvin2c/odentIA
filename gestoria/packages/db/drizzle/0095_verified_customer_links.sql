CREATE TABLE "conversation_customer_link" (
	"conversation_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"verified_by" text NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_customer_link" ADD CONSTRAINT "conversation_customer_link_store_id_conversation_id_conversation_store_id_id_fk" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."conversation"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_customer_link" ADD CONSTRAINT "conversation_customer_link_store_id_customer_id_customer_store_id_id_fk" FOREIGN KEY ("store_id","customer_id") REFERENCES "public"."customer"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_customer_link_customer_idx" ON "conversation_customer_link" USING btree ("store_id","customer_id");
--> statement-breakpoint
ALTER TABLE conversation_customer_link ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT ON conversation_customer_link TO gestoria_app;--> statement-breakpoint
CREATE POLICY conversation_customer_link_read ON conversation_customer_link FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY conversation_customer_link_create ON conversation_customer_link FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND verified_by = app_user_id() AND NOT app_is_agent() AND EXISTS (
    SELECT 1 FROM store_member WHERE store_id = app_store_id() AND user_id = app_user_id() AND role IN ('owner','admin','sales')
  ));
