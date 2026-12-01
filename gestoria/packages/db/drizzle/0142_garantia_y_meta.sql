CREATE TABLE "promotion_ad" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"promotion_id" uuid NOT NULL,
	"post_id" uuid,
	"ad_account_id" text NOT NULL,
	"campaign_id" text,
	"ad_set_id" text,
	"creative_id" text,
	"ad_id" text,
	"objective" text NOT NULL,
	"budget_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"audience" jsonb NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"paused_reason" text,
	"error" text,
	"spend_cents" integer,
	"spend_currency" text,
	"impressions" integer,
	"clicks" integer,
	"read_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_ad_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "promotion_ad_state_check" CHECK (state IN ('draft','in_review','active','paused','rejected','ended','unknown')),
	CONSTRAINT "promotion_ad_numbers_check" CHECK ("promotion_ad"."budget_cents" > 0 and "promotion_ad"."ends_at" > "promotion_ad"."starts_at" and "promotion_ad"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "promotion_post" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"promotion_id" uuid NOT NULL,
	"network" text NOT NULL,
	"state" text DEFAULT 'draft' NOT NULL,
	"text" text NOT NULL,
	"photo_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"scheduled_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"external_id" text,
	"permalink" text,
	"error" text,
	"insights" jsonb,
	"insights_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_post_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "promotion_post_network_check" CHECK (network IN ('facebook','instagram')),
	CONSTRAINT "promotion_post_state_check" CHECK (state IN ('draft','scheduled','sending','published','unknown','failed')),
	CONSTRAINT "promotion_post_text_check" CHECK (char_length("promotion_post"."text") between 1 and 2200),
	CONSTRAINT "promotion_post_photos_check" CHECK (cardinality("promotion_post"."photo_ids") <= 10)
);
--> statement-breakpoint
CREATE TABLE "promotion_visit" (
	"store_id" uuid NOT NULL,
	"promotion_id" uuid NOT NULL,
	"day" date NOT NULL,
	"source" text NOT NULL,
	"visits" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "promotion_visit_promotion_id_day_source_pk" PRIMARY KEY("promotion_id","day","source"),
	CONSTRAINT "promotion_visit_source_check" CHECK ("promotion_visit"."source" in ('facebook','instagram','other'))
);
--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "ad_source_id" text;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "warranty" text DEFAULT 'store' NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "warranty_duration" text;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "warranty_covers" text;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "promotion_post_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_order_line" ADD COLUMN "warranty" jsonb;--> statement-breakpoint
ALTER TABLE "social_connection" ADD COLUMN "scopes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "social_connection" ADD COLUMN "ad_account_id" text;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "warranty" text DEFAULT 'custom' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "warranty_duration" text;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD COLUMN "warranty_covers" text;--> statement-breakpoint
ALTER TABLE "storefront_cart" ADD COLUMN "promotion_post_id" uuid;--> statement-breakpoint
ALTER TABLE "promotion_ad" ADD CONSTRAINT "promotion_ad_store_id_promotion_id_promotion_store_id_id_fk" FOREIGN KEY ("store_id","promotion_id") REFERENCES "public"."promotion"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_ad" ADD CONSTRAINT "promotion_ad_store_id_post_id_promotion_post_store_id_id_fk" FOREIGN KEY ("store_id","post_id") REFERENCES "public"."promotion_post"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_post" ADD CONSTRAINT "promotion_post_store_id_promotion_id_promotion_store_id_id_fk" FOREIGN KEY ("store_id","promotion_id") REFERENCES "public"."promotion"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_visit" ADD CONSTRAINT "promotion_visit_store_id_promotion_id_promotion_store_id_id_fk" FOREIGN KEY ("store_id","promotion_id") REFERENCES "public"."promotion"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "promotion_ad_promotion_idx" ON "promotion_ad" USING btree ("promotion_id");--> statement-breakpoint
CREATE INDEX "promotion_post_promotion_idx" ON "promotion_post" USING btree ("promotion_id");--> statement-breakpoint
-- Una sola garantía (lienzo de productos, tablero 04): plazo ISO 8601 como durationOfWarranty de Schema.org.
ALTER TABLE "product" ADD CONSTRAINT "product_warranty_check" CHECK (
  warranty IN ('store','custom','none')
  AND (warranty_duration IS NULL OR warranty_duration ~ '^P[1-9][0-9]{0,2}[DWMY]$')
  AND (warranty_covers IS NULL OR char_length(warranty_covers) BETWEEN 1 AND 300)
  AND (warranty = 'custom' OR (warranty_duration IS NULL AND warranty_covers IS NULL))
  AND (warranty <> 'custom' OR warranty_duration IS NOT NULL OR warranty_covers IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD CONSTRAINT "store_return_policy_warranty_check" CHECK (
  warranty IN ('custom','none')
  AND (warranty_duration IS NULL OR warranty_duration ~ '^P[1-9][0-9]{0,2}[DWMY]$')
  AND (warranty_covers IS NULL OR char_length(warranty_covers) BETWEEN 1 AND 300)
  AND (warranty = 'custom' OR (warranty_duration IS NULL AND warranty_covers IS NULL))
  AND (warranty <> 'custom' OR warranty_duration IS NOT NULL));
--> statement-breakpoint
-- La garantía de la tienda nace de sus días por falla de hoy.
UPDATE store_return_policy SET warranty_duration = 'P' || fault_days || 'D', warranty_covers = 'Fallas de fábrica.';
--> statement-breakpoint
-- Lo escrito en el dato «garantia» de Tecnología y Hogar pasa a la garantía del producto, sin perder nada.
UPDATE product SET warranty = 'custom',
  warranty_duration = CASE
    WHEN g ~* '^\s*([1-9][0-9]{0,2})\s*d[ií]as?\b' THEN 'P' || substring(g from '([1-9][0-9]{0,2})') || 'D'
    WHEN g ~* '^\s*([1-9][0-9]{0,2})\s*semanas?\b' THEN 'P' || substring(g from '([1-9][0-9]{0,2})') || 'W'
    WHEN g ~* '^\s*([1-9][0-9]{0,2})\s*mes(es)?\b' THEN 'P' || substring(g from '([1-9][0-9]{0,2})') || 'M'
    WHEN g ~* '^\s*([1-9][0-9]{0,2})\s*años?\b' THEN 'P' || substring(g from '([1-9][0-9]{0,2})') || 'Y'
    WHEN g ~* '^\s*un\s+año\b' THEN 'P1Y'
    WHEN g ~* '^\s*un\s+mes\b' THEN 'P1M'
  END,
  warranty_covers = CASE
    WHEN g ~* '^\s*([1-9][0-9]{0,2}|un)\s*(d[ií]as?|semanas?|mes(es)?|años?)\s*$' THEN NULL
    ELSE left(g, 300)
  END
-- La clave del dato es la de antes, en español: se lee tal cual está guardada.
FROM (SELECT id AS pid, btrim(industry_data->>$k$garantia$k$) AS g FROM product
      WHERE coalesce(btrim(industry_data->>$k$garantia$k$),'') <> '') src
WHERE product.id = src.pid;
--> statement-breakpoint
GRANT UPDATE (warranty, warranty_duration, warranty_covers) ON product TO gestoria_app;
--> statement-breakpoint
GRANT UPDATE (warranty, warranty_duration, warranty_covers) ON store_return_policy TO gestoria_app;
--> statement-breakpoint
GRANT UPDATE (promotion_post_id) ON storefront_cart TO gestoria_app;
--> statement-breakpoint
GRANT UPDATE (scopes, ad_account_id) ON social_connection TO gestoria_app;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['promotion_post','promotion_ad','promotion_visit'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO gestoria_app USING (store_id = app_store_id() AND app_courier_id() IS NULL)',t || '_read',t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO gestoria_app USING (store_id = app_store_id() AND NOT app_is_agent() AND app_courier_id() IS NULL) WITH CHECK (store_id = app_store_id() AND NOT app_is_agent() AND app_courier_id() IS NULL)',t || '_manage',t);
  END LOOP;
  -- El repartidor no ve promociones (tampoco las de 0141).
  FOREACH t IN ARRAY ARRAY['promotion','promotion_item','promotion_post','promotion_ad','promotion_visit'] LOOP
    EXECUTE format('CREATE POLICY %I ON %I AS RESTRICTIVE FOR ALL TO gestoria_app USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL)',t || '_courier_closed',t);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT SELECT, INSERT ON promotion_post TO gestoria_app;
--> statement-breakpoint
GRANT UPDATE (state, text, photo_ids, scheduled_at, published_at, external_id, permalink, error, insights, insights_at, updated_at) ON promotion_post TO gestoria_app;
--> statement-breakpoint
GRANT DELETE ON promotion_post TO gestoria_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON promotion_ad TO gestoria_app;
--> statement-breakpoint
GRANT UPDATE (post_id, campaign_id, ad_set_id, creative_id, ad_id, objective, budget_cents, starts_at, ends_at, audience, state, paused_reason, error, spend_cents, spend_currency, impressions, clicks, read_at, updated_at) ON promotion_ad TO gestoria_app;
--> statement-breakpoint
GRANT SELECT ON promotion_visit TO gestoria_app;
