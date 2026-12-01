CREATE TABLE "store_whatsapp_notice" (
	"store_id" uuid NOT NULL,
	"notice" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"custom_body" text,
	"version" integer DEFAULT 0 NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_whatsapp_notice_pkey" PRIMARY KEY("store_id","notice"),
	CONSTRAINT "store_whatsapp_notice_kind_check" CHECK (notice IN ('confirmed','payment','shipped','delivered')),
	CONSTRAINT "store_whatsapp_notice_body_check" CHECK ("store_whatsapp_notice"."custom_body" is null or char_length("store_whatsapp_notice"."custom_body") between 10 and 600),
	CONSTRAINT "store_whatsapp_notice_version_check" CHECK ("store_whatsapp_notice"."version" >= 0)
);
--> statement-breakpoint
CREATE TABLE "store_whatsapp_profile" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"ice_breakers" text[],
	"applied_at" timestamp with time zone,
	"problem" text,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_whatsapp_profile_ice_check" CHECK ("store_whatsapp_profile"."ice_breakers" is null or (cardinality("store_whatsapp_profile"."ice_breakers") <= 4 and array_position("store_whatsapp_profile"."ice_breakers", null) is null)),
	CONSTRAINT "store_whatsapp_profile_problem_check" CHECK ("store_whatsapp_profile"."problem" is null or char_length("store_whatsapp_profile"."problem") <= 300)
);
--> statement-breakpoint
ALTER TABLE "push_choice" DROP CONSTRAINT "push_choice_kinds_check";--> statement-breakpoint
ALTER TABLE "push_choice" ADD COLUMN "whatsapp_lost_seen" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD COLUMN "connected_with" text DEFAULT 'keys' NOT NULL;--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD COLUMN "business_app" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD COLUMN "token_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD COLUMN "lost_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD COLUMN "lost_reason" text;--> statement-breakpoint
ALTER TABLE "store_whatsapp_notice" ADD CONSTRAINT "store_whatsapp_notice_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_whatsapp_profile" ADD CONSTRAINT "store_whatsapp_profile_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_choice" ADD CONSTRAINT "push_choice_kinds_check" CHECK ("push_choice"."kinds" is null or "push_choice"."kinds" <@ array['payments','chats','undelivered','sofi_order','money','questions','team','whatsapp']::text[]);--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD CONSTRAINT "store_whatsapp_with_check" CHECK (connected_with IN ('facebook','keys'));--> statement-breakpoint
ALTER TABLE "store_whatsapp" ADD CONSTRAINT "store_whatsapp_lost_check" CHECK (("store_whatsapp"."lost_at" is null) = ("store_whatsapp"."lost_reason" is null) and ("store_whatsapp"."lost_reason" is null or lost_reason in ('access_removed','disconnected_in_app','primary_inactivity','companion_inactivity','business_downgrade','number_changed','re_registered','token','unknown')));
--> statement-breakpoint
-- Lienzo «WhatsApp: lo que nos falta». Volver a conectar reemplaza todo lo del número (también
-- limpia «Se cayó»): lo hace quien cambia la configuración, a su nombre. La caída la anota el
-- sistema con el dueño de la base.
GRANT UPDATE (connected_with, business_app, token_expires_at, lost_at, lost_reason) ON TABLE store_whatsapp TO gestoria_app;--> statement-breakpoint
-- El perfil, las frases y los avisos del pedido son de la tienda: los cambia quien tiene la
-- configuración, a su nombre; el agente no los toca.
GRANT SELECT, INSERT ON TABLE store_whatsapp_profile TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (ice_breakers, applied_at, problem, updated_by, updated_at) ON TABLE store_whatsapp_profile TO gestoria_app;--> statement-breakpoint
ALTER TABLE store_whatsapp_profile ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_whatsapp_profile_store ON store_whatsapp_profile FOR ALL TO gestoria_app
  USING (store_id = app_store_id())
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id());--> statement-breakpoint
CREATE POLICY store_whatsapp_profile_agent ON store_whatsapp_profile AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (NOT app_is_agent()) WITH CHECK (NOT app_is_agent());--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE store_whatsapp_notice TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (enabled, custom_body, version, updated_by, updated_at) ON TABLE store_whatsapp_notice TO gestoria_app;--> statement-breakpoint
ALTER TABLE store_whatsapp_notice ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY store_whatsapp_notice_store ON store_whatsapp_notice FOR ALL TO gestoria_app
  USING (store_id = app_store_id())
  WITH CHECK (store_id = app_store_id() AND updated_by = app_user_id());--> statement-breakpoint
CREATE POLICY store_whatsapp_notice_agent ON store_whatsapp_notice AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (NOT app_is_agent()) WITH CHECK (NOT app_is_agent());
--> statement-breakpoint
-- El repartidor no ve nada de esto (como toda tabla con reglas).
CREATE POLICY store_whatsapp_profile_courier ON store_whatsapp_profile AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);--> statement-breakpoint
CREATE POLICY store_whatsapp_notice_courier ON store_whatsapp_notice AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);
