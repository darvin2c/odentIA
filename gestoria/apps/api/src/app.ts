import {
  type Db,
  MAX_MEDIA_PHOTO_BYTES,
  MAX_PHOTO_BYTES,
  MAX_VIDEO_BYTES,
  type PhotoType,
  STORE_IMAGE_KINDS,
  type StoreImageKind,
  withPerson,
} from "@gestoria/db"
import { APP_CONTRACT_PATHS, CONTRACT_MAX_RECEIPT_BYTES } from "@shared/contract"
import { type Context, Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { cors } from "hono/cors"
import { requestId } from "hono/request-id"
import type { JWTVerifyGetKey } from "jose"
import sharp from "sharp"
import { ZodError, type z, z as zod } from "zod"
import {
  type AccountConfig,
  AccountError,
  accountKeys,
  type Person,
  readAccountToken,
  receiveAccountEvent,
  syncAccountCopy,
} from "./account.js"
import { androidRelease } from "./android-release.js"
import { type UpdateSource, updateFor } from "./android-updates.js"
import {
  approveBrief,
  argosRulesInput,
  argosView,
  campaignModeInput,
  removeFromBrief,
  setCampaignMode,
  updateArgosRules,
} from "./argos-view.js"
import { collectPendingRests } from "./automations.js"
import {
  brandInput,
  checkAvailableLinkName,
  checkLinkName,
  type ImageChange,
  imageKindOf,
  saveStoreBrand,
  storeBrand,
  storeImageContent,
} from "./brand.js"
import {
  addLoadPhoto,
  createFromDraft,
  createFromLoad,
  discardLoad,
  draftProduct,
  draftReadiness,
  draftReadinessInput,
  joinLoadItems,
  loadBulkPatch,
  loadDetail,
  loadItemPatch,
  loadPhotoPatch,
  loadSheet,
  moveLoadPhoto,
  openDraft,
  openLoad,
  removeLoadPhoto,
  storeDrafts,
  storeLoads,
  updateLoadItem,
  updateLoadItems,
} from "./bulk-loads.js"
import { cashBox, cashDay, receiveCash, receiveInput } from "./cash.js"
import {
  catalog,
  createProduct,
  deleteProduct,
  imageType,
  photoPatch,
  productDetail,
  productHistory,
  productInput,
  productPatch,
  removeVariant,
  updatePhoto,
  updateProduct,
  updateVariant,
  variantPatch,
} from "./catalog.js"
import {
  askAriadna,
  askForHelp,
  askSupport,
  type ContractConfig,
  helpAskInput,
  helpCases,
  helpFeedbackInput,
  helpRequestInput,
  helpScreen,
  planReceiptInput,
  planView,
  sendHelpFeedback,
  sendReceipt,
  supportInput,
} from "./contract.js"
import { receiveAdminRequest } from "./contract-orders.js"
import {
  courierAgency,
  courierAgencyInput,
  courierCash,
  courierDelivered,
  courierDeliverInput,
  courierMe,
  courierMissed,
  courierMissedInput,
  courierPhoto,
  courierPhotoOf,
  courierPickedUp,
  courierPickupInput,
  courierProductPhoto,
  courierProfileInput,
  courierReceipt,
  courierReceiptInput,
  courierShipped,
  courierToday,
  leaveStore,
  markKey,
  saveCourierPhoto,
  saveCourierProfile,
  storeCourierPhoto,
} from "./courier-app.js"
import {
  changeTrip,
  locationInput,
  recordLocation,
  tripInput,
  tripState,
} from "./courier-location.js"
import {
  addPairedCourier,
  createPairing,
  pairingAddInput,
  pairingPreviewInput,
  previewPairing,
} from "./courier-pairing.js"
import { setDeliverySlots, slotsInput } from "./couriers.js"
import { liveCouriers } from "./couriers-live.js"
import {
  chargeCulqiTrial,
  connectCulqi,
  culqiChargeInput,
  culqiKeysInput,
  culqiMethodsInput,
  culqiStatus,
  setCulqiMethods,
  setGatewayMethods,
  startCulqiTrial,
  tryCulqiKeys,
} from "./culqi-gateway.js"
import { createGroup, groupInput, listFilters, listGroups, removeGroup } from "./customer-groups.js"
import { correctFact, factInput } from "./customer-profile.js"
import {
  customerDetail,
  customerPatch,
  listCustomers,
  markDistinct,
  mergeCustomers,
  pairInput,
  separateCustomer,
  similarCustomers,
  updateCustomer,
} from "./customers.js"
import {
  addHoliday,
  confirmProposal,
  confirmProposalInput,
  deliveryProposal,
  deliveryRulesInput,
  deliverySetup,
  holidayInput,
  proposalInput,
  removeHoliday,
  setDeliveryRules,
  setShipFrom,
  shipFromInput,
} from "./delivery.js"
import { deliveryPreview, previewInput, tryAddress, tryInput } from "./delivery-preview.js"
import { deliveryRulesSave, saveDeliveryRules } from "./delivery-rules.js"
import { deliveryStatus } from "./delivery-status.js"
import {
  absenceInput,
  absencePlan,
  boardQuery,
  cancelAbsence,
  dispatchBoard,
  dispatchCount,
  dispatchPlace,
  markAbsent,
  placeQuery,
} from "./dispatch.js"
import { recordRefund, refundInput } from "./exchanges.js"
import type { Storage } from "./files.js"
import {
  NATIVE_DEVICE_TRIES,
  NATIVE_DEVICE_WINDOW_MS,
  nativeDevice,
  nativeDeviceInput,
} from "./firebase.js"
import { decideFit, fitInput, stopFit } from "./fit-learning.js"
import { peruDistricts, provinceFile } from "./geo/geo.js"
import { storeHome } from "./home.js"
import { attend, inbox, inboxAction } from "./inbox.js"
import { replyWithFile } from "./inbox-files.js"
import {
  createProductType,
  templateInput as industryTemplateInput,
  productTypeInput,
  saveTemplate,
  storeTemplates,
} from "./industries.js"
import {
  dropInvoiceIn,
  invoiceInput,
  invoiceOfIn,
  invoicePdf,
  issueInvoice,
  pageInvoiceIn,
  saveInvoice,
  saveInvoiceIn,
} from "./invoices.js"
import {
  confirmIzipayTrial,
  connectIzipay,
  izipayKeysInput,
  izipayStatus,
  startIzipayTrial,
} from "./izipay-gateway.js"
import {
  addPhoto,
  addVideo,
  chooseCutout,
  photoContent,
  productMedia,
  proposeCutout,
  publicMedia,
  removePhoto,
  removeVideo,
  updateVideo,
  videoInput,
  videoPatch,
} from "./media.js"
import { readAttachment } from "./message-attachments.js"
import {
  choiceInput,
  choosePage,
  finishSocialLogin,
  loginFinishInput,
  loginInput,
  pageSelection,
  returnFromMeta,
  startSocialLogin,
} from "./meta-login.js"
import {
  confirmNiubizTrial,
  connectNiubiz,
  niubizKeysInput,
  niubizStatus,
  niubizTrialInput,
  startNiubizTrial,
} from "./niubiz-gateway.js"
import {
  choicesInput,
  deviceInput,
  deviceState,
  removeDevice,
  saveChoices,
  saveDevice,
  storeChoices,
  subscribeInput,
} from "./notices.js"
import {
  onDeliveryInput,
  onDeliveryScreen,
  previewOnDelivery,
  saveOnDelivery,
} from "./on-delivery.js"
import { skipInput, skipStep } from "./onboarding.js"
import {
  addReceipt,
  assignCourier,
  cancelInput,
  cancelOrder,
  cancelPreview,
  cancelPreviewInput,
  changeInput,
  changeOrder,
  correctInput,
  correctPayment,
  courierInput,
  createOrder,
  createPaymentLink,
  deliverInput,
  type LinkDeps,
  listOrders,
  markDelivered,
  markMissed,
  markShipped,
  missedInput,
  noteSentByYou,
  noticePreview,
  noticePreviewInput,
  orderDetail,
  orderListQuery,
  packOrder,
  paysWithInput,
  previewChange,
  quoteInput,
  quoteOrder,
  receiptInput,
  receiptPhoto,
  receiveLinkNotice,
  reschedule,
  rescheduleInput,
  reviewInput,
  reviewPayment,
  sellable,
  sentByYouInput,
  setPaysWith,
  setShipping,
  shipInput,
  shippingInput,
  teamOrderInput,
  undoInput,
  undoPayment,
  unpackOrder,
  waiveCharge,
  waiveInput,
} from "./orders.js"
import { addPageProof, PAGE_ACTOR, pageProofsIn } from "./page-payments.js"
import {
  connectInput,
  connectWithKeys,
  createTrialLink,
  disconnectPaymentLink,
  finishConnect,
  finishInput,
  keysInput,
  paymentGateways,
  paymentLinkStatus,
  receiveConnectNotice,
  revokeLinkIn,
  startConnect,
  tryKeys,
  useGateway,
  useGatewayInput,
} from "./payment-gateway.js"
import { defaultLinkAdapters } from "./payment-link.js"
import {
  createPayment,
  deletePayment,
  paymentInput,
  paymentPatch,
  paymentQrContent,
  putPaymentQr,
  removePaymentQr,
  updatePayment,
} from "./payment-methods.js"
import { pilotFor, pilotInput, pilotStatus, preparePilot, removePilot } from "./pilot-meta.js"
import { pageTextInput, refreshPages, refreshPagesLater } from "./policy-pages.js"
import { gridInput, saveGrid, simulateInput, simulatePrice } from "./product-sheet.js"
import { registerPromotionMetaRoutes } from "./promotion-meta-routes.js"
import { promotionProfit, promotionProfits } from "./promotion-report.js"
import {
  createPromotion,
  endPromotion,
  previewPromotion,
  promotionDetail,
  promotionInput,
  promotionPatch,
  promotionPreviewInput,
  storePromotions,
  updatePromotion,
} from "./promotions.js"
import {
  aiCap,
  applyAll,
  applyAllInput,
  DEFAULT_PHOTOS_CAP,
  discardProposal,
  improveText,
  loadProposals,
  lookInput,
  type PhotoAi,
  productProposals,
  proposeForLoadItem,
  proposeForProduct,
  proposeGroups,
  rewriteInput,
  stopLook,
  useInput,
  useProposal,
} from "./proposals.js"
import {
  addSavedQuestion,
  answerQuestion,
  answerQuestions,
  groupAnswerInput,
  openQuestions,
  answerInput as questionAnswerInput,
  savedQuestionInput,
  saveInput,
  saveQuestion,
  unsaveQuestion,
  waitingQuestions,
} from "./questions.js"
import { clientIp, createRateLimit } from "./rate-limit.js"
import { receiptReaderOf } from "./receipt-check.js"
import {
  addCasePhoto,
  approveCase,
  caseApproveInput,
  caseDecideInput,
  caseDetail,
  caseInput,
  caseNotice,
  caseNoticeInput,
  casePhoto,
  caseReceiveInput,
  caseRefundInput,
  caseReviewInput,
  decideCase,
  previewCase,
  previewReturnPolicy,
  receiveCase,
  refundCase,
  requestCase,
  returnPolicyScreen,
  reviewCase,
  savePageText,
  saveReturnPolicy,
  saveReturnRules,
} from "./return-cases.js"
import { policyInput, policySaveInput, rulesInput } from "./return-policy.js"
import {
  changeZone,
  configOverview,
  createDelivery,
  deleteDelivery,
  deliveryInput,
  deliveryPatch,
  paymentsAndDeliveries,
  updateDelivery,
  zoneChange,
} from "./settings.js"
import {
  afterSocial,
  connectSocial,
  disconnectSocial,
  receiveSocial,
  socialChannel,
  socialInput,
  socialStatus,
} from "./social-channels.js"
import {
  agentSettings,
  agentSettingsInput,
  agentStateInput,
  conversationView,
  customerMessageInput,
  customerPhoto,
  newTestConversation,
  payTestOrder,
  placeTestOrder,
  quoteTestCart,
  returnToSofi,
  saveAgentSettings,
  saveSofiTasks,
  setAgentEnabled,
  sofiTasksInput,
  tellAnswer,
  testCart,
  testOrderInput,
  testPayInput,
  writeAsCustomer,
} from "./sofi/conversations.js"
import type { JevClient } from "./sofi/jev.js"
import {
  addAnswer,
  answerGap,
  answerInput,
  changeAnswer,
  dismissGap,
  gapAnswerInput,
  gapDismissInput,
  knowledgeView,
  removeAnswer,
} from "./sofi/knowledge.js"
import type { ChatModel } from "./sofi/model.js"
import { runQuestionWait } from "./sofi/question-wait.js"
import { reportPeriod, storeReport } from "./sofi/reports.js"
import { sofiSources } from "./sofi/sources.js"
import { exampleSheet, MAX_SHEET_BYTES, uploadSheet } from "./spreadsheet.js"
import {
  addMovements,
  addVariantMovement,
  kardex,
  movementInput,
  movementsCsv,
  movementsQuery,
  storeMovements,
  variantMovementInput,
} from "./stock.js"
import { setStoreData, storeDataInput, storeProfile } from "./store-details.js"
import { previewShowcase, publicCatalog, publicPromotion, publicShowcase } from "./storefront.js"
import { registerStorefrontCartRoutes } from "./storefront-cart-routes.js"
import { chatHistory, redeemChat } from "./storefront-chat.js"
import { receiveIzipayNotice } from "./storefront-izipay.js"
import { registerStorefrontMessageRoutes } from "./storefront-messages.js"
import { niubizPayInput, payPublicNiubiz } from "./storefront-niubiz.js"
import {
  chargePublicCulqi,
  checkPublicCulqiOrder,
  checkPublicIzipay,
  culqiOrderInput,
  culqiPayInput,
  findOrder,
  openCulqiOrder,
  publicOrder,
  publicOrderRef,
  receiveCulqiNotice,
  settleCulqiAttempt,
  settleInput,
  startPublicPayment,
  storefrontOrderUrl,
} from "./storefront-payment.js"
import {
  acceptInvitation,
  answerSupport,
  changeRole,
  constraintError,
  createStore,
  endSupport,
  inStore,
  invitationInput,
  inviteToStore,
  leaveMyStore,
  leaveSupport,
  myStores,
  mySupportState,
  newStoreInput,
  noteInvitationShared,
  rejectInvitation,
  removeMember,
  revokeInvitation,
  roleInput,
  StoreError,
  setStoreTimeZone,
  storeSummary,
  storeTeam,
} from "./stores.js"
import {
  assertTaxSnapshotMutable,
  correctionInput,
  correctionOf,
  queueCorrection,
  queueSale,
  recoverTaxDocument,
  resendTaxSale,
  saleInput,
  salePdfKey,
  taxAttention,
  taxDocumentPdf,
  taxDocumentsOf,
} from "./tax/service.js"
import {
  disconnectTax,
  issueTaxTrial,
  lookupTaxpayer,
  saveTaxCredentials,
  saveTaxSettings,
  type TaxDeps,
  taxCredentialsInput,
  taxpayerLookupInput,
  taxSettings,
  taxSettingsInput,
  taxTrialPdf,
  trialTaxInput,
} from "./tax/settings.js"
import {
  addCourier,
  courierAddInput,
  courierPatchInput,
  removeCourier,
  storeCouriers,
  updateCourier,
} from "./team-couriers.js"
import { timeZoneInput } from "./time.js"
import { closeTopic, topicCloseInput, topicDetail } from "./topics.js"
import { fromUrl, type UrlKind } from "./url-params.js"
import {
  afterWhatsApp,
  connectWhatsApp,
  connectWhatsAppWithFacebook,
  disconnectWhatsApp,
  inboxTemplates,
  productPhotoByLink,
  receiveWhatsApp,
  type WhatsAppDeps,
  whatsappChallenge,
  whatsappConnectInput,
  whatsappSignupInput,
  whatsappStatus,
} from "./whatsapp.js"
import { noticeInput } from "./whatsapp-notices.js"
import { profileInput } from "./whatsapp-profile.js"
import {
  inboxShortcut,
  retryWhatsappSetup,
  shortcutInput,
  updateWhatsappNotice,
  updateWhatsappProfile,
  whatsappNotices,
  whatsappProfile,
} from "./whatsapp-settings.js"

export interface AppDeps {
  tax?: TaxDeps
  /** El rol de la aplicación: todo pedido de una persona, dentro de las reglas de su tienda. */
  appDb: Db
  /** El dueño de la base: la copia de las cuentas y los avisos. */
  ownerDb: Db
  /**
   * El dueño de la base, aparte, solo para el candado de cada conversación de Sofi: un turno la tiene
   * tomada mientras responde el modelo. Así cinco turnos a la vez no dejan sin conexión a `ownerDb`
   * (los avisos, las cuentas, y lo que el sistema arma en medio de un turno). Sin ella (pruebas),
   * `ownerDb`.
   */
  lockDb?: Db
  account: AccountConfig
  /** La dirección de la app (`https://app.gestoria24.com`): el único origen que la llama y la base de los enlaces. */
  webURL: string
  /** El link de pago: sus proveedores, la llave de las credenciales y la dirección de este servidor. */
  link?: LinkDeps
  /** El modelo de Sofi (B5); null o sin él, Sofi no responde y la pantalla lo dice. */
  model?: ChatModel | null
  /** Jev, para «¿Tienen esto?» (la foto de la clienta); sin él, la foto no se reconoce. */
  jev?: JevClient | null
  /** El acuerdo con la administración (B7); sin secreto, no se envía ni se pregunta. */
  contract?: ContractConfig
  /** La clave pública VAPID de los avisos al celular (tablero 15); sin ella no se ofrecen. */
  firebaseEnabled?: boolean
  vapidPublicKey?: string
  /** El WhatsApp de las tiendas (B2), con la aplicación de gestorIA en Meta; sin ella, apagado. */
  whatsapp?: WhatsAppDeps
  /**
   * El bucket de la tienda (ADR 0236 y 0246): el logo, la portada, el QR y las fotos y los videos
   * del producto. Sin él no se suben (503) y solo se ve lo que todavía está en la base.
   */
  storage?: Storage | null
  /**
   * El bucket de las clientas (ADR 0246): sus fotos en los mensajes y las capturas de sus pagos.
   * Nunca se firma para la vitrina: lo sirve el servidor a quien tiene permiso. Sin él no se suben.
   */
  attachments?: Storage | null
  /**
   * La IA de fotos (lienzo «La ficha del producto»): el modelo que mira y el tope de fotos por día
   * y tienda. Sin modelo, la IA no está y se carga a mano.
   */
  photosModel?: ChatModel | null
  photosCapPerDay?: number
  /**
   * De dónde salen las actualizaciones por aire de Reparto (`android-updates.ts`): en producción, la
   * publicación de GitHub; sin ella, la app nunca recibe una.
   */
  updates?: UpdateSource | null
  /** Los topes de la vitrina pública por minuto (por IP y por tienda); las pruebas los bajan. */
  showcaseLimits?: { perIp: number; perStore: number }
  /**
   * De qué tienda y pedido es el enlace de la página del pedido (null si no existe). Sin él, el de
   * la vitrina (`publicOrderRef`); las pruebas ponen el suyo.
   */
  publicOrders?: (
    link: string,
    token: string,
  ) => Promise<{ storeId: string; orderId: string } | null>
  /**
   * La clave que comparte con la web de las tiendas (`GESTORIA_STOREFRONT_KEY`): con ella, el tope
   * por IP es el de la clienta y no el de Cloudflare. Vacía: cuenta la IP que llega.
   */
  storefrontKey?: string | null
}

type Env = { Variables: { person: Person } }

/** Las rutas sin cuenta que llama la web pública de gestorIA (ADR 0249). */
const PUBLIC_PATHS = new Set(["/api/courier/app-version", "/api/courier/delivery-status"])

/** «Usar esta» o «Dejar la original» de la foto sin fondo; «Juntar» de «Cargar muchos». */
const cutoutChoice = zod.object({ usar: zod.boolean() })
const joinInput = zod.object({ from: zod.array(zod.uuid()).min(1).max(300) })

/** Lo más que pesa un aviso de la cuenta o un pedido de la app. */
const MAX_BODY_BYTES = 64 * 1024
// Una foto, un video y una hoja del catálogo pesan más: cada ruta tiene su tope.
/** Las fotos del producto y de «Cargar muchos» van al almacenamiento (ADR 0236): hasta 8 MB. */
const MEDIA_PHOTO_UPLOAD =
  /^\/api\/stores\/[^/]+\/(products\/[^/]+\/photos|photos\/[^/]+\/remove-background|imports\/[^/]+\/photos)$/
/** El video, con su póster, en un formulario: hasta 16 MB más la imagen. */
const VIDEO_UPLOAD = /^\/api\/stores\/[^/]+\/products\/[^/]+\/videos$/
/** «Guardar» de Tu marca lleva el logo y la portada, cada una con su tope, y unos pocos campos. */
const BRAND_SAVE = /^\/api\/stores\/[^/]+\/brand$/
const SHEET_UPLOAD = /^\/api\/stores\/[^/]+\/(catalog|imports\/[^/]+)\/sheet$/
/** El QR de Yape o Plin (Cobros): una imagen, con el tope de una foto. */
const QR_UPLOAD = /^\/api\/stores\/[^/]+\/payment-methods\/[^/]+\/qr$/
/** La foto de un cambio o una devolución (la falla o el recojo): el tope de una foto. */
const CASE_PHOTO_UPLOAD = /^\/api\/stores\/[^/]+\/returns\/[^/]+\/photos$/
/** La captura de un pago va en un formulario con su monto: la foto y un poco más. */
/** Los avisos del link de pago que se atienden por tienda en un minuto (Mercado Pago manda pocos). */
const MAX_LINK_NOTICES = 120
const LINK_NOTICE_WINDOW_MS = 60_000
const RECEIPT_UPLOAD = /^\/api\/stores\/[^/]+\/orders\/[^/]+\/(receipt|delivered)$/
/** El PDF de la factura que sube la tienda: hasta 2 MB. */
const INVOICE_UPLOAD = /^\/api\/stores\/[^/]+\/orders\/[^/]+\/invoice\/issue$/
/** La captura que sube la clienta en la página de su pedido: el tope de una captura. */
const PAGE_PROOF_UPLOAD = /^\/public\/stores\/[^/]+\/orders\/[^/]+\/proofs$/
/** El comprobante del plan (una foto o un PDF) va a la administración: su propio tope. */
const PLAN_RECEIPT_UPLOAD = /^\/api\/stores\/[^/]+\/plan\/receipt$/
/** gestorIA Reparto: el voucher del POS y la captura del Yape van con el pago (su tope). */
const COURIER_PAYMENT_UPLOAD =
  /^\/api\/courier\/stores\/[^/]+\/orders\/[^/]+\/(delivered|receipt|picked-up)$/
/** El comprobante de la agencia y su foto de perfil van al almacenamiento, como las del catálogo. */
const COURIER_MEDIA_UPLOAD =
  /^\/api\/courier\/(stores\/[^/]+\/orders\/[^/]+\/agency|profile\/photo)$/
/**
 * Lo que se escribe a Sofi en una prueba, por tienda, cada diez minutos: cada mensaje llama al
 * modelo y cuesta. Una conversación de prueba larga cabe de sobra.
 */
const MAX_TEST_MESSAGES = 60
const TEST_WINDOW_MS = 10 * 60_000

function errorBody(c: Context, code: string, message: string, fields?: Record<string, string>) {
  return {
    error: { code, message, ...(fields ? { fields } : {}) },
    requestId: c.get("requestId") as string | undefined,
  }
}

/**
 * Un parámetro de la dirección, en inglés (`?filter=`). Mientras se despliega, la web de antes
 * todavía manda el de antes, en español (`?filtro=`): vale si falta el nuevo.
 */
function queryOf(c: Context, name: string, before: string): string | undefined {
  return c.req.query(name) ?? c.req.query(before)
}

/** Lo mismo, con un valor que tiene nombre: en inglés en la dirección, el de la API aquí. */
function namedValueOf(c: Context, name: UrlKind, before: string): string | undefined {
  const value = queryOf(c, name, before)
  return value === undefined ? undefined : fromUrl(name, value)
}

/** Los parámetros de la lista de Pedidos; el filtro llega en inglés (`?filter=to_deliver`). */
function orderListParams(c: Context): Record<string, string> {
  const { filter: _filter, ...rest } = c.req.query()
  const filtro = namedValueOf(c, "filter", "filtro")
  return filtro ? { ...rest, filtro } : rest
}

/** Las claves de los filtros de Clientes en la dirección y la que usan los grupos guardados. */
const CUSTOMER_QUERY = {
  segment: "grupo",
  measure: "medida",
  category: "categoria",
  district: "distrito",
  promotions: "promociones",
  sort: "orden",
} as const
const CUSTOMER_VALUES: Partial<Record<keyof typeof CUSTOMER_QUERY, UrlKind>> = {
  segment: "segment",
  promotions: "promotions",
  sort: "sort",
}

/** Las campañas de Argos con el nombre de antes, en español: valen un despliegue más en la ruta. */
const LEGACY_ACTIONS: Record<string, string> = {
  carrito: "cart",
  combina: "pairs_with",
  recompra: "repurchase",
  cumpleanos: "birthday",
  recuperar: "win_back",
  despertar: "wake_up",
  nuevo: "new",
  liquidacion: "clearance",
}

async function bodyOf<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown
  try {
    raw = await c.req.json()
  } catch {
    throw new StoreError(400, "VALIDATION_ERROR", "El pedido no se pudo leer")
  }
  return schema.parse(raw)
}

/** El cuerpo de un pedido que puede ir sin cuerpo (o con uno vacío): sin él, el esquema con `{}`. */
async function optionalBodyOf<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const text = await c.req.text()
  if (!text.trim()) return schema.parse({})
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new StoreError(400, "VALIDATION_ERROR", "El pedido no se pudo leer")
  }
  return schema.parse(raw)
}

/**
 * El servidor de gestorIA (ADR 0203): su API, aparte de la de las clínicas. Reconoce a la
 * persona por el token de la cuenta (`Authorization: Bearer`), nunca por una cookie: su
 * pantalla está en otro origen y no hay sesión propia que robar.
 */
/**
 * Las direcciones de antes de los avisos que mandan otros servicios (las rutas pasaron al inglés el
 * 28 nov 2026). Siguen contestando hasta que cada servicio tenga la nueva; ver cada ruta.
 */
const LEGACY = "/avisos"
const LEGACY_ACCOUNT_WEBHOOK = `${LEGACY}/cuenta`
const LEGACY_LINK_WEBHOOK = `${LEGACY}/link-de-pago/:storeId`
const LEGACY_MERCADOPAGO_WEBHOOK = `${LEGACY}/mercadopago`

/**
 * Lo que manda gestorIA Reparto con una foto: un formulario con `datos` (JSON) y la foto en su
 * campo; sin foto puede llegar como JSON.
 */
async function courierForm(
  c: Context,
  field: string,
): Promise<{ data: unknown; photo: Uint8Array | null }> {
  if (!(c.req.header("content-type") ?? "").startsWith("multipart/form-data")) {
    try {
      return { data: await c.req.json(), photo: null }
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "El pedido no se pudo leer")
    }
  }
  let form: FormData
  try {
    form = await c.req.formData()
  } catch {
    throw new StoreError(400, "VALIDATION_ERROR", "El pedido no se pudo leer")
  }
  let data: unknown
  try {
    data = JSON.parse(String(form.get("datos") ?? "{}"))
  } catch {
    throw new StoreError(400, "VALIDATION_ERROR", "El pedido no se pudo leer")
  }
  const file = form.get(field)
  return {
    data,
    photo: file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null,
  }
}

export function createApp(deps: AppDeps) {
  const keys: JWTVerifyGetKey = accountKeys(deps.account)
  const webOrigin = new URL(deps.webURL).origin
  const link: LinkDeps = {
    ...(deps.link ?? { adapters: defaultLinkAdapters(), secretsKey: null, apiURL: deps.webURL }),
    // Si Mercado Pago ya no reconoce el token al usarlo (y lo confirma), lo anota el sistema.
    revoke: (storeId, accessTokenEnc) => revokeLinkIn(deps.ownerDb, link, storeId, accessTokenEnc),
  }
  const whatsapp: WhatsAppDeps = deps.whatsapp ?? {
    app: null,
    verifyToken: "",
    secretsKey: null,
    fetch,
  }
  const app = new Hono<Env>()
  const contract: ContractConfig = deps.contract ?? { url: deps.account.url, secret: "" }
  // Sofi (B5): la misma tubería para una conversación de verdad (también por WhatsApp), la prueba
  // y sus avisos. La foto de la clienta la miran el lector de capturas (el mismo modelo) y Jev
  // (`sofi/photos.ts`).
  const model = deps.model ?? null
  const sofi = {
    appDb: deps.appDb,
    lockDb: deps.lockDb ?? deps.ownerDb,
    systemDb: deps.ownerDb,
    chatLocks: whatsapp.chatLocks,
    model,
    link,
    storage: deps.storage ?? null,
    attachments: deps.attachments ?? null,
    photos: {
      reader: model && model.name !== "fake" ? receiptReaderOf(model) : null,
      jev: deps.jev ?? null,
      files: deps.attachments ?? null,
    },
  }
  /**
   * «Que Sofi se lo diga»: Sofi le escribe a cada clienta que preguntó. Corre después de responder
   * (cada una llama al modelo): si falla, la respuesta ya quedó guardada y se ve en el registro.
   */
  const tellLater = (
    storeId: string,
    told: { conversationId: string; messageId?: string | null; product: string }[],
    answer: string,
  ) => {
    if (told.length === 0) return
    void tellAnswer(sofi, storeId, told, answer).catch((error) =>
      console.error("gestoria-api: Sofi no pudo decir la respuesta", error),
    )
  }
  // La IA que escribe las páginas de la política en la tienda en línea: el modelo de las fotos.
  const pagesModel = deps.photosModel ?? null
  const ai: PhotoAi = {
    model: deps.photosModel ?? null,
    storage: deps.storage,
    capPerDay: deps.photosCapPerDay ?? DEFAULT_PHOTOS_CAP,
  }

  app.use("*", requestId())
  app.use(
    "/api/*",
    cors({
      // Lo público de la web (gestoria24.com/android y /delivery) responde a cualquier origen:
      // sin cuenta ni cookies. La app del repartidor es de Android: no pasa por CORS.
      origin: (origin, c) => {
        if (PUBLIC_PATHS.has(c.req.path)) return "*"
        return origin === webOrigin ? origin : ""
      },
      allowHeaders: ["Authorization", "Content-Type"],
      // PUT: guardar algo entero de una vez («Reglas» y el punto de despacho de Entregas).
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      maxAge: 7200,
    }),
  )

  app.onError((error, c) => {
    if (error instanceof AccountError)
      return c.json(
        errorBody(c, error.code, error.message),
        error.code === "UNAUTHORIZED" ? 401 : 403,
      )
    if (error instanceof StoreError)
      return c.json(errorBody(c, error.code, error.message, error.fields), error.status)
    if (error instanceof ZodError) {
      const fields: Record<string, string> = {}
      for (const issue of error.issues) {
        const key = issue.path.join(".")
        if (key && !fields[key]) fields[key] = issue.message
      }
      return c.json(
        errorBody(c, "VALIDATION_ERROR", error.issues[0]?.message ?? "Revisa los datos", fields),
        400,
      )
    }
    const known = constraintError(error)
    if (known) return c.json(errorBody(c, known.code, known.message, known.fields), known.status)
    // Dos pedidos iguales a la vez (invitar dos veces, aceptar dos veces): uno gana.
    const cause = (error as { cause?: { code?: string } }).cause
    if ((error as { code?: string }).code === "23505" || cause?.code === "23505")
      return c.json(
        errorBody(c, "CONFLICT", "Eso ya se hizo hace un momento. Recarga para verlo."),
        409,
      )
    console.error("gestoria-api:", error)
    return c.json(errorBody(c, "INTERNAL", "Algo falló de nuestro lado. Inténtalo de nuevo."), 500)
  })

  // Tope de tamaño leído mientras llega (también sin `content-length`), según la ruta.
  const limit = (maxSize: number, message: string) =>
    bodyLimit({
      maxSize,
      onError: (c) => c.json(errorBody(c, "PAYLOAD_TOO_LARGE", message), 413),
    })
  const small = limit(MAX_BODY_BYTES, "Pedido demasiado grande")
  const photo = limit(MAX_PHOTO_BYTES, "La foto pesa demasiado. Prueba con otra más chica.")
  const brandSave = limit(
    2 * MAX_PHOTO_BYTES + 16 * 1024,
    "El logo o la portada pesan demasiado. Prueba con otra más chica.",
  )
  const sheet = limit(MAX_SHEET_BYTES, "La hoja es muy grande: divídela en partes")
  const mediaPhoto = limit(
    MAX_MEDIA_PHOTO_BYTES,
    "La foto pesa demasiado: hasta 8 MB. Prueba con otra.",
  )
  const video = limit(
    MAX_VIDEO_BYTES + MAX_MEDIA_PHOTO_BYTES + 64 * 1024,
    "El video pesa demasiado: WhatsApp acepta hasta 16 MB. Prueba con uno más corto.",
  )
  const receipt = limit(
    MAX_PHOTO_BYTES + 16 * 1024,
    "La captura pesa demasiado. Prueba con otra más chica.",
  )
  const invoiceUpload = limit(2 * 1024 * 1024 + 16 * 1024, "El PDF pesa demasiado: hasta 2 MB.")
  const taxCredentialsUpload = limit(210_000, "El certificado pesa demasiado: hasta 150 kB.")
  const planReceipt = limit(
    CONTRACT_MAX_RECEIPT_BYTES + 16 * 1024,
    "El archivo pesa demasiado: hasta 1,5 MB.",
  )
  app.use("*", (c, next) => {
    if (
      c.req.method === "PUT" &&
      /^\/api\/stores\/[^/]+\/settings\/tax\/credentials$/.test(c.req.path)
    )
      return taxCredentialsUpload(c, next)
    if (
      c.req.method === "POST" &&
      /^\/api\/stores\/[^/]+\/inbox\/[^/]+\/attachments\/[^/]+$/.test(c.req.path)
    )
      return mediaPhoto(c, next)
    if (c.req.method === "POST" && MEDIA_PHOTO_UPLOAD.test(c.req.path)) return mediaPhoto(c, next)
    if (c.req.method === "POST" && VIDEO_UPLOAD.test(c.req.path)) return video(c, next)
    if (c.req.method === "POST" && BRAND_SAVE.test(c.req.path)) return brandSave(c, next)
    if (c.req.method === "POST" && SHEET_UPLOAD.test(c.req.path)) return sheet(c, next)
    if (c.req.method === "POST" && QR_UPLOAD.test(c.req.path)) return photo(c, next)
    if (c.req.method === "POST" && CASE_PHOTO_UPLOAD.test(c.req.path)) return photo(c, next)
    if (c.req.method === "POST" && RECEIPT_UPLOAD.test(c.req.path)) return receipt(c, next)
    if (c.req.method === "POST" && PAGE_PROOF_UPLOAD.test(c.req.path)) return receipt(c, next)
    if (c.req.method === "POST" && INVOICE_UPLOAD.test(c.req.path)) return invoiceUpload(c, next)
    if (c.req.method === "POST" && PLAN_RECEIPT_UPLOAD.test(c.req.path)) return planReceipt(c, next)
    if (c.req.method === "POST" && COURIER_PAYMENT_UPLOAD.test(c.req.path)) return receipt(c, next)
    if (c.req.method === "POST" && COURIER_MEDIA_UPLOAD.test(c.req.path)) return mediaPhoto(c, next)
    return small(c, next)
  })

  app.get("/health", (c) => c.json({ ok: true }))

  // Los avisos firmados de la cuenta (Standard Webhooks): de servidor a servidor, sin CORS.
  // «/avisos/cuenta» es la dirección de antes: la cuenta común la tiene en GESTORIA_ACCOUNT_EVENTS_URL.
  // Se quita cuando esa variable apunte a /webhooks/account en producción.
  app.on("POST", ["/webhooks/account", LEGACY_ACCOUNT_WEBHOOK], async (c) => {
    if (Number(c.req.header("content-length") ?? "0") > MAX_BODY_BYTES)
      return c.json(errorBody(c, "PAYLOAD_TOO_LARGE", "Aviso demasiado grande"), 413)
    const body = await c.req.text()
    if (body.length > MAX_BODY_BYTES)
      return c.json(errorBody(c, "PAYLOAD_TOO_LARGE", "Aviso demasiado grande"), 413)
    const result = await receiveAccountEvent(deps.ownerDb, deps.account, {
      headers: c.req.raw.headers,
      body,
    })
    return c.json({ message: result.message }, result.status)
  })

  // Lo que pide la administración (ADR 0214): firmado con el secreto del acuerdo, de servidor a
  // servidor. Sin el secreto no existe.
  app.on("POST", [APP_CONTRACT_PATHS.requests, "/acuerdo/pedidos"], async (c) => {
    const body = await c.req.text()
    const result = await receiveAdminRequest(deps.ownerDb, contract, {
      headers: c.req.raw.headers,
      body,
    })
    return c.json(result.body, result.status)
  })

  // Los avisos del proveedor del link de pago (B4): de servidor a servidor. El pago se lee del
  // proveedor; el aviso solo dice cuál mirar. Cada aviso consulta al proveedor con la cuenta de
  // la tienda: con un tope por tienda, nadie la gasta mandando avisos inventados.
  const noticesBy = createRateLimit({ max: MAX_LINK_NOTICES, windowMs: LINK_NOTICE_WINDOW_MS })
  // «/avisos/link-de-pago/:storeId» es la dirección de antes: va dentro de cada link de pago ya
  // creado (notification_url). Se quita cuando venza el último link creado antes de este cambio.
  app.on("POST", ["/webhooks/payment-link/:storeId", LEGACY_LINK_WEBHOOK], async (c) => {
    const storeId = c.req.param("storeId")
    if (!noticesBy.hit(storeId))
      return c.json(errorBody(c, "TOO_MANY", "Demasiados avisos; reintenta en un minuto"), 429)
    const body = await c.req.text()
    const result = await receiveLinkNotice(
      deps.ownerDb,
      storeId,
      { query: new URL(c.req.url).searchParams, headers: c.req.raw.headers, body },
      link,
    )
    return c.json({ message: result.message }, result.status)
  })
  // El aviso de Izipay: firmado con la Clave Hash de la tienda; aun así solo dice qué número mirar y
  // se le pregunta a Izipay. Siempre responde lo mismo.
  app.post("/webhooks/payments/izipay/:storeId", async (c) => {
    const storeId = c.req.param("storeId")
    if (!noticesBy.hit(storeId))
      return c.json(errorBody(c, "TOO_MANY", "Demasiados avisos; reintenta en un minuto"), 429)
    await receiveIzipayNotice(deps.ownerDb, storeId, (await c.req.text()).slice(0, 50_000), link)
    return c.json({ message: "Recibido" })
  })
  // El aviso de Culqi (órdenes de billeteras, banca móvil, agentes y cuotas): solo dice qué orden
  // mirar; se le pregunta a Culqi con la llave de la tienda. Siempre responde lo mismo.
  app.post("/webhooks/payments/culqi/:storeId", async (c) => {
    const storeId = c.req.param("storeId")
    if (!noticesBy.hit(storeId))
      return c.json(errorBody(c, "TOO_MANY", "Demasiados avisos; reintenta en un minuto"), 429)
    await receiveCulqiNotice(deps.ownerDb, storeId, (await c.req.text()).slice(0, 20_000), link)
    return c.json({ message: "Recibido" })
  })

  // La vitrina pública (`<tienda>.gestoria24.com/<producto>`): las fotos y los videos de un producto
  // que se ve en la web, con enlaces que vencen en una hora. Sin cuenta: es lo público de la tienda.
  // Cualquiera la llama y cada pedido firma enlaces: un tope por quien pide y otro por tienda,
  // holgados para una clienta que mira el catálogo.
  /** Las capturas que se suben desde la página del pedido, por IP y por minuto. */
  const pageProofsByIp = createRateLimit({ max: 10, windowMs: 60_000 })
  const showcaseByIp = createRateLimit({ max: deps.showcaseLimits?.perIp ?? 60, windowMs: 60_000 })
  const showcaseByStore = createRateLimit({
    max: deps.showcaseLimits?.perStore ?? 1_200,
    windowMs: 60_000,
  })
  // El mismo tope para todo lo de la vitrina (la página del producto y sus fotos): una visita
  // cuenta igual por cualquiera de las dos.
  const showcaseTooMany = (c: Context) => {
    if (
      showcaseByIp.hit(clientIp(c.req.raw.headers, deps.storefrontKey)) &&
      showcaseByStore.hit(c.req.param("link") ?? "")
    )
      return null
    c.header("retry-after", "60")
    return c.json(
      errorBody(c, "TOO_MANY", "Demasiadas visitas seguidas. Prueba en un minuto."),
      429,
    )
  }
  // El carrito de la vitrina (`storefront-cart.ts`): sin cuenta, con su clave.
  registerStorefrontCartRoutes(app, {
    ownerDb: deps.ownerDb,
    appDb: deps.appDb,
    storefrontKey: deps.storefrontKey,
    orderUrl: (tx, storeId, orderId) =>
      link.secretsKey
        ? storefrontOrderUrl(tx, storeId, orderId, link.secretsKey)
        : Promise.resolve(null),
  })
  app.use("/public/stores/:link/orders/*", async (c, next) => {
    c.header("cache-control", "private, no-store")
    c.header("referrer-policy", "no-referrer")
    c.header("x-robots-tag", "noindex, nofollow")
    const limited = showcaseTooMany(c)
    if (limited) return limited
    await next()
  })
  app.get("/public/stores/:link/orders/:token", async (c) =>
    c.json(await publicOrder(deps.ownerDb, c.req.param("link"), c.req.param("token"))),
  )
  app.get("/public/stores/:link/orders/:token/invoice/pdf", async (c) => {
    const { link: storeLink, token } = c.req.param()
    const creditNote = c.req.query("kind") === "credit-note"
    const file = await deps.ownerDb.transaction(async (raw) => {
      const tx = raw as unknown as Db
      const order = await findOrder(tx, storeLink, token)
      const invoice = await invoiceOfIn(tx, order.id)
      const electronic = await salePdfKey(tx, order.storeId, order.id, creditNote)
      if (electronic) return electronic
      return !creditNote && invoice?.status === "issued" && invoice.issuedBy !== "tax-issuer"
        ? { key: invoice.pdfKey, kind: "invoice" as const }
        : null
    })
    const bytes = file?.key ? await deps.attachments?.get(file.key) : null
    if (!bytes)
      return c.json(errorBody(c, "NOT_FOUND", "No encontramos el PDF de la factura."), 404)
    c.header("content-type", "application/pdf")
    const name =
      file?.kind === "credit_note"
        ? "nota-de-credito"
        : file?.kind === "receipt"
          ? "boleta"
          : "factura"
    c.header("content-disposition", `attachment; filename="${name}.pdf"`)
    c.header("x-content-type-options", "nosniff")
    return c.body(new Uint8Array(bytes))
  })
  app.put("/public/stores/:link/orders/:token/invoice", async (c) => {
    const input = await bodyOf(c, invoiceInput)
    const { link: storeLink, token } = c.req.param()
    const found = deps.publicOrders
      ? await deps.publicOrders(storeLink, token)
      : await publicOrderRef(deps.ownerDb, storeLink, token)
    if (!found) return c.json(errorBody(c, "NOT_FOUND", "No encontramos ese pedido."), 404)
    const invoice = await deps.ownerDb.transaction(async (raw) => {
      const tx = raw as unknown as Db
      await saveInvoiceIn(tx, found.storeId, found.orderId, PAGE_ACTOR, input, () =>
        assertTaxSnapshotMutable(tx, found.storeId, found.orderId),
      )
      return pageInvoiceIn(tx, found.storeId, found.orderId)
    })
    return c.json({ invoice })
  })
  const taxpayerLimit = createRateLimit({ max: 10, windowMs: 60_000 })
  app.post("/public/stores/:link/orders/:token/invoice/taxpayer", async (c) => {
    const { link: storeLink, token } = c.req.param()
    const found = await publicOrderRef(deps.ownerDb, storeLink, token)
    if (!found) return c.json(errorBody(c, "NOT_FOUND", "No encontramos ese pedido."), 404)
    if (!taxpayerLimit.hit(found.orderId))
      return c.json(errorBody(c, "TOO_MANY", "Inténtalo en un minuto."), 429)
    const available = await pageInvoiceIn(deps.ownerDb, found.storeId, found.orderId)
    if (!available.offered) return c.json({ taxpayer: null })
    const { taxId } = await bodyOf(c, taxpayerLookupInput)
    const taxpayer = await lookupTaxpayer(deps.ownerDb, deps.tax, found.storeId, taxId)
    return c.json({
      taxpayer: taxpayer
        ? {
            legalName: taxpayer.name,
            taxAddress: taxpayer.address,
            active: taxpayer.status === "ACTIVO",
          }
        : null,
    })
  })
  app.delete("/public/stores/:link/orders/:token/invoice", async (c) => {
    const { link: storeLink, token } = c.req.param()
    const found = deps.publicOrders
      ? await deps.publicOrders(storeLink, token)
      : await publicOrderRef(deps.ownerDb, storeLink, token)
    if (!found) return c.json(errorBody(c, "NOT_FOUND", "No encontramos ese pedido."), 404)
    const invoice = await deps.ownerDb.transaction(async (raw) => {
      const tx = raw as unknown as Db
      await dropInvoiceIn(tx, found.storeId, found.orderId, PAGE_ACTOR, () =>
        assertTaxSnapshotMutable(tx, found.storeId, found.orderId),
      )
      return pageInvoiceIn(tx, found.storeId, found.orderId)
    })
    return c.json({ invoice })
  })
  app.post("/public/stores/:link/orders/:token/payment-attempts", async (c) =>
    c.json(
      await startPublicPayment(
        deps.ownerDb,
        c.req.param("link"),
        c.req.param("token"),
        link,
        clientIp(c.req.raw.headers, deps.storefrontKey),
      ),
    ),
  )
  // Niubiz: al terminar en su ventana, la página manda el código del pago y gestorIA lo autoriza una
  // vez (`payPublicNiubiz`).
  app.post("/public/stores/:link/orders/:token/payment-attempts/:attemptId/niubiz", async (c) => {
    const input = await bodyOf(c, niubizPayInput)
    const { link: name, token, attemptId } = c.req.param()
    return c.json(await payPublicNiubiz(deps.ownerDb, name, token, attemptId, input, link))
  })
  // Culqi (tablero 05): la página manda el código de la tarjeta de su ventana y gestorIA cobra.
  app.post("/public/stores/:link/orders/:token/payment-attempts/:attemptId/culqi", async (c) => {
    const input = await bodyOf(c, culqiPayInput)
    const { link: name, token, attemptId } = c.req.param()
    return c.json(await chargePublicCulqi(deps.ownerDb, name, token, attemptId, input, link))
  })
  // Izipay: «Ya pagué» al volver de su ventana (gestorIA le pregunta a Izipay por la orden).
  app.post(
    "/public/stores/:link/orders/:token/payment-attempts/:attemptId/izipay/check",
    async (c) => {
      const { link: name, token, attemptId } = c.req.param()
      return c.json(await checkPublicIzipay(deps.ownerDb, name, token, attemptId, link))
    },
  )
  // Billeteras, banca móvil, agentes y cuotas: la orden de Culqi del intento y «Ya pagué».
  app.post(
    "/public/stores/:link/orders/:token/payment-attempts/:attemptId/culqi-order",
    async (c) => {
      const input = await bodyOf(c, culqiOrderInput)
      const { link: name, token, attemptId } = c.req.param()
      return c.json(await openCulqiOrder(deps.ownerDb, name, token, attemptId, input, link))
    },
  )
  app.post(
    "/public/stores/:link/orders/:token/payment-attempts/:attemptId/culqi-order/check",
    async (c) => {
      const { link: name, token, attemptId } = c.req.param()
      return c.json(await checkPublicCulqiOrder(deps.ownerDb, name, token, attemptId, link))
    },
  )

  // La conversación privada de la clienta (`storefront-chat.ts`): la pide el servidor de la vitrina,
  // nunca otra web (sin CORS) ni con cookies. Canjear es solo POST; el secreto no va en la dirección.
  app.use("/public/stores/:link/chat/*", async (c, next) => {
    c.header("cache-control", "private, no-store")
    c.header("referrer-policy", "no-referrer")
    c.header("x-robots-tag", "noindex, nofollow")
    const limited = showcaseTooMany(c)
    if (limited) return limited
    await next()
  })
  app.post("/public/stores/:link/chat/sessions", async (c) => {
    const body = (await c.req.json().catch(() => null)) as { token?: unknown } | null
    const token = typeof body?.token === "string" ? body.token : ""
    return c.json(await redeemChat(deps.ownerDb, c.req.param("link"), token))
  })
  app.get("/public/stores/:link/chat/history", async (c) => {
    const session = /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? ""
    return c.json(await chatHistory(deps.ownerDb, c.req.param("link"), session))
  })
  // Conversar con Sofi desde la vitrina (`storefront-messages.ts`), con la clave del carrito o con
  // la sesión del chat privado.
  registerStorefrontMessageRoutes(app, { ownerDb: deps.ownerDb, sofi })

  // El catálogo público (la portada de `<tienda>.gestoria24.com`): solo lo que la tienda muestra en
  // la web, con el mismo tope de la vitrina.
  app.get("/storefront/:link", async (c) => {
    c.header("access-control-allow-origin", "*")
    const limited = showcaseTooMany(c)
    if (limited) return limited
    const catalog = await publicCatalog(deps.ownerDb, deps.storage, c.req.param("link"), (id) =>
      refreshPagesLater(deps.ownerDb, pagesModel, id),
    )
    c.header("x-content-type-options", "nosniff")
    if (!catalog) return c.json(errorBody(c, "NOT_FOUND", "No encontramos esa tienda"), 404)
    c.header("cache-control", "public, max-age=300")
    return c.json(catalog)
  })

  app.get("/storefront/:link/:producto/media", async (c) => {
    c.header("access-control-allow-origin", "*")
    const limited = showcaseTooMany(c)
    if (limited) return limited
    const media = await publicMedia(
      deps.ownerDb,
      deps.storage,
      c.req.param("link"),
      c.req.param("producto"),
    )
    c.header("x-content-type-options", "nosniff")
    if (!media)
      return c.json(errorBody(c, "NOT_FOUND", "Ese producto no está en la web de la tienda"), 404)
    // Menos que lo que valen los enlaces: lo guardado nunca trae uno vencido.
    c.header("cache-control", "public, max-age=300")
    return c.json(media)
  })

  // La página de una promoción (`/promo/<id>`): lo que lleva el link de las publicaciones de Meta.
  // Va después de `/:producto/media`: un producto con el slug «promo» no pierde su `/media`.
  // Sin caché compartida: la hora y lo que queda de la oferta salen del servidor.
  app.get("/storefront/:link/promo/:promotionId", async (c) => {
    c.header("access-control-allow-origin", "*")
    const limited = showcaseTooMany(c)
    if (limited) return limited
    const page = await publicPromotion(
      deps.ownerDb,
      deps.storage,
      c.req.param("link"),
      c.req.param("promotionId"),
    )
    c.header("x-content-type-options", "nosniff")
    if (!page) return c.json(errorBody(c, "NOT_FOUND", "No encontramos esa promoción"), 404)
    c.header("cache-control", "no-store")
    return c.json(page)
  })

  // La captura que sube la clienta en la página de su pedido (lienzo de pasarelas, decisión 29): una
  // foto o el PDF del banco, al mismo sitio que la que manda por WhatsApp. Sin cuenta: el enlace del
  // pedido es la llave, y uno que no existe da 404 sin decir más. Con su tope por IP.
  app.post("/public/stores/:link/orders/:token/proofs", async (c) => {
    if (!pageProofsByIp.hit(clientIp(c.req.raw.headers, deps.storefrontKey))) {
      c.header("retry-after", "60")
      return c.json(
        errorBody(c, "TOO_MANY", "Demasiados intentos seguidos. Prueba en un minuto."),
        429,
      )
    }
    const { link: storeLink, token } = c.req.param()
    const found = deps.publicOrders
      ? await deps.publicOrders(storeLink, token)
      : await publicOrderRef(deps.ownerDb, storeLink, token)
    if (!found) return c.json(errorBody(c, "NOT_FOUND", "Ese pedido no está"), 404)
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "La captura no se pudo leer")
    }
    const file = form.get("proof") ?? form.get("captura")
    const methodId = String(form.get("methodId") ?? "")
    const bytes =
      file instanceof File && file.size > 0
        ? new Uint8Array(await file.arrayBuffer())
        : new Uint8Array()
    const saved = await addPageProof(
      deps.ownerDb,
      deps.attachments,
      found.storeId,
      found.orderId,
      { methodId: zod.uuid().safeParse(methodId).success ? methodId : null },
      bytes,
    )
    const proofs = await deps.ownerDb.transaction((raw) =>
      pageProofsIn(raw as unknown as Db, found.storeId, found.orderId),
    )
    return c.json({ amountCents: saved.amountCents, proofs })
  })

  // La página pública de un producto (`<tienda>.gestoria24.com/<producto>`): solo lo vendible de un
  // producto que se ve en la web. Sin cuenta: es lo público de la tienda.
  app.get("/storefront/:link/:producto", async (c) => {
    c.header("access-control-allow-origin", "*")
    const limited = showcaseTooMany(c)
    if (limited) return limited
    const page = await publicShowcase(
      deps.ownerDb,
      deps.storage,
      c.req.param("link"),
      c.req.param("producto"),
    )
    c.header("access-control-allow-origin", "*")
    c.header("x-content-type-options", "nosniff")
    if (!page)
      return c.json(errorBody(c, "NOT_FOUND", "Ese producto no está en la web de la tienda"), 404)
    c.header("cache-control", "public, max-age=300")
    return c.json(page)
  })

  // El aviso de Mercado Pago de que una cuenta desvinculó la aplicación (`mp-connect`): se
  // comprueba con su API antes de creerlo, y responde siempre lo mismo.
  let connectNotices = { since: 0, count: 0 }
  // «/avisos/mercadopago» es la dirección de antes, registrada en la aplicación de gestorIA en
  // Mercado Pago. Se quita cuando la aplicación tenga /webhooks/mercadopago.
  app.on("POST", ["/webhooks/mercadopago", LEGACY_MERCADOPAGO_WEBHOOK], async (c) => {
    const now = Date.now()
    if (now - connectNotices.since > LINK_NOTICE_WINDOW_MS)
      connectNotices = { since: now, count: 0 }
    if (++connectNotices.count > MAX_LINK_NOTICES)
      return c.json(errorBody(c, "TOO_MANY", "Demasiados avisos; reintenta en un minuto"), 429)
    await receiveConnectNotice(deps.ownerDb, await c.req.text(), link)
    return c.json({ message: "Recibido" })
  })

  // Los avisos de WhatsApp (B2): Meta los manda a una sola dirección, firmados con la clave
  // secreta de la aplicación de gestorIA. Se contesta enseguida; las fotos, Sofi y los envíos
  // corren después, para que Meta no reintente por esperar.
  app.get("/webhooks/whatsapp", (c) => {
    const challenge = whatsappChallenge(new URL(c.req.url).searchParams, whatsapp)
    return challenge === null ? c.text("No", 403) : c.text(challenge)
  })
  // La foto del producto que Sofi manda por WhatsApp: Meta la baja con el enlace firmado, que vence
  // en una hora y solo abre esa foto (`productPhotoLink`).
  app.get("/whatsapp-photos/:photoId", async (c) => {
    const photo = await productPhotoByLink(
      deps.ownerDb,
      whatsapp.secretsKey,
      c.req.param("photoId"),
      new URL(c.req.url).searchParams,
    )
    if (!photo) return c.json(errorBody(c, "NOT_FOUND", "Esa foto ya no está"), 404)
    // WhatsApp manda como imagen solo JPEG o PNG: una WebP del catálogo sale como JPEG.
    const plain = photo.contentType === "image/jpeg" || photo.contentType === "image/png"
    const body = plain ? photo.content : await sharp(photo.content).jpeg({ quality: 85 }).toBuffer()
    return c.body(new Uint8Array(body), 200, {
      "content-type": plain ? photo.contentType : "image/jpeg",
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
    })
  })
  // Las vueltas de Meta de «Conectar con Instagram» y de Messenger: sin sesión, con el `state`
  // firmado y de un solo uso; vuelven a la app con el resultado, sin secretos en la dirección.
  app.get("/oauth/:kind{instagram|facebook-pages}/callback", async (c) => {
    const query = new URL(c.req.url).searchParams
    const input = {
      state: query.get("state") ?? "",
      code: query.get("code") ?? "",
      error: query.get("error"),
      errorReason: query.get("error_reason"),
    }
    const channel = c.req.param("kind") === "instagram" ? "instagram" : "messenger"
    c.header("Cache-Control", "no-store")
    c.header("Referrer-Policy", "no-referrer")
    return c.redirect(
      await returnFromMeta(deps.ownerDb, whatsapp, deps.webURL, channel, input),
      302,
    )
  })
  app.get("/webhooks/meta/:storeId", async (c) => {
    const pilot = await pilotFor(deps.ownerDb, c.req.param("storeId"), whatsapp)
    const challenge = pilot && whatsappChallenge(new URL(c.req.url).searchParams, pilot)
    if (!challenge || !pilot) return c.body(null, 403)
    await pilot.markVerified()
    return c.text(challenge)
  })
  app.post("/webhooks/:channel{whatsapp|meta}/:storeId?", async (c) => {
    const perStore = c.req.param("channel") === "meta"
    const storeId = c.req.param("storeId")
    if (perStore !== Boolean(storeId)) return c.body(null, 404)
    const connection = storeId ? await pilotFor(deps.ownerDb, storeId, whatsapp) : whatsapp
    if (!connection) return c.body(null, 401)
    const rawBody = await c.req.text()
    const headers: Record<string, string> = {}
    c.req.raw.headers.forEach((value, name) => {
      headers[name] = value
    })
    const social = await receiveSocial(deps.ownerDb, connection, rawBody, headers)
    if (!social.verified) return c.body(null, 401)
    if (social.pending.length) {
      const work = afterSocial(deps.ownerDb, connection, sofi, social.pending).catch(() =>
        console.error("gestoria-api: no se pudo atender el chat de Meta"),
      )
      whatsapp.track?.(work)
    }
    // Un aviso de Instagram o Messenger no es de WhatsApp (el de Instagram Login viene firmado
    // con otra clave): ya se leyó.
    if (social.handled) return c.json({ message: "Recibido" })
    const { status, pending } = await receiveWhatsApp(deps.ownerDb, connection, {
      headers,
      rawBody,
    })
    if (status !== 200)
      return c.json(errorBody(c, "UNAUTHORIZED", "Aviso sin firma válida"), status)
    if (pending.conversations.length > 0 || pending.photos.length > 0) {
      const work = afterWhatsApp(deps.ownerDb, sofi, whatsapp, pending).catch((error: unknown) => {
        console.error("gestoria-api: lo que siguió a un aviso de WhatsApp falló", error)
      })
      whatsapp.track?.(work)
    }
    return c.json({ message: "Recibido" })
  })

  app.get("/api/courier/app-version", async (c) => {
    c.header("Cache-Control", "no-store")
    return c.json({
      ...(await androidRelease(deps.storage)),
      notices: Boolean(deps.firebaseEnabled),
    })
  })

  // Las actualizaciones por aire de Reparto (`android-updates.ts`): sin cuenta, como el APK. Lo
  // que se sirve ya viene firmado; el celular rechaza lo que no coincide con su certificado y baja
  // los archivos directo de la publicación. Varios repartidores pueden salir por la misma IP.
  const updatesLimit = createRateLimit({ max: 120, windowMs: 60000 })
  app.get("/api/courier/updates", async (c) => {
    if (!updatesLimit.hit(clientIp(c.req.raw.headers)))
      return c.json(errorBody(c, "RATE_LIMIT", "Espera un momento."), 429)
    const reply = await updateFor(deps.updates, {
      protocol: c.req.header("expo-protocol-version"),
      platform: c.req.header("expo-platform"),
      runtime: c.req.header("expo-runtime-version"),
      current: c.req.header("expo-current-update-id"),
    })
    c.header("expo-protocol-version", "1")
    c.header("expo-sfv-version", "0")
    c.header("Cache-Control", "private, max-age=0")
    if (reply.status === 400) return c.json(errorBody(c, "VALIDATION_ERROR", reply.message), 400)
    if (reply.status === 204) return c.body(null, 204)
    c.header("Content-Type", `multipart/mixed; boundary=${reply.boundary}`)
    return c.body(reply.body)
  })

  const statusLimit = createRateLimit({ max: 60, windowMs: 60000 })
  app.post("/api/courier/delivery-status", async (c) => {
    if (!statusLimit.hit(clientIp(c.req.raw.headers)))
      return c.json(
        errorBody(c, "RATE_LIMIT", "Espera un momento antes de volver a consultar."),
        429,
      )
    const { key } = await bodyOf(c, zod.object({ key: zod.string().regex(/^[a-f0-9]{64}$/) }))
    c.header("Cache-Control", "no-store")
    const status = await deliveryStatus(deps.ownerDb, deps.storage, key)
    return status
      ? c.json(status)
      : c.json(errorBody(c, "NOT_FOUND", "Este enlace ya no tiene una entrega en camino."), 404)
  })
  app.post("/api/courier/location", async (c) => {
    const key = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(c.req.header("Authorization") ?? "")?.[1]
    if (!key) return c.json(errorBody(c, "TRIP_ENDED", "Este viaje ya terminó."), 403)
    const point = await bodyOf(c, locationInput)
    if (point.version < (await androidRelease(deps.storage)).minimum)
      return c.json(
        errorBody(c, "UPDATE_REQUIRED", "Actualiza Reparto para volver a compartir."),
        403,
      )
    await recordLocation(deps.ownerDb, key, point)
    return c.body(null, 204)
  })

  // Todo lo de /api pide el token de la cuenta y una copia activa.
  app.use("/api/*", async (c, next) => {
    if (c.req.method === "OPTIONS") return next()
    const header = c.req.header("authorization") ?? ""
    const token = /^Bearer ([A-Za-z0-9._-]+)$/.exec(header)?.[1]
    if (!token) return c.json(errorBody(c, "UNAUTHORIZED", "Entra con tu cuenta para seguir."), 401)
    const claims = await readAccountToken(token, deps.account, keys)
    const person = await syncAccountCopy(deps.ownerDb, claims)
    c.set("person", { ...person, staffVerified: claims.staffVerified === true })
    return next()
  })

  app.get("/api/me", async (c) => {
    const { staffVerified: _, ...person } = c.get("person")
    return c.json({ person, ...(await myStores(deps.appDb, c.get("person"))) })
  })

  // gestorIA Reparto (ADR 0247): lo del repartidor, con todas sus tiendas. Cada tienda por
  // separado, en su modo (la base le da solo lo suyo); lo que marca es la operación de Despachos.
  app.get("/api/courier/trip/status", async (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(
      await tripState(
        deps.ownerDb,
        c.get("person").userId,
        zod.uuid().parse(c.req.query("device")),
      ),
    )
  })
  app.post("/api/courier/trip", async (c) => {
    const input = await bodyOf(c, tripInput)
    // Los tres entregan un token: una versión antigua no lo recibe.
    if (["start", "resume", "refresh"].includes(input.action)) {
      if (input.version < (await androidRelease(deps.storage)).minimum)
        return c.json(
          errorBody(c, "UPDATE_REQUIRED", "Actualiza la app para compartir tu ubicación."),
          409,
        )
    }
    c.header("Cache-Control", "no-store")
    return c.json(await changeTrip(deps.ownerDb, c.get("person").userId, input))
  })
  // Las altas tienen tope por cuenta; darse de baja, nunca.
  const nativeDeviceTries = createRateLimit({
    max: NATIVE_DEVICE_TRIES,
    windowMs: NATIVE_DEVICE_WINDOW_MS,
  })
  app.post("/api/courier/native-device", async (c) => {
    if (!deps.firebaseEnabled) return c.json({ active: false })
    if (!nativeDeviceTries.hit(c.get("person").userId))
      return c.json(
        errorBody(c, "RATE_LIMIT", "Espera unos minutos antes de volver a activar los avisos."),
        429,
      )
    const { token } = await bodyOf(c, nativeDeviceInput)
    const device = await nativeDevice(deps.ownerDb, c.get("person"), token, false)
    return c.json({ active: Boolean(device), device })
  })
  app.delete("/api/courier/native-device", async (c) => {
    const { token } = await bodyOf(c, nativeDeviceInput)
    await nativeDevice(deps.appDb, c.get("person"), token, true)
    return c.json({ active: false })
  })
  app.get("/api/courier/me", async (c) => c.json(await courierMe(deps.appDb, c.get("person"))))
  app.get("/api/courier/today", async (c) =>
    c.json(await courierToday(deps.appDb, c.get("person"))),
  )
  // «Mi plata hoy»: sus cobros en efectivo, lo que falta entregar y lo ya entregado, de cada tienda.
  app.get("/api/courier/money", async (c) => c.json(await courierCash(deps.appDb, c.get("person"))))
  app.patch("/api/courier/profile", async (c) => {
    const input = await bodyOf(c, courierProfileInput)
    await saveCourierProfile(deps.appDb, c.get("person"), input)
    return c.json(await courierMe(deps.appDb, c.get("person")))
  })
  app.post("/api/courier/profile/photo", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    await saveCourierPhoto(deps.appDb, deps.storage, c.get("person"), bytes)
    return c.json(await courierMe(deps.appDb, c.get("person")))
  })
  app.get("/api/courier/profile/photo", async (c) => {
    const person = c.get("person")
    const photo = await withPerson(deps.appDb, person, (tx) =>
      courierPhotoOf(tx, deps.storage, person.userId),
    )
    if (!photo) throw new StoreError(404, "NOT_FOUND", "Todavía no tienes foto")
    return c.body(new Uint8Array(photo), 200, {
      "content-type": "image/webp",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-cache",
    })
  })
  // Los avisos de gestorIA Reparto: el mismo servicio y las mismas claves de la tienda, con su celular
  // (`push_device.app = 'courier'`) y solo de su persona. Qué le llega sale de lo que le asignan.
  app.get("/api/courier/push/key", (c) => c.json({ publicKey: deps.vapidPublicKey || null }))
  app.post("/api/courier/push/device", async (c) => {
    if (!deps.vapidPublicKey)
      return c.json(
        errorBody(c, "UNAVAILABLE", "Los avisos al celular todavía no están disponibles"),
        503,
      )
    const input = await bodyOf(c, subscribeInput)
    return c.json(await saveDevice(deps.appDb, deps.ownerDb, c.get("person"), input, "courier"))
  })
  app.post("/api/courier/push/device/status", async (c) => {
    const input = await bodyOf(c, deviceInput)
    return c.json(await deviceState(deps.appDb, c.get("person"), input))
  })
  app.delete("/api/courier/push/device", async (c) => {
    const input = await bodyOf(c, deviceInput)
    return c.json(await removeDevice(deps.appDb, c.get("person"), input))
  })
  // «Mi QR»: el código que la tienda escanea para agregarlo, en persona.
  app.post("/api/courier/pairing", async (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(await createPairing(deps.appDb, c.get("person")))
  })
  app.post("/api/courier/stores/:storeId/leave", async (c) =>
    c.json(await leaveStore(deps.appDb, deps.ownerDb, c.get("person"), c.req.param("storeId"))),
  )
  app.get("/api/courier/stores/:storeId/photos/:photoId", async (c) => {
    const { storeId, photoId } = c.req.param()
    const photo = await courierProductPhoto(
      deps.appDb,
      deps.storage,
      c.get("person"),
      storeId,
      photoId,
    )
    return c.body(new Uint8Array(photo.content), 200, {
      "content-type": photo.contentType,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=3600",
    })
  })
  app.post("/api/courier/stores/:storeId/orders/:orderId/shipped", async (c) => {
    const { key } = await bodyOf(c, zod.object({ key: markKey }))
    const { storeId, orderId } = c.req.param()
    return c.json(await courierShipped(deps.appDb, c.get("person"), storeId, orderId, key))
  })
  // «Cobrar y entregar» o «Entregado»: lo cobrado en la puerta y, con el POS, la foto del voucher.
  app.post("/api/courier/stores/:storeId/orders/:orderId/delivered", async (c) => {
    const { storeId, orderId } = c.req.param()
    const { data, photo } = await courierForm(c, "voucher")
    const input = courierDeliverInput.parse(data)
    const voucher = photo ? courierPhoto(photo, MAX_PHOTO_BYTES) : null
    return c.json(
      await courierDelivered(
        deps.appDb,
        c.get("person"),
        storeId,
        orderId,
        input,
        voucher,
        deps.attachments,
      ),
    )
  })
  // Yape o Plin a la tienda, en la puerta: la foto de la captura, que la tienda confirma.
  app.post("/api/courier/stores/:storeId/orders/:orderId/receipt", async (c) => {
    const { storeId, orderId } = c.req.param()
    const { data, photo } = await courierForm(c, "captura")
    const input = courierReceiptInput.parse(data)
    if (!photo) throw new StoreError(400, "PHOTO_MISSING", "Toma la foto de su captura")
    const capture = courierPhoto(photo, MAX_PHOTO_BYTES)
    return c.json(
      await courierReceipt(
        deps.appDb,
        c.get("person"),
        storeId,
        orderId,
        input,
        capture.photo,
        deps.attachments,
      ),
    )
  })
  // «Recoger»: el recojo de un cambio o una devolución, con la foto de cómo está.
  app.post("/api/courier/stores/:storeId/orders/:orderId/picked-up", async (c) => {
    const { storeId, orderId } = c.req.param()
    const { data, photo } = await courierForm(c, "recojo")
    const input = courierPickupInput.parse(data)
    if (!photo) throw new StoreError(400, "PHOTO_MISSING", "Toma la foto de cómo está")
    return c.json(
      await courierPickedUp(
        deps.appDb,
        c.get("person"),
        storeId,
        orderId,
        input,
        courierPhoto(photo, MAX_PHOTO_BYTES),
        deps.attachments,
      ),
    )
  })
  // «No se entregó»: qué pasó en la puerta, con la misma operación de Despachos.
  app.post("/api/courier/stores/:storeId/orders/:orderId/not-delivered", async (c) => {
    const input = await bodyOf(c, courierMissedInput)
    const { storeId, orderId } = c.req.param()
    return c.json(await courierMissed(deps.appDb, c.get("person"), storeId, orderId, input))
  })
  // «Dejar en la agencia»: el N.º de envío y la foto del comprobante.
  app.post("/api/courier/stores/:storeId/orders/:orderId/agency", async (c) => {
    const { storeId, orderId } = c.req.param()
    const { data, photo } = await courierForm(c, "proof")
    const input = courierAgencyInput.parse(data)
    if (!photo) throw new StoreError(400, "PHOTO_MISSING", "Toma la foto del comprobante")
    return c.json(
      await courierAgency(
        deps.appDb,
        deps.attachments,
        c.get("person"),
        storeId,
        orderId,
        input,
        courierPhoto(photo, MAX_MEDIA_PHOTO_BYTES).photo,
      ),
    )
  })

  // Comprobar si una dirección web está libre antes de crear la tienda (lienzo «Crear tu tienda»,
  // paso 2): con límite de intentos para evitar enumeración masiva; nunca revela datos ajenos.
  const linkCheckLimit = createRateLimit({ max: 60, windowMs: 60_000 })
  app.get("/api/stores/link-check", async (c) => {
    const person = c.get("person")
    if (!linkCheckLimit.hit(`${person.userId}:${clientIp(c.req.raw.headers)}`))
      throw new StoreError(
        429,
        "TOO_MANY_REQUESTS",
        "Hiciste muchas consultas seguidas. Espera un momento.",
      )
    const rawCountry = queryOf(c, "country", "pais")?.trim().toUpperCase() ?? null
    const country = rawCountry && /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : "PE"
    c.header("Cache-Control", "no-store")
    return c.json({
      check: await checkAvailableLinkName(
        deps.appDb,
        person,
        (queryOf(c, "name", "nombre") ?? "").slice(0, 80),
        country,
      ),
    })
  })

  app.post("/api/stores", async (c) => {
    const input = await bodyOf(c, newStoreInput)
    return c.json({ store: await createStore(deps.appDb, c.get("person"), input) }, 201)
  })

  app.post("/api/stores/:id/leave", async (c) => {
    await leaveMyStore(deps.appDb, c.get("person"), c.req.param("id"))
    return c.body(null, 204)
  })

  app.get("/api/stores/:id", async (c) =>
    c.json({ store: await storeSummary(deps.appDb, c.get("person"), c.req.param("id")) }),
  )

  // La hora de la tienda (ADR 0222): con ella se cuenta «hoy».
  app.patch("/api/stores/:id/time", async (c) => {
    const input = await bodyOf(c, timeZoneInput)
    return c.json({
      store: await setStoreTimeZone(deps.appDb, c.get("person"), c.req.param("id"), input),
    })
  })

  // Configuración › Datos de la tienda (lienzo aprobado el 28 nov).
  app.patch("/api/stores/:id/details", async (c) => {
    const input = await bodyOf(c, storeDataInput)
    return c.json({
      store: await setStoreData(deps.appDb, c.get("person"), c.req.param("id"), input),
    })
  })
  app.get("/api/stores/:id/details", async (c) =>
    c.json({ details: await storeProfile(deps.appDb, c.get("person"), c.req.param("id")) }),
  )

  // Tu marca (lienzo «gestorIA como odentIA», tablero 10).
  app.get("/api/stores/:id/brand", async (c) =>
    c.json({ brand: await storeBrand(deps.appDb, c.get("person"), c.req.param("id")) }),
  )
  // «Guardar» de Tu marca: todo de una vez, en un formulario con el logo y la portada si cambian.
  app.post("/api/stores/:id/brand", async (c) => {
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "Tu marca no se pudo leer")
    }
    const parsed = brandInput.safeParse({
      publicName: String(form.get("publicName") ?? ""),
      brandColor: String(form.get("brandColor") ?? ""),
      link: form.get("link") ? String(form.get("link")) : null,
    })
    if (!parsed.success) throw parsed.error
    const remove = new Set(form.getAll("quitar").map(String))
    const images: Partial<Record<StoreImageKind, ImageChange>> = {}
    for (const kind of STORE_IMAGE_KINDS) {
      const file = form.get(kind)
      if (file instanceof File && file.size > 0)
        images[kind] = new Uint8Array(await file.arrayBuffer())
      else if (remove.has(kind)) images[kind] = "quitar"
    }
    return c.json({
      brand: await saveStoreBrand(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        parsed.data,
        images,
        deps.storage ?? null,
      ),
    })
  })
  // Lo que se dice del nombre del link mientras se escribe (antes que `:kind`).
  app.get("/api/stores/:id/brand/link", async (c) =>
    c.json({
      check: await checkLinkName(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        (queryOf(c, "name", "nombre") ?? "").slice(0, 80),
      ),
    }),
  )
  app.get("/api/stores/:id/brand/:kind", async (c) => {
    const kind = imageKindOf(c.req.param("kind"))
    const image = await storeImageContent(
      deps.appDb,
      deps.storage,
      c.get("person"),
      c.req.param("id"),
      kind,
    )
    return c.body(new Uint8Array(image.content), 200, {
      "content-type": image.contentType,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      // Cambia con la misma dirección: la pantalla la pide con su versión (`?v=`).
      "cache-control": "private, max-age=86400",
    })
  })

  app.get("/api/stores/:id/team", async (c) =>
    c.json(await storeTeam(deps.appDb, c.get("person"), c.req.param("id"))),
  )

  app.post("/api/stores/:id/invitations", async (c) => {
    const input = await bodyOf(c, invitationInput)
    const invitation = await inviteToStore(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.json(
      { invitation: { ...invitation, link: `${webOrigin}/invitation/${invitation.id}` } },
      201,
    )
  })

  app.delete("/api/stores/:id/invitations/:invitationId", async (c) => {
    await revokeInvitation(
      deps.appDb,
      c.get("person"),
      c.req.param("id"),
      c.req.param("invitationId"),
    )
    return c.body(null, 204)
  })

  // «Enviar por WhatsApp»: se abrió el WhatsApp con la invitación (enviada por quien la invita).
  app.post("/api/stores/:id/invitations/:invitationId/sent", async (c) =>
    c.json(
      await noteInvitationShared(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        c.req.param("invitationId"),
      ),
    ),
  )

  // Los repartidores y su pago por entrega (tablero 9): del Dueño y el Administrador.
  app.get("/api/stores/:id/couriers", async (c) =>
    c.json(await storeCouriers(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/couriers", async (c) => {
    const input = await bodyOf(c, courierAddInput)
    const courier = await addCourier(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.json({ courier }, 201)
  })
  app.patch("/api/stores/:id/couriers/:courierId", async (c) => {
    const input = await bodyOf(c, courierPatchInput)
    const { id, courierId } = c.req.param()
    return c.json({
      courier: await updateCourier(deps.appDb, c.get("person"), id, courierId, input),
    })
  })
  app.delete("/api/stores/:id/couriers/:courierId", async (c) => {
    const { id, courierId } = c.req.param()
    return c.json(await removeCourier(deps.appDb, c.get("person"), id, courierId))
  })
  // «Agregar repartidor», en persona: la tienda escanea o escribe el código de «Mi QR», ve quién es
  // y lo agrega. Los dos son `team.manage` y cuentan para el tope de intentos.
  app.post("/api/stores/:id/couriers/pairing/preview", async (c) => {
    const input = await bodyOf(c, pairingPreviewInput)
    c.header("Cache-Control", "no-store")
    return c.json(
      await previewPairing(deps.appDb, deps.storage, c.get("person"), c.req.param("id"), input),
    )
  })
  app.post("/api/stores/:id/couriers/pairing", async (c) => {
    const input = await bodyOf(c, pairingAddInput)
    const courier = await addPairedCourier(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.json({ courier }, 201)
  })
  app.get("/api/stores/:id/couriers/:courierId/photo", async (c) => {
    const { id, courierId } = c.req.param()
    const photo = await storeCourierPhoto(deps.appDb, deps.storage, c.get("person"), id, courierId)
    return c.body(new Uint8Array(photo), 200, {
      "content-type": "image/webp",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-cache",
    })
  })

  app.patch("/api/stores/:id/team/:userId", async (c) => {
    const { role } = await bodyOf(c, roleInput)
    await changeRole(deps.appDb, c.get("person"), c.req.param("id"), c.req.param("userId"), role)
    return c.body(null, 204)
  })

  app.delete("/api/stores/:id/team/:userId", async (c) => {
    await removeMember(deps.appDb, c.get("person"), c.req.param("id"), c.req.param("userId"))
    return c.body(null, 204)
  })

  app.post("/api/invitations/:id/accept", async (c) =>
    c.json(await acceptInvitation(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/invitations/:id/reject", async (c) => {
    await rejectInvitation(deps.appDb, c.get("person"), c.req.param("id"))
    return c.body(null, 204)
  })

  // Configuración abre con «Lo que falta para vender» (lienzo «gestorIA · Configuración, de
  // nuevo», tablero 3): cómo está cada parte, con lo guardado en cada una.
  app.get("/api/stores/:id/settings/tax", async (c) => {
    const id = c.req.param("id")
    return inStore(deps.appDb, c.get("person"), id, "settings", async () =>
      c.json({ ...(await taxSettings(deps.ownerDb, id)), available: Boolean(deps.tax) }),
    )
  })
  app.get("/api/stores/:id/home/tax-attention", async (c) => {
    const id = c.req.param("id")
    return inStore(deps.appDb, c.get("person"), id, "sales.handle", async (_tx, role) =>
      c.json({ items: await taxAttention(deps.ownerDb, id, role === "owner" || role === "admin") }),
    )
  })
  app.patch("/api/stores/:id/settings/tax", async (c) => {
    const id = c.req.param("id")
    return inStore(deps.appDb, c.get("person"), id, "settings", async () =>
      c.json(await saveTaxSettings(deps.ownerDb, id, await bodyOf(c, taxSettingsInput))),
    )
  })
  app.put("/api/stores/:id/settings/tax/credentials", async (c) => {
    const id = c.req.param("id")
    return inStore(deps.appDb, c.get("person"), id, "settings", async () => {
      if (!deps.tax)
        throw new StoreError(
          503,
          "TAX_UNAVAILABLE",
          "La emisión electrónica todavía no está disponible.",
        )
      try {
        return c.json(
          await saveTaxCredentials(
            deps.ownerDb,
            deps.tax,
            id,
            await bodyOf(c, taxCredentialsInput),
          ),
        )
      } catch (error) {
        if (error instanceof StoreError) throw error
        throw new StoreError(
          400,
          "TAX_CREDENTIALS",
          "No se pudieron revisar las claves. Revisa el certificado y el usuario SOL.",
        )
      }
    })
  })
  app.post("/api/stores/:id/settings/tax/disconnect", async (c) => {
    const id = c.req.param("id")
    return inStore(deps.appDb, c.get("person"), id, "settings", async () => {
      await disconnectTax(deps.ownerDb, id)
      return c.json({ disconnected: true })
    })
  })
  const taxTrialLimit = createRateLimit({ max: 5, windowMs: 60_000 })
  app.post("/api/stores/:id/settings/tax/trial", async (c) => {
    const id = c.req.param("id")
    return inStore(deps.appDb, c.get("person"), id, "settings", async () => {
      if (!deps.tax)
        throw new StoreError(
          503,
          "TAX_UNAVAILABLE",
          "La emisión electrónica todavía no está disponible.",
        )
      if (!taxTrialLimit.hit(id))
        throw new StoreError(429, "TOO_MANY", "Espera un minuto antes de emitir otra prueba.")
      const input = await bodyOf(c, trialTaxInput)
      try {
        return c.json(await issueTaxTrial(deps.ownerDb, deps.tax, id, input))
      } catch (error) {
        if (error instanceof StoreError) throw error
        throw new StoreError(
          502,
          "TAX_TRIAL",
          "No pudimos comprobar la boleta de prueba. Inténtalo de nuevo.",
        )
      }
    })
  })
  app.get("/api/stores/:id/settings/tax/trial/:docId/pdf", async (c) => {
    const { id, docId } = c.req.param()
    return inStore(deps.appDb, c.get("person"), id, "settings", async () => {
      if (!deps.tax || !/^[\w-]{1,100}$/.test(docId))
        throw new StoreError(404, "NOT_FOUND", "No encontramos esa prueba.")
      const pdf = await taxTrialPdf(deps.ownerDb, deps.tax, id, docId).catch(() => {
        throw new StoreError(404, "NOT_FOUND", "El PDF de la prueba todavía no está disponible.")
      })
      return c.body(new Uint8Array(pdf), 200, {
        "content-type": "application/pdf",
        "content-disposition": 'attachment; filename="boleta-de-prueba.pdf"',
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      })
    })
  })
  app.get("/api/stores/:id/orders/:orderId/tax-documents", async (c) => {
    const { id, orderId } = c.req.param()
    if (!zod.uuid().safeParse(orderId).success)
      throw new StoreError(404, "NOT_FOUND", "No encontramos ese pedido.")
    return inStore(deps.appDb, c.get("person"), id, "sales.handle", async (_tx, role) => {
      const settings = await taxSettings(deps.ownerDb, id)
      return c.json({
        documents: await taxDocumentsOf(deps.ownerDb, id, orderId),
        enabledSince: settings.enabledSince,
        correction:
          role === "owner" || role === "admin"
            ? await correctionOf(deps.ownerDb, id, orderId)
            : null,
      })
    })
  })
  app.post("/api/stores/:id/orders/:orderId/tax-documents", async (c) => {
    const { id, orderId } = c.req.param()
    return inStore(deps.appDb, c.get("person"), id, "sales.handle", async (_tx, role) => {
      if (!deps.tax)
        throw new StoreError(
          503,
          "TAX_UNAVAILABLE",
          "La emisión electrónica todavía no está disponible.",
        )
      const input = await bodyOf(c, saleInput)
      if (input.retryRejected && role !== "owner" && role !== "admin")
        throw new StoreError(
          403,
          "FORBIDDEN",
          "Pídele al Dueño o al Administrador que vuelva a emitir.",
        )
      return c.json(
        { id: await queueSale(deps.ownerDb, id, orderId, false, input, c.get("person").userId) },
        202,
      )
    })
  })
  app.post("/api/stores/:id/orders/:orderId/tax-documents/correction", async (c) => {
    const { id, orderId } = c.req.param()
    return inStore(deps.appDb, c.get("person"), id, "settings", async () => {
      if (!deps.tax)
        throw new StoreError(
          503,
          "TAX_UNAVAILABLE",
          "La emisión electrónica todavía no está disponible.",
        )
      return c.json(
        {
          id: await queueCorrection(
            deps.ownerDb,
            id,
            orderId,
            await bodyOf(c, correctionInput),
            c.get("person").userId,
          ),
        },
        202,
      )
    })
  })
  app.get("/api/stores/:id/orders/:orderId/tax-documents/:docId/pdf", async (c) => {
    const { id, orderId, docId } = c.req.param()
    if (!zod.uuid().safeParse(orderId).success || !zod.uuid().safeParse(docId).success)
      throw new StoreError(404, "NOT_FOUND", "No encontramos ese comprobante.")
    return inStore(deps.appDb, c.get("person"), id, "sales.handle", async () => {
      const key = await taxDocumentPdf(deps.ownerDb, id, orderId, docId)
      const bytes = key ? await deps.attachments?.get(key) : null
      if (!bytes)
        throw new StoreError(404, "NOT_FOUND", "No encontramos el PDF de ese comprobante.")
      return c.body(new Uint8Array(bytes), 200, {
        "content-type": "application/pdf",
        "content-disposition": "inline",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      })
    })
  })
  app.post("/api/stores/:id/orders/:orderId/tax-documents/resend", async (c) => {
    const { id, orderId } = c.req.param()
    const person = c.get("person")
    return inStore(deps.appDb, person, id, "sales.handle", async () => {
      if (!link.secretsKey)
        throw new StoreError(503, "TAX_UNAVAILABLE", "No se puede generar el enlace del pedido.")
      const { requestId } = await bodyOf(c, zod.strictObject({ requestId: zod.uuid() }))
      await resendTaxSale(deps.ownerDb, link.secretsKey, id, orderId, person.userId, requestId)
      return c.json({ queued: true }, 202)
    })
  })
  app.post("/api/stores/:id/orders/:orderId/tax-documents/:docId/recover", async (c) => {
    const { id, orderId, docId } = c.req.param()
    if (!zod.uuid().safeParse(orderId).success || !zod.uuid().safeParse(docId).success)
      throw new StoreError(404, "NOT_FOUND", "No encontramos ese comprobante.")
    return inStore(deps.appDb, c.get("person"), id, "sales.handle", async () => {
      await recoverTaxDocument(deps.ownerDb, id, orderId, docId)
      return c.json({ queued: true }, 202)
    })
  })
  app.get("/api/stores/:id/settings/summary", async (c) =>
    c.json(await configOverview(deps.appDb, c.get("person"), c.req.param("id"))),
  )

  // La configuración (B3): medios de pago y formas de entrega.
  app.get("/api/stores/:id/payments-and-delivery", async (c) =>
    c.json(await paymentsAndDeliveries(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/payment-methods", async (c) => {
    const input = await bodyOf(c, paymentInput)
    const method = await createPayment(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.json({ method }, 201)
  })
  app.patch("/api/stores/:id/payment-methods/:methodId", async (c) => {
    const patch = await bodyOf(c, paymentPatch)
    const { id, methodId } = c.req.param()
    return c.json({ method: await updatePayment(deps.appDb, c.get("person"), id, methodId, patch) })
  })
  app.delete("/api/stores/:id/payment-methods/:methodId", async (c) => {
    const { id, methodId } = c.req.param()
    await deletePayment(deps.appDb, c.get("person"), id, methodId)
    return c.body(null, 204)
  })
  // El QR de Yape o Plin: su contenido tal cual (se mira qué es por sus primeros bytes).
  app.post("/api/stores/:id/payment-methods/:methodId/qr", async (c) => {
    const { id, methodId } = c.req.param()
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    return c.json(
      await putPaymentQr(deps.appDb, deps.storage, c.get("person"), id, methodId, bytes),
    )
  })
  app.delete("/api/stores/:id/payment-methods/:methodId/qr", async (c) => {
    const { id, methodId } = c.req.param()
    await removePaymentQr(deps.appDb, c.get("person"), id, methodId)
    return c.body(null, 204)
  })
  app.get("/api/stores/:id/payment-methods/:methodId/qr", async (c) => {
    const { id, methodId } = c.req.param()
    const image = await paymentQrContent(deps.appDb, deps.storage, c.get("person"), id, methodId)
    return c.body(new Uint8Array(image.content), 200, {
      "content-type": image.contentType,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      // Cambia con la misma dirección: la pantalla la pide con su versión (`?v=`).
      "cache-control": "private, max-age=86400",
    })
  })
  app.post("/api/stores/:id/delivery-methods", async (c) => {
    const input = await bodyOf(c, deliveryInput)
    const method = await createDelivery(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.json({ method }, 201)
  })
  app.patch("/api/stores/:id/delivery-methods/:methodId", async (c) => {
    const patch = await bodyOf(c, deliveryPatch)
    const { id, methodId } = c.req.param()
    return c.json({
      method: await updateDelivery(deps.appDb, c.get("person"), id, methodId, patch),
    })
  })
  // Una sola zona del reparto, sobre lo guardado ahora (lienzo de Configuración, tablero 7).
  app.patch("/api/stores/:id/delivery-methods/:methodId/zones", async (c) => {
    const change = await bodyOf(c, zoneChange)
    const { id, methodId } = c.req.param()
    return c.json({
      method: await changeZone(deps.appDb, c.get("person"), id, methodId, change),
    })
  })
  app.delete("/api/stores/:id/delivery-methods/:methodId", async (c) => {
    const { id, methodId } = c.req.param()
    await deleteDelivery(deps.appDb, c.get("person"), id, methodId)
    return c.body(null, 204)
  })

  // Entregas por distrito (lienzo «gestorIA · Configuración, de nuevo», tablero 7).
  app.get("/api/stores/:id/delivery", async (c) =>
    c.json(await deliverySetup(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.patch("/api/stores/:id/delivery/rules", async (c) => {
    const input = await bodyOf(c, deliveryRulesInput)
    return c.json(await setDeliveryRules(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // Los feriados de la tienda (lienzo de Despachos, decisión 21): no reparte y Sofi no los ofrece.
  app.post("/api/stores/:id/delivery/holidays", async (c) => {
    const input = await bodyOf(c, holidayInput)
    return c.json(await addHoliday(deps.appDb, c.get("person"), c.req.param("id"), input), 201)
  })
  app.delete("/api/stores/:id/delivery/holidays/:day", async (c) => {
    const { id, day } = c.req.param()
    return c.json(await removeHoliday(deps.appDb, c.get("person"), id, day))
  })
  // Entregas con el mapa (lienzo «Entregas con un mapa real»): el punto de despacho y la
  // propuesta de zonas por cercanía. Las rutas nuevas van en inglés.
  app.put("/api/stores/:id/delivery/ship-from", async (c) => {
    const input = await bodyOf(c, shipFromInput)
    return c.json(await setShipFrom(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.post("/api/stores/:id/delivery/proposal", async (c) => {
    const input = await bodyOf(c, proposalInput)
    return c.json(await deliveryProposal(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // «Reglas»: el envío gratis, el pago al recibir por zona y el viaje fallido, en un guardado.
  app.put("/api/stores/:id/delivery/rules", async (c) => {
    const input = await bodyOf(c, deliveryRulesSave)
    return c.json(await saveDeliveryRules(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // «Así lo dice Sofi» y «Así lo dirá Sofi»: con lo guardado o con el borrador de un cajón.
  app.post("/api/stores/:id/delivery/preview", async (c) => {
    const input = await bodyOf(c, previewInput)
    return c.json(await deliveryPreview(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // «Probar una dirección»: el link de Google Maps (los cortos se abren aquí) o un punto.
  app.post("/api/stores/:id/delivery/try", async (c) => {
    const input = await bodyOf(c, tryInput)
    return c.json(await tryAddress(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.post("/api/stores/:id/delivery/proposal/confirm", async (c) => {
    const input = await bodyOf(c, confirmProposalInput)
    const method = await confirmProposal(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.json({ method })
  })
  // Los distritos de una provincia y el fondo propio del mapa (OpenStreetMap, ODbL): iguales para
  // todas las tiendas; la versión va en la dirección, así se guardan en la caché del navegador.
  app.get("/api/geo/provinces/:code/:part{districts|background}", (c) => {
    const { code, part } = c.req.param()
    const body = provinceFile(code, part === "districts" ? "districts" : "background")
    if (!body) return c.json(errorBody(c, "NOT_FOUND", "Esa provincia no tiene ese mapa"), 404)
    return c.body(body, 200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, max-age=86400",
    })
  })
  app.get("/api/geo/districts", (c) => c.json(peruDistricts()))

  // El catálogo (B3): productos, variantes, fotos, stock y la hoja.
  app.patch("/api/stores/:id/time-slots", async (c) => {
    const input = await bodyOf(c, slotsInput)
    return c.json(await setDeliverySlots(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.get("/api/stores/:id/catalog", async (c) =>
    c.json(await catalog(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.get("/api/stores/:id/catalog/sample-sheet", async (c) => {
    // Se pide desde la tienda, como todo lo de /api; la hoja no lleva datos de nadie.
    await inStore(deps.appDb, c.get("person"), c.req.param("id"), "catalog.view", async () => {})
    return c.body(exampleSheet(), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="catalogo-ejemplo.csv"',
    })
  })
  // «Subir una hoja»: CSV o Excel (.xlsx), con las tallas en filas o en columnas.
  app.post("/api/stores/:id/catalog/sheet", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const confirm = queryOf(c, "confirm", "confirmar") === "1"
    return c.json(await uploadSheet(deps.appDb, c.get("person"), c.req.param("id"), bytes, confirm))
  })

  // «Cargar muchos» (ADR 0236): una carga con sus fotos, sus productos y su hoja; nada pasa al
  // catálogo hasta «Crear».
  app.get("/api/stores/:id/imports", async (c) =>
    c.json(await storeLoads(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/imports", async (c) =>
    c.json({ load: await openLoad(deps.appDb, c.get("person"), c.req.param("id")) }, 201),
  )
  app.get("/api/stores/:id/imports/:loadId", async (c) => {
    const { id, loadId } = c.req.param()
    return c.json(await loadDetail(deps.appDb, deps.storage, c.get("person"), id, loadId))
  })
  // La foto llega tal cual; `?filename=` su nombre y `?product=` a cuál va (id, «nuevo» o «suelta»).
  app.post("/api/stores/:id/imports/:loadId/photos", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const { id, loadId } = c.req.param()
    const photo = await addLoadPhoto(deps.appDb, deps.storage, c.get("person"), id, loadId, bytes, {
      fileName: queryOf(c, "filename", "archivo") ?? "",
      item: namedValueOf(c, "product", "producto") || null,
    })
    return c.json({ photo }, 201)
  })
  app.patch("/api/stores/:id/imports/:loadId/photos/:photoId", async (c) => {
    const patch = await bodyOf(c, loadPhotoPatch)
    const { id, loadId, photoId } = c.req.param()
    const photo = await moveLoadPhoto(deps.appDb, c.get("person"), id, loadId, photoId, patch)
    return c.json({ photo })
  })
  app.delete("/api/stores/:id/imports/:loadId/photos/:photoId", async (c) => {
    const { id, loadId, photoId } = c.req.param()
    await removeLoadPhoto(deps.appDb, c.get("person"), id, loadId, photoId)
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/imports/:loadId/sheet", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const { id, loadId } = c.req.param()
    const result = await loadSheet(deps.appDb, c.get("person"), id, loadId, bytes)
    return c.json(result)
  })
  app.patch("/api/stores/:id/imports/:loadId/products", async (c) => {
    const input = await bodyOf(c, loadBulkPatch)
    const { id, loadId } = c.req.param()
    return c.json(await updateLoadItems(deps.appDb, c.get("person"), id, loadId, input))
  })
  app.patch("/api/stores/:id/imports/:loadId/products/:itemId", async (c) => {
    const patch = await bodyOf(c, loadItemPatch)
    const { id, loadId, itemId } = c.req.param()
    const item = await updateLoadItem(deps.appDb, c.get("person"), id, loadId, itemId, patch)
    return c.json({ item })
  })
  app.post("/api/stores/:id/imports/:loadId/products/:itemId/merge", async (c) => {
    const { from } = await bodyOf(c, joinInput)
    const { id, loadId, itemId } = c.req.param()
    const item = await joinLoadItems(deps.appDb, c.get("person"), id, loadId, itemId, from)
    return c.json({ item })
  })
  // «Nuevo producto» (tablero 03): el borrador es una carga de un solo producto; «Crear producto»
  // lo pasa al catálogo con todo lo de la pantalla, todo o nada.
  app.get("/api/stores/:id/product-drafts", async (c) =>
    c.json(await storeDrafts(deps.appDb, deps.storage, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/product-drafts", async (c) =>
    c.json(await openDraft(deps.appDb, c.get("person"), c.req.param("id")), 201),
  )
  // Lo que falta del producto nuevo, en tres niveles, con lo escrito en pantalla (`readinessOf`).
  app.post("/api/stores/:id/product-drafts/readiness", async (c) =>
    c.json(
      await draftReadiness(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        await bodyOf(c, draftReadinessInput),
      ),
    ),
  )
  app.post("/api/stores/:id/imports/:loadId/create-product", async (c) => {
    const draft = await bodyOf(c, draftProduct)
    const { id, loadId } = c.req.param()
    // Lo que el pedido no trae lo completa el borrador guardado en el servidor.
    const sent = Object.keys((await c.req.json()) as object)
    const omitted = Object.keys(draftProduct.shape).filter((key) => !sent.includes(key))
    return c.json(await createFromDraft(deps.appDb, c.get("person"), id, loadId, draft, omitted))
  })
  app.post("/api/stores/:id/imports/:loadId/create", async (c) => {
    const { id, loadId } = c.req.param()
    const result = await createFromLoad(deps.appDb, c.get("person"), id, loadId)
    return c.json(result)
  })
  app.delete("/api/stores/:id/imports/:loadId", async (c) => {
    const { id, loadId } = c.req.param()
    await discardLoad(deps.appDb, c.get("person"), id, loadId)
    return c.body(null, 204)
  })
  app.get("/api/stores/:id/promotions", async (c) =>
    c.json({ promotions: await storePromotions(deps.appDb, c.get("person"), c.req.param("id")) }),
  )
  // Lo que dejó cada promoción (`reports.view`); el costo y «Te quedó», solo con `costs.view`.
  app.get("/api/stores/:id/promotions/profit", async (c) =>
    c.json(await promotionProfits(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.get("/api/stores/:id/promotions/:promotionId/profit", async (c) => {
    const { id, promotionId } = c.req.param()
    return c.json(await promotionProfit(deps.appDb, c.get("person"), id, promotionId))
  })
  // Publicar y anunciar en Meta, y el balance (`promotion-meta-routes.ts`).
  registerPromotionMetaRoutes(app, {
    appDb: deps.appDb,
    ownerDb: deps.ownerDb,
    meta: whatsapp,
    storefrontKey: deps.storefrontKey,
  })
  app.post("/api/stores/:id/promotions", async (c) => {
    const input = await bodyOf(c, promotionInput)
    return c.json(
      { promotion: await createPromotion(deps.appDb, c.get("person"), c.req.param("id"), input) },
      201,
    )
  })
  app.post("/api/stores/:id/promotions/preview", async (c) => {
    const input = await bodyOf(c, promotionPreviewInput)
    return c.json(await previewPromotion(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.get("/api/stores/:id/promotions/:promotionId", async (c) =>
    c.json({
      promotion: await promotionDetail(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        c.req.param("promotionId"),
      ),
    }),
  )
  app.patch("/api/stores/:id/promotions/:promotionId", async (c) => {
    const input = await bodyOf(c, promotionPatch)
    const { id, promotionId } = c.req.param()
    await updatePromotion(deps.appDb, c.get("person"), id, promotionId, input)
    return c.json({
      promotion: await promotionDetail(deps.appDb, c.get("person"), id, promotionId),
    })
  })
  app.post("/api/stores/:id/promotions/:promotionId/end", async (c) =>
    c.json(
      await endPromotion(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        c.req.param("promotionId"),
      ),
    ),
  )
  app.post("/api/stores/:id/products", async (c) => {
    const input = await bodyOf(c, productInput)
    const product = await createProduct(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.json({ product }, 201)
  })
  app.get("/api/stores/:id/products/:productId", async (c) => {
    const { id, productId } = c.req.param()
    return c.json({ product: await productDetail(deps.appDb, c.get("person"), id, productId) })
  })
  app.patch("/api/stores/:id/products/:productId", async (c) => {
    const patch = await bodyOf(c, productPatch)
    const { id, productId } = c.req.param()
    return c.json({
      product: await updateProduct(deps.appDb, c.get("person"), id, productId, patch),
    })
  })
  app.delete("/api/stores/:id/products/:productId", async (c) => {
    const { id, productId } = c.req.param()
    await deleteProduct(deps.appDb, c.get("person"), id, productId)
    return c.body(null, 204)
  })
  // Las fotos y los videos del producto (ADR 0236): la foto llega tal cual en el cuerpo; con
  // `?color=<id>` ya es de ese color.
  app.post("/api/stores/:id/products/:productId/photos", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const { id, productId } = c.req.param()
    const photo = await addPhoto(
      deps.appDb,
      deps.storage,
      c.get("person"),
      id,
      productId,
      bytes,
      c.req.query("color") || null,
    )
    return c.json({ photo }, 201)
  })
  app.get("/api/stores/:id/products/:productId/media", async (c) => {
    const { id, productId } = c.req.param()
    return c.json(await productMedia(deps.appDb, deps.storage, c.get("person"), id, productId))
  })
  app.post("/api/stores/:id/products/:productId/videos", async (c) => {
    const { id, productId } = c.req.param()
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "El video no se pudo leer")
    }
    const file = form.get("video")
    const poster = form.get("poster")
    if (!(file instanceof File) || file.size === 0)
      throw new StoreError(400, "VALIDATION_ERROR", "Elige el video", { video: "Elige el video" })
    if (!(poster instanceof File) || poster.size === 0 || poster.size > MAX_MEDIA_PHOTO_BYTES)
      throw new StoreError(400, "VALIDATION_ERROR", "Falta la imagen del video", {
        poster: "Falta la imagen del video",
      })
    const input = videoInput.parse({
      colorId: form.get("colorId") ? String(form.get("colorId")) : null,
      label: String(form.get("label") ?? ""),
    })
    const created = await addVideo(deps.appDb, deps.storage, c.get("person"), id, productId, {
      ...input,
      video: new Uint8Array(await file.arrayBuffer()),
      poster: new Uint8Array(await poster.arrayBuffer()),
    })
    return c.json({ video: created }, 201)
  })
  app.patch("/api/stores/:id/videos/:videoId", async (c) => {
    const patch = await bodyOf(c, videoPatch)
    const { id, videoId } = c.req.param()
    return c.json({ video: await updateVideo(deps.appDb, c.get("person"), id, videoId, patch) })
  })
  app.delete("/api/stores/:id/videos/:videoId", async (c) => {
    const { id, videoId } = c.req.param()
    await removeVideo(deps.appDb, c.get("person"), id, videoId)
    return c.body(null, 204)
  })
  // La IA de fotos: mira y propone; usar una propuesta pasa por la operación de siempre.
  app.get("/api/stores/:id/ai", async (c) =>
    c.json({ cap: await aiCap(deps.appDb, c.get("person"), c.req.param("id"), ai) }),
  )
  app.post("/api/stores/:id/ai/improve-text", async (c) => {
    const input = await bodyOf(c, rewriteInput)
    return c.json(
      await improveText(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        input,
        ai,
        c.req.raw.signal,
      ),
    )
  })
  app.get("/api/stores/:id/products/:productId/ai", async (c) => {
    const { id, productId } = c.req.param()
    return c.json(await productProposals(deps.appDb, c.get("person"), id, productId, ai))
  })
  app.post("/api/stores/:id/products/:productId/ai", async (c) => {
    const { id, productId } = c.req.param()
    // «Detener» cierra el pedido: la consulta al modelo se corta con él.
    // El cuerpo es opcional: lo que la tienda le cuenta a la IA («¿Algo que la IA deba saber?»).
    const input = await optionalBodyOf(c, lookInput)
    return c.json(
      await proposeForProduct(
        deps.appDb,
        c.get("person"),
        id,
        productId,
        ai,
        c.req.raw.signal,
        input,
      ),
    )
  })
  // «Detener»: corta lo que la IA mira ahora de ese producto.
  app.post("/api/stores/:id/products/:productId/ai/stop", async (c) => {
    const { id, productId } = c.req.param()
    return c.json(await stopLook(deps.appDb, c.get("person"), id, { productId }))
  })
  app.post("/api/stores/:id/products/:productId/ai/apply-all", async (c) => {
    const { id, productId } = c.req.param()
    const input = await optionalBodyOf(c, applyAllInput)
    return c.json(await applyAll(deps.appDb, c.get("person"), id, { productId }, input))
  })
  app.get("/api/stores/:id/imports/:loadId/ai", async (c) => {
    const { id, loadId } = c.req.param()
    return c.json(await loadProposals(deps.appDb, c.get("person"), id, loadId, ai))
  })
  app.post("/api/stores/:id/imports/:loadId/ai/merge", async (c) => {
    const { id, loadId } = c.req.param()
    return c.json(await proposeGroups(deps.appDb, c.get("person"), id, loadId, ai))
  })
  app.post("/api/stores/:id/imports/:loadId/products/:itemId/ai", async (c) => {
    const { id, loadId, itemId } = c.req.param()
    const input = await optionalBodyOf(c, lookInput)
    return c.json(
      await proposeForLoadItem(
        deps.appDb,
        c.get("person"),
        id,
        loadId,
        itemId,
        ai,
        c.req.raw.signal,
        input,
      ),
    )
  })
  app.post("/api/stores/:id/imports/:loadId/products/:itemId/ai/stop", async (c) => {
    const { id, loadId, itemId } = c.req.param()
    return c.json(await stopLook(deps.appDb, c.get("person"), id, { loadId, itemId }))
  })
  app.post("/api/stores/:id/imports/:loadId/products/:itemId/ai/apply-all", async (c) => {
    const { id, loadId, itemId } = c.req.param()
    const input = await optionalBodyOf(c, applyAllInput)
    return c.json(await applyAll(deps.appDb, c.get("person"), id, { loadId, itemId }, input))
  })
  app.post("/api/stores/:id/ai/proposals/:proposalId/use", async (c) => {
    const input = await bodyOf(c, useInput)
    const { id, proposalId } = c.req.param()
    return c.json(await useProposal(deps.appDb, c.get("person"), id, proposalId, input))
  })
  app.post("/api/stores/:id/ai/proposals/:proposalId/discard", async (c) => {
    const { id, proposalId } = c.req.param()
    return c.json(await discardProposal(deps.appDb, c.get("person"), id, proposalId))
  })
  // «La IA propone quitar el fondo»: llega la foto ya sin fondo; la original no se toca.
  app.post("/api/stores/:id/photos/:photoId/remove-background", async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const { id, photoId } = c.req.param()
    const photo = await proposeCutout(deps.appDb, deps.storage, c.get("person"), id, photoId, bytes)
    return c.json({ photo }, 201)
  })
  // «Usar esta» (`usar: true`) o «Dejar la original» (`usar: false`, borra la propuesta).
  app.patch("/api/stores/:id/photos/:photoId/remove-background", async (c) => {
    const { usar } = await bodyOf(c, cutoutChoice)
    const { id, photoId } = c.req.param()
    return c.json({ photo: await chooseCutout(deps.appDb, c.get("person"), id, photoId, usar) })
  })
  app.get("/api/stores/:id/photos/:photoId", async (c) => {
    const { id, photoId } = c.req.param()
    const photo = await photoContent(deps.appDb, deps.storage, c.get("person"), id, photoId)
    return c.body(new Uint8Array(photo.content), 200, {
      "content-type": photo.contentType,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      // La que se ve cambia con «Usar esta»: el navegador pregunta cada vez.
      "cache-control": "private, no-cache",
    })
  })
  app.delete("/api/stores/:id/photos/:photoId", async (c) => {
    const { id, photoId } = c.req.param()
    await removePhoto(deps.appDb, c.get("person"), id, photoId)
    return c.body(null, 204)
  })
  app.patch("/api/stores/:id/photos/:photoId", async (c) => {
    const patch = await bodyOf(c, photoPatch)
    const { id, photoId } = c.req.param()
    return c.json({ product: await updatePhoto(deps.appDb, c.get("person"), id, photoId, patch) })
  })

  // La ficha del producto: la plantilla de cada rubro, la cuadrícula de tallas y colores, el
  // historial y lo que Sofi no supo (lienzo «La ficha del producto»).
  app.get("/api/stores/:id/templates", async (c) =>
    c.json(await storeTemplates(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.patch("/api/stores/:id/templates/:industry", async (c) => {
    const input = await bodyOf(c, industryTemplateInput)
    const { id, industry } = c.req.param()
    return c.json({
      template: await saveTemplate(deps.appDb, c.get("person"), id, industry, input),
    })
  })
  app.get("/api/stores/:id/products/:productId/history", async (c) => {
    const { id, productId } = c.req.param()
    return c.json(await productHistory(deps.appDb, c.get("person"), id, productId))
  })
  app.post("/api/stores/:id/products/:productId/grid", async (c) => {
    const input = await bodyOf(c, gridInput)
    const { id, productId } = c.req.param()
    return c.json(await saveGrid(deps.appDb, c.get("person"), id, productId, input))
  })
  // «Probar cuánto cobraría Sofi»: la misma regla de precio de los pedidos, sin guardar nada.
  app.post("/api/stores/:id/products/:productId/simulate", async (c) => {
    const input = await bodyOf(c, simulateInput)
    const { id, productId } = c.req.param()
    return c.json(await simulatePrice(deps.appDb, c.get("person"), id, productId, input))
  })
  // «Otro tipo: ponle nombre» (decisión 1): un tipo de producto de la tienda.
  app.post("/api/stores/:id/product-types", async (c) => {
    const input = await bodyOf(c, productTypeInput)
    return c.json(await createProductType(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.get("/api/stores/:id/questions/waiting", async (c) =>
    c.json(await waitingQuestions(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.get("/api/stores/:id/questions", async (c) =>
    c.json(await openQuestions(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/products/:productId/questions", async (c) => {
    const input = await bodyOf(c, savedQuestionInput)
    const { id, productId } = c.req.param()
    const product = await addSavedQuestion(deps.appDb, c.get("person"), id, productId, input)
    return c.json({ product }, 201)
  })
  app.post("/api/stores/:id/questions/:questionId/answer", async (c) => {
    const input = await bodyOf(c, questionAnswerInput)
    const { id, questionId } = c.req.param()
    const done = await answerQuestion(deps.appDb, c.get("person"), id, questionId, input)
    tellLater(id, done.tell, input.answer)
    return c.json({ product: done.product, told: done.tell.length })
  })
  // La línea de «Te toca»: varias preguntas iguales del mismo producto, de una vez.
  app.post("/api/stores/:id/questions/answer", async (c) => {
    const input = await bodyOf(c, groupAnswerInput)
    const id = c.req.param("id")
    const done = await answerQuestions(deps.appDb, c.get("person"), id, input)
    tellLater(id, done.tell, input.answer)
    return c.json({ product: done.product, told: done.tell.length })
  })
  app.post("/api/stores/:id/questions/:questionId/save", async (c) => {
    const input = await bodyOf(c, saveInput)
    const { id, questionId } = c.req.param()
    return c.json({
      product: await saveQuestion(deps.appDb, c.get("person"), id, questionId, input),
    })
  })
  app.post("/api/stores/:id/questions/:questionId/remove", async (c) => {
    const { id, questionId } = c.req.param()
    return c.json({ product: await unsaveQuestion(deps.appDb, c.get("person"), id, questionId) })
  })
  app.patch("/api/stores/:id/variants/:variantId", async (c) => {
    const patch = await bodyOf(c, variantPatch)
    const { id, variantId } = c.req.param()
    return c.json({
      product: await updateVariant(deps.appDb, c.get("person"), id, variantId, patch),
    })
  })
  app.delete("/api/stores/:id/variants/:variantId", async (c) => {
    const { id, variantId } = c.req.param()
    return c.json({ product: await removeVariant(deps.appDb, c.get("person"), id, variantId) })
  })
  app.get("/api/stores/:id/variants/:variantId/kardex", async (c) => {
    const { id, variantId } = c.req.param()
    return c.json(await kardex(deps.appDb, c.get("person"), id, variantId))
  })
  app.post("/api/stores/:id/variants/:variantId/movements", async (c) => {
    const input = await bodyOf(c, variantMovementInput)
    const { id, variantId } = c.req.param()
    const movement = await addVariantMovement(deps.appDb, c.get("person"), id, variantId, input)
    return c.json({ movement }, 201)
  })
  // El formulario rápido del kardex: una compra, un ajuste por conteo o una corrección de costo.
  app.post("/api/stores/:id/products/:productId/movements", async (c) => {
    const input = await bodyOf(c, movementInput)
    const { id, productId } = c.req.param()
    return c.json(await addMovements(deps.appDb, c.get("person"), id, productId, input), 201)
  })
  // Catálogo › Inventario: los movimientos de la tienda y lo que vale lo que hay, y su CSV.
  app.get("/api/stores/:id/movements", async (c) => {
    const query = movementsQuery.safeParse(c.req.query())
    if (!query.success)
      throw new StoreError(400, "VALIDATION_ERROR", "Revisa los filtros de los movimientos")
    return c.json(await storeMovements(deps.appDb, c.get("person"), c.req.param("id"), query.data))
  })
  app.get("/api/stores/:id/movements.csv", async (c) => {
    const query = movementsQuery.safeParse(c.req.query())
    if (!query.success)
      throw new StoreError(400, "VALIDATION_ERROR", "Revisa los filtros de los movimientos")
    const csv = await movementsCsv(deps.appDb, c.get("person"), c.req.param("id"), query.data)
    return c.body(csv, 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="movimientos.csv"',
    })
  })

  // Inicio (tablero 5): lo que le toca a cada rol, las cifras del día y los primeros pasos de una
  // tienda nueva (tablero 16), que se saltan con «No lo necesito».
  app.get("/api/stores/:id/home", async (c) =>
    c.json(await storeHome(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/onboarding/skip", async (c) => {
    const input = await bodyOf(c, skipInput)
    return c.json(await skipStep(deps.appDb, c.get("person"), c.req.param("id"), input))
  })

  // Los pedidos (B4): armar, cobrar y entregar.
  // La lista, con su etapa y los filtros Día, Canal, Origen, Repartidor y Cobro, contados aquí.
  app.get("/api/stores/:id/orders", async (c) => {
    const parsed = orderListQuery.safeParse(
      Object.fromEntries(Object.entries(orderListParams(c)).filter(([, value]) => value !== "")),
    )
    if (!parsed.success) throw new StoreError(400, "VALIDATION_ERROR", "Ese filtro no existe")
    return c.json(await listOrders(deps.appDb, c.get("person"), c.req.param("id"), parsed.data))
  })
  app.get("/api/stores/:id/orders/sellable", async (c) =>
    c.json(await sellable(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/orders/quote", async (c) => {
    const input = await bodyOf(c, quoteInput)
    return c.json(await quoteOrder(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.post("/api/stores/:id/orders", async (c) => {
    const input = await bodyOf(c, teamOrderInput)
    const order = await createOrder(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.json({ order }, 201)
  })
  app.get("/api/stores/:id/orders/:orderId", async (c) => {
    const { id, orderId } = c.req.param()
    return c.json({
      order: await orderDetail(deps.appDb, c.get("person"), id, orderId, link.secretsKey),
    })
  })
  app.post("/api/stores/:id/orders/:orderId/link", async (c) => {
    const { id, orderId } = c.req.param()
    return c.json(
      await createPaymentLink(
        deps.appDb,
        c.get("person"),
        id,
        orderId,
        link,
        c.req.query("rotate") === "1",
      ),
    )
  })
  app.post("/api/stores/:id/orders/:orderId/receipt", async (c) => {
    const { id, orderId } = c.req.param()
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "El comprobante no se pudo leer")
    }
    // La pantalla la manda como «proof»; «captura» es el nombre de antes.
    const file = form.get("proof") ?? form.get("captura")
    const input = receiptInput.parse({
      amountCents: Number(form.get("amountCents")),
      operation: String(form.get("operation") ?? ""),
      methodId: String(form.get("methodId") ?? ""),
    })
    const photo =
      file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null
    const order = await addReceipt(
      deps.appDb,
      deps.attachments,
      c.get("person"),
      id,
      orderId,
      input,
      photo,
    )
    return c.json({ order })
  })
  app.post("/api/stores/:id/orders/:orderId/payments/:paymentId/review", async (c) => {
    const input = await bodyOf(c, reviewInput)
    const { id, orderId, paymentId } = c.req.param()
    const order = await reviewPayment(deps.appDb, c.get("person"), id, orderId, paymentId, input)
    // Si quedó algo por cobrar, Sofi se lo cobra ya (su link o el mismo medio), fuera de la
    // transacción de la persona: una vez por confirmación. Si falla, la vuelta lo intenta.
    const asked = order.events.some(
      (e) =>
        e.action === "payment_confirmed" &&
        e.detail.paymentId === paymentId &&
        e.detail.collectRest,
    )
    if (!asked) return c.json({ order })
    try {
      await collectPendingRests(deps.ownerDb, link, new Date(), { storeId: id, orderId })
    } catch (error) {
      console.error("gestoria-api: Sofi no pudo cobrar lo que falta ahora", error)
    }
    return c.json({
      order: await orderDetail(deps.appDb, c.get("person"), id, orderId, link.secretsKey),
    })
  })
  app.post("/api/stores/:id/orders/:orderId/payments/:paymentId/undo", async (c) => {
    const input = await bodyOf(c, undoInput)
    const { id, orderId, paymentId } = c.req.param()
    return c.json({
      order: await undoPayment(deps.appDb, c.get("person"), id, orderId, paymentId, input),
    })
  })
  app.post("/api/stores/:id/orders/:orderId/payments/:paymentId/correct", async (c) => {
    const input = await bodyOf(c, correctInput)
    const { id, orderId, paymentId } = c.req.param()
    return c.json({
      order: await correctPayment(deps.appDb, c.get("person"), id, orderId, paymentId, input),
    })
  })
  app.get("/api/stores/:id/orders/:orderId/payments/:paymentId/image", async (c) => {
    const { id, orderId, paymentId } = c.req.param()
    const photo = await receiptPhoto(
      deps.appDb,
      deps.attachments,
      c.get("person"),
      id,
      orderId,
      paymentId,
    )
    return c.body(new Uint8Array(photo.content), 200, {
      "content-type": photo.contentType,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=86400, immutable",
    })
  })
  // «Que Sofi le avise» (decisión 31): el texto del aviso antes de confirmar, sin guardar nada.
  app.post("/api/stores/:id/orders/:orderId/notice-preview", async (c) => {
    const input = await bodyOf(c, noticePreviewInput)
    const { id, orderId } = c.req.param()
    return c.json(await noticePreview(deps.appDb, c.get("person"), id, orderId, input))
  })
  // «Se lo di a…» (empacar) y su «Deshacer»: lo que pasa un pedido de «Preparando» a «Por salir».
  app.post("/api/stores/:id/orders/:orderId/packed", async (c) => {
    const { id, orderId } = c.req.param()
    return c.json({ order: await packOrder(deps.appDb, c.get("person"), id, orderId) })
  })
  app.post("/api/stores/:id/orders/:orderId/packed/undo", async (c) => {
    const { id, orderId } = c.req.param()
    return c.json({ order: await unpackOrder(deps.appDb, c.get("person"), id, orderId) })
  })
  app.post("/api/stores/:id/orders/:orderId/shipped", async (c) => {
    const input = await bodyOf(c, shipInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await markShipped(deps.appDb, c.get("person"), id, orderId, input) })
  })
  // «Entregado», con lo cobrado en la puerta y, si se quiere, la foto del voucher del POS (entonces
  // llega como formulario: `datos` con lo cobrado y `voucher` con la foto).
  app.post("/api/stores/:id/orders/:orderId/delivered", async (c) => {
    const { id, orderId } = c.req.param()
    let input: z.infer<typeof deliverInput>
    let voucher: { photo: Uint8Array; type: PhotoType } | null = null
    if ((c.req.header("content-type") ?? "").startsWith("multipart/form-data")) {
      let form: FormData
      try {
        form = await c.req.formData()
      } catch {
        throw new StoreError(400, "VALIDATION_ERROR", "Lo cobrado no se pudo leer")
      }
      try {
        input = deliverInput.parse(JSON.parse(String(form.get("datos") ?? "{}")))
      } catch (error) {
        if (error instanceof ZodError) throw error
        throw new StoreError(400, "VALIDATION_ERROR", "Lo cobrado no se pudo leer")
      }
      const file = form.get("voucher")
      if (file instanceof File && file.size > 0) {
        const photo = new Uint8Array(await file.arrayBuffer())
        if (photo.length > MAX_PHOTO_BYTES)
          throw new StoreError(400, "PHOTO_TOO_LARGE", "La foto pesa demasiado. Prueba con otra.")
        const type = imageType(photo)
        if (!type) throw new StoreError(400, "PHOTO_TYPE", "Sube la foto en JPG, PNG o WebP")
        voucher = { photo, type }
      }
    } else input = await bodyOf(c, deliverInput)
    return c.json({
      order: await markDelivered(
        deps.appDb,
        c.get("person"),
        id,
        orderId,
        input,
        voucher,
        deps.attachments,
      ),
    })
  })
  // Corregir sin anular (ADR 0226): cambiar, no se entregó y pasar a otro día.
  app.post("/api/stores/:id/orders/:orderId/change/quote", async (c) => {
    const input = await bodyOf(c, changeInput)
    const { id, orderId } = c.req.param()
    return c.json(await previewChange(deps.appDb, c.get("person"), id, orderId, input))
  })
  app.post("/api/stores/:id/orders/:orderId/change", async (c) => {
    const input = await bodyOf(c, changeInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await changeOrder(deps.appDb, c.get("person"), id, orderId, input) })
  })
  app.post("/api/stores/:id/orders/:orderId/not-delivered", async (c) => {
    const input = await bodyOf(c, missedInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await markMissed(deps.appDb, c.get("person"), id, orderId, input) })
  })
  // «Perdonar el cargo» del viaje que no se entregó (dinero), con su motivo escrito.
  app.post("/api/stores/:id/orders/:orderId/charges/:chargeId/waive", async (c) => {
    const input = await bodyOf(c, waiveInput)
    const { id, orderId, chargeId } = c.req.param()
    return c.json({
      order: await waiveCharge(deps.appDb, c.get("person"), id, orderId, chargeId, input),
    })
  })
  // Con cuánto paga en efectivo al recibir (el vuelto), si lo dice después de armar el pedido.
  app.post("/api/stores/:id/orders/:orderId/pays-with", async (c) => {
    const input = await bodyOf(c, paysWithInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await setPaysWith(deps.appDb, c.get("person"), id, orderId, input) })
  })
  app.post("/api/stores/:id/orders/:orderId/reschedule", async (c) => {
    const input = await bodyOf(c, rescheduleInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await reschedule(deps.appDb, c.get("person"), id, orderId, input) })
  })
  // Cambios y devoluciones con la política de la tienda (lienzo de Pedidos, tableros 10 y 11): el
  // caso, enlazado al entregado, con cada paso y su permiso (`return-cases.ts`).
  app.post("/api/stores/:id/orders/:orderId/returns", async (c) => {
    const input = await bodyOf(c, caseInput)
    const { id, orderId } = c.req.param()
    return c.json({ case: await requestCase(deps.appDb, c.get("person"), id, orderId, input) }, 201)
  })
  app.post("/api/stores/:id/orders/:orderId/returns/preview", async (c) => {
    const input = await bodyOf(c, caseInput)
    const { id, orderId } = c.req.param()
    return c.json({ preview: await previewCase(deps.appDb, c.get("person"), id, orderId, input) })
  })
  app.post("/api/stores/:id/returns/:caseId/notice-preview", async (c) => {
    const input = await bodyOf(c, caseNoticeInput)
    const { id, caseId } = c.req.param()
    return c.json(await caseNotice(deps.appDb, c.get("person"), id, caseId, input))
  })
  // Los reclamos que Sofi pasa como un tema: se ven y los cierra una persona (`topics.ts`).
  app.get("/api/stores/:id/topics/:topicId", async (c) => {
    const { id, topicId } = c.req.param()
    return c.json({ topic: await topicDetail(deps.appDb, c.get("person"), id, topicId) })
  })
  app.post("/api/stores/:id/topics/:topicId/close", async (c) => {
    const input = await bodyOf(c, topicCloseInput)
    const { id, topicId } = c.req.param()
    return c.json({ topic: await closeTopic(deps.appDb, c.get("person"), id, topicId, input) })
  })
  app.get("/api/stores/:id/returns/:caseId", async (c) => {
    const { id, caseId } = c.req.param()
    return c.json({ case: await caseDetail(deps.appDb, c.get("person"), id, caseId) })
  })
  app.post("/api/stores/:id/returns/:caseId/approve", async (c) => {
    const input = await bodyOf(c, caseApproveInput)
    const { id, caseId } = c.req.param()
    return c.json({ case: await approveCase(deps.appDb, c.get("person"), id, caseId, input) })
  })
  app.post("/api/stores/:id/returns/:caseId/decide", async (c) => {
    const input = await bodyOf(c, caseDecideInput.extend(caseApproveInput.shape))
    const { id, caseId } = c.req.param()
    return c.json({ case: await decideCase(deps.appDb, c.get("person"), id, caseId, input) })
  })
  app.post("/api/stores/:id/returns/:caseId/received", async (c) => {
    const input = await bodyOf(c, caseReceiveInput)
    const { id, caseId } = c.req.param()
    return c.json({ case: await receiveCase(deps.appDb, c.get("person"), id, caseId, input) })
  })
  app.post("/api/stores/:id/returns/:caseId/review", async (c) => {
    const input = await bodyOf(c, caseReviewInput)
    const { id, caseId } = c.req.param()
    return c.json({ case: await reviewCase(deps.appDb, c.get("person"), id, caseId, input) })
  })
  // El dinero (decisiones 20 y 21): «Ya lo devolví» o «Aprobar la devolución» por la pasarela.
  app.post("/api/stores/:id/returns/:caseId/refund", async (c) => {
    const input = await bodyOf(c, caseRefundInput)
    const { id, caseId } = c.req.param()
    return c.json({ case: await refundCase(deps.appDb, c.get("person"), id, caseId, input, link) })
  })
  // La foto de la falla (la manda la clienta) o la del recojo: el contenido tal cual, mirado por
  // sus primeros bytes como las capturas.
  app.post("/api/stores/:id/returns/:caseId/photos", async (c) => {
    const { id, caseId } = c.req.param()
    const kind = c.req.query("type") === "pickup" ? "pickup" : "fault"
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    const type = imageType(bytes)
    if (!type)
      throw new StoreError(400, "VALIDATION_ERROR", "La foto tiene que ser JPEG, PNG o WebP")
    return c.json({
      case: await addCasePhoto(
        deps.appDb,
        c.get("person"),
        id,
        caseId,
        kind,
        { bytes, type },
        deps.attachments,
      ),
    })
  })
  app.get("/api/stores/:id/returns/:caseId/photos/:photoId", async (c) => {
    const { id, caseId, photoId } = c.req.param()
    const image = await casePhoto(
      deps.appDb,
      c.get("person"),
      id,
      caseId,
      photoId,
      deps.attachments,
    )
    return c.body(new Uint8Array(image.photo), 200, {
      "content-type": image.type,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=86400",
    })
  })
  // La política de pago al recibir (Configuración › Cobros, tablero 12): sus zonas, quién paga el
  // viaje, lo que dice Sofi con ella mientras se edita, y guardarla.
  app.get("/api/stores/:id/on-delivery-policy", async (c) =>
    c.json(await onDeliveryScreen(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/on-delivery-policy/preview", async (c) => {
    const input = await bodyOf(c, onDeliveryInput)
    return c.json(await previewOnDelivery(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.put("/api/stores/:id/on-delivery-policy", async (c) => {
    const input = await bodyOf(c, onDeliveryInput)
    return c.json(await saveOnDelivery(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // La política de cambios y devoluciones (Configuración › Vender): la que le proponemos, lo que leerá
  // la clienta mientras se edita, guardarla (una parte o «Usar esta política») y sus reglas.
  // El texto de las páginas de la tienda (tablero 08): se vuelve a escribir solo, después de
  // responder, cuando la política cambió y el texto es de la IA.
  const withPages = <T extends { pages: object }>(storeId: string, screen: T) => {
    refreshPagesLater(deps.ownerDb, pagesModel, storeId)
    return { ...screen, pages: { ...screen.pages, ai: pagesModel !== null } }
  }
  app.get("/api/stores/:id/return-policy", async (c) => {
    const id = c.req.param("id")
    return c.json(withPages(id, await returnPolicyScreen(deps.appDb, c.get("person"), id)))
  })
  // «Escribir de nuevo»: la IA vuelve a escribir las dos páginas, aunque la persona las haya corregido.
  app.post("/api/stores/:id/return-policy/pages/write", async (c) => {
    const id = c.req.param("id")
    const person = c.get("person")
    await returnPolicyScreen(deps.appDb, person, id)
    if (!pagesModel)
      return c.json(
        errorBody(c, "AI_UNAVAILABLE", "La IA no está disponible ahora. Intenta más tarde."),
        503,
      )
    const { written } = await refreshPages(deps.ownerDb, pagesModel, id, { force: true })
    if (!written)
      return c.json(
        errorBody(c, "AI_FAILED", "La IA no pudo escribirlo ahora. Intenta de nuevo."),
        502,
      )
    return c.json(withPages(id, await returnPolicyScreen(deps.appDb, person, id)))
  })
  // «Editar el texto»: lo que corrige la persona queda tal cual; no se vuelve a escribir solo.
  app.put("/api/stores/:id/return-policy/pages", async (c) => {
    const input = await bodyOf(c, pageTextInput)
    const id = c.req.param("id")
    return c.json(withPages(id, await savePageText(deps.appDb, c.get("person"), id, input)))
  })
  app.post("/api/stores/:id/return-policy/preview", async (c) => {
    const input = await bodyOf(c, policyInput)
    return c.json(await previewReturnPolicy(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.put("/api/stores/:id/return-policy", async (c) => {
    const input = await bodyOf(c, policySaveInput)
    const id = c.req.param("id")
    return c.json(withPages(id, await saveReturnPolicy(deps.appDb, c.get("person"), id, input)))
  })
  app.put("/api/stores/:id/return-policy/rules", async (c) => {
    const input = await bodyOf(c, rulesInput)
    const id = c.req.param("id")
    return c.json(withPages(id, await saveReturnRules(deps.appDb, c.get("person"), id, input)))
  })
  // «Anotar la devolución»: el dinero que la tienda devolvió de lo que sobra, con su medio.
  app.post("/api/stores/:id/orders/:orderId/return", async (c) => {
    const input = await bodyOf(c, refundInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await recordRefund(deps.appDb, c.get("person"), id, orderId, input) })
  })
  // Despachos (entrega 3): quién lo lleva, la agencia y «Avisar» (enviado por usted).
  app.post("/api/stores/:id/orders/:orderId/courier", async (c) => {
    const input = await bodyOf(c, courierInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await assignCourier(deps.appDb, c.get("person"), id, orderId, input) })
  })
  app.post("/api/stores/:id/orders/:orderId/shipping", async (c) => {
    const input = await bodyOf(c, shippingInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await setShipping(deps.appDb, c.get("person"), id, orderId, input) })
  })
  app.post("/api/stores/:id/orders/:orderId/notified", async (c) => {
    const input = await bodyOf(c, sentByYouInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await noteSentByYou(deps.appDb, c.get("person"), id, orderId, input) })
  })
  // La factura de la clienta (lienzo de pasarelas, tablero 14): anotarla o volver a boleta, emitirla
  // (con su PDF o sin él) y ver el PDF. Quien atiende el pedido.
  app.put("/api/stores/:id/orders/:orderId/invoice", async (c) => {
    const input = await bodyOf(c, invoiceInput)
    const { id, orderId } = c.req.param()
    return c.json({
      order: await saveInvoice(deps.appDb, c.get("person"), id, orderId, input, () =>
        assertTaxSnapshotMutable(deps.ownerDb, id, orderId),
      ),
    })
  })
  app.delete("/api/stores/:id/orders/:orderId/invoice", async (c) => {
    const { id, orderId } = c.req.param()
    return c.json({
      order: await saveInvoice(deps.appDb, c.get("person"), id, orderId, null, () =>
        assertTaxSnapshotMutable(deps.ownerDb, id, orderId),
      ),
    })
  })
  app.post("/api/stores/:id/orders/:orderId/invoice/issue", async (c) => {
    const { id, orderId } = c.req.param()
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "La factura no se pudo leer")
    }
    const file = form.get("pdf")
    const pdf =
      file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null
    const notify = String(form.get("notify") ?? "true") !== "false"
    const order = await issueInvoice(
      deps.appDb,
      deps.attachments,
      c.get("person"),
      id,
      orderId,
      pdf,
      {
        notify,
        linkKey: link.secretsKey,
        beforeIssue: async () => {
          const documents = await taxDocumentsOf(deps.ownerDb, id, orderId)
          if (
            documents.some(
              (document) =>
                document.live && document.state !== "rejected" && document.state !== "voided",
            )
          )
            throw new StoreError(
              409,
              "TAX_IN_PROGRESS",
              "Este pedido ya tiene un comprobante electrónico en trámite o emitido.",
            )
        },
      },
    )
    return c.json({ order })
  })
  app.get("/api/stores/:id/orders/:orderId/invoice/pdf", async (c) => {
    const { id, orderId } = c.req.param()
    const bytes = await invoicePdf(deps.appDb, deps.attachments, c.get("person"), id, orderId)
    return c.body(new Uint8Array(bytes), 200, {
      "content-type": "application/pdf",
      "content-disposition": "inline",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=3600",
    })
  })

  // «Anular» con lo pagado: lo que se queda la tienda, lo que se devuelve y el aviso, sin guardar.
  app.post("/api/stores/:id/orders/:orderId/cancel/preview", async (c) => {
    const input = await bodyOf(c, cancelPreviewInput)
    const { id, orderId } = c.req.param()
    return c.json(await cancelPreview(deps.appDb, c.get("person"), id, orderId, input))
  })
  app.post("/api/stores/:id/orders/:orderId/cancel", async (c) => {
    const input = await bodyOf(c, cancelInput)
    const { id, orderId } = c.req.param()
    return c.json({ order: await cancelOrder(deps.appDb, c.get("person"), id, orderId, input) })
  })

  // Despachos (lienzo de Despachos): el día o su semana con sus filtros, contados aquí; lo que
  // dice «Pasar a…» antes de confirmar; «Kevin no viene hoy» y lo que el menú cuenta.
  // Lo vacío no cuenta.
  const boardParams = (c: Context) =>
    Object.fromEntries(Object.entries(c.req.query()).filter(([, value]) => value !== ""))
  app.get("/api/stores/:id/dispatch/couriers-live", async (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(await liveCouriers(deps.appDb, c.get("person"), c.req.param("id")))
  })
  app.get("/api/stores/:id/dispatch", async (c) => {
    const parsed = boardQuery.safeParse(boardParams(c))
    if (!parsed.success) throw new StoreError(400, "VALIDATION_ERROR", "Ese filtro no existe")
    return c.json(await dispatchBoard(deps.appDb, c.get("person"), c.req.param("id"), parsed.data))
  })
  app.get("/api/stores/:id/dispatch/availability", async (c) => {
    const parsed = placeQuery.safeParse(boardParams(c))
    if (!parsed.success) throw new StoreError(400, "VALIDATION_ERROR", "Elige un día")
    return c.json(await dispatchPlace(deps.appDb, c.get("person"), c.req.param("id"), parsed.data))
  })
  app.get("/api/stores/:id/dispatch/absence/:courierId", async (c) => {
    const { id, courierId } = c.req.param()
    return c.json(await absencePlan(deps.appDb, c.get("person"), id, courierId))
  })
  app.post("/api/stores/:id/dispatch/absence", async (c) => {
    const input = await bodyOf(c, absenceInput)
    return c.json(await markAbsent(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.delete("/api/stores/:id/dispatch/absence/:courierId", async (c) => {
    const { id, courierId } = c.req.param()
    return c.json(await cancelAbsence(deps.appDb, c.get("person"), id, courierId))
  })
  app.get("/api/stores/:id/dispatch/summary", async (c) =>
    c.json(await dispatchCount(deps.appDb, c.get("person"), c.req.param("id"))),
  )

  // Las clientas (entrega 4): la lista, la ficha, «¿Es la misma clienta?», unir y separar.
  // Con los filtros de «Lo que Argos calcula» (`?segment=…&measure=…`), que se guardan en un grupo
  // con las mismas claves; las de antes (`grupo`, `medida`…) y «buscar» (como «q») siguen valiendo.
  app.get("/api/stores/:id/customers", async (c) => {
    const filters = listFilters.parse({
      ...Object.fromEntries(
        Object.entries(CUSTOMER_QUERY).map(([name, before]) => {
          const kind = CUSTOMER_VALUES[name as keyof typeof CUSTOMER_QUERY]
          return [name, kind ? namedValueOf(c, kind, before) : queryOf(c, name, before)]
        }),
      ),
      q: queryOf(c, "q", "buscar"),
    })
    return c.json(await listCustomers(deps.appDb, c.get("person"), c.req.param("id"), filters))
  })
  // Los grupos guardados («Tus grupos»): sus filtros, nunca las clientas. Antes de `:customerId`.
  app.get("/api/stores/:id/customers/groups", async (c) =>
    c.json(await listGroups(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/customers/groups", async (c) => {
    const input = await bodyOf(c, groupInput)
    return c.json(await createGroup(deps.appDb, c.get("person"), c.req.param("id"), input), 201)
  })
  app.delete("/api/stores/:id/customers/groups/:groupId", async (c) => {
    const { id, groupId } = c.req.param()
    await removeGroup(deps.appDb, c.get("person"), id, groupId)
    return c.body(null, 204)
  })
  // «?customer=…»: solo las de esa ficha (desde su aviso).
  app.get("/api/stores/:id/customers/similar", async (c) =>
    c.json(
      await similarCustomers(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        queryOf(c, "customer", "de"),
      ),
    ),
  )
  app.post("/api/stores/:id/customers/merge", async (c) => {
    const input = await bodyOf(c, pairInput)
    return c.json(await mergeCustomers(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.post("/api/stores/:id/customers/distinct", async (c) => {
    const input = await bodyOf(c, pairInput)
    await markDistinct(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.body(null, 204)
  })
  app.get("/api/stores/:id/customers/:customerId", async (c) => {
    const { id, customerId } = c.req.param()
    return c.json({ customer: await customerDetail(deps.appDb, c.get("person"), id, customerId) })
  })
  app.patch("/api/stores/:id/customers/:customerId", async (c) => {
    const patch = await bodyOf(c, customerPatch)
    const { id, customerId } = c.req.param()
    return c.json(await updateCustomer(deps.appDb, c.get("person"), id, customerId, patch))
  })
  app.post("/api/stores/:id/customers/:customerId/split", async (c) => {
    const { id, customerId } = c.req.param()
    return c.json(await separateCustomer(deps.appDb, c.get("person"), id, customerId))
  })
  // «Corregir» un dato de «Lo que Argos sabe de ella»: queda «Lo puso la tienda».
  app.post("/api/stores/:id/customers/:customerId/details", async (c) => {
    const input = await bodyOf(c, factInput)
    const { id, customerId } = c.req.param()
    return c.json(await correctFact(deps.appDb, c.get("person"), id, customerId, input))
  })

  // La pasarela de la tienda (Cobros, tablero 6): se conecta entrando a la cuenta de Mercado Pago
  // o con las claves de la tienda (su Access Token).
  app.get("/api/stores/:id/payment-link", async (c) =>
    c.json(await paymentLinkStatus(deps.appDb, c.get("person"), c.req.param("id"), link)),
  )
  app.post("/api/stores/:id/payment-link/connect", async (c) => {
    const input = await bodyOf(c, connectInput)
    return c.json(await startConnect(deps.appDb, c.get("person"), c.req.param("id"), input, link))
  })
  // La vuelta de Mercado Pago, con la persona: el intento dice de qué tienda es.
  app.post("/api/payment-link/callback", async (c) => {
    const input = await bodyOf(c, finishInput)
    return c.json(await finishConnect(deps.appDb, c.get("person"), input, link))
  })
  // «Probar» las claves: si sirven y de qué cuenta son, sin guardar nada.
  app.post("/api/stores/:id/payment-link/keys/test", async (c) => {
    const input = await bodyOf(c, keysInput)
    return c.json(await tryKeys(deps.appDb, c.get("person"), c.req.param("id"), input, link))
  })
  app.post("/api/stores/:id/payment-link/keys", async (c) => {
    const input = await bodyOf(c, keysInput)
    return c.json(
      await connectWithKeys(deps.appDb, c.get("person"), c.req.param("id"), input, link),
    )
  })
  app.post("/api/stores/:id/payment-link/test", async (c) =>
    c.json({ trial: await createTrialLink(deps.appDb, c.get("person"), c.req.param("id"), link) }),
  )
  app.delete("/api/stores/:id/payment-link", async (c) => {
    await disconnectPaymentLink(deps.appDb, c.get("person"), c.req.param("id"))
    return c.body(null, 204)
  })

  // Las pasarelas de la tienda (lienzo de pasarelas, tableros 03 y 07): cuál cobra el link y
  // «Usar esta», una a la vez.
  app.get("/api/stores/:id/payment-gateways", async (c) =>
    c.json(await paymentGateways(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.put("/api/stores/:id/payment-gateways/in-use", async (c) => {
    const input = await bodyOf(c, useGatewayInput)
    return c.json(await useGateway(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // «Revisé el pago con tarjeta» (dinero): lo que vio quien confirma pagos de un cobro en duda.
  app.post("/api/stores/:id/orders/:orderId/payment-attempts/:attemptId/settle", async (c) => {
    const input = await bodyOf(c, settleInput)
    const { id, orderId, attemptId } = c.req.param()
    return c.json(
      await settleCulqiAttempt(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        id,
        orderId,
        attemptId,
        input,
      ),
    )
  })
  // Culqi (tablero 05): sus dos llaves, revisadas al guardar, y el pago de prueba en su ventana.
  app.get("/api/stores/:id/payment-gateways/culqi", async (c) =>
    c.json(await culqiStatus(deps.appDb, c.get("person"), c.req.param("id"), link)),
  )
  app.post("/api/stores/:id/payment-gateways/culqi/keys/test", async (c) => {
    const input = await bodyOf(c, culqiKeysInput)
    return c.json(await tryCulqiKeys(deps.appDb, c.get("person"), c.req.param("id"), input, link))
  })
  app.post("/api/stores/:id/payment-gateways/culqi/keys", async (c) => {
    const input = await bodyOf(c, culqiKeysInput)
    return c.json(await connectCulqi(deps.appDb, c.get("person"), c.req.param("id"), input, link))
  })
  app.post("/api/stores/:id/payment-gateways/culqi/trial", async (c) =>
    c.json(await startCulqiTrial(deps.appDb, c.get("person"), c.req.param("id"), link)),
  )
  app.post("/api/stores/:id/payment-gateways/culqi/trial/:trialId/charge", async (c) => {
    const input = await bodyOf(c, culqiChargeInput)
    const { id, trialId } = c.req.param()
    return c.json(
      await chargeCulqiTrial(deps.appDb, deps.ownerDb, c.get("person"), id, trialId, input, link),
    )
  })
  // Izipay (tablero 04): sus cuatro datos revisados al guardar, cada forma de pago con su interruptor y
  // el pago de prueba en su ventana.
  app.get("/api/stores/:id/payment-gateways/izipay", async (c) =>
    c.json(await izipayStatus(deps.appDb, c.get("person"), c.req.param("id"), link)),
  )
  app.post("/api/stores/:id/payment-gateways/izipay/keys", async (c) => {
    const input = await bodyOf(c, izipayKeysInput)
    return c.json(await connectIzipay(deps.appDb, c.get("person"), c.req.param("id"), input, link))
  })
  app.put("/api/stores/:id/payment-gateways/izipay/methods", async (c) => {
    const input = await bodyOf(c, culqiMethodsInput)
    return c.json(
      await setGatewayMethods(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        "izipay",
        input,
      ),
    )
  })
  app.post("/api/stores/:id/payment-gateways/izipay/trial", async (c) =>
    c.json(
      await startIzipayTrial(deps.appDb, deps.ownerDb, c.get("person"), c.req.param("id"), link),
    ),
  )
  app.post("/api/stores/:id/payment-gateways/izipay/trial/:trialId/confirm", async (c) => {
    const { id, trialId } = c.req.param()
    return c.json(
      await confirmIzipayTrial(deps.appDb, deps.ownerDb, c.get("person"), id, trialId, link),
    )
  })
  app.delete("/api/stores/:id/payment-gateways/izipay", async (c) =>
    c.json(await disconnectPaymentLink(deps.appDb, c.get("person"), c.req.param("id"), "izipay")),
  )
  // Niubiz: sus tres datos revisados al guardar. Sus formas de pago no llevan interruptor (las
  // enciende Niubiz en el contrato): la pantalla dice cuáles cobra gestorIA sola y por qué.
  app.get("/api/stores/:id/payment-gateways/niubiz", async (c) =>
    c.json(await niubizStatus(deps.appDb, c.get("person"), c.req.param("id"), link)),
  )
  app.post("/api/stores/:id/payment-gateways/niubiz/keys", async (c) => {
    const input = await bodyOf(c, niubizKeysInput)
    return c.json(await connectNiubiz(deps.appDb, c.get("person"), c.req.param("id"), input, link))
  })
  app.post("/api/stores/:id/payment-gateways/niubiz/trial", async (c) =>
    c.json(
      await startNiubizTrial(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        clientIp(c.req.raw.headers),
        link,
      ),
    ),
  )
  app.post("/api/stores/:id/payment-gateways/niubiz/trial/:trialId/confirm", async (c) => {
    const input = await bodyOf(c, niubizTrialInput)
    const { id, trialId } = c.req.param()
    return c.json(
      await confirmNiubizTrial(deps.appDb, deps.ownerDb, c.get("person"), id, trialId, input, link),
    )
  })
  app.delete("/api/stores/:id/payment-gateways/niubiz", async (c) =>
    c.json(await disconnectPaymentLink(deps.appDb, c.get("person"), c.req.param("id"), "niubiz")),
  )
  // Cada forma de pago de Culqi con su interruptor: la ventana muestra solo las encendidas.
  app.put("/api/stores/:id/payment-gateways/culqi/methods", async (c) => {
    const input = await bodyOf(c, culqiMethodsInput)
    return c.json(
      await setCulqiMethods(deps.appDb, deps.ownerDb, c.get("person"), c.req.param("id"), input),
    )
  })
  app.delete("/api/stores/:id/payment-gateways/culqi", async (c) =>
    c.json(await disconnectPaymentLink(deps.appDb, c.get("person"), c.req.param("id"), "culqi")),
  )

  // El WhatsApp de la tienda (Integraciones): se conecta con sus datos de Meta; la clave no vuelve.
  app.get("/api/stores/:id/whatsapp", async (c) =>
    c.json(
      await whatsappStatus(deps.appDb, c.get("person"), c.req.param("id"), whatsapp, deps.ownerDb),
    ),
  )
  // «Conectar con Facebook»: lo que devolvió la ventana de Meta (lienzo «WhatsApp: lo que nos falta»).
  app.post("/api/stores/:id/whatsapp/signup", async (c) => {
    const input = await bodyOf(c, whatsappSignupInput)
    c.header("Cache-Control", "no-store")
    return c.json(
      await connectWhatsAppWithFacebook(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        input,
        whatsapp,
      ),
    )
  })
  app.get("/api/stores/:id/whatsapp/profile", async (c) =>
    c.json(await whatsappProfile(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.put("/api/stores/:id/whatsapp/profile", async (c) => {
    const input = await bodyOf(c, profileInput)
    return c.json(
      await updateWhatsappProfile(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        input,
        whatsapp,
      ),
    )
  })
  app.get("/api/stores/:id/whatsapp/notices", async (c) =>
    c.json(
      await whatsappNotices(deps.appDb, deps.ownerDb, c.get("person"), c.req.param("id"), whatsapp),
    ),
  )
  app.put("/api/stores/:id/whatsapp/notices", async (c) => {
    const input = await bodyOf(c, noticeInput)
    return c.json(
      await updateWhatsappNotice(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        input,
        whatsapp,
      ),
    )
  })
  app.post("/api/stores/:id/whatsapp/setup", async (c) =>
    c.json(
      await retryWhatsappSetup(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        whatsapp,
      ),
    ),
  )
  app.get("/api/stores/:id/social-channels", async (c) =>
    c.json(
      await socialStatus(deps.appDb, deps.ownerDb, c.get("person"), c.req.param("id"), whatsapp),
    ),
  )
  // «Conectar con Instagram» y «Conectar con Facebook» (Messenger): la ventana de Meta.
  app.post("/api/stores/:id/social-channels/:channel/login", async (c) => {
    const channel = socialChannel.safeParse(c.req.param("channel"))
    if (!channel.success) return c.body(null, 404)
    const input = await bodyOf(c, loginInput)
    return c.json(
      await startSocialLogin(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        channel.data,
        input,
        whatsapp,
      ),
    )
  })
  // Termina la conexión con la sesión de quien la empezó (la vuelta de Meta solo la guardó).
  app.post("/api/stores/:id/social-channels/:channel/login/finish", async (c) => {
    const channel = socialChannel.safeParse(c.req.param("channel"))
    if (!channel.success) return c.body(null, 404)
    const input = await bodyOf(c, loginFinishInput)
    c.header("Cache-Control", "no-store")
    return c.json(
      await finishSocialLogin(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        channel.data,
        input,
        whatsapp,
      ),
    )
  })
  // Las páginas que marcó en Facebook, para elegir una (10 minutos, un solo uso).
  app.get("/api/stores/:id/social-channels/messenger/selection/:selectionId", async (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(
      await pageSelection(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        c.req.param("selectionId"),
        whatsapp,
      ),
    )
  })
  app.post("/api/stores/:id/social-channels/messenger/selection/:selectionId", async (c) => {
    const input = await bodyOf(c, choiceInput)
    return c.json(
      await choosePage(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        c.req.param("selectionId"),
        input,
        whatsapp,
      ),
    )
  })
  app.post("/api/stores/:id/social-channels/:channel", async (c) => {
    const channel = socialChannel.safeParse(c.req.param("channel"))
    if (!channel.success) return c.body(null, 404)
    return c.json(
      await connectSocial(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        channel.data,
        await bodyOf(c, socialInput),
        whatsapp,
      ),
    )
  })
  app.delete("/api/stores/:id/social-channels/:channel", async (c) => {
    const channel = socialChannel.safeParse(c.req.param("channel"))
    if (!channel.success) return c.body(null, 404)
    await disconnectSocial(deps.appDb, c.get("person"), c.req.param("id"), channel.data)
    return c.body(null, 204)
  })
  app.get("/api/stores/:id/meta-app", async (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(await pilotStatus(deps.appDb, c.get("person"), c.req.param("id"), whatsapp))
  })
  app.delete("/api/stores/:id/meta-app", async (c) => {
    await removePilot(deps.appDb, c.get("person"), c.req.param("id"))
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/meta-app", async (c) => {
    const input = await bodyOf(c, pilotInput)
    c.header("Cache-Control", "no-store")
    return c.json(
      await preparePilot(deps.appDb, c.get("person"), c.req.param("id"), input, whatsapp),
    )
  })
  app.post("/api/stores/:id/whatsapp", async (c) => {
    const input = await bodyOf(c, whatsappConnectInput)
    return c.json(
      await connectWhatsApp(
        deps.appDb,
        deps.ownerDb,
        c.get("person"),
        c.req.param("id"),
        input,
        whatsapp,
      ),
    )
  })
  app.delete("/api/stores/:id/whatsapp", async (c) => {
    await disconnectWhatsApp(deps.appDb, c.get("person"), c.req.param("id"))
    return c.body(null, 204)
  })

  // Sofi (B5): lo que pone el dueño y la conversación de prueba.
  app.get("/api/stores/:id/sofi", async (c) =>
    c.json(
      await agentSettings(deps.appDb, c.get("person"), c.req.param("id"), Boolean(sofi.model)),
    ),
  )
  app.patch("/api/stores/:id/sofi", async (c) => {
    const input = await bodyOf(c, agentSettingsInput)
    return c.json(await saveAgentSettings(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // Encender o pausar: aparte de las opciones, para que guardar una opción nunca la cambie.
  app.patch("/api/stores/:id/sofi/status", async (c) => {
    const input = await bodyOf(c, agentStateInput)
    return c.json(await setAgentEnabled(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // «Qué le encarga a Sofi después de una venta»: se ve y se cambia en Argos › Reglas.
  app.patch("/api/stores/:id/sofi/tasks", async (c) => {
    const input = await bodyOf(c, sofiTasksInput)
    return c.json(await saveSofiTasks(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  // «Lo que sabe»: todo lo de cara a la clienta que Sofi lee, por de dónde sale.
  app.get("/api/stores/:id/sofi/sources", async (c) =>
    c.json(await sofiSources(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  // «Lo que sabe» y «Lo que aprendió» (ADR 0234): de quien cambia la configuración.
  app.get("/api/stores/:id/sofi/knowledge", async (c) =>
    c.json(await knowledgeView(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/sofi/knowledge", async (c) => {
    const input = await bodyOf(c, answerInput)
    return c.json(await addAnswer(deps.appDb, c.get("person"), c.req.param("id"), input), 201)
  })
  app.patch("/api/stores/:id/sofi/knowledge/:answerId", async (c) => {
    const input = await bodyOf(c, answerInput)
    const { id, answerId } = c.req.param()
    return c.json(await changeAnswer(deps.appDb, c.get("person"), id, answerId, input))
  })
  app.delete("/api/stores/:id/sofi/knowledge/:answerId", async (c) => {
    const { id, answerId } = c.req.param()
    await removeAnswer(deps.appDb, c.get("person"), id, answerId)
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/sofi/learned/reply", async (c) => {
    const input = await bodyOf(c, gapAnswerInput)
    return c.json(await answerGap(deps.appDb, c.get("person"), c.req.param("id"), input), 201)
  })
  app.post("/api/stores/:id/sofi/learned/remove", async (c) => {
    const input = await bodyOf(c, gapDismissInput)
    await dismissGap(deps.appDb, c.get("person"), c.req.param("id"), input)
    return c.body(null, 204)
  })
  // «Lo que aprende gestorIA» (tablero 10): la horma que se propone al contar lo que vuelve.
  app.post("/api/stores/:id/sofi/learned/fit", async (c) => {
    const input = await bodyOf(c, fitInput)
    return c.json(
      await decideFit(deps.appDb, c.get("person"), c.req.param("id"), input, "approved"),
      201,
    )
  })
  app.post("/api/stores/:id/sofi/learned/fit/discard", async (c) => {
    const input = await bodyOf(c, fitInput)
    await decideFit(deps.appDb, c.get("person"), c.req.param("id"), input, "discarded")
    return c.body(null, 204)
  })
  app.delete("/api/stores/:id/sofi/knowledge/fit/:noteId", async (c) => {
    const { id, noteId } = c.req.param()
    await stopFit(deps.appDb, c.get("person"), id, noteId)
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/sofi/tests", async (c) =>
    c.json(await newTestConversation(deps.appDb, c.get("person"), c.req.param("id")), 201),
  )
  app.get("/api/stores/:id/inbox", async (c) =>
    c.json(await inbox(deps.appDb, c.get("person"), c.req.param("id"), c.req.query("q") ?? "")),
  )
  app.get("/api/stores/:id/inbox/:chatId/templates", async (c) => {
    const { id, chatId } = c.req.param()
    return c.json(
      await inboxTemplates(deps.appDb, deps.ownerDb, c.get("person"), id, chatId, whatsapp),
    )
  })
  app.post("/api/stores/:id/inbox/:chatId/shortcut", async (c) => {
    const { id, chatId } = c.req.param()
    const input = await bodyOf(c, shortcutInput)
    return c.json(
      await inboxShortcut(deps.appDb, deps.ownerDb, c.get("person"), id, chatId, input, whatsapp),
    )
  })
  app.post("/api/stores/:id/inbox/:chatId", async (c) => {
    const { id, chatId } = c.req.param()
    const action = await bodyOf(c, inboxAction)
    return c.json(await attend(deps.appDb, c.get("person"), id, chatId, action))
  })
  app.post("/api/stores/:id/inbox/:chatId/attachments/:messageId", async (c) => {
    const { id, chatId, messageId } = c.req.param()
    if (!zod.uuid().safeParse(chatId).success || !zod.uuid().safeParse(messageId).success)
      return c.body(null, 404)
    const file = (await c.req.formData().catch(() => null))?.get("file")
    if (!(file instanceof File))
      throw new StoreError(400, "INVALID_FILE", "Elige un archivo para enviar")
    return c.json(
      await replyWithFile(
        deps.appDb,
        c.get("person"),
        id,
        chatId,
        messageId,
        file,
        deps.attachments,
      ),
    )
  })
  app.get("/api/stores/:id/conversations/:conversationId", async (c) => {
    const { id, conversationId } = c.req.param()
    return c.json({
      conversation: await conversationView(
        deps.appDb,
        c.get("person"),
        id,
        conversationId,
        deps.storage,
        c.req.query("history") === "linked",
      ),
    })
  })
  app.get("/api/stores/:id/conversations/:chatId/attachments/:messageId", async (c) => {
    const { id, chatId, messageId } = c.req.param()
    if (!zod.uuid().safeParse(chatId).success || !zod.uuid().safeParse(messageId).success)
      return c.body(null, 404)
    const file = await readAttachment(
      deps.appDb,
      deps.attachments,
      c.get("person"),
      id,
      chatId,
      messageId,
    )
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "content-type": file.type,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      },
    })
  })
  const testsBy = new Map<string, { since: number; count: number }>()
  app.get("/api/stores/:id/conversations/:conversationId/photos/:messageId", async (c) => {
    const { id, conversationId, messageId } = c.req.param()
    const photo = await customerPhoto(
      deps.appDb,
      deps.attachments,
      c.get("person"),
      id,
      conversationId,
      messageId,
    )
    return new Response(new Uint8Array(photo.data), {
      headers: {
        "content-type": photo.contentType,
        "cache-control": "private, max-age=3600",
        "x-content-type-options": "nosniff",
      },
    })
  })
  app.post("/api/stores/:id/conversations/:conversationId/customer", async (c) => {
    // Con foto llega como formulario (`texto` y `foto`); sin foto, como siempre.
    let input: z.infer<typeof customerMessageInput>
    let photo: Uint8Array | null = null
    if ((c.req.header("content-type") ?? "").startsWith("multipart/form-data")) {
      let form: FormData
      try {
        form = await c.req.formData()
      } catch {
        throw new StoreError(400, "VALIDATION_ERROR", "El mensaje no se pudo leer")
      }
      let cart: unknown
      try {
        cart = JSON.parse(String(form.get("cart") ?? form.get("carrito") ?? "[]"))
      } catch {
        cart = []
      }
      const productId = form.get("productId") ?? form.get("desde")
      input = customerMessageInput.parse({
        text: String(form.get("text") ?? ""),
        ...(typeof productId === "string" && productId ? { productId } : {}),
        ...(Array.isArray(cart) && cart.length ? { cart } : {}),
      })
      const file = form.get("photo") ?? form.get("foto")
      if (file instanceof File && file.size > 0) photo = new Uint8Array(await file.arrayBuffer())
    } else input = await bodyOf(c, customerMessageInput)
    const { id, conversationId } = c.req.param()
    // Primero el permiso: quien no prueba a Sofi (Configuración) no gasta el cupo de la tienda.
    await inStore(deps.appDb, c.get("person"), id, "settings", async () => {})
    const now = Date.now()
    const seen = testsBy.get(id)
    if (!seen || now - seen.since > TEST_WINDOW_MS) testsBy.set(id, { since: now, count: 1 })
    else if (++seen.count > MAX_TEST_MESSAGES)
      throw new StoreError(
        429,
        "TOO_MANY",
        "Muchos mensajes de prueba seguidos. Espera unos minutos y sigue.",
      )
    if (testsBy.size > 10_000) testsBy.clear()
    return c.json(await writeAsCustomer(sofi, c.get("person"), id, conversationId, input, photo))
  })
  // «Probar como clienta»: el carrito de la vitrina (el mismo del chat), su pedido y el pago de
  // prueba (no se cobra). Solo en una conversación de prueba.
  app.get("/api/stores/:id/conversations/:conversationId/cart", async (c) => {
    const { id, conversationId } = c.req.param()
    return c.json(await testCart(deps.appDb, c.get("person"), id, conversationId))
  })
  app.post("/api/stores/:id/conversations/:conversationId/cart", async (c) => {
    const input = await bodyOf(c, testOrderInput)
    const { id, conversationId } = c.req.param()
    return c.json(await placeTestOrder(deps.appDb, c.get("person"), id, conversationId, input), 201)
  })
  // Lo que cuesta el carrito de la vitrina antes de pagar (aún sin conversación): la cuenta del
  // servidor, la misma de «Pagar ahora».
  app.post("/api/stores/:id/storefront/cart/quote", async (c) => {
    const input = await bodyOf(c, testOrderInput)
    return c.json(await quoteTestCart(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.post("/api/stores/:id/conversations/:conversationId/pay", async (c) => {
    const input = await bodyOf(c, testPayInput)
    const { id, conversationId } = c.req.param()
    // Después del pago escribe Sofi (llama al modelo): cuenta en el mismo tope de la prueba.
    const seen = testsBy.get(id)
    if (seen && Date.now() - seen.since <= TEST_WINDOW_MS && ++seen.count > MAX_TEST_MESSAGES)
      throw new StoreError(
        429,
        "TOO_MANY",
        "Muchos mensajes de prueba seguidos. Espera unos minutos y sigue.",
      )
    return c.json(await payTestOrder(sofi, c.get("person"), id, conversationId, input))
  })
  // La vista previa de la ficha: la página del producto en la vitrina, aunque no se vea en la web.
  app.get("/api/stores/:id/products/:productId/storefront", async (c) => {
    const { id, productId } = c.req.param()
    return c.json(await previewShowcase(deps.appDb, deps.storage, c.get("person"), id, productId))
  })
  app.post("/api/stores/:id/conversations/:conversationId/hand-back", async (c) => {
    const { id, conversationId } = c.req.param()
    return c.json({
      conversation: await returnToSofi(deps.appDb, c.get("person"), id, conversationId),
    })
  })

  // Caja (entrega 3): lo cobrado del día y «Recibí» el efectivo. Solo Dueño y Administrador.
  app.get("/api/stores/:id/cash", async (c) => {
    const day = cashDay.parse(queryOf(c, "day", "dia") || undefined)
    return c.json(await cashBox(deps.appDb, c.get("person"), c.req.param("id"), day))
  })
  app.post("/api/stores/:id/cash/received", async (c) => {
    const input = await bodyOf(c, receiveInput)
    return c.json(await receiveCash(deps.appDb, c.get("person"), c.req.param("id"), input), 201)
  })

  // Reportes y Argos (B5): solo Dueño y Administrador.
  app.get("/api/stores/:id/reports", async (c) => {
    const period = reportPeriod.parse(namedValueOf(c, "period", "periodo") ?? undefined)
    return c.json(await storeReport(deps.appDb, c.get("person"), c.req.param("id"), period))
  })
  app.get("/api/stores/:id/argos", async (c) =>
    c.json(await argosView(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  // Lo que decide una persona de las campañas de Argos (`argos.decide`, `argos-view.ts`).
  app.patch("/api/stores/:id/argos/rules", async (c) => {
    const input = await bodyOf(c, argosRulesInput)
    return c.json(await updateArgosRules(deps.appDb, c.get("person"), c.req.param("id"), input))
  })
  app.patch("/api/stores/:id/argos/campaigns/:action", async (c) => {
    const input = await bodyOf(c, campaignModeInput)
    const { id, action } = c.req.param()
    return c.json(
      await setCampaignMode(
        deps.appDb,
        c.get("person"),
        id,
        LEGACY_ACTIONS[action] ?? action,
        input,
      ),
    )
  })
  app.post("/api/stores/:id/argos/briefs/:briefId/approve", async (c) => {
    const { id, briefId } = c.req.param()
    return c.json(await approveBrief(deps.appDb, c.get("person"), id, briefId))
  })
  app.post("/api/stores/:id/argos/briefs/:briefId/remove", async (c) => {
    const { id, briefId } = c.req.param()
    return c.json(await removeFromBrief(deps.appDb, c.get("person"), id, briefId))
  })

  // «Plan y pagos» (B7): lo que dice la administración de la tienda, pedirle ayuda y subirle un
  // comprobante. Solo el Dueño.
  app.get("/api/stores/:id/plan", async (c) =>
    c.json(await planView(deps.appDb, deps.ownerDb, contract, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/plan/help", async (c) => {
    const input = await bodyOf(c, supportInput)
    await askSupport(deps.appDb, contract, c.get("person"), c.req.param("id"), input)
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/plan/receipt", async (c) => {
    let form: FormData
    try {
      form = await c.req.formData()
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "El comprobante no se pudo leer")
    }
    const file = form.get("archivo")
    const input = planReceiptInput.parse({
      chargeId: String(form.get("chargeId") ?? ""),
      amountCents: Number(form.get("amountCents")),
      methodCode: String(form.get("methodCode") ?? ""),
      note: String(form.get("note") ?? "") || undefined,
    })
    const bytes =
      file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null
    await sendReceipt(deps.appDb, contract, c.get("person"), c.req.param("id"), input, bytes)
    return c.body(null, 204)
  })

  // La Ayuda (ADR 0227): el panel común de todas las apps pide aquí la pantalla, le pregunta a
  // Ariadna con la guía de gestorIA, dice si le sirvió y escribe a soporte. «Tus casos con
  // soporte» es de quien puede escribirle (`help.request`).
  app.get("/api/stores/:id/help/screen", async (c) =>
    c.json({
      data: await helpScreen(
        deps.appDb,
        c.get("person"),
        c.req.param("id"),
        (c.req.query("path") ?? "/").slice(0, 300),
      ),
    }),
  )
  app.post("/api/stores/:id/help/ask", async (c) => {
    const input = await bodyOf(c, helpAskInput)
    return c.json({
      data: await askAriadna(deps.appDb, contract, c.get("person"), c.req.param("id"), input),
    })
  })
  app.post("/api/stores/:id/help/ask/:askId/feedback", async (c) => {
    const { id, askId } = c.req.param()
    const { helpful } = await bodyOf(c, helpFeedbackInput)
    await sendHelpFeedback(deps.appDb, contract, c.get("person"), id, askId, { helpful })
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/help/ask/:askId/none", async (c) => {
    const { id, askId } = c.req.param()
    await sendHelpFeedback(deps.appDb, contract, c.get("person"), id, askId, { noneFits: true })
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/help/requests", async (c) => {
    const input = await bodyOf(c, helpRequestInput)
    await askForHelp(deps.appDb, contract, c.get("person"), c.req.param("id"), input)
    return c.body(null, 204)
  })
  app.get("/api/stores/:id/help/cases", async (c) =>
    c.json(await helpCases(deps.appDb, c.get("person"), c.req.param("id"))),
  )

  // Soporte de gestorIA (ADR 0214): el Dueño o un Administrador lo deja entrar, o no, y lo saca.
  app.post("/api/stores/:id/support/:accessId/accept", async (c) => {
    const { id, accessId } = c.req.param()
    await answerSupport(deps.appDb, c.get("person"), id, accessId, true)
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/support/:accessId/reject", async (c) => {
    const { id, accessId } = c.req.param()
    await answerSupport(deps.appDb, c.get("person"), id, accessId, false)
    return c.body(null, 204)
  })
  app.post("/api/stores/:id/support/:accessId/remove", async (c) => {
    const { id, accessId } = c.req.param()
    await endSupport(deps.appDb, c.get("person"), id, accessId)
    return c.body(null, 204)
  })
  // Soporte mirando (ADR 0219): cómo está su entrada (lo dice el servidor, con su motivo) y
  // «Salir», que termina solo la mirada.
  app.get("/api/stores/:id/support/mine", async (c) =>
    c.json(await mySupportState(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.post("/api/stores/:id/support/leave", async (c) => {
    await leaveSupport(deps.appDb, c.get("person"), c.req.param("id"))
    return c.body(null, 204)
  })

  // Los avisos al celular (tablero 15): la clave con que el navegador se suscribe y cada celular,
  // que es de la persona (le llega lo de todas sus tiendas). Qué le llega sale de su rol al enviar.
  app.get("/api/push/key", (c) => c.json({ publicKey: deps.vapidPublicKey || null }))
  app.post("/api/push/device", async (c) => {
    if (!deps.vapidPublicKey)
      return c.json(
        errorBody(c, "UNAVAILABLE", "Los avisos al celular todavía no están disponibles"),
        503,
      )
    const input = await bodyOf(c, subscribeInput)
    return c.json(await saveDevice(deps.appDb, deps.ownerDb, c.get("person"), input))
  })
  // ¿Este celular recibe hoy mis avisos? Otra persona pudo activarlos después en el mismo navegador.
  app.post("/api/push/device/status", async (c) => {
    const input = await bodyOf(c, deviceInput)
    return c.json(await deviceState(deps.appDb, c.get("person"), input))
  })
  app.delete("/api/push/device", async (c) => {
    const input = await bodyOf(c, deviceInput)
    return c.json(await removeDevice(deps.appDb, c.get("person"), input))
  })
  // Configuración › Avisos al celular: qué le llega de esta tienda, entre lo que su rol resuelve.
  app.get("/api/stores/:id/notifications", async (c) =>
    c.json(await storeChoices(deps.appDb, c.get("person"), c.req.param("id"))),
  )
  app.patch("/api/stores/:id/notifications", async (c) => {
    const input = await bodyOf(c, choicesInput)
    return c.json(await saveChoices(deps.appDb, c.get("person"), c.req.param("id"), input))
  })

  app.notFound((c) => c.json(errorBody(c, "NOT_FOUND", "Recurso no encontrado"), 404))
  // La vuelta de las 2 horas (tablero 08) usa a la misma Sofi que responde los chats.
  return Object.assign(app, {
    questionWait: (now?: Date) => runQuestionWait(deps.ownerDb, sofi, now),
  })
}
