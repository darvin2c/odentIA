import { type Db, store } from "@gestoria/db"
import { eq } from "drizzle-orm"

/**
 * «Datos de la tienda» de Calzados Rosa: su RUC de persona natural en MYPE Tributario, su contacto
 * y las letras «CR». Va después de sus primeros pedidos: esos quedan sin IGV ni letras (así se ve
 * un mes que mezcla) y los que siguen nacen con los dos. El RUC y el nombre son inventados y el
 * WhatsApp es un número reservado para ficción (no es de nadie). Solo para desarrollo y
 * demostraciones, como el resto de `semilla.ts`. Si la tienda ya eligió, no la toca. Tortas
 * Carmen queda sin nada: es la tienda que empieza, y su moneda todavía se puede cambiar.
 */
export async function seedDemoStoreData(tx: Db, storeId: string): Promise<void> {
  const [row] = await tx
    .select({ taxRegime: store.taxRegime })
    .from(store)
    .where(eq(store.id, storeId))
  if (!row || row.taxRegime) return
  await tx
    .update(store)
    .set({
      taxRegime: "rmt",
      taxId: "10456789124",
      legalName: "QUISPE HUAMAN ROSA MARIA",
      fiscalAddress: "Jr. Carabaya 540, Lima",
      contactWhatsapp: "+447700900810",
      contactEmail: "ventas@calzadosrosa.demo",
      socialInstagram: "calzadosrosa.demo",
      socialTiktok: "calzadosrosa.demo",
      orderPrefix: "CR",
    })
    .where(eq(store.id, storeId))
}
