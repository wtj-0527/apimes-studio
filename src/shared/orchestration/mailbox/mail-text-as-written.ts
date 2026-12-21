// APIMes fork layer (docs/apimes/FORK.md): the app's name is rewritten in its own copy, never in mail
// people and agents wrote. Item mail is in the app's name where it is written (bot-items-mail-text.ts),
// so it passes on as is too; the app's other notices are still rebranded where they are shown.
import { BOT_ITEM_MAIL_SENDER } from '../../bots/bot-item-mail-sender'
import { isReservedSystemMailSender } from './system-mail-senders'

/** Whether a mail's subject, body and payload are shown exactly as stored. */
export function mailTextAsWritten(fromHandle: string): boolean {
  return !isReservedSystemMailSender(fromHandle) || fromHandle === BOT_ITEM_MAIL_SENDER
}
