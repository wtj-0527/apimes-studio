// Mes fork layer: in APIMes Studio the phone reaches a computer away from home through the relay,
// which comes with the Studio subscription. Those are the first questions people have, so they lead
// the troubleshooting list.
import type { Translate } from '../i18n/mobile-i18n'
import { isMesForkActive } from '../../../src/shared/branding/mes-fork-mode'
import type { TroubleshootSection } from './troubleshoot-common-issues'
import { isStoreDistribution } from '../mes/store-distribution'

export function mesStudioPlanTroubleshootSections(t: Translate): TroubleshootSection[] {
  // Store builds say nothing about the subscription or where to buy it (store-distribution.ts).
  if (!isMesForkActive() || isStoreDistribution()) {
    return []
  }
  return [
    {
      id: 'studio-plan',
      title: t('mes.troubleshoot.planIssue', 'Can’t connect away from home (Relay)'),
      steps: [
        t(
          'mes.troubleshoot.planRequired',
          'Away from the computer’s network, the phone connects through Relay, which needs a Studio subscription on the computer’s APIMes account.'
        ),
        t('mes.troubleshoot.planSubscribe', 'Subscribe on apimes.com: 充值 / 购买 → Studio.'),
        t(
          'mes.troubleshoot.planRecheck',
          'Just subscribed? On the computer open Settings → Mobile and choose 「I’ve subscribed — check again」, then scan the new QR code.'
        ),
        t(
          'mes.troubleshoot.planAccount',
          'The computer must be signed in to APIMes with the account that holds the subscription.'
        )
      ]
    },
    {
      id: 'studio-plan-limits',
      title: t('mes.troubleshoot.limitIssue', 'Relay stopped working'),
      steps: [
        t(
          'mes.troubleshoot.limitExpired',
          'The Studio subscription may have expired: it does not renew by itself. Renew it on apimes.com; the time is added after the current end.'
        ),
        t(
          'mes.troubleshoot.limitDaily',
          'Today’s Relay traffic may be used up: it resets tomorrow. LAN pairing still works meanwhile.'
        ),
        t(
          'mes.troubleshoot.limitPhones',
          'Too many phones paired over Relay: revoke unused phones on the computer under Settings → Mobile.'
        )
      ]
    }
  ]
}
