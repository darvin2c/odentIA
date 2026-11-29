-- Dinero del pago contra entrega (lienzo de Pedidos, tablero 12; decisiones 8 y 9). El viaje que no
-- se entregó, si la regla de la tienda (`store.failed_trip`) dice que lo paga la clienta, es un cargo
-- del pedido (`order_charge`): uno por cada «No se entregó», que solo se agrega. Entra al saldo único
-- (`order_balance`) y no es venta: no va en el total del pedido, ni en Reportes ni en el 1 %. El
-- cierre del repartidor («Recibí S/ … de Jhon») guarda también lo que cobró con POS y con Yape o Plin,
-- y un «Recibí» puede traer solo lo que vuelve a la tienda, sin efectivo.
CREATE TABLE "order_charge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"event_id" uuid NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_charge_check" CHECK (kind IN ('trip') and "order_charge"."amount_cents" > 0)
);
--> statement-breakpoint
ALTER TABLE "cash_handover" DROP CONSTRAINT "cash_handover_amounts_check";--> statement-breakpoint
ALTER TABLE "cash_handover" ADD COLUMN "pos_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_handover" ADD COLUMN "wallet_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_charge" ADD CONSTRAINT "order_charge_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_charge" ADD CONSTRAINT "order_charge_event_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."order_event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_charge_event_uidx" ON "order_charge" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "order_charge_order_idx" ON "order_charge" USING btree ("order_id","created_at");--> statement-breakpoint
ALTER TABLE "cash_handover" ADD CONSTRAINT "cash_handover_amounts_check" CHECK ("cash_handover"."expected_cents" >= 0 and "cash_handover"."received_cents" >= 0 and "cash_handover"."pos_cents" >= 0 and "cash_handover"."wallet_cents" >= 0);--> statement-breakpoint
-- El saldo único (ADR 0222) con los cargos, sobre el de `0093_reglas_cambios_y_devoluciones.sql` (lo devuelto
-- es lo hecho; lo que la pasarela está devolviendo, aparte): falta cobrar = total + cargos − pagado −
-- por confirmar, nunca menos de 0 y 0 si se anuló. «Pagado»: no debe nada (tampoco sus cargos) y todo
-- lo que entró está confirmado. Lo pagado que pasa del total y sus cargos sobra. Un pedido anulado no
-- cobra su cargo: lo que sobra se mide contra su total, como antes. La columna nueva va al final, como
-- pide Postgres para reemplazar una vista.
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
      WHERE c.order_id = o.id AND c.store_id = o.store_id), 0)::integer AS charges_cents
  FROM "sale_order" o
) s;
