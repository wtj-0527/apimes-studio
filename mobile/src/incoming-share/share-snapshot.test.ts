import { triage } from '../bots/send-to-bot/task-bot.test-fixture'
import { shareBotChats } from './share-bot-chats'
import { selectionKey, selectedTarget } from './share-directory'
import { expect, it } from 'vitest'
import { branchHints, snapshotJSON, snapshotHosts } from './share-snapshot'

it('adds presentation order to an old share directory without changing the default target or cached rows', () => {
  const hosts = [
    { id: 'a', name: 'A', updated: 0, rows: [] },
    { id: 'b', name: 'B', updated: 0, rows: [] }
  ]
  const old =
    '{"version":2,"hosts":[{"id":"a","name":"A","updated":1,"rows":[{"key":"home-a","home":true}]},{"id":"b","name":"B","updated":2,"rows":[{"key":"home-b","home":true}]}]}'
  expect(snapshotJSON(hosts, old)).toBe(old)
  const next = snapshotJSON(
    hosts.map((host, i) => ({ ...host, displayIndex: 1 - i })),
    old
  )
  expect(JSON.parse(next).hosts).toEqual([
    { id: 'a', name: 'A', updated: 1, rows: [{ key: 'home-a', home: true }], displayIndex: 1 },
    { id: 'b', name: 'B', updated: 2, rows: [{ key: 'home-b', home: true }], displayIndex: 0 }
  ])
  expect(snapshotJSON(hosts, next)).toBe(next)
})

it('publishes only eligible current sessions and isolates identical Bot names across execution hosts', () => {
  const side = {
    chatId: 'side',
    title: 'Review',
    origin: 'side' as const,
    live: 'replying' as const,
    lastActiveAt: 5,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
  const chats = shareBotChats(
    {
      workspaceChats: {},
      chats: [
        { ...side, chatId: 'revoked', person: { accountId: 'another', name: 'Other' } },
        { ...side, chatId: 'auto', origin: 'automation' },
        { ...side, chatId: 'old', liveSessionId: 'current' },
        { ...side, chatId: 'home', origin: 'home', lastActiveAt: 1 }
      ]
    },
    triage,
    100
  )
  expect(chats.map((c) => c.sessionId)).toEqual(['home', 'current'])
  const pc = { id: 'pc', name: 'Studio' }
  const targets = [undefined, 'runtime:relay'].flatMap((executionHost) =>
    chats.map((chat) => ({
      ...chat,
      bot: triage,
      hostId: pc.id,
      executionHost,
      computer: pc.name,
      worktreeId: 'private',
      agentType: 'codex'
    }))
  )
  const hosts = snapshotHosts([pc], targets, ['pc'], 100)
  const [home, local, remoteHome, remote] = hosts[0].rows
  expect(local).toMatchObject({
    group: home.group,
    agent: 'codex',
    state: 'working',
    observed: 100,
    key: selectionKey(targets[1])
  })
  expect(remote.group).toEqual(remoteHome.group)
  expect(remote.group).not.toEqual(home.group)
  expect(remote.key).not.toEqual(local.key)
  const saved = snapshotJSON(hosts, null)
  expect(saved).not.toContain('private')
  const offline = JSON.parse(snapshotJSON(snapshotHosts([pc], [], [], 200), saved))
  expect(offline.hosts[0].rows[1].state).toBeUndefined()
  expect(offline.hosts[0].rows[1].key).toBe(local.key)
})

it('keeps identical Bot branches distinguishable across filtering, snapshot limits and reorder', () => {
  const pc = { id: 'pc', name: 'PC' }
  const branches = Array.from({ length: 11 }, (_, i) => ({
    hostId: 'pc',
    computer: 'PC',
    bot: triage,
    title: 'Review',
    worktreeId: 'work',
    sessionId: `private-session-${i}`,
    used: i,
    agentType: 'codex',
    dotState: 'working' as const
  }))
  const hints = branchHints(branches)
  expect(new Set(hints.values()).size).toBe(11)
  const rows = snapshotHosts([pc], branches, ['pc'], 1)[0].rows
  expect(rows).toHaveLength(10)
  for (const row of rows) {
    const target = selectedTarget(branches.toReversed(), row.key)!
    expect(row.hint).toBe(hints.get(target))
    expect(branchHints(branches.toReversed()).get(target)).toBe(row.hint)
    expect(branches.filter((b) => hints.get(b) === row.hint)).toEqual([target])
  }
  expect(JSON.stringify(rows)).not.toContain('private-session')
})
