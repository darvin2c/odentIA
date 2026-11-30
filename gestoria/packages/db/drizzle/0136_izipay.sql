ALTER TABLE "store" DROP CONSTRAINT "store_payment_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link" DROP CONSTRAINT "store_payment_link_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link" DROP CONSTRAINT "store_payment_link_public_key_check";--> statement-breakpoint
ALTER TABLE "store_payment_link" DROP CONSTRAINT "store_payment_link_methods_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" DROP CONSTRAINT "store_payment_link_attempt_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" DROP CONSTRAINT "store_payment_link_trial_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" DROP CONSTRAINT "store_payment_link_trial_url_check";--> statement-breakpoint
ALTER TABLE "payment_attempt" ADD COLUMN "previous_refs" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_payment_provider_check" CHECK (payment_provider IN ('mercadopago','culqi','izipay'));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_provider_check" CHECK (provider IN ('mercadopago','culqi','izipay'));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_public_key_check" CHECK (("store_payment_link"."provider" in ('culqi', 'izipay')) = ("store_payment_link"."public_key_enc" is not null));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_methods_check" CHECK (cardinality("store_payment_link"."methods") >= 1 and "store_payment_link"."methods" <@ array['card','yape','wallet','mobile_banking','agent','installments','plin','apple_pay']::text[]);--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" ADD CONSTRAINT "store_payment_link_attempt_provider_check" CHECK (provider IN ('mercadopago','culqi','izipay'));--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" ADD CONSTRAINT "store_payment_link_trial_provider_check" CHECK (provider IN ('mercadopago','culqi','izipay'));--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" ADD CONSTRAINT "store_payment_link_trial_url_check" CHECK (("store_payment_link_trial"."provider" in ('culqi', 'izipay') and "store_payment_link_trial"."url" is null and "store_payment_link_trial"."ref" is null) or ("store_payment_link_trial"."provider" = 'mercadopago' and "store_payment_link_trial"."url" ~ '^https://' and "store_payment_link_trial"."ref" is not null));