import type * as DirectiveExports from '../../shared/native-chat/visuals/native-chat-visual-directive'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import { orcaHeaderName, orcaHeaderNames } from '../../shared/branding/mes-machine-names'
import { agentHookTokenHeader } from '../../shared/agent-hook-listener/transport/agent-hook-token-check'
import { mergeAgentHookRequestHeaders } from '../../shared/agent-hook-listener/hook-envelope'
import {
  isNativeChatPastedImagePath,
  isNativeChatPastedTextPath
} from '../../shared/native-chat/attachments/native-chat-image-label'

type DirectiveModule = typeof DirectiveExports

describe('headers and directives agents exchange with APIMes Studio', () => {
  beforeEach(() => setMesUpstreamTestMode(false))
  afterEach(() => {
    setMesUpstreamTestMode(true)
    vi.resetModules()
  })

  it('names hook headers after APIMes Studio', () => {
    expect(orcaHeaderName('X-Orca-Agent-Hook-Token')).toBe('X-APIMes-Studio-Agent-Hook-Token')
    expect(orcaHeaderName('x-orca-tool-hooks')).toBe('x-apimes-studio-tool-hooks')
    expect(orcaHeaderNames('x-orca-hook-decision')).toEqual([
      'x-apimes-studio-hook-decision',
      'x-orca-hook-decision'
    ])
  })

  it('accepts the token and metadata from hooks written before the rename', () => {
    expect(agentHookTokenHeader({ 'x-apimes-studio-agent-hook-token': 'new' })).toBe('new')
    expect(agentHookTokenHeader({ 'x-orca-agent-hook-token': 'old' })).toBe('old')
    expect(agentHookTokenHeader({})).toBeUndefined()
    const meta = Buffer.from(['pane', 'tab', 'launch', 'wt', 'env', '1'].join('\x1f')).toString(
      'base64'
    )
    for (const prefix of ['x-apimes-studio', 'x-orca']) {
      expect(
        mergeAgentHookRequestHeaders(
          { event: 'x' },
          {
            [`${prefix}-agent-hook-meta`]: meta,
            [`${prefix}-agent-hook-meta-encoding`]: 'base64'
          }
        )
      ).toMatchObject({ tabId: 'tab', launchToken: 'launch', payload: { event: 'x' } })
    }
  })

  it('reads visual and webhook lines under both names, telling agents the new one', async () => {
    vi.resetModules()
    const directives: DirectiveModule =
      await import('../../shared/native-chat/visuals/native-chat-visual-directive')
    expect(directives.NATIVE_CHAT_VISUAL_DIRECTIVE_MARKER).toBe('::apimes-studio-visual{')
    for (const name of ['apimes-studio', 'orca']) {
      expect(
        directives.parseNativeChatVisualDirectiveLine(`::${name}-visual{file="a.html" title="A"}`)
      ).toEqual({ file: 'a.html', title: 'A' })
      expect(
        directives.parseNativeChatWebhookDirectiveLine(
          `::${name}-webhook{hook="wh_abcdefgh12345678"}`
        )
      ).not.toBeNull()
      expect(
        directives.withoutNativeChatVisualDirectiveLines(`hi\n::${name}-visual{file="a.html"}\n`)
      ).toBe('hi')
    }
    expect(directives.isPendingNativeChatVisualDirectiveTail('::apimes-studio-vis')).toBe(true)
  })

  it('labels pasted files under both names', () => {
    expect(isNativeChatPastedTextPath('/tmp/apimes-studio-paste-1-x.txt')).toBe(true)
    expect(isNativeChatPastedTextPath('/tmp/orca-paste-1-x.txt')).toBe(true)
    expect(isNativeChatPastedImagePath('/tmp/apimes-studio-paste-1700000000000.png')).toBe(true)
    expect(isNativeChatPastedImagePath('/tmp/orca-paste-1700000000000.png')).toBe(true)
  })
})
