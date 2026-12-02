CREATE TABLE "tax_connection" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"company_id" text,
	"test_token" text,
	"live_token" text,
	"certificate_expires_at" timestamp with time zone,
	"sol_user" text,
	"live_since" timestamp with time zone,
	"enabled_since" timestamp with time zone,
	"first_live_accepted" boolean DEFAULT false NOT NULL,
	"reset_pending" boolean DEFAULT false NOT NULL,
	"issue_automatically" boolean DEFAULT true NOT NULL,
	"receipt_series" text DEFAULT 'B001' NOT NULL,
	"invoice_series" text DEFAULT 'F001' NOT NULL,
	"credit_receipt_series" text DEFAULT 'BC01' NOT NULL,
	"credit_invoice_series" text DEFAULT 'FC01' NOT NULL,
	"problem" text
);
--> statement-breakpoint
CREATE TABLE "tax_document" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"live" boolean NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"total_cents" integer NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"parent_id" uuid,
	"adjustment" jsonb,
	"requested_by" text,
	"remote_id" text,
	"number" text,
	"issue_date" date,
	"problem" text,
	"pdf_key" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"xml_key" text,
	"cdr_key" text,
	"email_state" text,
	"retry_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "push_choice" DROP CONSTRAINT "push_choice_kinds_check";--> statement-breakpoint
ALTER TABLE "push_choice" ADD COLUMN "tax_seen" text[];--> statement-breakpoint
ALTER TABLE "tax_connection" ADD CONSTRAINT "tax_connection_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_document" ADD CONSTRAINT "tax_document_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tax_document_active_sale_idx" ON "tax_document" USING btree ("order_id","live") WHERE kind in ('receipt', 'invoice') and state not in ('rejected', 'voided');--> statement-breakpoint
CREATE UNIQUE INDEX "tax_document_active_correction_idx" ON "tax_document" USING btree ("parent_id") WHERE kind in ('void', 'credit_note') and state <> 'rejected' and (adjustment is null or state not in ('accepted', 'observed'));--> statement-breakpoint
CREATE INDEX "tax_document_work_idx" ON "tax_document" USING btree ("retry_at") WHERE state in ('queued', 'sending', 'pending');--> statement-breakpoint
ALTER TABLE "push_choice" ADD CONSTRAINT "push_choice_kinds_check" CHECK ("push_choice"."kinds" is null or "push_choice"."kinds" <@ array['payments','chats','undelivered','sofi_order','money','questions','team','whatsapp','tax']::text[]);--> statement-breakpoint
ALTER TABLE tax_connection ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE tax_document ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON tax_connection, tax_document FROM gestoria_app;
--> statement-breakpoint
CREATE POLICY tax_connection_courier_closed ON tax_connection AS RESTRICTIVE FOR ALL TO gestoria_app USING (false) WITH CHECK (false);
--> statement-breakpoint
CREATE POLICY tax_document_courier_closed ON tax_document AS RESTRICTIVE FOR ALL TO gestoria_app USING (false) WITH CHECK (false);
