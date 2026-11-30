/**
 * Validación del RUC peruano (11 cifras + dígito verificador) y borrador temporal de factura en la
 * sesión del navegador, para enviar los datos a `/api/order/:token/invoice` al crearse el pedido.
 */

export interface InvoiceDraft {
  taxId: string
  legalName: string
  taxAddress: string
  email: string
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function cleanRuc(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 11)
}

export function isValidRuc(raw: string): boolean {
  const ruc = cleanRuc(raw)
  if (!/^(10|15|17|20)\d{9}$/.test(ruc)) return false
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
  const sum = weights.reduce((acc, w, i) => acc + w * Number(ruc[i]), 0)
  const check = (11 - (sum % 11)) % 10
  return check === Number(ruc[10])
}

export function validateInvoiceForm(
  form: InvoiceDraft,
  hasExistingMasked = false,
): Record<string, string> {
  const errors: Record<string, string> = {}
  const ruc = cleanRuc(form.taxId)
  if (!hasExistingMasked || ruc.length > 0) {
    if (!isValidRuc(ruc)) errors.taxId = "Revisa el RUC: no es un número válido."
  }
  if (!hasExistingMasked || form.legalName.trim().length > 0 || ruc.length > 0) {
    if (!form.legalName.trim()) errors.legalName = "Falta la razón social."
  }
  if (!hasExistingMasked || form.taxAddress.trim().length > 0 || ruc.length > 0) {
    if (!form.taxAddress.trim()) errors.taxAddress = "Falta la dirección fiscal."
  }
  if (!hasExistingMasked || form.email.trim().length > 0) {
    if (!form.email.trim()) errors.email = "Falta el correo para enviarte la factura."
    else if (!EMAIL_RE.test(form.email.trim())) errors.email = "Revisa el correo."
  }
  return errors
}

const keyOf = (link: string) => `gestoria-invoice-draft:${link}`

export function readInvoiceDraft(link: string): InvoiceDraft | null {
  try {
    const raw = sessionStorage.getItem(keyOf(link))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<InvoiceDraft>
    if (!parsed.taxId || !parsed.legalName) return null
    return {
      taxId: String(parsed.taxId),
      legalName: String(parsed.legalName),
      taxAddress: String(parsed.taxAddress ?? ""),
      email: String(parsed.email ?? ""),
    }
  } catch {
    return null
  }
}

export function writeInvoiceDraft(link: string, draft: InvoiceDraft | null) {
  try {
    if (draft) sessionStorage.setItem(keyOf(link), JSON.stringify(draft))
    else sessionStorage.removeItem(keyOf(link))
  } catch {
    // Sin sessionStorage vive en memoria.
  }
}
