import { expect, it, vi } from 'vitest'
import { agentSessionInstallCommand } from '../../../../../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import type { NativeChatHostSetup } from '../../host-access/native-chat-host-setup'
import { structuredChatUnavailableText } from '@/lib/agent-session/launch/structured-agent-session-launch-failure'
import { structuredSessionNotices } from './native-chat-structured-session-notices'

it('installs Pi from its npm package, so the menus offer Install instead of a grey row', () => {
  expect(agentSessionInstallCommand('pi', 'linux')).toBe(
    'npm install -g @earendil-works/pi-coding-agent'
  )
})

it("offers Install when the host can't run the agent's chat", () => {
  const run = vi.fn()
  const setup = {
    signIn: null,
    install: { phase: 'install', busy: false, run },
    update: null,
    host: null,
    unresolvedFailureRows: [],
    agentSignIn: null
  } as unknown as NativeChatHostSetup
  const [notice] = structuredSessionNotices({
    launch: {
      lifecycle: 'failed',
      failure: {
        kind: 'refused',
        code: 'structured_agent_session_unsupported',
        causeText: structuredChatUnavailableText('agent'),
        hostReason: 'agent'
      } as never,
      retry: () => {}
    },
    agentLabel: 'Cline',
    sessionError: null,
    composerError: null,
    setup
  })
  expect(notice?.text).toContain("isn't installed on this computer")
  expect(notice?.action?.label).toBe('Install')
  notice?.action?.onClick()
  expect(run).toHaveBeenCalled()
})
