-- Solo las claves del objeto indicado: no recorre textos, opciones de producto ni datos libres.
-- La transacción del migrador se revierte si ya existe una clave nueva con otro dato.
CREATE FUNCTION pg_temp.rename_detail_keys(original jsonb, names jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  result jsonb := original;
  pair record;
BEGIN
  IF jsonb_typeof(original) <> 'object' THEN
    RETURN original;
  END IF;
  FOR pair IN SELECT * FROM jsonb_each_text(names) LOOP
    IF original ? pair.key THEN
      IF original ? pair.value AND original->pair.value IS DISTINCT FROM original->pair.key THEN
        RAISE EXCEPTION 'Hay dos valores distintos para las claves % y %', pair.key, pair.value;
      END IF;
      result := (result - pair.key) || jsonb_build_object(pair.value, original->pair.key);
    END IF;
  END LOOP;
  RETURN result;
END;
$$;
--> statement-breakpoint
UPDATE conversation_message SET detail = jsonb_set(detail, '{oferta}', pg_temp.rename_detail_keys(detail->'oferta',
  '{"cedido":"cededCents", "vence":"expiresAt"}'), false)
WHERE (detail->'oferta') ?| ARRAY['cedido', 'vence'];
--> statement-breakpoint
UPDATE conversation_message SET detail = pg_temp.rename_detail_keys(detail,
  '{"medios":"media", "pedidos":"orders", "usados":"used", "no_supo":"unansweredQuestions", "aviso":"notice", "oferta":"offer", "estilo":"style", "sabe":"read", "pregunta":"question", "ofrecio":"offered", "no_dejo":"refused", "objecion":"objection", "primera":"firstOffer", "sin_oferta":"withheld", "fuera_de_horario":"outsideHours", "frenado":"stopped", "fallo":"failure", "paso":"handoff", "modelo":"model", "costo":"costMicros", "encargo":"brief", "campana":"campaign", "desde":"productId", "carrito":"cart", "foto":"photo"}')
WHERE (detail) ?| ARRAY['medios', 'pedidos', 'usados', 'no_supo', 'aviso', 'oferta', 'estilo', 'sabe', 'pregunta', 'ofrecio', 'no_dejo', 'objecion', 'primera', 'sin_oferta', 'fuera_de_horario', 'frenado', 'fallo', 'paso', 'modelo', 'costo', 'encargo', 'campana', 'desde', 'carrito', 'foto'];
--> statement-breakpoint
UPDATE order_event SET detail = jsonb_set(detail, '{cedido}', pg_temp.rename_detail_keys(detail->'cedido',
  '{"descuento":"discountCents", "envio":"deliveryCents", "regalo":"giftCents"}'), false)
WHERE (detail->'cedido') ?| ARRAY['descuento', 'envio', 'regalo'];
--> statement-breakpoint
UPDATE order_event SET detail = jsonb_set(detail, '{tipo}', to_jsonb(('{"resumen":"summary", "cambio":"exchange", "cambiado":"changed", "despacho":"dispatch"}'::jsonb)->>(detail->'tipo' #>> '{}')), false)
WHERE (detail->>'tipo') IN ('resumen', 'cambio', 'cambiado', 'despacho');
--> statement-breakpoint
UPDATE order_event SET detail = pg_temp.rename_detail_keys(detail,
  '{"tipo":"kind", "texto":"text", "enviado":"sent", "motivo":"reason", "abierto":"opened", "canal":"channel", "cedido":"concession", "monto":"amountCents", "medio":"methodName", "operacion":"operation", "moneda":"currency", "falta":"dueCents", "faltaStock":"stockPending", "estado":"state", "porRevisar":"reviewNote", "avisoCaptura":"proofWarnings", "antes":"before", "operacionAntes":"previousOperation", "stockDevuelto":"returnedStock", "envio":"tracking", "agencia":"agency", "completado":"completed", "cobrado":"collectedCents", "volvio":"returned", "cambios":"changes", "linkAnterior":"previousLink", "dia":"day", "repartidor":"courier", "porUsted":"sentByYou", "pagado":"paid", "proveedor":"provider", "prueba":"test", "franja":"slot", "cambioDe":"exchangeOf", "vuelve":"incoming", "sale":"outgoing", "pedido":"order", "porDevolver":"refundDueCents"}')
WHERE (detail) ?| ARRAY['tipo', 'texto', 'enviado', 'motivo', 'abierto', 'canal', 'cedido', 'monto', 'medio', 'operacion', 'moneda', 'falta', 'faltaStock', 'estado', 'porRevisar', 'avisoCaptura', 'antes', 'operacionAntes', 'stockDevuelto', 'envio', 'agencia', 'completado', 'cobrado', 'volvio', 'cambios', 'linkAnterior', 'dia', 'repartidor', 'porUsted', 'pagado', 'proveedor', 'prueba', 'franja', 'cambioDe', 'vuelve', 'sale', 'pedido', 'porDevolver'];
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{pagoPorEntrega}', pg_temp.rename_detail_keys(detail->'pagoPorEntrega',
  '{"moneda":"currency"}'), false)
WHERE (detail->'pagoPorEntrega') ?| ARRAY['moneda'];
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{publicName}', pg_temp.rename_detail_keys(detail->'publicName',
  '{"antes":"before", "ahora":"after"}'), false)
WHERE (detail->'publicName') ?| ARRAY['antes', 'ahora'] AND action = 'settings.brand';
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{brandColor}', pg_temp.rename_detail_keys(detail->'brandColor',
  '{"antes":"before", "ahora":"after"}'), false)
WHERE (detail->'brandColor') ?| ARRAY['antes', 'ahora'] AND action = 'settings.brand';
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{link}', pg_temp.rename_detail_keys(detail->'link',
  '{"antes":"before", "ahora":"after"}'), false)
WHERE (detail->'link') ?| ARRAY['antes', 'ahora'] AND action = 'settings.brand';
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{cover}', to_jsonb(('{"cambiado":"changed", "quitado":"removed"}'::jsonb)->>(detail->'cover' #>> '{}')), false)
WHERE (detail->>'cover') IN ('cambiado', 'quitado') AND action = 'settings.brand';
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{logo}', to_jsonb(('{"cambiado":"changed", "quitado":"removed"}'::jsonb)->>(detail->'logo' #>> '{}')), false)
WHERE (detail->>'logo') IN ('cambiado', 'quitado') AND action = 'settings.brand';
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{qr}', to_jsonb(('{"cambiado":"changed", "quitado":"removed"}'::jsonb)->>(detail->'qr' #>> '{}')), false)
WHERE (detail->>'qr') IN ('cambiado', 'quitado');
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{por}', to_jsonb(('{"corregir":"correction", "administracion":"admin"}'::jsonb)->>(detail->'por' #>> '{}')), false)
WHERE (detail->>'por') IN ('corregir', 'administracion');
--> statement-breakpoint
UPDATE store_event SET detail = pg_temp.rename_detail_keys(detail,
  '{"motivo":"reason", "antes":"before", "ahora":"after", "carga":"loadId", "productos":"products", "variantes":"variants", "fotos":"photos", "creado":"created", "cambiado":"changed", "borrado":"deleted", "por":"source", "franjas":"slots", "plantilla":"template", "desde":"shipFrom", "datos":"fields", "conectado":"connected", "modo":"mode", "con":"connectedWith", "sinPermiso":"permissionDenied", "desconectado":"disconnected", "metodo":"methodId", "encendida":"enabled", "nombre":"name", "minutos":"minutes", "hasta":"expiresAt", "celular":"phone", "pedidosSinRepartidor":"unassignedOrders", "pagoPorEntrega":"deliveryPay", "viajeFallidoSePaga":"failedTripPaid"}')
WHERE (detail) ?| ARRAY['motivo', 'antes', 'ahora', 'carga', 'productos', 'variantes', 'fotos', 'creado', 'cambiado', 'borrado', 'por', 'franjas', 'plantilla', 'desde', 'datos', 'conectado', 'modo', 'con', 'sinPermiso', 'desconectado', 'metodo', 'encendida', 'nombre', 'minutos', 'hasta', 'celular', 'pedidosSinRepartidor', 'pagoPorEntrega', 'viajeFallidoSePaga'];
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{phone}', '"changed"')
WHERE action = 'courier.changed' AND detail->>'phone' = 'cambiado';
--> statement-breakpoint
-- Conserva el orden de los medios enviados y todos los campos de cada elemento.
UPDATE conversation_message AS message
SET detail = jsonb_set(detail, '{media}', (
  SELECT jsonb_agg(CASE WHEN item->>'kind' = 'foto'
    THEN jsonb_set(item, '{kind}', '"photo"') ELSE item END ORDER BY position)
  FROM jsonb_array_elements(message.detail->'media') WITH ORDINALITY AS media(item, position)
))
WHERE detail @> '{"media":[{"kind":"foto"}]}';
--> statement-breakpoint
UPDATE order_event SET detail = jsonb_set(detail, '{kind}', '{"pago_confirmado":"payment_confirmed","pago_no_coincide":"payment_mismatch","en_camino":"on_the_way","entregado":"delivered","anulado":"cancelled"}'::jsonb -> (detail->>'kind'))
WHERE '{"pago_confirmado":"payment_confirmed","pago_no_coincide":"payment_mismatch","en_camino":"on_the_way","entregado":"delivered","anulado":"cancelled"}'::jsonb ? (detail->>'kind');
--> statement-breakpoint
UPDATE order_event SET detail = jsonb_set(detail, '{state}', '{"por_pagar":"to_pay","por_confirmar":"to_confirm","por_salir":"to_ship","en_camino":"on_the_way","entregado":"delivered","anulado":"cancelled"}'::jsonb -> (detail->>'state'))
WHERE '{"por_pagar":"to_pay","por_confirmar":"to_confirm","por_salir":"to_ship","en_camino":"on_the_way","entregado":"delivered","anulado":"cancelled"}'::jsonb ? (detail->>'state');
--> statement-breakpoint
UPDATE order_event SET detail = jsonb_set(detail, '{channel}', '{"otro":"other"}'::jsonb -> (detail->>'channel'))
WHERE '{"otro":"other"}'::jsonb ? (detail->>'channel');
--> statement-breakpoint
UPDATE conversation_message SET detail = jsonb_set(detail, '{campaign}', '{"carrito":"cart","combina":"pairs_with","recompra":"repurchase","cumpleanos":"birthday","recuperar":"win_back","despertar":"wake_up","nuevo":"new","liquidacion":"clearance"}'::jsonb -> (detail->>'campaign'))
WHERE '{"carrito":"cart","combina":"pairs_with","recompra":"repurchase","cumpleanos":"birthday","recuperar":"win_back","despertar":"wake_up","nuevo":"new","liquidacion":"clearance"}'::jsonb ? (detail->>'campaign');
--> statement-breakpoint
UPDATE conversation_message SET detail = jsonb_set(detail, '{withheld}', '{"sin_precio":"no_price","sin_duda":"no_objection","mitad":"half_margin"}'::jsonb -> (detail->>'withheld'))
WHERE '{"sin_precio":"no_price","sin_duda":"no_objection","mitad":"half_margin"}'::jsonb ? (detail->>'withheld');
--> statement-breakpoint
UPDATE order_event SET detail = jsonb_set(detail, '{proofWarnings}', (
  SELECT jsonb_agg(COALESCE('{"no_es_pago":"not_payment","monto":"amount","titular":"holder","fecha":"date","repetida":"duplicate","no_se_pudo":"unreadable"}'::jsonb -> (item #>> '{}'), item) ORDER BY position)
  FROM jsonb_array_elements(detail->'proofWarnings') WITH ORDINALITY AS items(item, position)
))
WHERE jsonb_typeof(detail->'proofWarnings') = 'array' AND (detail->'proofWarnings') ?| ARRAY['no_es_pago', 'monto', 'titular', 'fecha', 'repetida', 'no_se_pudo'];
--> statement-breakpoint
UPDATE conversation_message SET detail = jsonb_set(detail, '{offered}', (
  SELECT jsonb_agg(COALESCE('{"envio":"delivery","descuento":"discount","regalo":"gift","segundo":"quantity_discount"}'::jsonb -> (item #>> '{}'), item) ORDER BY position)
  FROM jsonb_array_elements(detail->'offered') WITH ORDINALITY AS items(item, position)
))
WHERE jsonb_typeof(detail->'offered') = 'array' AND (detail->'offered') ?| ARRAY['envio', 'descuento', 'regalo', 'segundo'];
--> statement-breakpoint
UPDATE conversation_message SET detail = jsonb_set(detail, '{refused}', (
  SELECT jsonb_agg(COALESCE('{"envio":"delivery","descuento":"discount","regalo":"gift","segundo":"quantity_discount"}'::jsonb -> (item #>> '{}'), item) ORDER BY position)
  FROM jsonb_array_elements(detail->'refused') WITH ORDINALITY AS items(item, position)
))
WHERE jsonb_typeof(detail->'refused') = 'array' AND (detail->'refused') ?| ARRAY['envio', 'descuento', 'regalo', 'segundo'];
--> statement-breakpoint
UPDATE store_event SET detail = pg_temp.rename_detail_keys(detail, '{"distrito":"district","de":"from","a":"to","zona":"zone","quitada":"removed","antes":"before"}'::jsonb)
WHERE action = 'settings.delivery' AND detail ?| ARRAY['distrito', 'de', 'a', 'zona', 'antes', 'quitada'];
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{name}',
  pg_temp.rename_detail_keys(detail->'name', '{"antes":"before","ahora":"after"}'))
WHERE action = 'settings.store' AND (detail->'name') ?| ARRAY['antes','ahora'];
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{country}',
  pg_temp.rename_detail_keys(detail->'country', '{"antes":"before","ahora":"after"}'))
WHERE action = 'settings.store' AND (detail->'country') ?| ARRAY['antes','ahora'];
--> statement-breakpoint
UPDATE store_event SET detail = jsonb_set(detail, '{timeZone}',
  pg_temp.rename_detail_keys(detail->'timeZone', '{"antes":"before","ahora":"after"}'))
WHERE action = 'settings.store' AND (detail->'timeZone') ?| ARRAY['antes','ahora'];
