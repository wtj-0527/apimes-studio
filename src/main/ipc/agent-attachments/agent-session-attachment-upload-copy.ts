import { basename } from 'node:path'
import { CHAT_UPLOAD_LIMITS } from '../../../shared/agent-session/agent-session-attachments'
import { englishTranslate, type CopyTranslate } from '../../../shared/i18n/english-translate'

export const attachmentUploadHostStoppedReceivingMessage = (
  translate: CopyTranslate = englishTranslate
): string =>
  translate(
    'nativeChat.attachments.upload.hostStoppedReceiving',
    'The host stopped receiving the attachment.'
  )

export const attachmentUploadConnectionChangedMessage = (
  translate: CopyTranslate = englishTranslate
): string =>
  translate(
    'nativeChat.attachments.upload.connectionChanged',
    'The connection to the host changed during the attachment upload.'
  )

export const attachmentUploadConnectionClosedMessage = (
  translate: CopyTranslate = englishTranslate
): string =>
  translate(
    'nativeChat.attachments.upload.connectionClosed',
    'The connection to the host closed during the attachment upload.'
  )

export const attachmentUploadUnexpectedReplyMessage = (
  translate: CopyTranslate = englishTranslate
): string =>
  translate(
    'nativeChat.attachments.upload.unexpectedReply',
    'The host sent an unexpected attachment upload reply.'
  )

export const attachmentUploadHostRestartedMessage = (
  translate: CopyTranslate = englishTranslate
): string =>
  translate(
    'nativeChat.attachments.upload.hostRestarted',
    'The host restarted during the attachment upload.'
  )

export const uploadOverLimitMessage = (
  sourcePath: string,
  byteLength: number,
  translate: CopyTranslate = englishTranslate
): string =>
  translate(
    'nativeChat.attachments.upload.overLimit',
    "'{{fileName}}' is {{fileSize}}, over the {{limit}} chat attachment limit",
    {
      fileName: basename(sourcePath),
      fileSize: `${Math.ceil(byteLength / 100000) / 10} MB`,
      limit: `${CHAT_UPLOAD_LIMITS.fileBytes / 1000000} MB`
    }
  )
