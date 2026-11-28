-- Lo que se vio en la foto de la clienta («¿Tienen esto?», mesa «Imágenes en gestorIA»).
CREATE TABLE "conversation_photo_look" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"photo_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"product_id" uuid,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_photo_look_kind_check" CHECK (kind IN ('pago','producto','ninguno','no_se_pudo')),
	CONSTRAINT "conversation_photo_look_product_check" CHECK (("conversation_photo_look"."kind" = 'producto') = ("conversation_photo_look"."product_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "conversation_photo" ADD CONSTRAINT "conversation_photo_store_id_key" UNIQUE("store_id","id");--> statement-breakpoint
ALTER TABLE "conversation_photo_look" ADD CONSTRAINT "conversation_photo_look_photo_fkey" FOREIGN KEY ("store_id","photo_id") REFERENCES "public"."conversation_photo"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_photo_look_photo_uidx" ON "conversation_photo_look" USING btree ("photo_id");