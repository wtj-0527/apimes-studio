import { useAppStoreKey } from '@/store/use-app-store-keys'
// APIMes fork layer (docs/apimes/FORK.md): the agent's own sign-in where no chat is open yet, for the
// launch pickers (New bot, Create workspace). Their empty model list offered only Sign in to APIMes,
// because the chat's sign-in comes from the chat's host setup. This opens a terminal in the active
// workspace running the agent's login command, as the chat's own Sign in does on this computer.
import { useCallback, useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { persistAgentLaunchTabOrder } from '@/lib/agent-session/launch/pane/launch-agent-tab-order'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { agentSessionSignInCommand } from '../../../../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { NativeChatSignIn } from './native-chat-host-setup'

/** Sign in to `agent` in a terminal of the active workspace; null without one, or on Windows. */
export function useApimesLaunchAgentSignIn(agent: string): NativeChatSignIn | null {
  const t = useTranslate()
  const worktreeId = useAppStoreKey('activeWorktreeId')
  const commandOverride = useAppStoreKey('settings', (settings) =>
    isTuiAgent(agent) ? settings?.agentCmdOverrides?.[agent] : undefined
  )
  const platform = getRendererAppPlatform()
  // Windows picks among PowerShell, cmd and Git Bash per host; the chat's own Sign in covers it.
  const command =
    platform === 'win32'
      ? null
      : agentSessionSignInCommand(agent, {
          remote: false,
          shell: 'posix',
          platform,
          ...(commandOverride ? { commandOverride } : {})
        })
  const signIn = useCallback(() => {
    if (!worktreeId || !command) {
      return
    }
    const store = useAppStore.getState()
    const tab = store.createTab(worktreeId, undefined, undefined, {
      pendingStartup: { command },
      viewMode: 'terminal'
    })
    store.setActiveTabType('terminal', worktreeId)
    persistAgentLaunchTabOrder(worktreeId, tab.id)
  }, [worktreeId, command])
  return useMemo(
    () =>
      worktreeId && command
        ? {
            signingIn: false,
            signIn,
            label: t('apimes.modelPicker.signInAgent', 'Sign in to {{agent}}', {
              agent: structuredAgentLabel(agent)
            })
          }
        : null,
    [worktreeId, command, signIn, agent, t]
  )
}
