ALTER TABLE "ai_proposal" DROP CONSTRAINT "ai_proposal_check";--> statement-breakpoint
ALTER TABLE "store_template_field" ALTER COLUMN "rubro" SET DEFAULT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "industry" text;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "industry_data" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "store_template_field" ADD COLUMN "industry" text;--> statement-breakpoint
-- La base conserva los valores anteriores durante el cambio de imagen.
UPDATE product SET industry = rubro, industry_data = rubro_data;
--> statement-breakpoint
UPDATE store_template_field SET industry = rubro;
--> statement-breakpoint
ALTER TABLE store_template_field ALTER COLUMN industry SET NOT NULL;
--> statement-breakpoint
CREATE FUNCTION sync_product_industry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.industry := coalesce(NEW.industry, NEW.rubro);
    IF NEW.industry_data = '{}'::jsonb THEN NEW.industry_data := NEW.rubro_data; END IF;
  ELSE
    IF NEW.rubro IS DISTINCT FROM OLD.rubro THEN NEW.industry := NEW.rubro; END IF;
    IF NEW.rubro_data IS DISTINCT FROM OLD.rubro_data THEN NEW.industry_data := NEW.rubro_data; END IF;
  END IF;
  NEW.rubro := NEW.industry;
  NEW.rubro_data := NEW.industry_data;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sync_product_industry BEFORE INSERT OR UPDATE OF industry, rubro, industry_data, rubro_data
ON product FOR EACH ROW EXECUTE FUNCTION sync_product_industry();
--> statement-breakpoint
-- El rubro de la plantilla es parte de su clave y no se edita: la aplicación reemplaza sus filas.
CREATE FUNCTION sync_template_industry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.rubro IS DISTINCT FROM OLD.rubro THEN NEW.industry := NEW.rubro; END IF;
  NEW.industry := coalesce(NEW.industry, NEW.rubro);
  NEW.rubro := NEW.industry;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sync_template_industry BEFORE INSERT OR UPDATE OF industry, rubro
ON store_template_field FOR EACH ROW EXECUTE FUNCTION sync_template_industry();
--> statement-breakpoint
GRANT UPDATE (industry, industry_data) ON product TO gestoria_app;
--> statement-breakpoint
UPDATE ai_proposal SET field = CASE field
  WHEN 'nombre' THEN 'name' WHEN 'categoria' THEN 'category' WHEN 'rubro' THEN 'industry'
  WHEN 'descripcion' THEN 'description' WHEN 'palabras' THEN 'keywords' WHEN 'juntar' THEN 'group'
  ELSE regexp_replace(regexp_replace(field, '^dato:', 'field:'), '^pregunta:', 'question:') END
WHERE field <> 'color';
--> statement-breakpoint
-- El valor y el texto histórico son de la tienda. Solo cambia la clave de la ficha.
UPDATE product_event SET changes = (
  SELECT jsonb_agg(CASE item->>'field'
    WHEN 'rubro' THEN jsonb_set(item, '{field}', '"industry"')
    WHEN 'rubroData' THEN jsonb_set(item, '{field}', '"industryData"')
    ELSE item END ORDER BY position)
  FROM jsonb_array_elements(changes) WITH ORDINALITY AS c(item, position)
) WHERE changes @> '[{"field":"rubro"}]' OR changes @> '[{"field":"rubroData"}]';
--> statement-breakpoint
ALTER TABLE "ai_proposal" ADD CONSTRAINT "ai_proposal_check" CHECK (state IN ('proposed','used','changed','discarded') and "ai_proposal"."field" ~ '^(name|category|industry|description|keywords|color|group|(field|question):[a-z][a-z0-9_]{0,39})$' and char_length("ai_proposal"."reason") between 1 and 300 and ("ai_proposal"."value" is null or octet_length("ai_proposal"."value"::text) <= 8000) and ("ai_proposal"."applied_value" is null or octet_length("ai_proposal"."applied_value"::text) <= 8000) and ("ai_proposal"."state" = 'proposed') = ("ai_proposal"."decided_at" is null) and ("ai_proposal"."decided_at" is null) = ("ai_proposal"."decided_by" is null) and ("ai_proposal"."product_id" is not null or "ai_proposal"."item_id" is not null or "ai_proposal"."load_id" is not null));