// A bot's chats in the host list, from the model the desktop sidebar draws: Home Chat, open tabs
// and side chats with active workers, then (while it is open) its workers' lines and their paging.
import {
  botChatFoldKey,
  botOwnChatTree,
  type BotChatFold,
  type BotChatTranslate
} from '../../../src/shared/bots/chat-tree/bot-chat-tree'
import {
  ownerChatTrailing,
  pageBotTeammateChats,
  splitBotTeammateChats,
  TEAMMATE_CHATS_STEPS_ID
} from '../../../src/shared/bots/sidebar/bot-sidebar-teammate-chats'
import type { Bot } from '../../../src/shared/bot-types'
import { buildBotSidebarTree } from '../../../src/shared/bots/sidebar/bot-sidebar-tree'
import type { BotRowLineChat } from '../../../src/shared/bots/sidebar/bot-row-line'
import {
  botSidebarListedChats,
  type BotLineLive
} from '../../../src/shared/bots/sidebar/bot-sidebar-chat-groups'
import type { WorkspaceListItem } from '../worktree/workspace-list/workspace-list-types'
import type { MobileBotChatLineFacts } from './host-bot-row-facts'
import type { HostBotWorkerBranch } from './work/host-bot-worker-lines'
import type { HostBotChatTree } from './chat-tree/bot-chat-tree-reads'

export function hostBotChatItems(args: {
  ownChats?: readonly BotRowLineChat[]
  tree: HostBotChatTree
  /** The bot's shown workers in the list's order, placed (host pills, dimming). */
  branches: readonly HostBotWorkerBranch[]
  /** The bot's home row, which its chat and paging rows are drawn over. */
  home: WorkspaceListItem
  homeIdentity: string
  hostKey: string
  botId: string
  /** Whom the bot is shared with; their chats list after the owner's own. */
  people: Pick<Bot, 'shares' | 'shareViewer'>
  t: BotChatTranslate
  folds: Readonly<Record<string, BotChatFold>>
  steps: Readonly<Record<string, number>>
  dimmed: boolean
  /** The reader's own live workers; one whose chat is not listed shows under Home Chat. */
  lineLive?: BotLineLive
}): WorkspaceListItem[] {
  const { tree, home, hostKey, botId } = args
  const ownTree = botOwnChatTree(tree)
  const dim = args.dimmed ? { dimmed: true as const } : {}
  const keyOf = (chatId: string) => botChatFoldKey(hostKey, botId, chatId)
  const split = splitBotTeammateChats(args.people, ownTree.chats, args.t)
  const teammateStepsKey = keyOf(TEAMMATE_CHATS_STEPS_ID)
  const teammateSteps = args.steps[teammateStepsKey] ?? 0
  const teammates = pageBotTeammateChats(split.teammates, teammateSteps)
  const view = buildBotSidebarTree({
    chats: ownTree.chats,
    listedChats: [...botSidebarListedChats(split.own, args.ownChats), ...teammates.shown],
    pagedOut: teammates.pagedOut,
    workspaces: args.branches,
    workspaceChats: ownTree.workspaceChats,
    foldOf: (chatId) => args.folds[keyOf(chatId)],
    stepsOf: (chatId) => args.steps[keyOf(chatId)] ?? 0,
    activeLine: args.branches.find((branch) => branch.lines.some((line) => line.row.isActive)),
    lineLive: args.lineLive
  })
  const lineItems = (
    branch: HostBotWorkerBranch,
    note: MobileBotChatLineFacts['note'] | undefined
  ): WorkspaceListItem[] =>
    branch.lines.map((line, index) => ({
      row: line.row,
      view: {
        ...line.view,
        botChatLine: {
          depth: line.view.projectGroupDepth ?? 1,
          // The note is the worker's own; its children carry none.
          ...(index === 0 && note ? { note } : {})
        }
      }
    }))
  const items: WorkspaceListItem[] = []
  for (const chatView of view.chats) {
    const { chat } = chatView
    items.push({
      row: home.row,
      view: {
        sectionListKey: `bot-chat:${args.homeIdentity}:${chat.chatId}`,
        botChat: {
          hostKey,
          botId,
          chat,
          foldable: chatView.foldable,
          open: chatView.open,
          trailing: ownerChatTrailing(chat, chatView.trailing)
        },
        ...dim
      }
    })
    if (!chatView.open) {
      continue
    }
    for (const branch of chatView.lines) {
      items.push(...lineItems(branch, view.notes.get(branch.id)))
    }
    if (chatView.paging || chatView.steps > 0) {
      items.push({
        row: home.row,
        view: {
          sectionListKey: `bot-chat-paging:${args.homeIdentity}:${chat.chatId}`,
          botChatPaging: {
            stepsKey: keyOf(chat.chatId),
            steps: chatView.steps,
            paging: chatView.paging
          },
          ...dim
        }
      })
    }
  }
  if (teammates.shown.length > 0 && (teammates.more > 0 || teammateSteps > 0)) {
    items.push({
      row: home.row,
      view: {
        sectionListKey: `bot-chat-paging:${args.homeIdentity}:${TEAMMATE_CHATS_STEPS_ID}`,
        botChatPaging: {
          stepsKey: teammateStepsKey,
          steps: teammateSteps,
          paging: teammates.more > 0 ? { count: teammates.more } : null,
          chats: true
        },
        ...dim
      }
    })
  }
  for (const branch of view.stray) {
    items.push(...lineItems(branch, view.notes.get(branch.id)))
  }
  return items
}
