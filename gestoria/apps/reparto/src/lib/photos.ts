/**
 * La foto que toma el repartidor (el voucher, la captura del Yape, el comprobante de la agencia, su
 * foto): se achica en el celular antes de guardarla en la cola y subirla. Así entra en lo que acepta
 * el servidor para un pago (1,5 MB), pesa poco con poca señal y sale sin los datos de la cámara (el
 * lugar donde se tomó).
 */

/** El lado más largo: se lee bien un voucher o un número de envío. */
const MAX_SIDE = 1600
/** Lo más que pesa: por debajo de lo que acepta el servidor para la foto de un pago. */
export const MAX_BYTES = 1_300_000

export class PhotoError extends Error {}

export async function shrinkPhoto(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
  } catch {
    throw new PhotoError("No pudimos abrir la foto. Tómala otra vez.")
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext("2d")
  if (!context) throw new PhotoError("No pudimos abrir la foto. Tómala otra vez.")
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  for (const quality of [0.82, 0.7, 0.55, 0.4]) {
    // eslint-disable-next-line no-await-in-loop
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    )
    if (blob && blob.size <= MAX_BYTES) return blob
  }
  throw new PhotoError("La foto pesa demasiado. Tómala otra vez, un poco más lejos.")
}
