import { readdirSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

/**
 * Los valores guardados de gestorIA están en inglés (rename/README.md): ninguna regla CHECK, valor
 * por defecto ni índice parcial del esquema final, ni el SQL de las migraciones que siguen a la
 * 0089 (funciones, disparadores, vista del saldo y reglas de acceso, que el typecheck no ve), lleva
 * uno de los valores de antes en español. No necesita base.
 */
const FROM_BEFORE = new Set([
  "abierta",
  "abierto",
  "aceptado",
  "activa",
  "agencia",
  "ajuste",
  "al_recibir",
  "anulacion",
  "anulado",
  "aprobada",
  "aprobado",
  "asignada",
  "aviso",
  "bloqueada",
  "calzado",
  "cambiada",
  "cambiado",
  "cambio",
  "captura",
  "cargo_perdonado",
  "catalogo.carga",
  "catalogo.hoja",
  "catalogo.plantilla",
  "catalogo.producto",
  "cerrada",
  "cerrado",
  "chica",
  "clienta",
  "cliente",
  "cobro_antes",
  "cobro_resto",
  "comprobante",
  "configuracion.entrega",
  "configuracion.marca",
  "configuracion.pago",
  "configuracion.sofi",
  "configuracion.tienda",
  "configuracion.whatsapp",
  "confirmado",
  "cosmetica",
  "creada",
  "creado",
  "cuenta.cerrada",
  "danado",
  "descartada",
  "devolucion",
  "dinero",
  "dinero_devuelto",
  "duda",
  "efectivo",
  "elige",
  "empacado",
  "empaque_deshecho",
  "en_camino",
  "en_curso",
  "en_duda",
  "en_tienda",
  "entrada",
  "entregado",
  "enviado",
  "enviando",
  "envio",
  "equipo",
  "equipo.quitado",
  "equipo.rol",
  "falla",
  "falla_foto",
  "fallo",
  "fijo",
  "frecuente",
  "garantia",
  "grande",
  "gratis",
  "hecha",
  "hogar",
  "interior",
  "invitacion.aceptada",
  "invitacion.anulada",
  "invitacion.creada",
  "invitacion.enviada",
  "lista",
  "medida",
  "medio",
  "mirando",
  "mitad",
  "nada",
  "no_coincide",
  "no_entregado",
  "no_quiere",
  "nueva",
  "omitido",
  "otra_dev_saldo",
  "otra_saldo_dev",
  "otro",
  "otro_modelo",
  "paga_con",
  "pagado",
  "pago_confirmado",
  "pago_corregido",
  "pago_deshecho",
  "pago_link",
  "pago_no_coincide",
  "pagos",
  "pausa",
  "pedido",
  "permiso",
  "persona",
  "por_cobrar",
  "por_confirmar",
  "por_pagar",
  "por_preparar",
  "por_salir",
  "por_zona",
  "preguntas",
  "preparando",
  "propuesta",
  "prueba",
  "quitada",
  "quitado",
  "rechazada",
  "rechazado",
  "recibido",
  "recoger",
  "recogido",
  "recojo",
  "repartidor",
  "repartidor.agregado",
  "repartidor.cambiado",
  "repartidor.dejo",
  "repartidor.invitado",
  "repartidor.quitado",
  "repartidor.unido",
  "reparto",
  "reprogramado",
  "revisado",
  "revisar",
  "riesgo",
  "ropa",
  "saldo",
  "saldo_otra_dev",
  "salio",
  "se_acuerda",
  "sello",
  "si",
  "sin_celular",
  "sin_compras",
  "sin_enviar",
  "sofi_pedido",
  "solicitado",
  "solo",
  "solo_cambio",
  "soporte.aceptado",
  "soporte.entro",
  "soporte.pedido",
  "soporte.quitado",
  "soporte.rechazado",
  "soporte.salio",
  "tecnologia",
  "tienda",
  "tienda.creada",
  "transferencia",
  "unio",
  "usada",
  "vender",
  "venta",
  "viaje",
  "vuelta",
])

const drizzle = new URL("../drizzle/", import.meta.url)
const read = (path: string) => readFileSync(new URL(path, drizzle), "utf8")
const literalsOf = (sql: string) =>
  [...sql.matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]!).filter((value) => FROM_BEFORE.has(value))

describe("los valores guardados, en inglés", () => {
  it("en las CHECK, los valores por defecto y los índices del esquema final", () => {
    const journal = JSON.parse(read("meta/_journal.json")) as { entries: { idx: number }[] }
    const last = String(journal.entries.at(-1)!.idx).padStart(4, "0")
    const snapshot = JSON.parse(read(`meta/${last}_snapshot.json`)) as {
      tables: Record<string, Record<string, unknown>>
    }
    const found = Object.entries(snapshot.tables).flatMap(
      ([table, { checkConstraints, columns, indexes }]) =>
        literalsOf(JSON.stringify({ checkConstraints, columns, indexes })).map(
          (v) => `${table}: ${v}`,
        ),
    )
    expect(found).toEqual([])
  })

  it("en el SQL de las migraciones posteriores a la 0089", () => {
    const found = readdirSync(drizzle)
      .filter(
        (file) =>
          file.endsWith(".sql") &&
          Number(file.slice(0, 4)) > 89 &&
          !file.startsWith("0092_detalles_en_ingles"),
      )
      .flatMap((file) => {
        const code = read(file).replace(/^\s*--.*$/gm, "")
        return literalsOf(code).map((v) => `${file}: ${v}`)
      })
    expect(found).toEqual([])
  })
})
