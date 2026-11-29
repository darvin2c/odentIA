-- Las reglas de los archivos en dos buckets (ADR 0246). Nada se abre: cada tabla sigue cerrada a
-- `gestoria_app` salvo lo que la aplicación usa, y cada tienda ve solo lo suyo.
--
-- 1. Las claves en inglés: la carpeta de una foto, un video o una foto de carga es de la tienda
--    (`stores/<tienda>/`), como antes lo era `tiendas/<tienda>/`. Ninguna fila apunta (ni manda a
--    borrar) la de otra.
-- 2. El logo, la portada y el QR: la aplicación guarda la clave, nunca los bytes, y la clave es de
--    esa tienda (y, el QR, de ese medio de pago). `content` solo lo puede dejar vacío (al cambiar
--    una imagen de antes por una nueva).
-- 3. La captura de un pago: la aplicación guarda la clave (en la carpeta de la tienda en el bucket
--    de las clientas) y su huella, nunca los bytes. La mudanza del servidor (con el dueño de la
--    base) es el único cambio de un pago fuera de los pasos de su revisión: pasa los bytes a la
--    clave y no toca nada más.
-- 4. La foto de la clienta la sigue escribiendo solo el sistema; la aplicación solo la lee.
-- 5. Lo que hay que borrar del almacenamiento lo anota la base, también lo de las clientas: el
--    logo o el QR que se cambió o se quitó, la captura de un pago borrado y la foto de un mensaje
--    borrado (también en cascada, al borrar la conversación, el pedido o la tienda).
DROP POLICY product_photo_create ON product_photo;--> statement-breakpoint
CREATE POLICY product_photo_create ON product_photo FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND content IS NULL AND object_key IS NOT NULL
    AND starts_with(object_key, 'stores/' || app_store_id()::text || '/')
  );--> statement-breakpoint
DROP POLICY product_video_create ON product_video;--> statement-breakpoint
CREATE POLICY product_video_create ON product_video FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND starts_with(object_key, 'stores/' || app_store_id()::text || '/')
  );--> statement-breakpoint
DROP POLICY bulk_load_photo_create ON bulk_load_photo;--> statement-breakpoint
CREATE POLICY bulk_load_photo_create ON bulk_load_photo FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND starts_with(object_key, 'stores/' || app_store_id()::text || '/')
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'abierta')
  );--> statement-breakpoint

GRANT UPDATE (object_key) ON TABLE store_image TO gestoria_app;--> statement-breakpoint
CREATE POLICY store_image_key ON store_image AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    content IS NULL
    AND starts_with(object_key, 'stores/' || app_store_id()::text || '/brand/')
  );--> statement-breakpoint
CREATE POLICY store_image_key_change ON store_image AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (true)
  WITH CHECK (
    content IS NULL
    AND starts_with(object_key, 'stores/' || app_store_id()::text || '/brand/')
  );--> statement-breakpoint

GRANT UPDATE (object_key) ON TABLE store_payment_qr TO gestoria_app;--> statement-breakpoint
CREATE POLICY store_payment_qr_key ON store_payment_qr AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    content IS NULL
    AND starts_with(
      object_key,
      'stores/' || app_store_id()::text || '/payment-methods/' || method_id::text || '/qr/'
    )
  );--> statement-breakpoint
CREATE POLICY store_payment_qr_key_change ON store_payment_qr AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (true)
  WITH CHECK (
    content IS NULL
    AND starts_with(
      object_key,
      'stores/' || app_store_id()::text || '/payment-methods/' || method_id::text || '/qr/'
    )
  );--> statement-breakpoint

CREATE POLICY order_payment_photo_key ON order_payment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    photo IS NULL
    AND (photo_key IS NULL OR starts_with(photo_key, 'stores/' || app_store_id()::text || '/'))
  );--> statement-breakpoint

CREATE OR REPLACE FUNCTION order_payment_step() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Revisar y deshacer no cambian lo anotado: el monto y la operación se corrigen aparte.
  IF OLD.status = 'por_confirmar' AND NEW.status IN ('confirmado', 'no_coincide')
    AND NEW.amount_cents = OLD.amount_cents AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'confirmado' AND OLD.kind = 'comprobante' AND NEW.status = 'por_confirmar'
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL
    AND NEW.amount_cents = OLD.amount_cents AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    RETURN NEW;
  END IF;
  -- Corregir lo anotado: solo el monto y el número de operación de una captura por confirmar.
  IF OLD.status = 'por_confirmar' AND NEW.status = 'por_confirmar' AND OLD.kind = 'comprobante'
    AND NEW.kind = 'comprobante' AND NEW.amount_cents > 0
    AND NEW.note IS NOT DISTINCT FROM OLD.note
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL THEN
    RETURN NEW;
  END IF;
  -- La mudanza al bucket de las clientas (ADR 0246): los bytes pasan a su clave, con la misma
  -- huella, y nada más cambia. La aplicación no puede (no tiene permiso sobre esas columnas).
  IF OLD.photo IS NOT NULL AND NEW.photo IS NULL AND OLD.photo_key IS NULL
    AND NEW.photo_key IS NOT NULL AND NEW.photo_sha256 = OLD.photo_sha256
    AND to_jsonb(NEW) - 'photo' - 'photo_key' = to_jsonb(OLD) - 'photo' - 'photo_key' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'un pago solo da los pasos de su revisión' USING ERRCODE = '23514',
    CONSTRAINT = 'order_payment_step_check';
END
$$;--> statement-breakpoint

-- La propuesta sin fondo de antes, en su carpeta nueva (`cutouts`).
CREATE OR REPLACE FUNCTION note_media_trash() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  folder text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.cutout_id IS NOT NULL AND NEW.cutout_id IS DISTINCT FROM OLD.cutout_id THEN
      INSERT INTO media_trash (object_key) VALUES (OLD.object_key || '/cutouts/' || OLD.cutout_id)
        ON CONFLICT (object_key) DO NOTHING;
    END IF;
    RETURN NEW;
  END IF;
  folder := OLD.object_key;
  IF folder IS NULL THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM product_photo WHERE object_key = folder)
    OR EXISTS (SELECT 1 FROM product_video WHERE object_key = folder)
    OR EXISTS (SELECT 1 FROM bulk_load_photo WHERE object_key = folder) THEN
    RETURN OLD;
  END IF;
  INSERT INTO media_trash (object_key) VALUES (folder) ON CONFLICT (object_key) DO NOTHING;
  RETURN OLD;
END
$$;--> statement-breakpoint

-- Un archivo que deja de usarse: el de la fila borrada, o el de antes cuando la fila pasa a otro
-- (cambiar el logo o el QR). La columna con la clave va como argumento del disparador. Corre como
-- el dueño: la aplicación no ve `media_trash`.
CREATE FUNCTION note_file_trash() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  before text := to_jsonb(OLD) ->> TG_ARGV[0];
BEGIN
  IF before IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND before IS NOT DISTINCT FROM to_jsonb(NEW) ->> TG_ARGV[0] THEN
    RETURN NULL;
  END IF;
  INSERT INTO media_trash (object_key) VALUES (before) ON CONFLICT (object_key) DO NOTHING;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION note_file_trash() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER store_image_trash AFTER DELETE OR UPDATE OF object_key ON store_image
  FOR EACH ROW EXECUTE FUNCTION note_file_trash('object_key');--> statement-breakpoint
CREATE TRIGGER store_payment_qr_trash AFTER DELETE OR UPDATE OF object_key ON store_payment_qr
  FOR EACH ROW EXECUTE FUNCTION note_file_trash('object_key');--> statement-breakpoint
CREATE TRIGGER order_payment_trash AFTER DELETE ON order_payment
  FOR EACH ROW EXECUTE FUNCTION note_file_trash('photo_key');--> statement-breakpoint
CREATE TRIGGER conversation_photo_trash AFTER DELETE ON conversation_photo
  FOR EACH ROW EXECUTE FUNCTION note_file_trash('object_key');
