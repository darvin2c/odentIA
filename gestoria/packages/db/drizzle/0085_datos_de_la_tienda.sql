ALTER TABLE "sale_order" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "tax_regime" text;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "number_prefix" text;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "code" text GENERATED ALWAYS AS (coalesce(number_prefix || '-', '') || case when number < 10000 then lpad(number::text, 4, '0') else number::text end) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "tax_regime" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "tax_id" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "legal_name" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "fiscal_address" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "contact_whatsapp" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "social_instagram" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "social_tiktok" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "social_facebook" text;--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "order_prefix" text;--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_stamp_check" CHECK (("sale_order"."currency" is null or "sale_order"."currency" ~ '^[A-Z]{3}$') and ("sale_order"."number_prefix" is null or "sale_order"."number_prefix" ~ '^[A-Z]{2,4}$'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_tax_regime_check" CHECK (tax_regime IN ('sin_ruc','rus','rer','rmt','general'));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_tax_regime_check" CHECK (tax_regime IN ('sin_ruc','rus','rer','rmt','general'));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_tax_id_check" CHECK ("store"."tax_id" is null or "store"."tax_id" ~ '^(10|20)[0-9]{9}$');--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_tax_regime_id_check" CHECK (("store"."tax_id" is not null) = coalesce("store"."tax_regime" <> 'sin_ruc', false));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_tax_rus_check" CHECK ("store"."tax_regime" is distinct from 'rus' or "store"."tax_id" like '10%');--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_legal_check" CHECK (("store"."tax_id" is not null or ("store"."legal_name" is null and "store"."fiscal_address" is null)) and ("store"."legal_name" is null or char_length(btrim("store"."legal_name")) between 1 and 160) and ("store"."fiscal_address" is null or char_length(btrim("store"."fiscal_address")) between 1 and 250));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_contact_whatsapp_check" CHECK ("store"."contact_whatsapp" is null or "store"."contact_whatsapp" ~ '^[+][1-9][0-9]{6,14}$');--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_contact_email_check" CHECK ("store"."contact_email" is null or (char_length("store"."contact_email") <= 254 and "store"."contact_email" ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'));--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_social_check" CHECK (coalesce("store"."social_instagram", 'a') ~ '^[A-Za-z0-9._-]{1,60}$' and coalesce("store"."social_tiktok", 'a') ~ '^[A-Za-z0-9._-]{1,60}$' and coalesce("store"."social_facebook", 'a') ~ '^[A-Za-z0-9._-]{1,60}$');--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_order_prefix_check" CHECK ("store"."order_prefix" is null or "store"."order_prefix" ~ '^[A-Z]{2,4}$');