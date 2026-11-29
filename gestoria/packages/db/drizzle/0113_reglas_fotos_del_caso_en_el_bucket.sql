-- Las reglas de las fotos del caso en el bucket de las clientas (ADR 0246), de lo que trae 0109.
-- Nada se abre: la tabla sigue con SELECT e INSERT para `gestoria_app` y cada tienda ve solo lo suyo.
--
-- 1. La aplicación guarda la clave, nunca los bytes, y la clave es de esa tienda y de ese caso:
--    `stores/<tienda>/(customers|orders|tests)/<carpeta>/returns/<caso>/photos/<foto>`. Una foto no
--    puede apuntar a un archivo de otra tienda ni de otro caso.
-- 2. Lo que hay que borrar del almacenamiento lo anota la base (`media_trash`, como la captura de un
--    pago): la foto de un caso borrado, también en cascada al borrar el pedido, la conversación o la
--    tienda. Borrar a una clienta es borrar su carpeta (`customers/<ficha>/`), que ya incluye esto.
CREATE POLICY return_case_photo_key ON return_case_photo AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    photo_key ~ (
      '^stores/' || app_store_id()::text || '/(customers|orders|tests)/[0-9a-f-]{36}/returns/'
      || case_id::text || '/photos/[0-9a-f-]{36}$'
    )
  );--> statement-breakpoint
CREATE TRIGGER return_case_photo_trash AFTER DELETE ON return_case_photo
  FOR EACH ROW EXECUTE FUNCTION note_file_trash('photo_key');
