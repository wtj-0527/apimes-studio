// APIMes fork layer: the words for each connectorAccess state (GitHub event wakes and webhook
// triggers come with a Studio subscription). Users only ever read "Studio subscription".
import { translate } from '@/i18n/i18n'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { ConnectorAccess } from '../../../../../shared/bots/connector-access'

const PLAN_DATE: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'long', day: 'numeric' }

export function connectorPlanDate(at: number): string {
  return uiDateTimeFormat(PLAN_DATE).format(at)
}

/** States where GitHub and webhooks can't be set up from here; the setup shows why instead. */
export function connectorPlanBlocks(access: ConnectorAccess): boolean {
  return (
    access.state === 'plan-required' ||
    access.state === 'lapsed' ||
    access.state === 'device-not-allowed' ||
    access.state === 'unreachable'
  )
}

export type ConnectorPlanBanner = {
  tone: 'muted' | 'warning'
  text: string
  /** Subscribe or Renew opens the Studio subscription page; `view` is a quieter link to it. */
  plan?: 'subscribe' | 'renew' | 'view'
  recheck?: 'subscribed' | 'renewed'
  signIn?: 'first' | 'again'
  retry?: true
}

/** The Connectors page's banner (or quiet line) for the state; null shows nothing. */
export function connectorPlanBanner(access: ConnectorAccess): ConnectorPlanBanner | null {
  switch (access.state) {
    case 'off':
      return {
        tone: 'muted',
        text: translate(
          'apimes.connectorPlan.off',
          'GitHub event wakes and webhook triggers aren’t available yet.'
        )
      }
    case 'signed-out':
      return {
        tone: 'muted',
        signIn: 'first',
        text: translate(
          'apimes.connectorPlan.signedOut',
          'Sign in to your APIMes account so bots can start working when a GitHub PR is merged or closed, or a webhook arrives. This service comes with a Studio subscription.'
        )
      }
    case 'needs-sign-in':
      return {
        tone: 'warning',
        signIn: 'again',
        text: translate(
          'bots.connectors.signInChanged',
          'This computer’s Orca sign-in changed. Sign in again to reconnect.'
        )
      }
    case 'trial-available':
      return {
        tone: 'muted',
        plan: 'view',
        text: translate(
          'apimes.connectorPlan.trialAvailable',
          'GitHub event wakes and webhook triggers come with a Studio subscription. Your {{days}}-day free trial starts the first time you connect, and covers reaching this computer from your phone too.',
          { days: access.trialDays ?? 0 }
        )
      }
    case 'plan-required':
      return {
        tone: 'muted',
        plan: 'subscribe',
        recheck: 'subscribed',
        text: translate(
          'apimes.connectorPlan.required',
          'GitHub event wakes and webhook triggers come with a Studio subscription. Subscribe and bots start working when a PR is merged or closed, or a webhook arrives.'
        )
      }
    case 'lapsed':
      if (access.trial) {
        return {
          tone: 'warning',
          plan: 'subscribe',
          recheck: 'subscribed',
          text: translate(
            'apimes.connectorPlan.trialPaused',
            'Your free trial has ended. GitHub event wakes and webhook triggers are paused. Subscribe before {{purgeDate}} to keep your GitHub connection and webhook URLs. Events missed during the pause won’t be delivered.',
            { purgeDate: connectorPlanDate(access.purgeAt ?? 0) }
          )
        }
      }
      return {
        tone: 'warning',
        plan: 'renew',
        recheck: 'renewed',
        text: translate(
          'apimes.connectorPlan.lapsed',
          'Your Studio subscription ended on {{date}}, so GitHub event wakes and webhook triggers are paused. Renew before {{purgeDate}} and they resume on their own, with your GitHub connection and webhook URLs unchanged. Events that arrive while it’s paused aren’t delivered later.',
          {
            date: connectorPlanDate(access.expiresAt ?? 0),
            purgeDate: connectorPlanDate(access.purgeAt ?? 0)
          }
        )
      }
    case 'ok':
      if (access.trial && access.expiringSoon && access.expiresAt !== undefined) {
        return {
          tone: 'warning',
          plan: 'subscribe',
          text: translate('apimes.connectorPlan.trialEnding', 'Your free trial ends on {{date}}.', {
            date: connectorPlanDate(access.expiresAt)
          })
        }
      }
      return access.expiringSoon && access.expiresAt !== undefined
        ? {
            tone: 'warning',
            plan: 'renew',
            text: translate(
              'apimes.connectorPlan.expiringSoon',
              'Your Studio subscription ends on {{date}}. After that, GitHub events and webhooks stop waking your bots; your setup is kept for 30 days.',
              { date: connectorPlanDate(access.expiresAt) }
            )
          }
        : access.expiresAt !== undefined
          ? access.trial
            ? {
                tone: 'muted',
                plan: 'view',
                text: translate(
                  'apimes.connectorPlan.trialUntil',
                  'Studio free trial, ends {{date}}.',
                  {
                    date: connectorPlanDate(access.expiresAt)
                  }
                )
              }
            : {
                tone: 'muted',
                text: translate(
                  'apimes.connectorPlan.includedUntil',
                  'Included with your Studio subscription, valid until {{date}}.',
                  { date: connectorPlanDate(access.expiresAt) }
                )
              }
          : null
    case 'device-not-allowed':
      return {
        tone: 'muted',
        text: translate(
          'apimes.connectorPlan.deviceNotAllowed',
          'GitHub event wakes are in a limited beta, and this computer isn’t in it yet.'
        )
      }
    case 'unreachable':
      return {
        tone: 'warning',
        retry: true,
        text: translate(
          'apimes.connectorPlan.unreachable',
          'Can’t reach the connector service right now; retrying automatically. Until it’s back, bots may miss GitHub events and webhooks.'
        )
      }
  }
}

/** A GitHub or webhook row's short state, where it isn't simply usable; null leaves the row as is. */
export function connectorPlanRowLabel(access: ConnectorAccess): string | null {
  switch (access.state) {
    case 'trial-available':
      return translate(
        'apimes.connectorPlan.rowTrial',
        'Connecting starts your {{days}}-day free trial',
        { days: access.trialDays ?? 0 }
      )
    case 'plan-required':
      return translate('apimes.connectorPlan.rowRequired', 'Needs a Studio subscription')
    case 'lapsed':
      if (access.trial) {
        return translate('apimes.connectorPlan.trialEnded', 'Your free trial has ended.')
      }
      return translate('apimes.connectorPlan.rowLapsed', 'Paused · Studio subscription ended')
    case 'device-not-allowed':
      return translate('apimes.connectorPlan.rowDevice', 'This computer isn’t in the beta')
    case 'unreachable':
      return translate('apimes.connectorPlan.rowUnreachable', 'Can’t connect right now; retrying')
    case 'signed-out':
      return translate(
        'apimes.connectorPlan.rowSignedOut',
        'This computer is signed out; events won’t arrive'
      )
    case 'off':
    case 'needs-sign-in':
    case 'ok':
      return null
  }
}

/** A connected GitHub or webhook row's status while the host's account keeps it from working. */
export function connectorPlanConnectedStatus(
  access: ConnectorAccess
): { label: string; tone: 'warning'; listOnly: true } | null {
  const label = connectorPlanBlocks(access) ? connectorPlanRowLabel(access) : null
  return label === null ? null : { label, tone: 'warning', listOnly: true }
}

/** The chat card's line under "Connect GitHub" for the state; null adds none. */
export function connectorPlanCardLine(access: ConnectorAccess): string | null {
  switch (access.state) {
    case 'off':
      return translate('apimes.connectorPlan.cardOff', 'This service isn’t available yet.')
    case 'trial-available':
      return translate(
        'apimes.connectorPlan.cardTrial',
        'Connecting starts your {{days}}-day Studio free trial.',
        { days: access.trialDays ?? 0 }
      )
    case 'plan-required':
      return translate(
        'apimes.connectorPlan.cardRequired',
        'This comes with a Studio subscription.'
      )
    case 'lapsed':
      if (access.trial) {
        return translate('apimes.connectorPlan.trialEnded', 'Your free trial has ended.')
      }
      return translate(
        'apimes.connectorPlan.cardLapsed',
        'Your Studio subscription ended on {{date}}; renew to connect.',
        { date: connectorPlanDate(access.expiresAt ?? 0) }
      )
    case 'device-not-allowed':
      return translate(
        'apimes.connectorPlan.cardDevice',
        'In limited beta; this computer isn’t in it yet.'
      )
    case 'unreachable':
      return translate(
        'apimes.connectorPlan.cardUnreachable',
        'Can’t reach the connector service; try again shortly.'
      )
    case 'signed-out':
    case 'needs-sign-in':
    case 'ok':
      return null
  }
}
