-- Los viajes no guardan coordenadas. La posición se reemplaza por persona y se borra al cerrar.
CREATE TABLE courier_trip (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES account_copy(user_id) ON DELETE CASCADE,
  device_id uuid NOT NULL, token_hash text NOT NULL UNIQUE,
  started_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  paused_at timestamptz, pause_reason text CHECK (pause_reason IN ('lunch','personal','none')),
  ended_at timestamptz, end_reason text CHECK (end_reason IN ('done','cutoff','signed_out','removed','other_device')),
  UNIQUE (id,user_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX courier_trip_active ON courier_trip(user_id) WHERE ended_at IS NULL;
--> statement-breakpoint
CREATE TABLE courier_position (
  user_id text PRIMARY KEY, trip_id uuid NOT NULL,
  lat double precision NOT NULL CHECK(lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK(lng BETWEEN -180 AND 180),
  accuracy_m real NOT NULL CHECK(accuracy_m BETWEEN 0 AND 1000),
  battery_low boolean NOT NULL, mocked boolean NOT NULL, app_version integer NOT NULL,
  recorded_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(trip_id,user_id) REFERENCES courier_trip(id,user_id) ON DELETE CASCADE
);
--> statement-breakpoint
-- La tienda adquiere acceso al salir con su pedido. Reasignarlo abre un tramo nuevo.
ALTER TABLE sale_order ADD COLUMN courier_live_since timestamptz;
--> statement-breakpoint
UPDATE sale_order SET courier_live_since=now() WHERE state='on_the_way' AND courier_id IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION courier_stamp_departure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state<>'on_the_way' OR NEW.courier_id IS NULL THEN NEW.courier_live_since:=NULL;
 ELSIF TG_OP='INSERT' OR OLD.state IS DISTINCT FROM NEW.state OR OLD.courier_id IS DISTINCT FROM NEW.courier_id THEN NEW.courier_live_since:=clock_timestamp();
 ELSE NEW.courier_live_since:=OLD.courier_live_since;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER courier_stamp_departure BEFORE INSERT OR UPDATE ON sale_order FOR EACH ROW EXECUTE FUNCTION courier_stamp_departure();
--> statement-breakpoint
-- Uso interno. Siempre corresponde a un vínculo vigente y a una entrega real en camino.
CREATE VIEW courier_live_order AS
 SELECT o.id AS order_id, o.store_id, c.user_id, c.id AS courier_id, s.name AS store_name,
   s.time_zone, o.delivery_zone, o.courier_live_since
 FROM sale_order o JOIN store_courier c ON c.id=o.courier_id AND c.store_id=o.store_id
 JOIN store s ON s.id=o.store_id JOIN account_copy a ON a.user_id=c.user_id AND a.state='active'
 WHERE o.state='on_the_way' AND NOT o.test AND o.delivery_type <> 'ParcelService' AND c.is_active
 AND (c.linked_at IS NOT NULL OR EXISTS (SELECT 1 FROM store_member m WHERE m.store_id=c.store_id AND m.user_id=c.user_id));
--> statement-breakpoint
REVOKE ALL ON courier_live_order FROM PUBLIC, gestoria_app;
--> statement-breakpoint
CREATE FUNCTION courier_live_visible(subject text, point_at timestamptz DEFAULT 'infinity') RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT NOT app_is_agent() AND EXISTS (
 SELECT 1 FROM courier_live_order o JOIN courier_trip t ON t.user_id=o.user_id
 WHERE o.user_id=subject AND o.store_id=app_store_id() AND t.ended_at IS NULL AND t.expires_at>now()
 AND o.courier_live_since<=point_at
 AND (now() AT TIME ZONE o.time_zone)::time < time '23:00'
 AND ((app_courier_id() IS NULL AND EXISTS (SELECT 1 FROM store_member m
 WHERE m.store_id=o.store_id AND m.user_id=app_user_id()))
 OR (app_courier_id()=o.courier_id AND app_user_id()=subject)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION courier_live_visible(text,timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION courier_live_visible(text,timestamptz) TO gestoria_app;
--> statement-breakpoint
ALTER TABLE courier_trip ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE courier_position ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON courier_trip, courier_position FROM PUBLIC, gestoria_app;
--> statement-breakpoint
GRANT SELECT(user_id,id,paused_at,pause_reason,ended_at,expires_at) ON courier_trip TO gestoria_app;
--> statement-breakpoint
GRANT SELECT ON courier_position TO gestoria_app;
--> statement-breakpoint
CREATE POLICY courier_trip_read ON courier_trip FOR SELECT TO gestoria_app USING(ended_at IS NULL AND expires_at>now() AND courier_live_visible(user_id));
--> statement-breakpoint
CREATE POLICY courier_position_read ON courier_position FOR SELECT TO gestoria_app USING(courier_live_visible(user_id,least(recorded_at,received_at)) AND EXISTS
 (SELECT 1 FROM courier_trip t WHERE t.id=trip_id AND t.ended_at IS NULL AND t.expires_at>now()));
--> statement-breakpoint
CREATE POLICY courier_trip_courier ON courier_trip AS RESTRICTIVE FOR ALL TO gestoria_app USING(app_courier_id() IS NULL OR user_id=app_user_id()) WITH CHECK(false);
--> statement-breakpoint
CREATE POLICY courier_position_courier ON courier_position AS RESTRICTIVE FOR ALL TO gestoria_app USING(app_courier_id() IS NULL OR user_id=app_user_id()) WITH CHECK(false);
--> statement-breakpoint
CREATE FUNCTION courier_clear_point() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
 DELETE FROM courier_position WHERE trip_id=NEW.id;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER courier_clear_point AFTER UPDATE OF ended_at ON courier_trip FOR EACH ROW
 WHEN (NEW.ended_at IS NOT NULL) EXECUTE FUNCTION courier_clear_point();
--> statement-breakpoint
-- Al entregar, reasignar o quitar su último pedido se cierra el viaje en esa transacción.
CREATE FUNCTION courier_finish_if_empty() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog,public,pg_temp AS $$
DECLARE who text;
BEGIN
 IF TG_TABLE_NAME='sale_order' THEN
   SELECT user_id INTO who FROM store_courier WHERE id=OLD.courier_id;
 ELSE who:=OLD.user_id;
 END IF;
 UPDATE courier_trip t SET ended_at=now(),end_reason=CASE WHEN TG_TABLE_NAME='sale_order' THEN 'done' ELSE 'removed' END
 WHERE t.user_id=who AND t.ended_at IS NULL AND NOT EXISTS (SELECT 1 FROM courier_live_order l WHERE l.user_id=who);
 RETURN NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION courier_finish_if_empty() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER courier_finish_order AFTER UPDATE OF state,courier_id OR DELETE ON sale_order
FOR EACH ROW WHEN (OLD.state='on_the_way') EXECUTE FUNCTION courier_finish_if_empty();
--> statement-breakpoint
CREATE TRIGGER courier_finish_link AFTER UPDATE OF is_active,user_id OR DELETE ON store_courier
FOR EACH ROW EXECUTE FUNCTION courier_finish_if_empty();
--> statement-breakpoint
CREATE INDEX order_event_delivery_key ON order_event ((detail->>'deliveryKey')) WHERE action='shipped' AND detail ? 'deliveryKey';
