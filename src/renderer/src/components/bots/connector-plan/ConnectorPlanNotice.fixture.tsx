import { defineFixture } from '../../../component-fixtures/component-fixture'
import type React from 'react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { connectorDescription } from '../connectors/bot-connector-descriptions'
import type { ConnectorAccess } from '../../../../../shared/bots/connector-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { ConnectorPlanCardActions, ConnectorPlanNoticeView } from './ConnectorPlanNotice'
import { connectorPlanCardLine, connectorPlanRowLabel } from './connector-plan-copy'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 16)
const on = { github: true, webhooks: true }
const STATES: ConnectorAccess[] = [
  { state: 'off', github: false, webhooks: false },
  { state: 'signed-out', ...on },
  { state: 'needs-sign-in', ...on },
  { state: 'trial-available', trialDays: 7, ...on },
  { state: 'plan-required', ...on },
  { state: 'lapsed', expiresAt: NOW - 2 * DAY, purgeAt: NOW + 28 * DAY, ...on },
  { state: 'ok', expiresAt: NOW + 40 * DAY, ...on },
  { state: 'ok', expiresAt: NOW + 5 * DAY, trial: true, ...on },
  { state: 'ok', expiresAt: NOW + 3 * DAY, expiringSoon: true, ...on },
  { state: 'device-not-allowed', ...on },
  { state: 'unreachable', ...on }
]
const label = (access: ConnectorAccess): string =>
  `${access.state}${access.trial ? ' (trial)' : ''}${access.expiringSoon ? ' (expiring soon)' : ''}`

/** Settings › Bots › Connectors: the banner or quiet line for each state. */
export const banners = defineFixture({
  width: 560,
  render: () => (
    <div className="flex flex-col gap-4 p-4">
      {STATES.map((access) => (
        <section key={label(access)} className="flex flex-col gap-1.5">
          <p className="font-mono text-[11px] text-muted-foreground">{label(access)}</p>
          <ConnectorPlanNoticeView access={access} hostId={LOCAL_EXECUTION_HOST_ID} />
          <p className="px-1 text-xs text-muted-foreground">
            GitHub · {connectorPlanRowLabel(access) ?? '—'}
          </p>
        </section>
      ))}
    </div>
  )
})

/** The chat card's line and buttons for GitHub in each state. */
export const chatCard = defineFixture({
  width: 420,
  render: () => <ChatCards />
})

function ChatCards(): React.JSX.Element {
  const connect = translate(
    'components.native-chat.connectorOffer.connectService',
    'Connect {{service}}',
    {
      service: 'GitHub'
    }
  )
  return (
    <div className="flex flex-col gap-3 p-4">
      {STATES.map((access) => (
        <section key={label(access)} className="rounded-lg border border-border p-3 text-sm">
          <p className="font-mono text-[11px] text-muted-foreground">{label(access)}</p>
          <p className="mt-1 font-medium">{connect}</p>
          <p className="mt-0.5">{connectorDescription('github')}</p>
          {connectorPlanCardLine(access) ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{connectorPlanCardLine(access)}</p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <ConnectorPlanCardActions
              access={access}
              hostId={LOCAL_EXECUTION_HOST_ID}
              connect={(disabled) => (
                <Button type="button" size="sm" disabled={disabled}>
                  {connect}
                </Button>
              )}
            />
          </div>
        </section>
      ))}
    </div>
  )
}
