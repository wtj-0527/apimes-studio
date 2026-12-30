// How a person of a shared agent is named to others on screen: by their display name, else a plain
// word. An older host or cloud may still send an email, or the English word a host fills in.
import {
  BOT_OWNER_FALLBACK_NAME,
  BOT_TEAMMATE_FALLBACK_NAME,
  botGivenName
} from '../chats/bot-home-of'

type Translate = (key: string, fallback: string) => string

export function shownOwnerName(name: string | null | undefined, t: Translate): string {
  const given = botGivenName(name)
  return given && given !== BOT_OWNER_FALLBACK_NAME ? given : t('bots.teamShare.owner', 'Owner')
}

export function shownTeammateName(name: string | null | undefined, t: Translate): string {
  const given = botGivenName(name)
  return given && given !== BOT_TEAMMATE_FALLBACK_NAME
    ? given
    : t('bots.teamShare.teammate', 'Teammate')
}
