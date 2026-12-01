ALTER TABLE "sale_order_line" ADD COLUMN "unit_cost_cents" integer;--> statement-breakpoint
ALTER TABLE "sale_order_line" ADD COLUMN "cost_captured" boolean DEFAULT false NOT NULL;