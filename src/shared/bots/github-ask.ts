// How people ask a bot on GitHub, the same on the desktop and the phone. The name they @mention comes
// only from the cloud (`mentionCommand`); a cloud without one is asked with `/slug handle`.
import type { ConnectorGitHubState } from '../connector-bot-github-contract'

type AskState = Pick<ConnectorGitHubState, 'mentionCommand' | 'commentCommand'>

/** What starts a request for `bot`, and the name after it (none when `alone`: no other bot on its
 *  computer is on GitHub); null while the cloud names no way to ask. */
export function gitHubAskParts(
  state: AskState,
  bot: { name: string; folder: string },
  alone: boolean
): { mention: string; name: string | null } | null {
  if (state.mentionCommand) {
    return { mention: state.mentionCommand, name: alone ? null : bot.name }
  }
  // An older cloud names a bot only by its handle.
  return state.commentCommand ? { mention: state.commentCommand, name: bot.folder } : null
}

/** What to type on GitHub to ask `bot`, ending in "…". */
export function gitHubAskExample(
  state: AskState,
  bot: { name: string; folder: string },
  alone: boolean
): string | null {
  const parts = gitHubAskParts(state, bot, alone)
  return parts ? [parts.mention, parts.name, '…'].filter(Boolean).join(' ') : null
}
