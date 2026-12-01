CREATE TABLE "promotion" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"value" integer NOT NULL,
	"min_quantity" integer DEFAULT 1 NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"flash" boolean DEFAULT false NOT NULL,
	"unit_limit" integer,
	"pay_minutes" smallint,
	"created_by" text,
	"ended_at" timestamp with time zone,
	CONSTRAINT "promotion_store_id_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "promotion_name_check" CHECK (char_length(btrim("promotion"."name")) between 1 and 60),
	CONSTRAINT "promotion_dates_check" CHECK ("promotion"."ends_at" > "promotion"."starts_at"),
	CONSTRAINT "promotion_value_check" CHECK ("promotion"."value" between 1 and 100000000 and (
    ("promotion"."kind" = 'percent' and "promotion"."value" <= 90 and "promotion"."min_quantity" = 1) or
    ("promotion"."kind" = 'price' and "promotion"."min_quantity" = 1) or
    ("promotion"."kind" = 'quantity' and "promotion"."min_quantity" between 2 and 1000))),
	CONSTRAINT "promotion_flash_check" CHECK (case when "promotion"."flash" then "promotion"."pay_minutes" is not null and "promotion"."pay_minutes" in (15,30,60) and ("promotion"."unit_limit" is null or "promotion"."unit_limit" > 0)
    else "promotion"."pay_minutes" is null and "promotion"."unit_limit" is null end)
);
--> statement-breakpoint
CREATE TABLE "promotion_item" (
	"store_id" uuid NOT NULL,
	"promotion_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"option_index" smallint,
	"option_value" text,
	CONSTRAINT "promotion_item_promotion_id_product_id_pk" PRIMARY KEY("promotion_id","product_id"),
	CONSTRAINT "promotion_item_scope_check" CHECK (("promotion_item"."option_index" is null) = ("promotion_item"."option_value" is null) and ("promotion_item"."option_index" is null or "promotion_item"."option_index" between 0 and 2))
);
--> statement-breakpoint
ALTER TABLE "sale_order_line" ADD COLUMN "promotion_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_order_line" ADD COLUMN "promotion_name" text;--> statement-breakpoint
ALTER TABLE "promotion" ADD CONSTRAINT "promotion_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_item" ADD CONSTRAINT "promotion_item_store_id_promotion_id_promotion_store_id_id_fk" FOREIGN KEY ("store_id","promotion_id") REFERENCES "public"."promotion"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_item" ADD CONSTRAINT "promotion_item_store_id_product_id_product_store_id_id_fk" FOREIGN KEY ("store_id","product_id") REFERENCES "public"."product"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "promotion_item_product_idx" ON "promotion_item" USING btree ("product_id");--> statement-breakpoint
-- Cada promoción anterior conserva su id, alcance y días en el huso de su tienda.
INSERT INTO promotion (id,store_id,name,kind,value,starts_at,ends_at)
SELECT p.id,p.store_id,p.name,'percent',p.percent_off,
       p.starts_on::timestamp AT TIME ZONE s.time_zone,
       (p.ends_on + 1)::timestamp AT TIME ZONE s.time_zone
FROM product_promotion p JOIN store s ON s.id=p.store_id;
--> statement-breakpoint
INSERT INTO promotion_item (store_id,promotion_id,product_id,option_index,option_value)
SELECT store_id,id,product_id,option_index,option_value FROM product_promotion;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['promotion','promotion_item'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('GRANT SELECT, INSERT, DELETE ON %I TO gestoria_app',t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO gestoria_app USING (store_id = app_store_id() AND app_courier_id() IS NULL)',t || '_read',t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO gestoria_app USING (store_id = app_store_id() AND NOT app_is_agent() AND app_courier_id() IS NULL) WITH CHECK (store_id = app_store_id() AND NOT app_is_agent() AND app_courier_id() IS NULL)',t || '_manage',t);
  END LOOP;
END $$;
--> statement-breakpoint
GRANT UPDATE (name,kind,value,min_quantity,starts_at,ends_at,ended_at,flash,unit_limit,pay_minutes) ON promotion TO gestoria_app;
--> statement-breakpoint
-- El mismo turno protege la comprobación y la escritura, incluso si dos personas guardan a la vez.
CREATE FUNCTION promotion_check_product(target_store uuid, target_product uuid, target_promo uuid, start_time timestamptz, end_time timestamptz)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('promociones:' || target_store::text));
  IF EXISTS (
    SELECT 1 FROM promotion_item i JOIN promotion p ON p.id=i.promotion_id
    WHERE i.store_id=target_store AND i.product_id=target_product AND p.id<>target_promo
      AND p.starts_at < end_time AND least(p.ends_at,p.ended_at) > start_time
      AND least(p.ends_at,p.ended_at) > p.starts_at
  ) THEN
    RAISE EXCEPTION 'El producto ya está en otra promoción durante esas fechas'
      USING ERRCODE='23P01', CONSTRAINT='promotion_item_no_overlap';
  END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION promotion_item_check_dates() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p promotion;
BEGIN
  SELECT * INTO STRICT p FROM promotion WHERE id=NEW.promotion_id AND store_id=NEW.store_id;
  PERFORM promotion_check_product(NEW.store_id,NEW.product_id,p.id,p.starts_at,least(p.ends_at,p.ended_at));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER promotion_item_check_dates BEFORE INSERT ON promotion_item FOR EACH ROW EXECUTE FUNCTION promotion_item_check_dates();
--> statement-breakpoint
CREATE FUNCTION promotion_check_extension() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE item uuid;
BEGIN
  IF NEW.starts_at < OLD.starts_at OR least(NEW.ends_at,NEW.ended_at) > least(OLD.ends_at,OLD.ended_at) THEN
    FOR item IN SELECT product_id FROM promotion_item WHERE promotion_id=NEW.id LOOP
      PERFORM promotion_check_product(NEW.store_id,item,NEW.id,NEW.starts_at,least(NEW.ends_at,NEW.ended_at));
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER promotion_check_extension BEFORE UPDATE ON promotion FOR EACH ROW EXECUTE FUNCTION promotion_check_extension();
--> statement-breakpoint
-- La versión anterior del servidor sigue escribiendo desde la ficha durante el despliegue.
CREATE FUNCTION product_promotion_sync() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE zone text;
BEGIN
  IF TG_OP='DELETE' THEN
    DELETE FROM promotion WHERE id=OLD.id;
    RETURN OLD;
  END IF;
  SELECT time_zone INTO STRICT zone FROM store WHERE id=NEW.store_id;
  INSERT INTO promotion(id,store_id,name,kind,value,starts_at,ends_at,created_by)
  VALUES(NEW.id,NEW.store_id,NEW.name,'percent',NEW.percent_off,NEW.starts_on::timestamp AT TIME ZONE zone,
         (NEW.ends_on+1)::timestamp AT TIME ZONE zone,app_user_id())
  ON CONFLICT(id) DO UPDATE SET name=excluded.name,value=excluded.value,starts_at=excluded.starts_at,ends_at=excluded.ends_at;
  IF TG_OP='INSERT' OR (OLD.option_index,OLD.option_value) IS DISTINCT FROM (NEW.option_index,NEW.option_value) THEN
    DELETE FROM promotion_item WHERE promotion_id=NEW.id;
    INSERT INTO promotion_item(store_id,promotion_id,product_id,option_index,option_value)
      VALUES(NEW.store_id,NEW.id,NEW.product_id,NEW.option_index,NEW.option_value);
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER product_promotion_sync AFTER INSERT OR UPDATE OR DELETE ON product_promotion
FOR EACH ROW EXECUTE FUNCTION product_promotion_sync();
