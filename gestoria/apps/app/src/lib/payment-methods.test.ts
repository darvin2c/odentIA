import { describe, expect, it } from "vitest"
import {
  advanceSummaryText,
  cciCheck,
  cciIssue,
  cciReady,
  cobrosWarnings,
  onDeliverySummaryLine,
  placesSummaryText,
  walletPreview,
  whoConfirms,
} from "./payment-methods"

/**
 * Lo que la pantalla dice mientras se escribe: los mismos casos del servidor (`apps/api/src/
 * cci.test.ts`), CCI publicados por quienes los usan para recibir dinero.
 */
describe("el CCI mientras se escribe", () => {
  it("acepta los CCI publicados y dice lo que falta o no coincide", () => {
    expect(cciCheck("00219310305421606614")).toBe("ok")
    expect(cciCheck("002-194-008283576082-96")).toBe("ok")
    expect(cciCheck("002 191 002345678012 55")).toBe("control")
    expect(cciCheck("0021931030")).toBe("incompleto")
    expect(cciCheck("")).toBe("vacio")
    expect(cciCheck("00219A")).toBe("numeros")
  })

  it("dice como error un CCI de otro banco que el elegido, aunque sus dígitos cuadren", () => {
    const banks = [
      { code: "002", short: "BCP", name: "Banco de Crédito del Perú (BCP)" },
      { code: "003", short: "Interbank", name: "Interbank" },
    ]
    expect(cciIssue("002 191 002345678012 53", "002", banks)).toBeNull()
    expect(cciIssue("003 200 003012345678 39", "002", banks)).toBe(
      "Ese CCI es de Interbank, no de BCP: revisa el banco o el CCI.",
    )
    expect(cciIssue("003 200 003012345678 39", "", banks)).toBeNull()
    expect(cciIssue("002 191 002345678012 55", "002", banks)).toMatch(/dígitos de control/)
    expect(cciIssue("0021931030", "002", banks)).toBe("Faltan números: el CCI tiene 20.")
    expect(cciIssue("", "002", banks)).toBeNull()
    expect(cciReady("0021931030")).toBe(false)
    expect(cciReady("002 191 002345678012 55")).toBe(true)
    expect(cciReady("00219A")).toBe(true)
  })
})

describe("Cobros en tres formas", () => {
  it("quién confirma cada forma", () => {
    expect(whoConfirms({ kind: "yape", collection: "proof" })).toBe("Tú o Ventas, con la captura")
    expect(whoConfirms({ kind: "pos", collection: "on_delivery" })).toBe(
      "El repartidor, con la foto del voucher",
    )
  })

  it("así le llega a la clienta el dato de Yape", () => {
    // Sin «escanear este QR»: hoy ningún canal manda la imagen.
    expect(walletPreview("yape", "+51987654321", "Rosa Quispe M.", "S/ 141")).toBe(
      "Puedes yapear S/ 141 al 987 654 321 (Rosa Quispe M.). Mándame la captura y te confirmo.",
    )
  })

  it("resume adelanto, zonas y la línea que ve Entregas", () => {
    expect(advanceSummaryText({ advance: "shipping", advancePercent: null })).toBe(
      "Paga el envío antes de que salga (en línea o con captura). El resto, en la puerta.",
    )
    expect(
      placesSummaryText([
        {
          methodId: "1",
          method: "Reparto",
          type: "DeliveryModeOwnFleet",
          zone: "Lima Centro",
          districts: [],
          accepts: true,
        },
        {
          methodId: "1",
          method: "Reparto",
          type: "DeliveryModeOwnFleet",
          zone: "Lima Norte",
          districts: [],
          accepts: true,
        },
        {
          methodId: "2",
          method: "Recojo",
          type: "OnSitePickup",
          zone: null,
          districts: [],
          accepts: true,
        },
      ]),
    ).toBe("Lima Centro y Lima Norte, y al recoger en tienda. Se eligen en Entregas.")
    expect(
      onDeliverySummaryLine({ enabled: false, maxCents: 30000, onlyReturning: false }, "PEN"),
    ).toBe("Pago al recibir: apagado en Cobros")
    expect(
      onDeliverySummaryLine({ enabled: true, maxCents: 30000, onlyReturning: false }, "PEN").replace(
        /\s/g,
        " ",
      ),
    ).toBe("Pago al recibir, hasta S/ 300, para todas")
  })

  it("avisa cuando chocan Cobros y Entregas, sin frenar", () => {
    const zoneYes = [
      {
        methodId: "1",
        method: "Reparto",
        type: "DeliveryModeOwnFleet" as const,
        zone: "Cerca",
        districts: [],
        accepts: true,
      },
    ]
    const ids = (w: ReturnType<typeof cobrosWarnings>) => w.map((x) => x.id)
    expect(
      ids(
        cobrosWarnings({
          policy: { enabled: true, advance: "shipping", advanceOnFailure: "cover_trip" },
          failedTrip: "store",
          places: zoneYes,
          onlineActive: false,
          proofActive: false,
          hasCashOrPos: false,
        }),
      ),
    ).toEqual([
      "no_door_method",
      "trip_covered_by_store",
      "advance_without_prepay",
      "only_on_delivery",
    ])
    expect(
      ids(
        cobrosWarnings({
          policy: { enabled: true, advance: "none", advanceOnFailure: "cover_trip" },
          failedTrip: "customer",
          places: [{ ...zoneYes[0]!, accepts: false }],
          onlineActive: true,
          proofActive: true,
          hasCashOrPos: true,
        }),
      ),
    ).toEqual(["no_places_accept"])
    expect(
      cobrosWarnings({
        policy: { enabled: false, advance: "shipping", advanceOnFailure: "cover_trip" },
        failedTrip: "store",
        places: [],
        onlineActive: false,
        proofActive: false,
        hasCashOrPos: false,
      }),
    ).toEqual([])
  })
})
