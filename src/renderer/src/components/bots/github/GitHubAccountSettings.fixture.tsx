// Settings › Bots › GitHub event wakes for one linked GitHub user, and Unlink's confirmation.
import { withBotConnectorRuntime } from '@/lib/bot-connector-host-calls.test-fixture'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { stubBots } from '../../../component-fixtures/fixture-bots'
import { makeTestBot } from '../../../../../shared/bots/core/bot.test-fixture'
import { ConfirmationDialogProvider } from '../../dismiss/confirmation/confirmation-dialog'
import { GitHubAccountSettings } from './GitHubAccountSettings'

function linked(): void {
  stubBots([makeTestBot({ id: 'triage', name: 'Issue triage', github: {} })])
  Reflect.set(window.api, 'botGitHub', {
    state: async () => ({
      ok: true,
      value: {
        installUrl: 'https://github.com/apps/orca/installations/new',
        account: { userId: '1', login: 'octo-owner' },
        installations: [{ installationId: '2', accountLogin: 'acme', repositories: null }],
        defaultBotId: 'triage'
      }
    })
  })
  withBotConnectorRuntime(window.api)
}

const render = () => (
  <ConfirmationDialogProvider>
    <div className="min-h-[360px] bg-background p-6">
      <GitHubAccountSettings hostId="local" hostName={null} />
    </div>
  </ConfirmationDialogProvider>
)

export const linkedAccount = defineFixture({ width: 720, setup: linked, render })

export const unlinkConfirm = defineFixture({
  width: 720,
  setup: linked,
  render,
  interact: async (frame) => {
    // The linked user's row loads after first paint.
    for (let tries = 0; tries < 100 && frame.querySelectorAll('button').length < 2; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    // Its last button is Unlink, in any language.
    const unlink = [...frame.querySelectorAll('button')].at(-1)
    if (!unlink) {
      throw new Error('Unlink button missing')
    }
    unlink.click()
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
})
