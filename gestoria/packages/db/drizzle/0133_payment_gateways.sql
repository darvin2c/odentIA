ALTER TABLE "store_payment_link" DROP CONSTRAINT "store_payment_link_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" DROP CONSTRAINT "store_payment_link_attempt_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" DROP CONSTRAINT "store_payment_link_trial_provider_check";--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" DROP CONSTRAINT "store_payment_link_trial_url_check";--> statement-breakpoint
-- Varias pasarelas por tienda (lienzo de pasarelas, tableros 03 y 07): una fila por proveedor.
ALTER TABLE "store_payment_link" DROP CONSTRAINT "store_payment_link_pkey";--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" ALTER COLUMN "url" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" ALTER COLUMN "ref" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_pkey" PRIMARY KEY("store_id","provider");--> statement-breakpoint
ALTER TABLE "store" ADD COLUMN "payment_provider" text;--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD COLUMN "public_key_enc" text;--> statement-breakpoint
ALTER TABLE "store" ADD CONSTRAINT "store_payment_provider_check" CHECK (payment_provider IN ('mercadopago','culqi'));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_public_key_check" CHECK (("store_payment_link"."provider" = 'culqi') = ("store_payment_link"."public_key_enc" is not null));--> statement-breakpoint
ALTER TABLE "store_payment_link" ADD CONSTRAINT "store_payment_link_provider_check" CHECK (provider IN ('mercadopago','culqi'));--> statement-breakpoint
ALTER TABLE "store_payment_link_attempt" ADD CONSTRAINT "store_payment_link_attempt_provider_check" CHECK (provider IN ('mercadopago','culqi'));--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" ADD CONSTRAINT "store_payment_link_trial_provider_check" CHECK (provider IN ('mercadopago','culqi'));--> statement-breakpoint
ALTER TABLE "store_payment_link_trial" ADD CONSTRAINT "store_payment_link_trial_url_check" CHECK (("store_payment_link_trial"."provider" = 'culqi' and "store_payment_link_trial"."url" is null and "store_payment_link_trial"."ref" is null) or ("store_payment_link_trial"."provider" <> 'culqi' and "store_payment_link_trial"."url" ~ '^https://' and "store_payment_link_trial"."ref" is not null));--> statement-breakpoint
-- La que ya estaba conectada sigue cobrando el link.
UPDATE "store" SET "payment_provider" = l."provider" FROM "store_payment_link" l WHERE l."store_id" = "store"."id";--> statement-breakpoint
-- Cobra con una de las conectadas: al desconectarla, la base la deja nula (la API elige otra).
ALTER TABLE "store" ADD CONSTRAINT "store_payment_provider_fkey" FOREIGN KEY ("id", "payment_provider") REFERENCES "store_payment_link"("store_id", "provider") ON DELETE SET NULL ("payment_provider");--> statement-breakpoint
-- Elegir con cuál se cobra es de quien configura (la API pide `settings`); el agente no cambia la
-- tienda (`store_no_agent_change`). La llave pública de Culqi se guarda cifrada como las demás.
GRANT UPDATE (payment_provider) ON TABLE store TO gestoria_app;--> statement-breakpoint
GRANT UPDATE (public_key_enc) ON TABLE store_payment_link TO gestoria_app;
--> statement-breakpoint
-- La primera pasarela que se conecta se usa sola (tablero 07): lo hace la base para que valga
-- también para la semilla y lo que se conecta por otra puerta.
CREATE FUNCTION store_payment_link_first() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  UPDATE store SET payment_provider = NEW.provider
    WHERE id = NEW.store_id AND payment_provider IS NULL;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER store_payment_link_first AFTER INSERT ON store_payment_link
  FOR EACH ROW EXECUTE FUNCTION store_payment_link_first();
