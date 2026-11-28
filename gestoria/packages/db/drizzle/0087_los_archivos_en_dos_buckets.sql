-- Los archivos de gestorIA en dos buckets, según de quién es el dato (ADR 0246): el de la tienda
-- (`gestoria`) y el de las clientas (`gestoria-attachments`). Lo que todavía guardaba bytes en la
-- base pasa a guardar su clave: el logo y la portada (`store_image`), el QR (`store_payment_qr`),
-- la captura del pago (`order_payment.photo_key`) y la foto de la clienta (`conversation_photo`).
-- Los bytes de antes quedan por ahora: la imagen anterior del servidor los lee mientras se cambia,
-- y el servidor nuevo los muda solo al arrancar (`moveStoredFiles`) y los deja vacíos. Cada fila
-- tiene una sola de las dos: bytes o clave.
--
-- La huella de la captura (`photo_sha256`) dejaba de calcularse sola sin los bytes: pasa a columna
-- normal (conserva lo calculado y su índice) y la calcula el servidor; la base pide que toda
-- captura la tenga. La foto de la clienta lleva la suya (`sha256`), para saber sin bajarla si ya
-- se anotó como pago.
--
-- Las claves que ya estaban, en español, pasan al inglés (como las rutas de la API, #777):
-- `tiendas/` → `stores/`, `productos` → `products`, `fotos` → `photos`, `cargas` → `imports` y
-- `sin-fondo` → `cutouts`. Los archivos de esas claves estaban en `gestoria-medios`, que ya no
-- existe: no hay nada que copiar (todavía no hay tiendas de verdad, solo la demo).
ALTER TABLE "conversation_photo" DROP CONSTRAINT "conversation_photo_size_check";--> statement-breakpoint
ALTER TABLE "order_payment" DROP CONSTRAINT "order_payment_photo_check";--> statement-breakpoint
ALTER TABLE "store_image" DROP CONSTRAINT "store_image_size_check";--> statement-breakpoint
ALTER TABLE "store_payment_qr" DROP CONSTRAINT "store_payment_qr_size_check";--> statement-breakpoint
ALTER TABLE "conversation_photo" ALTER COLUMN "data" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "order_payment" ALTER COLUMN "photo_sha256" DROP EXPRESSION;--> statement-breakpoint
ALTER TABLE "store_image" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "store_payment_qr" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_photo" ADD COLUMN "object_key" text;--> statement-breakpoint
ALTER TABLE "conversation_photo" ADD COLUMN "sha256" "bytea";--> statement-breakpoint
-- La huella de las fotos que ya están, antes de pedirla: después la calcula el servidor.
UPDATE "conversation_photo" SET "sha256" = sha256("data");--> statement-breakpoint
ALTER TABLE "conversation_photo" ALTER COLUMN "sha256" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "order_payment" ADD COLUMN "photo_key" text;--> statement-breakpoint
ALTER TABLE "store_image" ADD COLUMN "object_key" text;--> statement-breakpoint
ALTER TABLE "store_payment_qr" ADD COLUMN "object_key" text;--> statement-breakpoint
ALTER TABLE "conversation_photo" ADD CONSTRAINT "conversation_photo_where_check" CHECK (("conversation_photo"."data" is null) <> ("conversation_photo"."object_key" is null) and ("conversation_photo"."object_key" is null or "conversation_photo"."object_key" ~ '^[a-z0-9/-]{1,200}$') and octet_length("conversation_photo"."sha256") = 32);--> statement-breakpoint
ALTER TABLE "conversation_photo" ADD CONSTRAINT "conversation_photo_size_check" CHECK ("conversation_photo"."data" is null or octet_length("conversation_photo"."data") between 1 and 1500000);--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_photo_check" CHECK (("order_payment"."photo" is null and "order_payment"."photo_key" is null) = ("order_payment"."photo_type" is null) and not ("order_payment"."photo" is not null and "order_payment"."photo_key" is not null) and ("order_payment"."photo_sha256" is null) = ("order_payment"."photo_type" is null) and ("order_payment"."photo_sha256" is null or octet_length("order_payment"."photo_sha256") = 32) and ("order_payment"."photo_type" is null or photo_type IN ('image/jpeg','image/png','image/webp')) and ("order_payment"."photo" is null or octet_length("order_payment"."photo") between 1 and 1500000) and ("order_payment"."photo_key" is null or "order_payment"."photo_key" ~ '^[a-z0-9/-]{1,200}$'));--> statement-breakpoint
ALTER TABLE "store_image" ADD CONSTRAINT "store_image_where_check" CHECK (("store_image"."content" is null) <> ("store_image"."object_key" is null) and ("store_image"."object_key" is null or "store_image"."object_key" ~ '^[a-z0-9/-]{1,200}$'));--> statement-breakpoint
ALTER TABLE "store_image" ADD CONSTRAINT "store_image_size_check" CHECK ("store_image"."content" is null or octet_length("store_image"."content") between 1 and 1500000);--> statement-breakpoint
ALTER TABLE "store_payment_qr" ADD CONSTRAINT "store_payment_qr_where_check" CHECK (("store_payment_qr"."content" is null) <> ("store_payment_qr"."object_key" is null) and ("store_payment_qr"."object_key" is null or "store_payment_qr"."object_key" ~ '^[a-z0-9/-]{1,200}$'));--> statement-breakpoint
ALTER TABLE "store_payment_qr" ADD CONSTRAINT "store_payment_qr_size_check" CHECK ("store_payment_qr"."content" is null or octet_length("store_payment_qr"."content") between 1 and 1500000);--> statement-breakpoint
UPDATE "product_photo" SET "object_key" = replace(replace(replace(regexp_replace("object_key", '^tiendas/', 'stores/'), '/productos/', '/products/'), '/cargas/', '/imports/'), '/fotos/', '/photos/') WHERE "object_key" LIKE 'tiendas/%';--> statement-breakpoint
UPDATE "product_video" SET "object_key" = replace(regexp_replace("object_key", '^tiendas/', 'stores/'), '/productos/', '/products/') WHERE "object_key" LIKE 'tiendas/%';--> statement-breakpoint
UPDATE "bulk_load_photo" SET "object_key" = replace(replace(regexp_replace("object_key", '^tiendas/', 'stores/'), '/cargas/', '/imports/'), '/fotos/', '/photos/') WHERE "object_key" LIKE 'tiendas/%';--> statement-breakpoint
-- Lo que quedaba por borrar de `gestoria-medios` ya no está en ningún bucket.
DELETE FROM "media_trash" WHERE "object_key" LIKE 'tiendas/%';