import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { apimesAgentWiring } from '../../../../../shared/mes/apimes/apimes-agent-wiring'
import { isMesForkActive } from '../../../../../shared/branding/mes-fork-mode'
import type { NativeChatSignIn } from './native-chat-host-setup'

/** Replaces the default Sign in label and tooltip (Mes: Sign in to APIMes). */
export type MesChatSignInCopy = {
  label?: string
  description?: string
  /** Sign in to APIMes, so the notice words its sentence for it. */
  apimes?: boolean
}

/** Mes: Sign in to APIMes for the agents APIMes routes (apimes-agent-wiring.ts); null elsewhere. */
export function useMesApimesChatSignIn(agent: string): NativeChatSignIn | null {
  const t = useTranslate()
  return useMemo(
    () =>
      isMesForkActive() && apimesAgentWiring(agent) !== null
        ? {
            signingIn: false,
            signIn: openApimesSignInSettings,
            apimes: true,
            label: t('mes.apimes.chatSignIn', 'Sign in to APIMes'),
            description: t(
              'mes.apimes.chatSignInHint',
              'Opens Settings → AI provider accounts → APIMes'
            )
          }
        : null,
    [agent, t]
  )
}

/**
 * Mes: a chat that is not signed in offers both ways in, side by side: the agent's own login
 * ("Sign in to Claude Code") and, for the agents APIMes routes, Sign in to APIMes. Without the
 * agent's own login on this host, APIMes is the only button.
 */
export function useMesChatSignIns(
  agent: string,
  agentSignIn: NativeChatSignIn | null
): { signIn: NativeChatSignIn | null; secondarySignIn: NativeChatSignIn | null } {
  const t = useTranslate()
  const apimes = useMesApimesChatSignIn(agent)
  return useMemo(() => {
    if (!apimes) {
      return { signIn: agentSignIn, secondarySignIn: null }
    }
    if (!agentSignIn) {
      return { signIn: apimes, secondarySignIn: null }
    }
    const own: NativeChatSignIn = {
      ...agentSignIn,
      label:
        agentSignIn.label ??
        t('mes.modelPicker.signInAgent', 'Sign in to {{agent}}', {
          agent: structuredAgentLabel(agent)
        })
    }
    return { signIn: own, secondarySignIn: apimes }
  }, [agent, agentSignIn, apimes, t])
}
