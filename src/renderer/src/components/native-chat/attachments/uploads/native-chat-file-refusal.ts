import * as Att from '../../../../../../shared/agent-session/agent-session-attachments'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

const LIMIT = `${Math.max(1, Math.ceil(Att.AGENT_SESSION_ATTACHMENT_MAX_BYTES / (1024 * 1024)))} MB`
export type FileRefusal = {
  kind: 'over-limit' | 'missing' | 'permission-denied' | 'invalid-image'
  name: string
}

export function fileRefusalText(r: FileRefusal, t: Translate = translate): string {
  if (r.kind === 'invalid-image') {
    return t(
      'auto.lib.feedback.image.attachments.unsupportedType',
      '{{fileName}} is not a supported image type.',
      { fileName: r.name }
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
