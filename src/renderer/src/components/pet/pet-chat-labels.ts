import type { Translate } from '@/i18n/use-translate'
export function chatLabels(t: Translate) {
  return {
    toggle: t('pet.chat.toggle', 'Show chat'),
    open: t('pet.chat.open', 'Open in app'),
    close: t('pet.chat.close', 'Collapse'),
    title: t('pet.chat.title', 'Chat'),
    busy: t('pet.chat.busy', 'Generating…'),
    ready: t('pet.chat.ready', 'Ready'),
    waiting: t('pet.chat.waiting', 'Waiting for you'),
    needs: t('pet.chat.needs', 'Open the app to review this request.'),
    empty: t('pet.chat.empty', 'No reply yet.'),
    placeholder: t('pet.chat.placeholder', 'Reply…'),
    send: t('pet.chat.send', 'Send'),
    failed: t('pet.chat.failed', 'Could not send. Try again.'),
    unconfirmed: t('pet.chat.unconfirmed', 'Delivery unconfirmed. Check the app before retrying.'),
    unavailable: t('pet.chat.unavailable', 'Sending is temporarily unavailable.'),
    attachment: t('pet.chat.attachment', 'Send attachments in the app.'),
    special: t('pet.chat.special', 'Send commands and mentions in the app.'),
    image: t('pet.chat.image', 'View image in app'),
    file: t('pet.chat.file', 'View file in app'),
    other: t('pet.chat.other', 'View more in app')
  }
}
