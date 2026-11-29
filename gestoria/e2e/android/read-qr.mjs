// Lee la pantalla del emulador con el mismo lector que usa la cámara de la tienda.
import { readFileSync } from "node:fs"
import readQr from "jsqr"
import sharp from "sharp"

const { data, info } = await sharp(readFileSync(0)).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
const qr = readQr(new Uint8ClampedArray(data), info.width, info.height)
if (!qr) throw new Error("La cámara de la tienda no pudo leer el QR mostrado en Android.")
process.stdout.write(qr.data)
