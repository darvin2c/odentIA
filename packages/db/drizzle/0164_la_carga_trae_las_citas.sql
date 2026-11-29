ALTER TABLE "admin"."clinic_import_row" ALTER COLUMN "contact_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD COLUMN "kind" text DEFAULT 'paciente' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD COLUMN "patient_id" uuid;--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD COLUMN "record_id" uuid;--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD COLUMN "record_version" integer;--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD COLUMN "row_sha256" text;--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" DROP CONSTRAINT "clinic_import_row_pkey";
--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD CONSTRAINT "clinic_import_row_pkey" PRIMARY KEY("organization_id","kind","source_key");--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD CONSTRAINT "clinic_import_row_kind_check" CHECK ("admin"."clinic_import_row"."kind" IN ('paciente','cita'));--> statement-breakpoint
ALTER TABLE "admin"."clinic_import_row" ADD CONSTRAINT "clinic_import_row_kind_refs_check" CHECK (("admin"."clinic_import_row"."kind" = 'paciente' AND "admin"."clinic_import_row"."contact_id" IS NOT NULL) OR ("admin"."clinic_import_row"."kind" = 'cita' AND "admin"."clinic_import_row"."patient_id" IS NOT NULL AND "admin"."clinic_import_row"."record_id" IS NOT NULL));--> statement-breakpoint
-- Las personas ya cargadas: su ficha, para encontrar al paciente de una cita aunque su
-- persona haya pasado a su contacto real. Quien no es paciente (la madre) queda sin ficha.
UPDATE "admin"."clinic_import_row" r SET "patient_id" = p."id"
  FROM "patient" p
  WHERE p."organization_id" = r."organization_id" AND p."person_id" = r."contact_id" AND r."kind" = 'paciente';
--> statement-breakpoint
-- La ficha cuya persona cargada ya pasó a su contacto real: la persona provisional se borró, y
-- el cambio quedó en la auditoría de la ficha («patient.person_replaced»).
UPDATE "admin"."clinic_import_row" r SET "patient_id" = p."id"
  FROM "audit_event" a
  JOIN "patient" p ON p."organization_id" = a."organization_id" AND p."id"::text = a."entity_id"
  WHERE a."organization_id" = r."organization_id" AND a."action" = 'patient.person_replaced'
    AND a."metadata"->>'fromContactId' = r."contact_id"::text
    AND r."kind" = 'paciente' AND r."patient_id" IS NULL;
