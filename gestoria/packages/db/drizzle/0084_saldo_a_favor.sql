-- El dinero de los cambios y devoluciones con la política (lienzo de Pedidos, tablero 10; decisiones
-- 20 y 21). El saldo a favor (`customer_credit`) es dinero de la clienta: lo que le sobra de un cambio
-- que costó menos o de una devolución, si lo eligió (o lo dice la política); se descuenta solo en su
-- próxima compra (`sale_order.credit_id` y `credit_cents`, como lo que vuelve de un cambio) y, si la
-- política dice que vence, vence. En el pedido del cambio queda como lo devuelto (`order_refund` con
-- `credit_id`): así el saldo único dice que ya no sobra nada. Lo que devuelve la pasarela queda con su
-- proveedor y su número de devolución, una sola vez (`order_refund.provider_ref`).
CREATE TABLE "customer_credit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"case_id" uuid,
	"order_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"expires_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_credit_store_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "customer_credit_amount_check" CHECK ("customer_credit"."amount_cents" > 0 and ("customer_credit"."expires_at" is null or "customer_credit"."expires_at" > "customer_credit"."created_at"))
);
--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_amounts_check";--> statement-breakpoint
ALTER TABLE "order_refund" ADD COLUMN "credit_id" uuid;--> statement-breakpoint
ALTER TABLE "order_refund" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "order_refund" ADD COLUMN "provider_ref" text;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "credit_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "credit_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_credit" ADD CONSTRAINT "customer_credit_customer_fkey" FOREIGN KEY ("store_id","customer_id") REFERENCES "public"."customer"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit" ADD CONSTRAINT "customer_credit_case_fkey" FOREIGN KEY ("store_id","case_id") REFERENCES "public"."return_case"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit" ADD CONSTRAINT "customer_credit_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_credit_case_uidx" ON "customer_credit" USING btree ("case_id") WHERE case_id is not null;--> statement-breakpoint
CREATE INDEX "customer_credit_customer_idx" ON "customer_credit" USING btree ("customer_id","created_at");--> statement-breakpoint
ALTER TABLE "order_refund" ADD CONSTRAINT "order_refund_credit_fkey" FOREIGN KEY ("store_id","credit_id") REFERENCES "public"."customer_credit"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_refund_provider_uidx" ON "order_refund" USING btree ("store_id","provider","provider_ref") WHERE provider_ref is not null;--> statement-breakpoint
CREATE INDEX "sale_order_credit_idx" ON "sale_order" USING btree ("credit_id") WHERE credit_id is not null;--> statement-breakpoint
ALTER TABLE "order_refund" ADD CONSTRAINT "order_refund_source_check" CHECK (("order_refund"."provider" is null) = ("order_refund"."provider_ref" is null) and ("order_refund"."credit_id" is null or "order_refund"."provider" is null) and ("order_refund"."provider_ref" is null or char_length("order_refund"."provider_ref") between 1 and 80));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_credit_check" CHECK ("sale_order"."credit_cents" >= 0 and ("sale_order"."credit_id" is null) = ("sale_order"."credit_cents" = 0) and ("sale_order"."credit_id" is null or "sale_order"."exchange_of_id" is null));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_amounts_check" CHECK ("sale_order"."delivery_cents" between 0 and "sale_order"."delivery_list_cents" and "sale_order"."subtotal_cents" >= 0 and "sale_order"."discount_cents" >= 0 and "sale_order"."gift_cents" >= 0 and "sale_order"."total_cents" = "sale_order"."subtotal_cents" + "sale_order"."delivery_cents" - "sale_order"."return_credit_cents" - "sale_order"."credit_cents" and "sale_order"."margin_used_cents" between 0 and "sale_order"."margin_cents");