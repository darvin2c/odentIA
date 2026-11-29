-- Las fotos de un cambio o una devolución salen de la base (ADR 0246). Son de la clienta: van al
-- bucket de las clientas, en la carpeta de la clienta del pedido, y la fila guarda solo su clave
-- (`photo_key`), como la captura de un pago.
--
-- La tabla nació en esta serie y nunca llegó a producción: no hay fotos que mudar. Si una base de
-- desarrollo ya la tenía con bytes, sus filas se descartan (la demo se siembra otra vez) en vez de
-- dejar fotos sin clave.
DELETE FROM "return_case_photo";--> statement-breakpoint
ALTER TABLE "return_case_photo" DROP CONSTRAINT "return_case_photo_check";--> statement-breakpoint
ALTER TABLE "return_case_photo" DROP COLUMN "photo";--> statement-breakpoint
ALTER TABLE "return_case_photo" ADD COLUMN "photo_key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "return_case_photo" ADD CONSTRAINT "return_case_photo_check" CHECK (kind IN ('falla','recojo') and photo_type IN ('image/jpeg','image/png','image/webp') and "return_case_photo"."photo_key" ~ '^[a-z0-9/-]{1,200}$');
