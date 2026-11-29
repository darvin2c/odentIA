-- Las reglas de los avisos al repartidor y a la tienda por su unión (ADR 0247, segunda parte).
--
-- `push_notice` nace cerrada, con RLS activada y sin reglas (como toda tabla): la aplicación
-- (`gestoria_app`) no la lee ni la escribe, ni en el modo tienda ni en el del repartidor. La escriben los disparadores de `0105` (del sistema) y la lee y
-- cierra el sistema con el dueño de la base. Sin permiso de nada, ningún repartidor ni persona del
-- equipo puede leer los avisos de otro.
ALTER TABLE push_notice ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE push_notice FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON TABLE push_notice FROM gestoria_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION push_notice_order() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION push_notice_joined() FROM PUBLIC;--> statement-breakpoint

-- Y cerrada también en el modo repartidor, como lo pide el recorrido de las tablas con reglas: sin
-- permiso de nada y con una regla que nunca deja pasar, un repartidor no lee avisos de nadie.
CREATE POLICY push_notice_courier ON push_notice AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (false) WITH CHECK (false);
