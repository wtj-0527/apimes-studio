import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
import type { NativeChatSignIn } from './native-chat-host-setup'

/** Replaces the default Sign in label and tooltip (Mes: Sign in to APIMes). */
export type MesChatSignInCopy = {
  label?: string
  description?: string
}

// Mes: Claude Code and Codex run on the user's APIMes key, never their own logins, so their
// Sign in opens the APIMes section instead of `claude auth login` / `codex login`.
export function useMesApimesChatSignIn(agent: string): NativeChatSignIn | null {
  const t = useTranslate()
  return useMemo(
    () =>
      agent === 'claude' || agent === 'codex'
        ? {
            signingIn: false,
            signIn: openApimesSignInSettings,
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
