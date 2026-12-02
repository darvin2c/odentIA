CREATE TABLE "store_product_type" (
	"store_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_product_type_pkey" PRIMARY KEY("store_id","key"),
	CONSTRAINT "store_product_type_key_check" CHECK (key ~ '^own_[a-z0-9_]{1,36}$'),
	CONSTRAINT "store_product_type_name_check" CHECK (char_length(btrim("store_product_type"."name")) between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "product" DROP CONSTRAINT "product_rubro_check";--> statement-breakpoint
ALTER TABLE "store_template_field" DROP CONSTRAINT "store_template_field_rubro_check";--> statement-breakpoint
ALTER TABLE "store_product_type" ADD CONSTRAINT "store_product_type_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_product_type_name_idx" ON "store_product_type" USING btree ("store_id",lower(btrim("name")));--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_rubro_check" CHECK ("product"."rubro" is null or (rubro in ('footwear','clothing','cosmetics','technology','home') or rubro ~ '^own_[a-z0-9_]{1,36}$'));--> statement-breakpoint
ALTER TABLE "store_template_field" ADD CONSTRAINT "store_template_field_rubro_check" CHECK ((rubro in ('footwear','clothing','cosmetics','technology','home') or rubro ~ '^own_[a-z0-9_]{1,36}$'));--> statement-breakpoint
-- La tienda crea sus tipos y no los borra: los productos que lo usan lo siguen nombrando.
GRANT SELECT, INSERT ON TABLE store_product_type TO gestoria_app;--> statement-breakpoint
ALTER TABLE store_product_type ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_product_type_read ON store_product_type FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY store_product_type_create ON store_product_type FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id());
