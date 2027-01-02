// A bot's dot reads only its own home's agents, by the host the home runs on: a relayed host's workspace
// can share a worktree id with one of the paired computer's own.
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AppState: {} }))

import { DEFAULT_BOT_SIDEBAR_VIEW } from '../../../../src/shared/bots/sidebar/bot-sidebar-view'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../src/shared/execution-host/execution-host'
import type { RuntimeWorktreeAgentRow } from '../../../../src/shared/worktree/catalog/runtime-worktree-contracts'
import { botHomeWorktreeId, hostBotsKey } from '../../bots/core/host-bots-read'
import { phoneBotSchema, type PhoneBot } from '../../bots/core/host-bots-operations'
import type { Translate } from '../../i18n/mobile-i18n'
import type { HomeAgentEntry } from '../../worktree/catalog/home-worktree-info'
import { syncSharedWatches } from './shared-home-chats'
import { feedBots, feedReplies, botFaceState } from '../feed-replies'
import type { AgentListRow } from '../../agents/agent-list-rows'
import { sharedAgentViewSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-shared-agents-verb'
import { getNotificationNavigationTarget } from '../../notifications/navigation/notification-routing'
import { homeBotRoutes, directlyListedBots, homeBotRows } from './home-bot-rows'
import type { HomeComputerBots } from './home-bots-query'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests only invoke t(key, fallback).
const t = ((_key: string, fallback: string) => fallback) as Translate
const SERVER: `runtime:${string}` = 'runtime:build-mac'
const NOW = 2000

function makeBot(id: string, folderWorkspaceId: string): PhoneBot {
  return phoneBotSchema.parse({
    id,
    name: id,
    folder: id,
    folderWorkspaceId,
    agent: 'claude',
    paused: false,
    avatar: null,
    notifications: { needsPermission: false, taskComplete: false, couldNotFinish: false },
    members: [],
    slack: null,
    linear: null,
    github: null,
    google: false
  })
}

function working(worktreeId: string, paneKey: string, server?: boolean): HomeAgentEntry {
  const agent: RuntimeWorktreeAgentRow = {
    paneKey,
    parentPaneKey: null,
    state: 'working',
    agentType: 'claude',
    prompt: paneKey,
    taskTitle: null,
    displayName: null,
    lastAssistantMessage: null,
    toolName: null,
    toolInput: null,
    interrupted: false,
    stateStartedAt: NOW,
    updatedAt: NOW
  }
  return {
    worktreeId,
    workspaceName: worktreeId,
    repo: 'repo',
    branch: 'b',
    agent,
    ...(server ? { executionHost: { id: SERVER, label: 'Build Mac' } } : {})
  }
}

function answer(executionHost: ExecutionHostId, bot: PhoneBot) {
  return {
    key: hostBotsKey('mac-1', executionHost),
    pairedHostId: 'mac-1',
    executionHost,
    ...(executionHost === LOCAL_EXECUTION_HOST_ID ? {} : { serverLabel: 'Build Mac' }),
    answer: {
      kind: 'bots' as const,
      bots: [bot],
      hideBotCreated: false,
      view: DEFAULT_BOT_SIDEBAR_VIEW,
      enabled: true,
      takesCreate: true,
      takesTemplates: true,
      waits: {},
      needsYou: {}
    }
  }
}

function listed(agents: HomeAgentEntry[], bots: PhoneBot[]) {
  const read: HomeComputerBots = {
    answers: [answer(LOCAL_EXECUTION_HOST_ID, bots[0]!), answer(SERVER, bots[1]!)],
    groupsByKey: {},
    accessRequests: {},
    epoch: 'epoch-1',
    readAt: 1000
  }
  const { rows } = homeBotRows({
    hosts: [{ id: 'mac-1', name: 'My Mac' }],
    hostStates: { 'mac-1': 'connected' },
    unreachableHosts: new Set(),
    intlLocale: 'en',
    botsByHost: { 'mac-1': read },
    freshHosts: new Set(['mac-1']),
    kept: {},
    hydrated: new Set(['mac-1']),
    worktreeInfo: { 'mac-1': { hostId: 'mac-1', totalWorktrees: 1, activeCount: 0, agents } },
    now: NOW,
    t
  })
  return rows
}

function dots(agents: HomeAgentEntry[], bots: PhoneBot[]): Record<string, unknown> {
  return Object.fromEntries(
    listed(agents, bots).flatMap((row) => (row.kind === 'bot' ? [[row.bot.id, row.dot]] : []))
  )
}

describe('Home bot dots by host-qualified home', () => {
  const desktopBot = makeBot('desk-bot', 'fw-shared')
  // The same folder workspace id on the paired server: its home has the same worktree id.
  const serverBot = makeBot('server-bot', 'fw-shared')
  const home = botHomeWorktreeId(desktopBot)

  it('hides only a paired bot on the sharing peer, retaining its notification route and restoring it after unpairing', () => {
    const rows = listed([], [desktopBot, serverBot])
    const peer = 'a'.repeat(43)
    const peers = new Map([['mac-1', peer]])
    const share = sharedAgentViewSchema.parse({
      environmentId: 'shared-bot-share1',
      shareId: 'share1',
      botId: desktopBot.id,
      botName: desktopBot.name,
      ownerName: 'Owner',
      link: 'live',
      holds: false,
      held: [],
      hostFingerprint: peer
    })
    const viaPeer = {
      ...rows[0]!,
      chats: [],
      identity: 'sample',
      kind: 'shared' as const,
      botId: share.botId,
      hostFingerprint: peer,
      pairedHostId: 'mac-2',
      environmentId: share.environmentId,
      key: 'shared',
      placeKey: 'shared',
      avatar: { kind: 'text' as const, text: 'S' },
      dot: null
    }
    const routes = homeBotRoutes(rows, [viaPeer], peers)
    expect(feedBots(routes.rows, null)).toEqual(rows)
    expect(feedBots(routes.scopedRows, 'mac-2')).toContain(viaPeer)
    expect(feedBots(routes.scopedRows, 'mac-1')).not.toContain(viaPeer)
    const other = {
      ...viaPeer,
      identity: 'other',
      key: 'other',
      pairedHostId: 'mac-3',
      activityAt: 99999
    }
    const watches = new Map<string, { client: string; stop: () => void }>()
    const open = new Set<string>()
    const show = (
      scope: string | null,
      shares: (typeof viaPeer)[],
      client = 'one',
      paired = rows
    ) => {
      const choices = homeBotRoutes(paired, shares, peers)
      const live = feedBots(scope ? choices.scopedRows : choices.rows, scope).flatMap((row) =>
        row.kind === 'shared' && !row.offline ? [{ key: row.identity, client }] : []
      )
      for (const route of syncSharedWatches(watches, live)) {
        const id = route.key + route.client
        open.add(id)
        watches.set(route.key, {
          client: route.client,
          stop: () => {
            open.delete(id)
          }
        })
      }
      return [...open]
    }
    expect(show(null, [viaPeer, other])).toEqual([])
    expect(show('mac-2', [viaPeer, other])).toEqual(['sampleone'])
    expect(show('mac-3', [viaPeer, other])).toEqual(['otherone'])
    expect(show(null, [viaPeer, other], 'one', [])).toEqual(['sampleone'])
    expect(show(null, [{ ...viaPeer, offline: true }, other], 'one', [])).toEqual(['otherone'])
    expect(show('mac-2', [{ ...viaPeer, offline: true }, other])).toEqual([])
    expect(show('mac-2', [viaPeer])).toEqual(['sampleone'])
    expect(show('mac-2', [viaPeer], 'two')).toEqual(['sampletwo'])
    expect(show('mac-2', [])).toEqual([])
    const direct = directlyListedBots(rows, peers)
    expect(direct(share)).toBe(true)
    expect(direct({ ...share, botId: serverBot.id })).toBe(false)
    expect(direct({ ...share, hostFingerprint: 'b'.repeat(43) })).toBe(false)
    expect(direct({ ...share, hostFingerprint: undefined })).toBe(false)
    const kept = rows.map((row) => ({ ...row, offline: true as const }))
    expect(directlyListedBots(kept, peers)(share)).toBe(true)
    expect(directlyListedBots(kept, new Map())(share)).toBe(false)
    expect(directlyListedBots([], peers)(share)).toBe(false)
    expect(
      getNotificationNavigationTarget({
        hostId: 'mac-2',
        executionHost: `runtime:${share.environmentId}`
      })?.sessionTarget
    ).toEqual({
      name: '[hostId]/shared/[environmentId]',
      params: { hostId: 'mac-2', environmentId: 'shared-bot-share1' }
    })
  })

  it('counts a relayed chat once with its bot without marking a different installation with the same bot id', () => {
    const bots = listed([], [desktopBot, desktopBot]).map((row) =>
      row.executionHost === SERVER ? { ...row, needsYou: 1 } : row
    )
    const chat: AgentListRow = {
      key: 'chat',
      hostId: 'mac-2',
      entry: {
        ...working(home, 'pane'),
        bot: { id: desktopBot.id, name: desktopBot.name, avatar: null, chatSessionId: null }
      },
      title: 'Review',
      forked: false,
      dotState: 'waiting',
      timeAt: NOW,
      placedAt: NOW,
      stale: false,
      offline: false,
      clearable: false,
      depth: 0,
      workers: []
    }
    const { rows, askingKeys } = feedReplies(
      bots,
      [chat],
      [
        { key: hostBotsKey('mac-2'), installationId: 'build' },
        { key: hostBotsKey('mac-1', SERVER), installationId: 'build' }
      ]
    )
    expect(rows.map((row) => row.bot?.executionHost)).toEqual(['runtime:build-mac'])
    expect(
      Object.fromEntries(
        bots.map((bot) => [
          `${bot.pairedHostId}:${bot.executionHost === SERVER ? 'relay' : 'local'}`,
          botFaceState(bot, askingKeys)
        ])
      )
    ).toEqual({ 'mac-1:relay': 'ask', 'mac-1:local': 'idle' })
  })

  it("keeps a relayed server's agents out of the desktop bot whose home shares their worktree id", () => {
    const quiet = dots([], [desktopBot, serverBot])
    const serverBusy = dots([working(home, 'pane-1', true)], [desktopBot, serverBot])
    expect(serverBusy['desk-bot']).toEqual(quiet['desk-bot'])
  })

  it("still finds a relayed host's bot home agents (a WSL host's or a server's)", () => {
    expect(dots([working(home, 'pane-1', true)], [desktopBot, serverBot])['server-bot']).toBe(
      'working'
    )
  })

  it("keeps the desktop's own agents out of the relayed host's bot", () => {
    const desktopBusy = dots([working(home, 'pane-1')], [desktopBot, serverBot])
    expect(desktopBusy['desk-bot']).toBe('working')
    expect(desktopBusy['server-bot']).toEqual(dots([], [desktopBot, serverBot])['server-bot'])
  })

  it('counts a working top-level stamped workspace in the Home row line just like a nested worker', () => {
    const read: HomeComputerBots = {
      answers: [
        {
          ...answer(LOCAL_EXECUTION_HOST_ID, desktopBot),
          installationId: 'inst-desk'
        }
      ],
      groupsByKey: {},
      accessRequests: {},
      epoch: 'epoch-1',
      readAt: 1000
    }
    const { rows } = homeBotRows({
      hosts: [{ id: 'mac-1', name: 'My Mac' }],
      hostStates: { 'mac-1': 'connected' },
      unreachableHosts: new Set(),
      intlLocale: 'en',
      botsByHost: { 'mac-1': read },
      freshHosts: new Set(['mac-1']),
      kept: {},
      hydrated: new Set(['mac-1']),
      worktreeInfo: {
        'mac-1': {
          hostId: 'mac-1',
          totalWorktrees: 2,
          activeCount: 1,
          agents: [],
          rows: [
            {
              worktreeId: home,
              repoId: 'bots',
              repo: 'bots',
              branch: '',
              displayName: desktopBot.name,
              path: '/bots/desk-bot',
              workspaceKind: 'folder-workspace',
              liveTerminalCount: 0,
              hasAttachedPty: false,
              unread: false,
              isPinned: false,
              linkedPR: null
            },
            {
              worktreeId: 'repo::/work/top-worker',
              repoId: 'repo',
              repo: 'repo',
              branch: 'feat/top',
              displayName: 'top-worker',
              path: '/work/top-worker',
              status: 'working',
              botOwner: {
                installationId: 'inst-desk',
                botId: desktopBot.id,
                how: 'created',
                placement: 'top-level'
              },
              liveTerminalCount: 1,
              hasAttachedPty: true,
              unread: false,
              isPinned: false,
              linkedPR: null
            }
          ]
        }
      },
      now: NOW,
      t
    })
    const row = rows.find((entry) => entry.kind === 'bot' && entry.bot.id === desktopBot.id)
    expect(row?.kind === 'bot' ? row.line : null).toEqual({ kind: 'workingElsewhere', count: 1 })
  })

  it('deduplicates direct offline and relayed unreachable hosts by installationId while keeping same-name computers apart', () => {
    const relayedKey = hostBotsKey('mac-1', SERVER)
    const unreachable = {
      key: relayedKey,
      pairedHostId: 'mac-1',
      executionHost: SERVER,
      serverLabel: 'Relayed Studio',
      installationId: 'inst-b',
      answer: { kind: 'unreachable' as const }
    }
    const run = (
      other: { id: string; name: string; installationId?: string },
      relayed: HomeComputerBots['answers'][number] = unreachable
    ) =>
      homeBotRows({
        hosts: [{ id: 'mac-1', name: 'My Mac', installationId: 'inst-a' }, other],
        hostStates: { 'mac-1': 'connected', [other.id]: 'disconnected' },
        unreachableHosts: new Set([other.id]),
        intlLocale: 'en',
        botsByHost: {
          'mac-1': {
            answers: [
              { ...answer(LOCAL_EXECUTION_HOST_ID, desktopBot), installationId: 'inst-a' },
              relayed
            ],
            groupsByKey: { [hostBotsKey('mac-1', LOCAL_EXECUTION_HOST_ID)]: [] },
            accessRequests: {},
            epoch: 'epoch-1',
            readAt: 1000
          }
        },
        freshHosts: new Set(['mac-1']),
        kept: {},
        hydrated: new Set(['mac-1', other.id]),
        worktreeInfo: {},
        now: NOW,
        t
      })

    expect(run({ id: 'host-b', name: 'My Studio', installationId: 'inst-b' }).unavailable).toEqual([
      { key: 'host-b', label: 'My Studio', reason: 'unreachable' }
    ])
    const liveViaRelay = run(
      { id: 'host-b', name: 'My Studio', installationId: 'inst-b' },
      { ...unreachable, answer: answer(SERVER, serverBot).answer }
    )
    expect(liveViaRelay.unavailable).toEqual([])
    expect(liveViaRelay.rows.map((entry) => entry.title)).toEqual(['desk-bot', 'server-bot'])
    expect(
      run({ id: 'host-c', name: 'Relayed Studio', installationId: 'inst-c' }).unavailable
    ).toEqual([
      { key: relayedKey, label: 'Relayed Studio', reason: 'unreachable', desktopLabel: 'My Mac' },
      { key: 'host-c', label: 'Relayed Studio', reason: 'unreachable' }
    ])
  })
})
