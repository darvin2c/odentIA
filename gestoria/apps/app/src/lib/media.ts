import { useQuery } from "@tanstack/react-query"
import { api } from "./api"

/**
 * Las fotos y los videos del producto en la pantalla (ADR 0236). El servidor da enlaces firmados
 * que vencen a los 10 minutos: la lista se vuelve a pedir antes. Aquí también se prepara lo que se
 * sube: la foto se achica en el navegador y el video se pasa a lo que acepta WhatsApp (MP4 con
 * H.264 Main sin cuadros B, AAC y el índice al principio), con Mediabunny: sobre WebCodecs o,
 * donde el navegador no puede volver a codificarlo, copiando sus cuadros.
 */

export interface MediaPhoto {
  id: string
  position: number
  colorId: string | null
  colorMain: boolean
  width: number | null
  height: number | null
  cutout: "proposed" | "used" | null
  urls: {
    thumbnail: string
    storefront: string
    original: string
    cutout: { thumbnail: string; storefront: string } | null
  } | null
}

export interface MediaVideo {
  id: string
  colorId: string | null
  label: string
  durationMs: number
  width: number
  height: number
  urls: { video: string; poster: string }
}

export interface ProductMedia {
  photos: MediaPhoto[]
  videos: MediaVideo[]
  expiresAt: string
}

export const MEDIA_KEY = (storeId: string, productId: string) => ["medios", storeId, productId]

/** Las fotos y los videos con sus enlaces; se renuevan antes de que venzan. */
export function useProductMedia(storeId: string, productId: string) {
  return useQuery({
    queryKey: MEDIA_KEY(storeId, productId),
    queryFn: () => api<ProductMedia>(`/api/stores/${storeId}/products/${productId}/media`),
    staleTime: 4 * 60_000,
    refetchInterval: 8 * 60_000,
  })
}

/** Lo que el servidor dice cuando no hay dónde guardar fotos ni videos. */
export const MEDIA_OFF = "MEDIA_OFF"

/** Lo más que se sube: lo mismo que acepta el servidor. */
export const MAX_PHOTOS = 12
export const MAX_VIDEO_BYTES = 16_000_000
export const MAX_VIDEO_SECONDS = 30

export const isVideoFile = (file: File) =>
  file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|3gp)$/i.test(file.name)
export const isImageFile = (file: File) =>
  file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)

/**
 * Achica una foto antes de subirla: hasta 2400 px por lado y en JPEG (la original que guarda la
 * tienda; el servidor arma las copias). La foto que ya es chica y JPEG se sube como está.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(
      "No pudimos abrir esa foto. Prueba con una en JPG, PNG o WebP (las del iPhone: en «Más compatible»).",
    )
  })
  const longest = Math.max(bitmap.width, bitmap.height)
  if (longest <= 2400 && file.size <= 3_000_000 && /image\/(jpeg|png|webp)/.test(file.type)) {
    bitmap.close()
    return file
  }
  const scale = Math.min(1, 2400 / longest)
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  // Una PNG o WebP puede traer el fondo transparente (un recorte): va en WebP, que lo guarda.
  const keepsAlpha = /image\/(png|webp)/.test(file.type)
  const encode = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.88))
  const webp = keepsAlpha ? await encode("image/webp") : null
  const blob = webp?.type === "image/webp" ? webp : await encode("image/jpeg")
  if (!blob) throw new Error("No se pudo preparar la foto. Prueba con otra.")
  return blob
}

export interface PreparedVideo {
  video: Blob
  poster: Blob
  durationMs: number
  /** Traía sonido y este navegador no pudo prepararlo: se le dice a la persona. */
  silenced: boolean
}

/** Un mensaje para la persona: el video no se pudo preparar, y qué hacer. */
export class VideoProblem extends Error {}

type Mediabunny = typeof import("mediabunny")
type VideoTrack = import("mediabunny").InputVideoTrack
type AudioTrack = import("mediabunny").InputAudioTrack
type Output = import("mediabunny").Output

/** Lo que se hace con el sonido: copiarlo (ya es AAC), pasarlo a AAC, o no hay cómo. */
type Sound = { kind: "copy" | "encode"; track: AudioTrack } | { kind: "none"; silenced: boolean }

/** H.264 Main 3.1 y, si no, Baseline 3.1: lo que WhatsApp muestra también en Android. */
const ENCODE_PROFILES = ["avc1.4d401f", "avc1.42001f"]
const VIDEO_BITRATE = 1_600_000

const NEWER = "Súbelo desde Chrome o Edge al día, en una computadora o un celular más nuevo."

/**
 * Pasa un video a lo que acepta WhatsApp: hasta 720 px por lado, H.264 Main (o Baseline, sin
 * cuadros B), AAC y el índice al principio, por debajo de 16 MB. Devuelve también el póster (el
 * primer cuadro). Sin WebCodecs, o si el navegador no puede con ese video, el que ya viene en un
 * formato que WhatsApp acepta se copia sin volver a codificarlo; si no, se dice qué hacer y se
 * deja seguir con las fotos.
 */
export async function prepareVideo(
  file: File,
  onProgress?: (part: number) => void,
): Promise<PreparedVideo> {
  const mb = await import("mediabunny").catch(() => {
    throw new VideoProblem(
      "No se pudo cargar lo que prepara el video. Revisa tu conexión y recarga la página.",
    )
  })
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new VideoProblem("No encontramos el video en ese archivo.")
    const seconds = await input.computeDuration()
    if (seconds > MAX_VIDEO_SECONDS + 0.5)
      throw new VideoProblem(
        `El video dura ${Math.round(seconds)} segundos: hasta ${MAX_VIDEO_SECONDS}. Recórtalo en el celular y vuelve a subirlo.`,
      )
    const sound = await soundOf(mb, await input.getPrimaryAudioTrack())
    const progress = (at: number) =>
      onProgress?.(Math.min(0.99, Math.max(0, at) / Math.max(0.1, seconds)))

    const plan = await encodePlan(mb, track)
    let made: { video: Blob; poster: Blob } | null = null
    if (plan) {
      try {
        made = await encodeVideo(mb, track, sound, plan, progress)
      } catch (error) {
        if (error instanceof VideoProblem) throw error
        // Un codificador que dice que puede y falla a medias (equipos antiguos): queda copiarlo.
        console.warn("No se pudo volver a codificar el video; se intenta copiarlo.", error)
      }
    }
    made ??= await copyVideo(mb, file, track, sound, progress)
    onProgress?.(1)
    return {
      ...made,
      durationMs: Math.round(seconds * 1000),
      silenced: sound.kind === "none" && sound.silenced,
    }
  } catch (error) {
    if (error instanceof VideoProblem) throw error
    console.warn("No se pudo preparar el video.", error)
    throw new VideoProblem(
      "No pudimos leer ese video. Prueba con uno grabado con la cámara del celular.",
    )
  } finally {
    input.dispose?.()
  }
}

/** El AAC se copia sin codificar: Safari antes del 26 y Chrome en Linux no codifican AAC. */
async function soundOf(mb: Mediabunny, track: AudioTrack | null): Promise<Sound> {
  if (!track) return { kind: "none", silenced: false }
  if ((await track.getCodec()) === "aac") return { kind: "copy", track }
  const can =
    typeof AudioDecoder !== "undefined" &&
    typeof AudioEncoder !== "undefined" &&
    (await track.canDecode()) &&
    (await mb.canEncodeAudio("aac"))
  return can ? { kind: "encode", track } : { kind: "none", silenced: true }
}

interface EncodePlan {
  width: number
  height: number
  codec: string
}

/** Con qué se puede volver a codificar este video aquí; null si el navegador no puede. */
async function encodePlan(mb: Mediabunny, track: VideoTrack): Promise<EncodePlan | null> {
  if (typeof VideoEncoder === "undefined" || typeof VideoDecoder === "undefined") return null
  if (!(await track.canDecode())) return null
  const scale = Math.min(1, 720 / Math.max(track.displayWidth, track.displayHeight))
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2)
  const width = even(track.displayWidth)
  const height = even(track.displayHeight)
  for (const codec of ENCODE_PROFILES) {
    const options = { width, height, bitrate: VIDEO_BITRATE, fullCodecString: codec }
    if (await mb.canEncodeVideo("avc", options)) return { width, height, codec }
  }
  return null
}

function newOutput(mb: Mediabunny) {
  const target = new mb.BufferTarget()
  const output = new mb.Output({
    format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  })
  return { output, target }
}

/** Suma el sonido al archivo nuevo y devuelve cómo llenarlo (después de `output.start()`). */
function addSound(mb: Mediabunny, output: Output, sound: Sound): () => Promise<void> {
  if (sound.kind === "none") return async () => {}
  const { track } = sound
  if (sound.kind === "copy") {
    const source = new mb.EncodedAudioPacketSource("aac")
    output.addAudioTrack(source)
    return async () => {
      const decoderConfig = (await track.getDecoderConfig()) ?? undefined
      for await (const packet of new mb.EncodedPacketSink(track).packets()) {
        // Lo que queda entero antes del cero es el arranque del codificador: no se oye.
        if (packet.timestamp + packet.duration <= 0) continue
        await source.add(packet, { decoderConfig })
      }
      source.close()
    }
  }
  const source = new mb.AudioSampleSource({ codec: "aac", bitrate: 96_000 })
  output.addAudioTrack(source)
  return async () => {
    for await (const sample of new mb.AudioSampleSink(track).samples()) {
      await source.add(sample)
      sample.close()
    }
    source.close()
  }
}

/** El archivo armado, si cabe en lo que acepta WhatsApp. */
function fileOf(buffer: ArrayBuffer | null, tooHeavy: string): Blob {
  if (!buffer) throw new Error("sin archivo")
  if (buffer.byteLength > MAX_VIDEO_BYTES) throw new VideoProblem(tooHeavy)
  return new Blob([buffer], { type: "video/mp4" })
}

const jpegOf = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85))

/** El camino de siempre: cuadro por cuadro, achicado, con WebCodecs. */
async function encodeVideo(
  mb: Mediabunny,
  track: VideoTrack,
  sound: Sound,
  { width, height, codec }: EncodePlan,
  progress: (at: number) => void,
) {
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")
  if (!context) throw new VideoProblem("No se pudo preparar el video. Prueba con otro.")
  const { output, target } = newOutput(mb)
  const source = new mb.CanvasSource(canvas, {
    codec: "avc",
    fullCodecString: codec,
    bitrate: VIDEO_BITRATE,
    keyFrameInterval: 2,
  })
  output.addVideoTrack(source, { frameRate: 30 })
  const pumpSound = addSound(mb, output, sound)
  try {
    await output.start()
    let poster: Blob | null = null
    const video = async () => {
      for await (const sample of new mb.VideoSampleSink(track).samples()) {
        context.fillStyle = "#000"
        context.fillRect(0, 0, width, height)
        sample.drawWithFit(context, { fit: "contain" })
        poster ??= await jpegOf(canvas)
        await source.add(sample.timestamp, sample.duration)
        progress(sample.timestamp)
        sample.close()
      }
      source.close()
    }
    await Promise.all([video(), pumpSound()])
    await output.finalize()
    if (!poster) throw new Error("sin cuadros")
    return {
      video: fileOf(
        target.buffer,
        "Aun achicado, el video pesa más de 16 MB, lo que acepta WhatsApp. Prueba con uno más corto.",
      ),
      poster: poster as Blob,
    }
  } catch (error) {
    await output.cancel().catch(() => {})
    throw error
  }
}

/**
 * Sin volver a codificar: solo se rearma el archivo (el índice al principio) con los mismos
 * cuadros, su tamaño y su giro. Sirve para H.264 Main o Baseline sin cuadros B, que es lo que
 * acepta el servidor (`video.ts`). No necesita WebCodecs.
 */
async function copyVideo(
  mb: Mediabunny,
  file: File,
  track: VideoTrack,
  sound: Sound,
  progress: (at: number) => void,
) {
  const codec = await track.getCodec()
  if (codec === "hevc")
    throw new VideoProblem(
      "Este navegador no puede convertir videos HEVC. En el iPhone, elige Ajustes › Cámara › Formatos › «Más compatible» y graba otra vez, o súbelo desde un equipo más nuevo.",
    )
  const cannot = () => new VideoProblem(`Este navegador no puede preparar ese video. ${NEWER}`)
  const profile = (await track.getCodecParameterString())?.split(".")[1]?.slice(0, 2).toLowerCase()
  // 42: Baseline; 4d: Main.
  if (codec !== "avc" || (profile !== "42" && profile !== "4d")) throw cannot()
  const tooHeavy = `El video pesa más de 16 MB, lo que acepta WhatsApp, y este navegador no puede achicarlo. ${NEWER}`
  // Con holgura: el archivo puede traer pistas que no se copian.
  if (file.size > MAX_VIDEO_BYTES * 1.5) throw new VideoProblem(tooHeavy)
  const packets = new mb.EncodedPacketSink(track)
  let latest = Number.NEGATIVE_INFINITY
  for await (const packet of packets.packets(undefined, undefined, { metadataOnly: true })) {
    // Un cuadro que se muestra antes que el guardado antes que él: hay cuadros B.
    if (packet.timestamp < latest) throw cannot()
    latest = packet.timestamp
  }
  const poster = await posterOf(file)
  if (!poster) throw cannot()

  const { output, target } = newOutput(mb)
  const source = new mb.EncodedVideoPacketSource("avc")
  output.addVideoTrack(source, { rotation: track.rotation })
  const pumpSound = addSound(mb, output, sound)
  await output.start()
  const video = async () => {
    const decoderConfig = (await track.getDecoderConfig()) ?? undefined
    for await (const packet of packets.packets()) {
      await source.add(packet, { decoderConfig })
      progress(packet.timestamp)
    }
    source.close()
  }
  await Promise.all([video(), pumpSound()])
  await output.finalize()
  return { video: fileOf(target.buffer, tooHeavy), poster }
}

/** El primer cuadro con el reproductor del navegador, que no necesita WebCodecs. */
async function posterOf(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file)
  const player = document.createElement("video")
  player.muted = true
  player.playsInline = true
  player.preload = "auto"
  try {
    const ready = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 10_000)
      const done = (ok: boolean) => {
        clearTimeout(timer)
        resolve(ok)
      }
      player.addEventListener("loadeddata", () => done(true), { once: true })
      player.addEventListener("error", () => done(false), { once: true })
      player.src = url
      // El iPhone no carga ningún cuadro hasta que se le pide reproducir (sin sonido sí puede).
      player.play()?.catch(() => {})
    })
    player.pause()
    if (!ready || !player.videoWidth) return null
    const scale = Math.min(1, 720 / Math.max(player.videoWidth, player.videoHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(player.videoWidth * scale)
    canvas.height = Math.round(player.videoHeight * scale)
    const context = canvas.getContext("2d")
    if (!context) return null
    context.drawImage(player, 0, 0, canvas.width, canvas.height)
    return await jpegOf(canvas)
  } finally {
    player.removeAttribute("src")
    player.load()
    URL.revokeObjectURL(url)
  }
}

/** «0:12»: cuánto dura un video. */
export function duration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** Mueve un elemento de una lista a otra posición. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item as T)
  return next
}
