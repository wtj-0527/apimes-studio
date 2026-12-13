import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../../../shared/branding/apimes-fork-mode'
import { agentSessionInstallCommand } from '../../../../../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import type { NativeChatHostSetup } from '../../host-access/native-chat-host-setup'
import {
  structuredChatUnavailableText,
  type StructuredLaunchFailure
} from '@/lib/agent-session/launch/structured-agent-session-launch-failure'
import { structuredSessionNotices } from './native-chat-structured-session-notices'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

it('installs Pi from its npm package, so the menus offer Install instead of a grey row', () => {
  const line = agentSessionInstallCommand('pi', 'linux')
  // Node.js comes first where npm is missing (apimes-npm-install.ts).
  expect(line).toContain('nvm install --lts')
  expect(line?.endsWith("&& npm install -g @earendil-works/pi-coding-agent'")).toBe(true)
})

it("offers Install when the host can't run the agent's chat", () => {
  const run = vi.fn()
  const retry = vi.fn()
  const setup: NativeChatHostSetup = {
    signIn: null,
    install: { phase: 'install', busy: false, run },
    update: null,
    agentSignIn: null
  }
  const failure: StructuredLaunchFailure = {
    kind: 'refused',
    code: 'structured_agent_session_unsupported',
    causeText: structuredChatUnavailableText('agent'),
    hostReason: 'agent'
  }
  const [notice] = structuredSessionNotices({
    launch: {
      lifecycle: 'failed',
      failure,
      retry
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
  // Installed from another terminal: Retry beside Install starts the chat again.
  expect(notice?.secondaryAction?.label).toBe('Retry')
  notice?.secondaryAction?.onClick()
  expect(retry).toHaveBeenCalled()
})
