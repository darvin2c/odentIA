/**
 * Dónde va cada archivo de gestorIA (ADR 0246): el bucket y la clave, en un solo lugar. Nadie más
 * arma una clave a mano: lo que se guarda, se firma o se borra pasa por estas funciones.
 *
 * Dos buckets privados, según de quién es el dato:
 *
 * - `store` (`GESTORIA_S3_BUCKET`, `gestoria`): lo de la tienda, lo que ella pone para vender.
 *   El logo y la portada, el QR de cada medio de pago, las fotos y los videos del producto, las
 *   fotos de «Cargar muchos» y, cuando exista, la foto de cada persona del equipo. La vitrina
 *   pública firma solo de aquí.
 * - `attachments` (`GESTORIA_S3_ATTACHMENTS_BUCKET`, `gestoria-attachments`): lo de las clientas,
 *   en una carpeta por clienta (la persona única): las fotos que mandó en un mensaje y las
 *   capturas de sus pagos. Borrar a una clienta (Ley 29733) es borrar su carpeta. Nunca se firma
 *   para la vitrina: lo sirve el servidor a quien tiene permiso sobre esa conversación o ese pedido.
 *
 * Lo que todavía no tiene clienta no se inventa: la conversación de quien escribió y aún no compró
 * va a `conversations/<id>` (no se busca a la clienta por el teléfono), el pago de un pedido sin
 * ficha a `orders/<id>` y lo de «Probar a Sofi» a `tests/<conversación>`. Todo en el mismo bucket
 * de las clientas: son datos de una persona aunque no tenga ficha.
 *
 * Las claves van en inglés y en kebab-case, como las rutas de la API. Cada id es un uuid nuevo:
 * una clave nunca cambia de contenido (otra foto es otra clave) y la base la mira con
 * `^[a-z0-9/-]{1,200}$`.
 */

/** Los dos buckets. El nombre de verdad de cada uno sale de las variables (`env.ts`). */
export const BUCKETS = ["store", "attachments"] as const
export type Bucket = (typeof BUCKETS)[number]

const root = (storeId: string) => `stores/${storeId}`

/* ------------------------------------------------------------------ bucket de la tienda */

/** La imagen de «Tu marca»: el logo o la portada (`cover` en la base, `cover` en la clave). */
export const brandImageKey = (storeId: string, kind: "logo" | "cover", id: string) =>
  `${root(storeId)}/brand/${kind}/${id}`

/** El QR de Yape o Plin de un medio de pago. */
export const paymentQrKey = (storeId: string, methodId: string, id: string) =>
  `${root(storeId)}/payment-methods/${methodId}/qr/${id}`

/** La carpeta de una foto del producto: la original y sus copias (`photoFile`). */
export const productPhotoFolder = (storeId: string, productId: string, photoId: string) =>
  `${root(storeId)}/products/${productId}/photos/${photoId}`

/** La carpeta del video de un producto o de un color: el video y su póster (`videoFile`). */
export const productVideoFolder = (storeId: string, productId: string, videoId: string) =>
  `${root(storeId)}/products/${productId}/videos/${videoId}`

/** La carpeta de una foto de «Cargar muchos»: al crear el producto pasa con la misma carpeta. */
export const importPhotoFolder = (storeId: string, importId: string, photoId: string) =>
  `${root(storeId)}/imports/${importId}/photos/${photoId}`

/** Cada propuesta sin fondo, en su carpeta dentro de la de la foto: una nueva nunca pisa otra. */
export const cutoutFolder = (photoFolder: string, cutoutId: string) =>
  `${photoFolder}/cutouts/${cutoutId}`

/**
 * Los archivos de la carpeta de una foto: la original como llegó y las copias que arma el
 * servidor (`images.ts`): `thumbnail` (la lista), `storefront` (la ficha y la web de la tienda)
 * y `whatsapp` (la que manda Sofi).
 */
export const PHOTO_FILES = ["original", "thumbnail", "storefront", "whatsapp"] as const
export type PhotoFile = (typeof PHOTO_FILES)[number]
export const photoFile = (folder: string, file: PhotoFile) => `${folder}/${file}`

/**
 * Los archivos de la carpeta de un video: el video (ya listo para WhatsApp, la pantalla lo achica
 * y el servidor no lo vuelve a armar: es el mismo que manda Sofi) y su póster.
 */
export const VIDEO_FILES = ["original", "poster"] as const
export type VideoFile = (typeof VIDEO_FILES)[number]
export const videoFile = (folder: string, file: VideoFile) => `${folder}/${file}`

/** La foto de una persona del equipo. Hoy no hay: queda la clave para cuando la haya. */
export const memberAvatarKey = (storeId: string, userId: string, id: string) =>
  `${root(storeId)}/members/${userId}/avatar/${id}`

/* ------------------------------------------------------------- bucket de las clientas */

/** La carpeta de una clienta: todo lo suyo. Borrarla es borrar esta carpeta. */
export const customerFolder = (storeId: string, customerId: string) =>
  `${root(storeId)}/customers/${customerId}`

/** La foto de la clienta. Hoy no hay: queda la clave para cuando la haya. */
export const customerAvatarKey = (storeId: string, customerId: string, id: string) =>
  `${customerFolder(storeId, customerId)}/avatar/${id}`

/** De quién es una conversación para guardar lo que llega: su clienta, nadie todavía o una prueba. */
export type ConversationOwner = { customerId: string } | { conversationId: string; test: boolean }

const ownerFolder = (storeId: string, owner: ConversationOwner) =>
  "customerId" in owner
    ? customerFolder(storeId, owner.customerId)
    : `${root(storeId)}/${owner.test ? "tests" : "conversations"}/${owner.conversationId}`

/** Lo que mandó la clienta con un mensaje (hoy, una foto). */
export const messageAttachmentKey = (
  storeId: string,
  owner: ConversationOwner,
  messageId: string,
  attachmentId: string,
) => `${ownerFolder(storeId, owner)}/messages/${messageId}/${attachmentId}`

/** De quién es un pago: la clienta del pedido, el pedido sin ficha o la prueba. */
export type PaymentOwner =
  | { customerId: string }
  | { orderId: string }
  | { conversationId: string; test: true }

/** La carpeta de lo que es de un pago o de un pedido: la clienta, el pedido sin ficha o la prueba. */
const orderOwnerFolder = (storeId: string, owner: PaymentOwner) =>
  "customerId" in owner
    ? customerFolder(storeId, owner.customerId)
    : "orderId" in owner
      ? `${root(storeId)}/orders/${owner.orderId}`
      : `${root(storeId)}/tests/${owner.conversationId}`

/** La captura (o la foto del voucher) de un pago. */
export const paymentReceiptKey = (
  storeId: string,
  owner: PaymentOwner,
  paymentId: string,
  id: string,
) => `${orderOwnerFolder(storeId, owner)}/payments/${paymentId}/receipt/${id}`

/**
 * La factura que la tienda le manda a la clienta (lienzo de pasarelas, tablero 14): el PDF que
 * subió, en la carpeta de la clienta del pedido (lleva sus datos). Una clave por archivo.
 */
export const orderInvoiceKey = (
  storeId: string,
  owner: PaymentOwner,
  orderId: string,
  id: string,
) => `${orderOwnerFolder(storeId, owner)}/invoices/${orderId}/${id}`

export const taxArchiveKey = (
  storeId: string,
  owner: PaymentOwner,
  orderId: string,
  id: string,
  kind: "xml" | "cdr",
) => `${orderOwnerFolder(storeId, owner)}/invoices/${orderId}/${id}/${kind}`

/** La foto que deja el repartidor de un pedido (hoy, el comprobante de la agencia). */
export const orderPhotoFolder = (storeId: string, owner: PaymentOwner, photoId: string) =>
  `${orderOwnerFolder(storeId, owner)}/delivery-photos/${photoId}`

/**
 * Una foto de un cambio o una devolución (la falla que manda la clienta o el recojo): en la
 * carpeta de la clienta del pedido, como sus capturas. Una clave por foto: nunca cambia de contenido.
 */
export const returnCasePhotoKey = (
  storeId: string,
  owner: PaymentOwner,
  caseId: string,
  photoId: string,
) => `${orderOwnerFolder(storeId, owner)}/returns/${caseId}/photos/${photoId}`

/** La foto del perfil de un repartidor (es suya, no de una tienda): en el bucket de la tienda. */
export const courierPhotoFolder = (id: string) => `couriers/profiles/${id}`

/* ------------------------------------------------------------------------- de cuál es */

const ATTACHMENTS = /^stores\/[0-9a-f-]{36}\/(customers|conversations|orders|tests)\//

/** En qué bucket va una clave: lo usa el adaptador para no guardar nada en el que no es. */
export function bucketOf(key: string): Bucket {
  return ATTACHMENTS.test(key) ? "attachments" : "store"
}
