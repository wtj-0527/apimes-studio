// APIMes fork layer (docs/apimes/FORK.md): what a model tab with no models says (王总 12-12): the agent's
// own tab offers its sign-in, APIMes's tab offers Sign in to APIMes or, signed in already, a
// Token Plan. Both tabs show whatever is signed in (apimes-model-sections.ts).
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { openApimesSignInSettings } from '@/components/provider-accounts/open-apimes-sign-in-settings'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useApimesModelPickerSetup } from '../../../../host-access/apimes-model-picker-setup'
import { useApimesLaunchAgentSignIn } from '../../../../host-access/apimes-launch-agent-sign-in'
import { useApimesConnected } from '../../../../host-access/use-apimes-connected'
import { APIMES_PURCHASE_URL } from '../../../../../../../../shared/apimes/apimes/apimes-agent-routing'
import type { ApimesModelSection } from './apimes-model-sections'

export function ApimesModelSectionEmpty({
  section,
  agent
}: {
  section: ApimesModelSection
  agent: string
}): React.JSX.Element {
  const t = useTranslate()
  const setup = useApimesModelPickerSetup()
  // Launch pickers have no chat setup: sign in from a terminal of the active workspace instead.
  const launchSignIn = useApimesLaunchAgentSignIn(agent)
  const agentSignIn = setup ? setup.agentSignIn : launchSignIn
  const connected = useApimesConnected()
  const name = structuredAgentLabel(agent)
  let message: string
  let action: React.ReactNode = null
  if (section === 'own') {
    message = t('apimes.modelPicker.ownSignedOut', 'Sign in to {{agent}} to use its own models.', {
      agent: name
    })
    if (agentSignIn) {
      action = (
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={agentSignIn.signingIn}
          onClick={agentSignIn.signIn}
        >
          {t('apimes.modelPicker.signInAgent', 'Sign in to {{agent}}', { agent: name })}
        </Button>
      )
    }
  } else if (connected === true) {
    message = t('apimes.modelPicker.apimesNoPlan', "APIMes's models need a Token Plan.")
    action = (
      <Button type="button" size="xs" onClick={() => openAppHttpLink(APIMES_PURCHASE_URL)}>
        {t('apimes.apimes.buyPlan', 'Buy a Token Plan')}
      </Button>
    )
  } else {
    message = t('apimes.modelPicker.apimesSignedOut', "Sign in to APIMes to use APIMes's models.")
    action = (
      <Button type="button" size="xs" onClick={openApimesSignInSettings}>
        {t('apimes.apimes.chatSignIn', 'Sign in to APIMes')}
      </Button>
    )
  }
  return (
    <div
      className="flex flex-col items-center gap-2 px-3 py-1 text-center"
      data-apimes-model-section-empty={section}
    >
      <span>{message}</span>
      {action}
    </div>
  )
}
