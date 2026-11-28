-- Las reglas de gestorIA Reparto (tablero 23 del lienzo principal; ADR 0260). Como en las
-- migraciones de reglas anteriores, se concede solo lo que la aplicación usa.
--
-- 1. El modo repartidor. En su app, el servidor entra a UNA tienda por vez con `app.store_id` y,
--    además, `app.courier_id`: el repartidor de esa tienda enlazado a la cuenta que pide, activo
--    (`app_courier_ok`). En ese modo la base le deja ver solo los pedidos que le asignaron
--    (`courier_id`), de hoy y de mañana en la hora de la tienda (y los que siguen por salir o en
--    camino de días anteriores, o sin día): la dirección y el teléfono de otros días no se ven
--    porque esos pedidos no se ven. Lo de cada pedido (líneas, pagos, historia, fotos) solo si ve
--    el pedido. Todo lo demás de la tienda (clientas, chats, Caja, Argos, el equipo, la
--    configuración) queda cerrado en ese modo: cada tabla con reglas lleva su regla restrictiva
--    (las que no tienen una propia, la del final). Ninguna tienda ve para qué otras reparte: cada
--    una ve solo su repartidor.
-- 2. Lo que hace en sus pedidos es la misma operación de Despachos (salir, cobrar en la puerta,
--    entregar, la agencia): cambia solo sus pedidos y sin pasarlos a otro repartidor; anota lo
--    cobrado en la puerta a su nombre (`0027`) o una captura por confirmar, nunca revisa un pago;
--    agrega a la historia y al kardex lo que esa operación agrega.
-- 3. La invitación: el servidor fija la huella del código que trae el link (`app.courier_code`).
--    Con ella se ve la tienda, el repartidor y la invitación, y quien la abre con su cuenta la
--    acepta una vez: el repartidor queda enlazado a esa cuenta (un disparador no deja enlazarlo de
--    otra forma) y la tienda lo ve en su historia. Sin el código, nada.
-- 4. Su perfil y sus tiendas: cada persona ve y cambia su perfil, y ve los repartidores que es y
--    sus tiendas; cada tienda ve el perfil de sus repartidores. Dejar una tienda es dejar de estar
--    activo en ella.
CREATE FUNCTION app_courier_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.courier_id', true), '')::uuid
$$;--> statement-breakpoint
CREATE FUNCTION app_courier_code() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.courier_code', true), '')
$$;--> statement-breakpoint
-- El repartidor del modo repartidor es de esa tienda, de esa cuenta y sigue repartiendo: el de
-- fuera, activo y enlazado con su invitación; el del equipo, mientras sea del equipo. Mira solo el
-- repartidor de quien pide (por eso puede leer el equipo sin sus reglas).
CREATE FUNCTION app_courier_ok() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM store_courier c
    WHERE c.id = app_courier_id() AND c.store_id = app_store_id() AND c.user_id = app_user_id()
      AND c.is_active AND (
        c.linked_at IS NOT NULL
        OR EXISTS (
          SELECT 1 FROM store_member m WHERE m.store_id = c.store_id AND m.user_id = c.user_id
        )
      )
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_courier_ok() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_courier_ok() TO gestoria_app;--> statement-breakpoint
-- «Hoy» en la hora de la tienda (ADR 0222). Lee solo su zona horaria.
CREATE FUNCTION store_today(p_store uuid) RETURNS date
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT (now() AT TIME ZONE s.time_zone)::date FROM store s WHERE s.id = p_store
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION store_today(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_today(uuid) TO gestoria_app;--> statement-breakpoint
-- Lo que el repartidor ve de sus pedidos: hoy y mañana; de antes, solo lo que sigue en la calle.
CREATE FUNCTION courier_window(p_store uuid, p_day date, p_state text) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT p_day IS NULL
    OR p_day BETWEEN store_today(p_store) AND store_today(p_store) + 1
    OR (p_day < store_today(p_store) AND p_state IN ('por_salir', 'en_camino'))
$$;--> statement-breakpoint
-- Ve el pedido (con las reglas de quien pide): para lo que cuelga de un pedido.
CREATE FUNCTION courier_sees_order(p_order uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM sale_order o WHERE o.id = p_order)
$$;--> statement-breakpoint

GRANT SELECT, INSERT ON TABLE courier_profile TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (name, vehicle, plate, photo_key, updated_at) ON TABLE courier_profile TO gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE courier_invitation TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (shared_at, shared_by, accepted_at, accepted_by, revoked_at, revoked_by) ON TABLE courier_invitation TO gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE order_photo TO gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE courier_action TO gestoria_app;--> statement-breakpoint
-- Enlazar su cuenta al aceptar (el disparador de abajo no deja otra cosa).
GRANT UPDATE (user_id, linked_at) ON TABLE store_courier TO gestoria_app;--> statement-breakpoint

ALTER TABLE courier_profile ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE courier_invitation ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE order_photo ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE courier_action ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- 4. Su perfil y sus tiendas.
CREATE POLICY courier_profile_read ON courier_profile FOR SELECT TO gestoria_app
  USING (
    user_id = app_user_id()
    OR EXISTS (
      SELECT 1 FROM store_courier c
      WHERE c.store_id = app_store_id() AND c.user_id = courier_profile.user_id
    )
  );--> statement-breakpoint
CREATE POLICY courier_profile_create ON courier_profile FOR INSERT TO gestoria_app
  WITH CHECK (user_id = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY courier_profile_change ON courier_profile FOR UPDATE TO gestoria_app
  USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id());--> statement-breakpoint

-- Los repartidores que es (en cada tienda) y, con el código, el de su invitación.
CREATE POLICY store_courier_mine ON store_courier FOR SELECT TO gestoria_app
  USING (
    user_id = app_user_id()
    OR EXISTS (
      SELECT 1 FROM courier_invitation i
      WHERE i.courier_id = store_courier.id AND i.code_hash = app_courier_code()
    )
  );--> statement-breakpoint
-- Aceptar: el de la invitación abierta, sin cuenta todavía, queda con la de quien la abre.
CREATE POLICY store_courier_link ON store_courier FOR UPDATE TO gestoria_app
  USING (
    user_id IS NULL AND is_active AND EXISTS (
      SELECT 1 FROM courier_invitation i
      WHERE i.courier_id = store_courier.id AND i.code_hash = app_courier_code()
        AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
    )
  )
  WITH CHECK (user_id = app_user_id());--> statement-breakpoint
-- Dejar la tienda: el repartidor deja de estar activo en ella (en su modo).
CREATE POLICY store_courier_leave ON store_courier FOR UPDATE TO gestoria_app
  USING (user_id = app_user_id() AND id = app_courier_id())
  WITH CHECK (user_id = app_user_id() AND NOT is_active);--> statement-breakpoint
-- Nadie del equipo ni de fuera enlaza una cuenta a un repartidor si no es con su invitación, ni la
-- cambia o la quita; la hora del enlace la pone la base (el dueño de la base sí puede: la demo).
CREATE FUNCTION store_courier_link_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user <> 'gestoria_app' THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id IS NOT DISTINCT FROM OLD.user_id THEN
    NEW.linked_at := OLD.linked_at;
    RETURN NEW;
  END IF;
  IF NOT (
    OLD.user_id IS NULL AND NEW.user_id = app_user_id() AND EXISTS (
      SELECT 1 FROM courier_invitation i
      WHERE i.courier_id = OLD.id AND i.code_hash = app_courier_code()
        AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
    )
  ) THEN
    RAISE EXCEPTION 'El repartidor se enlaza a una cuenta solo con su invitación'
      USING ERRCODE = '42501';
  END IF;
  NEW.linked_at := now();
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER store_courier_link_guard BEFORE UPDATE ON store_courier
  FOR EACH ROW EXECUTE FUNCTION store_courier_link_guard();--> statement-breakpoint

-- La tienda: la de los repartidores que es (su nombre y su color en «Mis tiendas»), y la de una
-- invitación que trae su código.
CREATE POLICY store_courier_read_store ON store FOR SELECT TO gestoria_app
  USING (
    EXISTS (
      SELECT 1 FROM store_courier c
      WHERE c.store_id = store.id AND c.user_id = app_user_id() AND c.is_active
        AND c.linked_at IS NOT NULL
    )
    OR EXISTS (
      SELECT 1 FROM courier_invitation i
      WHERE i.store_id = store.id AND i.code_hash = app_courier_code()
    )
  );--> statement-breakpoint
-- La cuenta de sus repartidores enlazados: la tienda ve su nombre y su foto.
CREATE POLICY account_copy_courier ON account_copy FOR SELECT TO gestoria_app
  USING (
    EXISTS (
      SELECT 1 FROM store_courier c
      WHERE c.store_id = app_store_id() AND c.user_id = account_copy.user_id
    )
  );--> statement-breakpoint

-- 3. La invitación.
CREATE POLICY courier_invitation_read ON courier_invitation FOR SELECT TO gestoria_app
  USING (store_id = app_store_id() OR code_hash = app_courier_code());--> statement-breakpoint
CREATE POLICY courier_invitation_create ON courier_invitation FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND NOT app_is_agent()
    AND accepted_at IS NULL AND revoked_at IS NULL
    AND expires_at <= now() + interval '7 days 1 minute'
  );--> statement-breakpoint
-- La tienda anota que la envió por WhatsApp o la anula; nunca la acepta.
CREATE POLICY courier_invitation_store ON courier_invitation FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent())
  WITH CHECK (store_id = app_store_id() AND accepted_at IS NULL);--> statement-breakpoint
-- Quien trae el código la acepta, a su nombre, una vez y antes de que venza.
CREATE POLICY courier_invitation_accept ON courier_invitation FOR UPDATE TO gestoria_app
  USING (
    code_hash = app_courier_code() AND accepted_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  )
  WITH CHECK (accepted_by = app_user_id() AND revoked_at IS NULL);--> statement-breakpoint
-- La tienda ve en su historia quién se unió.
CREATE POLICY store_event_courier_joined ON store_event FOR INSERT TO gestoria_app
  WITH CHECK (
    action = 'repartidor.unido' AND actor_user_id = app_user_id()
    AND EXISTS (
      SELECT 1 FROM courier_invitation i
      WHERE i.store_id = store_event.store_id AND i.code_hash = app_courier_code()
        AND i.accepted_by = app_user_id()
    )
  );--> statement-breakpoint

-- Las fotos que toma en la calle y las claves de su app.
CREATE POLICY order_photo_read ON order_photo FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY order_photo_create ON order_photo FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY courier_action_mine ON courier_action FOR SELECT TO gestoria_app
  USING (user_id = app_user_id() AND store_id = app_store_id());--> statement-breakpoint
CREATE POLICY courier_action_create ON courier_action FOR INSERT TO gestoria_app
  WITH CHECK (
    user_id = app_user_id() AND store_id = app_store_id() AND app_courier_id() IS NOT NULL
  );--> statement-breakpoint
-- Al borrar un pedido, la carpeta de su foto se anota para borrarla (ADR 0236).
CREATE FUNCTION note_order_photo_trash() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO media_trash (object_key) VALUES (OLD.object_key) ON CONFLICT (object_key) DO NOTHING;
  RETURN OLD;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION note_order_photo_trash() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER order_photo_trash AFTER DELETE ON order_photo
  FOR EACH ROW EXECUTE FUNCTION note_order_photo_trash();--> statement-breakpoint
-- Al cambiar o quitar la foto del perfil, la de antes se anota para borrarla.
CREATE FUNCTION note_courier_photo_trash() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.photo_key IS NOT NULL AND OLD.photo_key IS DISTINCT FROM NEW.photo_key THEN
    INSERT INTO media_trash (object_key) VALUES (OLD.photo_key) ON CONFLICT (object_key) DO NOTHING;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION note_courier_photo_trash() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER courier_profile_photo_trash AFTER UPDATE OF photo_key ON courier_profile
  FOR EACH ROW EXECUTE FUNCTION note_courier_photo_trash();--> statement-breakpoint

-- 1 y 2. El modo repartidor.
-- Sus pedidos: los asignados a él, de verdad (no de prueba), en su ventana. Los cambia sin pasarlos
-- a otro (al dejar la tienda quedan sin repartidor); nunca los crea ni los borra.
CREATE POLICY sale_order_courier_read ON sale_order AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (
    app_courier_id() IS NULL OR (
      app_courier_ok() AND courier_id = app_courier_id() AND NOT test
      AND courier_window(store_id, deliver_on, state)
    )
  );--> statement-breakpoint
CREATE POLICY sale_order_courier_change ON sale_order AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (
    app_courier_id() IS NULL OR (
      app_courier_ok() AND courier_id = app_courier_id() AND NOT test
      AND courier_window(store_id, deliver_on, state)
    )
  )
  WITH CHECK (app_courier_id() IS NULL OR courier_id = app_courier_id() OR courier_id IS NULL);--> statement-breakpoint
CREATE POLICY sale_order_courier_create ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY sale_order_courier_remove ON sale_order AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint

-- Lo que cuelga de sus pedidos: solo si ve el pedido.
CREATE POLICY sale_order_line_courier_read ON sale_order_line AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY sale_order_line_courier_create ON sale_order_line AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY sale_order_line_courier_change ON sale_order_line AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY sale_order_line_courier_remove ON sale_order_line AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint

-- Lo que vuelve de un cambio llega a la tienda al entregarlo (`takeBack`).
CREATE POLICY sale_order_return_courier_read ON sale_order_return AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY sale_order_return_courier_create ON sale_order_return AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY sale_order_return_courier_change ON sale_order_return AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id))
  WITH CHECK (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY sale_order_return_courier_remove ON sale_order_return AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint

-- Los pagos: los ve si ve el pedido; anota lo cobrado en la puerta a su nombre o una captura por
-- confirmar, a nombre suyo; nunca revisa, corrige ni deshace un pago.
CREATE POLICY order_payment_courier_read ON order_payment AS RESTRICTIVE FOR SELECT TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY order_payment_courier_create ON order_payment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    app_courier_id() IS NULL OR (
      courier_sees_order(order_id) AND created_by = app_user_id() AND (
        (kind = 'al_recibir' AND courier_id = app_courier_id())
        OR (kind = 'comprobante' AND status = 'por_confirmar' AND courier_id IS NULL)
      )
    )
  );--> statement-breakpoint
CREATE POLICY order_payment_courier_change ON order_payment AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY order_payment_courier_remove ON order_payment AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint

-- Solo lectura, si ve el pedido: la revisión de una captura y el dinero devuelto (el saldo).
CREATE POLICY order_payment_check_courier ON order_payment_check AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (
    app_courier_id() IS NULL
    OR EXISTS (SELECT 1 FROM order_payment p WHERE p.id = order_payment_check.payment_id)
  )
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY order_refund_courier ON order_refund AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id))
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint

-- La historia de sus pedidos, sus fotos y lo que marcó: lo ve y lo agrega si ve el pedido.
CREATE POLICY order_event_courier ON order_event AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id))
  WITH CHECK (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY order_photo_courier ON order_photo AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id))
  WITH CHECK (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint
CREATE POLICY courier_action_courier ON courier_action AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL OR courier_sees_order(order_id))
  WITH CHECK (app_courier_id() IS NULL OR courier_sees_order(order_id));--> statement-breakpoint

-- El kardex: lo que sale al salir un pedido al recibir y lo que vuelve de un cambio, a su nombre;
-- nunca un ajuste ni una entrada.
CREATE POLICY stock_movement_courier_create ON stock_movement AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    app_courier_id() IS NULL
    OR (kind IN ('venta', 'anulacion', 'devolucion') AND actor_user_id = app_user_id())
  );--> statement-breakpoint
CREATE POLICY stock_movement_courier_change ON stock_movement AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY stock_movement_courier_remove ON stock_movement AS RESTRICTIVE FOR DELETE TO gestoria_app
  USING (app_courier_id() IS NULL);--> statement-breakpoint

-- Solo lectura, en la tienda de su modo: el nombre y la hora de la tienda, los medios de pago (lo
-- cobrado en la puerta lleva el suyo), el link de pago del pedido, el producto y su foto.
CREATE POLICY store_courier_mode ON store AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL OR id = app_store_id())
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'store_payment_method', 'store_payment_link', 'product', 'product_variant', 'product_photo',
    'product_color'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY %I ON %I AS RESTRICTIVE FOR ALL TO gestoria_app USING (true) WITH CHECK (app_courier_id() IS NULL)',
      t || '_courier_write', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON %I AS RESTRICTIVE FOR DELETE TO gestoria_app USING (app_courier_id() IS NULL)',
      t || '_courier_remove', t
    );
  END LOOP;
END
$$;--> statement-breakpoint

-- Los repartidores: en su modo, solo él (su nombre en su pedido), y solo para dejar la tienda.
CREATE POLICY store_courier_courier ON store_courier AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL OR id = app_courier_id())
  WITH CHECK (app_courier_id() IS NULL OR (id = app_courier_id() AND NOT is_active));--> statement-breakpoint
-- Las cuentas: en su modo, solo la suya.
CREATE POLICY account_copy_courier_mode ON account_copy AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL OR user_id = app_user_id())
  WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
-- Su perfil: en su modo, solo el suyo.
CREATE POLICY courier_profile_courier ON courier_profile AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL OR user_id = app_user_id())
  WITH CHECK (app_courier_id() IS NULL OR user_id = app_user_id());--> statement-breakpoint

-- Todo lo demás, cerrado en su modo: cada tabla con reglas que no tiene la suya arriba. Una tabla
-- nueva suma la suya en su migración de reglas (lo prueba `reparto.test.ts`).
DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
      AND NOT EXISTS (
        SELECT 1 FROM pg_policy p
        WHERE p.polrelid = c.oid AND NOT p.polpermissive AND p.polname LIKE '%courier%'
      )
    ORDER BY c.relname
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON %I AS RESTRICTIVE FOR ALL TO gestoria_app USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL)',
      t || '_courier_closed', t
    );
  END LOOP;
END
$$;
