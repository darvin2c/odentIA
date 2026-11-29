-- Las horas que cada tienda separa un pedido por pagar (Datos de la tienda): 24 de entrada, de 1
-- a 72. La cambia quien tiene `settings` (lo decide el servidor) en su tienda; Sofi y Argos no
-- (`store_no_agent_change`, 0023). Cada pedido guarda su hora: cambiarlas no mueve los de antes.
ALTER TABLE "store" ADD COLUMN "hold_hours" smallint DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_hold_hours_check" CHECK ("store"."hold_hours" between 1 and 72);--> statement-breakpoint
GRANT UPDATE (hold_hours) ON TABLE store TO gestoria_app;--> statement-breakpoint

-- Las horas de la tienda en la que se está, para la regla de lo que separa Sofi.
CREATE FUNCTION store_hold_hours(p_store uuid) RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.hold_hours::integer FROM store s WHERE s.id = p_store AND p_store = app_store_id()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION store_hold_hours(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_hold_hours(uuid) TO gestoria_app;--> statement-breakpoint

-- Sofi separa al anotar, como mucho las horas de su tienda (antes, 24 fijas; `0099`). La hora de
-- holgura sigue: la hora de la API y la de la base no son la misma al milisegundo.
DROP POLICY sale_order_agent_hold ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_agent_hold ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent() OR (
      packed_at IS NULL AND packed_by IS NULL
      AND (held_until IS NULL
        OR held_until <= now() + make_interval(hours => store_hold_hours(store_id) + 1))
    )
  );
