import type { SharedBotHostView } from '../../../../src/shared/bots/shared-with-me/shared-bot-hosts'

export function sharedAgentIdentity(hostId: string, view: SharedBotHostView) {
  return JSON.stringify([
    hostId,
    view.environmentId,
    view.shareId,
    view.botId,
    view.accountId,
    view.hostFingerprint
  ])
}
