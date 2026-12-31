import * as Att from '../../../../../../shared/agent-session/agent-session-attachments'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { describeDropSkipReason } from '@/lib/files/drop/drop-skip-reason-copy'
import { nativeChatAttachFailedNotice } from '../intake/native-chat-attachment-notices'

const LIMIT = `${Att.CHAT_UPLOAD_LIMITS.fileBytes / 1000000} MB`
export type FileRefusal =
  | {
      kind: 'over-limit' | 'missing' | 'permission-denied' | 'timed-out' | 'invalid-image'
      name: string
    }
  | { kind: 'wsl-offline'; name: string; distro: string }
  | { kind: 'not-attached'; name: string; reason?: string }

export function fileRefusalText(r: FileRefusal, t: Translate = translate): string {
  if (r.kind === 'invalid-image') {
    return t(
      'auto.lib.feedback.image.attachments.unsupportedType',
      '{{fileName}} is not a supported image type.',
      { fileName: r.name }
    )
  }
  if (r.kind === 'not-attached') {
    return nativeChatAttachFailedNotice([r.name], describeDropSkipReason(r.reason ?? ''))
  }
  if (r.kind === 'wsl-offline') {
    return t(
      'components.native-chat.composer.uploadWslOffline',
      "Can't attach {{name}}: Orca no longer opens its project in {{distro}} from Windows. Copy the file to a Windows folder first.",
      { name: r.name, distro: r.distro }
    )
  }
  return r.kind === 'over-limit'
    ? t('components.native-chat.composer.uploadTooLarge', '{{name}} is too large (max {{limit}})', {
        name: r.name,
        limit: LIMIT
      })
    : r.kind === 'missing'
      ? t('components.native-chat.composer.uploadMissing', "{{name}} can't be found", {
          name: r.name
        })
      : t('components.native-chat.composer.uploadUnreadable', "Can't read {{name}}", {
          name: r.name
        })
}
