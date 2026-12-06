ALTER TABLE "admin"."app_contract_request" ALTER COLUMN "type" SET DEFAULT NULL;--> statement-breakpoint
ALTER TABLE "admin"."app_contract_request" ADD COLUMN "request_type" text;--> statement-breakpoint
ALTER TABLE "admin"."app_contract_request" ADD COLUMN "request_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
-- Drizzle aplica la migración completa en una transacción; conserva las columnas de la imagen anterior.
UPDATE admin.app_contract_request SET
  request_type = CASE type WHEN 'cuenta.abrir' THEN 'account.open' WHEN 'soporte.entrar' THEN 'support.enter' WHEN 'equipo.quitar' THEN 'team.remove' END,
  request_status = CASE status WHEN 'pendiente' THEN 'pending' WHEN 'hecho' THEN 'done' WHEN 'fallo' THEN 'failed' END;
--> statement-breakpoint
ALTER TABLE admin.app_contract_request ALTER COLUMN request_type SET NOT NULL;
--> statement-breakpoint
-- Mientras conviven las dos versiones, cada escritor usa su par y el otro ve el mismo resultado.
CREATE FUNCTION admin.sync_app_contract_request() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  from_legacy boolean := NEW.request_type IS NULL;
BEGIN
  IF (TG_OP = 'INSERT' AND from_legacy) OR (TG_OP = 'UPDATE' AND NEW.type IS DISTINCT FROM OLD.type) THEN
    NEW.request_type := CASE NEW.type WHEN 'cuenta.abrir' THEN 'account.open' WHEN 'soporte.entrar' THEN 'support.enter' WHEN 'equipo.quitar' THEN 'team.remove' END;
  ELSE
    NEW.type := CASE NEW.request_type WHEN 'account.open' THEN 'cuenta.abrir' WHEN 'support.enter' THEN 'soporte.entrar' WHEN 'team.remove' THEN 'equipo.quitar' END;
  END IF;
  IF (TG_OP = 'INSERT' AND from_legacy) OR (TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status) THEN
    NEW.request_status := CASE NEW.status WHEN 'pendiente' THEN 'pending' WHEN 'hecho' THEN 'done' WHEN 'fallo' THEN 'failed' END;
  ELSE
    NEW.status := CASE NEW.request_status WHEN 'pending' THEN 'pendiente' WHEN 'done' THEN 'hecho' WHEN 'failed' THEN 'fallo' END;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sync_app_contract_request BEFORE INSERT OR UPDATE OF type, status, request_type, request_status
ON admin.app_contract_request FOR EACH ROW EXECUTE FUNCTION admin.sync_app_contract_request();
--> statement-breakpoint
CREATE INDEX "app_contract_request_due_idx" ON "admin"."app_contract_request" USING btree ("app","next_attempt_at") WHERE request_status = 'pending';--> statement-breakpoint
ALTER TABLE "admin"."app_contract_request" ADD CONSTRAINT "app_contract_request_request_type_check" CHECK ("admin"."app_contract_request"."request_type" IN ('account.open','support.enter','team.remove'));--> statement-breakpoint
ALTER TABLE "admin"."app_contract_request" ADD CONSTRAINT "app_contract_request_request_status_check" CHECK ("admin"."app_contract_request"."request_status" IN ('pending','done','failed') AND ("admin"."app_contract_request"."request_status" = 'pending') = ("admin"."app_contract_request"."done_at" IS NULL));