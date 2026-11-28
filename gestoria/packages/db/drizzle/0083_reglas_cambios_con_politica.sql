-- Las reglas de los cambios y devoluciones con la política de la tienda (lienzo de Pedidos, tableros
-- 10 y 11). Como en las migraciones de reglas anteriores, cada tabla nace cerrada a `gestoria_app`:
-- se concede solo lo que la aplicación usa y cada tienda ve solo lo suyo. Qué rol puede hacer qué lo
-- decide el servidor (`permisos.ts`): la política es de quien tiene «configuracion»; aprobar, de
-- quien atiende; recibir y revisar, de «entregas»; el dinero, de «pagos.confirmar».
--
-- 1. La política la cambia una persona, a su nombre. Sofi solo la lee: la cita, no la escribe.
-- 2. El caso lo abre Sofi (desde su conversación, «solicitado») o una persona. Sofi puede aprobar
--    sola solo lo que no es una excepción y solo si la tienda desmarcó la casilla de
--    Configuración › Sofi (`store_agent.handoff_returns`): el disparador lo mira en la base. Sofi
--    nunca recibe, revisa, cierra ni devuelve dinero, ni enlaza el pedido del cambio (lo crea una
--    persona al aprobar o gestorIA, con el dueño de la base, si aprobó Sofi).
-- 3. Lo que vuelve lo revisa una persona, una vez por línea y solo después de que llegó, a su nombre.
-- 4. Lo que vuelve con falla entra como devolución y sale en el mismo paso como «dañado» o «garantía
--    con el proveedor»: también para una variante que ya no se vende.
-- 5. Sofi escribe en la historia de un pedido entregado solo si ella abrió su caso.
GRANT SELECT, INSERT ON TABLE store_return_policy TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (rubro, exchanges, refunds, exchange_days, refund_days, fault_days, unused, with_tag, with_box, not_exchanged, on_sale, money, offer_first, credit_months, return_shipping, free_exchanges, by_courier, at_store, by_agency, refund_when, no_stock, updated_by, updated_at) ON TABLE store_return_policy TO gestoria_app;--> statement-breakpoint
ALTER TABLE store_return_policy ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_return_policy_read ON store_return_policy FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY store_return_policy_create ON store_return_policy FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id() AND NOT app_is_agent());--> statement-breakpoint
CREATE POLICY store_return_policy_change ON store_return_policy FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent())
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id());--> statement-breakpoint

GRANT UPDATE (handoff_returns) ON TABLE store_agent TO gestoria_app;--> statement-breakpoint

GRANT SELECT, INSERT ON TABLE return_case TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (exchange_order_id, kind, motive, said, not_changeable, returns, takes, way, agency, agency_city, tracking, pickup_on, courier_id, slot_start, slot_end, wants, insists, state, terms, decided_by, decided_at, exception, decision_note, received_by, received_at, received_note, reviewed_by, reviewed_at, refund_attempt, refund_attempt_at, refund_attempt_note, closed_by, closed_at, asked_message_ids, updated_at) ON TABLE return_case TO gestoria_app;--> statement-breakpoint
ALTER TABLE return_case ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY return_case_read ON return_case FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY return_case_create ON return_case FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id() AND created_at = now());--> statement-breakpoint
CREATE POLICY return_case_change ON return_case FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id()) WITH CHECK (store_id = app_store_id());--> statement-breakpoint
-- Quién y cuándo de cada paso: a nombre de quien lo da, con la hora de la base.
CREATE FUNCTION return_case_steps() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  was return_case;
BEGIN
  -- Lo que hace el sistema por su cuenta (con el dueño de la base) no pasa por aquí.
  IF current_user <> 'gestoria_app' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    was := NULL;
  ELSE
    was := OLD;
  END IF;
  IF NEW.decided_at IS DISTINCT FROM was.decided_at
    AND (NEW.decided_by IS DISTINCT FROM app_user_id() OR NEW.decided_at <> now()) THEN
    RAISE EXCEPTION 'la decisión va a nombre de quien decide' USING ERRCODE = '42501';
  END IF;
  IF NEW.received_at IS DISTINCT FROM was.received_at
    AND (NEW.received_by IS DISTINCT FROM app_user_id() OR NEW.received_at <> now()) THEN
    RAISE EXCEPTION 'lo recibido va a nombre de quien lo recibe' USING ERRCODE = '42501';
  END IF;
  IF NEW.reviewed_at IS DISTINCT FROM was.reviewed_at
    AND (NEW.reviewed_by IS DISTINCT FROM app_user_id() OR NEW.reviewed_at <> now()) THEN
    RAISE EXCEPTION 'la revisión va a nombre de quien revisa' USING ERRCODE = '42501';
  END IF;
  IF NEW.closed_at IS DISTINCT FROM was.closed_at
    AND (NEW.closed_by IS DISTINCT FROM app_user_id() OR NEW.closed_at <> now()) THEN
    RAISE EXCEPTION 'el cierre va a nombre de quien cierra' USING ERRCODE = '42501';
  END IF;
  -- Lo que ya se decidió, se recibió, se revisó o se cerró no se reescribe.
  IF TG_OP = 'UPDATE' AND (
    (was.decided_at IS NOT NULL AND NEW.decided_at IS DISTINCT FROM was.decided_at)
    OR (was.received_at IS NOT NULL AND NEW.received_at IS DISTINCT FROM was.received_at)
    OR (was.reviewed_at IS NOT NULL AND NEW.reviewed_at IS DISTINCT FROM was.reviewed_at)
    OR (was.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM was.closed_at)
    OR (was.exchange_order_id IS NOT NULL
      AND NEW.exchange_order_id IS DISTINCT FROM was.exchange_order_id)) THEN
    RAISE EXCEPTION 'un paso dado no se reescribe' USING ERRCODE = '42501';
  END IF;
  -- Sofi (ADR 0234 y decisión 17 del lienzo de Pedidos): abre el caso desde su conversación y lo
  -- completa mientras está solicitado (también el día que propone); lo aprueba sola solo sin
  -- excepción y con la casilla de Configuración › Sofi desmarcada; suma al tema los mensajes de la
  -- clienta. Nunca recibe, revisa, cierra, devuelve dinero, asigna el repartidor ni enlaza el pedido
  -- del cambio.
  IF app_is_agent() THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.state <> 'solicitado' OR NEW.conversation_id IS NULL
        OR NEW.exchange_order_id IS NOT NULL OR NEW.decided_at IS NOT NULL
        OR NEW.received_at IS NOT NULL OR NEW.reviewed_at IS NOT NULL OR NEW.closed_at IS NOT NULL
        OR NEW.refund_attempt IS NOT NULL OR NEW.exception OR NEW.decision_note IS NOT NULL
        OR NEW.courier_id IS NOT NULL OR NEW.slot_start IS NOT NULL OR NEW.slot_end IS NOT NULL THEN
        RAISE EXCEPTION 'el agente solo abre un caso desde su conversación' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.exchange_order_id IS DISTINCT FROM was.exchange_order_id
      OR NEW.received_at IS DISTINCT FROM was.received_at
      OR NEW.reviewed_at IS DISTINCT FROM was.reviewed_at
      OR NEW.closed_at IS DISTINCT FROM was.closed_at
      OR NEW.refund_attempt IS DISTINCT FROM was.refund_attempt
      OR NEW.exception IS DISTINCT FROM was.exception
      OR NEW.decision_note IS DISTINCT FROM was.decision_note
      OR NEW.courier_id IS DISTINCT FROM was.courier_id
      OR NEW.slot_start IS DISTINCT FROM was.slot_start
      OR NEW.slot_end IS DISTINCT FROM was.slot_end THEN
      RAISE EXCEPTION 'el agente no recibe, revisa, cierra ni devuelve' USING ERRCODE = '42501';
    END IF;
    IF was.state <> 'solicitado' AND (
      NEW.state IS DISTINCT FROM was.state OR NEW.returns IS DISTINCT FROM was.returns
      OR NEW.takes IS DISTINCT FROM was.takes OR NEW.way IS DISTINCT FROM was.way
      OR NEW.wants IS DISTINCT FROM was.wants OR NEW.terms IS DISTINCT FROM was.terms
      OR NEW.motive IS DISTINCT FROM was.motive OR NEW.pickup_on IS DISTINCT FROM was.pickup_on) THEN
      RAISE EXCEPTION 'el agente no cambia un caso ya decidido' USING ERRCODE = '42501';
    END IF;
    IF was.state = 'solicitado' AND NEW.state <> 'solicitado' AND (
      NEW.state <> 'aprobado'
      OR NOT EXISTS (
        SELECT 1 FROM store_agent a WHERE a.store_id = NEW.store_id AND NOT a.handoff_returns)) THEN
      RAISE EXCEPTION 'el agente aprueba solo con la casilla desmarcada' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION return_case_steps() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER return_case_steps BEFORE INSERT OR UPDATE ON return_case
  FOR EACH ROW EXECUTE FUNCTION return_case_steps();--> statement-breakpoint

GRANT SELECT, INSERT ON TABLE return_case_photo TO gestoria_app;--> statement-breakpoint
ALTER TABLE return_case_photo ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY return_case_photo_read ON return_case_photo FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY return_case_photo_create ON return_case_photo FOR INSERT TO gestoria_app
  WITH CHECK (store_id = app_store_id() AND created_by = app_user_id() AND created_at = now());--> statement-breakpoint
-- La foto del recojo la toma quien recoge, nunca Sofi.
CREATE POLICY return_case_photo_agent ON return_case_photo AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT app_is_agent() OR kind = 'falla');--> statement-breakpoint

GRANT SELECT, INSERT ON TABLE conversation_topic TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (asked_message_ids, closed_by, closed_at) ON TABLE conversation_topic TO gestoria_app;--> statement-breakpoint
ALTER TABLE conversation_topic ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY conversation_topic_read ON conversation_topic FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE POLICY conversation_topic_create ON conversation_topic FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND closed_at IS NULL
  );--> statement-breakpoint
CREATE POLICY conversation_topic_change ON conversation_topic FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND closed_at IS NULL)
  WITH CHECK (
    store_id = app_store_id()
    AND (closed_at IS NULL OR (closed_by = app_user_id() AND closed_at = now()))
  );--> statement-breakpoint
-- El tema lo cierra una persona: Sofi solo suma los mensajes que preguntan por él.
CREATE POLICY conversation_topic_agent ON conversation_topic AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (true) WITH CHECK (NOT app_is_agent() OR closed_at IS NULL);--> statement-breakpoint

-- La revisión de cada línea que volvió: una vez, después de que llegó, a nombre de quien revisa.
GRANT UPDATE (outcome, outcome_note, reviewed_by, reviewed_at) ON TABLE sale_order_return TO gestoria_app;--> statement-breakpoint
CREATE POLICY sale_order_return_review ON sale_order_return FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND returned_at IS NOT NULL AND reviewed_at IS NULL)
  WITH CHECK (
    store_id = app_store_id() AND reviewed_by = app_user_id() AND reviewed_at = now()
  );--> statement-breakpoint
-- Las reglas de UPDATE se suman entre sí: el disparador cuida que cuándo volvió se marque una sola
-- vez y que la revisión también, a nombre de quien revisa.
CREATE FUNCTION sale_order_return_once() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF current_user <> 'gestoria_app' THEN
    RETURN NEW;
  END IF;
  IF OLD.returned_at IS NOT NULL AND NEW.returned_at IS DISTINCT FROM OLD.returned_at THEN
    RAISE EXCEPTION 'cuándo volvió se marca una sola vez' USING ERRCODE = '42501';
  END IF;
  IF NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at THEN
    IF OLD.reviewed_at IS NOT NULL OR NEW.reviewed_by IS DISTINCT FROM app_user_id()
      OR NEW.reviewed_at <> now() THEN
      RAISE EXCEPTION 'la revisión va una vez, a nombre de quien revisa' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.outcome IS DISTINCT FROM OLD.outcome OR NEW.outcome_note IS DISTINCT FROM OLD.outcome_note
    OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by THEN
    RAISE EXCEPTION 'la revisión no se reescribe' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION sale_order_return_once() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER sale_order_return_once BEFORE UPDATE ON sale_order_return
  FOR EACH ROW EXECUTE FUNCTION sale_order_return_once();--> statement-breakpoint

-- Sofi escribe en la historia de un pedido suyo o de un entregado cuyo caso abrió ella.
DROP POLICY order_event_agent ON order_event;--> statement-breakpoint
CREATE POLICY order_event_agent ON order_event AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent()
    OR EXISTS (SELECT 1 FROM sale_order o WHERE o.id = order_id AND o.created_by = app_user_id())
    OR EXISTS (
      SELECT 1 FROM return_case c
      WHERE c.order_id = order_event.order_id AND c.created_by = app_user_id()
    )
  );--> statement-breakpoint

-- Lo que vuelve con falla sale en el mismo paso como dañado o garantía, aunque la variante ya no se
-- venda.
CREATE OR REPLACE FUNCTION stock_movement_apply() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  next_stock integer;
  gone timestamptz;
BEGIN
  SELECT removed_at INTO gone FROM product_variant
    WHERE id = NEW.variant_id AND store_id = NEW.store_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'la variante no es de esta tienda' USING ERRCODE = '23503';
  END IF;
  -- Una variante quitada ya no recibe ni vende; solo vuelve lo de una venta anulada o devuelta (y lo
  -- devuelto con falla sale como dañado o garantía).
  IF gone IS NOT NULL AND NEW.kind NOT IN ('anulacion', 'devolucion', 'danado', 'garantia') THEN
    RAISE EXCEPTION 'la variante ya no se vende' USING ERRCODE = '23514',
      CONSTRAINT = 'stock_movement_removed_check';
  END IF;
  UPDATE product_variant SET stock = stock + NEW.quantity, updated_at = now()
    WHERE id = NEW.variant_id AND store_id = NEW.store_id
    RETURNING stock INTO next_stock;
  NEW.balance := next_stock;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stock_movement_apply() FROM PUBLIC;
