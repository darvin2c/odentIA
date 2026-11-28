-- Cuándo se tocó una carga abierta por última vez (`touched_at`): lo anota la base cada vez que
-- alguien le suma, cambia o quita un producto o una foto, sea quien sea del equipo. La aplicación
-- no lo escribe (no tiene permiso sobre la columna): así nadie lo adelanta ni lo atrasa. La función
-- corre como el dueño, como `note_media_trash`, y solo toca la carga si sigue abierta y si en esta
-- transacción no se tocó ya (con 300 fotos, una sola vez).
CREATE FUNCTION touch_bulk_load() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  load uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    load := OLD.load_id;
  ELSE
    load := NEW.load_id;
  END IF;
  UPDATE bulk_load SET touched_at = now()
    WHERE id = load AND state = 'abierta' AND touched_at < now();
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION touch_bulk_load() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER bulk_load_item_touch AFTER INSERT OR UPDATE OR DELETE ON bulk_load_item
  FOR EACH ROW EXECUTE FUNCTION touch_bulk_load();--> statement-breakpoint
CREATE TRIGGER bulk_load_photo_touch AFTER INSERT OR UPDATE OR DELETE ON bulk_load_photo
  FOR EACH ROW EXECUTE FUNCTION touch_bulk_load();
