CREATE TABLE "store_demo_build" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"currency" text NOT NULL,
	"country" text,
	"presenter_user_id" text NOT NULL,
	"presenter_name" text NOT NULL,
	"presenter_email" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"step" text,
	"done" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 1 NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"heartbeat_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_demo_build_kind_check" CHECK (kind IN ('footwear','clothing','beauty')),
	CONSTRAINT "store_demo_build_state_check" CHECK (state IN ('pending','building','ready','failed')),
	CONSTRAINT "store_demo_build_progress_check" CHECK ("store_demo_build"."done" between 0 and "store_demo_build"."total" and "store_demo_build"."total" between 1 and 20)
);
--> statement-breakpoint
ALTER TABLE "contract_outbox" DROP CONSTRAINT "contract_outbox_type_check";--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "demo_kind" text;--> statement-breakpoint
CREATE INDEX "store_demo_build_state_idx" ON "store_demo_build" USING btree ("state","created_at");--> statement-breakpoint
ALTER TABLE "contract_outbox" ADD CONSTRAINT "contract_outbox_type_check" CHECK (type IN ('account.opened','usage.counted','support.requested','payment.receipt','team.changed','demo.progress'));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_demo_kind_check" CHECK (demo_kind IN ('footwear','clothing','beauty'));--> statement-breakpoint
-- Una tienda de demo la marca solo el sistema (ADR 0254): la aplicación no crea una con su tipo.
DROP POLICY store_create ON store;--> statement-breakpoint
CREATE POLICY store_create ON store FOR INSERT TO gestoria_app
  WITH CHECK (id = app_store_id() AND created_by = app_user_id() AND demo_kind IS NULL);
--> statement-breakpoint
-- Nace cerrada (ADR 0203): con reglas y sin ninguna para la aplicación, solo la toca el dueño.
ALTER TABLE store_demo_build ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Y cerrada también en el modo repartidor, como toda tabla con reglas.
CREATE POLICY store_demo_build_courier_closed ON store_demo_build AS RESTRICTIVE FOR ALL TO gestoria_app
  USING (app_courier_id() IS NULL) WITH CHECK (app_courier_id() IS NULL);
