-- Dirección web de la tienda (lienzo «gestorIA · Crear tu tienda», decisión 3 y comprobación previa):
-- 1. `store_link.replaced_at`: cuándo dejó de ser el link actual, para soltar siempre el más antiguo
--    al guardar más de 3 links anteriores.
-- 2. `store_link_cooldown`: cada link soltado queda bloqueado 90 días antes de que otra tienda pueda
--    tomarlo. Lo mantienen disparadores sobre `store_link`; `gestoria_app` no lee ni escribe esta
--    tabla directamente (RLS + política restrictiva de repartidor).
-- 3. `store_link_taken(names)`: ahora funciona también antes de crear una tienda (`app_user_id()`
--    sin `app_store_id()`), mirando tanto `store_link` como los bloqueos vigentes de 90 días, sin
--    revelar nunca a qué tienda pertenece ni por qué no está libre.
ALTER TABLE "store_link" ADD COLUMN "replaced_at" timestamp with time zone;--> statement-breakpoint
UPDATE "store_link" SET "replaced_at" = "created_at" WHERE NOT "current" AND "replaced_at" IS NULL;--> statement-breakpoint

CREATE TABLE "store_link_cooldown" (
	"name" text PRIMARY KEY NOT NULL,
	"store_id" uuid,
	"released_at" timestamp with time zone DEFAULT now() NOT NULL,
	"blocked_until" timestamp with time zone NOT NULL,
	CONSTRAINT "store_link_cooldown_name_check" CHECK ("store_link_cooldown"."name" ~ '^[a-z0-9](-?[a-z0-9]){2,62}$' and char_length("store_link_cooldown"."name") <= 63),
	CONSTRAINT "store_link_cooldown_window_check" CHECK ("store_link_cooldown"."blocked_until" > "store_link_cooldown"."released_at")
);--> statement-breakpoint
ALTER TABLE "store_link_cooldown" ADD CONSTRAINT "store_link_cooldown_store_id_fkey"
  FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "store_link_cooldown" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_link_cooldown_courier ON store_link_cooldown AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint

-- La aplicación puede actualizar `replaced_at` y soltar links anteriores (nunca el vigente).
GRANT UPDATE (replaced_at) ON TABLE store_link TO gestoria_app;--> statement-breakpoint
GRANT DELETE ON TABLE store_link TO gestoria_app;--> statement-breakpoint
CREATE POLICY store_link_remove ON store_link FOR DELETE TO gestoria_app
  USING (store_id = app_store_id() AND NOT current AND NOT app_is_agent());--> statement-breakpoint

-- Bloqueo de 90 días en la base: ninguna otra tienda toma una dirección soltada antes de 90 días.
CREATE OR REPLACE FUNCTION store_link_cooldown_check() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM store_link_cooldown
     WHERE name = NEW.name
       AND blocked_until > now()
       AND store_id IS DISTINCT FROM NEW.store_id
  ) THEN
    RAISE EXCEPTION 'esa dirección está bloqueada temporalmente'
      USING ERRCODE = '23505', CONSTRAINT = 'store_link_cooldown_pkey';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER store_link_cooldown_before_insert
  BEFORE INSERT ON store_link
  FOR EACH ROW EXECUTE FUNCTION store_link_cooldown_check();--> statement-breakpoint

CREATE OR REPLACE FUNCTION store_link_cooldown_clear() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  DELETE FROM store_link_cooldown WHERE name = NEW.name;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER store_link_cooldown_after_insert
  AFTER INSERT ON store_link
  FOR EACH ROW EXECUTE FUNCTION store_link_cooldown_clear();--> statement-breakpoint

CREATE OR REPLACE FUNCTION store_link_cooldown_record() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  holder uuid;
BEGIN
  SELECT id INTO holder FROM store WHERE id = OLD.store_id;
  INSERT INTO store_link_cooldown (name, store_id, released_at, blocked_until)
  VALUES (OLD.name, holder, now(), now() + interval '90 days')
  ON CONFLICT (name) DO UPDATE
    SET store_id = EXCLUDED.store_id,
        released_at = EXCLUDED.released_at,
        blocked_until = EXCLUDED.blocked_until;
  RETURN OLD;
END
$$;--> statement-breakpoint
CREATE TRIGGER store_link_cooldown_after_delete
  AFTER DELETE ON store_link
  FOR EACH ROW EXECUTE FUNCTION store_link_cooldown_record();--> statement-breakpoint

CREATE OR REPLACE FUNCTION store_link_taken(names text[]) RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT name), '{}')
    FROM (
      SELECT name
        FROM store_link
       WHERE name = ANY (names[1:10])
         AND app_user_id() IS NOT NULL
         AND NOT app_is_agent()
         AND app_courier_id() IS NULL
         AND (app_store_id() IS NULL OR store_id <> app_store_id())
      UNION ALL
      SELECT name
        FROM store_link_cooldown
       WHERE name = ANY (names[1:10])
         AND app_user_id() IS NOT NULL
         AND NOT app_is_agent()
         AND app_courier_id() IS NULL
         AND blocked_until > now()
         AND (app_store_id() IS NULL OR store_id IS DISTINCT FROM app_store_id())
    ) taken
$$;
