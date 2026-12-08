export * from "./contract.js"
export * from "./gmail.js"
export {
  buildInstagramLoginUrl,
  completeInstagramLoginCode,
  INSTAGRAM_LOGIN_FIELDS,
  INSTAGRAM_LOGIN_SCOPES,
  type InstagramLoginAccount,
  type InstagramLoginApp,
  subscribeAppToInstagram,
} from "./instagram-login.js"
export {
  exchangeInstagramUnifiedCode,
  INSTAGRAM_UNIFIED_FIELDS,
  type InstagramUnifiedAccount,
  listAssignedInstagramAccounts,
  subscribeAppToInstagramUnified,
} from "./instagram-unified-login.js"
export * from "./meta-graph.js"
export {
  instagramAdapter,
  messengerAdapter,
  refreshInstagramLoginToken,
  verifyMetaChallenge,
  verifyMetaSignature,
} from "./meta-messaging.js"
export {
  buildPagesLoginUrl,
  exchangePagesCode,
  listSharedPages,
  PAGE_FIELDS,
  type SharedPage,
  subscribeAppToPage,
} from "./meta-pages-login.js"
export * from "./microsoft365.js"
export * from "./protocol.js"
export { setTelegramWebhook, telegramBotApiAdapter } from "./telegram-bot-api.js"
export {
  assertValidWebchatConfig,
  buildWebchatInbound,
  createWebchatToken,
  isWebchatPlaceholderName,
  isWebchatSessionId,
  isWebchatTestSession,
  newWebchatSessionId,
  normalizeOrigin,
  signWebchatBody,
  verifyWebchatToken,
  WEBCHAT_CHANNEL,
  WEBCHAT_PLACEHOLDER_NAMES,
  WEBCHAT_TOKEN_TTL_MS,
  type WebchatConnectionConfig,
  type WebchatVisitorPayload,
  webChatAdapter,
} from "./web-chat.js"
export {
  isWhatsAppAccountFailure,
  postWhatsAppMessage,
  splitWhatsAppWebhook,
  WHATSAPP_TOKEN_REJECTED_CODE,
  type WhatsAppAccountDelivery,
  type WhatsAppDelivery,
  type WhatsAppNumberDelivery,
  type WhatsAppOrder,
  whatsappCloudApiAdapter,
  whatsappFailureWords,
  whatsappHiddenAddress,
} from "./whatsapp-cloud-api.js"
export {
  exchangeSignupCode,
  inspectSignupToken,
  listAccountNumbers,
  type MetaPlatformApp,
  MetaSignupError,
  type MetaSignupStep,
  newRegistrationPin,
  refreshSignupToken,
  registerPhoneNumber,
  requestBusinessAppSync,
  type SignupToken,
  type SignupTokenState,
  subscribeAppToAccount,
  unsubscribeAppFromAccount,
} from "./whatsapp-embedded-signup.js"
export {
  CAROUSEL_MAX_CARDS,
  CAROUSEL_MIN_CARDS,
  ICE_BREAKER_LENGTH_MAX,
  ICE_BREAKERS_MAX,
  interactiveBody,
  markWhatsAppRead,
  sendWhatsAppInteractive,
  setWhatsAppIceBreakers,
  updateWhatsAppProfile,
  type WhatsAppInteractive,
  type WhatsAppProfile,
  type WhatsAppReply,
} from "./whatsapp-interactive.js"
export {
  inspectOwnAppToken,
  type OwnAppNumber,
  type OwnAppToken,
  OwnAppTokenError,
  type OwnAppTokenProblem,
  readOwnAppNumber,
} from "./whatsapp-own-app.js"

import { gmailAdapter } from "./gmail.js"
import { instagramAdapter, messengerAdapter } from "./meta-messaging.js"
import { microsoft365Adapter } from "./microsoft365.js"
import type { ChannelAdapter, ChannelProvider } from "./protocol.js"
import { telegramBotApiAdapter } from "./telegram-bot-api.js"
import { webChatAdapter } from "./web-chat.js"
import { whatsappCloudApiAdapter } from "./whatsapp-cloud-api.js"

/**
 * Registro parcial: cada slice dueño añade su adaptador (gmail/microsoft365 =
 * Email, web_chat = Web). `requireAdapter` en services falla explícito si el
 * proveedor aún no está registrado: nunca se finge una conexión activa.
 */
export const channelAdapters: Partial<Record<ChannelProvider, ChannelAdapter>> = {
  telegram_bot_api: telegramBotApiAdapter,
  whatsapp_cloud_api: whatsappCloudApiAdapter,
  messenger: messengerAdapter,
  instagram: instagramAdapter,
  web_chat: webChatAdapter,
  gmail: gmailAdapter,
  microsoft365: microsoft365Adapter,
}

/** Adaptador registrado o error explícito (nunca undefined silencioso). */
export function requireChannelAdapter(provider: ChannelProvider): ChannelAdapter {
  const adapter = channelAdapters[provider]
  if (!adapter) throw new Error(`Proveedor no registrado: ${provider}`)
  return adapter
}
export * from "./meta-ads.js"
export * from "./meta-permissions.js"
export type { InstagramLoginKind, MetaConnection, MetaWriteResult } from "./meta-promotion-graph.js"
export * from "./meta-publishing.js"
