// Mes fork layer (docs/mes/FORK.md): a new chat's empty state offers both ways in while APIMes is
// signed out: the agent's own login ("Sign in to Grok") and Sign in to APIMes. A chat starts its
// agent only with the first message, so until then its model picker is a disabled resting
// default and the chat has no failure to show a sign-in notice for; agents that start without
// checking their login (Grok, Copilot, the OpenCode family, Cline, Qwen Code, ...) would never
// show a way to sign in before the user typed into a chat that cannot answer.
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { isMesForkActive } from '../../../../../shared/branding/mes-fork-mode'
import { useMesApimesChatSignIn } from './mes-apimes-chat-sign-in'
import { useMesLaunchAgentSignIn } from './mes-launch-agent-sign-in'

// The status is a local settings read (the APIMes key the agents launch with).
const STATUS_POLL_MS = 15_000

/** Whether APIMes is signed in; null until the first read. */
export function useMesApimesConnected(): boolean | null {
  const [connected, setConnected] = useState<boolean | null>(null)
  useEffect(() => {
    let cancelled = false
    const read = (): void => {
      // Absent in tests and embedded renderers without the Mes bridge.
      const getStatus = window.api?.mesApimes?.getStatus
      if (!getStatus) {
        return
      }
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
  }, [])
  return connected
}

function MesEmptyStateSignInButtons({ agent }: { agent: string }): React.JSX.Element | null {
  const t = useTranslate()
  const own = useMesLaunchAgentSignIn(agent)
  const apimes = useMesApimesChatSignIn(agent)
  const connected = useMesApimesConnected()
  if (connected !== false || !apimes) {
    return null
  }
  return (
    <div className="flex flex-col items-center gap-2 pt-1" data-mes-empty-sign-ins="">
      <p className="max-w-sm text-balance text-xs text-chat-foreground-faint">
        {t(
          'mes.chat.signInToStart',
          'Sign in with the agent’s own account or with APIMes before your first message.'
        )}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {own ? (
          <Button type="button" variant="outline" size="sm" onClick={own.signIn}>
            {own.label}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="default"
          size="sm"
          title={apimes.description}
          onClick={apimes.signIn}
        >
          {apimes.label}
        </Button>
      </div>
    </div>
  )
}

/** The two sign-ins under a new chat's title; nothing upstream, signed in, or for agents APIMes doesn't route. */
export function MesEmptyStateSignIns({
  agent
}: {
  agent: string | undefined
}): React.JSX.Element | null {
  return isMesForkActive() && agent ? <MesEmptyStateSignInButtons agent={agent} /> : null
}
