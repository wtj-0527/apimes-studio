// Whether an agent is shared, read from both kinds of sharing: teammates who use it, and its copy link.
import type { BotShare } from '../../../../../shared/bots/sharing/bot-team-shares'
import { botAccountDisplayName } from '../../../../../shared/bots/chats/bot-home-of'
import type { BotShareLink } from '../sharing/use-bot-share-link'
import { shownTeammateName } from '#shared/bots/sharing/shared-person-name'
import type { BotChatTranslate } from '#shared/bots/chat-tree/bot-chat-tree'

export type BotSharingState = {
  /** Teammates with access or invited, by name; a declined one no longer counts. */
  teammates: string[]
  /** Its copy link is live; undefined while that isn't known yet. */
  link: boolean | undefined
}

export function botSharingState(
  shares: readonly BotShare[] | undefined,
  link: BotShareLink | null | undefined,
  t: BotChatTranslate
): BotSharingState {
  return {
    teammates: (shares ?? []).flatMap((share) =>
      share.kind === 'account' && share.declinedAt !== undefined
        ? []
        : [shownTeammateName(share.kind === 'account' ? botAccountDisplayName(share) : null, t)]
    ),
    link: link === undefined ? undefined : link !== null
  }
}

/** The Sharing row's value: the teammates' names, else On for a live link, else Off; null while unknown. */
export function botSharingValue(
  state: BotSharingState,
  words: { on: string; off: string }
): string | null {
  if (state.teammates.length > 0) {
    return state.teammates.join(', ')
  }
  return state.link === undefined ? null : state.link ? words.on : words.off
}
