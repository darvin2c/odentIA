import { gcm } from "@noble/ciphers/aes.js"
import { bytesToUtf8, utf8ToBytes } from "@noble/ciphers/utils.js"

/**
 * Cifrado de lo que se guarda en el celular: AES-256-GCM (NIST SP 800-38D) con un número único por
 * escritura. La etiqueta ata cada archivo a su nombre y a su dueño: movido o cambiado, no abre.
 */
export const KEY_BYTES = 32
export const NONCE_BYTES = 12

export function seal(key: Uint8Array, nonce: Uint8Array, label: string, text: string): Uint8Array {
  const sealed = gcm(key, nonce, utf8ToBytes(label)).encrypt(utf8ToBytes(text))
  const box = new Uint8Array(nonce.length + sealed.length)
  box.set(nonce)
  box.set(sealed, nonce.length)
  return box
}

/** Null si la llave, la etiqueta o un solo byte no son los de cuando se guardó. */
export function unseal(key: Uint8Array, label: string, box: Uint8Array): string | null {
  try {
    const opened = gcm(key, box.subarray(0, NONCE_BYTES), utf8ToBytes(label)).decrypt(
      box.subarray(NONCE_BYTES),
    )
    return bytesToUtf8(opened)
  } catch {
    return null
  }
}
