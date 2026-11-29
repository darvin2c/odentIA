-- El pago contra entrega (lienzo de Pedidos, tablero 12; lienzo de Despachos, tablero 7). La política
-- de pago al recibir es de cada tienda (`store_on_delivery_policy`: si lo acepta, hasta cuánto, si pide
-- adelantar algo con el link y si es solo para clientas con compras); en qué zonas y quién paga el
-- viaje que no se entregó siguen siendo lo de Entregas (`DeliveryZone.payOnDelivery`,
-- `store.failed_trip`). El pedido guarda con cuánto dijo que paga (`pays_with_cents`, para el vuelto)
-- y lo que la política pide adelantar (`advance_cents`). La historia suma con cuánto paga, lo que
-- volvió a la tienda y el recordatorio del día con su link.
CREATE TABLE "store_on_delivery_policy" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"max_cents" integer,
	"advance" text DEFAULT 'none' NOT NULL,
	"only_returning" boolean DEFAULT false NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_on_delivery_policy_check" CHECK (("store_on_delivery_policy"."max_cents" is null or "store_on_delivery_policy"."max_cents" > 0) and advance IN ('none','shipping','half'))
);
--> statement-breakpoint
ALTER TABLE "order_event" DROP CONSTRAINT "order_event_action_check";--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "pays_with_cents" integer;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "advance_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "store_on_delivery_policy" ADD CONSTRAINT "store_on_delivery_policy_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('created','link','proof','payment_confirmed','payment_mismatch','payment_link','shipped','delivered','cancelled','notice','changed','not_delivered','rescheduled','payment_undone','courier','shipping','exchange','money_refunded','preparing','packed','packing_undone','balance_request','return_case','pays_with','back_at_store','payment_reminder','payment_corrected'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_on_delivery_check" CHECK (("sale_order"."pays_with_cents" is null or "sale_order"."pays_with_cents" > 0) and "sale_order"."advance_cents" >= 0 and ("sale_order"."advance_cents" = 0 or "sale_order"."payment_collection" = 'on_delivery'));
