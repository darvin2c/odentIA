-- «Lo que aprende gestorIA» (lienzo de Pedidos, tablero 10): lo que una persona decidió de la
-- horma de un producto que gestorIA propone al contar las vueltas por talla (`product_fit_note`).
-- La propuesta se calcula; aquí queda quién la aprobó o la descartó y cuándo. Sus reglas, en 0091.
CREATE TABLE "product_fit_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"motive" text NOT NULL,
	"outcome" text NOT NULL,
	"returned" integer NOT NULL,
	"delivered" integer NOT NULL,
	"decided_by" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_by" text,
	"removed_at" timestamp with time zone,
	CONSTRAINT "product_fit_note_check" CHECK (motive IN ('chica','grande') and outcome IN ('aprobada','descartada') and "product_fit_note"."returned" >= 0 and "product_fit_note"."delivered" >= 0 and ("product_fit_note"."removed_at" is null) = ("product_fit_note"."removed_by" is null) and ("product_fit_note"."outcome" = 'aprobada' or "product_fit_note"."removed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "product_fit_note" ADD CONSTRAINT "product_fit_note_product_fkey" FOREIGN KEY ("store_id","product_id") REFERENCES "public"."product"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_fit_note_said_uidx" ON "product_fit_note" USING btree ("product_id") WHERE outcome = 'aprobada' and removed_at is null;--> statement-breakpoint
CREATE INDEX "product_fit_note_store_idx" ON "product_fit_note" USING btree ("store_id","product_id","decided_at");