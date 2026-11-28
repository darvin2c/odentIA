-- Los encargos de Argos (ADR 0240): el costo sin tarifa se guarda como null (no se sabe), no como 0;
-- `waits_for` dice por qué esperó el sí la última vez (así el sí del permiso no se salta el
-- presupuesto) y `end_reason`, por qué terminó (descartado o cerrado).
ALTER TABLE "argos_brief" ALTER COLUMN "cost_micros" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "argos_brief" ADD COLUMN "waits_for" text;--> statement-breakpoint
ALTER TABLE "argos_brief" ADD COLUMN "end_reason" text;--> statement-breakpoint
ALTER TABLE "argos_brief" ADD CONSTRAINT "argos_brief_wait_check" CHECK (("argos_brief"."waits_for" is null or waits_for IN ('permiso','presupuesto')) and ("argos_brief"."end_reason" is null or char_length(btrim("argos_brief"."end_reason")) between 3 and 200));