import { sql } from "drizzle-orm"
import { check, foreignKey, integer, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core"
import { organization, user } from "./auth.js"
import { adminSchema } from "./schemas.js"

/**
 * La carga de los datos de una clínica nueva (ADR 0104): cada fila del origen
 * que ya entró, con lo que quedó. Volver a cargar el mismo plan, o seguir una
 * carga cortada, no crea otra ficha ni otra cita: la clave de la fila ya está
 * aquí. Solo el rol owner la toca: la carga la hace la administración.
 *
 * - `kind`: qué se cargó, `paciente` (la persona y su ficha), `cita` (una cita
 *   del día de corte) o `balance` (lo que debía o tenía a favor). La clave de una cita puede ser la misma que la de un
 *   paciente (su número de historia): por eso el tipo va en la clave.
 * - `sourceKey`: la clave de la fila en el plan (su número de historia, o la
 *   huella que le dio la preparación).
 * - `outcome`: `creada` (la carga la creó) o `existente` (ya estaba en la
 *   clínica y no se tocó).
 * - `contactId` no es una clave foránea a propósito. La fila es de odentIA,
 *   no actividad de la persona: no debe impedir que su ficha pase a su
 *   contacto real (`is_placeholder_person` mira toda clave foránea a
 *   `contact`). Y si la persona se reemplaza o se borra, la fila queda, así
 *   que volver a cargar el plan no la trae de vuelta. Por lo mismo, `patientId`
 *   y `recordId` tampoco son claves foráneas: la ficha sigue aunque su persona
 *   pase a otro contacto, y por ella se encuentra al paciente de una cita.
 * - `recordId` y `recordVersion`: lo que creó la fila (la cita) y su versión al
 *   cargarla. Si la clínica la cambió después, volver a cargar no la pisa.
 * - `rowSha256`: la huella de la fila del plan, para saber si cambió en el archivo.
 */
export const CLINIC_IMPORT_KINDS = ["paciente", "cita", "balance"] as const
export type ClinicImportKind = (typeof CLINIC_IMPORT_KINDS)[number]
export const CLINIC_IMPORT_OUTCOMES = ["creada", "existente"] as const
export type ClinicImportOutcome = (typeof CLINIC_IMPORT_OUTCOMES)[number]

export const clinicImportRow = adminSchema.table(
  "clinic_import_row",
  {
    organizationId: text("organization_id").notNull(),
    kind: text("kind").notNull().default("paciente"),
    sourceKey: text("source_key").notNull(),
    contactId: uuid("contact_id"),
    patientId: uuid("patient_id"),
    recordId: uuid("record_id"),
    recordVersion: integer("record_version"),
    rowSha256: text("row_sha256"),
    outcome: text("outcome").notNull(),
    /** Huella del plan con que entró. */
    planSha256: text("plan_sha256").notNull(),
    /** De qué archivo y fila del origen salió. */
    originFile: text("origin_file"),
    originRow: integer("origin_row"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "clinic_import_row_pkey",
      columns: [table.organizationId, table.kind, table.sourceKey],
    }),
    foreignKey({
      name: "clinic_import_row_organization_id_fkey",
      columns: [table.organizationId],
      foreignColumns: [organization.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "clinic_import_row_created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [user.id],
    }),
    check("clinic_import_row_outcome_check", sql`${table.outcome} IN ('creada','existente')`),
    check("clinic_import_row_kind_check", sql`${table.kind} IN ('paciente','cita','balance')`),
    // Una persona cargada tiene su contacto; una cita o un saldo, su paciente y lo creado.
    check(
      "clinic_import_row_kind_refs_check",
      sql`(${table.kind} = 'paciente' AND ${table.contactId} IS NOT NULL) OR (${table.kind} IN ('cita','balance') AND ${table.patientId} IS NOT NULL AND ${table.recordId} IS NOT NULL)`,
    ),
  ],
)
