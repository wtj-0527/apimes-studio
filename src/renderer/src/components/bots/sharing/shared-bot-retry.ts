// A shared agent whose computer can't be reached, tried again at the user's click: its row and chat read
// as connecting meanwhile, and a try that doesn't connect says why.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { retrySharedBotHostNow } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { SharedBotRetryAnswer } from '../../../../../shared/bots/shared-with-me/shared-bot-hosts'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { botHostDownNotice } from '../sidebar/rows/BotRowActivityLine'

/** Null: nothing to say here (it connected, or its invite row explains). */
function retryNotice(t: Translate, answer: SharedBotRetryAnswer, botName: string): string | null {
  switch (answer.outcome) {
    case 'connected':
    case 'device-limit':
      return null
    case 'waiting':
    case 'full':
      return botHostDownNotice(t, answer.outcome, botName)
    case 'unshared':
      return t('bots.row.unsharedNotice', '{{bot}} is no longer shared with you.', { bot: botName })
    case 'limited':
      return t(
        'bots.row.retryLimited',
        'Too many tries. The server asked to wait {{seconds}} seconds before the next one.',
        { seconds: Math.ceil(answer.retryAfterMs / 1000) }
      )
    case 'offline':
      return t(
        'bots.row.retryOffline',
        'Couldn’t reach {{bot}}’s computer. It may be off or offline. It’ll keep trying.',
        { bot: botName }
      )
  }
}

/** Tries now; false unless it connected. */
export async function retrySharedBotAtClick(
  hostId: ExecutionHostId,
  botName: string
): Promise<boolean> {
  const answer = await retrySharedBotHostNow(hostId).catch(() => null)
  const notice = answer && retryNotice(translate, answer, botName)
  if (notice) {
    toast.info(notice, { id: `bot-host-down:${hostId}` })
  }
  return answer?.outcome === 'connected'
}
