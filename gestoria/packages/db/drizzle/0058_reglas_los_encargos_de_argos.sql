-- Las reglas de los encargos de Argos (ADR 0240), sobre `0055_reglas_argos_hace_el_marketing.sql`.
-- Lo nuevo de `0057` lo escribe Argos, con el rol de la aplicación.
GRANT UPDATE (waits_for, end_reason) ON TABLE argos_brief TO gestoria_app;--> statement-breakpoint

-- Una persona solo decide: da el sí o quita a la clienta, a su nombre (`argos_brief_change`). La
-- regla de la fila no ve lo de antes, así que una persona podía cambiar de paso el motivo, la oferta,
-- el plazo o el costo. Este disparador lo frena: si quien escribe no es Argos, solo cambian el
-- estado, quién lo decidió, cuándo y la hora del cambio; lo demás queda igual o es un error. El dueño
-- de la base (sin `app.user_id`) no pasa por aquí.
CREATE FUNCTION argos_brief_person_change() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  decided text[] := ARRAY['state', 'decided_by', 'decided_at', 'updated_at'];
BEGIN
  IF app_user_id() IS NOT NULL AND app_user_id() <> 'agente:argos'
    AND (to_jsonb(NEW) - decided) IS DISTINCT FROM (to_jsonb(OLD) - decided) THEN
    RAISE EXCEPTION 'una persona solo decide el encargo: el sí o quitarlo' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION argos_brief_person_change() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER argos_brief_person_change BEFORE UPDATE ON argos_brief
  FOR EACH ROW EXECUTE FUNCTION argos_brief_person_change();
