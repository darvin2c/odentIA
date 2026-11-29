-- Argos hace el marketing solo: lo que pone la tienda, las tarifas de Meta, los encargos a Sofi,
-- «Dura unos … días» del producto y el encargo del pedido que vendió una campaña.
-- El costo sin tarifa se guarda como null (no se sabe), no como 0; `waits_for` dice por qué esperó
-- el sí la última vez y `end_reason`, por qué terminó. Las campañas escriben su primer mensaje como
-- un seguimiento de Sofi (con el id de su encargo).
CREATE TABLE "argos_action_setting" (
	"store_id" uuid NOT NULL,
	"action" text NOT NULL,
	"mode" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "argos_action_setting_store_id_action_pk" PRIMARY KEY("store_id","action"),
	CONSTRAINT "argos_action_setting_action_check" CHECK (action IN ('carrito','combina','recompra','cumpleanos','vip','recuperar','despertar','nuevo','liquidacion')),
	CONSTRAINT "argos_action_setting_mode_check" CHECK (mode IN ('solo','permiso','pausa'))
);
--> statement-breakpoint
CREATE TABLE "argos_brief" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"conversation_id" uuid,
	"action" text NOT NULL,
	"ref" text NOT NULL,
	"week_of" date NOT NULL,
	"reason" text NOT NULL,
	"offer" jsonb NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"dont" text[] DEFAULT '{}'::text[] NOT NULL,
	"state" text DEFAULT 'planeado' NOT NULL,
	"message_id" uuid,
	"template" text,
	"cost_micros" bigint DEFAULT 0,
	"send_state" text,
	"sent_at" timestamp with time zone,
	"waits_for" text,
	"end_reason" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "argos_brief_store_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "argos_brief_action_check" CHECK (action IN ('carrito','combina','recompra','cumpleanos','vip','recuperar','despertar','nuevo','liquidacion')),
	CONSTRAINT "argos_brief_state_check" CHECK (state IN ('planeado','espera_permiso','espera_presupuesto','escrito','cerrado','descartado')),
	CONSTRAINT "argos_brief_send_check" CHECK (("argos_brief"."send_state" is null or send_state IN ('en_cola','enviado','entregado','leido','fallido')) and ("argos_brief"."state" in ('escrito','cerrado') or "argos_brief"."message_id" is null) and ("argos_brief"."sent_at" is null or "argos_brief"."send_state" in ('enviado','entregado','leido'))),
	CONSTRAINT "argos_brief_texts_check" CHECK (char_length(btrim("argos_brief"."reason")) between 3 and 300 and char_length("argos_brief"."ref") between 1 and 80 and cardinality("argos_brief"."dont") <= 8 and "argos_brief"."cost_micros" >= 0 and jsonb_typeof("argos_brief"."offer") = 'object'),
	CONSTRAINT "argos_brief_wait_check" CHECK (("argos_brief"."waits_for" is null or waits_for IN ('permiso','presupuesto')) and ("argos_brief"."end_reason" is null or char_length(btrim("argos_brief"."end_reason")) between 3 and 200)),
	CONSTRAINT "argos_brief_decided_check" CHECK (("argos_brief"."decided_at" is null) = ("argos_brief"."decided_by" is null))
);
--> statement-breakpoint
CREATE TABLE "argos_settings" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"week_cap" smallint DEFAULT 1 NOT NULL,
	"month_cap" smallint DEFAULT 4 NOT NULL,
	"meta_budget_cents" integer DEFAULT 3000 NOT NULL,
	"budget_extra_cents" integer DEFAULT 0 NOT NULL,
	"budget_month" date,
	"from_hour" smallint DEFAULT 10 NOT NULL,
	"until_hour" smallint DEFAULT 19 NOT NULL,
	"days" smallint[] DEFAULT '{1,2,3,4,5,6}'::smallint[] NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "argos_settings_numbers_check" CHECK ("argos_settings"."week_cap" between 0 and 7 and "argos_settings"."month_cap" between 0 and 31 and "argos_settings"."week_cap" <= "argos_settings"."month_cap" and "argos_settings"."meta_budget_cents" between 0 and 10000000 and "argos_settings"."budget_extra_cents" >= 0 and "argos_settings"."from_hour" between 0 and 23 and "argos_settings"."until_hour" between 1 and 24 and "argos_settings"."from_hour" < "argos_settings"."until_hour" and cardinality("argos_settings"."days") between 1 and 7 and "argos_settings"."days" <@ '{1,2,3,4,5,6,7}'::smallint[])
);
--> statement-breakpoint
CREATE TABLE "meta_rate" (
	"country" text NOT NULL,
	"category" text NOT NULL,
	"currency" text NOT NULL,
	"rate_micros" bigint NOT NULL,
	"valid_from" date NOT NULL,
	CONSTRAINT "meta_rate_country_category_currency_valid_from_pk" PRIMARY KEY("country","category","currency","valid_from"),
	CONSTRAINT "meta_rate_category_check" CHECK (category IN ('marketing','utility','service')),
	CONSTRAINT "meta_rate_codes_check" CHECK ("meta_rate"."country" ~ '^[A-Z]{2}$' and "meta_rate"."currency" ~ '^[A-Z]{3}$' and "meta_rate"."rate_micros" >= 0)
);
--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_follow_check";--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "lasts_days" smallint;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "argos_brief_id" uuid;--> statement-breakpoint
ALTER TABLE "argos_action_setting" ADD CONSTRAINT "argos_action_setting_store_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_customer_fkey" FOREIGN KEY ("store_id","customer_id") REFERENCES "public"."customer"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_conversation_fkey" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."conversation"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "argos_settings" ADD CONSTRAINT "argos_settings_store_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "argos_brief_once_uidx" ON "argos_brief" USING btree ("store_id","customer_id","action","ref");--> statement-breakpoint
CREATE INDEX "argos_brief_week_idx" ON "argos_brief" USING btree ("store_id","week_of","state");--> statement-breakpoint
CREATE INDEX "argos_brief_conversation_idx" ON "argos_brief" USING btree ("store_id","conversation_id","created_at");--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_follow_check" CHECK (("conversation_message"."follow_up" is null) = ("conversation_message"."follow_up_ref" is null) and ("conversation_message"."follow_up" is null or (follow_up IN ('pago','gracias','volvio','volver','carrito','combina','recompra','cumpleanos','vip','recuperar','despertar','nuevo','liquidacion') and "conversation_message"."author" = 'sofi')));--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_lasts_check" CHECK ("product"."lasts_days" is null or "product"."lasts_days" between 1 and 730);
