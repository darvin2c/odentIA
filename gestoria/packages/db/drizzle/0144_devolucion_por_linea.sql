DROP INDEX "sale_order_return_variant_uidx";--> statement-breakpoint
CREATE UNIQUE INDEX "sale_order_return_position_uidx" ON "sale_order_return" USING btree ("order_id","position");