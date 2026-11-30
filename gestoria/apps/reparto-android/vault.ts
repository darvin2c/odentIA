import { bytesToHex, hexToBytes } from "@noble/hashes/utils"
import { getRandomBytes } from "expo-crypto"
import { File, Paths } from "expo-file-system"
import * as SecureStore from "expo-secure-store"
import { KEY_BYTES, NONCE_BYTES, seal, unseal } from "./seal"

/**
 * Lo que la app guarda para abrir al instante. Va cifrado en la carpeta privada de la app (sin
 * copias de Android) y la llave queda en el almacén seguro, protegida por Android Keystore. Solo
 * se escribe para la cuenta abierta y todo se borra al cerrar sesión o cambiar de cuenta.
 */
export type Drawer = "identity" | "today"
const DRAWERS: Drawer[] = ["identity", "today"]
const KEY = "courier.cache-key"

/** La única cuenta para la que se puede escribir; null después de borrar. */
let owner: string | null = null
let making: Promise<Uint8Array> | null = null

const fileOf = (drawer: Drawer) => new File(Paths.document, `reparto-${drawer}.bin`)
const labelOf = (drawer: Drawer, who: string) => `${drawer}:${who}`

async function storedKey() {
  const text = await SecureStore.getItemAsync(KEY)
  return text ? hexToBytes(text) : null
}

function key() {
  making ??= (async () => {
    const found = await storedKey()
    if (found?.length === KEY_BYTES) return found
    const fresh = getRandomBytes(KEY_BYTES)
    await SecureStore.setItemAsync(KEY, bytesToHex(fresh))
    return fresh
  })().catch((error) => {
    making = null
    throw error
  })
  return making
}

export function openVault(who: string) {
  owner = who
}

export async function keep(drawer: Drawer, who: string, value: unknown): Promise<void> {
  if (owner !== who) return
  try {
    const secret = await key()
    // Mientras se leía la llave pudo cerrarse la sesión: entonces no se escribe nada.
    if (owner !== who) return
    const target = fileOf(drawer)
    if (!target.exists) target.create()
    target.write(
      seal(secret, getRandomBytes(NONCE_BYTES), labelOf(drawer, who), JSON.stringify(value)),
    )
  } catch {
    // Sin poder guardar, la próxima vez se abre esperando al servidor.
  }
}

export async function recall<T>(drawer: Drawer, who: string): Promise<T | null> {
  try {
    const target = fileOf(drawer)
    const secret = await storedKey()
    if (!secret || !target.exists) return null
    const text = unseal(secret, labelOf(drawer, who), target.bytesSync())
    return text ? (JSON.parse(text) as T) : null
  } catch {
    return null
  }
}

export function discard(drawer: Drawer): void {
  try {
    const target = fileOf(drawer)
    if (target.exists) target.delete()
  } catch {
    // Sin la llave (se borra al cerrar sesión) igual no se puede abrir.
  }
}

/** Borra los archivos y la llave: lo que quedara ya no se puede leer. */
export async function wipeVault(): Promise<void> {
  owner = null
  making = null
  for (const drawer of DRAWERS) discard(drawer)
  await SecureStore.deleteItemAsync(KEY).catch(() => undefined)
}
