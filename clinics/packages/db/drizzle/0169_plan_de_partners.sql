CREATE TABLE "admin"."saas_partner_plan" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"first_payment_bps" integer NOT NULL,
	"monthly_bps" integer NOT NULL,
	"upline_share_bps" integer NOT NULL,
	"upline_levels" integer NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saas_partner_plan_values_check" CHECK ("admin"."saas_partner_plan"."first_payment_bps" BETWEEN 0 AND 10000 AND "admin"."saas_partner_plan"."monthly_bps" BETWEEN 0 AND 10000 AND "admin"."saas_partner_plan"."upline_share_bps" BETWEEN 0 AND 10000 AND "admin"."saas_partner_plan"."upline_levels" BETWEEN 0 AND 10)
);
--> statement-breakpoint
CREATE TABLE "admin"."saas_reward_achievement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seller_id" uuid NOT NULL,
	"level_id" uuid NOT NULL,
	"reached_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	"delivered_by" text,
	CONSTRAINT "saas_reward_achievement_seller_level_uidx" UNIQUE("seller_id","level_id")
);
--> statement-breakpoint
CREATE TABLE "admin"."saas_reward_level" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"gift" text NOT NULL,
	"min_billing_cents" integer NOT NULL,
	"min_clients" integer,
	"min_partners" integer,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saas_reward_level_values_check" CHECK ("admin"."saas_reward_level"."min_billing_cents" >= 0 AND ("admin"."saas_reward_level"."min_clients" IS NULL OR "admin"."saas_reward_level"."min_clients" >= 0) AND ("admin"."saas_reward_level"."min_partners" IS NULL OR "admin"."saas_reward_level"."min_partners" >= 0) AND length("admin"."saas_reward_level"."name") BETWEEN 1 AND 60 AND length("admin"."saas_reward_level"."gift") BETWEEN 1 AND 120)
);
--> statement-breakpoint
ALTER TABLE "admin"."saas_seller_commission" DROP CONSTRAINT "saas_seller_commission_payment_uidx";--> statement-breakpoint
ALTER TABLE "admin"."saas_seller" ADD COLUMN "parent_seller_id" uuid;--> statement-breakpoint
ALTER TABLE "admin"."saas_seller" ADD COLUMN "invite_code" text;--> statement-breakpoint
ALTER TABLE "admin"."saas_seller" ADD COLUMN "pending_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin"."saas_seller_commission" ADD COLUMN "tier" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "admin"."saas_seller_commission" ADD COLUMN "first_payment" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "saas_subscription" ADD COLUMN "seller_plan" text;--> statement-breakpoint
ALTER TABLE "admin"."saas_partner_plan" ADD CONSTRAINT "saas_partner_plan_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_reward_achievement" ADD CONSTRAINT "saas_reward_achievement_seller_fkey" FOREIGN KEY ("seller_id") REFERENCES "admin"."saas_seller"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_reward_achievement" ADD CONSTRAINT "saas_reward_achievement_level_fkey" FOREIGN KEY ("level_id") REFERENCES "admin"."saas_reward_level"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_reward_achievement" ADD CONSTRAINT "saas_reward_achievement_delivered_by_fkey" FOREIGN KEY ("delivered_by") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_seller" ADD CONSTRAINT "saas_seller_parent_fkey" FOREIGN KEY ("parent_seller_id") REFERENCES "admin"."saas_seller"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin"."saas_seller" ADD CONSTRAINT "saas_seller_invite_code_uidx" UNIQUE("invite_code");--> statement-breakpoint
ALTER TABLE "admin"."saas_seller_commission" ADD CONSTRAINT "saas_seller_commission_payment_tier_uidx" UNIQUE("payment_id","tier");--> statement-breakpoint
ALTER TABLE "admin"."saas_seller" ADD CONSTRAINT "saas_seller_parent_check" CHECK ("admin"."saas_seller"."parent_seller_id" IS NULL OR "admin"."saas_seller"."parent_seller_id" <> "admin"."saas_seller"."id");--> statement-breakpoint
ALTER TABLE "admin"."saas_seller_commission" ADD CONSTRAINT "saas_seller_commission_tier_check" CHECK ("admin"."saas_seller_commission"."tier" BETWEEN 0 AND 10);--> statement-breakpoint
-- El plan de partners con que arranca (lienzo aprobado el 2026-12-08): la administración lo cambia después.
INSERT INTO "admin"."saas_partner_plan" ("first_payment_bps", "monthly_bps", "upline_share_bps", "upline_levels") VALUES (10000, 2000, 5000, 3);--> statement-breakpoint
INSERT INTO "admin"."saas_reward_level" ("name", "gift", "min_billing_cents", "min_clients", "min_partners") VALUES
  ('Bronce', 'Placa con tu nombre', 50000, NULL, NULL),
  ('Plata', 'Placa y kit', 150000, 15, NULL),
  ('Oro', 'Celular', 400000, 40, NULL),
  ('Platino', 'Viaje dentro del país para dos', 1000000, 100, 5),
  ('Diamante', 'Viaje fuera del país para dos', 2500000, 250, 10);
--> statement-breakpoint
-- Lo que hace un partner en la administración (su soporte) queda auditado con su rol.
ALTER TABLE admin.admin_audit DROP CONSTRAINT admin_audit_actor_role_check;--> statement-breakpoint
ALTER TABLE admin.admin_audit ADD CONSTRAINT admin_audit_actor_role_check CHECK (((actor_role IS NULL) OR (actor_role = ANY (ARRAY['admin'::text, 'support'::text, 'partner'::text, 'system'::text]))));
