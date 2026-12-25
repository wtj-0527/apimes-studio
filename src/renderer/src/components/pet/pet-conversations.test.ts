import { expect, it } from 'vitest'
import { selectPetAgentBaseAnimation } from './pet-agent-state'
import {
  petConversations,
  petPreview,
  petTargetEntry,
  stablePetEntries,
  type PetConversation
} from './pet-conversations'
import { createChatSelection, petHasNewReply } from '../../../../shared/pets/pet-chat'

function session(paneKey: string, updatedAt: number, bot?: string): PetConversation {
  return {
    entry: {
      paneKey,
      updatedAt,
      stateStartedAt: updatedAt,
      state: 'done',
      prompt: '',
      stateHistory: []
    },
    title: paneKey,
    ...(bot ? { bot: { key: bot, name: bot, avatar: '开' } } : {})
  }
}
it('ignores dispatched and nested work for selection, attention and the personal fallback', () => {
  const parent = session('搜索', 10, '开发')
  parent.entry.state = 'waiting'
  parent.entry.mainAgent = { state: 'done', stateStartedAt: 9 }
  const worker = session('worker', 40, '开发')
  worker.entry.orchestration = { dispatchId: 'd', taskId: 't' }
  worker.entry.state = 'waiting'
  const other = session('other', 50)
  other.entry.state = 'waiting'
  const personal = session('user', 20)
  const dispatches = { other: { dispatchId: 'e' } }
  const candidates = [parent, worker, other, personal]
  for (const state of ['working', 'waiting', 'done'] as const) {
    worker.entry.state = state
    const visible = petConversations(candidates, dispatches)
    expect(visible.map(({ title, entry }) => [title, entry.state])).toEqual([['开发', 'done']])
  }
  expect(petConversations(candidates.slice(1), dispatches).map((chat) => chat.title)).toEqual([
    'user'
  ])
})
it('names each bot once, disambiguates its chats and opens the waiting chat ahead of more recent ones', () => {
  const first = session('搜索', 10, '开发')
  first.entry.state = 'blocked'
  const chats = petConversations(
    [first, session('文案', 30, '编辑'), session('导航', 20, '开发')],
    {}
  )
  expect(chats.map((chat) => chat.title)).toEqual(['编辑', '开发 · 导航', '开发 · 搜索'])
  const rows = chats.map(({ title, entry }) => ({
    title,
    paneKey: entry.paneKey,
    updated: entry.updatedAt,
    worktreeId: 'home',
    waiting: entry.state === 'blocked',
    working: false,
    writable: false,
    text: '',
    preview: ''
  }))
  const selection = createChatSelection()
  expect(selection.update(rows).row?.title).toBe('开发 · 搜索')
  selection.open()
  expect(selection.update(rows.map((row) => ({ ...row, waiting: false }))).row?.title).toBe('编辑')
})

it('holds animation, unread and double-click target through worker changes until the bot itself needs attention', () => {
  const active = session('editor', 20, '编辑')
  active.entry.state = 'working'
  const bot = session('dev', 10, '开发')
  bot.entry.lastAssistantMessage = 'ready'
  const worker = session('worker', 30, '开发')
  worker.entry.orchestration = { taskId: 'task', dispatchId: 'dispatch' }
  const seen = new Map([['dev', 'ready']])
  const initial = stablePetEntries([], petConversations([active, bot], {}))
  function project(changed: PetConversation) {
    const visible = petConversations([active, changed, worker], {})
    const entries = stablePetEntries(initial, visible)
    return {
      entries,
      animation: selectPetAgentBaseAnimation({
        entries,
        acknowledgedAgentsByPaneKey: { dev: 10 },
        now: 50,
        staleAfterMs: 1000
      }),
      unread: visible.some(({ entry }) =>
        petHasNewReply({ paneKey: entry.paneKey, preview: petPreview(entry) }, seen)
      ),
      target: petTargetEntry(entries, 50)?.paneKey
    }
  }
  for (const state of ['working', 'waiting', 'done'] as const) {
    worker.entry = {
      ...worker.entry,
      state,
      updatedAt: worker.entry.updatedAt + 1,
      lastAssistantMessage: state
    }
    const result = project({ ...bot, entry: { ...bot.entry } })
    expect(result.entries).toBe(initial)
    expect(result).toMatchObject({ animation: 'running', unread: false, target: 'editor' })
  }
  const next = project({
    ...bot,
    entry: {
      ...bot.entry,
      state: 'waiting',
      stateStartedAt: 40,
      updatedAt: 40,
      lastAssistantMessage: 'review'
    }
  })
  expect(next.entries).not.toBe(initial)
  expect(next).toMatchObject({ animation: 'waiting', unread: true, target: 'dev' })
})
