-- Las reglas de dinero de los pagos (lienzo de pasarelas, tableros 14 a 16). Lo de la base:
-- 1. El adelanto del pago al recibir puede ser un porcentaje, y la tienda elige qué pasa con él si la
--    clienta no recibe o no paga (`advance_on_failure`, por defecto cubrir el viaje y devolver el resto).
-- 2. Al anular, lo que la tienda se queda por esa regla (`sale_order.kept_cents`). El saldo único de un
--    anulado dice que falta devolver lo pagado menos lo devuelto, lo que está en curso y lo que se queda.
-- 3. La captura puede ser un PDF.
-- 4. «Doy factura» de la tienda y la factura que pide la clienta (`order_invoice`).
CREATE TABLE "order_invoice" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"customer_id" uuid,
	"tax_id" text NOT NULL,
	"legal_name" text NOT NULL,
	"tax_address" text NOT NULL,
	"email" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"pdf_key" text,
	"issued_by" text,
	"issued_at" timestamp with time zone,
	"requested_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_invoice_data_check" CHECK ("order_invoice"."tax_id" ~ '^(10|15|17|20)[0-9]{9}$' and char_length(btrim("order_invoice"."legal_name")) between 1 and 160 and char_length(btrim("order_invoice"."tax_address")) between 1 and 250 and char_length("order_invoice"."email") <= 254 and "order_invoice"."email" ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
	CONSTRAINT "order_invoice_status_check" CHECK (status IN ('pending','issued') and ("order_invoice"."status" = 'issued') = ("order_invoice"."issued_at" is not null) and ("order_invoice"."issued_at" is null) = ("order_invoice"."issued_by" is null) and ("order_invoice"."pdf_key" is null or ("order_invoice"."status" = 'issued' and "order_invoice"."pdf_key" ~ '^[a-z0-9/-]{1,200}$')))
);
--> statement-breakpoint
ALTER TABLE "order_event" DROP CONSTRAINT "order_event_action_check";--> statement-breakpoint
ALTER TABLE "order_payment" DROP CONSTRAINT "order_payment_photo_check";--> statement-breakpoint
ALTER TABLE "store_on_delivery_policy" DROP CONSTRAINT "store_on_delivery_policy_check";--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "kept_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "issues_invoices" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "store_on_delivery_policy" ADD COLUMN "advance_percent" smallint;--> statement-breakpoint
ALTER TABLE "store_on_delivery_policy" ADD COLUMN "advance_on_failure" text DEFAULT 'cover_trip' NOT NULL;--> statement-breakpoint
ALTER TABLE "order_invoice" ADD CONSTRAINT "order_invoice_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_invoice" ADD CONSTRAINT "order_invoice_customer_fkey" FOREIGN KEY ("store_id","customer_id") REFERENCES "public"."customer"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_invoice_customer_idx" ON "order_invoice" USING btree ("store_id","customer_id","created_at");--> statement-breakpoint
CREATE INDEX "order_invoice_pending_idx" ON "order_invoice" USING btree ("store_id") WHERE status = 'pending';--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('created','link','proof','payment_confirmed','payment_mismatch','payment_link','shipped','delivered','cancelled','notice','changed','not_delivered','rescheduled','payment_undone','courier','shipping','exchange','money_refunded','preparing','packed','packing_undone','balance_request','return_case','pays_with','back_at_store','payment_reminder','charge_waived','payment_corrected','proof_waiting','invoice'));--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_photo_check" CHECK (("order_payment"."photo" is null and "order_payment"."photo_key" is null) = ("order_payment"."photo_type" is null) and not ("order_payment"."photo" is not null and "order_payment"."photo_key" is not null) and ("order_payment"."photo_sha256" is null) = ("order_payment"."photo_type" is null) and ("order_payment"."photo_sha256" is null or octet_length("order_payment"."photo_sha256") = 32) and ("order_payment"."photo_type" is null or photo_type IN ('image/jpeg','image/png','image/webp','application/pdf')) and ("order_payment"."photo" is null or octet_length("order_payment"."photo") between 1 and 1500000) and ("order_payment"."photo_key" is null or "order_payment"."photo_key" ~ '^[a-z0-9/-]{1,200}$'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_kept_check" CHECK ("sale_order"."kept_cents" >= 0 and ("sale_order"."kept_cents" = 0 or "sale_order"."state" = 'cancelled'));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_issues_invoices_check" CHECK (not "store"."issues_invoices" or ("store"."tax_id" is not null and "store"."tax_regime" in ('rer', 'rmt', 'general')));--> statement-breakpoint
ALTER TABLE "store_on_delivery_policy" ADD CONSTRAINT "store_on_delivery_policy_check" CHECK (("store_on_delivery_policy"."max_cents" is null or "store_on_delivery_policy"."max_cents" > 0) and advance IN ('none','shipping','half','percent') and ("store_on_delivery_policy"."advance" = 'percent') = ("store_on_delivery_policy"."advance_percent" is not null) and ("store_on_delivery_policy"."advance_percent" is null or "store_on_delivery_policy"."advance_percent" between 1 and 99) and advance_on_failure IN ('cover_trip','keep','refund_all'));--> statement-breakpoint
-- El saldo único con lo que se queda la tienda al anular: lo demás, como en `0106_perdonar_el_cargo.sql`.
CREATE OR REPLACE VIEW "order_balance" WITH (security_invoker = true) AS
SELECT
  s.order_id,
  s.store_id,
  s.total_cents,
  s.confirmed_cents,
  s.pending_cents,
  CASE WHEN s.state = 'cancelled' THEN 0
    ELSE greatest(s.total_cents + s.charges_cents - (s.confirmed_cents - s.refunded_cents) - s.pending_cents, 0) END AS due_cents,
  CASE WHEN s.state = 'cancelled'
    THEN greatest(s.confirmed_cents - s.refunded_cents - s.refunding_cents - s.kept_cents, 0)
    ELSE greatest(s.confirmed_cents - s.refunded_cents - s.refunding_cents - s.total_cents - s.charges_cents, 0) END AS over_cents,
  (s.state <> 'cancelled' AND s.pending_cents = 0
    AND s.confirmed_cents - s.refunded_cents >= s.total_cents + s.charges_cents) AS paid,
  s.refunded_cents,
  s.refunding_cents,
  CASE WHEN s.state = 'cancelled' THEN 0 ELSE s.charges_cents END AS charges_cents
FROM (
  SELECT
    o.id AS order_id,
    o.store_id,
    o.state,
    o.total_cents,
    o.kept_cents,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p
      WHERE p.order_id = o.id AND p.store_id = o.store_id AND p.status = 'confirmed'), 0)::integer AS confirmed_cents,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p
      WHERE p.order_id = o.id AND p.store_id = o.store_id AND p.status = 'to_confirm'), 0)::integer AS pending_cents,
    coalesce((SELECT sum(r.amount_cents) FROM "order_refund" r
      WHERE r.order_id = o.id AND r.store_id = o.store_id AND r.status = 'done'), 0)::integer AS refunded_cents,
    coalesce((SELECT sum(r.amount_cents) FROM "order_refund" r
      WHERE r.order_id = o.id AND r.store_id = o.store_id AND r.status = 'in_progress'), 0)::integer AS refunding_cents,
    coalesce((SELECT sum(c.amount_cents) FROM "order_charge" c
      WHERE c.order_id = o.id AND c.store_id = o.store_id
        AND NOT EXISTS (SELECT 1 FROM "order_charge_waiver" w WHERE w.charge_id = c.id)), 0)::integer AS charges_cents
  FROM "sale_order" o
) s;
--> statement-breakpoint
-- Los anulados de antes: lo pagado se resolvía fuera de gestorIA (la pantalla lo decía así). Para que
-- no salgan de golpe como «Falta devolver», lo que antes no sobraba queda como resuelto (el mismo
-- saldo que tenían). La pantalla solo dice «te quedaste» si el anulado lo anotó con su regla.
UPDATE "sale_order" o SET kept_cents = greatest(0, least(b.confirmed_cents - b.refunded_cents - b.refunding_cents, o.total_cents))
FROM (
  SELECT o2.id,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p WHERE p.order_id = o2.id AND p.status = 'confirmed'), 0) AS confirmed_cents,
    coalesce((SELECT sum(r.amount_cents) FROM "order_refund" r WHERE r.order_id = o2.id AND r.status = 'done'), 0) AS refunded_cents,
    coalesce((SELECT sum(r.amount_cents) FROM "order_refund" r WHERE r.order_id = o2.id AND r.status = 'in_progress'), 0) AS refunding_cents
  FROM "sale_order" o2 WHERE o2.state = 'cancelled'
) b
WHERE o.id = b.id AND o.state = 'cancelled';
