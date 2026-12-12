-- Cada chat con su clienta (omnicanal, como el contacto de las clínicas): desde ahora la ficha nace
-- con el primer mensaje (`chat-customer.ts`). Los chats de antes que no tienen ficha por un pedido
-- ni comprobada por el equipo reciben la suya, con el nombre que dio el canal. Nunca se une por
-- teléfono ni por nombre: de WhatsApp se anota su número, que solo sugiere «¿Es la misma clienta?».
DO $$
DECLARE
  chat record;
  born uuid;
BEGIN
  FOR chat IN
    SELECT c.id, c.store_id, c.channel, c.customer_name, c.external_thread_id
    FROM public.conversation c
    WHERE c.channel IN ('whatsapp', 'instagram', 'messenger')
      AND NOT EXISTS (SELECT 1 FROM public.conversation_customer_link l
        WHERE l.store_id = c.store_id AND l.conversation_id = c.id)
      AND NOT EXISTS (SELECT 1 FROM public.sale_order o
        WHERE o.store_id = c.store_id AND o.conversation_id = c.id AND o.customer_id IS NOT NULL)
  LOOP
    INSERT INTO public.customer (store_id, name, phone, created_by)
    VALUES (
      chat.store_id,
      coalesce(nullif(left(btrim(chat.customer_name), 120), ''),
        'Cliente sin nombre de ' || CASE chat.channel WHEN 'whatsapp' THEN 'WhatsApp'
          WHEN 'instagram' THEN 'Instagram' ELSE 'Messenger' END),
      CASE WHEN chat.channel = 'whatsapp' AND chat.external_thread_id ~ '^(wa:)?[1-9][0-9]{6,14}$'
        THEN '+' || regexp_replace(chat.external_thread_id, '^wa:', '') END,
      'canal')
    RETURNING id INTO born;
    -- Un mensaje que llega durante el despliegue ya le dio su ficha: esta no queda vinculada.
    INSERT INTO public.conversation_customer_link (store_id, conversation_id, customer_id, verified_by)
    VALUES (chat.store_id, chat.id, born, 'channel:' || chat.channel)
    ON CONFLICT (conversation_id) DO NOTHING;
    IF NOT FOUND THEN
      DELETE FROM public.customer WHERE id = born;
    END IF;
  END LOOP;
END $$;
