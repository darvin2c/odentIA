-- Los valores guardados en la base, en inglés (área: pedidos, pagos, entrega, catálogo, carga e IA de fotos).
-- Lo arma el ensamblador final como una sola migración. Orden: soltar las reglas CHECK, pasar las filas,
-- cambiar los valores por defecto, volver a poner las CHECK y reemplazar lo que lleva los valores escritos
-- (funciones, reglas de acceso, la vista del saldo y el índice parcial). Diccionario: pedidos.md.

-- 1. Soltar las reglas CHECK y el índice parcial que llevan los valores de antes.
ALTER TABLE "ai_look" DROP CONSTRAINT IF EXISTS "ai_look_check";--> statement-breakpoint
ALTER TABLE "ai_proposal" DROP CONSTRAINT IF EXISTS "ai_proposal_check";--> statement-breakpoint
ALTER TABLE "bulk_load" DROP CONSTRAINT IF EXISTS "bulk_load_state_check";--> statement-breakpoint
ALTER TABLE "bulk_load_item" DROP CONSTRAINT IF EXISTS "bulk_load_item_check";--> statement-breakpoint
ALTER TABLE "order_event" DROP CONSTRAINT IF EXISTS "order_event_action_check";--> statement-breakpoint
ALTER TABLE "order_payment" DROP CONSTRAINT IF EXISTS "order_payment_kind_check";--> statement-breakpoint
ALTER TABLE "order_payment" DROP CONSTRAINT IF EXISTS "order_payment_status_check";--> statement-breakpoint
ALTER TABLE "order_payment" DROP CONSTRAINT IF EXISTS "order_payment_reviewed_check";--> statement-breakpoint
ALTER TABLE "order_payment_check" DROP CONSTRAINT IF EXISTS "order_payment_check_outcome_check";--> statement-breakpoint
ALTER TABLE "product" DROP CONSTRAINT IF EXISTS "product_rubro_check";--> statement-breakpoint
ALTER TABLE "product" DROP CONSTRAINT IF EXISTS "product_status_check";--> statement-breakpoint
ALTER TABLE "product_event" DROP CONSTRAINT IF EXISTS "product_event_action_check";--> statement-breakpoint
ALTER TABLE "product_link" DROP CONSTRAINT IF EXISTS "product_link_kind_check";--> statement-breakpoint
ALTER TABLE "product_photo" DROP CONSTRAINT IF EXISTS "product_photo_where_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT IF EXISTS "sale_order_state_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT IF EXISTS "sale_order_channel_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT IF EXISTS "sale_order_payment_collection_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT IF EXISTS "sale_order_cancel_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT IF EXISTS "stock_movement_kind_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT IF EXISTS "stock_movement_sign_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT IF EXISTS "stock_movement_reason_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT IF EXISTS "stock_movement_cost_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT IF EXISTS "stock_movement_reference_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT IF EXISTS "store_delivery_method_cost_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT IF EXISTS "store_delivery_method_price_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT IF EXISTS "store_delivery_method_zones_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT IF EXISTS "store_delivery_method_deal_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT IF EXISTS "store_delivery_method_pickup_check";--> statement-breakpoint
ALTER TABLE "store_delivery_method" DROP CONSTRAINT IF EXISTS "store_delivery_method_agency_check";--> statement-breakpoint
ALTER TABLE "store_image" DROP CONSTRAINT IF EXISTS "store_image_kind_check";--> statement-breakpoint
ALTER TABLE "store_payment_link" DROP CONSTRAINT IF EXISTS "store_payment_link_mode_check";--> statement-breakpoint
ALTER TABLE "store_payment_link" DROP CONSTRAINT IF EXISTS "store_payment_link_connected_with_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" DROP CONSTRAINT IF EXISTS "store_payment_link_attempt_mode_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT IF EXISTS "store_payment_method_collection_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT IF EXISTS "store_payment_method_cash_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT IF EXISTS "store_payment_method_kind_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT IF EXISTS "store_payment_method_kind_type_check";--> statement-breakpoint
ALTER TABLE "store_payment_method" DROP CONSTRAINT IF EXISTS "store_payment_method_kind_data_check";--> statement-breakpoint
ALTER TABLE "store_template_field" DROP CONSTRAINT IF EXISTS "store_template_field_rubro_check";--> statement-breakpoint
ALTER TABLE "store_template_field" DROP CONSTRAINT IF EXISTS "store_template_field_own_check";--> statement-breakpoint
DROP INDEX IF EXISTS "bulk_load_open_touched_idx";--> statement-breakpoint

-- 2. Pasar las filas. Los disparadores que frenarían o ensuciarían el cambio se apagan solo mientras dura.
ALTER TABLE "order_payment" DISABLE TRIGGER order_payment_step;--> statement-breakpoint
ALTER TABLE "bulk_load_item" DISABLE TRIGGER bulk_load_item_touch;--> statement-breakpoint
UPDATE "sale_order" SET "state" = CASE "state" WHEN 'por_pagar' THEN 'to_pay' WHEN 'por_confirmar' THEN 'to_confirm' WHEN 'por_salir' THEN 'to_ship' WHEN 'en_camino' THEN 'on_the_way' WHEN 'entregado' THEN 'delivered' WHEN 'anulado' THEN 'cancelled' ELSE "state" END WHERE "state" IN ('por_pagar', 'por_confirmar', 'por_salir', 'en_camino', 'entregado', 'anulado');--> statement-breakpoint
UPDATE "sale_order" SET "channel" = CASE "channel" WHEN 'otro' THEN 'other' ELSE "channel" END WHERE "channel" IN ('otro');--> statement-breakpoint
UPDATE "sale_order" SET "payment_collection" = CASE "payment_collection" WHEN 'comprobante' THEN 'proof' WHEN 'al_recibir' THEN 'on_delivery' ELSE "payment_collection" END WHERE "payment_collection" IN ('comprobante', 'al_recibir');--> statement-breakpoint
UPDATE "store_payment_method" SET "collection" = CASE "collection" WHEN 'comprobante' THEN 'proof' WHEN 'al_recibir' THEN 'on_delivery' ELSE "collection" END WHERE "collection" IN ('comprobante', 'al_recibir');--> statement-breakpoint
UPDATE "order_payment" SET "kind" = CASE "kind" WHEN 'comprobante' THEN 'proof' WHEN 'al_recibir' THEN 'on_delivery' ELSE "kind" END WHERE "kind" IN ('comprobante', 'al_recibir');--> statement-breakpoint
UPDATE "store_payment_method" SET "kind" = CASE "kind" WHEN 'transferencia' THEN 'transfer' WHEN 'efectivo' THEN 'cash' WHEN 'otro' THEN 'other' ELSE "kind" END WHERE "kind" IN ('transferencia', 'efectivo', 'otro');--> statement-breakpoint
UPDATE "order_payment" SET "status" = CASE "status" WHEN 'por_confirmar' THEN 'to_confirm' WHEN 'confirmado' THEN 'confirmed' WHEN 'no_coincide' THEN 'mismatch' ELSE "status" END WHERE "status" IN ('por_confirmar', 'confirmado', 'no_coincide');--> statement-breakpoint
UPDATE "order_payment_check" SET "outcome" = CASE "outcome" WHEN 'leida' THEN 'read' WHEN 'no_se_pudo' THEN 'unreadable' ELSE "outcome" END WHERE "outcome" IN ('leida', 'no_se_pudo');--> statement-breakpoint
UPDATE "order_event" SET "action" = CASE "action" WHEN 'creado' THEN 'created' WHEN 'comprobante' THEN 'proof' WHEN 'pago_confirmado' THEN 'payment_confirmed' WHEN 'pago_no_coincide' THEN 'payment_mismatch' WHEN 'pago_link' THEN 'payment_link' WHEN 'salio' THEN 'shipped' WHEN 'entregado' THEN 'delivered' WHEN 'anulado' THEN 'cancelled' WHEN 'aviso' THEN 'notice' WHEN 'cambiado' THEN 'changed' WHEN 'no_entregado' THEN 'not_delivered' WHEN 'reprogramado' THEN 'rescheduled' WHEN 'pago_deshecho' THEN 'payment_undone' WHEN 'repartidor' THEN 'courier' WHEN 'envio' THEN 'shipping' WHEN 'cambio' THEN 'exchange' WHEN 'dinero_devuelto' THEN 'money_refunded' WHEN 'pago_corregido' THEN 'payment_corrected' ELSE "action" END WHERE "action" IN ('creado', 'comprobante', 'pago_confirmado', 'pago_no_coincide', 'pago_link', 'salio', 'entregado', 'anulado', 'aviso', 'cambiado', 'no_entregado', 'reprogramado', 'pago_deshecho', 'repartidor', 'envio', 'cambio', 'dinero_devuelto', 'pago_corregido');--> statement-breakpoint
UPDATE "store_delivery_method" SET "cost" = CASE "cost" WHEN 'gratis' THEN 'free' WHEN 'fijo' THEN 'fixed' WHEN 'por_zona' THEN 'by_zone' WHEN 'se_acuerda' THEN 'negotiated' ELSE "cost" END WHERE "cost" IN ('gratis', 'fijo', 'por_zona', 'se_acuerda');--> statement-breakpoint
UPDATE "store_delivery_method" SET "ready_in" = CASE "ready_in" WHEN 'dia_siguiente' THEN 'next_day' ELSE "ready_in" END WHERE "ready_in" IN ('dia_siguiente');--> statement-breakpoint
UPDATE "store_delivery_method" SET "freight" = CASE "freight" WHEN 'al_recoger' THEN 'on_pickup' WHEN 'antes' THEN 'upfront' ELSE "freight" END WHERE "freight" IN ('al_recoger', 'antes');--> statement-breakpoint
UPDATE "store_payment_link" SET "mode" = CASE "mode" WHEN 'prueba' THEN 'test' WHEN 'real' THEN 'live' ELSE "mode" END WHERE "mode" IN ('prueba', 'real');--> statement-breakpoint
UPDATE "store_payment_link" SET "connected_with" = CASE "connected_with" WHEN 'cuenta' THEN 'account' WHEN 'claves' THEN 'keys' ELSE "connected_with" END WHERE "connected_with" IN ('cuenta', 'claves');--> statement-breakpoint
UPDATE "store_payment_link_attempt" SET "mode" = CASE "mode" WHEN 'prueba' THEN 'test' WHEN 'real' THEN 'live' ELSE "mode" END WHERE "mode" IN ('prueba', 'real');--> statement-breakpoint
UPDATE "stock_movement" SET "kind" = CASE "kind" WHEN 'entrada' THEN 'entry' WHEN 'venta' THEN 'sale' WHEN 'anulacion' THEN 'cancellation' WHEN 'ajuste' THEN 'adjustment' WHEN 'devolucion' THEN 'return' ELSE "kind" END WHERE "kind" IN ('entrada', 'venta', 'anulacion', 'ajuste', 'devolucion');--> statement-breakpoint
UPDATE "product" SET "status" = CASE "status" WHEN 'encargo' THEN 'made_to_order' WHEN 'cupo' THEN 'limited_capacity' WHEN 'preventa' THEN 'presale' WHEN 'liquidacion' THEN 'clearance' WHEN 'no_se_vende' THEN 'discontinued' ELSE "status" END WHERE "status" IN ('encargo', 'cupo', 'preventa', 'liquidacion', 'no_se_vende');--> statement-breakpoint
UPDATE "product" SET "rubro" = CASE "rubro" WHEN 'calzado' THEN 'footwear' WHEN 'ropa' THEN 'clothing' WHEN 'cosmetica' THEN 'cosmetics' WHEN 'tecnologia' THEN 'technology' WHEN 'hogar' THEN 'home' ELSE "rubro" END WHERE "rubro" IN ('calzado', 'ropa', 'cosmetica', 'tecnologia', 'hogar');--> statement-breakpoint
UPDATE "store_template_field" SET "rubro" = CASE "rubro" WHEN 'calzado' THEN 'footwear' WHEN 'ropa' THEN 'clothing' WHEN 'cosmetica' THEN 'cosmetics' WHEN 'tecnologia' THEN 'technology' WHEN 'hogar' THEN 'home' ELSE "rubro" END WHERE "rubro" IN ('calzado', 'ropa', 'cosmetica', 'tecnologia', 'hogar');--> statement-breakpoint
UPDATE "store_template_field" SET "type" = CASE "type" WHEN 'opcion' THEN 'option' WHEN 'numero' THEN 'number' WHEN 'texto' THEN 'text' WHEN 'por_talla' THEN 'by_size' WHEN 'tabla' THEN 'table' WHEN 'fecha' THEN 'date' ELSE "type" END WHERE "type" IN ('opcion', 'numero', 'texto', 'por_talla', 'tabla', 'fecha');--> statement-breakpoint
UPDATE "product_link" SET "kind" = CASE "kind" WHEN 'parecido' THEN 'similar' WHEN 'combina' THEN 'matches' ELSE "kind" END WHERE "kind" IN ('parecido', 'combina');--> statement-breakpoint
UPDATE "product_event" SET "action" = CASE "action" WHEN 'creado' THEN 'created' WHEN 'cambiado' THEN 'changed' WHEN 'cuadricula' THEN 'grid' WHEN 'foto' THEN 'photo' WHEN 'pregunta' THEN 'question' ELSE "action" END WHERE "action" IN ('creado', 'cambiado', 'cuadricula', 'foto', 'pregunta');--> statement-breakpoint
UPDATE "bulk_load" SET "state" = CASE "state" WHEN 'abierta' THEN 'open' WHEN 'creada' THEN 'created' WHEN 'descartada' THEN 'discarded' ELSE "state" END WHERE "state" IN ('abierta', 'creada', 'descartada');--> statement-breakpoint
UPDATE "bulk_load_item" SET "state" = CASE "state" WHEN 'revisar' THEN 'to_review' WHEN 'listo' THEN 'ready' WHEN 'quitado' THEN 'removed' ELSE "state" END WHERE "state" IN ('revisar', 'listo', 'quitado');--> statement-breakpoint
UPDATE "ai_look" SET "kind" = CASE "kind" WHEN 'producto' THEN 'product' WHEN 'carga_producto' THEN 'bulk_item' WHEN 'carga' THEN 'bulk_load' WHEN 'texto' THEN 'text' ELSE "kind" END WHERE "kind" IN ('producto', 'carga_producto', 'carga', 'texto');--> statement-breakpoint
UPDATE "ai_look" SET "state" = CASE "state" WHEN 'mirando' THEN 'looking' WHEN 'lista' THEN 'done' WHEN 'fallo' THEN 'failed' ELSE "state" END WHERE "state" IN ('mirando', 'lista', 'fallo');--> statement-breakpoint
UPDATE "ai_proposal" SET "state" = CASE "state" WHEN 'propuesta' THEN 'proposed' WHEN 'usada' THEN 'used' WHEN 'cambiada' THEN 'changed' WHEN 'descartada' THEN 'discarded' ELSE "state" END WHERE "state" IN ('propuesta', 'usada', 'cambiada', 'descartada');--> statement-breakpoint
UPDATE "product_photo" SET "cutout" = CASE "cutout" WHEN 'propuesta' THEN 'proposed' WHEN 'usada' THEN 'used' ELSE "cutout" END WHERE "cutout" IN ('propuesta', 'usada');--> statement-breakpoint
UPDATE "store_image" SET "kind" = CASE "kind" WHEN 'portada' THEN 'cover' ELSE "kind" END WHERE "kind" IN ('portada');--> statement-breakpoint
-- Las zonas de reparto guardan cuándo llega cada una dentro del jsonb (`zones[].lead`).
UPDATE "store_delivery_method" SET "zones" = (
  SELECT coalesce(jsonb_agg(
    CASE z ->> 'lead'
      WHEN 'hoy' THEN jsonb_set(z, '{lead}', '"today"')
      WHEN 'manana' THEN jsonb_set(z, '{lead}', '"tomorrow"')
      WHEN 'dias' THEN jsonb_set(z, '{lead}', '"days"')
      ELSE z
    END ORDER BY n), '[]'::jsonb)
  FROM jsonb_array_elements("zones") WITH ORDINALITY AS e(z, n))
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements("zones") AS e(z) WHERE e.z ->> 'lead' IN ('hoy', 'manana', 'dias'));--> statement-breakpoint
ALTER TABLE "order_payment" ENABLE TRIGGER order_payment_step;--> statement-breakpoint
ALTER TABLE "bulk_load_item" ENABLE TRIGGER bulk_load_item_touch;--> statement-breakpoint

-- 3. Los valores por defecto.
ALTER TABLE "store_payment_method" ALTER COLUMN "kind" SET DEFAULT 'other';--> statement-breakpoint
ALTER TABLE "store_payment_link" ALTER COLUMN "mode" SET DEFAULT 'live';--> statement-breakpoint
ALTER TABLE "bulk_load" ALTER COLUMN "state" SET DEFAULT 'open';--> statement-breakpoint
ALTER TABLE "bulk_load_item" ALTER COLUMN "state" SET DEFAULT 'to_review';--> statement-breakpoint
ALTER TABLE "ai_look" ALTER COLUMN "state" SET DEFAULT 'looking';--> statement-breakpoint
ALTER TABLE "ai_proposal" ALTER COLUMN "state" SET DEFAULT 'proposed';--> statement-breakpoint

-- 4. Volver a poner las reglas CHECK con los valores de ahora (las mismas de `schema.ts`).
ALTER TABLE "ai_look" ADD CONSTRAINT "ai_look_check" CHECK (kind IN ('product','bulk_item','bulk_load','text') and state IN ('looking','done','failed') and "photos" between 1 and 100 and ("state" = 'looking') = ("finished_at" is null) and ("failure" is null or char_length("failure") <= 300) and ("notice" is null or char_length("notice") <= 300) and ("kind" <> 'product' or "product_id" is not null) and ("kind" not in ('bulk_load', 'bulk_item') or "load_id" is not null) and ("kind" <> 'bulk_item' or "item_id" is not null));--> statement-breakpoint
ALTER TABLE "ai_proposal" ADD CONSTRAINT "ai_proposal_check" CHECK (state IN ('proposed','used','changed','discarded') and "field" ~ '^(nombre|categoria|rubro|descripcion|palabras|color|juntar|(dato|pregunta):[a-z][a-z0-9_]{0,39})$' and char_length("reason") between 1 and 300 and ("value" is null or octet_length("value"::text) <= 8000) and ("applied_value" is null or octet_length("applied_value"::text) <= 8000) and ("state" = 'proposed') = ("decided_at" is null) and ("decided_at" is null) = ("decided_by" is null) and ("product_id" is not null or "item_id" is not null or "load_id" is not null));--> statement-breakpoint
ALTER TABLE "bulk_load" ADD CONSTRAINT "bulk_load_state_check" CHECK (state IN ('open','created','discarded') and ("state" = 'open') = ("finished_at" is null) and ("state" = 'created') = ("created_products" is not null));--> statement-breakpoint
ALTER TABLE "bulk_load_item" ADD CONSTRAINT "bulk_load_item_check" CHECK (state IN ('to_review','ready','removed') and char_length("name") <= 120 and ("category" is null or char_length("category") <= 60) and char_length("description") <= 2000 and ("doubt" is null or char_length("doubt") <= 200) and ("list_price_cents" is null or "list_price_cents" between 1 and 100000000) and jsonb_typeof("options") = 'array' and jsonb_typeof("variants") = 'array' and jsonb_array_length("variants") <= 200);--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('created','link','proof','payment_confirmed','payment_mismatch','payment_link','shipped','delivered','cancelled','notice','changed','not_delivered','rescheduled','payment_undone','courier','shipping','exchange','money_refunded','payment_corrected'));--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_kind_check" CHECK (kind IN ('link','proof','on_delivery'));--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_status_check" CHECK (status IN ('to_confirm','confirmed','mismatch'));--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_reviewed_check" CHECK (("status" = 'to_confirm') = ("reviewed_at" is null) and ("status" <> 'mismatch' or char_length(btrim(coalesce("note", ''))) >= 3));--> statement-breakpoint
ALTER TABLE "order_payment_check" ADD CONSTRAINT "order_payment_check_outcome_check" CHECK (outcome IN ('read','unreadable'));--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_rubro_check" CHECK ("rubro" is null or rubro IN ('footwear','clothing','cosmetics','technology','home'));--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_status_check" CHECK (("status" is null or status IN ('made_to_order','limited_capacity','presale','clearance','discontinued')) and coalesce("status" = 'made_to_order', false) = ("status_days" is not null) and coalesce("status" = 'limited_capacity', false) = ("status_per_day" is not null) and coalesce("status" = 'presale', false) = ("status_date" is not null) and ("status_days" is null or "status_days" between 1 and 365) and ("status_per_day" is null or "status_per_day" between 1 and 1000));--> statement-breakpoint
ALTER TABLE "product_event" ADD CONSTRAINT "product_event_action_check" CHECK (action IN ('created','changed','grid','photo','question'));--> statement-breakpoint
ALTER TABLE "product_link" ADD CONSTRAINT "product_link_kind_check" CHECK (kind IN ('similar','matches'));--> statement-breakpoint
ALTER TABLE "product_photo" ADD CONSTRAINT "product_photo_where_check" CHECK (("content" is not null or "object_key" is not null) and ("object_key" is null or "object_key" ~ '^[a-z0-9/-]{1,200}$') and ("size_bytes" is null or "size_bytes" between 1 and 8000000) and ("cutout" is null or ("object_key" is not null and cutout IN ('proposed','used'))) and ("cutout" is null) = ("cutout_id" is null));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_state_check" CHECK (state IN ('to_pay','to_confirm','to_ship','on_the_way','delivered','cancelled'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_channel_check" CHECK (channel IN ('whatsapp','instagram','messenger','other'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_payment_collection_check" CHECK (payment_collection IN ('link','proof','on_delivery'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_cancel_check" CHECK (("state" = 'cancelled') = ("cancel_reason" is not null) and ("cancel_reason" is null or char_length(btrim("cancel_reason")) between 3 and 300));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_kind_check" CHECK (kind IN ('entry','sale','cancellation','adjustment','return'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_sign_check" CHECK (case "kind" when 'entry' then "quantity" > 0 when 'cancellation' then "quantity" > 0 when 'return' then "quantity" > 0 when 'sale' then "quantity" < 0 else "quantity" <> 0 end);--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_reason_check" CHECK (("kind" not in ('adjustment','return') or char_length(btrim(coalesce("reason", ''))) >= 3) and ("reason" is null or char_length("reason") <= 300));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_cost_check" CHECK ("unit_cost_cents" is null or ("kind" = 'entry' and "unit_cost_cents" >= 0));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_reference_check" CHECK (("kind" in ('sale','cancellation','return')) = ("reference" is not null) and ("reference" is null or char_length("reference") between 1 and 80));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_cost_check" CHECK (cost IN ('free','fixed','by_zone','negotiated'));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_price_check" CHECK (("cost" = 'fixed') = ("price_cents" is not null) and ("price_cents" is null or "price_cents" >= 0));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_zones_check" CHECK (jsonb_typeof("zones") = 'array' and (("cost" = 'by_zone') = (jsonb_array_length("zones") > 0)));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_deal_check" CHECK (("max_discount_cents" is null and "free_from_cents" is null) or "cost" in ('fixed','by_zone'));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_pickup_check" CHECK (jsonb_typeof("opening_hours") = 'array' and jsonb_array_length("opening_hours") <= 7 and ("ready_in" is null or ready_in IN ('1h','2h','next_day')));--> statement-breakpoint
ALTER TABLE "store_delivery_method" ADD CONSTRAINT "store_delivery_method_agency_check" CHECK (jsonb_typeof("agencies") = 'array' and jsonb_array_length("agencies") <= 10 and ("freight" is null or freight IN ('on_pickup','upfront')) and (("freight" = 'upfront') = ("freight_cents" is not null)) and ("freight_cents" is null or "freight_cents" > 0));--> statement-breakpoint
ALTER TABLE "store_image" ADD CONSTRAINT "store_image_kind_check" CHECK (kind IN ('logo','cover'));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_mode_check" CHECK (mode IN ('test','live'));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_connected_with_check" CHECK (connected_with IN ('account','keys'));--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" ADD CONSTRAINT "store_payment_link_attempt_mode_check" CHECK (mode IN ('test','live'));--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_collection_check" CHECK (collection IN ('link','proof','on_delivery'));--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_cash_check" CHECK ("type_code" <> '10' or "collection" = 'on_delivery');--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_check" CHECK (kind IN ('yape','plin','transfer','cash','pos','link','other'));--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_type_check" CHECK (case "kind"
        when 'yape' then "type_code" = '68' and "collection" = 'proof'
        when 'plin' then "type_code" = '68' and "collection" = 'proof'
        when 'transfer' then "type_code" = '30' and "collection" = 'proof'
        when 'cash' then "type_code" = '10' and "collection" = 'on_delivery'
        when 'pos' then "type_code" = '48' and "collection" = 'on_delivery'
        when 'link' then "collection" = 'link'
        else "collection" <> 'link' end);--> statement-breakpoint
ALTER TABLE "store_payment_method" ADD CONSTRAINT "store_payment_method_kind_data_check" CHECK (("kind" not in ('yape', 'plin') or ("phone" is not null and "holder" is not null))
        and ("kind" <> 'transfer' or ("bank_code" is not null and "account_number" is not null and "holder" is not null)));--> statement-breakpoint
ALTER TABLE "store_template_field" ADD CONSTRAINT "store_template_field_rubro_check" CHECK (rubro IN ('footwear','clothing','cosmetics','technology','home'));--> statement-breakpoint
ALTER TABLE "store_template_field" ADD CONSTRAINT "store_template_field_own_check" CHECK (("label" is null) = ("type" is null) and ("type" is null or type IN ('option','number','text','by_size','table','date')) and ("label" is null or char_length(btrim("label")) between 1 and 60) and ("label" is not null or ("options" is null and "columns" is null and "unit" is null)));--> statement-breakpoint
CREATE INDEX "bulk_load_open_touched_idx" ON "bulk_load" USING btree ("touched_at") WHERE "bulk_load"."state" = 'open';--> statement-breakpoint

-- 5. Funciones, la vista del saldo y reglas de acceso que llevan los valores escritos (se copia el cuerpo vigente y solo cambian los valores).
CREATE OR REPLACE FUNCTION stock_movement_apply() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  next_stock integer;
  gone timestamptz;
BEGIN
  SELECT removed_at INTO gone FROM product_variant
    WHERE id = NEW.variant_id AND store_id = NEW.store_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'la variante no es de esta tienda' USING ERRCODE = '23503';
  END IF;
  -- Una variante quitada ya no recibe ni vende; solo vuelve lo de una venta anulada o devuelta.
  IF gone IS NOT NULL AND NEW.kind NOT IN ('cancellation', 'return') THEN
    RAISE EXCEPTION 'la variante ya no se vende' USING ERRCODE = '23514',
      CONSTRAINT = 'stock_movement_removed_check';
  END IF;
  UPDATE product_variant SET stock = stock + NEW.quantity, updated_at = now()
    WHERE id = NEW.variant_id AND store_id = NEW.store_id
    RETURNING stock INTO next_stock;
  NEW.balance := next_stock;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION order_payment_step() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Revisar y deshacer no cambian lo anotado: el monto y la operación se corrigen aparte.
  IF OLD.status = 'to_confirm' AND NEW.status IN ('confirmed', 'mismatch')
    AND NEW.amount_cents = OLD.amount_cents AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    RETURN NEW;
  END IF;
  IF OLD.status = 'confirmed' AND OLD.kind = 'proof' AND NEW.status = 'to_confirm'
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL
    AND NEW.amount_cents = OLD.amount_cents AND NEW.operation IS NOT DISTINCT FROM OLD.operation THEN
    RETURN NEW;
  END IF;
  -- Corregir lo anotado: solo el monto y el número de operación de una captura por confirmar.
  IF OLD.status = 'to_confirm' AND NEW.status = 'to_confirm' AND OLD.kind = 'proof'
    AND NEW.kind = 'proof' AND NEW.amount_cents > 0
    AND NEW.note IS NOT DISTINCT FROM OLD.note
    AND NEW.reviewed_by IS NULL AND NEW.reviewed_at IS NULL THEN
    RETURN NEW;
  END IF;
  -- La mudanza al bucket de las clientas (ADR 0246): los bytes pasan a su clave, con la misma
  -- huella, y nada más cambia. La aplicación no puede (no tiene permiso sobre esas columnas).
  IF OLD.photo IS NOT NULL AND NEW.photo IS NULL AND OLD.photo_key IS NULL
    AND NEW.photo_key IS NOT NULL AND NEW.photo_sha256 = OLD.photo_sha256
    AND to_jsonb(NEW) - 'photo' - 'photo_key' = to_jsonb(OLD) - 'photo' - 'photo_key' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'un pago solo da los pasos de su revisión' USING ERRCODE = '23514',
    CONSTRAINT = 'order_payment_step_check';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION touch_bulk_load() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  load uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    load := OLD.load_id;
  ELSE
    load := NEW.load_id;
  END IF;
  UPDATE bulk_load SET touched_at = now()
    WHERE id = load AND state = 'open' AND touched_at < now();
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE VIEW "order_balance" WITH (security_invoker = true) AS
SELECT
  s.order_id,
  s.store_id,
  s.total_cents,
  s.confirmed_cents,
  s.pending_cents,
  CASE WHEN s.state = 'cancelled' THEN 0
    ELSE greatest(s.total_cents - (s.confirmed_cents - s.refunded_cents) - s.pending_cents, 0) END AS due_cents,
  greatest(s.confirmed_cents - s.refunded_cents - s.total_cents, 0) AS over_cents,
  (s.state <> 'cancelled' AND s.pending_cents = 0
    AND s.confirmed_cents - s.refunded_cents >= s.total_cents) AS paid,
  s.refunded_cents
FROM (
  SELECT
    o.id AS order_id,
    o.store_id,
    o.state,
    o.total_cents,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p
      WHERE p.order_id = o.id AND p.store_id = o.store_id AND p.status = 'confirmed'), 0)::integer AS confirmed_cents,
    coalesce((SELECT sum(p.amount_cents) FROM "order_payment" p
      WHERE p.order_id = o.id AND p.store_id = o.store_id AND p.status = 'to_confirm'), 0)::integer AS pending_cents,
    coalesce((SELECT sum(r.amount_cents) FROM "order_refund" r
      WHERE r.order_id = o.id AND r.store_id = o.store_id), 0)::integer AS refunded_cents
  FROM "sale_order" o
) s;--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_review ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_review ON order_payment FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'to_confirm')
  WITH CHECK (store_id = app_store_id() AND reviewed_by = app_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_agent_create ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_agent_create ON order_payment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent() OR (
      kind = 'proof' AND status = 'to_confirm' AND reviewed_by IS NULL
      AND EXISTS (SELECT 1 FROM sale_order o WHERE o.id = order_id AND o.created_by = app_user_id())
    )
  );--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_undo ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_undo ON order_payment FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'confirmed' AND kind = 'proof')
  WITH CHECK (store_id = app_store_id() AND status = 'to_confirm' AND reviewed_by IS NULL);--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_courier ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_courier ON order_payment AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    courier_id IS NULL
    OR (
      NOT app_is_agent() AND kind = 'on_delivery'
      AND EXISTS (
        SELECT 1 FROM sale_order o
        WHERE o.id = order_payment.order_id AND o.courier_id = order_payment.courier_id
      )
    )
  );--> statement-breakpoint
DROP POLICY IF EXISTS order_payment_correct ON order_payment;--> statement-breakpoint
CREATE POLICY order_payment_correct ON order_payment FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND status = 'to_confirm' AND kind = 'proof')
  WITH CHECK (store_id = app_store_id() AND status = 'to_confirm' AND reviewed_by IS NULL);--> statement-breakpoint
DROP POLICY IF EXISTS sale_order_agent_change ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_agent_change ON sale_order AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (NOT app_is_agent() OR (state = 'to_pay' AND created_by = app_user_id()))
  WITH CHECK (NOT app_is_agent() OR state IN ('to_pay', 'to_confirm', 'cancelled'));--> statement-breakpoint
DROP POLICY IF EXISTS sale_order_agent_create ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_agent_create ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    NOT app_is_agent() OR state = 'to_pay'
    OR (state = 'to_ship' AND payment_collection = 'on_delivery')
  );--> statement-breakpoint
DROP POLICY IF EXISTS sale_order_test_not_shipped ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_test_not_shipped ON sale_order AS RESTRICTIVE FOR UPDATE TO gestoria_app
  USING (true)
  WITH CHECK (NOT test OR state NOT IN ('on_the_way', 'delivered'));--> statement-breakpoint
DROP POLICY IF EXISTS sale_order_test_not_shipped_create ON sale_order;--> statement-breakpoint
CREATE POLICY sale_order_test_not_shipped_create ON sale_order AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (NOT test OR state NOT IN ('on_the_way', 'delivered'));--> statement-breakpoint
DROP POLICY IF EXISTS order_event_test_no_notice ON order_event;--> statement-breakpoint
CREATE POLICY order_event_test_no_notice ON order_event AS RESTRICTIVE FOR INSERT TO gestoria_app
  WITH CHECK (
    action <> 'notice'
    OR NOT EXISTS (SELECT 1 FROM sale_order o WHERE o.id = order_id AND o.test)
  );--> statement-breakpoint
DROP POLICY IF EXISTS cash_handover_payment_create ON cash_handover_payment;--> statement-breakpoint
CREATE POLICY cash_handover_payment_create ON cash_handover_payment FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND NOT app_is_agent()
    AND EXISTS (
      SELECT 1 FROM cash_handover h JOIN order_payment p ON p.id = cash_handover_payment.payment_id
      WHERE h.id = cash_handover_payment.handover_id AND h.store_id = cash_handover_payment.store_id
        AND h.received_by = app_user_id()
        AND p.store_id = cash_handover_payment.store_id AND p.kind = 'on_delivery'
        AND p.method_type = '10' AND p.status = 'confirmed'
        AND p.courier_id IS NOT DISTINCT FROM h.courier_id
    )
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_create ON bulk_load;--> statement-breakpoint
CREATE POLICY bulk_load_create ON bulk_load FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND state = 'open'
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_change ON bulk_load;--> statement-breakpoint
CREATE POLICY bulk_load_change ON bulk_load FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND state = 'open')
  WITH CHECK (store_id = app_store_id() AND finished_by = app_user_id() AND finished_at = now());--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_item_create ON bulk_load_item;--> statement-breakpoint
CREATE POLICY bulk_load_item_create ON bulk_load_item FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id()
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_item_change ON bulk_load_item;--> statement-breakpoint
CREATE POLICY bulk_load_item_change ON bulk_load_item FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id())
  WITH CHECK (
    store_id = app_store_id()
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_item_remove ON bulk_load_item;--> statement-breakpoint
CREATE POLICY bulk_load_item_remove ON bulk_load_item FOR DELETE TO gestoria_app
  USING (
    store_id = app_store_id()
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_photo_change ON bulk_load_photo;--> statement-breakpoint
CREATE POLICY bulk_load_photo_change ON bulk_load_photo FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id())
  WITH CHECK (
    store_id = app_store_id()
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS bulk_load_photo_create ON bulk_load_photo;--> statement-breakpoint
CREATE POLICY bulk_load_photo_create ON bulk_load_photo FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND starts_with(object_key, 'stores/' || app_store_id()::text || '/')
    AND EXISTS (SELECT 1 FROM bulk_load l WHERE l.id = load_id AND l.state = 'open')
  );--> statement-breakpoint
DROP POLICY IF EXISTS ai_look_create ON ai_look;--> statement-breakpoint
CREATE POLICY ai_look_create ON ai_look FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND requested_by = app_user_id() AND requested_at = now()
    AND state = 'looking' AND finished_at IS NULL AND cost_micros IS NULL
  );--> statement-breakpoint
DROP POLICY IF EXISTS ai_look_change ON ai_look;--> statement-breakpoint
CREATE POLICY ai_look_change ON ai_look FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND state = 'looking')
  WITH CHECK (store_id = app_store_id() AND state <> 'looking');--> statement-breakpoint
DROP POLICY IF EXISTS ai_proposal_create ON ai_proposal;--> statement-breakpoint
CREATE POLICY ai_proposal_create ON ai_proposal FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND created_by = app_user_id() AND created_at = now()
    AND state = 'proposed' AND decided_by IS NULL AND applied_value IS NULL
  );--> statement-breakpoint
DROP POLICY IF EXISTS ai_proposal_change ON ai_proposal;--> statement-breakpoint
CREATE POLICY ai_proposal_change ON ai_proposal FOR UPDATE TO gestoria_app
  USING (store_id = app_store_id() AND state = 'proposed')
  WITH CHECK (
    store_id = app_store_id()
    AND (state = 'proposed' OR (decided_by = app_user_id() AND decided_at = now()))
  );--> statement-breakpoint
DROP POLICY IF EXISTS contract_outbox_create ON contract_outbox;--> statement-breakpoint
CREATE POLICY contract_outbox_create ON contract_outbox FOR INSERT TO gestoria_app
  WITH CHECK (
    store_id = app_store_id() AND sent_at IS NULL AND attempts = 0
    AND (
      (type = 'uso.contado') = app_is_agent()
      OR (
        type = 'uso.contado' AND NOT app_is_agent()
        AND payload -> 'data' ->> 'kind' = 'ia_fotos'
        AND EXISTS (
          SELECT 1 FROM ai_look l
          WHERE l.id = contract_outbox.id
            AND l.store_id = contract_outbox.store_id
            AND l.id::text = contract_outbox.payload -> 'data' ->> 'look'
            AND l.photos::text = contract_outbox.payload -> 'data' ->> 'photos'
            AND l.requested_by = app_user_id()
            AND l.state <> 'looking'
        )
      )
    )
  );--> statement-breakpoint
