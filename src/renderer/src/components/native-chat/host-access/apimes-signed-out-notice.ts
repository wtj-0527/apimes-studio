// APIMes fork layer (docs/apimes/FORK.md): while APIMes is signed out, every chat that hasn't started
// shows the composer's sign-in notice: the agent's own login ("Sign in to Grok") beside Sign in to
// APIMes. A chat starts its agent only with the first message, so most agents (Grok, Copilot, the
// OpenCode family, Cline, Qwen Code, ...) have no failure yet to show that notice for; only agents
// whose host checks their login up front (Claude) did, and the chats looked different. One notice,
// in the composer, for all of them.
import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import type { NativeChatComposerNotice } from '../composer/controls/native-chat-composer-notice'
import { useApimesChatSignIn, useApimesChatSignIns } from './apimes-chat-sign-in'
import { useApimesLaunchAgentSignIn } from './apimes-launch-agent-sign-in'
import type { NativeChatHostSetup } from './native-chat-host-setup'
import { nativeChatSignInNoticeView } from './native-chat-sign-in-notice'

// The status is a local settings read (the APIMes key the agents launch with).
const STATUS_POLL_MS = 15_000

/** Whether APIMes is signed in; null until the first read. */
export function useApimesConnectedWhen(enabled = true): boolean | null {
  const [connected, setConnected] = useState<boolean | null>(null)
  useEffect(() => {
    // Absent in tests and embedded renderers without the APIMes bridge.
    const getStatus = window.api?.apimes?.getStatus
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
export function useApimesSignedOutNotice({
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
  const active = isApimesForkActive() && shown
  const connected = useApimesConnectedWhen(active)
  const apimes = useApimesChatSignIn(agent)
  // The chat's own login where its host has one, else a terminal in the active workspace.
  const launchOwn = useApimesLaunchAgentSignIn(agent)
  const buttons = useApimesChatSignIns(agent, setup?.agentSignIn ?? launchOwn)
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
          key: 'apimes-sign-in',
          kind: 'error',
          // The same sentence every agent's sign-in notice shows.
          text: signIn.sentence ?? '',
          signIn
        }
      : null
  }, [active, connected, apimes, agent, setup, buttons, t])
}
