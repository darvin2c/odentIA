ALTER TABLE "ai_look" ADD COLUMN "photo_refs" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_proposal" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "ai_note" text;--> statement-breakpoint
ALTER TABLE "ai_proposal" ADD CONSTRAINT "ai_proposal_source_check" CHECK ("ai_proposal"."source" is null or "ai_proposal"."source" = 'note');--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_ai_note_check" CHECK ("product"."ai_note" is null or char_length(btrim("product"."ai_note")) between 1 and 500);--> statement-breakpoint
-- La nota de «Escribir de nuevo con IA» se guarda desde la ficha, y se dice de dónde sale cada propuesta.
GRANT UPDATE (ai_note) ON product TO gestoria_app;