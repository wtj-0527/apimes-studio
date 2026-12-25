import { expect, it } from 'vitest'
import { petConversations, type PetConversation } from './pet-conversations'
import { createChatSelection } from '../../../../shared/pets/pet-chat'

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
