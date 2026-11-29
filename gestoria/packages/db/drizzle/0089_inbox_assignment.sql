ALTER TABLE "conversation" ADD COLUMN "assigned_user_id" text;--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
GRANT UPDATE (assigned_user_id, closed_at) ON TABLE conversation TO gestoria_app;
