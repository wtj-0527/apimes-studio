import type { Translate } from '../../i18n/mobile-i18n'

export function formatAttachmentPreviewError(message: string, t: Translate): string {
  switch (message) {
    case 'Attachment changed while it was loading.':
      return t('chat.attachmentPreview.changed', 'Attachment changed while it was loading.')
    case 'Unreadable attachment reply. Try again.':
      return t(
        'chat.textAttachmentPreview.unreadableReply',
        'Unreadable attachment reply. Try again.'
      )
    case 'Attachment changed or its reply was incomplete. Close it and try again.':
      return t(
        'chat.textAttachmentPreview.incompleteReply',
        'Attachment changed or its reply was incomplete. Close it and try again.'
      )
    case 'This file cannot be previewed as text. Save it to open it in another app.':
      return t(
        'chat.textAttachmentPreview.notText',
        'This file cannot be previewed as text. Save it to open it in another app.'
      )
    case 'Unable to open attachment. Try again.':
      return t('chat.textAttachmentPreview.openFailed', 'Unable to open attachment. Try again.')
    case 'This file is too large to copy. Save it instead.':
      return t(
        'chat.textAttachmentPreview.copyTooLarge',
        'This file is too large to copy. Save it instead.'
      )
    case 'Connection changed. Retry to reopen the attachment.':
      return t(
        'chat.textAttachmentPreview.connectionChanged',
        'Connection changed. Retry to reopen the attachment.'
      )
    case 'The attachment host changed. Close it and reopen it.':
      return t(
        'chat.textAttachmentPreview.hostChanged',
        'The attachment host changed. Close it and reopen it.'
      )
    case 'Unable to read this attachment. Reconnect and try again. The file may have been removed or changed.':
      return t(
        'chat.textAttachmentPreview.readFailed',
        'Unable to read this attachment. Reconnect and try again. The file may have been removed or changed.'
      )
    case 'Full Copy for this attachment needs the upcoming phone update.':
      return t(
        'chat.textAttachmentPreview.copyFrame',
        'Full Copy for this attachment needs the upcoming phone update.'
      )
    case 'Unable to copy attachment. Try again.':
      return t('chat.textAttachmentPreview.copyFailed', 'Unable to copy attachment. Try again.')
    default:
      return message
  }
}
