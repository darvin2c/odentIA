# 0247. Historial de la clienta en la Bandeja de gestorIA

28 de noviembre de 2026 · Aceptada · Actualizada el 10 de diciembre de 2026: cada chat nace con su clienta

Una clienta puede escribir por varios canales y un mismo interlocutor puede comprar para otras personas. La tienda necesita continuidad sin compartir información con quien use un teléfono reciclado o un nombre parecido.

La conversación conserva la tienda, el canal, la cuenta receptora y el hilo del proveedor. El historial común requiere pedidos de una sola ficha o un vínculo que el equipo haya comprobado. Las fichas unidas por la tienda conservan su relación. Un chat antiguo sin cuenta receptora sigue disponible como historial. Para responder hace falta un destino comprobado.

El equipo puede tomar la atención de los chats vinculados. Sofi consulta el historial cuando lo necesita y recupera hasta tres fragmentos por turno. Copiar toda la conversación a cada consulta aumentaría el gasto y expondría detalles ajenos a la pregunta.

La app de Meta de gestorIA es independiente de las clínicas. Durante el piloto una tienda puede usar su propia app, con claves cifradas y una dirección de avisos firmados por tienda. Los adaptadores comunes conservan las reglas del proveedor.

Cada aviso conserva la fecha original. Solo se consideran los escritos desde la conexión vigente. Al enviar se revisan el destino, la ventana de atención y la plantilla. Si se pierde la confirmación de un envío, la vendedora ve la duda y puede revisar el canal.

## Actualización: cada chat nace con su clienta (10 de diciembre de 2026)

Como el contacto de las clínicas (`ingestInbound`), el primer mensaje de una cuenta de un canal crea la ficha de la clienta y la vincula a su chat (`chat-customer.ts`, migración `0160`). La misma cuenta del canal vuelve siempre al mismo chat y, por él, a la misma ficha: eso es identidad, no una coincidencia. Así, desde el chat se ve todo su contexto aunque todavía no haya comprado («Sin compras»). Otro canal de la misma persona sigue sin unirse solo: lo sugiere «¿Es la misma clienta?» y lo decide el equipo; el teléfono de WhatsApp se anota, pero solo sugiere. Se descartó esperar al primer pedido: dejaba a la mayoría de los chats sin ficha y obligaba a vincular a mano.

## Actualización: Sofi nunca se calla (10 de diciembre de 2026)

Como el agente de las clínicas (ADR 0050), Sofi ya no pasa el chat entero a una persona. Lo que no puede responder (la clienta pide una persona, un reclamo, algo que no sabe o lo que la tienda eligió) queda marcado en ese mensaje de la clienta (`conversation_topic`, el primero de `asked_message_ids`; lo que no sabe de un producto, `product_question.message_id`, migración `0161`), y Sofi le dice que eso se lo responde una persona y sigue con lo demás. Un chat puede tener varios mensajes marcados; mientras tenga uno, la Bandeja lo pone en «Te esperan». Cada uno trae su «Responder»: la respuesta guarda a qué mensaje responde (`detail.replyTo`), sale por WhatsApp citándolo (`context.message_id`) y cierra ese tema sin quitarle el chat a Sofi. Instagram y Messenger todavía no citan desde el adaptador común; la pantalla lo dice. El chat espera entero a una persona solo si Sofi está apagada o en pausa, o fuera del horario cuando la tienda eligió que espere. Se descartó el pase total: la clienta se quedaba sin respuesta en todo lo demás y el equipo no sabía qué mensaje le tocaba responder.
