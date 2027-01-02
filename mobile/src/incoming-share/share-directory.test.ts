import { limitShareChats } from '../../../src/shared/ai-vault/share-directory-limit'
import { expect, it } from 'vitest'
import {
  projectsFor,
  projectHistory,
  mergeDirectory,
  selectionKey,
  selectedTarget,
  isWorker
} from './share-directory'
import { snapshotHosts, snapshotJSON } from './share-snapshot'
import { creationSessionId, resolveOnce } from './share-resolution'
import { retainedBatch, decodePublishedBatch } from './model'

const pc = { id: 'pc', name: 'Studio' }
const row = {
  worktreeId: 'repo::/private/name',
  repo: 'Blue',
  repoId: 'repo',
  displayName: 'main',
  branch: 'main',
  path: '/private/name',
  liveTerminalCount: 0,
  hasAttachedPty: false,
  unread: false,
  isPinned: false,
  linkedPR: null
}
const projects = projectsFor(
  pc,
  { hostId: 'pc', totalWorktrees: 1, activeCount: 0, rows: [row] },
  [
    { id: 'empty', displayName: 'Empty' },
    { id: 'repo', displayName: 'Blue' }
  ],
  []
)
const project = projects[1]
const session = {
  structuredSession: { sessionId: 'one', workspaceId: row.worktreeId },
  title: 'Plan',
  agent: 'codex',
  used: 2,
  closed: true,
  worker: false
}
const worker = {
  ...session,
  structuredSession: { ...session.structuredSession, sessionId: 'two' },
  worker: true,
  used: 3
}
const answer = projectHistory(project, [session, worker, session], true)
const list = mergeDirectory([], projects, [undefined, answer])
const id = '1831bbd6-ef40-418e-899c-473cf8288121'
it('keeps empty projects and closed chats and hides recorded workers even without their parent', () => {
  expect(list.map((t) => [t.title, t.sessionId, isWorker(t)])).toEqual([
    ['Empty', '', false],
    ['Blue', '', false],
    ['Plan', 'two', true],
    ['Plan', 'one', false]
  ])
  expect(selectedTarget(list, undefined)?.sessionId).toBe('one')
  const key = selectionKey(list[2])
  expect(selectedTarget(list.toReversed(), key)?.sessionId).toBe('two')
  expect(
    selectedTarget(
      list.filter((t) => !isWorker(t)),
      key
    )
  ).toBeUndefined()
})
it('admits only scoped structured history with conversation evidence from an older host', () => {
  const chats = projectHistory(
    project,
    [
      { ...worker, messageCount: 0 },
      { ...session, messageCount: 1 },
      { ...session, structuredSession: undefined, messageCount: 4 }
    ],
    false
  ).chats
  expect(chats.map((t) => t.sessionId)).toEqual(['one'])
})
it('keeps only display fields and opaque choices through disconnect and drops revoked hosts', () => {
  const json = snapshotJSON(snapshotHosts([pc], list, ['pc'], 100), null)
  expect(json).not.toContain('/private')
  expect(json).not.toContain('sessionId')
  expect(JSON.parse(json).hosts[0].rows[2]).toMatchObject({
    title: 'Plan',
    worker: true,
    closed: true
  })
  expect(snapshotJSON(snapshotHosts([pc], [], [], 200), json)).toBe(json)
  expect(JSON.parse(snapshotJSON([], json))).toEqual({ version: 2, hosts: [] })
})
it('shares one in-flight resolution and retries a failed create with its original identity', async () => {
  const batch = { id, created: 1766666666666 }
  const original = creationSessionId(batch, project.entry)
  const first = resolveOnce(id, async () => {
    throw new Error('lost')
  })
  expect(resolveOnce(id, async () => list[3])).toBe(first)
  await expect(first).rejects.toThrow('lost')
  expect(creationSessionId({ ...batch }, { ...project.entry, title: 'renamed' })).toEqual(original)
  await expect(resolveOnce(id, async () => list[3])).resolves.toMatchObject({ sessionId: 'one' })
})
it('preserves a pending note and file for reselection after unpairing', () => {
  const batch = decodePublishedBatch(
    id,
    JSON.stringify({
      id,
      created: 100,
      presentation: 'shown',
      intent: { key: selectionKey(list[3]), hostId: 'pc' },
      note: 'note',
      items: [{ key: id, name: 'plan.pdf', size: 1, mime: 'application/pdf' }]
    })
  )
  if (!batch) {
    throw new Error('unreadable batch')
  }
  expect(retainedBatch(batch, new Set(), 200)).toMatchObject({
    presentation: 'choosing',
    intent: undefined,
    note: 'note',
    items: [{ key: id }]
  })
})

it('reserves project, desktop and global quotas for older ordinary chats', () => {
  const workers = Array.from({ length: 600 }, (_, i) => ({
    ...list[2],
    sessionId: `w${i}`,
    projectKey: String(Math.floor(i / 20))
  }))
  const ordinary = Array.from({ length: 5 }, (_, i) => ({
    ...list[3],
    sessionId: `s${i}`,
    projectKey: '0'
  }))
  const desktop = limitShareChats([...workers, ...ordinary], 500, isWorker)
  expect(desktop).toHaveLength(500)
  expect(desktop.slice(-5)).toEqual(ordinary)
  const projectRows = snapshotHosts(
    [pc],
    [...workers.slice(0, 30).map((r) => ({ ...r, projectKey: '0' })), ...ordinary],
    ['pc'],
    100
  )[0].rows
  expect(projectRows).toHaveLength(20)
  expect(projectRows.filter((r) => !r.worker).map((r) => r.key)).toEqual(ordinary.map(selectionKey))
  const all = snapshotHosts([pc], [...workers, ...ordinary], ['pc'], 100)
  const saved = JSON.parse(snapshotJSON(all, null)).hosts[0].rows
  expect(saved).toHaveLength(500)
  expect(saved.slice(-5)).toEqual(JSON.parse(JSON.stringify(projectRows.slice(-5))))
})

it('keeps equal named sessions isolated across paired computers, relays and folders', () => {
  const original = list[3]
  const choices = [
    original,
    { ...original, hostId: 'other' },
    { ...original, executionHost: 'runtime:second' },
    { ...original, worktreeId: 'different' }
  ]
  const picked = selectionKey(original)
  expect(selectedTarget(choices.slice(1), picked)).toBeUndefined()
  expect(selectedTarget(choices.toReversed(), picked)).toBe(original)
  expect(selectedTarget(choices, '')).toBeUndefined()
})
