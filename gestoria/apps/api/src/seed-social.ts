import { type Db, socialConnection } from "@gestoria/db"

/**
 * La demo de Instagram y Messenger (lienzo «Conectar WhatsApp, Instagram y Messenger»): Instagram
 * conectado con «Conectar con Instagram» y Messenger caído porque Facebook pidió volver a entrar.
 * Cuentas de ficción y sin clave: lo guardado no abre (no es un secreto cifrado) y nada sale a un
 * canal. La pantalla no le pregunta a Meta por una tienda demo. Nunca corre en producción.
 */
const NO_KEY = "semilla:sin-clave"

export async function seedDemoSocial(tx: Db, storeId: string): Promise<void> {
  const now = Date.now()
  const days = (n: number) => new Date(now - n * 86_400_000)
  await tx
    .insert(socialConnection)
    .values([
      {
        storeId,
        channel: "instagram",
        accountId: "17841400000000001",
        appId: "100000000000001",
        displayName: "@calzadosrosa.demo",
        accessTokenEnc: NO_KEY,
        connectedBy: "semilla-rosa",
        connectedAt: days(12),
        scopes: ["instagram_business_basic", "instagram_business_manage_messages"],
        via: "instagram",
        connectedWith: "button",
        tokenExpiresAt: new Date(now + 48 * 86_400_000),
      },
      {
        storeId,
        channel: "messenger",
        accountId: "100000000000002",
        appId: "100000000000003",
        displayName: "Calzados Rosa (demo)",
        accessTokenEnc: NO_KEY,
        connectedBy: "semilla-rosa",
        connectedAt: days(40),
        scopes: ["pages_messaging", "pages_show_list"],
        via: "facebook",
        connectedWith: "button",
        lostAt: days(2),
        lostReason: "password_changed",
      },
    ])
    .onConflictDoNothing()
}
