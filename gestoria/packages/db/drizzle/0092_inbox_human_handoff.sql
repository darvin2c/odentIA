ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_external_check";--> statement-breakpoint
ALTER TABLE "conversation_message" DROP CONSTRAINT "conversation_message_delivery_check";--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "human_took_over_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_external_check" CHECK ("conversation_message"."external_id" is null or (char_length("conversation_message"."external_id") between 1 and 200 and ("conversation_message"."author" = 'customer' or ("conversation_message"."author" = 'person' and "conversation_message"."delivery" = 'sent_externally'))));--> statement-breakpoint
ALTER TABLE "conversation_message" ADD CONSTRAINT "conversation_message_delivery_check" CHECK (("conversation_message"."delivery" is null or delivery IN ('test','unsent','sent_externally')) and (("conversation_message"."author" = 'customer') = ("conversation_message"."delivery" is null)));
--> statement-breakpoint
GRANT UPDATE (human_took_over_at) ON TABLE conversation TO gestoria_app;
