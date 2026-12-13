import type * as DirectiveExports from '../../shared/native-chat/visuals/native-chat-visual-directive'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { orcaHeaderName } from '../../shared/branding/apimes-machine-names'
import { hookRequestTokenMatches } from '../../shared/agent-hook-listener/transport/agent-hook-token-check'
import { mergeAgentHookRequestHeaders } from '../../shared/agent-hook-listener/hook-envelope'
import {
  isNativeChatPastedImagePath,
  isNativeChatPastedTextPath
} from '../../shared/native-chat/attachments/native-chat-image-label'

type DirectiveModule = typeof DirectiveExports

describe('headers and directives agents exchange with APIMes Studio', () => {
  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => {
    setApimesUpstreamTestMode(true)
    vi.resetModules()
  })

  it('names hook headers after APIMes Studio', () => {
    expect(orcaHeaderName('X-Orca-Agent-Hook-Token')).toBe('X-APIMes-Studio-Agent-Hook-Token')
    expect(orcaHeaderName('x-orca-tool-hooks')).toBe('x-apimes-studio-tool-hooks')
  })

  it('accepts the token and metadata only under APIMes Studio’s names', () => {
    expect(hookRequestTokenMatches({ 'x-apimes-studio-agent-hook-token': 'new' }, 'new')).toBe(true)
    expect(hookRequestTokenMatches({ 'x-orca-agent-hook-token': 'new' }, 'new')).toBe(false)
    const meta = Buffer.from(['pane', 'tab', 'launch', 'wt', 'env', '1'].join('\x1f')).toString(
      'base64'
    )
    expect(
      mergeAgentHookRequestHeaders(
        { event: 'x' },
        {
          'x-apimes-studio-agent-hook-meta': meta,
          'x-apimes-studio-agent-hook-meta-encoding': 'base64'
        }
      )
    ).toMatchObject({ tabId: 'tab', launchToken: 'launch', payload: { event: 'x' } })
  })

  it('reads visual and webhook lines under APIMes Studio’s name', async () => {
    vi.resetModules()
    const directives: DirectiveModule =
      await import('../../shared/native-chat/visuals/native-chat-visual-directive')
    expect(directives.NATIVE_CHAT_VISUAL_DIRECTIVE_MARKER).toBe('::apimes-studio-visual{')
    expect(
      directives.parseNativeChatVisualDirectiveLine(
        '::apimes-studio-visual{file="a.html" title="A"}'
      )
    ).toEqual({ file: 'a.html', title: 'A' })
    expect(
      directives.parseNativeChatWebhookDirectiveLine(
        '::apimes-studio-webhook{hook="wh_abcdefgh12345678"}'
      )
    ).not.toBeNull()
    expect(
      directives.parseNativeChatVisualDirectiveLine('::orca-visual{file="a.html" title="A"}')
    ).toBeNull()
    expect(directives.isPendingNativeChatVisualDirectiveTail('::apimes-studio-vis')).toBe(true)
  })

  it('labels pasted files under APIMes Studio’s name', () => {
    expect(isNativeChatPastedTextPath('/tmp/apimes-studio-paste-1-x.txt')).toBe(true)
    expect(isNativeChatPastedTextPath('/tmp/orca-paste-1-x.txt')).toBe(false)
    expect(isNativeChatPastedImagePath('/tmp/apimes-studio-paste-1700000000000.png')).toBe(true)
    expect(isNativeChatPastedImagePath('/tmp/orca-paste-1700000000000.png')).toBe(false)
  })
})
