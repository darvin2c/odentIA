import { type Db, storePaymentLink, storePaymentMethod, storePaymentQr } from "@gestoria/db"
import { and, eq, inArray } from "drizzle-orm"
import { demoQrPng } from "./demo-store/images.js"
import { DEMO_PROVIDER_USER } from "./payment-gateway.js"

export { demoQrPng } from "./demo-store/images.js"
import { readSecretsKey, sealSecret } from "./secrets.js"

/**
 * Cobros de Calzados Rosa (lienzo «gestorIA · Configuración, de nuevo», tablero 6): el QR de su
 * Yape y de su Plin y, si el servidor tiene la llave de las credenciales, su Mercado Pago conectado
 * en modo prueba, visible en Integraciones › Mercado Pago y en Cobros (con un token de mentira: crear el link de S/ 1 dirá que Mercado Pago no lo
 * reconoce). Solo para desarrollo y demostraciones, como el resto de `seed.ts`.
 */

const OWNER = "semilla-rosa"

export async function seedDemoPayments(
  tx: Db,
  storeId: string,
  secretsKey: Buffer | null = readSecretsKey(process.env.GESTORIA_SECRETS_KEY),
): Promise<void> {
  const wallets = await tx
    .select({ id: storePaymentMethod.id })
    .from(storePaymentMethod)
    .where(
      and(
        eq(storePaymentMethod.storeId, storeId),
        inArray(storePaymentMethod.kind, ["wallet", "yape", "plin"]),
      ),
    )
  const qr = demoQrPng()
  for (const wallet of wallets)
    await tx
      .insert(storePaymentQr)
      .values({
        storeId,
        methodId: wallet.id,
        contentType: "image/png",
        content: qr,
        updatedBy: OWNER,
      })
      .onConflictDoNothing()
  if (!secretsKey) return
  // Conectada con sus claves (el Access Token de prueba de su propia aplicación), como se conecta
  // hoy sin la aplicación de gestorIA en Mercado Pago. El token es inventado: con la cuenta de la
  // demo (`DEMO_PROVIDER_USER`) nunca se revisa ni queda «sin permiso».
  const token = "TEST-0000000000000000-semilla-calzados-rosa"
  await tx
    .insert(storePaymentLink)
    .values({
      storeId,
      provider: "mercadopago",
      accessTokenEnc: sealSecret(secretsKey, storeId, token),
      connectedWith: "keys",
      mode: "test",
      providerUserId: DEMO_PROVIDER_USER,
      accountLabel: "rosa.quispe@…",
      hint: token.slice(-4),
      connectedBy: OWNER,
    })
    .onConflictDoNothing()
  // Culqi en modo prueba, conectada después (lienzo de pasarelas, tablero 03): sale en «Otras
  // pasarelas», con el pago de prueba por hacer. Las llaves son inventadas y, como la cuenta de la
  // demo, nunca se revisan: su ventana no abre con ellas.
  const culqiSecret = "sk_test_semillacalzadosrosa"
  await tx
    .insert(storePaymentLink)
    .values({
      storeId,
      provider: "culqi",
      accessTokenEnc: sealSecret(secretsKey, storeId, culqiSecret),
      publicKeyEnc: sealSecret(secretsKey, storeId, "pk_test_semillacalzadosrosa"),
      connectedWith: "keys",
      mode: "test",
      providerUserId: DEMO_PROVIDER_USER,
      hint: culqiSecret.slice(-4),
      connectedBy: OWNER,
    })
    .onConflictDoNothing()
}
