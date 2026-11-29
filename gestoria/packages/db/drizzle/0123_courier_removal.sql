-- Quitar a un repartidor le quita a la tienda todo lo suyo, al instante: ve la cuenta y el perfil
-- (con la foto) solo de quien reparte hoy para ella, del equipo o de fuera enlazado y activo.
-- Haber repartido antes ya no alcanza (`0111` solo pedía que existiera su fila). Lo que cada
-- persona, el equipo y «Mi QR» ven sale de sus otras reglas.
DROP POLICY courier_profile_read ON courier_profile;--> statement-breakpoint
CREATE POLICY courier_profile_read ON courier_profile FOR SELECT TO gestoria_app
  USING (
    user_id = app_user_id()
    OR EXISTS (
      SELECT 1 FROM store_courier c
      WHERE c.store_id = app_store_id() AND c.user_id = courier_profile.user_id
        AND (
          (c.is_active AND c.linked_at IS NOT NULL)
          OR EXISTS (
            SELECT 1 FROM store_member m WHERE m.store_id = c.store_id AND m.user_id = c.user_id
          )
        )
    )
  );--> statement-breakpoint
-- La cuenta de quien es del equipo ya la da `account_copy_read`.
DROP POLICY account_copy_courier ON account_copy;--> statement-breakpoint
CREATE POLICY account_copy_courier ON account_copy FOR SELECT TO gestoria_app
  USING (
    EXISTS (
      SELECT 1 FROM store_courier c
      WHERE c.store_id = app_store_id() AND c.user_id = account_copy.user_id
        AND c.is_active AND c.linked_at IS NOT NULL
    )
  );--> statement-breakpoint

-- Salir del equipo deja inactivo su repartidor (`removeMemberIn`). Si la persona vuelve al equipo,
-- vuelve el mismo, como del equipo: sin el enlace de cuando era de fuera. Lo hace la base porque la
-- aplicación solo reactiva una cuenta con su código (`store_courier_link_guard`).
CREATE FUNCTION store_courier_rejoin() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE store_courier SET is_active = true, linked_at = NULL
    WHERE store_id = NEW.store_id AND user_id = NEW.user_id AND NOT is_active;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION store_courier_rejoin() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER store_member_courier_rejoin AFTER INSERT ON store_member
  FOR EACH ROW EXECUTE FUNCTION store_courier_rejoin();
