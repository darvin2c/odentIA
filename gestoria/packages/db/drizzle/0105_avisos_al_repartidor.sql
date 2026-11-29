CREATE TABLE "push_notice" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"courier_id" uuid NOT NULL,
	"order_id" uuid,
	"day" date,
	"key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_at" timestamp with time zone,
	"outcome" text,
	CONSTRAINT "push_notice_kind_check" CHECK ("push_notice"."kind" in ('asignada', 'cambiada', 'quitada', 'unio')),
	CONSTRAINT "push_notice_outcome_check" CHECK ("push_notice"."outcome" is null or "push_notice"."outcome" in ('enviado', 'duda', 'sin_celular', 'omitido'))
);
--> statement-breakpoint
ALTER TABLE "push_choice" DROP CONSTRAINT "push_choice_kinds_check";--> statement-breakpoint
ALTER TABLE "push_device" ADD COLUMN "app" text DEFAULT 'tienda' NOT NULL;--> statement-breakpoint
ALTER TABLE "push_notice" ADD CONSTRAINT "push_notice_courier_fkey" FOREIGN KEY ("store_id","courier_id") REFERENCES "public"."store_courier"("store_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "push_notice_key_uidx" ON "push_notice" USING btree ("key") WHERE "push_notice"."key" is not null;--> statement-breakpoint
CREATE INDEX "push_notice_pending_idx" ON "push_notice" USING btree ("created_at") WHERE "push_notice"."claimed_at" is null;--> statement-breakpoint
ALTER TABLE "push_choice" ADD CONSTRAINT "push_choice_kinds_check" CHECK ("push_choice"."kinds" is null or "push_choice"."kinds" <@ array['pagos','chats','no_entregado','sofi_pedido','dinero','preguntas','equipo']::text[]);--> statement-breakpoint
ALTER TABLE "push_device" ADD CONSTRAINT "push_device_app_check" CHECK ("push_device"."app" in ('tienda', 'reparto'));--> statement-breakpoint

-- Quién avisa y cuándo (ADR 0247, segunda parte). Lo anota la base, en la misma transacción que el
-- cambio, venga de donde venga (la asignación automática, Despachos, «No viene hoy», «Sacar»): así
-- ningún camino se olvida de avisar y ninguno avisa antes de guardar. Los disparadores son del
-- sistema (SECURITY DEFINER): la aplicación no tiene permiso sobre `push_notice`.

-- A un repartidor le asignan, le cambian (día o franja) o le quitan una entrega que todavía no salió.
-- Lo de prueba no avisa.
CREATE FUNCTION push_notice_order() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_old uuid;
  v_day date;
BEGIN
  IF NEW.test OR NEW.state NOT IN ('por_pagar', 'por_confirmar', 'por_salir') THEN
    RETURN NEW;
  END IF;
  v_old := CASE WHEN TG_OP = 'UPDATE' THEN OLD.courier_id END;
  v_day := COALESCE(NEW.deliver_on, store_day(NEW.store_id, now()));
  IF v_old IS DISTINCT FROM NEW.courier_id THEN
    IF v_old IS NOT NULL THEN
      INSERT INTO push_notice (store_id, kind, courier_id, order_id, day)
      VALUES (NEW.store_id, 'quitada', v_old, NEW.id, COALESCE(OLD.deliver_on, v_day));
    END IF;
    IF NEW.courier_id IS NOT NULL THEN
      INSERT INTO push_notice (store_id, kind, courier_id, order_id, day)
      VALUES (NEW.store_id, 'asignada', NEW.courier_id, NEW.id, v_day);
    END IF;
  ELSIF NEW.courier_id IS NOT NULL AND TG_OP = 'UPDATE' AND (
    OLD.deliver_on IS DISTINCT FROM NEW.deliver_on
    OR OLD.slot_start IS DISTINCT FROM NEW.slot_start
    OR OLD.slot_end IS DISTINCT FROM NEW.slot_end
  ) THEN
    INSERT INTO push_notice (store_id, kind, courier_id, order_id, day)
    VALUES (NEW.store_id, 'cambiada', NEW.courier_id, NEW.id, v_day);
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER sale_order_push_notice AFTER INSERT OR UPDATE OF courier_id, deliver_on, slot_start, slot_end
  ON sale_order FOR EACH ROW EXECUTE FUNCTION push_notice_order();--> statement-breakpoint

-- «Kevin se unió»: un repartidor de fuera aceptó su invitación y quedó enlazado a su cuenta. Una vez
-- por repartidor (la clave).
CREATE FUNCTION push_notice_joined() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF OLD.user_id IS NULL AND NEW.user_id IS NOT NULL THEN
    INSERT INTO push_notice (store_id, kind, courier_id, key)
    VALUES (NEW.store_id, 'unio', NEW.id, 'unio:' || NEW.id)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER store_courier_push_notice AFTER UPDATE OF user_id ON store_courier
  FOR EACH ROW EXECUTE FUNCTION push_notice_joined();
