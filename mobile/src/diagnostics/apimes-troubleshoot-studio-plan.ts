// APIMes fork layer: in APIMes Studio the phone reaches a computer away from home through the relay.
// Every build, the sideloaded APK included, carries no purchase or subscription guidance (王总
// 12-10, App Store 3.1.1 / 3.1.3 and Play Payments), so only the relay's own limits are explained.
import type { Translate } from '../i18n/mobile-i18n'
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'
import type { TroubleshootSection } from './troubleshoot-common-issues'

export function apimesStudioPlanTroubleshootSections(t: Translate): TroubleshootSection[] {
  if (!isApimesForkActive()) {
    return []
  }
  return [
    {
      id: 'studio-plan-limits',
      title: t('apimes.troubleshoot.limitIssue', 'Relay stopped working'),
      steps: [
        t(
          'apimes.troubleshoot.limitDaily',
          'Today’s Relay traffic may be used up: it resets tomorrow. LAN pairing still works meanwhile.'
        ),
        t(
          'apimes.troubleshoot.limitPhones',
          'Too many phones paired over Relay: revoke unused phones on the computer under Settings → Mobile.'
        )
      ]
    }
  ]
}
