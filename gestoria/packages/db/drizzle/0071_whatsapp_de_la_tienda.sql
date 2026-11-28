-- El WhatsApp de la tienda (B2): el número conectado, la conversación y el mensaje con su id del
-- canal, la foto que manda la clienta y cómo salió cada mensaje por WhatsApp.
CREATE TABLE "conversation_photo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"content_type" text NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_photo_type_check" CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
	CONSTRAINT "conversation_photo_size_check" CHECK (octet_length("conversation_photo"."data") between 1 and 1500000)
);
--> statement-breakpoint
CREATE TABLE "store_whatsapp" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"phone_number_id" text NOT NULL,
	"waba_id" text NOT NULL,
	"display_number" text NOT NULL,
	"verified_name" text,
	"access_token_enc" text NOT NULL,
	"hint" text NOT NULL,
	"connected_by" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_whatsapp_ids_check" CHECK ("store_whatsapp"."phone_number_id" ~ '^[0-9]{5,30}$' and "store_whatsapp"."waba_id" ~ '^[0-9]{5,30}$'),
	CONSTRAINT "store_whatsapp_texts_check" CHECK (char_length("store_whatsapp"."display_number") between 1 and 40 and ("store_whatsapp"."verified_name" is null or char_length("store_whatsapp"."verified_name") between 1 and 200) and char_length("store_whatsapp"."hint") between 1 and 8)
);
--> statement-breakpoint
CREATE TABLE "whatsapp_send" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"state" text NOT NULL,
	"external_id" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_send_state_check" CHECK (state IN ('enviando','enviado','rechazado','en_duda','fuera_de_plazo')),
	CONSTRAINT "whatsapp_send_texts_check" CHECK (("whatsapp_send"."external_id" is null or char_length("whatsapp_send"."external_id") between 1 and 200) and ("whatsapp_send"."error" is null or char_length("whatsapp_send"."error") <= 500))
);
--> statement-breakpoint
ALTER TABLE "store_event" DROP CONSTRAINT "store_event_action_check";--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "external_thread_id" text;--> statement-breakpoint
ALTER TABLE "conversation_message" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_store_id_key" UNIQUE("store_id","id");--> statement-breakpoint
ALTER TABLE "conversation_photo" ADD CONSTRAINT "conversation_photo_message_fkey" FOREIGN KEY ("store_id","message_id") REFERENCES "public"."conversation_message"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD CONSTRAINT "store_whatsapp_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_send" ADD CONSTRAINT "whatsapp_send_message_fkey" FOREIGN KEY ("store_id","message_id") REFERENCES "public"."conversation_message"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_photo_message_uidx" ON "conversation_photo" USING btree ("message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "store_whatsapp_number_uidx" ON "store_whatsapp" USING btree ("phone_number_id");--> statement-breakpoint
CREATE INDEX "whatsapp_send_store_idx" ON "whatsapp_send" USING btree ("store_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_thread_uidx" ON "conversation" USING btree ("store_id","channel","external_thread_id") WHERE external_thread_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_message_external_uidx" ON "conversation_message" USING btree ("store_id","external_id") WHERE external_id is not null;--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_thread_check" CHECK ("conversation"."external_thread_id" is null or (char_length("conversation"."external_thread_id") between 1 and 200 and "conversation"."channel" <> 'prueba'));--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_external_check" CHECK ("conversation_message"."external_id" is null or (char_length("conversation_message"."external_id") between 1 and 200 and "conversation_message"."author" = 'cliente'));--> statement-breakpoint
ALTER TABLE "store_event" ADD CONSTRAINT "store_event_action_check" CHECK (action IN ('tienda.creada','invitacion.creada','invitacion.anulada','invitacion.aceptada','invitacion.enviada','equipo.rol','equipo.quitado','cuenta.cerrada','configuracion.pago','configuracion.entrega','catalogo.producto','catalogo.hoja','configuracion.sofi','soporte.pedido','soporte.aceptado','soporte.rechazado','soporte.quitado','soporte.entro','soporte.salio','configuracion.tienda','configuracion.marca','catalogo.plantilla','repartidor.agregado','repartidor.cambiado','repartidor.quitado','configuracion.whatsapp'));