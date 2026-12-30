import { middleEllipsis } from '../../../src/shared/text/middle-ellipsis'
import type { Translate } from '../i18n/mobile-i18n'
import type { Item } from './model'
import { CHAT_UPLOAD_LIMITS } from '../../../src/shared/agent-session/agent-session-attachments'

export const mb = (bytes: number) => Number((bytes / 1000000).toFixed(1))
export function uploadPausedText(sent: number, size: number, t: Translate) {
  return sent > 0
    ? t('incomingShare.resuming', 'Paused at {{sent}} / {{total}} MB. Retrying automatically', {
        sent: mb(sent),
        total: mb(size)
      })
    : t('incomingShare.reconnecting', 'Upload paused. Retrying automatically')
}
export function issue(
  error: Item['error'] | 'legacy' | 'retry' | 'restart' | 'disk',
  t: Translate
) {
  switch (error) {
    case 'size':
      return t('incomingShare.errorSize', 'Over {{limit}} MB, not added', {
        limit: mb(CHAT_UPLOAD_LIMITS.fileBytes)
      })
    case 'total':
      return t('incomingShare.errorTotal', 'Total exceeds {{limit}} MB, not added', {
        limit: mb(CHAT_UPLOAD_LIMITS.batchBytes)
      })
    case 'count':
      return t('incomingShare.errorCount', 'Over 20 items, not added')
    case 'images':
      return t('incomingShare.errorImages', 'Image limit exceeded, not added')
    case 'type':
      return t('incomingShare.errorType', 'Unsupported type, not added')
    case 'text':
      return t('incomingShare.errorText', 'Text too long, not added')
    case 'space':
      return t('incomingShare.errorSpace', 'Not enough storage, not added')
    case 'disk':
      return t('incomingShare.errorDisk', 'Free up space on the computer and retry')
    case 'retry':
      return t('incomingShare.errorRetry', 'Upload paused. Retry')
    case 'restart':
      return t('incomingShare.errorRestart', 'Temporary file expired. Restarting upload')
    case 'legacy':
      return t('incomingShare.errorLegacy', 'Update this computer to receive larger files')
    case 'read':
    case undefined:
      return t('incomingShare.errorRead', 'Could not read, not added')
  }
}
export function uploadIssue(error: unknown, t: Translate) {
  const message = error instanceof Error ? error.message : ''
  const reason =
    message === 'legacy' || message === 'images'
      ? message
      : /space|ENOSPC/i.test(message)
        ? 'disk'
        : 'retry'
  return issue(reason, t)
}

export function shareIssueText(name: string | undefined, reason: string) {
  return name ? `${middleEllipsis(name, (text) => text.length <= 32)} · ${reason}` : reason
}
