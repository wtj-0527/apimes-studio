// Mes fork layer (docs/mes/FORK.md): while APIMes is signed out, every chat that hasn't started
// shows the composer's sign-in notice: the agent's own login ("Sign in to Grok") beside Sign in to
// APIMes. A chat starts its agent only with the first message, so most agents (Grok, Copilot, the
// OpenCode family, Cline, Qwen Code, ...) have no failure yet to show that notice for; only agents
// whose host checks their login up front (Claude) did, and the chats looked different. One notice,
// in the composer, for all of them.
import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { isMesForkActive } from '../../../../../shared/branding/mes-fork-mode'
import type { NativeChatComposerNotice } from '../composer/controls/native-chat-composer-notice'
import { useMesApimesChatSignIn, useMesChatSignIns } from './mes-apimes-chat-sign-in'
import { useMesLaunchAgentSignIn } from './mes-launch-agent-sign-in'
import type { NativeChatHostSetup } from './native-chat-host-setup'
import { nativeChatSignInNoticeView } from './native-chat-sign-in-notice'

// The status is a local settings read (the APIMes key the agents launch with).
const STATUS_POLL_MS = 15_000

/** Whether APIMes is signed in; null until the first read. */
export function useMesApimesConnected(enabled = true): boolean | null {
  const [connected, setConnected] = useState<boolean | null>(null)
  useEffect(() => {
    // Absent in tests and embedded renderers without the Mes bridge.
    const getStatus = window.api?.mesApimes?.getStatus
    if (!enabled || !getStatus) {
      return
    }
    let cancelled = false
    const read = (): void => {
      void getStatus().then(
        (status) => {
          if (!cancelled) {
            setConnected(status.connected)
          }
        },
        () => {}
      )
    }
    read()
    const stop = installWindowVisibilityInterval({
      run: read,
      runOnVisible: read,
      intervalMs: STATUS_POLL_MS,
      slowWhileUnfocused: true
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [enabled])
  return connected
}

/**
 * The composer's sign-in notice for a chat that hasn't started while APIMes is signed out; null
 * upstream, once signed in, for agents APIMes doesn't route, and where another notice already
 * offers Sign in (`shown`).
 */
export function useMesSignedOutNotice({
  agent,
  setup,
  shown
}: {
  agent: string
  setup: NativeChatHostSetup | null
  /** False once the chat started, or while another notice offers Sign in or Install. */
  shown: boolean
}): NativeChatComposerNotice | null {
  const t = useTranslate()
  const active = isMesForkActive() && shown
  const connected = useMesApimesConnected(active)
  const apimes = useMesApimesChatSignIn(agent)
  // The chat's own login where its host has one, else a terminal in the active workspace.
  const launchOwn = useMesLaunchAgentSignIn(agent)
  const buttons = useMesChatSignIns(agent, setup?.agentSignIn ?? launchOwn)
  return useMemo(() => {
    if (!active || connected !== false || !apimes) {
      return null
    }
    const signIn = nativeChatSignInNoticeView(
      { kind: 'notSignedIn', agent, setup: { ...setup, install: null, ...buttons } },
      t
    )
    return signIn
      ? {
          key: 'mes-sign-in',
          kind: 'error',
          // The agent's own login may well be fine: say what to do, not that it is signed out.
          text: t(
            'mes.chat.signInToStart',
            'Sign in with the agent’s own account or with APIMes before your first message.'
          ),
          signIn
        }
      : null
  }, [active, connected, apimes, agent, setup, buttons, t])
}
