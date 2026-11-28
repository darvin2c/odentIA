-- El pedido por dentro (lienzo de Pedidos, tableros 5 y 14; ADR 0241). Sin estados nuevos: el paso
-- que ve la tienda sale del estado, del día y de estas marcas (`apps/api/src/pasos.ts`).
--
-- 1. Lo separado: hasta cuándo un pedido por pagar le guarda lo que lleva (`held_until`).
-- 2. «Se lo di a…»: cuándo y quién lo empacó (`packed_at`, `packed_by`), lo que lo pasa de
--    «Preparando» a «Por salir».
-- 3. Por cuánto es el link vigente (`link_cents`): el total, o lo que falta cobrar; y lo que se
--    anotó de una captura que se confirmó por menos (`order_payment.noted_cents`).
-- 4. Lo que gestorIA y Sofi hacen solas lleva su clave en la historia (`auto_key`): una vez por
--    pedido. Y las acciones nuevas de la historia.
ALTER TABLE "order_event" DROP CONSTRAINT "order_event_action_check";--> statement-breakpoint
ALTER TABLE "order_event" ADD COLUMN "auto_key" text;--> statement-breakpoint
ALTER TABLE "order_payment" ADD COLUMN "noted_cents" integer;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "link_cents" integer;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "held_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "packed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sale_order" ADD COLUMN "packed_by" text;--> statement-breakpoint
CREATE UNIQUE INDEX "order_event_auto_key_uidx" ON "order_event" USING btree ("order_id","auto_key");--> statement-breakpoint
CREATE INDEX "sale_order_held_idx" ON "sale_order" USING btree ("held_until") WHERE state in ('por_pagar', 'por_confirmar') and held_until is not null;--> statement-breakpoint
ALTER TABLE "order_event" ADD CONSTRAINT "order_event_action_check" CHECK (action IN ('creado','link','comprobante','pago_confirmado','pago_no_coincide','pago_link','salio','entregado','anulado','aviso','cambiado','no_entregado','reprogramado','pago_deshecho','repartidor','envio','cambio','dinero_devuelto','preparando','empacado','empaque_deshecho','cobro_resto','pago_corregido'));--> statement-breakpoint
ALTER TABLE "order_payment" ADD CONSTRAINT "order_payment_noted_check" CHECK ("order_payment"."noted_cents" is null or ("order_payment"."noted_cents" > "order_payment"."amount_cents" and "order_payment"."status" = 'confirmado'));--> statement-breakpoint
ALTER TABLE "sale_order" ADD CONSTRAINT "sale_order_packed_check" CHECK (("sale_order"."packed_at" is null) = ("sale_order"."packed_by" is null) and ("sale_order"."link_cents" is null or "sale_order"."link_cents" > 0));