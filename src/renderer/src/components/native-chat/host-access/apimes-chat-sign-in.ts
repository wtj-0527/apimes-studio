import { useMemo } from 'react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { APIMES_PURCHASE_URL } from '../../../../../shared/apimes/apimes/apimes-agent-routing'
import { useApimesConnected } from './use-apimes-connected'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { apimesAgentWiring } from '../../../../../shared/apimes/apimes/apimes-agent-wiring'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import type { NativeChatSignIn } from './native-chat-host-setup'
import { apimesModelAccount } from '../../../../../shared/apimes/apimes/apimes-model-account'
import type { SessionOptionDescriptor } from '../../../../../shared/native-chat/input/native-chat-session-options'

/** Replaces the default Sign in label and tooltip (APIMes: Sign in to APIMes). */
export type ApimesChatSignInCopy = {
  label?: string
  description?: string
  /** Sign in to APIMes, so the notice words its sentence for it. */
  apimes?: boolean
  /** Signed in to APIMes already: the button buys a Token Plan instead. */
  apimesPlan?: boolean
}

/** APIMes: Sign in to APIMes for the agents APIMes routes (apimes-agent-wiring.ts); null elsewhere.
 *  Signed in already, the chat still failed for want of a Token Plan (APIMes lists a key's models
 *  from its plan only), so the button buys one rather than repeating the sign-in. */
export function useApimesChatSignIn(agent: string): NativeChatSignIn | null {
  const t = useTranslate()
  const connected = useApimesConnected()
  return useMemo(() => {
    if (!isApimesForkActive() || apimesAgentWiring(agent) === null) {
      return null
    }
    return connected === true
      ? {
          signingIn: false,
          signIn: () => openAppHttpLink(APIMES_PURCHASE_URL),
          apimes: true,
          apimesPlan: true,
          label: t('apimes.apimes.buyPlan', 'Buy a Token Plan'),
          description: t('apimes.apimes.buyPlanHint', 'Opens the Token Plan page on apimes.com')
        }
      : {
          signingIn: false,
          signIn: openApimesSignInSettings,
          apimes: true,
          label: t('apimes.apimes.chatSignIn', 'Sign in to APIMes'),
          description: t(
            'apimes.apimes.chatSignInHint',
            'Opens Settings → AI provider accounts → APIMes'
          )
        }
  }, [agent, connected, t])
}

/**
 * APIMes: a chat that is not signed in offers both ways in, side by side: the agent's own login
 * ("Sign in to Claude Code") and, for the agents APIMes routes, Sign in to APIMes. Without the
 * agent's own login on this host, APIMes is the only button. A chat on one of the agent's own
 * models (`model`, apimes-model-account.ts) failed for want of that login, never of a Token Plan,
 * so it offers the agent's sign-in alone.
 */
export function useApimesChatSignIns(
  agent: string,
  agentSignIn: NativeChatSignIn | null,
  model?: string
): { signIn: NativeChatSignIn | null; secondarySignIn: NativeChatSignIn | null } {
  const t = useTranslate()
  const apimes = useApimesChatSignIn(agent)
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
        t('apimes.modelPicker.signInAgent', 'Sign in to {{agent}}', {
          agent: structuredAgentLabel(agent)
        })
    }
    if (model && apimesModelAccount(agent, model) === 'own') {
      return { signIn: own, secondarySignIn: null }
    }
    return { signIn: own, secondarySignIn: apimes }
  }, [agent, agentSignIn, apimes, model, t])
}

/** The notice's sentence for APIMes's button: beside the agent's own sign-in, or alone. */
export function apimesChatSignInSentence(
  apimes: Pick<ApimesChatSignInCopy, 'apimesPlan'> | null,
  besideAgent: boolean,
  agentName: string,
  t: Translate
): string | undefined {
  if (!apimes) {
    return undefined
  }
  if (apimes.apimesPlan) {
    return besideAgent
      ? t(
          'apimes.chat.buyPlanOrSignInAgent',
          'APIMes models need a Token Plan. Buy one, or sign in to {{agent}} to use your own account.',
          { agent: agentName }
        )
      : t('apimes.chat.buyPlan', 'APIMes models need a Token Plan. Buy one to start chatting.')
  }
  return besideAgent
    ? t('apimes.chat.signInAgentOrApimes', 'Sign in to {{agent}} or APIMes to start chatting.', {
        agent: agentName
      })
    : t('apimes.chat.signInApimes', 'Sign in to APIMes to start chatting.')
}

/** The chat's current model as its option list reports it, for useApimesChatSignIns. */
export function apimesChatModel(snapshot: readonly SessionOptionDescriptor[]): { model?: string } {
  const kind = snapshot.find((descriptor) => descriptor.category === 'model')?.kind
  const model = kind?.type === 'select' ? kind.currentValue : undefined
  return typeof model === 'string' && model ? { model } : {}
}
