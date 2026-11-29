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
-- Uso interno. Siempre corresponde a un vínculo vigente y a una entrega real en camino.
CREATE VIEW courier_live_order AS
 SELECT o.id AS order_id, o.store_id, c.user_id, c.id AS courier_id, s.name AS store_name,
   s.time_zone, o.delivery_zone
 FROM sale_order o JOIN store_courier c ON c.id=o.courier_id AND c.store_id=o.store_id
 JOIN store s ON s.id=o.store_id JOIN account_copy a ON a.user_id=c.user_id AND a.state='active'
 WHERE o.state='on_the_way' AND NOT o.test AND o.delivery_type <> 'ParcelService' AND c.is_active
 AND (c.linked_at IS NOT NULL OR EXISTS (SELECT 1 FROM store_member m WHERE m.store_id=c.store_id AND m.user_id=c.user_id));
--> statement-breakpoint
REVOKE ALL ON courier_live_order FROM PUBLIC, gestoria_app;
--> statement-breakpoint
CREATE FUNCTION courier_live_visible(subject text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT NOT app_is_agent() AND EXISTS (
 SELECT 1 FROM courier_live_order o JOIN courier_trip t ON t.user_id=o.user_id
 WHERE o.user_id=subject AND o.store_id=app_store_id() AND t.ended_at IS NULL AND t.expires_at>now()
 AND (now() AT TIME ZONE o.time_zone)::time < time '23:00'
 AND ((app_courier_id() IS NULL AND EXISTS (SELECT 1 FROM store_member m
 WHERE m.store_id=o.store_id AND m.user_id=app_user_id()))
 OR (app_courier_id()=o.courier_id AND app_user_id()=subject)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION courier_live_visible(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION courier_live_visible(text) TO gestoria_app;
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
CREATE POLICY courier_position_read ON courier_position FOR SELECT TO gestoria_app USING(courier_live_visible(user_id) AND EXISTS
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
