-- Las reglas del punto de despacho: columnas nuevas de `store`, que ya tiene sus reglas por tienda.
-- Solo se concede cambiarlas; las cambia quien tiene `configuracion` (lo decide el servidor). Sofi y
-- Argos no tocan la tienda (`store_no_agent_change`).
GRANT UPDATE (ship_from_lat, ship_from_lng) ON TABLE store TO gestoria_app;
