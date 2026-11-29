-- «Recoger» le cuenta a la clienta que ya recogimos lo suyo (ADR 0247). Ese aviso va en la historia
-- del pedido ENTREGADO del cambio o la devolución, que el repartidor no ve (su pedido es el del
-- viaje). La operación lo omitía en silencio porque no lo podía leer.
--
-- El menor permiso: no se abre `sale_order` (tendría su dirección, su teléfono y su cobro). Una sola
-- función, del sistema, le da las seis cosas que el aviso necesita del pedido original y solo si el
-- caso es el de un pedido que él mismo ve (asignado a él, de verdad y en su ventana). Escribir el
-- aviso en la historia ya lo permite `0113` (`return_case` y `notice`, de ese pedido).
CREATE FUNCTION courier_case_original(p_case uuid)
  RETURNS TABLE (
    id uuid, store_id uuid, number integer, code text, total_cents integer, state text, test boolean,
    customer_name text
  )
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT o.id, o.store_id, o.number, o.code, o.total_cents, o.state, o.test, o.customer_name
  FROM return_case c
  JOIN sale_order o ON o.id = c.order_id AND o.store_id = c.store_id
  JOIN sale_order x ON x.id = c.exchange_order_id AND x.store_id = c.store_id
  WHERE c.id = p_case
    AND app_courier_ok()
    AND c.store_id = app_store_id()
    AND x.courier_id = app_courier_id() AND NOT x.test
    AND courier_window(x.store_id, x.deliver_on, x.state, x.updated_at)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION courier_case_original(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION courier_case_original(uuid) TO gestoria_app;
