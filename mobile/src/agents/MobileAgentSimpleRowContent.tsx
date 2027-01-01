import { View } from 'react-native'
import { isRestartContinuationMessage } from '../../../src/shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { getAgentRowPrimaryText } from '../../../src/shared/agent-status/presentation/agent-row-primary-text'
import { BOT_HOME_NAME } from '../../../src/shared/bots/chats/bot-home-of'
import { MobileBotAvatar } from '../bots/avatars/MobileBotAvatar'
import { mobileBotAvatarSource } from '../bots/host-bot-row-facts'
import { hostBotsKey } from '../bots/core/host-bots-read'
import { MobileSharedChatMark } from '../bots/sharing/MobileSharedChatMark'
import { MobileAgentIcon } from '../components/icons/MobileAgentIcon'
import { SessionRowLine, SessionRowText } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { MobileForkMarkedName } from '../session/fork/MobileForkMarkedName'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import type { AgentListSection } from './agent-list-model'
import { rowNeedsYou, type AgentListRow } from './agent-list-rows'
import { useAgentAge } from './presentation/AgentRelativeTime'
import { markdownPreviewLine } from '../components/markdown/parsing/markdown-preview-line'

/** A Simple session row's text: the name with the agent's mark, then where and when, then its workers. */
export function MobileAgentSimpleRowContent(props: {
  row: AgentListRow
  lines: SimpleSessionLines
  /** Undefined when the row has no workers to show. */
  workersOpen?: boolean
  onToggleWorkers: () => void
  /** Whose chat it is, when a teammate's. */
  shared: string | null
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const { row, lines, shared } = props
  const count = row.workers.length
  const { agent } = row.entry
  const age = useAgentAge(row.timeAt)
  // The age sits under the mark, so the right edge scans for recency.
  const where = shared || lines.detail || lines.place
  const mark = row.entry.bot ? (
    <MobileBotAvatar
      avatar={mobileBotAvatarSource(
        row.entry.bot,
        hostBotsKey(row.hostId, row.entry.executionHost?.id)
      )}
      size={16}
    />
  ) : agent.agentType ? (
    <View style={styles.toned}>
      <MobileAgentIcon agentId={agent.agentType} size={14} />
    </View>
  ) : null
  const needYouCount = props.workersOpen === undefined ? 0 : row.workers.filter(rowNeedsYou).length
  const needYou =
    needYouCount === 0
      ? null
      : needYouCount === 1
        ? t('agents.sections.needYouCount_one', '{{count}} needs you', { count: 1 })
        : t('agents.sections.needYouCount_other', '{{count}} need you', { count: needYouCount })
  return (
    <SessionRowText
      title={
        row.forked && lines.chatTitle ? <MobileForkMarkedName name={row.title} /> : lines.title
      }
      heavy={row.unread === true || rowNeedsYou(row)}
      mark={mark}
      line={
        where ? (
          <>
            {shared ? <MobileSharedChatMark label={shared} style={styles.shared} /> : null}
            {lines.detail ? (
              <SessionRowLine capped text={shared ? ` · ${lines.detail}` : lines.detail} />
            ) : null}
            {lines.place ? (
              <SessionRowLine
                firm={!!lines.detail}
                text={shared || lines.detail ? ` · ${lines.place}` : lines.place}
              />
            ) : null}
          </>
        ) : null
      }
      aside={age}
      workers={
        props.workersOpen === undefined
          ? null
          : {
              label:
                count === 1
                  ? t('agents.list.workers_one', '{{count}} worker', { count })
                  : t('agents.list.workers_other', '{{count}} workers', { count }),
              needYou,
              open: props.workersOpen,
              onToggle: props.onToggleWorkers
            }
      }
      faded={row.stale}
    />
  )
}

const stylesSheet = themedStyleSheet(() => ({
  toned: { opacity: 0.55 },
  // The name gives way last: the request beside it shortens first.
  shared: { flexShrink: 0, maxWidth: '60%' }
}))

/** 'chat' when another shown row has the same workspace, whose name then tells neither apart. */
export type FeedRowLead = 'workspace' | 'chat'

export type SimpleSessionLines = {
  title: string
  /** The title is the chat's own (a bot's, a worker's, or a row grouped under its workspace). */
  chatTitle: boolean
  /** The chat or request under the title, capped so where and when stay visible. */
  detail: string | null
  /** Where it runs: its relay host, and its computer when the list names computers. */
  place: string | null
}

/** A Simple session row leads with the workspace, the name its owner gave the work, and puts the chat
 *  (its name, else the first message) under it; Feed (`feedLead`) puts its project there instead. A
 *  bot's Home leads with the bot's name, its other chats with their title, over the last request; a
 *  worker, and a row whose section already names its workspace, keep the chat's title. With neither
 *  detail nor place the row is one line, its name centred. Home (`lastSaid`) lists chats, so each leads
 *  with its own name over the last thing said. */
export function simpleSessionLines(
  row: AgentListRow,
  footer: AgentListSection['footer'],
  computer: string | null,
  feedLead?: FeedRowLead,
  lastSaid?: string
): SimpleSessionLines {
  const at = [row.entry.executionHost?.label, computer].filter(Boolean).join(' · ') || null
  if (lastSaid !== undefined) {
    const ownName = simpleSessionLines(row, footer, computer)
    const workspace = row.title === row.entry.workspaceName.trim() ? '' : row.entry.workspaceName
    return {
      title: row.entry.bot ? ownName.title : row.title,
      chatTitle: !row.entry.bot || ownName.chatTitle,
      detail: lastSaid || workspace || null,
      place: at
    }
  }
  // Beside a chat's name or message the computer only crowds it; the list's filter picks one.
  const placeBy = (detail: string | null) => (feedLead || !detail ? at : null)
  if (row.entry.bot) {
    const { agent, bot } = row.entry
    const detail =
      botLatestRequestLine(agent) || agent.lastAssistantMessage?.trim().split('\n')[0] || null
    // Every bot's Home is named alike, so only the bot's name tells them apart. A side chat can be named Home too.
    const namesBot =
      footer === 'workspace' &&
      row.title === BOT_HOME_NAME &&
      bot.chatSessionId !== null &&
      agent.paneKey === chatPaneKey(bot.chatSessionId)
    return {
      title: namesBot ? bot.name : row.title,
      chatTitle: !namesBot,
      detail: detail && markdownPreviewLine(detail),
      place: placeBy(detail)
    }
  }
  const workspace = row.entry.workspaceName.trim()
  if (footer === 'workspace' && row.depth === 0 && workspace) {
    const chat = row.title === workspace ? null : row.title
    if (feedLead === 'chat' && chat) {
      const detail = [workspace, row.entry.repo].filter(Boolean).join(' · ')
      return { title: chat, chatTitle: true, detail, place: at }
    }
    const detail = (feedLead ? row.entry.repo : chat) || null
    return {
      title: workspace,
      chatTitle: feedLead === 'chat',
      detail: detail && markdownPreviewLine(detail),
      place: placeBy(detail)
    }
  }
  return { title: row.title, chatTitle: true, detail: null, place: at }
}

// A person's request names them when the host knows who ("Ana · …"); an automation's run names the
// automation, not its prompt. Null from the host: only Orca has written. Older hosts send no field.
function botLatestRequestLine(agent: AgentListRow['entry']['agent']): string {
  const request = agent.botLatestRequest
  if (request === undefined) {
    if (isRestartContinuationMessage(agent.prompt.trim())) {
      return ''
    }
    return oneLine(getAgentRowPrimaryText({ prompt: agent.prompt }))
  }
  if (request === null) {
    return ''
  }
  return request.from === 'automation'
    ? request.name
    : [request.name, oneLine(request.text)].filter(Boolean).join(' · ')
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
