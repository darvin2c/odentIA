ALTER TABLE "product" ADD COLUMN "cost_cents" integer;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "cost_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "cost_set_by" text;--> statement-breakpoint
GRANT UPDATE (cost_cents, cost_set_at, cost_set_by) ON product TO gestoria_app;
