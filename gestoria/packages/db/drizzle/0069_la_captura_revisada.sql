CREATE TABLE "order_payment_check" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"is_payment" boolean,
	"amount_cents" integer,
	"paid_on" text,
	"to_holder" boolean,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_payment_check_outcome_check" CHECK (outcome IN ('leida','no_se_pudo')),
	CONSTRAINT "order_payment_check_read_check" CHECK (("order_payment_check"."paid_on" is null or "order_payment_check"."paid_on" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') and ("order_payment_check"."amount_cents" is null or "order_payment_check"."amount_cents" >= 0))
);
--> statement-breakpoint
ALTER TABLE "order_event" DROP CONSTRAINT "order_event_action_check";--> statement-breakpoint
ALTER TABLE "order_payment" ADD COLUMN "photo_sha256" "bytea" GENERATED ALWAYS AS (sha256(photo)) STORED;--> statement-breakpoint
ALTER TABLE "order_payment_check" ADD CONSTRAINT "order_payment_check_payment_fkey" FOREIGN KEY ("store_id","payment_id") REFERENCES "public"."order_payment"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_payment_check_payment_uidx" ON "order_payment_check" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "order_payment_photo_idx" ON "order_payment" USING btree ("store_id","photo_sha256") WHERE photo_sha256 is not null;--> statement-breakpoint
CREATE INDEX "order_payment_operation_idx" ON "order_payment" USING btree ("store_id","operation") WHERE operation is not null;--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('creado','link','comprobante','pago_confirmado','pago_no_coincide','pago_link','salio','entregado','anulado','aviso','cambiado','no_entregado','reprogramado','pago_deshecho','repartidor','envio','cambio','dinero_devuelto','pago_corregido'));