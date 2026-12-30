// How the window sees one shared agent: its share's card, and how its host is reached now.
import {
  sharedBotHostView,
  type SharedBotHostView
} from '../../../shared/bots/shared-with-me/shared-bot-hosts'
import type { SharedBotHostLink } from './shared-bot-host-link'
import type { SharedBotHostEntry } from './shared-bot-host-store'
import { sharedBotCard } from './shared-bot-mine-apply'
import type { SharedBotHeldSends } from './shared-bot-held-sends'
import type { SharedBotOfferWaits } from './shared-bot-offer-waits'
import type { MineShare } from './shared-bot-pairing'

export function sharedBotReachView(
  entry: SharedBotHostEntry,
  share: MineShare | undefined,
  link: Pick<SharedBotHostLink, 'current' | 'hostFull' | 'route'>,
  from: {
    offerWaits: Pick<SharedBotOfferWaits, 'connecting'>
    held: Pick<SharedBotHeldSends, 'views'>
    retrying: (shareId: string) => boolean
  }
): SharedBotHostView {
  const hostFull = link.hostFull()
  const route = link.route()
  const accepting = from.offerWaits.connecting(entry.shareId, link.current())
  // Accepted and never let in: one that connected before is away, not waiting.
  const unanswered =
    entry.acceptedAt !== undefined &&
    entry.resume === undefined &&
    entry.status === undefined &&
    !accepting &&
    link.current() === 'unpaired' &&
    share?.hostOnline === true
  return sharedBotHostView(sharedBotCard(entry, share), {
    link: link.current(),
    accepting,
    ...(from.retrying(entry.shareId) ? { retrying: true } : {}),
    ...(unanswered ? { unanswered } : {}),
    ...(hostFull ? { hostFull } : {}),
    ...(route ? { route } : {}),
    holds: entry.hostKey !== undefined,
    held: from.held.views(entry)
  })
}
