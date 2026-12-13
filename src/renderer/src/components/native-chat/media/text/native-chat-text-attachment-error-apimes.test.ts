import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../../../shared/branding/apimes-fork-mode'
import type { Translate } from '@/i18n/use-translate'
import { formatAttachmentPreviewError } from './native-chat-text-attachment-error'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('APIMes Studio attachment errors', () => {
  it('a host error rebranded on the way still gets its translated label', () => {
    const t: Translate = (key: string) => key
    for (const name of ['APIMes', 'APIMes Studio']) {
      expect(
        formatAttachmentPreviewError(
          `This host cannot open text attachments yet. Update ${name} on that host, then retry.`,
          t
        )
      ).toBe('components.native-chat.textAttachmentPreview.hostUpdate')
    }
  })
})
