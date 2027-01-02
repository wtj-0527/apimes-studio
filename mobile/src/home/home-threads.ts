import {
  SECTION_FIRST,
  type AgentListWindow,
  type AgentListWindowSection
} from '../agents/agent-list-window'
import type { Translate } from '../i18n/mobile-i18n'
import type { SharedHomeThread } from './bots/shared-home-chats'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { buildAgentList } from '../agents/agent-list-model'
import {
  compareText,
  rowNeedsYou,
  rowWorks,
  type AgentListInput,
  type AgentListRow
} from '../agents/agent-list-rows'
import type { feedReplies } from './feed-replies'

export const ACTIVE_ROWS_SHOWN = 3
export const RECENT_ROWS_SHOWN = 5

export type HomeThread = AgentListRow | SharedHomeThread
export type HomeThreads = {
  /** Every chat at work; Home shows the first ACTIVE_ROWS_SHOWN. */
  active: readonly HomeThread[]
  recent: readonly HomeThread[]
  nameDesktop: boolean
  /** Some computer's chats were read live; until then an empty list says nothing. */
  anyLive: boolean
}

const newestFirst = (a: HomeThread, b: HomeThread): number =>
  b.timeAt - a.timeAt || compareText(a.hostId, b.hostId) || compareText(a.key, b.key)

/** Home's chats at work and lately moved, each listed once: what Sessions lists, less what Needs you shows. */
export function homeThreads(
  input: AgentListInput,
  options: Readonly<{
    showWorkers: boolean
    hostFilter: string | null
    unreachableHosts: ReadonlySet<string>
    shared?: readonly SharedHomeThread[]
    replies: ReturnType<typeof feedReplies>
  }>
): HomeThreads {
  const { hostFilter, showWorkers, unreachableHosts, replies } = options
  const list = buildAgentList(input, {
    view: { groupBy: 'status', showWorkers, unreadOnly: false },
    hostFilter,
    query: ''
  })
  // A bot asking without a waiting chat opens its Home chat, so that chat is already on the screen.
  const opensHome = new Set(
    replies.rows.flatMap((reply) => (reply.agent || reply.chat ? [] : reply.key))
  )
  const shownAbove = (row: AgentListRow): boolean => {
    const sessionId = row.entry.bot?.chatSessionId
    const bot = sessionId ? replies.botKeyOf(row) : undefined
    return (
      rowNeedsYou(row) ||
      (!!sessionId &&
        bot !== undefined &&
        opensHome.has(bot) &&
        row.entry.agent.paneKey === chatPaneKey(sessionId))
    )
  }
  const active: HomeThread[] = []
  const recent: HomeThread[] = []
  for (const row of options.shared ?? []) {
    if (hostFilter && row.hostId !== hostFilter) {
      continue
    }
    if (row.chat.live === 'replying') {
      active.push(row)
    } else {
      recent.push(row)
    }
  }
  for (const { rows } of list.sections) {
    for (const nested of rows) {
      for (const row of [nested, ...nested.workers]) {
        // A computer that isn't coming back can't open its chats; Sessions keeps them.
        if (!unreachableHosts.has(row.hostId) && !shownAbove(row)) {
          const top = row.depth || row.workers.length ? { ...row, depth: 0, workers: [] } : row
          ;(rowWorks(row, input.now) ? active : recent).push(top)
        }
      }
    }
  }
  return {
    active: active.sort(newestFirst),
    recent: recent.sort(newestFirst).slice(0, RECENT_ROWS_SHOWN),
    nameDesktop: list.nameDesktop,
    anyLive: list.anyLive
  }
}

// These sessions have their own route and never enter desktop bulk actions.
export function withSharedSessions(
  window: AgentListWindow,
  threads: readonly SharedHomeThread[],
  shown: Readonly<Record<string, number>>,
  query: string,
  t: Translate
): AgentListWindow {
  const needle = query.trim().toLowerCase()
  const groups = new Map<string, SharedHomeThread[]>()
  for (const thread of threads) {
    if (
      needle &&
      ![thread.botName, thread.ownerName, thread.chat.title, thread.chat.preview].some((text) =>
        text?.toLowerCase().includes(needle)
      )
    ) {
      continue
    }
    const rows = groups.get(thread.identity) ?? []
    rows.push(thread)
    groups.set(thread.identity, rows)
  }
  if (!groups.size) {
    return window
  }
  const sections: AgentListWindowSection[] = []
  for (const [identity, rows] of groups) {
    rows.sort(
      (a, b) =>
        Number(b.chat.live === 'replying') - Number(a.chat.live === 'replying') || newestFirst(a, b)
    )
    const key = `shared:${identity}`
    const first = rows[0]!
    const title = t('bots.shared.chatOf', '{{name}} · Shared by {{owner}}', {
      name: first.botName,
      owner: first.ownerName
    })
    const page = rows.slice(0, shown[key] ?? SECTION_FIRST)
    sections.push({
      key,
      section: { key, kind: 'agent', title, rows: [], footer: 'agent', nameDesktop: false },
      open: true,
      total: rows.length,
      needsYou: 0,
      remaining: rows.length - page.length,
      data: page.map((thread) => ({ kind: 'shared', key: thread.key, thread }))
    })
  }
  const first = window.sections[0]
  const ordered =
    first?.section.kind === 'needs-you'
      ? [first, ...sections, ...window.sections.slice(1)]
      : [...sections, ...window.sections]
  return { ...window, sections: ordered }
}
