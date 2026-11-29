-- Cambios y devoluciones con la política de cada tienda (lienzo de Pedidos, tableros 10 y 11;
-- decisiones 15 a 22 y 26; ADR 0243). Las reglas de todo esto, en 0092.
--
-- 1. La política es un dato de la tienda (`store_return_policy`, todo elegido). La casilla de
--    Configuración › Sofi se guarda en `store_agent.handoff_returns` (marcada, como hasta hoy).
-- 2. El caso (`return_case`) va enlazado al pedido entregado, que no se toca, con cada paso y quién
--    y cuándo, sus fotos (`return_case_photo`) y, al aprobarlo, el pedido del cambio de siempre. Lo
--    que vuelve se revisa línea por línea (`sale_order_return.outcome`): lo dañado y lo de garantía
--    salen del stock en el mismo paso con su motivo (`stock_movement`, «damaged» y «warranty»). Cada
--    paso del caso queda en la historia del entregado (`order_event`, «return_case»).
-- 3. El dinero. El saldo a favor (`customer_credit`) es de la clienta: lo que le sobra de un cambio
--    que costó menos o de una devolución, si lo eligió (o lo dice la política); se descuenta solo en
--    su próxima compra (`sale_order.credit_id` y `credit_cents`, como lo que vuelve de un cambio) y,
--    si la política dice que vence, vence. En el pedido del cambio queda como lo devuelto
--    (`order_refund.credit_id`): así el saldo único dice que ya no sobra nada. Lo que devuelve la
--    pasarela queda con su proveedor y su número de devolución, una sola vez
--    (`order_refund.provider_ref`), y mientras la pasarela devuelve entra al libro del dinero como
--    «en curso» (`order_refund.status`, una a la vez por pedido).
-- 4. Un reclamo es un tema que tiene una persona (`conversation_topic`), sin callar a Sofi, y se
--    cierra con lo que se resolvió (`resolution`).
-- 5. «Lo que aprende gestorIA»: lo que una persona decidió de la horma de un producto que gestorIA
--    propone al contar lo que vuelve por talla (`product_fit_note`). La propuesta se calcula; aquí
--    queda quién la aprobó o la descartó y cuándo.
CREATE TABLE "conversation_topic" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"order_id" uuid,
	"reason" text NOT NULL,
	"said" text,
	"asked_message_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"resolution" text,
	CONSTRAINT "conversation_topic_texts_check" CHECK (char_length(btrim("conversation_topic"."reason")) between 3 and 200 and ("conversation_topic"."said" is null or char_length("conversation_topic"."said") between 1 and 500) and ("conversation_topic"."closed_at" is null) = ("conversation_topic"."closed_by" is null) and ("conversation_topic"."closed_at" is null) = ("conversation_topic"."resolution" is null) and ("conversation_topic"."resolution" is null or char_length(btrim("conversation_topic"."resolution")) between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "customer_credit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"case_id" uuid,
	"order_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"expires_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_credit_store_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "customer_credit_amount_check" CHECK ("customer_credit"."amount_cents" > 0 and ("customer_credit"."expires_at" is null or "customer_credit"."expires_at" > "customer_credit"."created_at"))
);
--> statement-breakpoint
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
	CONSTRAINT "product_fit_note_check" CHECK (motive IN ('too_small','too_big') and outcome IN ('approved','discarded') and "product_fit_note"."returned" >= 0 and "product_fit_note"."delivered" >= 0 and ("product_fit_note"."removed_at" is null) = ("product_fit_note"."removed_by" is null) and ("product_fit_note"."outcome" = 'approved' or "product_fit_note"."removed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "return_case" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"exchange_order_id" uuid,
	"customer_id" uuid,
	"conversation_id" uuid,
	"kind" text NOT NULL,
	"motive" text NOT NULL,
	"said" text,
	"not_changeable" text,
	"returns" jsonb NOT NULL,
	"takes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"way" text NOT NULL,
	"agency" text,
	"agency_city" text,
	"tracking" text,
	"pickup_on" date,
	"courier_id" uuid,
	"slot_start" smallint,
	"slot_end" smallint,
	"wants" text,
	"insists" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'requested' NOT NULL,
	"terms" jsonb,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"exception" boolean DEFAULT false NOT NULL,
	"decision_note" text,
	"received_by" text,
	"received_at" timestamp with time zone,
	"received_note" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"refund_attempt" text,
	"refund_attempt_at" timestamp with time zone,
	"refund_attempt_note" text,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"asked_message_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "return_case_store_id_key" UNIQUE("store_id","id"),
	CONSTRAINT "return_case_choices_check" CHECK (kind IN ('exchange','return') and motive IN ('too_small','too_big','fault','unwanted','other_model','color') and way IN ('pickup','store','agency') and state IN ('requested','approved','rejected','received','reviewed','closed') and ("return_case"."not_changeable" is null or not_changeable IN ('opened','underwear','custom_made','broken_seal')) and ("return_case"."wants" is null or "return_case"."wants" in ('original_method','store_credit')) and ("return_case"."refund_attempt" is null or refund_attempt IN ('sending','in_doubt','rejected'))),
	CONSTRAINT "return_case_lines_check" CHECK (jsonb_typeof("return_case"."returns") = 'array' and jsonb_array_length("return_case"."returns") between 1 and 30 and jsonb_typeof("return_case"."takes") = 'array' and jsonb_array_length("return_case"."takes") <= 30 and ("return_case"."kind" = 'exchange' or jsonb_array_length("return_case"."takes") = 0)),
	CONSTRAINT "return_case_texts_check" CHECK (("return_case"."said" is null or char_length("return_case"."said") between 1 and 500) and ("return_case"."agency" is null or char_length(btrim("return_case"."agency")) between 1 and 60) and ("return_case"."agency_city" is null or char_length(btrim("return_case"."agency_city")) between 1 and 80) and ("return_case"."tracking" is null or char_length(btrim("return_case"."tracking")) between 1 and 80) and ("return_case"."received_note" is null or char_length("return_case"."received_note") <= 300) and ("return_case"."refund_attempt_note" is null or char_length("return_case"."refund_attempt_note") <= 300)),
	CONSTRAINT "return_case_slot_check" CHECK (("return_case"."slot_start" is null) = ("return_case"."slot_end" is null) and ("return_case"."slot_start" is null or ("return_case"."slot_start" >= 0 and "return_case"."slot_start" < "return_case"."slot_end" and "return_case"."slot_end" <= 1440))),
	CONSTRAINT "return_case_steps_check" CHECK (("return_case"."decided_at" is null) = ("return_case"."decided_by" is null) and ("return_case"."state" = 'requested') = ("return_case"."decided_at" is null) and ("return_case"."received_at" is null) = ("return_case"."received_by" is null) and ("return_case"."reviewed_at" is null) = ("return_case"."reviewed_by" is null) and ("return_case"."closed_at" is null) = ("return_case"."closed_by" is null) and ("return_case"."state" not in ('received','reviewed') or "return_case"."received_at" is not null) and ("return_case"."state" <> 'reviewed' or "return_case"."reviewed_at" is not null) and (("return_case"."state" in ('closed','rejected')) = ("return_case"."closed_at" is not null)) and ("return_case"."decision_note" is null or char_length(btrim("return_case"."decision_note")) between 3 and 300) and ((not "return_case"."exception" and "return_case"."state" <> 'rejected') or "return_case"."decision_note" is not null))
);
--> statement-breakpoint
CREATE TABLE "return_case_photo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"case_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"photo_type" text NOT NULL,
	"photo" "bytea" NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "return_case_photo_check" CHECK (kind IN ('fault','pickup') and photo_type IN ('image/jpeg','image/png','image/webp') and octet_length("return_case_photo"."photo") between 1 and 1500000)
);
--> statement-breakpoint
CREATE TABLE "store_return_policy" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"rubro" text NOT NULL,
	"exchanges" boolean NOT NULL,
	"refunds" text NOT NULL,
	"exchange_days" smallint NOT NULL,
	"refund_days" smallint NOT NULL,
	"fault_days" smallint NOT NULL,
	"unused" boolean NOT NULL,
	"with_tag" boolean NOT NULL,
	"with_box" boolean NOT NULL,
	"not_exchanged" text[] NOT NULL,
	"on_sale" text NOT NULL,
	"money" text NOT NULL,
	"offer_first" text NOT NULL,
	"credit_months" smallint,
	"return_shipping" text NOT NULL,
	"free_exchanges" smallint NOT NULL,
	"by_courier" boolean NOT NULL,
	"at_store" boolean NOT NULL,
	"by_agency" boolean NOT NULL,
	"refund_when" text NOT NULL,
	"no_stock" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_return_policy_choices_check" CHECK (rubro IN ('footwear','clothing','cosmetics','technology','home') and refunds IN ('yes','fault','no') and on_sale IN ('normal','exchange_only','no') and money IN ('original_method','store_credit','customer_choice') and offer_first in ('store_credit','original_method') and return_shipping IN ('store','customer','fault') and refund_when IN ('on_review','on_pickup','fault_photo') and no_stock IN ('other_credit_refund','credit_other_refund','other_refund_credit') and "store_return_policy"."not_exchanged" <@ array['opened','underwear','custom_made','broken_seal']::text[]),
	CONSTRAINT "store_return_policy_numbers_check" CHECK ("store_return_policy"."exchange_days" between 1 and 365 and "store_return_policy"."refund_days" between 1 and 365 and "store_return_policy"."fault_days" between 1 and 730 and ("store_return_policy"."credit_months" is null or "store_return_policy"."credit_months" in (6, 12)) and "store_return_policy"."free_exchanges" between 0 and 3 and ("store_return_policy"."by_courier" or "store_return_policy"."at_store" or "store_return_policy"."by_agency"))
);
--> statement-breakpoint
ALTER TABLE "order_event" DROP CONSTRAINT "order_event_action_check";--> statement-breakpoint
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_amounts_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_kind_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_sign_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_reason_check";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_reference_check";--> statement-breakpoint
ALTER TABLE "order_refund" ADD COLUMN "credit_id" uuid;--> statement-breakpoint
ALTER TABLE "order_refund" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "order_refund" ADD COLUMN "provider_ref" text;--> statement-breakpoint
ALTER TABLE "order_refund" ADD COLUMN "status" text DEFAULT 'done' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "credit_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "credit_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_order_return" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "sale_order_return" ADD COLUMN "outcome_note" text;--> statement-breakpoint
ALTER TABLE "sale_order_return" ADD COLUMN "reviewed_by" text;--> statement-breakpoint
ALTER TABLE "sale_order_return" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "store_agent" ADD COLUMN "handoff_returns" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_topic" ADD CONSTRAINT "conversation_topic_conversation_fkey" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."conversation"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_topic" ADD CONSTRAINT "conversation_topic_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit" ADD CONSTRAINT "customer_credit_customer_fkey" FOREIGN KEY ("store_id","customer_id") REFERENCES "public"."customer"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit" ADD CONSTRAINT "customer_credit_case_fkey" FOREIGN KEY ("store_id","case_id") REFERENCES "public"."return_case"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credit" ADD CONSTRAINT "customer_credit_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_fit_note" ADD CONSTRAINT "product_fit_note_product_fkey" FOREIGN KEY ("store_id","product_id") REFERENCES "public"."product"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_case" ADD CONSTRAINT "return_case_order_fkey" FOREIGN KEY ("store_id","order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_case" ADD CONSTRAINT "return_case_exchange_fkey" FOREIGN KEY ("store_id","exchange_order_id") REFERENCES "public"."sale_order"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_case" ADD CONSTRAINT "return_case_customer_fkey" FOREIGN KEY ("store_id","customer_id") REFERENCES "public"."customer"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_case" ADD CONSTRAINT "return_case_conversation_fkey" FOREIGN KEY ("store_id","conversation_id") REFERENCES "public"."conversation"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_case" ADD CONSTRAINT "return_case_courier_fkey" FOREIGN KEY ("store_id","courier_id") REFERENCES "public"."store_courier"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_case_photo" ADD CONSTRAINT "return_case_photo_case_fkey" FOREIGN KEY ("store_id","case_id") REFERENCES "public"."return_case"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_return_policy" ADD CONSTRAINT "store_return_policy_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_topic_open_idx" ON "conversation_topic" USING btree ("store_id","created_at") WHERE closed_at is null;--> statement-breakpoint
CREATE INDEX "conversation_topic_conversation_idx" ON "conversation_topic" USING btree ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_credit_case_uidx" ON "customer_credit" USING btree ("case_id") WHERE case_id is not null;--> statement-breakpoint
CREATE INDEX "customer_credit_customer_idx" ON "customer_credit" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "product_fit_note_said_uidx" ON "product_fit_note" USING btree ("product_id") WHERE outcome = 'approved' and removed_at is null;--> statement-breakpoint
CREATE INDEX "product_fit_note_store_idx" ON "product_fit_note" USING btree ("store_id","product_id","decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "return_case_exchange_uidx" ON "return_case" USING btree ("exchange_order_id") WHERE exchange_order_id is not null;--> statement-breakpoint
CREATE INDEX "return_case_order_idx" ON "return_case" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "return_case_open_idx" ON "return_case" USING btree ("store_id","state") WHERE state not in ('closed','rejected');--> statement-breakpoint
CREATE INDEX "return_case_conversation_idx" ON "return_case" USING btree ("conversation_id");--> statement-breakpoint
CREATE INDEX "return_case_photo_case_idx" ON "return_case_photo" USING btree ("case_id","created_at");--> statement-breakpoint
ALTER TABLE "order_refund" ADD CONSTRAINT "order_refund_credit_fkey" FOREIGN KEY ("store_id","credit_id") REFERENCES "public"."customer_credit"("store_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_refund_in_progress_uidx" ON "order_refund" USING btree ("order_id") WHERE status = 'in_progress';--> statement-breakpoint
CREATE UNIQUE INDEX "order_refund_provider_uidx" ON "order_refund" USING btree ("store_id","provider","provider_ref") WHERE provider_ref is not null;--> statement-breakpoint
CREATE INDEX "sale_order_credit_idx" ON "sale_order" USING btree ("credit_id") WHERE credit_id is not null;--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('created','link','proof','payment_confirmed','payment_mismatch','payment_link','shipped','delivered','cancelled','notice','changed','not_delivered','rescheduled','payment_undone','courier','shipping','exchange','money_refunded','preparing','packed','packing_undone','balance_request','return_case','payment_corrected'));--> statement-breakpoint
ALTER TABLE "order_refund" ADD CONSTRAINT "order_refund_source_check" CHECK (("order_refund"."provider_ref" is null or "order_refund"."provider" is not null) and ("order_refund"."credit_id" is null or "order_refund"."provider" is null) and ("order_refund"."provider_ref" is null or char_length("order_refund"."provider_ref") between 1 and 80) and status IN ('in_progress','done','rejected') and ("order_refund"."status" <> 'in_progress' or ("order_refund"."provider" is not null and "order_refund"."provider_ref" is null)));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_credit_check" CHECK ("sale_order"."credit_cents" >= 0 and ("sale_order"."credit_id" is null) = ("sale_order"."credit_cents" = 0) and ("sale_order"."credit_id" is null or "sale_order"."exchange_of_id" is null));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_amounts_check" CHECK ("sale_order"."delivery_cents" between 0 and "sale_order"."delivery_list_cents" and "sale_order"."subtotal_cents" >= 0 and "sale_order"."discount_cents" >= 0 and "sale_order"."gift_cents" >= 0 and "sale_order"."total_cents" = "sale_order"."subtotal_cents" + "sale_order"."delivery_cents" - "sale_order"."return_credit_cents" - "sale_order"."credit_cents" and "sale_order"."margin_used_cents" between 0 and "sale_order"."margin_cents");--> statement-breakpoint
ALTER TABLE "sale_order_return" ADD CONSTRAINT "sale_order_return_review_check" CHECK (("sale_order_return"."outcome" is null) = ("sale_order_return"."reviewed_at" is null) and ("sale_order_return"."reviewed_at" is null) = ("sale_order_return"."reviewed_by" is null) and ("sale_order_return"."outcome" is null or outcome IN ('sellable','damaged','warranty')) and ("sale_order_return"."outcome" is null or "sale_order_return"."outcome" = 'sellable' or char_length(btrim(coalesce("sale_order_return"."outcome_note", ''))) >= 3) and ("sale_order_return"."outcome_note" is null or char_length("sale_order_return"."outcome_note") <= 300) and ("sale_order_return"."outcome" is null or "sale_order_return"."returned_at" is not null));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_kind_check" CHECK (kind IN ('entry','sale','cancellation','adjustment','return','damaged','warranty'));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_sign_check" CHECK (case "stock_movement"."kind" when 'entry' then "stock_movement"."quantity" > 0 when 'cancellation' then "stock_movement"."quantity" > 0 when 'return' then "stock_movement"."quantity" > 0 when 'sale' then "stock_movement"."quantity" < 0 when 'damaged' then "stock_movement"."quantity" < 0 when 'warranty' then "stock_movement"."quantity" < 0 else "stock_movement"."quantity" <> 0 end);--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_reason_check" CHECK (("stock_movement"."kind" not in ('adjustment','return','damaged','warranty') or char_length(btrim(coalesce("stock_movement"."reason", ''))) >= 3) and ("stock_movement"."reason" is null or char_length("stock_movement"."reason") <= 300));--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_reference_check" CHECK (("stock_movement"."kind" in ('sale','cancellation','return','damaged','warranty')) = ("stock_movement"."reference" is not null) and ("stock_movement"."reference" is null or char_length("stock_movement"."reference") between 1 and 80));