import { describe, expect, it } from 'vitest'
import type { BotChatFold, BotChatTreeChat, BotChatTreeWorker } from '../chat-tree/bot-chat-tree'
import { botSidebarListedChats, type BotSidebarWorkspaceLike } from './bot-sidebar-chat-groups'
import { buildBotSidebarTree } from './bot-sidebar-tree'
import { pageBotTeammateChats, splitBotTeammateChats } from './bot-sidebar-teammate-chats'
import { teammateChatName } from '../sharing/teammate-chat-name'
import type { Bot } from '../../bot-types'
import { chatPaneKey } from '../../agent-session/view/chat-pane-address'

const running = (worktreeId: string): BotChatTreeWorker => ({
  key: worktreeId,
  title: worktreeId,
  state: 'running',
  startedAt: 1,
  worktreeId
})

function chat(chatId: string, tab: boolean, workers: string[]): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1,
    unread: false,
    closed: false,
    tab,
    running: workers.map(running),
    runningTotal: workers.length,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
}

const made = (id: string): BotSidebarWorkspaceLike => ({ id, botOwner: { how: 'created' } })

describe('buildBotSidebarTree with the viewer’s live lines', () => {
  const home = (chatId = 'home'): BotChatTreeChat => ({ ...chat(chatId, true, []), origin: 'home' })
  const source = (tab = false) => chat('source', tab, [])

  const linesOf = (tree: ReturnType<typeof buildBotSidebarTree<BotSidebarWorkspaceLike>>) =>
    tree.chats.map((c) => [c.chat.chatId, c.lines.map((l) => l.id)])
  // What the sidebar draws: an open chat's lines, then the stray ones.
  const drawn = (tree: ReturnType<typeof buildBotSidebarTree<BotSidebarWorkspaceLike>>) => [
    ...tree.chats.flatMap((c) => (c.open ? c.lines.map((l) => l.id) : [])),
    ...tree.stray.map((l) => l.id)
  ]

  function viewLiveSideChat(
    folds: Partial<Record<string, BotChatFold>>,
    worker: Partial<BotChatTreeWorker> = {}
  ) {
    const side = source()
    side.running = [{ ...running('worker'), dispatchId: 'dispatch', ...worker }]
    side.runningTotal = 1
    const chats = [home(), side]
    return buildBotSidebarTree({
      chats,
      listedChats: botSidebarListedChats(chats, [
        { paneKey: chatPaneKey('source'), title: 'Source' }
      ]),
      workspaces: [made('worker')],
      workspaceChats: { worker: 'source' },
      lineLive: new Map([['worker', 1]]),
      foldOf: (chatId) => folds[chatId],
      stepsOf: () => 0,
      activeLineId: 'worker'
    })
  }

  it.each<Partial<BotChatTreeWorker>>([
    { state: 'running' },
    { state: 'needs-you' },
    { state: 'asking-bot' },
    { state: 'running', waitsOnBackground: true }
  ])(
    'keeps an unfinished dispatch under the viewer’s idle side chat without a tab: %o',
    (worker) => {
      const tree = viewLiveSideChat({ home: 'open', source: 'open' }, worker)
      expect(linesOf(tree)).toEqual([
        ['home', []],
        ['source', ['worker']]
      ])
      expect(drawn(tree)).toEqual(['worker'])
      expect(tree.stray).toEqual([])
      expect(tree.notes.size).toBe(0)
    }
  )

  it.each<Partial<BotChatTreeWorker>>([{ idle: true }, { state: 'unreachable' }])(
    'leaves a side chat without a tab unlisted when its worker is not active: %o',
    (worker) => {
      const tree = viewLiveSideChat({ home: 'open', source: 'open' }, worker)
      expect(tree.chats.map((c) => c.chat.chatId)).toEqual(['home'])
    }
  )

  it('draws the open line once, as a stray row, while its side chat without a tab is folded', () => {
    for (const home of [undefined, 'open'] as const) {
      const tree = viewLiveSideChat({ home })
      expect(drawn(tree)).toEqual(['worker'])
      expect(tree.stray.map((l) => l.id)).toEqual(['worker'])
    }
  })
})

describe('teammates’ chats on a shared agent’s list', () => {
  const t = (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace('{{name}}', String(values?.name))
  const share = (accountId: string, name?: string) => ({
    kind: 'account' as const,
    shareId: `share-${accountId}`,
    accountId,
    ...(name ? { name } : {}),
    email: `${accountId}@example.com`,
    addedAt: 1
  })
  const by = (accountId: string, chatId: string, fields: Partial<BotChatTreeChat> = {}) => ({
    ...chat(chatId, false, []),
    person: { accountId, name: `${accountId}@example.com` },
    ...fields
  })
  const mine = chat('mine', true, [])
  const chats = [
    { ...chat('home', true, []), origin: 'home' as const },
    by('alice', 'alice-old', { lastActiveAt: 5, unread: true, live: 'needs-you' }),
    mine,
    by('alice', 'alice-home', {
      homeOf: 'alice@example.com',
      title: 'alice@example.com’s Home',
      preview: 'Hi',
      lastActiveAt: 9
    }),
    by('bob', 'bob-empty-home', { homeOf: 'Bob', lastActiveAt: 20 }),
    by('bob', 'no-home:bob', { homeOf: 'Bob', running: [running('w')], runningTotal: 1 }),
    by('bob', 'bob-run', { origin: 'automation', lastActiveAt: 30 }),
    by('bob', 'bob-side', { lastActiveAt: 7 })
  ]
  const listedOn = (bot: Pick<Bot, 'shares' | 'shareViewer'>) => {
    const { own, teammates } = splitBotTeammateChats(bot, chats, t)
    return [...botSidebarListedChats(own), ...teammates]
  }

  it('lists them after the owner’s own, by name and never as the owner’s to read', () => {
    const listed = listedOn({ shares: [share('alice', 'Alice'), share('bob')] })
    expect(listed.map((c) => [c.chatId, c.sharedWith, c.title, c.unread, c.live])).toEqual([
      ['home', undefined, 'home', false, 'idle'],
      ['mine', undefined, 'mine', false, 'idle'],
      ['alice-home', 'Alice', 'Alice’s Home', false, 'idle'],
      ['bob-side', 'Teammate', 'bob-side', false, 'idle'],
      ['alice-old', 'Alice', 'alice-old', false, 'idle']
    ])
    expect(JSON.stringify(listed.map((c) => [c.title, c.homeOf, c.sharedWith]))).not.toContain('@')
  })

  it('leaves a teammate’s own copy as it was', () => {
    const viewer = { accountId: 'alice', ownerName: 'Jin', teammates: [] }
    expect(listedOn({ shareViewer: viewer })).toEqual(botSidebarListedChats(chats))
  })

  it('names whose chat a pane is, never by email, and by “Teammate” from a host too old to say', () => {
    const bot = { shares: [share('alice', 'Alice'), share('bob')] }
    const older = {
      chatIds: ['a', 'b'],
      paneKeys: ['pane-a', 'pane-b', 'pane-worker'],
      dispatchIds: [],
      automationIds: [],
      workspaces: []
    }
    const others = {
      ...older,
      chatPeople: { 'pane-a': 'alice', 'pane-b': 'bob', 'pane-gone': 'removed' }
    }
    const names = (of: typeof others | typeof older, on: Pick<Bot, 'shares' | 'shareViewer'>) =>
      ['pane-a', 'pane-b', 'pane-gone', 'pane-worker', 'pane-mine'].map((pane) =>
        teammateChatName(on, of, pane, t)
      )
    // A removed person's chat is still no chat of the owner's.
    expect(names(others, bot)).toEqual(['Alice', 'Teammate', 'Teammate', null, null])
    expect(names(others, { shares: [] })).toEqual([null, null, null, null, null])
    expect(names(older, bot)).toEqual(['Teammate', 'Teammate', null, null, null])
    const viewer = { accountId: 'alice', ownerName: 'Jin', teammates: [] }
    expect(names(others, { shareViewer: viewer })).toEqual([null, null, null, null, null])
  })

  it('stops listing a removed person’s chats, but keeps one open in a tab', () => {
    const removed = splitBotTeammateChats(
      { shares: [share('bob', 'Bob')] },
      [...chats, by('alice', 'alice-open', { tab: true })],
      t
    )
    // Still marked as someone else's, as its tab, title bar and search result are.
    expect(removed.teammates.map((c) => [c.chatId, c.sharedWith, c.unread])).toEqual([
      ['bob-side', 'Bob', false],
      ['alice-open', 'Teammate', false]
    ])
    expect(botSidebarListedChats(removed.own).map((c) => c.chatId)).toEqual(['home', 'mine'])
    expect(listedOn({ shares: [] })).toEqual(botSidebarListedChats(chats))
  })

  it('shows the newest three, the open one past them, and the rest a step at a time', () => {
    const many = Array.from({ length: 13 }, (_, index) => chat(`c${index}`, false, []))
    const ids = (page: ReturnType<typeof pageBotTeammateChats>) => page.shown.map((c) => c.chatId)
    const first = pageBotTeammateChats(many, 0, (c) => c.chatId === 'c5')
    expect([ids(first), first.more]).toEqual([['c0', 'c1', 'c2', 'c5'], 7])
    const second = pageBotTeammateChats(many, 1)
    expect([ids(second).length, second.more]).toEqual([11, 2])
  })

  it('never says a workspace is from a closed chat while its chat is only behind Show more', () => {
    const many = Array.from({ length: 6 }, (_, index) => chat(`c${index}`, false, []))
    const { shown, pagedOut } = pageBotTeammateChats(many, 0)
    const home = { ...chat('home', true, []), origin: 'home' as const }
    const tree = buildBotSidebarTree({
      chats: [home, ...many, { ...chat('closed', false, []), closed: true }],
      listedChats: [home, ...shown],
      pagedOut,
      workspaces: [{ id: 'behind' }, { id: 'left' }],
      workspaceChats: { behind: 'c5', left: 'closed' },
      foldOf: () => 'open',
      stepsOf: () => 0,
      activeLineId: null
    })
    expect(tree.chats[0]?.lines.map((line) => line.id)).toEqual(['behind', 'left'])
    expect([...tree.notes]).toEqual([['left', 'from-closed-chat']])
  })
})
