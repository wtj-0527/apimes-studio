// Mes fork layer: the desktop's APIMes sign-in on the phone's Accounts screen. Signing in on the
// desktop routes Claude Code and Codex through the Token Plan key, which neither agent's own
// account list shows, so without this the page reads "System default" while APIMes is in use.
import { useEffect, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { isMesForkActive } from '../../../src/shared/branding/mes-fork-mode'
import {
  APIMES_ACCOUNT_STATUS_METHOD,
  type ApimesHostAccountStatus
} from '../../../src/shared/mes/apimes/apimes-host-account'
import { ListGroup, ListRow, SectionHeader } from '../components/list/ListGroup'
import { ApimesStudioLogo } from '../components/icons/ApimesStudioLogo'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { Translate } from '../i18n/mobile-i18n'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

function parseHostAccountStatus(value: unknown): ApimesHostAccountStatus | null {
  if (typeof value !== 'object' || value === null || !('connected' in value)) {
    return null
  }
  const { connected } = value
  const keyHint = 'keyHint' in value ? value.keyHint : null
  return typeof connected === 'boolean'
    ? { connected, keyHint: typeof keyHint === 'string' ? keyHint : null }
    : null
}

/** The desktop's answer; null until it answers, and on a desktop too old to know the method. */
export function useHostApimesAccount(
  client: RpcClient | null,
  live: boolean,
  reloadKey: number
): ApimesHostAccountStatus | null {
  const [status, setStatus] = useState<ApimesHostAccountStatus | null>(null)
  useEffect(() => {
    if (!isMesForkActive() || !client || !live) {
      return
    }
    let cancelled = false
    void client
      .sendRequest(APIMES_ACCOUNT_STATUS_METHOD)
      .then((res) => {
        if (cancelled || !res.ok) {
          return
        }
        const status = parseHostAccountStatus(res.result)
        if (status) {
          setStatus(status)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [client, live, reloadKey])
  return status
}

export function MesApimesAccountSection(props: { status: ApimesHostAccountStatus | null }) {
  const t = useMobileTranslation()
  const { status } = props
  if (!isMesForkActive() || !status) {
    return null
  }
  return (
    <View>
      <SectionHeader
        title={t('mes.accounts.apimesTitle', 'APIMes')}
        icon={<ApimesStudioLogo size={14} />}
        first
      />
      <ListGroup>
        {status.connected ? (
          <ListRow
            key="apimes"
            title={t('mes.accounts.apimesSignedIn', 'Signed in to APIMes')}
            subtitle={t(
              'mes.accounts.apimesRouted',
              'Claude Code and Codex run on APIMes and use your Token Plan quota or balance.'
            )}
            value={status.keyHint ?? undefined}
            selected
          />
        ) : (
          <ListRow
            key="apimes"
            title={t('mes.accounts.apimesSignedOut', 'This computer isn’t signed in to APIMes')}
            subtitle={t(
              'mes.accounts.apimesSignIn',
              'Sign in under Settings › Accounts in APIMes Studio on the computer to run agents on your Token Plan.'
            )}
          />
        )}
      </ListGroup>
    </View>
  )
}

/** System default's line: with the desktop signed in, the agents' own logins are bypassed. */
export function systemDefaultSubtitle(
  status: ApimesHostAccountStatus | null,
  t: Translate
): string {
  return status?.connected
    ? t('mes.accounts.apimesDefault', 'Runs on APIMes')
    : t('accounts.screen.agentLogin', "Use the agent's own login")
}

/** What the Accounts screen needs: the section above Claude, and System default's line. */
export function useMesApimesAccount(
  client: RpcClient | null,
  live: boolean,
  reloadKey: number
): {
  shown: boolean
  section: ReactNode
  defaultSubtitle: (t: Translate) => string
} {
  const status = useHostApimesAccount(client, live, reloadKey)
  return {
    shown: isMesForkActive() && status !== null,
    section: <MesApimesAccountSection status={status} />,
    defaultSubtitle: (t) => systemDefaultSubtitle(status, t)
  }
}
