ALTER TABLE "admin"."app_contract_request" DROP CONSTRAINT "app_contract_request_type_check";--> statement-breakpoint
ALTER TABLE "admin"."app_contract_request" DROP CONSTRAINT "app_contract_request_request_type_check";--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" DROP CONSTRAINT "saas_demo_product_check";--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" DROP CONSTRAINT "saas_demo_size_check";--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" DROP CONSTRAINT "saas_demo_months_check";--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" DROP CONSTRAINT "saas_demo_status_check";--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ALTER COLUMN "size" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ALTER COLUMN "months" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ADD COLUMN "account_id" text;--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ADD COLUMN "progress_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ADD CONSTRAINT "saas_demo_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "admin"."saas_account"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "saas_demo_account_uidx" ON "admin"."saas_demo" USING btree ("account_id");--> statement-breakpoint
ALTER TABLE "admin"."app_contract_request" ADD CONSTRAINT "app_contract_request_type_check" CHECK ("admin"."app_contract_request"."type" IN ('cuenta.abrir','soporte.entrar','equipo.quitar','demo.build','demo.delete'));--> statement-breakpoint
ALTER TABLE "admin"."app_contract_request" ADD CONSTRAINT "app_contract_request_request_type_check" CHECK ("admin"."app_contract_request"."request_type" IN ('account.open','support.enter','team.remove','demo.build','demo.delete'));--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ADD CONSTRAINT "saas_demo_recipe_check" CHECK (("admin"."saas_demo"."product" = 'gestoria') = ("admin"."saas_demo"."size" IS NULL AND "admin"."saas_demo"."months" IS NULL));--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ADD CONSTRAINT "saas_demo_product_check" CHECK ("admin"."saas_demo"."product" IN ('dental','medical','optical','gestoria'));--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ADD CONSTRAINT "saas_demo_size_check" CHECK ("admin"."saas_demo"."size" IS NULL OR "admin"."saas_demo"."size" IN ('pequeno','mediano','grande'));--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ADD CONSTRAINT "saas_demo_months_check" CHECK ("admin"."saas_demo"."months" IS NULL OR "admin"."saas_demo"."months" IN (6, 12, 24));--> statement-breakpoint
ALTER TABLE "admin"."saas_demo" ADD CONSTRAINT "saas_demo_status_check" CHECK ("admin"."saas_demo"."status" IN ('pendiente','creando','lista','fallida','borrando'));--> statement-breakpoint
-- Los pedidos de demo no tienen nombre en español: su columna de antes (`type`) lleva el mismo que `request_type`.
CREATE OR REPLACE FUNCTION admin.sync_app_contract_request() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  from_legacy boolean := NEW.request_type IS NULL;
BEGIN
  IF (TG_OP = 'INSERT' AND from_legacy) OR (TG_OP = 'UPDATE' AND NEW.type IS DISTINCT FROM OLD.type) THEN
    NEW.request_type := CASE NEW.type WHEN 'cuenta.abrir' THEN 'account.open' WHEN 'soporte.entrar' THEN 'support.enter' WHEN 'equipo.quitar' THEN 'team.remove' ELSE NEW.type END;
  ELSE
    NEW.type := CASE NEW.request_type WHEN 'account.open' THEN 'cuenta.abrir' WHEN 'support.enter' THEN 'soporte.entrar' WHEN 'team.remove' THEN 'equipo.quitar' ELSE NEW.request_type END;
  END IF;
  IF (TG_OP = 'INSERT' AND from_legacy) OR (TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status) THEN
    NEW.request_status := CASE NEW.status WHEN 'pendiente' THEN 'pending' WHEN 'hecho' THEN 'done' WHEN 'fallo' THEN 'failed' END;
  ELSE
    NEW.status := CASE NEW.request_status WHEN 'pending' THEN 'pendiente' WHEN 'done' THEN 'hecho' WHEN 'failed' THEN 'fallo' END;
  END IF;
  RETURN NEW;
END;
$$;
