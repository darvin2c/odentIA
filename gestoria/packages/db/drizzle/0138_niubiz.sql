ALTER TABLE "store" DROP CONSTRAINT "store_payment_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link" DROP CONSTRAINT "store_payment_link_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" DROP CONSTRAINT "store_payment_link_attempt_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" DROP CONSTRAINT "store_payment_link_trial_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" DROP CONSTRAINT "store_payment_link_trial_url_check";--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_payment_provider_check" CHECK (payment_provider IN ('mercadopago','culqi','izipay','niubiz'));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_provider_check" CHECK (provider IN ('mercadopago','culqi','izipay','niubiz'));--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" ADD CONSTRAINT "store_payment_link_attempt_provider_check" CHECK (provider IN ('mercadopago','culqi','izipay','niubiz'));--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" ADD CONSTRAINT "store_payment_link_trial_provider_check" CHECK (provider IN ('mercadopago','culqi','izipay','niubiz'));--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" ADD CONSTRAINT "store_payment_link_trial_url_check" CHECK (("store_payment_link_trial"."provider" in ('culqi', 'izipay', 'niubiz') and "store_payment_link_trial"."url" is null and "store_payment_link_trial"."ref" is null) or ("store_payment_link_trial"."provider" = 'mercadopago' and "store_payment_link_trial"."url" ~ '^https://' and "store_payment_link_trial"."ref" is not null));