-- Solo las claves del objeto indicado: no recorre textos, opciones de producto ni datos libres.
-- La transacción del migrador se revierte si ya existe una clave nueva con otro dato.
CREATE FUNCTION pg_temp.rename_detail_keys(original jsonb, names jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  result jsonb := original;
  pair record;
BEGIN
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
