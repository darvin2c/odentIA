-- Una carga abierta que nadie toca en 30 días se descarta sola (decisión del dueño del 28 nov):
-- `touched_at` es la última vez que alguien le sumó, cambió o quitó un producto o una foto. Las
-- cargas de antes empiezan con lo último que se les hizo.
ALTER TABLE "bulk_load" ADD COLUMN "touched_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "bulk_load" l SET "touched_at" = greatest(
  l."created_at",
  coalesce((SELECT max(i."updated_at") FROM "bulk_load_item" i WHERE i."load_id" = l."id"), l."created_at"),
  coalesce((SELECT max(p."created_at") FROM "bulk_load_photo" p WHERE p."load_id" = l."id"), l."created_at")
);--> statement-breakpoint
CREATE INDEX "bulk_load_open_touched_idx" ON "bulk_load" USING btree ("touched_at") WHERE "bulk_load"."state" = 'abierta';
