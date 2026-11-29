ALTER TABLE "store_event" DROP CONSTRAINT "store_event_action_check";--> statement-breakpoint
ALTER TABLE "store_event" ADD CONSTRAINT "store_event_action_check" CHECK (action IN ('store.created','invitation.created','invitation.canceled','invitation.accepted','invitation.sent','team.role','team.removed','account.closed','settings.payment','settings.delivery','catalog.product','catalog.sheet','settings.sofi','support.requested','support.accepted','support.rejected','support.removed','support.entered','support.left','settings.store','settings.brand','catalog.template','catalog.bulk_load','courier.added','courier.changed','courier.removed','settings.whatsapp','conversation.customer_linked','conversation.customer_unlinked'));--> statement-breakpoint
GRANT DELETE ON public.conversation_customer_link TO gestoria_app;--> statement-breakpoint
CREATE POLICY conversation_customer_link_remove ON public.conversation_customer_link FOR DELETE TO gestoria_app
  USING (store_id = app_store_id() AND NOT app_is_agent() AND EXISTS (
    SELECT 1 FROM public.store_member WHERE store_id = app_store_id() AND user_id = app_user_id()
    AND role IN ('owner','admin','sales')
  ));
