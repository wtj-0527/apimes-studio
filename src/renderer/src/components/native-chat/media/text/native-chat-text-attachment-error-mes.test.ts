import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../../../../shared/branding/mes-fork-mode'
import { formatAttachmentPreviewError } from './native-chat-text-attachment-error'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('APIMes Studio attachment errors', () => {
  it('a host error rebranded on the way still gets its translated label', () => {
    const t = (key: string) => key
    expect(
      formatAttachmentPreviewError(
        'This host cannot open text attachments yet. Update APIMes Studio on that host, then retry.',
        t as never
      )
    ).toBe('components.native-chat.textAttachmentPreview.hostUpdate')
  })
})
