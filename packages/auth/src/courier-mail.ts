import { type MailBrand, type MailTemplate, renderEmail } from "@odentia/mail"
import type { AccountApp } from "./apps.js"

/**
 * Los correos de la cuenta que se piden desde gestorIA Reparto (ADR 0252): en vez del enlace al
 * servidor llevan a una página de la web de la app, que no llama a nadie y entrega el token a la
 * app del repartidor. Así tocarlo en un navegador no lo gasta. El token va tras `#`, que no viaja
 * a ningún servidor; la app lo canjea en las rutas de siempre (`/verify-email` y
 * `/access-link/verify`).
 */

/** El encabezado con que la app del repartidor pide un correo que la abra (`1`). */
export const COURIER_APP_HEADER = "x-courier-app"

/** La página que entrega el enlace a la app del repartidor, en las apps de la cuenta que la tienen. */
const COURIER_EMAIL_PATH: Record<AccountApp, string | null> = {
  odentia: null,
  latidia: null,
  vistia: null,
  gestoria: "/courier/email",
}

/**
 * La página de los correos de Reparto de una instancia de la cuenta: en la raíz de su dominio, que
 * sale de la configuración de la instancia, nunca de lo que mande quien pide. Sin app del
 * repartidor, `null`.
 */
export function courierEmailPage(app: AccountApp, cookieDomain: string): string | null {
  const path = COURIER_EMAIL_PATH[app]
  const domain = cookieDomain.trim().toLowerCase().replace(/^\./, "")
  return path && domain ? `https://${domain}${path}` : null
}

export function fromCourierApp(headers: Headers | null | undefined): boolean {
  return headers?.get(COURIER_APP_HEADER) === "1"
}

export function courierEmailLink(page: string, kind: "verify" | "password", token: string): string {
  return `${page}#${kind}=${encodeURIComponent(token)}`
}

type Courier = { firstName?: string | undefined; url: string; brand?: MailBrand | undefined }

const hello = (firstName?: string) => (firstName ? `Hola, ${firstName}. ` : "Hola. ")
const ON_A_COMPUTER = "Si lo abres en una computadora, te diremos que lo abras en tu celular."

export function courierVerifyTemplate({ firstName, url, brand }: Courier): MailTemplate {
  return renderEmail({
    brand,
    subject: "Confirma tu correo para repartir",
    preview: "Toca el botón en tu celular y se abre gestorIA Reparto.",
    title: "Confirma tu correo para repartir",
    paragraphs: [
      `${hello(firstName)}Toca el botón en el celular donde está la app para confirmar tu correo y abrir gestorIA Reparto.`,
    ],
    action: { label: "Confirmar y abrir Reparto", url },
    note: `${ON_A_COMPUTER} Si no creaste esta cuenta, ignora este correo.`,
    reason: "Te escribimos porque se pidió confirmar este correo desde gestorIA Reparto.",
  })
}

export function courierPasswordTemplate({
  firstName,
  url,
  brand,
  expiresText,
}: Courier & { expiresText?: string | undefined }): MailTemplate {
  const expires = expiresText ? `vence a las ${expiresText}` : "vence en 30 minutos"
  return renderEmail({
    brand,
    subject: "Elige tu contraseña de gestorIA Reparto",
    preview: `Se abre en el celular donde está la app. Sirve una sola vez y ${expires}.`,
    title: "Elige tu contraseña",
    paragraphs: [
      `${hello(firstName)}Toca el botón en el celular donde está la app: se abre gestorIA Reparto y eliges tu contraseña.`,
    ],
    action: { label: "Elegir mi contraseña", url },
    note: `Sirve una sola vez y ${expires}. ${ON_A_COMPUTER} Si no lo pediste, ignora este correo: tu contraseña sigue igual.`,
    reason:
      "Te escribimos porque alguien pidió elegir la contraseña de tu cuenta desde gestorIA Reparto.",
  })
}
