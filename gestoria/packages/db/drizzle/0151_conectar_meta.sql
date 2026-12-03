CREATE TABLE "social_login" (
	"nonce" text PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"channel" text NOT NULL,
	"publish" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"code_enc" text,
	"finish_id" uuid,
	CONSTRAINT "social_login_channel_check" CHECK (channel IN ('instagram','messenger'))
);
--> statement-breakpoint
CREATE TABLE "social_page_selection" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"pages_enc" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "store_whatsapp" DROP CONSTRAINT "store_whatsapp_lost_check";--> statement-breakpoint
ALTER TABLE "social_connection" ADD COLUMN "via" text DEFAULT 'facebook' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_connection" ADD COLUMN "connected_with" text DEFAULT 'own_app' NOT NULL;--> statement-breakpoint
ALTER TABLE "social_connection" ADD COLUMN "token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "social_connection" ADD COLUMN "lost_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "social_connection" ADD COLUMN "lost_reason" text;--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD COLUMN "registration_pin_enc" text;--> statement-breakpoint
ALTER TABLE "social_login" ADD CONSTRAINT "social_login_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_page_selection" ADD CONSTRAINT "social_page_selection_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "social_login_finish_uidx" ON "social_login" USING btree ("finish_id");--> statement-breakpoint
CREATE INDEX "social_login_expires_idx" ON "social_login" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "social_page_selection_expires_idx" ON "social_page_selection" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "social_connection" ADD CONSTRAINT "social_connection_via_check" CHECK (via IN ('instagram','facebook'));--> statement-breakpoint
ALTER TABLE "social_connection" ADD CONSTRAINT "social_connection_with_check" CHECK (connected_with IN ('button','own_app'));--> statement-breakpoint
ALTER TABLE "social_connection" ADD CONSTRAINT "social_connection_lost_check" CHECK (("social_connection"."lost_at" is null) = ("social_connection"."lost_reason" is null) and ("social_connection"."lost_reason" is null or lost_reason in ('token','password_changed','permission_removed','not_admin','restricted','checkpoint','app_removed')));--> statement-breakpoint
ALTER TABLE "social_connection" ADD CONSTRAINT "social_connection_via_channel_check" CHECK ("social_connection"."channel" = 'instagram' or "social_connection"."via" = 'facebook');--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD CONSTRAINT "store_whatsapp_lost_check" CHECK (("store_whatsapp"."lost_at" is null) = ("store_whatsapp"."lost_reason" is null) and ("store_whatsapp"."lost_reason" is null or lost_reason in ('access_removed','disconnected_in_app','primary_inactivity','companion_inactivity','business_downgrade','number_changed','re_registered','token','unknown','not_registered')));--> statement-breakpoint
-- Lienzo «Conectar WhatsApp, Instagram y Messenger». Las conexiones de antes se hicieron pegando
-- las claves de la página: por Facebook y con la app propia (lo dicen los valores por omisión).
-- Volver a conectar reemplaza todo de la línea (también limpia «Se cayó»): lo hace quien cambia la
-- configuración, a su nombre. La caída y la clave renovada las anota el sistema con el dueño.
GRANT UPDATE (via, connected_with, token_expires_at, lost_at, lost_reason) ON social_connection TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (registration_pin_enc) ON TABLE store_whatsapp TO gestoria_app;--> statement-breakpoint
-- La vuelta de Meta y las páginas por elegir: solo el sistema (la vuelta llega sin sesión y la
-- lista lleva las claves de las páginas). La aplicación no las lee ni las escribe.
ALTER TABLE social_login ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE social_page_selection ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY social_login_courier ON social_login AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY social_page_selection_courier ON social_page_selection AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);
