-- Ventas solo consulta si su tienda configuró algún canal.
CREATE FUNCTION public.inbox_has_connection() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.store_member
    WHERE store_id = public.app_store_id() AND user_id = public.app_user_id()
    AND role IN ('owner','admin','sales'))
    AND (EXISTS (SELECT 1 FROM public.store_whatsapp WHERE store_id = public.app_store_id())
      OR EXISTS (SELECT 1 FROM public.social_connection WHERE store_id = public.app_store_id()))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_has_connection() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_has_connection() TO gestoria_app;
