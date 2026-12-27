import { APIMES_PRODUCT_NAME } from '../../branding/apimes-brand'
import { isApimesForkActive } from '../../branding/apimes-fork-mode'
import { BOT_ITEM_MAIL_SENDER } from '../../bots/items/bot-item-mail-sender'

// Literal handles: saved mail, dedupe queries and older peers match them, so they never follow the brand prefix.
/** The sender of a closed or replaced bot chat's handover notice. */
export const BOT_SIDE_CHAT_NOTICE_SENDER = 'orca:side-chat'
/** The sender of an automation run's owner notice. */
export const AUTOMATION_RUN_OWNER_NOTICE_SENDER = 'orca:automations'

export const RESERVED_SYSTEM_MAIL_SENDERS: ReadonlySet<string> = new Set([
  BOT_ITEM_MAIL_SENDER,
  BOT_SIDE_CHAT_NOTICE_SENDER,
  AUTOMATION_RUN_OWNER_NOTICE_SENDER
])

/** Mail only the app itself writes: no caller's `--from` may claim it, so it may speak as the product. */
export function isReservedSystemMailSender(address: string | undefined): boolean {
  return address !== undefined && RESERVED_SYSTEM_MAIL_SENDERS.has(address)
}

/** The name a reserved system sender shows as. */
export function systemMailSenderName(): string {
  return isApimesForkActive() ? APIMES_PRODUCT_NAME : 'Orca'
}
