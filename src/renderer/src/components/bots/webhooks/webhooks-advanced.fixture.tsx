// Webhooks fold under "Advanced" in a bot's Connectors list and in Add apps; Slack, Linear and GitHub stay up top.
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { openBotConnectorPage } from '../../../lib/bots/settings/bot-connector-page'
import {
  base,
  clickWhenShown,
  Panel,
  settle,
  stub
} from '../connectors/bot-connectors-host-fixture'
import { webhookCallsFixture, webhookSummaryFixture } from './webhook-summary.test-fixture'

// The frame follows the machine's language, so match the English and Chinese labels.
const labelled =
  (...names: string[]) =>
  (button: HTMLElement) =>
    names.includes(button.textContent?.trim() ?? '')

/** A host whose plan includes webhooks; `hooked` gives the bot one hook, so Webhooks is on its list. */
const host = (hooked: boolean) => (): void => {
  const now = Date.now()
  const hook = webhookSummaryFixture({
    botId: base.id,
    lastCall: { at: now - 4 * 60_000, state: 'started', signatureValid: true }
  })
  stub({
    linearLinked: true,
    composio: false,
    bots: [base],
    webhooks: {
      hooks: hooked ? [hook] : [],
      calls: webhookCallsFixture(now).slice(0, 2),
      listAnswer: {
        webhooks: true,
        connectorAccess: {
          state: 'ok',
          expiresAt: now + 40 * 86_400_000,
          github: true,
          webhooks: true
        }
      }
    }
  })
  openBotConnectorPage(null)
}

export const list = defineFixture({
  width: 372,
  setup: host(true),
  render: () => <Panel bot={base} />,
  interact: async () => {
    await settle(500)
  }
})

export const listOpened = defineFixture({
  width: 372,
  setup: host(true),
  render: () => <Panel bot={base} />,
  interact: async () => {
    await settle(500)
    await clickWhenShown(labelled('Advanced', '高级'))
    await settle(250)
  }
})

export const addDialog = defineFixture({
  width: 900,
  setup: host(false),
  render: () => <Panel bot={base} />,
  interact: async () => {
    await settle(500)
    await clickWhenShown(labelled('Add', '添加'))
    await settle(500)
  }
})
