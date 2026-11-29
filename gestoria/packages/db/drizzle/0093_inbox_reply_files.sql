-- Solo se revela si el canal y la cuenta todavía pertenecen a la tienda de la sesión.
CREATE FUNCTION public.inbox_destination(active_channel text, active_account text) RETURNS boolean
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM public.store_member WHERE store_id = public.app_store_id()
      AND user_id = public.app_user_id() AND role IN ('owner','admin','sales'))
    AND (EXISTS (SELECT 1 FROM public.store_whatsapp WHERE active_channel='whatsapp'
      AND store_id=public.app_store_id() AND phone_number_id=active_account)
    OR EXISTS (SELECT 1 FROM public.social_connection WHERE channel=active_channel
      AND store_id=public.app_store_id() AND account_id=active_account))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_destination(text,text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_destination(text,text) TO gestoria_app;--> statement-breakpoint
GRANT INSERT ON public.message_attachment TO gestoria_app;--> statement-breakpoint
CREATE POLICY message_attachment_reply ON public.message_attachment FOR INSERT TO gestoria_app
WITH CHECK (store_id=public.app_store_id() AND NOT public.app_is_agent()
  AND object_key ~ ('^stores/' || store_id || '/(conversations|customers)/[0-9a-f-]{36}/messages/' || message_id || '/[0-9a-f-]{36}$')
  AND EXISTS (SELECT 1 FROM public.conversation_message m WHERE m.id=message_id AND m.store_id=public.app_store_id()
    AND m.author='person' AND m.actor_user_id=public.app_user_id() AND m.delivery='unsent')
  AND EXISTS (SELECT 1 FROM public.store_member WHERE store_id=public.app_store_id()
    AND user_id=public.app_user_id() AND role IN ('owner','admin','sales')));
--> statement-breakpoint
GRANT DELETE ON public.store_meta_app TO gestoria_app;
--> statement-breakpoint
CREATE INDEX inbox_inbound_review_idx ON conversation_message(created_at)
WHERE detail ? 'inboundReview' AND author='customer';
