import type { Bot } from '../../shared/bot-types'
import { getPresentStringFlag, getRequiredStringFlag } from '../arguments/flags'
import { applyBotAgentSetupEdit, getBotAgentSetupEdit } from '../automations/automation-bot-create'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'

export const BOT_SET_HANDLERS: Record<string, CommandHandler> = {
  'bot set': async ({ flags, client, json }) => {
    const selector = getRequiredStringFlag(flags, 'bot')
    const outbound = getPresentStringFlag(flags, 'approve-outbound')
    if (outbound !== undefined) {
      if (flags.has('model') || flags.has('effort')) {
        throw new RuntimeClientError('invalid_argument', 'Pass --approve-outbound on its own.')
      }
      if (outbound !== 'github' && outbound !== 'off') {
        throw new RuntimeClientError('invalid_argument', '--approve-outbound takes github or off.')
      }
      const bot = await findBot(client, selector)
      const result = await callBots<{ github: boolean }>(client, 'bots.outboundApproval.set', {
        botId: bot.id,
        github: outbound === 'github'
      })
      printResult(result, json, ({ github }) =>
        github
          ? `${bot.name}'s GitHub writes now wait for your approval on a Needs you item.`
          : `${bot.name}'s GitHub writes no longer wait for approval.`
      )
      return
    }
    const edit = getBotAgentSetupEdit(flags)
    if (edit?.kind !== 'set') {
      throw new RuntimeClientError('invalid_argument', 'Pass --model, --effort or both.')
    }

    const bot = await findBot(client, selector)
    const launch = applyBotAgentSetupEdit(bot, edit)?.launch
    if (
      !launch ||
      (flags.has('model') && launch.model !== flags.get('model')) ||
      (flags.has('effort') && launch.options?.effort !== flags.get('effort'))
    ) {
      throw new RuntimeClientError('invalid_argument', 'Invalid launch choice')
    }

    const result = await callBots<{ bot: Bot }>(client, 'bots.update', {
      botId: bot.id,
      updates: { launch }
    })
    printResult(result, json, ({ bot: updated }) => {
      const model = updated.launch?.model ?? 'the default model'
      const effort = updated.launch?.options?.effort
      const effortNote = effort ? ` (effort ${effort})` : ''
      return `Updated ${updated.name} to use ${model}${effortNote}. On hosts that sync bot settings to open chats, chats using its defaults switch on their next turn.`
    })
  }
}
