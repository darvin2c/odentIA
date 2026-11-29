-- Las reglas del pedido por dentro (lienzo de Pedidos, tableros 5 y 14; ADR 0241). Como en las
-- migraciones de reglas anteriores, se concede solo lo que la aplicación usa; qué rol puede hacer qué
-- lo decide el servidor (`permisos.ts`): empacar es de quien tiene «entregas», confirmar un pago de
-- quien tiene «pagos.confirmar».
--
-- 1. «Se lo di a…» y su «Deshacer» los anota una persona. Lo que gestorIA hace sola (pasar a
--    «Preparando», asignar al repartidor de siempre, anular lo que venció sin pago) y lo que Sofi
--    escribe sola (el recordatorio del link, el cobro de lo que falta) lo escribe el sistema, con el
--    dueño de la base y su clave en la historia (`auto_key`): una vez por pedido. Nadie del equipo ni
--    Sofi escribe esa clave, así nadie puede adelantarse a la vuelta ni frenarla.
-- 2. Lo separado nace con el pedido. Sofi separa al anotar, como mucho 24 horas (la base le da una
--    hora de holgura con su reloj), nunca lo alarga y no empaca: el disparador de `0027` suma esas
--    columnas a lo que el agente no cambia.
-- 3. El link guarda por cuánto es (`link_cents`).
-- 4. «¿Cuánto llegó?»: al confirmar una captura se confirma lo que llegó, que puede ser menos que
--    lo anotado y nunca más, y lo anotado queda guardado (`noted_cents`); «Deshacer» lo devuelve tal
--    cual. El monto no cambia en ningún otro paso (`order_payment_step`), salvo «Corregir lo
--    anotado» de una captura por confirmar (`0082_reglas_la_captura_revisada.sql`), que sigue igual.
--    Sofi sigue sin revisar pagos (`0007_reglas_sofi.sql`).
GRANT UPDATE (held_until, packed_at, packed_by, link_cents) ON TABLE sale_order TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (amount_cents, noted_cents) ON TABLE order_payment TO gestoria_app;--> statement-breakpoint

CREATE POLICY order_event_auto_key ON order_event AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (auto_key IS NULL);--> statement-breakpoint

CREATE POLICY sale_order_agent_hold ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent() OR (
      packed_at IS NULL AND packed_by IS NULL
      -- Una hora de holgura: la hora de la API y la de la base no son la misma al milisegundo.
      AND (held_until IS NULL OR held_until <= now() + interval '25 hours')
    )
  );--> statement-breakpoint

CREATE OR REPLACE FUNCTION sale_order_agent_dispatch() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF app_is_agent() AND (
    NEW.courier_id IS DISTINCT FROM OLD.courier_id OR NEW.agency IS DISTINCT FROM OLD.agency
    OR NEW.slot_start IS DISTINCT FROM OLD.slot_start OR NEW.slot_end IS DISTINCT FROM OLD.slot_end
  ) THEN
    RAISE EXCEPTION 'el agente no asigna repartidor, franja ni agencia' USING ERRCODE = '42501';
  END IF;
  IF app_is_agent() AND (
    NEW.held_until IS DISTINCT FROM OLD.held_until OR NEW.packed_at IS DISTINCT FROM OLD.packed_at
    OR NEW.packed_by IS DISTINCT FROM OLD.packed_by
  ) THEN
    RAISE EXCEPTION 'el agente no separa ni empaca' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION order_payment_step() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Lo que llegó de una captura: al confirmarla, entre 1 y lo anotado; si es menos, lo anotado queda
  -- en `noted_cents`. Al deshacerla vuelve lo anotado. Revisar y deshacer no cambian el número de
  -- operación: el monto y la operación se corrigen aparte, mientras espera (`0082`).
  IF OLD.status = 'por_confirmar' AND NEW.status = 'confirmado'
    AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    IF NEW.amount_cents = OLD.amount_cents AND NEW.noted_cents IS NULL THEN
      RETURN NEW;
    END IF;
    IF OLD.kind = 'comprobante' AND NEW.amount_cents BETWEEN 1 AND OLD.amount_cents - 1
      AND NEW.noted_cents = OLD.amount_cents THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status = 'por_confirmar' AND NEW.status = 'no_coincide'
    AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    IF NEW.amount_cents = OLD.amount_cents AND NEW.noted_cents IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status = 'confirmado' AND OLD.kind = 'comprobante' AND NEW.status = 'por_confirmar'
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL
    AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    IF NEW.amount_cents = coalesce(OLD.noted_cents, OLD.amount_cents) AND NEW.noted_cents IS NULL THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status = 'por_confirmar' AND NEW.status = 'por_confirmar' AND OLD.kind = 'comprobante'
    AND NEW.kind = 'comprobante' AND NEW.amount_cents > 0 AND NEW.noted_cents IS NULL
    AND NEW.note IS NOT DISTINCT FROM OLD.note
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL THEN
    -- Corregir lo anotado: solo el monto y el número de operación de una captura por confirmar.
    RETURN NEW;
  END IF;
  -- La mudanza al bucket de las clientas (ADR 0246, `0088_reglas_archivos_en_dos_buckets.sql`): los
  -- bytes pasan a su clave, con la misma huella, y nada más cambia. La aplicación no puede (no tiene
  -- permiso sobre esas columnas).
  IF OLD.photo IS NOT NULL AND NEW.photo IS NULL AND OLD.photo_key IS NULL
    AND NEW.photo_key IS NOT NULL AND NEW.photo_sha256 = OLD.photo_sha256
    AND to_jsonb(NEW) - 'photo' - 'photo_key' = to_jsonb(OLD) - 'photo' - 'photo_key' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'un pago solo da los pasos de su revisión' USING ERRCODE = '23514',
    CONSTRAINT = 'order_payment_step_check';
END
$$;
