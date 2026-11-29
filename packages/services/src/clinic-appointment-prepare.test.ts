import { describe, expect, it } from "vitest"
import {
  clinicAppointmentMapSchema,
  prepareClinicAppointments,
  readTime,
} from "./clinic-appointment-prepare.js"

const table = [
  ["Agenda de la clínica · exportado el 29/11/2026"],
  ["N° HC", "Fecha", "Hora", "Fin", "Doctor", "Sede", "Estado", "Motivo"],
  [
    "1043",
    "02/12/2026",
    "9:00 a. m.",
    "9:45",
    "Dr. Paredes",
    "Centro",
    "Confirmada",
    "Endodoncia 46, sesión 3",
  ],
  ["1044", "02/12/2026", "16:00", "", "Dra. Torres", "", "Pendiente", ""],
  ["1045", "28/11/2026", "10:00", "10:30", "Dra. Torres", "Centro", "", ""],
  ["1046", "03/12/2026", "11:00", "11:30", "Dra. Torres", "Centro", "Anulada", ""],
  ["1047", "03/12/2026", "11:00", "11:30", "Dr. Nuevo", "Centro", "", ""],
  ["1048", "3/12/26", "11:00", "11:30", "Dra. Torres", "Centro", "", ""],
  ["", "", "", "", "", "", "", ""],
]

const map = clinicAppointmentMapSchema.parse({
  kind: "citas",
  countryCode: "PE",
  cutoff: "2026-11-29",
  files: [
    {
      path: "agenda.xlsx",
      patientKeyPrefix: "",
      columns: {
        patientKey: "N° HC",
        date: "Fecha",
        time: "Hora",
        end: "Fin",
        professional: "Doctor",
        branch: "Sede",
        status: "Estado",
        reason: "Motivo",
      },
      defaults: { branch: "Sede Miraflores", durationMin: 30 },
      professionals: {
        "Dr. Paredes": "luis.paredes@clinica.test",
        "Dra. Torres": "ana.torres@clinica.test",
      },
      branches: { Centro: "Sede Miraflores" },
      dateFormat: "DD/MM/YYYY",
    },
  ],
})

describe("preparar las citas desde la agenda que exporta la clínica", () => {
  it("lee la hora como la escribe la clínica", () => {
    expect(readTime("9:00 a. m.")).toEqual({ value: "09:00" })
    expect(readTime("4:30 pm")).toEqual({ value: "16:30" })
    expect(readTime("16:00:00")).toEqual({ value: "16:00" })
    expect(readTime("0.375")).toEqual({ value: "09:00" })
    expect(readTime("25:00")).toMatchObject({ error: expect.any(String) })
  })

  it("arma una cita por fila y deja fuera, con su motivo, lo que no se puede cargar", () => {
    const { plan, notes, professionals } = prepareClinicAppointments(map, [
      { path: "agenda.xlsx", name: "agenda.xlsx", table, sha256: "a".repeat(64) },
    ])
    expect(plan.appointments).toHaveLength(2)
    expect(plan.appointments[0]).toMatchObject({
      patient: { key: "1043" },
      professional: "luis.paredes@clinica.test",
      branch: "Sede Miraflores",
      date: "2026-12-02",
      time: "09:00",
      durationMin: 45,
      status: "confirmada",
      reason: "Endodoncia 46, sesión 3",
      origin: { file: "agenda.xlsx", row: 3 },
    })
    // Sin sede ni fin: la sede y la duración por defecto del mapa.
    expect(plan.appointments[1]).toMatchObject({
      patient: { key: "1044" },
      branch: "Sede Miraflores",
      durationMin: 30,
      status: "programada",
    })
    const out = notes
      .filter((note) => note.level === "fuera")
      .map((note) => [note.row, note.message])
    expect(out).toEqual([
      [5, "Es de antes del día de corte: ya pasó en el sistema anterior"],
      [6, "Cancelada, atendida o no vino en el sistema anterior: no se carga"],
      [7, "Quien atiende no está en el mapa con su correo (professionals)"],
      [8, expect.stringContaining("año en 2 cifras")],
    ])
    expect(plan.omitted).toHaveLength(4)
    expect(professionals).toContainEqual({ written: "Dr. Nuevo", email: null, appointments: 1 })
  })

  it("la misma agenda da el mismo plan", () => {
    const sources = [{ path: "agenda.xlsx", name: "agenda.xlsx", table, sha256: "a".repeat(64) }]
    expect(prepareClinicAppointments(map, sources).plan).toEqual(
      prepareClinicAppointments(map, sources).plan,
    )
  })
})
