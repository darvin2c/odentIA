-- «Perdonar el cargo» del viaje que no se entregó (dinero; lienzo de Pedidos, tablero 12): quien
-- confirma pagos deja de cobrar un cargo con su motivo escrito, a su nombre y con la hora. No se borra
-- nada: el cargo queda (`order_charge`) y su anulación también (`order_charge_waiver`, una por cargo,
-- con su línea «cargo_perdonado» en la historia). El saldo único deja de sumar el cargo perdonado.
CREATE TABLE "order_charge_waiver" (
	"charge_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"event_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_charge_waiver_reason_check" CHECK (length(btrim("order_charge_waiver"."reason")) between 3 and 300)
);
--> statement-breakpoint
ALTER TABLE "order_event" DROP CONSTRAINT "order_event_action_check";--> statement-breakpoint
ALTER TABLE "order_charge_waiver" ADD CONSTRAINT "order_charge_waiver_charge_fkey" FOREIGN KEY ("charge_id") REFERENCES "public"."order_charge"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_charge_waiver" ADD CONSTRAINT "order_charge_waiver_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_charge_waiver" ADD CONSTRAINT "order_charge_waiver_event_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."order_event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_charge_waiver_event_uidx" ON "order_charge_waiver" USING btree ("event_id");--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('created','link','proof','payment_confirmed','payment_mismatch','payment_link','shipped','delivered','cancelled','notice','changed','not_delivered','rescheduled','payment_undone','courier','shipping','exchange','money_refunded','preparing','packed','packing_undone','balance_request','return_case','pays_with','back_at_store','payment_reminder','charge_waived','payment_corrected'));--> statement-breakpoint
-- El saldo único sin los cargos perdonados: lo demás, como en `0104_el_cargo_del_viaje_y_el_cierre.sql`.
CREATE OR REPLACE VIEW "order_balance" WITH (security_invoker = true) AS
SELECT
  s.order_id,
  s.store_id,
  s.total_cents,
  s.confirmed_cents,
  s.pending_cents,
  CASE WHEN s.state = 'cancelled' THEN 0
    ELSE greatest(s.total_cents + s.charges_cents - (s.confirmed_cents - s.refunded_cents) - s.pending_cents, 0) END AS due_cents,
  greatest(s.confirmed_cents - s.refunded_cents - s.refunding_cents - s.total_cents
    - CASE WHEN s.state = 'cancelled' THEN 0 ELSE s.charges_cents END, 0) AS over_cents,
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
