import { useCallback } from 'react'
import type { Bot } from '../../../../src/shared/bot-types'
import type { BotOthersWork } from '../../../../src/shared/bots/sharing/bot-others-work'
import { teammateChatName } from '../../../../src/shared/bots/sharing/teammate-chat-name'
import type { Translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useHostBotOthersWork } from '../core/host-bot-store'

type SharedBot = Pick<Bot, 'id' | 'shares' | 'shareViewer'>

/** "<Name>’s chat" for a teammate's chat with the owner's bot; null for the owner's own. */
export function teammateChatLabel(
  bot: Omit<SharedBot, 'id'> | null | undefined,
  others: BotOthersWork | undefined,
  paneKey: string,
  t: Translate
): string | null {
  const name = teammateChatName(bot, others, paneKey, t)
  return name === null ? null : t('bots.chats.personChat', '{{name}}’s chat', { name })
}

/** `teammateChatLabel` for a row that knows only its bot and pane, from the host's last read. */
export function useTeammateChatLabel(
  hostKey: string,
  bot: SharedBot | null | undefined,
  paneKey: string
): string | null {
  const t = useMobileTranslation()
  const shared = Boolean(bot?.shares?.length) && !bot?.shareViewer
  const read = useCallback(
    (others: BotOthersWork | undefined) => teammateChatLabel(bot, others, paneKey, t),
    [bot, paneKey, t]
  )
  return useHostBotOthersWork(shared ? hostKey : null, bot?.id ?? '', read)
}
