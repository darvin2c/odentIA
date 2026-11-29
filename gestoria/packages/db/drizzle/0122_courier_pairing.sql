-- Agregar repartidor es presencial: él muestra «Mi QR» en su app y la tienda lo escanea o escribe
-- el código. Reemplaza la invitación por link. `courier_invitation` se queda una entrega más (la API
-- de antes todavía la lee mientras se despliega), pero ya no crea ni enlaza nada.
--
-- 1. `courier_pairing`: el código vigente de cada persona (uno a la vez; solo su huella), que vence
--    en minutos y sirve una vez.
-- 2. `courier_pairing_attempt`: cada intento de una tienda, también el rechazado, para el tope.
CREATE TABLE "courier_pairing" (
	"user_id" text PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by" text,
	"used_store_id" uuid,
	"used_courier_id" uuid,
	CONSTRAINT "courier_pairing_check" CHECK ("courier_pairing"."code_hash" ~ '^[0-9a-f]{64}$' and "courier_pairing"."expires_at" > "courier_pairing"."created_at" and (("courier_pairing"."used_at" is null) = ("courier_pairing"."used_by" is null)) and (("courier_pairing"."used_at" is null) = ("courier_pairing"."used_store_id" is null)) and (("courier_pairing"."used_at" is null) = ("courier_pairing"."used_courier_id" is null)))
);
--> statement-breakpoint
CREATE TABLE "courier_pairing_attempt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "courier_pairing" ADD CONSTRAINT "courier_pairing_user_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."account_copy"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courier_pairing_attempt" ADD CONSTRAINT "courier_pairing_attempt_store_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "courier_pairing_code_uidx" ON "courier_pairing" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "courier_pairing_attempt_user_idx" ON "courier_pairing_attempt" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "courier_pairing_attempt_store_idx" ON "courier_pairing_attempt" USING btree ("store_id","created_at");--> statement-breakpoint
ALTER TABLE "push_notice" DROP CONSTRAINT "push_notice_kind_check";--> statement-breakpoint
ALTER TABLE "push_notice" ADD CONSTRAINT "push_notice_kind_check" CHECK ("push_notice"."kind" in ('assigned', 'changed', 'removed', 'joined', 'added'));--> statement-breakpoint

-- La huella del código que la tienda escaneó o escribió (la fija el servidor).
CREATE FUNCTION app_pairing_code() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.pairing_code', true), '')
$$;--> statement-breakpoint
-- Con ese código se ve a esa persona: mientras sirve, o en la misma transacción que lo usa.
CREATE FUNCTION courier_pairing_shows(p_user text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM courier_pairing p
    WHERE p.user_id = p_user AND p.code_hash = app_pairing_code()
      AND ((p.used_at IS NULL AND p.expires_at > now()) OR p.used_at = now())
  )
$$;--> statement-breakpoint
-- El código usado en ESTA transacción, por quien pide, en su tienda, para ese repartidor.
CREATE FUNCTION courier_pairing_links(p_courier uuid, p_user text) RETURNS boolean
  LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM courier_pairing p
    WHERE p.user_id = p_user AND p.code_hash = app_pairing_code() AND p.used_at = now()
      AND p.used_by = app_user_id() AND p.used_store_id = app_store_id()
      AND p.used_courier_id = p_courier
  )
$$;--> statement-breakpoint

GRANT SELECT, INSERT ON TABLE courier_pairing TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (code_hash, created_at, expires_at, used_at, used_by, used_store_id, used_courier_id) ON TABLE courier_pairing TO gestoria_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE courier_pairing_attempt TO gestoria_app;--> statement-breakpoint
ALTER TABLE courier_pairing ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE courier_pairing_attempt ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY courier_pairing_read ON courier_pairing FOR SELECT TO gestoria_app
  USING (user_id = app_user_id() OR code_hash = app_pairing_code());--> statement-breakpoint
-- El suyo: lo pide y lo renueva la persona, sin usar y por pocos minutos.
CREATE POLICY courier_pairing_create ON courier_pairing FOR INSERT TO gestoria_app
  WITH CHECK (
    user_id = app_user_id() AND NOT app_is_agent() AND used_at IS NULL
    AND expires_at <= now() + interval '10 minutes'
  );--> statement-breakpoint
CREATE POLICY courier_pairing_renew ON courier_pairing FOR UPDATE TO gestoria_app
  USING (user_id = app_user_id() AND NOT app_is_agent())
  WITH CHECK (
    user_id = app_user_id() AND used_at IS NULL AND expires_at <= now() + interval '10 minutes'
  );--> statement-breakpoint
-- Usarlo: quien trae el código, a su nombre y para su tienda, una vez y antes de que venza.
CREATE POLICY courier_pairing_use ON courier_pairing FOR UPDATE TO gestoria_app
  USING (
    code_hash = app_pairing_code() AND used_at IS NULL AND expires_at > now()
    AND app_store_id() IS NOT NULL AND NOT app_is_agent()
  )
  WITH CHECK (
    code_hash = app_pairing_code() AND used_at = now() AND used_by = app_user_id()
    AND used_store_id = app_store_id()
  );--> statement-breakpoint
CREATE POLICY courier_pairing_courier_closed ON courier_pairing AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
-- Los intentos: se cuentan los de la persona y los de la tienda; nadie los cambia ni los borra.
CREATE POLICY courier_pairing_attempt_read ON courier_pairing_attempt FOR SELECT TO gestoria_app
  USING (user_id = app_user_id() OR store_id = app_store_id());--> statement-breakpoint
CREATE POLICY courier_pairing_attempt_create ON courier_pairing_attempt FOR INSERT TO gestoria_app
  WITH CHECK (user_id = app_user_id() AND store_id = app_store_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY courier_pairing_attempt_courier_closed ON courier_pairing_attempt AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
-- Para decir quién es antes de agregarlo: su nombre y su foto, solo con su código.
CREATE POLICY account_copy_pairing ON account_copy FOR SELECT TO gestoria_app
  USING (courier_pairing_shows(user_id));--> statement-breakpoint
CREATE POLICY courier_profile_pairing ON courier_profile FOR SELECT TO gestoria_app
  USING (courier_pairing_shows(user_id));--> statement-breakpoint

-- La invitación por link ya no enlaza a nadie.
DROP POLICY store_courier_link ON store_courier;--> statement-breakpoint
DROP POLICY store_courier_mine ON store_courier;--> statement-breakpoint
CREATE POLICY store_courier_mine ON store_courier FOR SELECT TO gestoria_app
  USING (user_id = app_user_id());--> statement-breakpoint
DROP POLICY store_courier_read_store ON store;--> statement-breakpoint
CREATE POLICY store_courier_read_store ON store FOR SELECT TO gestoria_app
  USING (
    EXISTS (
      SELECT 1 FROM store_courier c
      WHERE c.store_id = store.id AND c.user_id = app_user_id() AND c.is_active
        AND c.linked_at IS NOT NULL
    )
  );--> statement-breakpoint
DROP POLICY store_event_courier_joined ON store_event;--> statement-breakpoint
DROP POLICY courier_invitation_accept ON courier_invitation;--> statement-breakpoint
DROP POLICY courier_invitation_create ON courier_invitation;--> statement-breakpoint
REVOKE INSERT ON TABLE courier_invitation FROM gestoria_app;--> statement-breakpoint
REVOKE UPDATE (shared_at, shared_by, accepted_at, accepted_by) ON TABLE courier_invitation FROM gestoria_app;--> statement-breakpoint
UPDATE courier_invitation SET revoked_at = now(), revoked_by = 'system'
  WHERE accepted_at IS NULL AND revoked_at IS NULL;--> statement-breakpoint

-- Quien es del equipo se anota como siempre. A alguien de fuera se le enlaza su cuenta (o vuelve
-- después de que lo sacaron) solo con el código que él mismo mostró; la hora la pone la base (el
-- dueño de la base sí puede: la demo).
CREATE OR REPLACE FUNCTION store_courier_link_guard() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user <> 'gestoria_app' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS NULL OR EXISTS (
      SELECT 1 FROM store_member m WHERE m.store_id = NEW.store_id AND m.user_id = NEW.user_id
    ) THEN
      NEW.linked_at := NULL;
    ELSIF courier_pairing_links(NEW.id, NEW.user_id) THEN
      NEW.linked_at := now();
    ELSE
      RAISE EXCEPTION 'El repartidor se enlaza a una cuenta solo con su código'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.user_id IS NOT NULL AND (OLD.user_id IS NULL OR OLD.user_id = NEW.user_id)
    AND courier_pairing_links(NEW.id, NEW.user_id) THEN
    NEW.linked_at := now();
    RETURN NEW;
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
    OR (NEW.user_id IS NOT NULL AND NEW.is_active AND NOT OLD.is_active) THEN
    RAISE EXCEPTION 'El repartidor se enlaza a una cuenta solo con su código'
      USING ERRCODE = '42501';
  END IF;
  NEW.linked_at := OLD.linked_at;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER store_courier_link_guard ON store_courier;--> statement-breakpoint
CREATE TRIGGER store_courier_link_guard BEFORE INSERT OR UPDATE ON store_courier
  FOR EACH ROW EXECUTE FUNCTION store_courier_link_guard();--> statement-breakpoint
DROP POLICY store_courier_create ON store_courier;--> statement-breakpoint
CREATE POLICY store_courier_create ON store_courier FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND NOT app_is_agent()
    AND (
      user_id IS NULL
      OR EXISTS (
        SELECT 1 FROM store_member m
        WHERE m.store_id = store_courier.store_id AND m.user_id = store_courier.user_id
      )
      OR courier_pairing_links(id, user_id)
    )
  );--> statement-breakpoint

-- «Te agregó <tienda>» al repartidor y «Kevin se unió» al equipo, en la misma transacción que lo
-- agrega con su código.
CREATE OR REPLACE FUNCTION push_notice_joined() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM courier_pairing p
    WHERE p.user_id = NEW.user_id AND p.used_courier_id = NEW.id AND p.used_at = now()
  ) THEN
    INSERT INTO push_notice (store_id, kind, courier_id)
    VALUES (NEW.store_id, 'added', NEW.id), (NEW.store_id, 'joined', NEW.id);
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
DROP TRIGGER store_courier_push_notice ON store_courier;--> statement-breakpoint
CREATE TRIGGER store_courier_push_notice AFTER INSERT OR UPDATE OF user_id, is_active, linked_at
  ON store_courier FOR EACH ROW EXECUTE FUNCTION push_notice_joined();--> statement-breakpoint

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
