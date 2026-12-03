CREATE TABLE "store_return_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"target" text NOT NULL,
	"category" text,
	"product_id" uuid,
	"group_key" text,
	"kind" text NOT NULL,
	"days" smallint,
	"condition" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_return_rule_choices_check" CHECK (target IN ('category','product','on_sale','group') and kind IN ('none','exchange_only','exchange_or_credit','days','condition') and ("store_return_rule"."target" = 'category') = ("store_return_rule"."category" is not null) and ("store_return_rule"."target" = 'product') = ("store_return_rule"."product_id" is not null) and ("store_return_rule"."target" = 'group') = ("store_return_rule"."group_key" is not null) and ("store_return_rule"."group_key" is null or group_key IN ('opened','underwear','custom_made','broken_seal')) and ("store_return_rule"."category" is null or char_length(btrim("store_return_rule"."category")) between 1 and 60) and ("store_return_rule"."kind" = 'days') = ("store_return_rule"."days" is not null) and ("store_return_rule"."days" is null or "store_return_rule"."days" between 1 and 365) and ("store_return_rule"."kind" = 'condition') = ("store_return_rule"."condition" is not null) and ("store_return_rule"."condition" is null or char_length(btrim("store_return_rule"."condition")) between 3 and 200) and "store_return_rule"."position" between 0 and 49)
);
--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_amounts_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_exchange_check";--> statement-breakpoint
ALTER TABLE "store_return_policy" ALTER COLUMN "rubro" SET DEFAULT 'footwear';--> statement-breakpoint
ALTER TABLE "store_return_policy" ALTER COLUMN "refunds" SET DEFAULT 'yes';--> statement-breakpoint
ALTER TABLE "store_return_policy" ALTER COLUMN "not_exchanged" SET DEFAULT '{}'::text[];--> statement-breakpoint
ALTER TABLE "store_return_policy" ALTER COLUMN "on_sale" SET DEFAULT 'normal';--> statement-breakpoint
ALTER TABLE "store_return_policy" ALTER COLUMN "money" SET DEFAULT 'customer_choice';--> statement-breakpoint
ALTER TABLE "store_return_policy" ALTER COLUMN "offer_first" SET DEFAULT 'store_credit';--> statement-breakpoint
ALTER TABLE "store_return_policy" ALTER COLUMN "return_shipping" SET DEFAULT 'fault';--> statement-breakpoint
ALTER TABLE "store_return_policy" ALTER COLUMN "no_stock" SET DEFAULT 'other_credit_refund';--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "exchange_fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_order_line" ADD COLUMN "return_rule" jsonb;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "exchange_cost" text DEFAULT 'shipping' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "exchange_fee_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "exchange_fee_at_store" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "price_up" text DEFAULT 'any' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "price_down" text DEFAULT 'credit' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "credit_on" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "credit_days" smallint DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "credit_pickup" text DEFAULT 'customer' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "refund_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "refund_pickup" text DEFAULT 'customer' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "fault_offer" text DEFAULT 'choice' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "fault_shipping" text DEFAULT 'store' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "fault_when" text DEFAULT 'on_review' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "adopted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "reviewed" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_rule" ADD CONSTRAINT "store_return_rule_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_return_rule" ADD CONSTRAINT "store_return_rule_product_fkey" FOREIGN KEY ("store_id","product_id") REFERENCES "public"."product"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_return_rule_store_idx" ON "store_return_rule" USING btree ("store_id","position");--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_amounts_check" CHECK ("sale_order"."delivery_cents" between 0 and "sale_order"."delivery_list_cents" and "sale_order"."subtotal_cents" >= 0 and "sale_order"."discount_cents" >= 0 and "sale_order"."gift_cents" >= 0 and "sale_order"."total_cents" = "sale_order"."subtotal_cents" + "sale_order"."delivery_cents" + "sale_order"."exchange_fee_cents" - "sale_order"."return_credit_cents" - "sale_order"."credit_cents" and "sale_order"."margin_used_cents" between 0 and "sale_order"."margin_cents");--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_exchange_check" CHECK ("sale_order"."return_credit_cents" >= 0 and ("sale_order"."exchange_of_id" is not null or "sale_order"."return_credit_cents" = 0) and "sale_order"."exchange_fee_cents" >= 0 and ("sale_order"."exchange_of_id" is not null or "sale_order"."exchange_fee_cents" = 0) and ("sale_order"."exchange_of_id" is null or "sale_order"."exchange_of_id" <> "sale_order"."id"));--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD CONSTRAINT "store_return_policy_lines_check" CHECK (exchange_cost IN ('free','shipping','fee') and price_up IN ('any','same_or_more') and price_down IN ('credit','refund','keep') and credit_pickup IN ('customer','store') and refund_pickup IN ('customer','store') and fault_offer IN ('choice','exchange_only','review') and fault_shipping IN ('customer','store') and fault_when IN ('on_review','on_pickup','fault_photo') and "store_return_policy"."credit_days" between 1 and 365 and "store_return_policy"."exchange_fee_cents" between 0 and 100000000 and ("store_return_policy"."exchange_cost" <> 'fee' or "store_return_policy"."exchange_fee_cents" > 0) and ("store_return_policy"."note" is null or char_length(btrim("store_return_policy"."note")) between 1 and 300) and "store_return_policy"."reviewed" <@ array['lines','fault','how','rules','note']::text[]);--> statement-breakpoint
-- Lo que cada tienda ya guardó pasa a la forma nueva sin cambiar lo que eligió (lienzo «Cambios y
-- devoluciones, de nuevo», tablero 07). En un solo UPDATE, cada lado derecho lee el valor de antes.
-- Quien ya la había guardado la estaba usando: queda en uso y revisada.
UPDATE store_return_policy SET
  exchange_cost = CASE WHEN return_shipping = 'store' THEN 'free' ELSE 'shipping' END,
  price_down = CASE
    WHEN money = 'original_method' THEN 'refund'
    WHEN money = 'store_credit' THEN 'credit'
    WHEN offer_first = 'original_method' THEN 'refund'
    ELSE 'credit' END,
  credit_on = refunds = 'yes' AND money IN ('store_credit', 'customer_choice'),
  credit_days = refund_days,
  credit_pickup = CASE WHEN return_shipping = 'store' THEN 'store' ELSE 'customer' END,
  refund_on = refunds = 'yes' AND money IN ('original_method', 'customer_choice'),
  refund_pickup = CASE WHEN return_shipping = 'store' THEN 'store' ELSE 'customer' END,
  refund_when = CASE WHEN refund_when = 'fault_photo' THEN 'on_review' ELSE refund_when END,
  fault_when = refund_when,
  fault_offer = 'choice',
  fault_shipping = 'store',
  adopted_at = updated_at,
  reviewed = array['lines','fault','how','rules','note']::text[];
--> statement-breakpoint
-- «Lo que no se cambia» pasa a «Productos con otra regla», con el mismo efecto que hoy (vale cuando
-- el caso dice que es de ese grupo); lo de oferta, a su regla.
INSERT INTO store_return_rule (store_id, position, target, group_key, kind, created_by)
SELECT p.store_id, (g.ord - 1)::smallint, 'group', g.key, 'none', p.updated_by
FROM store_return_policy p, unnest(p.not_exchanged) WITH ORDINALITY AS g(key, ord);
--> statement-breakpoint
INSERT INTO store_return_rule (store_id, position, target, kind, created_by)
SELECT store_id, cardinality(not_exchanged)::smallint, 'on_sale',
  CASE WHEN on_sale = 'exchange_only' THEN 'exchange_only' ELSE 'none' END, updated_by
FROM store_return_policy WHERE on_sale <> 'normal';
--> statement-breakpoint
-- Las reglas, como las de 0101: cada tienda ve solo lo suyo; la política y sus reglas las cambia una
-- persona con «configuracion» (lo decide el servidor), nunca Sofi.
GRANT UPDATE (exchange_cost, exchange_fee_cents, exchange_fee_at_store, price_up, price_down, credit_on, credit_days, credit_pickup, refund_on, refund_pickup, fault_offer, fault_shipping, fault_when, note, adopted_at, reviewed) ON TABLE store_return_policy TO gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE store_return_rule TO gestoria_app;--> statement-breakpoint
ALTER TABLE store_return_rule ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_return_rule_read ON store_return_rule FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY store_return_rule_create ON store_return_rule FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY store_return_rule_remove ON store_return_rule FOR DELETE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent());
--> statement-breakpoint
-- El repartidor no ve nada de esto (como toda tabla con reglas).
CREATE POLICY store_return_rule_courier ON store_return_rule AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);
