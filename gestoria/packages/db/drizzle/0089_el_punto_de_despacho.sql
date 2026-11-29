-- El punto de despacho de la tienda (lienzo «Entregas con un mapa real», decisión 4): latitud y
-- longitud, las dos o ninguna. Las tiendas de antes quedan sin punto: la pantalla las muestra en la
-- plaza de su distrito (`ship_from`), «por confirmar», hasta que la tienda lo ponga.
ALTER TABLE "store" ADD COLUMN "ship_from_lat" numeric(8, 6);--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "ship_from_lng" numeric(9, 6);--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_ship_from_point_check" CHECK (("store"."ship_from_lat" is null) = ("store"."ship_from_lng" is null) and ("store"."ship_from_lat" is null or ("store"."ship_from_lat" between -90 and 90 and "store"."ship_from_lng" between -180 and 180)));
