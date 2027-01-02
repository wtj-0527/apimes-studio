import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../../../src/shared/agent-session/view/chat-pane-address'
import { phoneBotSchema } from '../bots/core/host-bots-operations'
import { hostBotsKey } from '../bots/core/host-bots-read'
import type { AgentListInput } from '../agents/agent-list-rows'
import type { RuntimeWorktreeAgentRow } from '../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import type { HomeAgentEntry, HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'
import type { HomeBotRow } from './bots/home-bot-rows'
import { feedReplies } from './feed-replies'
import { sharedHomeChats, sharedHomeThreads } from './bots/shared-home-chats'
import {
  sharedAgentChats,
  sharedAgentChatGroups
} from '../bots/shared-agents/shared-agent-chat-held'
import type { BotChatTreeChat } from '../../../src/shared/bots/chat-tree/bot-chat-tree'
import { watchSharedChatTree } from '../bots/chat-tree/watch-shared-chat-tree'
import { sharedAgentChatHref } from '../bots/shared-agents/shared-agent-chat-href'
import { homeThreads, withSharedSessions } from './home-threads'

type Status = 'working' | 'permission' | 'done' | 'idle'
const NOW = 1_800_000_000_000

function chat(
  paneKey: string,
  status: Status,
  sortAt: number,
  extra: {
    foldedChild?: boolean
    childOf?: string
    bot?: HomeAgentEntry['bot']
    hidden?: boolean
  } = {}
): HomeAgentEntry {
  const agent: RuntimeWorktreeAgentRow = {
    paneKey,
    parentPaneKey: null,
    state: status === 'working' ? 'working' : 'done',
    agentType: 'claude',
    prompt: paneKey,
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: NOW,
    updatedAt: NOW,
    activity: extra.hidden
      ? { listed: false }
      : {
          listed: true,
          status,
          unread: false,
          clearable: false,
          sortAt,
          title: paneKey,
          ...(extra.childOf ? { childOf: extra.childOf } : {}),
          ...(extra.foldedChild ? { foldedChild: true } : {})
        }
  }
  return {
    worktreeId: 'wt',
    workspaceName: 'wt',
    repo: 'repo',
    branch: 'b',
    ...(extra.bot ? { bot: extra.bot } : {}),
    agent
  }
}

function computer(hostId: string, agents: HomeAgentEntry[]): HostWorktreeInfo {
  return { hostId, totalWorktrees: 1, activeCount: 0, agents, countsProvenAt: NOW }
}

function list(hosts: Record<string, HomeAgentEntry[] | null>): AgentListInput {
  const ids = Object.keys(hosts)
  return {
    hosts: ids.map((id) => ({ id })),
    hostStates: Object.fromEntries(ids.map((id) => [id, hosts[id] ? 'connected' : 'connecting'])),
    worktreeInfo: Object.fromEntries(
      ids.flatMap((id) => (hosts[id] ? [[id, computer(id, hosts[id])]] : []))
    ),
    now: NOW
  }
}

const noReplies = feedReplies([], [], [])

function keys(
  input: AgentListInput,
  options: Partial<Parameters<typeof homeThreads>[1]> = {}
): { active: string[]; recent: string[]; anyLive: boolean } {
  const threads = homeThreads(input, {
    showWorkers: true,
    hostFilter: null,
    unreachableHosts: new Set(),
    replies: noReplies,
    ...options
  })
  return {
    active: threads.active.map((row) => row.key),
    recent: threads.recent.map((row) => row.key),
    anyLive: threads.anyLive
  }
}

describe('homeThreads', () => {
  it('does not restore a revoked share when an earlier read returns after disposal', async () => {
    const published: unknown[] = []
    const pending = Promise.withResolvers<{
      kind: 'answered'
      value: { chats: []; workspaceChats: {} }
    }>()
    const stop = watchSharedChatTree(
      { subscribe: () => () => {} },
      () => pending.promise,
      (answer) => published.push(answer)
    )
    stop()
    pending.resolve({ kind: 'answered', value: { chats: [], workspaceChats: {} } })
    await pending.promise
    expect(published).toEqual([])
  })
  it('keeps only the viewer’s activity on Home and moves a completed shared reply into recent', () => {
    const me = { name: 'A', accountId: 'a' }
    const main: BotChatTreeChat = {
      chatId: 'main',
      title: 'Main',
      origin: 'home',
      person: me,
      live: 'idle',
      lastActiveAt: 1,
      unread: false,
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const side: BotChatTreeChat = {
      ...main,
      origin: 'side',
      chatId: 'side',
      live: 'replying',
      lastActiveAt: 2
    }
    const tree = [
      { ...side, person: undefined, chatId: 'owner' },
      { ...side, person: { name: 'B', accountId: 'b' }, chatId: 'other' },
      side,
      main,
      { ...side, chatId: 'ask', live: 'needs-you' as const }
    ]
    expect(sharedHomeChats(tree, 'b')).toEqual([])
    expect(
      sharedAgentChatGroups(sharedAgentChats(tree, []), 'a')[0]?.chats.map((c) => c.chatId)
    ).toEqual(['main', 'ask', 'side'])
    const feed = (chats: BotChatTreeChat[]) =>
      sharedHomeThreads([
        {
          identity: 'sample',
          kind: 'shared',
          key: 's',
          pairedHostId: 'a',
          avatar: { kind: 'text', text: 'A' },
          title: 'Shared',
          botId: 'b',
          environmentId: 'env',
          placeKey: 's',
          computerKey: 'c',
          executionHost: 'runtime:env',
          hostLabel: 'H',
          preview: '',
          age: null,
          unread: false,
          needsYou: 1,
          activityAt: 2,
          dot: 'permission',
          chats: sharedHomeChats(chats, 'a')
        }
      ])
    const input = list({ a: [chat('ordinary', 'done', 5)] })
    const shared = feed(tree)
    expect(shared.map((row) => row.chat.chatId)).toEqual(['side', 'main'])
    expect(keys(input, { shared }).active).toEqual([shared[0]!.key])
    expect(keys(input, { shared, hostFilter: 'b' }).active).toEqual([])
    const done = keys(input, {
      shared: feed([main, { ...side, live: 'idle', turnDone: { paneKey: 'side', at: 9 } }])
    })
    expect(done.active).toEqual([])
    expect(done.recent[0]).toBe(shared[0]!.key)
    const many = feed(
      Array.from({ length: 11 }, (_, i) => ({
        ...side,
        chatId: 'side-' + i,
        title: 'Branch ' + i,
        live: i < 4 ? 'replying' : 'idle',
        lastActiveAt: 20 - i
      }))
    )
    const home = keys(input, { shared: many })
    expect(home.active).toHaveLength(4)
    expect(home.recent).toHaveLength(5)
    const sessions = withSharedSessions(
      { sections: [], groupsRemaining: 0 },
      many,
      {},
      '',
      () => 'Shared'
    )
    const group = sessions.sections[0]!
    expect(group.remaining).toBe(1)
    const paths = group.data.flatMap((item) =>
      item.kind === 'shared'
        ? [
            sharedAgentChatHref(
              item.thread.hostId,
              item.thread.environmentId,
              item.thread.chat.chatId
            )
          ]
        : []
    )
    expect(paths[3]).toBe('/h/a/shared/env/side-3')
    expect(paths[9]).toBe('/h/a/shared/env/side-9')
    const found = withSharedSessions(
      { sections: [], groupsRemaining: 0 },
      many,
      {},
      'branch 10',
      () => 'Shared'
    )
    expect(found.sections[0]?.data.map((row) => row.key)).toEqual([many[10]!.key])
  })
  it('lists each chat once: at work, or lately moved, and leaves out what needs you', () => {
    const input = list({
      a: [chat('ask', 'permission', 9), chat('run', 'working', 5), chat('old', 'done', 1)],
      b: [chat('new', 'idle', 8)]
    })
    expect(keys(input)).toEqual({ active: ['a:run'], recent: ['b:new', 'a:old'], anyLive: true })
  })

  it('keeps the five chats that moved last, and never lists overflowing work as recent', () => {
    const input = list({
      a: [
        ...[1, 2, 3, 4].map((at) => chat(`run${at}`, 'working', 100 + at)),
        ...[1, 2, 3, 4, 5, 6, 7].map((at) => chat(`done${at}`, 'done', at))
      ]
    })
    expect(keys(input)).toMatchObject({
      active: ['a:run4', 'a:run3', 'a:run2', 'a:run1'],
      recent: ['a:done7', 'a:done6', 'a:done5', 'a:done4', 'a:done3']
    })
  })

  it('lists only the picked computer', () => {
    const input = list({
      a: [chat('run', 'working', 2), chat('done', 'done', 1)],
      b: [chat('run', 'working', 4), chat('done', 'done', 3)]
    })
    expect(keys(input, { hostFilter: 'b' })).toMatchObject({
      active: ['b:run'],
      recent: ['b:done']
    })
  })

  it('shows nothing Sessions hides: unlisted chats, and folded workers while workers are hidden', () => {
    const input = list({
      a: [
        chat('lead', 'done', 5),
        chat('worker', 'done', 6, { foldedChild: true, childOf: 'lead' }),
        chat('secret', 'done', 7, { hidden: true })
      ]
    })
    expect(keys(input, { showWorkers: false }).recent).toEqual(['a:lead'])
    expect(keys(input, { showWorkers: true }).recent).toEqual(['a:worker', 'a:lead'])
  })

  it('claims nothing before a computer answers, and drops one that is not coming back', () => {
    expect(keys(list({ a: null }))).toEqual({ active: [], recent: [], anyLive: false })
    const input = list({ a: [chat('kept', 'done', 1)] })
    const dropped = { ...input, hostStates: { a: 'disconnected' as const } }
    expect(keys(dropped).recent).toEqual(['a:kept'])
    expect(keys(dropped, { unreachableHosts: new Set(['a']) }).recent).toEqual([])
  })

  it('leaves out the Home chat an asking bot already opens, but not its other chats', () => {
    const bot = { id: 'bot', name: 'Scout', avatar: null, chatSessionId: 'session-home' }
    const row: HomeBotRow = {
      kind: 'bot',
      key: 'a/bot',
      computerKey: hostBotsKey('a'),
      pairedHostId: 'a',
      needsYou: 1,
      placeKey: 'a',
      executionHost: 'local',
      hostLabel: 'a',
      title: 'Scout',
      preview: '',
      age: null,
      unread: false,
      activityAt: 0,
      dot: null,
      line: null,
      asking: true,
      bot: phoneBotSchema.parse({
        ...bot,
        folder: 'scout',
        folderWorkspaceId: 'scout',
        agent: 'claude',
        paused: false,
        notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
        members: [],
        slack: null,
        linear: null,
        github: null,
        google: false
      })
    }
    const input = list({
      a: [chat(chatPaneKey('session-home'), 'done', 2, { bot }), chat('side', 'done', 1, { bot })]
    })
    const replies = feedReplies([row], [], [])
    expect(keys(input, { replies }).recent).toEqual(['a:side'])
    expect(keys(input).recent).toHaveLength(2)
  })
})
